// ImportSongsPanel 客户端脚本（从 ImportSongsPanel.astro 原样拆出）
import {
  EXT_ARTIST_MAX_CHARS,
  EXT_LYR_MAX_CHARS,
  EXT_TITLE_MAX_CHARS,
  cleanImportedMetadata,
  defaultTitleFromAudioUrl,
  makeUrlTrackId,
  parseImportInput,
  parseSafeHttpUrl,
  stripLeadingTrackNumber,
  type GenericUrlCandidate,
} from '../../lib/ext-tracks';
import { ensureAudioMap, isBethelText, isBethelVid, songIdByYoutubeVid } from '../../scripts/audio-client';
import { accountWriteOwner, getUser, onAuthChange } from '../../scripts/auth';
import { t, h } from '../../scripts/i18n';
import { AUDIO_MAX, mediaUrl, uploadCommunityAudioFile, uploadUserAudioFile } from '../../scripts/originals';
import { withdrawCommunitySong } from '../../scripts/community-songs';
import { cleanupUnusedUploadedAudio } from '../../scripts/user-audio-cleanup';
import { onPage } from '../../scripts/page';
import * as P from '../../scripts/player';
import {
  PICK_CUR_KEY,
  currentSetlist,
  deletePlaylist,
  getPlaylist,
  plName,
  playlists,
  songIndex,
  toast,
  updatePlaylist,
} from '../../scripts/store';
import { openTvCast } from '../../scripts/tv-cast';
import { openWebGroupShareForPlaylist, setWebActivePlaylistId } from '../../scripts/group-host-web';
import { badgeFor, checkBethel, esc, fetchYoutubeOembed, type DraftItem, type SavedSnapshot } from './model';
import { makeSaveItems } from './save';

onPage('[data-import-panel]', (panel, signal) => {
  void ensureAudioMap().catch(() => {});
  const mode = panel.dataset.importPanel as 'pick' | 'playlists';
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => panel.querySelector<T>(s)!;
  const ta = $<HTMLTextAreaElement>('[data-imp-text]');
  const parseStat = $('[data-imp-parse-stat]');
  const alertsBox = $('[data-imp-alerts]');
  const genericBox = $('[data-imp-generic]');
  const listWrap = $('[data-imp-list-wrap]');
  const listCount = $('[data-imp-list-count]');
  const listEl = $('[data-imp-list]');
  const saveBar = $('[data-imp-save-bar]');
  const saveBtn = $<HTMLButtonElement>('[data-imp-save]');
  const saveNewBtn = panel.querySelector<HTMLButtonElement>('[data-imp-save-new]');
  const plSel = panel.querySelector<HTMLSelectElement>('[data-imp-pl-sel]');
  const newNameIn = panel.querySelector<HTMLInputElement>('[data-imp-new-name]');
  const doneBox = $('[data-imp-done]');
  const doneMsg = $('[data-imp-done-msg]');
  const openNewLink = panel.querySelector<HTMLAnchorElement>('[data-imp-open-new]');
  const withdrawBtn = panel.querySelector<HTMLButtonElement>('[data-imp-withdraw]');
  const openPlLink = panel.querySelector<HTMLAnchorElement>('[data-imp-open-pl]');

  const upGuest = $('[data-imp-up-guest]');
  const upForm = $('[data-imp-up-form]');
  const upFile = $<HTMLInputElement>('[data-imp-file]');
  const upTitle = $<HTMLInputElement>('[data-imp-up-title]');
  const upArtist = $<HTMLInputElement>('[data-imp-up-artist]');
  const upLyr = $<HTMLTextAreaElement>('[data-imp-up-lyr]');
  const upPublic = $<HTMLInputElement>('[data-imp-up-public]');
  const upAgree = $<HTMLInputElement>('[data-imp-up-agree]');
  const upGo = $<HTMLButtonElement>('[data-imp-up-go]');
  const upMsg = $('[data-imp-up-msg]');

  let items: DraftItem[] = [];
  let genericCandidates: GenericUrlCandidate[] = [];
  let promotedGenericUrls = new Set<string>();
  let preferredPlaylistId = '';
  let lastSaved: SavedSnapshot | null = null;
  let parseTimer: ReturnType<typeof setTimeout> | undefined;
  let uploading = false;

  function setTab(tab: 'paste' | 'upload') {
    panel.querySelectorAll<HTMLButtonElement>('[data-imp-tab]').forEach((b) => {
      b.setAttribute('aria-selected', String(b.dataset.impTab === tab));
    });
    panel.querySelectorAll<HTMLElement>('[data-imp-pane]').forEach((p) => {
      p.hidden = p.dataset.impPane !== tab;
    });
    syncUploadAuth();
  }

  function syncUploadAuth() {
    const signedIn = !!getUser();
    upGuest.hidden = signedIn;
    upForm.hidden = !signedIn;
    syncUploadReady();
  }

  function syncUploadReady() {
    const hasFile = !!upFile.files?.[0];
    upGo.disabled = uploading || !getUser() || !hasFile || !upAgree.checked;
  }

  function syncTargetPicker() {
    const valid = items.filter((x) => !x.blocked);
    saveBar.hidden = valid.length === 0;
    if (!valid.length) return;

    if (mode === 'pick') {
      const cur = currentSetlist();
      if (cur) {
        saveBtn.textContent = t(`存入「${plName(cur.name)}」（${valid.length} 首）`, `Add ${valid.length} to “${plName(cur.name)}”`);
        if (saveNewBtn) saveNewBtn.hidden = false;
      } else {
        saveBtn.textContent = t(`新建选歌单并存入（${valid.length} 首）`, `Create setlist & add ${valid.length}`);
        if (saveNewBtn) saveNewBtn.hidden = true;
      }
    } else if (plSel) {
      const all = playlists();
      const currentVal = preferredPlaylistId || plSel.value || currentSetlist()?.id || all[0]?.id || '__new__';
      plSel.innerHTML =
        all.map((p) => `<option value="${esc(p.id)}">${esc(plName(p.name))} (${p.songs.length})</option>`).join('') +
        `<option value="__new__">${h('＋ 新建歌单…', '+ New playlist…')}</option>`;
      plSel.value = all.some((p) => p.id === currentVal) ? currentVal : '__new__';
      if (newNameIn) newNameIn.hidden = plSel.value !== '__new__';
      saveBtn.textContent =
        plSel.value === '__new__'
          ? t(`新建歌单并存入（${valid.length} 首）`, `Create playlist & add ${valid.length}`)
          : t(`存入所选歌单（${valid.length} 首）`, `Add ${valid.length} to playlist`);
    }
  }

  function renderGeneric() {
    const visible = genericCandidates.filter((g) => !promotedGenericUrls.has(g.url));
    genericBox.hidden = visible.length === 0;
    if (!visible.length) {
      genericBox.innerHTML = '';
      return;
    }
    genericBox.innerHTML = visible
      .map(
        (g) => `<div class="imp-gen-row" data-gen-url="${esc(g.url)}">
          <div class="small">
            <b>${h('检测到普通网址（无音频后缀）', 'Plain web URL detected')}</b>
            <span class="muted"> · ${esc(g.url.length > 72 ? g.url.slice(0, 72) + '…' : g.url)}</span>
            ${g.insecureHttp ? `<div class="imp-warn-inline">${h('⚠ 这是 http:// 链接，线上 HTTPS 页面可能拦截播放', '⚠ Plain http:// may be blocked on HTTPS pages')}</div>` : ''}
          </div>
          <div class="imp-gen-ctl">
            <input type="text" class="imp-in" maxlength="120" data-gen-title value="${esc(g.title)}" placeholder="${esc(t('输入歌名', 'Song title'))}" />
            <button type="button" class="btn sm" data-gen-add="${esc(g.url)}">${h('作为音频链接添加', 'Add as audio link')}</button>
          </div>
        </div>`,
      )
      .join('');
  }

  function renderList() {
    listWrap.hidden = items.length === 0;
    if (!items.length) {
      listEl.innerHTML = '';
      syncTargetPicker();
      return;
    }
    const validN = items.filter((x) => !x.blocked).length;
    const blockedN = items.length - validN;
    listCount.textContent = blockedN
      ? t(`已识别 ${items.length} 首（可存入 ${validN} 首，已拦截 ${blockedN} 首）`, `${items.length} parsed (${validN} ready, ${blockedN} blocked)`)
      : t(`待存入 ${validN} 首`, `${validN} ready to save`);

    listEl.innerHTML = items
      .map((it, idx) => {
        const isCat = it.kind === 'catalog';
        return `<li class="imp-item${it.blocked ? ' is-blocked' : ''}" data-imp-idx="${idx}">
          <div class="imp-item-top">
            <div class="imp-item-meta">
              ${badgeFor(it)}
              ${it.loadingMeta ? `<span class="small muted">${h('获取视频信息中…', 'Fetching title…')}</span>` : ''}
              ${it.insecureHttp && !it.blocked ? `<span class="imp-warn-tag">${h('⚠ http:// 链接可能被浏览器拦截', '⚠ http:// may be blocked')}</span>` : ''}
              ${it.embedWarn && !it.blocked ? `<span class="imp-warn-tag">${h('⚠ 该视频可能私享或禁止站外嵌入，建议换歌词版链接', '⚠ Video may be private or block embeds — try a lyric video')}</span>` : ''}
            </div>
            <div class="imp-item-ops">
              <button type="button" class="imp-ic" data-imp-up="${idx}" ${idx === 0 ? 'disabled' : ''} aria-label="${esc(t('上移', 'Move up'))}">↑</button>
              <button type="button" class="imp-ic" data-imp-dn="${idx}" ${idx === items.length - 1 ? 'disabled' : ''} aria-label="${esc(t('下移', 'Move down'))}">↓</button>
              <button type="button" class="imp-ic" data-imp-rm="${idx}" aria-label="${esc(t('移除', 'Remove'))}">✕</button>
            </div>
          </div>
          ${
            it.blocked
              ? `<p class="small imp-block-msg">${esc(it.title)} — ${esc(it.blockReason || '')}</p>`
              : isCat
                ? `<div class="imp-cat-row"><b class="title-font">${esc(it.title)}</b>${it.artist ? `<span class="small muted"> · ${esc(it.artist)}</span>` : ''}<span class="small muted">（${h('自动使用曲库完整歌词与评鉴信息', 'Uses catalog lyrics & review')}）</span></div>`
                : `<div class="imp-fields">
                    <input type="text" class="imp-in imp-in-t" maxlength="${EXT_TITLE_MAX_CHARS}" data-imp-edit="title" data-idx="${idx}" value="${esc(it.title)}" placeholder="${esc(t('歌名', 'Song title'))}" />
                    <input type="text" class="imp-in imp-in-a" maxlength="${EXT_ARTIST_MAX_CHARS}" data-imp-edit="artist" data-idx="${idx}" value="${esc(it.artist)}" placeholder="${esc(t('音乐人 / 备注（可选）', 'Artist / notes (optional)'))}" />
                  </div>
                  <div class="imp-extras">
                    <details class="imp-lyr-det"${it.lyr ? ' open' : ''}>
                      <summary class="small muted">${h(it.lyr ? '编辑歌词（可选）' : '＋ 附歌词（可选）', it.lyr ? 'Edit lyrics' : '+ Lyrics (optional)')}</summary>
                      <textarea class="imp-in" rows="3" maxlength="${EXT_LYR_MAX_CHARS}" data-imp-edit="lyr" data-idx="${idx}" placeholder="${esc(t('可粘贴歌词用于电视字幕与歌词区显示', 'Optional lyrics for TV overlay'))}">${esc(it.lyr)}</textarea>
                    </details>
                    ${
                      it.kind === 'yt' || (it.kind === 'audio' && !it.insecureHttp) || (it.kind === 'upload' && it.publicUpload)
                        ? `<span class="imp-sub-chk small muted">${h('保存后自动同步至「最新收录」（待评鉴）', 'Auto-published to “New” (Unreviewed)')}</span>`
                        : ''
                    }
                  </div>`
          }
        </li>`;
      })
      .join('');
    syncTargetPicker();
  }

  async function runParse() {
    const raw = ta.value;
    const parsed = parseImportInput(raw);
    genericCandidates = parsed.genericUrls;

    const alerts: string[] = [];
    if (parsed.rejected.length) {
      alerts.push(
        `<div class="imp-alert imp-alert--err">${h(
          `已拦截 ${parsed.rejected.length} 条不安全协议链接（仅支持 https:// 或 http://）。`,
          `Blocked ${parsed.rejected.length} unsafe protocol link(s). Only http(s):// links are allowed.`,
        )}</div>`,
      );
    }
    if (parsed.playlistLinks.length) {
      alerts.push(
        `<div class="imp-alert imp-alert--warn">${h(
          '检测到 YouTube 播放列表链接：暂不支持整张列表导入，请粘贴单曲视频链接。',
          'YouTube playlist URLs are not supported yet — please paste individual video links.',
        )}</div>`,
      );
    }
    if (parsed.invalidYoutubeLinks.length) {
      alerts.push(
        `<div class="imp-alert imp-alert--warn">${h(
          `有 ${parsed.invalidYoutubeLinks.length} 条 YouTube 链接无法识别出单曲视频编号，请检查链接是否完整。`,
          `${parsed.invalidYoutubeLinks.length} YouTube link(s) had no valid video ID — please check the URL.`,
        )}</div>`,
      );
    }
    alertsBox.innerHTML = alerts.join('');
    parseStat.textContent = parsed.duplicates
      ? t(`已自动去重 ${parsed.duplicates} 条重复链接`, `Deduplicated ${parsed.duplicates} duplicate link(s)`)
      : '';

    // 保留用户已编辑的贴入项内容，并保留手动添加 / 本地上传项
    const prevByKey = new Map(items.map((x) => [x.key, x]));
    const keptNonPaste = items.filter((x) => x.source !== 'paste');
    const idxMap = await songIndex().catch(() => null);
    if (signal.aborted) return;

    const nextPaste: DraftItem[] = [];
    const toFetch: DraftItem[] = [];

    for (const p of parsed.items) {
      if (p.kind === 'yt') {
        const key = `yt:${p.vid}`;
        const prev = prevByKey.get(key);
        if (prev) {
          checkBethel(prev);
          nextPaste.push(prev);
          continue;
        }
        if (isBethelVid(p.vid)) {
          const it: DraftItem = {
            key,
            source: 'paste',
            kind: 'yt',
            id: p.id,
            vid: p.vid,
            url: p.url,
            title: `YouTube (${p.vid})`,
            artist: '',
            lyr: '',
          };
          checkBethel(it);
          nextPaste.push(it);
          continue;
        }
        const catId = songIdByYoutubeVid(p.vid);
        if (catId) {
          const row = idxMap?.get(catId);
          nextPaste.push({
            key,
            source: 'paste',
            kind: 'catalog',
            id: row?.[0] ?? catId,
            vid: p.vid,
            url: p.url,
            title: row?.[1] ?? catId,
            artist: row?.[3] ?? '',
            score: row?.[5] || undefined,
            lyr: '',
          });
          continue;
        }
        const it: DraftItem = {
          key,
          source: 'paste',
          kind: 'yt',
          id: p.id,
          vid: p.vid,
          url: p.url,
          title: `YouTube (${p.vid})`,
          artist: '',
          lyr: '',
          loadingMeta: true,
        };
        nextPaste.push(it);
        toFetch.push(it);
      } else {
        const key = p.id;
        const prev = prevByKey.get(key);
        if (prev) {
          checkBethel(prev);
          nextPaste.push(prev);
          continue;
        }
        const it: DraftItem = {
          key,
          source: 'paste',
          kind: 'audio',
          id: p.id,
          url: p.url,
          title: p.title,
          artist: '',
          lyr: '',
          insecureHttp: p.insecureHttp,
        };
        checkBethel(it);
        nextPaste.push(it);
      }
    }

    const pasteIds = new Set(nextPaste.map((x) => x.id));
    items = [...nextPaste, ...keptNonPaste.filter((x) => !pasteIds.has(x.id))];
    renderGeneric();
    renderList();

    for (const it of toFetch) {
      if (!it.vid) continue;
      void fetchYoutubeOembed(it.vid).then((meta) => {
        if (signal.aborted) return;
        it.loadingMeta = false;
        if (meta) {
          if (meta.forbidden) it.embedWarn = true;
          if (meta.title) {
            const cleaned = cleanImportedMetadata(meta.title, meta.author || '');
            if (!it.userEditedTitle && cleaned.title) it.title = cleaned.title;
            if (!it.userEditedArtist && cleaned.artist) it.artist = cleaned.artist;
          }
        }
        checkBethel(it);
        renderList();
      });
    }
  }

  function openPanel(detail?: { text?: string; playlistId?: string; tab?: 'paste' | 'upload' }) {
    panel.hidden = false;
    doneBox.hidden = true;
    preferredPlaylistId = detail?.playlistId ?? '';
    setTab(detail?.tab ?? 'paste');
    if (detail?.text) {
      ta.value = detail.text;
      void runParse();
    } else {
      syncTargetPicker();
    }
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if ((detail?.tab ?? 'paste') === 'paste') ta.focus();
  }

  function discardUnsavedUploads() {
    let removedAny = false;
    items = items.filter((it) => {
      if (it.source === 'upload' && it.discard) {
        const fn = it.discard;
        it.discard = undefined;
        void fn().catch(() => {});
        removedAny = true;
        return false;
      }
      return true;
    });
    if (removedAny) renderList();
  }

  function closePanel() {
    discardUnsavedUploads();
    panel.hidden = true;
  }

  const saveItems = makeSaveItems({
    mode, signal, ta, parseStat, alertsBox, doneBox, doneMsg, plSel, newNameIn, openNewLink, withdrawBtn, openPlLink, promotedGenericUrls,
    get items() { return items; }, set items(v) { items = v; },
    get genericCandidates() { return genericCandidates; }, set genericCandidates(v) { genericCandidates = v; },
    get lastSaved() { return lastSaved; }, set lastSaved(v) { lastSaved = v; },
    renderList, renderGeneric,
  });

  // 外部事件与按钮触发打开
  window.addEventListener(
    'tovcore:open-import',
    (e) => openPanel((e as CustomEvent<{ text?: string; playlistId?: string; tab?: 'paste' | 'upload' }>).detail),
    { signal },
  );
  document.addEventListener(
    'click',
    (e) => {
      const trigger = (e.target as HTMLElement).closest<HTMLElement>('[data-open-import]');
      if (!trigger) return;
      e.preventDefault();
      openPanel({
        playlistId: trigger.dataset.playlistId || undefined,
        tab: trigger.dataset.tab === 'upload' ? 'upload' : 'paste',
      });
    },
    { signal },
  );

  ta.addEventListener(
    'input',
    () => {
      clearTimeout(parseTimer);
      parseTimer = setTimeout(() => void runParse(), 180);
    },
    { signal },
  );
  ta.addEventListener(
    'paste',
    () => {
      clearTimeout(parseTimer);
      parseTimer = setTimeout(() => void runParse(), 30);
    },
    { signal },
  );

  plSel?.addEventListener(
    'change',
    () => {
      preferredPlaylistId = plSel.value;
      if (newNameIn) {
        newNameIn.hidden = plSel.value !== '__new__';
        if (!newNameIn.hidden) newNameIn.focus();
      }
      syncTargetPicker();
    },
    { signal },
  );

  upFile.addEventListener(
    'change',
    () => {
      const f = upFile.files?.[0];
      upMsg.textContent = '';
      if (f) {
        const okExt = /\.(mp3|m4a)$/i.test(f.name);
        if (!okExt) {
          upMsg.textContent = t('仅支持 MP3 或 M4A 音频文件', 'Only MP3 or M4A audio files are supported');
          upFile.value = '';
        } else if (f.size > AUDIO_MAX) {
          upMsg.textContent = t('文件超过 20MB 限制', 'File exceeds the 20 MB limit');
          upFile.value = '';
        } else if (!upTitle.value.trim()) {
          upTitle.value = f.name.replace(/\.(mp3|m4a)$/i, '').replace(/^\d+[\s._-]+/, '').replace(/[_+]+/g, ' ').trim().slice(0, EXT_TITLE_MAX_CHARS);
        }
      }
      syncUploadReady();
    },
    { signal },
  );
  upAgree.addEventListener('change', syncUploadReady, { signal });

  panel.addEventListener(
    'input',
    (e) => {
      const target = e.target as HTMLInputElement | HTMLTextAreaElement;
      const field = target.dataset.impEdit as 'title' | 'artist' | 'lyr' | undefined;
      if (!field) return;
      const idx = Number(target.dataset.idx);
      const it = items[idx];
      if (!it) return;
      if (field === 'title') {
        it.title = target.value;
        it.userEditedTitle = true;
      } else if (field === 'artist') {
        it.artist = target.value;
        it.userEditedArtist = true;
      } else if (field === 'lyr') {
        it.lyr = target.value;
      }
      const wasBlocked = !!it.blocked;
      checkBethel(it);
      if (wasBlocked !== !!it.blocked) renderList();
    },
    { signal },
  );

  panel.addEventListener(
    'click',
    async (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!btn) return;
      const ds = btn.dataset;

      if (ds.impClose !== undefined) return closePanel();
      if (ds.impTab === 'paste' || ds.impTab === 'upload') return setTab(ds.impTab);

      if (ds.impClip !== undefined) {
        try {
          const clip = await navigator.clipboard.readText();
          if (!clip) {
            toast(t('剪贴板为空', 'Clipboard is empty'));
            return;
          }
          ta.value = ta.value.trim() ? `${ta.value.trim()}\n${clip}` : clip;
          void runParse();
        } catch {
          toast(t('无法读取剪贴板，请直接长按/Ctrl+V 粘贴到输入框', 'Clipboard access denied — paste directly into the box'));
          ta.focus();
        }
        return;
      }

      if (ds.impClear !== undefined) {
        ta.value = '';
        items = items.filter((x) => x.source === 'upload');
        genericCandidates = [];
        promotedGenericUrls.clear();
        alertsBox.innerHTML = '';
        parseStat.textContent = '';
        renderGeneric();
        renderList();
        return;
      }

      if (ds.genAdd) {
        const row = btn.closest<HTMLElement>('[data-gen-url]');
        const url = ds.genAdd;
        const titleIn = row?.querySelector<HTMLInputElement>('[data-gen-title]');
        const title = (titleIn?.value.trim() || defaultTitleFromAudioUrl(url)).slice(0, EXT_TITLE_MAX_CHARS);
        const parsed = parseSafeHttpUrl(url);
        if (!parsed) return;
        promotedGenericUrls.add(url);
        const id = makeUrlTrackId(parsed.href);
        if (!items.some((x) => x.id === id)) {
          const it: DraftItem = {
            key: id,
            source: 'manual',
            kind: 'audio',
            id,
            url: parsed.href,
            title,
            artist: '',
            lyr: '',
            insecureHttp: parsed.protocol === 'http:',
          };
          checkBethel(it);
          items.push(it);
        }
        renderGeneric();
        renderList();
        return;
      }

      if (ds.impUp !== undefined) {
        const idx = Number(ds.impUp);
        if (idx > 0) {
          [items[idx - 1], items[idx]] = [items[idx], items[idx - 1]];
          renderList();
        }
        return;
      }
      if (ds.impDn !== undefined) {
        const idx = Number(ds.impDn);
        if (idx >= 0 && idx < items.length - 1) {
          [items[idx], items[idx + 1]] = [items[idx + 1], items[idx]];
          renderList();
        }
        return;
      }
      if (ds.impRm !== undefined) {
        const idx = Number(ds.impRm);
        if (idx >= 0 && idx < items.length) {
          const [removed] = items.splice(idx, 1);
          if (removed?.url) promotedGenericUrls.delete(removed.url);
          if (removed?.discard) void removed.discard().catch(() => {});
          renderGeneric();
          renderList();
        }
        return;
      }

      if (ds.impSignin !== undefined) {
        document.getElementById('auth-btn')?.click();
        return;
      }

      if (ds.impUpGo !== undefined) {
        const file = upFile.files?.[0];
        if (!file || !upAgree.checked || uploading) return;
        const fallbackTitle = stripLeadingTrackNumber(file.name.replace(/\.(mp3|m4a)$/i, '')) || file.name.replace(/\.(mp3|m4a)$/i, '');
        const title = (upTitle.value.trim() || fallbackTitle).slice(0, EXT_TITLE_MAX_CHARS);
        const artist = upArtist.value.trim().slice(0, EXT_ARTIST_MAX_CHARS);
        const lyr = upLyr.value.trim().slice(0, EXT_LYR_MAX_CHARS);
        const wantPublic = upPublic.checked;
        if (isBethelText(title, artist, file.name)) {
          upMsg.textContent = t('该音频命中 Bethel 过滤名单，无法上传', 'Blocked by Bethel filter');
          return;
        }
        uploading = true;
        syncUploadReady();
        upMsg.textContent = t('上传中…', 'Uploading…');
        try {
          const owner = accountWriteOwner();
          if (wantPublic) {
            const res = await uploadCommunityAudioFile(file, owner);
            if (signal.aborted) return;
            const url = mediaUrl(res.path);
            const codeMatch = /\/([a-z0-9]{12})\.(?:mp3|m4a)$/i.exec(res.path);
            const id = codeMatch ? `u:${codeMatch[1]}` : makeUrlTrackId(url);
            items.push({
              key: id,
              source: 'upload',
              kind: 'upload',
              id,
              url,
              audioPath: res.path,
              publicUpload: true,
              title,
              artist,
              lyr,
            });
          } else {
            const res = await uploadUserAudioFile(file, owner);
            if (signal.aborted) {
              void res.discard().catch(() => {});
              return;
            }
            const url = mediaUrl(res.path);
            const id = makeUrlTrackId(url);
            items.push({
              key: id,
              source: 'upload',
              kind: 'upload',
              id,
              url,
              publicUpload: false,
              title,
              artist,
              lyr,
              discard: res.discard,
            });
          }
          upFile.value = '';
          upTitle.value = '';
          upArtist.value = '';
          upLyr.value = '';
          upAgree.checked = false;
          upMsg.textContent = t('已上传并加入下方待存列表', 'Uploaded and added below');
          renderList();
          toast(t('音频上传成功', 'Audio uploaded'));
        } catch (err) {
          upMsg.textContent = t(`上传失败：${(err as Error).message}`, `Upload failed: ${(err as Error).message}`);
        } finally {
          uploading = false;
          syncUploadReady();
        }
        return;
      }

      if (ds.impSave !== undefined) return void saveItems(false);
      if (ds.impSaveNew !== undefined) return void saveItems(true);

      if (ds.impCast !== undefined && lastSaved) {
        const p = getPlaylist(lastSaved.playlistId);
        if (p) openTvCast({ name: p.name, songs: p.songs, plan: p.plan });
        return;
      }

      if (ds.impGroup !== undefined && lastSaved) {
        const p = getPlaylist(lastSaved.playlistId);
        if (p) void openWebGroupShareForPlaylist(p);
        return;
      }

      if (ds.impPlay !== undefined && lastSaved) {
        const p = getPlaylist(lastSaved.playlistId);
        if (!p) return;
        const tracks = await P.tracksFromIds(p.songs, p.plan?.videos, p.plan?.ext);
        if (!tracks.length) {
          toast(t('这张歌单暂时没有可播放的曲目', 'No playable tracks in this playlist'));
          return;
        }
        setWebActivePlaylistId(p.id);
        P.playNow(tracks, 0, { from: 'playlist' });
        if (tracks.some((x) => Boolean(x.v) || x.id.startsWith('yt:')) && !document.documentElement.classList.contains('pl-open')) {
          document.querySelector<HTMLElement>('[data-pl-open]')?.click();
        }
        return;
      }

      if (ds.impWithdraw !== undefined && lastSaved?.publishedIds.length) {
        const ids = [...lastSaved.publishedIds];
        lastSaved.publishedIds.length = 0;
        if (withdrawBtn) withdrawBtn.hidden = true;
        const resList = await Promise.all(ids.map((id) => withdrawCommunitySong(id)));
        const okN = resList.filter((r) => r.ok).length;
        toast(
          okN > 0
            ? t(`已从「最新收录」撤回 ${okN} 首（歌单内保留）`, `Unpublished ${okN} song(s) from “New” (kept in playlist)`)
            : t('撤回公开失败，请稍后再试', 'Could not unpublish. Please try again.'),
        );
        return;
      }

      if (ds.impUndo !== undefined && lastSaved) {
        const snap = lastSaved;
        lastSaved = null;
        if (snap.createdNew) {
          deletePlaylist(snap.playlistId);
          if (mode === 'pick') {
            try {
              if (snap.prevCurPick) localStorage.setItem(PICK_CUR_KEY, snap.prevCurPick);
              else localStorage.removeItem(PICK_CUR_KEY);
            } catch {}
          }
        } else {
          updatePlaylist(snap.playlistId, (q) => {
            q.songs = snap.prevSongs;
            if (snap.prevPlan) q.plan = snap.prevPlan;
            else delete q.plan;
          });
        }
        if (snap.uploadedUrls.length) cleanupUnusedUploadedAudio(snap.uploadedUrls, snap.discards);
        doneBox.hidden = true;
        toast(t('已撤回本次导入', 'Import undone'));
      }
    },
    { signal },
  );

  onAuthChange(() => syncUploadAuth(), signal);
  window.addEventListener('tovcore:store', () => { if (!panel.hidden) syncTargetPicker(); }, { signal });
  syncUploadAuth();
  const qs = new URLSearchParams(location.search);
  const prefill = qs.get('import');
  let pendingImportText = '';
  try {
    pendingImportText = sessionStorage.getItem('tovcore:pending-import-text') || '';
    if (pendingImportText) sessionStorage.removeItem('tovcore:pending-import-text');
  } catch {}
  signal.addEventListener('abort', () => discardUnsavedUploads(), { once: true });
  window.addEventListener('hashchange', () => {
    if (location.hash === '#add') openPanel({ tab: 'paste' });
  }, { signal });
  if (prefill !== null) {
    const explicitLinkText = prefill && prefill !== '1' && prefill !== 'true' ? prefill : '';
    openPanel({ text: pendingImportText || explicitLinkText || undefined, tab: 'paste' });
  } else if (pendingImportText) {
    openPanel({ text: pendingImportText, tab: 'paste' });
  } else if (location.hash === '#add') {
    openPanel({ tab: 'paste' });
  }
});
