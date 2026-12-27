// /playlists 页客户端脚本（从 playlists.astro 原样拆出）
import { theoPill } from '../../lib/icons';
import { t, h, lang, onLang } from '../../scripts/i18n';
import {
  playlists, createPlaylist, updatePlaylist, deletePlaylist, marked, toggleMark, toggleInPlaylist, addToPlaylist,
  songIndex, toast, setPublishState, plName, type Playlist, type Row,
} from '../../scripts/store';
import { getUser, onAuthChange } from '../../scripts/auth';
import { songLyrics } from '../../scripts/staticlyrics';
import { publicUrl, setPublished, myProfile, setDisplayName, nameDialog } from '../../scripts/public';
import { share } from '../../scripts/share';
import { ICON_SHUFFLE } from '../../lib/icons';
import { hasAudio } from '../../scripts/audio-client';
import {
  cleanExtMap, hasPrivateUploadedAudio, isCustomTrackId, isOriginalId, isPrivateUploadedExtEntry, isUploadedMediaUrl, isUrlExtId, isYtExtId, originalCode, ytExtVid,
  type ExtTrackMap,
} from '../../lib/ext-tracks';
import { cleanupUnusedUploadedAudio, uploadedAudioUrlsInPlaylist } from '../../scripts/user-audio-cleanup';
import { planText, type Plan } from '../../scripts/plan';
import { onPage } from '../../scripts/page';
import { mosaic } from '../../scripts/plcover';
import { cachedList, clearCached, autoSave, setAutoSave, type Cached } from '../../scripts/audiocache';
import { playNow, playIds, blockArtist, blockLabel } from '../../scripts/player';
import { loadPool, artistKindOf } from '../../scripts/reco';
import { fetchSetlistFlow, queueRecoSignal, type CloudTrackCard } from '../../scripts/cloud-reco';
import { openTvCast } from '../../scripts/tv-cast';
import { openWebGroupShareForPlaylist } from '../../scripts/group-host-web';

onPage('[data-page="playlists"]', (_el, signal) => {

  // 我的主页 + 公开署名（D-60）：登录后才有；署名显示在公开歌单和个人页上
  async function renderMe() {
    const bar = document.getElementById('me-bar')!;
    if (!getUser()) { bar.hidden = true; return; }
    let me;
    try { me = await myProfile(); } catch { bar.hidden = true; return; }
    bar.innerHTML = `${h('我的主页', 'My page')}：<a href="/u/${me.code}">tovcore.com/u/${me.code}</a>
      · ${h('公开署名', 'Public name')}：<strong>${esc(me.name || t('弟兄姊妹', 'A fellow believer'))}</strong>
      <button type="button" class="linkbtn" id="me-rename">${h('改', 'Edit')}</button>`;
    bar.hidden = false;
    document.getElementById('me-rename')!.addEventListener('click', async () => {
      const n = await nameDialog(t('公开歌单上显示的名字（可以写教会或团队名）：', 'Name shown on your published playlists (a church or team name is fine):'), me.name);
      if (n == null) return;
      try { await setDisplayName(n); toast(t('署名已改', 'Name updated')); renderMe(); }
      catch { toast(t('没改成，请检查网络后再试', 'Couldn’t update. Check your connection and try again')); }
    });
  }
  onAuthChange(() => renderMe(), signal);


  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const fmtDate = (d: number) => new Date(d).toLocaleDateString(lang() === 'en' ? 'en-US' : 'zh-CN', { month: lang() === 'en' ? 'short' : 'numeric', day: 'numeric' });
  let idx: Map<string, Row> = new Map();
  let playlistQuery = '';
  let playlistSort: 'recent' | 'name' = 'recent';

  const songCell = (id: string, ext?: ExtTrackMap) => {
    const meta = ext?.[id];
    if (isYtExtId(id)) {
      const vid = ytExtVid(id);
      const title = meta?.t || `YouTube (${vid})`;
      return `<span class="t title-font">${esc(title)}</span>` +
        (meta?.a ? `<span class="a small muted">${esc(meta.a)}</span>` : '') +
        `<span class="ext-tag ext-tag--yt">${h('YouTube 外链 · 未评鉴', 'YouTube · Unreviewed')}</span>` +
        (vid ? `<a class="small ext-lnk" href="https://www.youtube.com/watch?v=${encodeURIComponent(vid)}" target="_blank" rel="noopener">YouTube ↗</a>` : '');
    }
    if (isUrlExtId(id)) {
      const title = meta?.t || t('外部音频', 'External audio');
      const isUp = meta?.k === 'upload' || isUploadedMediaUrl(meta?.u);
      return `<span class="t title-font">${esc(title)}</span>` +
        (meta?.a ? `<span class="a small muted">${esc(meta.a)}</span>` : '') +
        `<span class="ext-tag">${isUp ? h('自传音频', 'Uploaded audio') : h('外部音频链接', 'External audio URL')}</span>`;
    }
    if (isOriginalId(id)) {
      const code = originalCode(id);
      const title = meta?.t || id;
      return `<a class="t title-font" href="/o/${encodeURIComponent(code)}">${esc(title)}</a>` +
        (meta?.a ? `<span class="a small muted">${esc(meta.a)}</span>` : '') +
        `<span class="ext-tag">${h('原创诗歌', 'Original song')}</span>`;
    }
    const r = idx.get(id);
    if (!r) return `<span class="muted">${h('（这首歌已不在目录里）', '(This song is no longer in the catalog)')}</span>`;
    return `<a class="t title-font" href="/song/${id}">${esc(r[1])}</a><span class="a small muted">${esc(r[3])}</span>` +
      `<span class="th small">${theoPill(r[5])}</span>`;
  };

  const titleOf = (id: string, ext?: ExtTrackMap) => {
    const meta = ext?.[id];
    if (meta?.t) return meta.t + (meta.a ? t(`（${meta.a}）`, ` (${meta.a})`) : '');
    const r = idx.get(id);
    return r ? r[1] + (r[3] ? t(`（${r[3]}）`, ` (${r[3]})`) : '') : id;
  };

  const canPlayRow = (id: string, p?: Playlist) => {
    if (isYtExtId(id)) return true;
    if (isUrlExtId(id)) return !!p?.plan?.ext?.[id]?.u;
    if (isOriginalId(id)) return true;
    return hasAudio(id) || !!p?.plan?.videos?.[id];
  };

  // 公开了才有链接（D-54 / D-141）；还没短码时复制文字不带链接
  const linkOf = (p: Playlist) => (p.published && p.code ? publicUrl(p.code) : '');

  function textOf(p: Playlist) {
    const fmt = (id: string) => titleOf(id, p.plan?.ext);
    if (p.plan) return planText(p.name, p.songs, p.plan, fmt, linkOf(p)).trimEnd();
    const lines = p.songs.map((id, i) => `${i + 1}. ${fmt(id)}`);
    return `${plName(p.name)}\n${lines.join('\n')}\n${linkOf(p)}`.trimEnd();
  }

  async function copy(text: string, msg: string) {
    try { await navigator.clipboard.writeText(text); toast(msg); }
    catch { prompt(t('复制下面的内容：', 'Copy this:'), text); }
  }

  // 歌单里还没歌词的歌（同安卓 MissingLyrics，D-302）：每首查一次用户歌词，结果记着；点「填词」打开填歌词框
  const lyrOk = new Map<string, Promise<boolean>>();
  const hasLyrics = (id: string) => {
    if (!lyrOk.has(id)) lyrOk.set(id, songLyrics(id)
      .then(({ data }) => (data ?? []).some((x: { status: string }) => x.status !== 'hidden')).catch(() => true));
    return lyrOk.get(id)!;
  };
  function missingLyrics() {
    document.querySelectorAll<HTMLElement>('[data-mlyr]').forEach(async (box) => {
      const ids = (box.dataset.mlyr ?? '').split(',').filter((id) => id && idx.get(id));
      const miss = (await Promise.all(ids.map(async (id) => ((await hasLyrics(id)) ? '' : id)))).filter(Boolean);
      if (!box.isConnected || !miss.length) return;
      box.innerHTML = `<b>${h(`${miss.length} 首还没有歌词，歌词本里会空着`, `${miss.length} ${miss.length === 1 ? 'song has' : 'songs have'} no lyrics yet — they'll be blank in the lyrics book`)}</b><ul>${miss.map((id) => `<li><span>${esc(idx.get(id)![1])}</span><button type="button" class="linkbtn" data-lyrics-edit="${id}" data-title="${esc(idx.get(id)![1])}" data-artist="${esc(idx.get(id)![3] || '')}">${h('填词', 'Add lyrics')}</button></li>`).join('')}</ul>`;
      box.hidden = false;
    });
  }

  // 一行歌：i 是顺序里的位置；first / last 决定上下移按钮能不能点
  const row = (id: string, i: number, first: boolean, last: boolean, p: Playlist) => `
          <li><span class="no">${i + 1}</span>${canPlayRow(id, p) ? `<button type="button" class="rplay" data-play-ids data-start="${esc(id)}" aria-label="${t('播放', 'Play')}">▶︎</button>` : '<span class="rplay"></span>'}<span class="cell">${songCell(id, p.plan?.ext)}</span>
            <span class="ops">
              <button type="button" data-op="up" data-i="${i}" aria-label="${t('上移', 'Move up')}" ${first ? 'disabled' : ''}>↑</button>
              <button type="button" data-op="down" data-i="${i}" aria-label="${t('下移', 'Move down')}" ${last ? 'disabled' : ''}>↓</button>
              <button type="button" data-op="rm" data-i="${i}" aria-label="${t('移出歌单', 'Remove from playlist')}">✕</button>
            </span></li>`;

  // 主题句 / 讲道经文（D-144）：卡片上直接写，可不填，离开输入框就存
  const metaRow = (p: Playlist) => `<p class="plantheme">
          <input type="text" data-meta="theme" maxlength="100" value="${esc(p.plan?.theme ?? '')}" placeholder="${t('主题句（可不填）', 'Theme (optional)')}" aria-label="${t('主题句', 'Theme')}" />
          <input type="text" data-meta="text" maxlength="100" value="${esc(p.plan?.text ?? '')}" placeholder="${t('讲道经文（可不填）', 'Scripture (optional)')}" aria-label="${t('讲道经文', 'Scripture')}" />
        </p>`;

  let selecting = false; const picked = new Set<string>();   // 收藏多选（D-451）
  let poolAsked = false; // 屏蔽名单分组要的音乐人类别（D-399），只拉一次
  const openFlows = new Set<string>();
  const flowCache = new Map<string, CloudTrackCard[]>();
  const openSearchPls = new Set<string>();
  const plSearchTerms = new Map<string, string>();

  function renderPlSearchResultsHtml(pl: Playlist, rawQuery: string): string {
    const q = rawQuery.trim();
    if (!q) {
      return `<p class="small muted pl-sadd-hint">${h('输入歌名或音乐人直接搜索加入此歌单，或点下方「＋ 粘贴链接」。', 'Search by title or artist to add to this playlist, or use “+ Paste link” below.')}</p>`;
    }
    if (/https?:\/\/|youtu\.be\/|youtube\.com\//i.test(q)) {
      return `<div class="pl-sadd-url">
        <span class="small">${h('检测到链接，可直接粘贴添加到此歌单', 'Link detected — paste directly into this playlist')}</span>
        <button type="button" class="btn btn--primary sm" data-open-import data-playlist-id="${esc(pl.id)}">${h('粘贴链接添加', 'Paste link')}</button>
      </div>`;
    }
    const ql = q.toLocaleLowerCase();
    const hits: Array<{ id: string; r: Row; rank: number }> = [];
    for (const [sid, r] of idx.entries()) {
      const title = (r[1] || '').toLocaleLowerCase();
      const artist = (r[3] || '').toLocaleLowerCase();
      const titleEn = (r[2] || '').toLocaleLowerCase();
      if (!title.includes(ql) && !artist.includes(ql) && !titleEn.includes(ql)) continue;
      const rank = title.startsWith(ql) || titleEn.startsWith(ql) ? 0 : title.includes(ql) ? 1 : 2;
      hits.push({ id: sid, r, rank });
      if (hits.length >= 60) break;
    }
    hits.sort((a, b) => a.rank - b.rank || (b.r[5] ?? 0) - (a.r[5] ?? 0));
    const top = hits.slice(0, 10);
    if (!top.length) {
      return `<div class="pl-sadd-url">
        <span class="small muted">${h('没搜到这首歌？可以直接粘贴 YouTube 链接加入本歌单。', 'Not found? Paste a YouTube link to add it.')}</span>
        <button type="button" class="btn sm" data-open-import data-playlist-id="${esc(pl.id)}">${h('＋ 粘贴链接', '+ Paste link')}</button>
      </div>`;
    }
    return `<ul class="pl-sadd-list">${top.map(({ id: sid, r }) => {
      const added = pl.songs.includes(sid);
      return `<li>
        ${hasAudio(sid) ? `<button type="button" class="rplay" data-sadd-play="${esc(sid)}" aria-label="${t('试听', 'Preview')}">▶︎</button>` : '<span class="rplay"></span>'}
        <span class="cell"><a class="t title-font" href="/song/${esc(sid)}">${esc(r[1])}</a><span class="a small muted">${esc(r[3])}</span><span class="th small">${theoPill(r[5])}</span></span>
        <button type="button" class="btn ${added ? '' : 'btn--primary'} sm pl-sadd-btn" data-sadd-toggle="${esc(sid)}" data-sadd-pl="${esc(pl.id)}">${added ? h('✓ 已加入', '✓ Added') : h('＋ 加入', '+ Add')}</button>
      </li>`;
    }).join('')}</ul>`;
  }

  function renderFlowRows(plId: string, songs: CloudTrackCard[]) {
    const box = document.querySelector<HTMLElement>(`[data-flow-pl="${CSS.escape(plId)}"] .flow-rows`);
    if (!box) return;
    if (!songs.length) {
      box.innerHTML = `<li class="small muted">${h('暂无更多流向建议', 'No additional suggestions')}</li>`;
      return;
    }
    box.innerHTML = songs.slice(0, 5).map((c) => {
      const ttl = lang() === 'en' && c.te ? c.te : c.t;
      const why = lang() === 'en' ? c.we || c.wz || '' : c.wz || c.we || '';
      return `<li class="flow-row">
        <a class="flow-main" href="/song/${encodeURIComponent(c.id)}">
          <span><b>${esc(ttl)}</b> <span class="tpill">★ ${c.th.toFixed(1)}</span></span>
          <small class="muted">${esc(c.a)}${why ? ` · <span class="flow-why">${esc(why)}</span>` : ''}</small>
        </a>
        <span class="flow-acts">
          <button type="button" class="btn flow-play" data-flow-play="${esc(c.id)}" aria-label="${esc(t(`试听 ${ttl}`, `Preview ${ttl}`))}">▶</button>
          <button type="button" class="btn btn--primary flow-add" data-flow-add="${esc(c.id)}" data-flow-target="${esc(plId)}">＋ ${h('加进歌单', 'Add')}</button>
        </span>
      </li>`;
    }).join('');
  }

  function loadFlowFor(plId: string, songIds: string[]) {
    const catalogIds = songIds.filter((id) => !isCustomTrackId(id));
    if (!catalogIds.length) { renderFlowRows(plId, []); return; }
    const key = `${plId}:${lang()}:${catalogIds.join(',')}`;
    const cached = flowCache.get(key);
    if (cached) { renderFlowRows(plId, cached); return; }
    const box = document.querySelector<HTMLElement>(`[data-flow-pl="${CSS.escape(plId)}"] .flow-rows`);
    if (box) box.innerHTML = `<li class="small muted">${h('正在按敬拜流向与歌单共现计算…', 'Computing worship flow suggestions…')}</li>`;
    void fetchSetlistFlow(catalogIds).then((items) => {
      if (signal.aborted) return;
      flowCache.set(key, items);
      renderFlowRows(plId, items);
    });
  }

  function render() {
    const allPlaylists = playlists();
    const query = playlistQuery.trim().toLocaleLowerCase();
    const ps = allPlaylists.filter((p) => !query || [plName(p.name), ...p.songs.flatMap((id) => {
      const meta = p.plan?.ext?.[id];
      if (meta) return [meta.t, meta.a || ''];
      const r = idx.get(id);
      return r ? [r[1], r[3] || ''] : [id];
    })].some((value) => value.toLocaleLowerCase().includes(query)));
    if (playlistSort === 'name') ps.sort((a, b) => plName(a.name).localeCompare(plName(b.name), lang() === 'en' ? 'en' : 'zh-CN') || b.updated - a.updated);
    else ps.sort((a, b) => b.updated - a.updated);
    document.getElementById('library-playlist-count')!.textContent = String(allPlaylists.length);
    document.getElementById('library-saved-count')!.textContent = String(marked('saved').length);
    const hasFilters = !!playlistQuery.trim() || playlistSort !== 'recent';
    (document.getElementById('clear-library-filters') as HTMLButtonElement).hidden = !hasFilters;
    const box = document.getElementById('lists')!;
    // 统一歌单卡片：不再区分「选歌单」与「听歌歌单」，每张歌单都支持搜歌、贴链接、播放、投电视、小组同屏与歌词投屏
    const card = (p: Playlist) => {
      const catalogIds = p.songs.filter((id) => !isCustomTrackId(id));
      const extJson = esc(JSON.stringify(cleanExtMap(p.plan?.ext) ?? {}));
      const searchOpen = openSearchPls.has(p.id) || p.songs.length === 0;
      const searchVal = plSearchTerms.get(p.id) ?? '';
      return `
      <section class="card pl" id="${p.id}" data-pl="${p.id}" data-ids="${esc(p.songs.join(','))}" data-play-vids="${esc(JSON.stringify(p.plan?.videos ?? {}))}" data-play-ext="${extJson}">
        <div class="plh">
          ${p.songs.length ? mosaic(p.songs, idx) : ''}
          <h2 class="title-font">${esc(plName(p.name))}</h2>
          <span class="small muted">${h(`${p.songs.length} 首 · ${fmtDate(p.updated)} 修改`, `${p.songs.length} ${p.songs.length === 1 ? 'song' : 'songs'} · edited ${fmtDate(p.updated)}`)}</span>
        </div>
        <p class="small state ${!hasPrivateUploadedAudio(p.plan) && p.published ? 'pub' : ''}">${hasPrivateUploadedAudio(p.plan)
          ? h('含自传音频：仅存本机，不自动公开到广场（可直接本机连播或电视播放）。', 'Contains uploaded audio: stays on this device only, not auto-published (ready for local & TV playback).')
          : p.published && p.code
            ? `${h('公开', 'Public')} · <a href="/p/${p.code}">tovcore.com/p/${p.code}</a> · ${h('随时改，公开版跟着变', 'Edits update the public copy')}`
            : getUser() ? h('加了歌就自动公开。', 'Public as soon as it has songs.')
              : h('没登录：只存在这个浏览器。登录后有歌就自动公开、能分享。', 'Not signed in: saved in this browser only. Sign in and it goes public once it has songs.')}</p>
        ${metaRow(p)}
        ${searchOpen ? `<div class="pl-sadd" data-sadd-wrap="${esc(p.id)}">
          <div class="pl-sadd-bar">
            <input type="search" class="pl-sadd-input" data-sadd-input="${esc(p.id)}" value="${esc(searchVal)}" placeholder="${esc(t('搜索歌名、音乐人添加到此歌单…', 'Search songs or artists to add…'))}" autocomplete="off" />
            <button type="button" class="btn sm" data-open-import data-playlist-id="${esc(p.id)}">${h('＋ 粘贴链接', '+ Paste link')}</button>
          </div>
          <div class="pl-sadd-results" data-sadd-results="${esc(p.id)}">${renderPlSearchResultsHtml(p, searchVal)}</div>
        </div>` : ''}
        ${p.songs.length ? `<ol class="rows">${p.songs.map((id, i) => row(id, i, i === 0, i === p.songs.length - 1, p)).join('')}</ol>
        ${catalogIds.length ? `<details class="setlist-flow" data-flow-pl="${esc(p.id)}" data-flow-songs="${esc(catalogIds.join(','))}" ${openFlows.has(p.id) ? 'open' : ''}>
          <summary class="small">${h('智能推荐下一首（按敬拜流向与全站歌单共现）', 'Recommended next songs (by worship flow & playlist co-occurrence)')}</summary>
          <ul class="flow-rows"></ul>
        </details>` : ''}`
        : ''}
        ${p.songs.length ? `<div class="mlyr small" data-mlyr="${esc(catalogIds.join(','))}" hidden></div>` : ''}
        <div class="acts">
          <button type="button" class="btn btn--primary" data-op="search-add">${searchOpen ? h('收起搜歌', 'Hide search') : h('＋ 搜索加歌', '+ Search & add')}</button>
          <button type="button" class="btn" data-open-import data-playlist-id="${esc(p.id)}">${h('＋ 粘贴链接 / 传音频', '+ Paste links / audio')}</button>
          ${p.songs.length ? `<button type="button" class="btn btn--primary" data-op="group-sync">${h('分享给小组', 'Share to Group')}</button>` : ''}
          ${p.songs.length ? `<button type="button" class="btn" data-op="tv">${h('电视播放', 'Play on TV')}</button>` : ''}
          ${p.songs.length ? `<button type="button" class="btn" data-play-ids="${esc(p.songs.join(','))}"><i class="i-play" aria-hidden="true"></i> ${h('播放', 'Play')}</button><button type="button" class="btn" data-play-ids="${esc(p.songs.join(','))}" data-shuffle>${ICON_SHUFFLE} ${h('随机', 'Shuffle')}</button>` : ''}
          ${p.songs.length && p.published && p.code && !hasPrivateUploadedAudio(p.plan) ? `<a class="btn" href="/sing/?c=${p.code}">${h('歌词本', 'Lyrics')}</a>` : ''}
          ${p.songs.length
            ? (p.songs.some((id) => !isCustomTrackId(id) || isOriginalId(id) || !!p.plan?.ext?.[id]?.lyr)
              ? `<a class="btn" href="${p.published && p.code && !hasPrivateUploadedAudio(p.plan) ? `/show/${p.code}` : `/show/?l=${encodeURIComponent(p.id)}`}">${h('歌词投屏', 'Lyrics projection')}</a>`
              : '')
            : ''}
          <button type="button" class="btn" data-op="text" ${p.songs.length ? '' : 'disabled'}>${h('复制为文字', 'Copy as text')}</button>
          <button type="button" class="linkbtn" data-op="rename">${h('改名', 'Rename')}</button>
          <button type="button" class="linkbtn danger" data-op="del">${h('删除', 'Delete')}</button>
        </div>
      </section>`;
    };
    box.innerHTML = ps.length
      ? ps.map(card).join('')
      : allPlaylists.length ? `<div class="card library-empty"><strong>${h('没有找到匹配的歌单', 'No matching playlists')}</strong><p class="small muted">${h('试试歌单名、歌曲名或艺人名，也可以清除筛选。', 'Try a playlist, song, or artist name, or clear the filters.')}</p><button type="button" class="linkbtn" data-clear-library>${h('清除筛选', 'Clear filters')}</button></div>`
        : `<p class="card muted empty-all">${h('还没有歌单。点上方「新建歌单」就能在里面搜索歌曲或粘贴链接，也可以在电台和任意歌曲页点「＋」直接加入。', 'No playlists yet. Click “New playlist” above to search songs or paste links, or tap “+” on Radio or any song.')}</p>`;

    missingLyrics();
    for (const plId of openFlows) {
      const plObj = ps.find((x) => x.id === plId);
      if (plObj && plObj.songs.length) loadFlowFor(plId, plObj.songs);
    }
    const saved = marked('saved');
    renderArtists();
    document.getElementById('saved-n')!.innerHTML = saved.length ? h(`${saved.length} 首`, `${saved.length} ${saved.length === 1 ? 'song' : 'songs'}`) : '';
    document.getElementById('saved-list')!.dataset.ids = saved.join(',');
    document.getElementById('saved-list')!.innerHTML = saved.length
      ? saved.map((id) => `<li>${selecting ? `<input type="checkbox" class="selbox" data-sel="${esc(id)}" ${picked.has(id) ? 'checked' : ''} aria-label="${t('选这首', 'Select')}" />` : ''}${hasAudio(id) || isCustomTrackId(id) ? `<button type="button" class="rplay" data-play-ids data-start="${esc(id)}" aria-label="${t('播放', 'Play')}">▶︎</button>` : '<span class="rplay"></span>'}<span class="cell">${songCell(id)}</span><span class="ops">
          ${!isCustomTrackId(id) ? `<button type="button" class="lyrbtn" data-lyrics-edit="${esc(id)}" data-title="${esc(idx.get(id)?.[1] || '')}" data-artist="${esc(idx.get(id)?.[3] || '')}">${h('歌词', 'Lyrics')}</button>` : ''}
          <button type="button" class="addbtn" data-add="${esc(id)}" aria-label="${t('选入歌单', 'Add to playlist')}"></button>
          <button type="button" data-unsave="${esc(id)}" aria-label="${t('取消收藏', 'Remove from saved')}">✕</button></span></li>`).join('')
      : `<li class="small muted empty">${h('还没有收藏。在歌曲页点「♡ 收藏」。', 'Nothing saved yet. Tap “♡ Save” on a song page.')}</li>`;
    renderSel(saved);
    const skip = marked('skip'); // 不再听（D-94）：没有就整块藏起来
    document.getElementById('skipped')!.hidden = !skip.length;
    document.getElementById('skip-n')!.innerHTML = skip.length ? h(`${skip.length} 首`, `${skip.length} ${skip.length === 1 ? 'song' : 'songs'}`) : '';
    document.getElementById('skip-list')!.innerHTML = skip.map((id) => `<li><span class="rplay"></span><span class="cell">${songCell(id)}</span><span class="ops">
          <button type="button" class="linkbtn" data-unskip="${esc(id)}">${h('恢复', 'Restore')}</button></span></li>`).join('');
    // 屏蔽名单（D-161 / D-399）：按 乐队 / 艺人 / 音乐人（分不出的）/ 发行方 分组；类别要推荐池里的 kinds，拉到后再画一遍
    const block = marked('block'), blockL = marked('blockLabel');
    const total = block.length + blockL.length;
    document.getElementById('blocked')!.hidden = !total;
    document.getElementById('block-n')!.innerHTML = total ? h(`${total} 个`, `${total}`) : '';
    const kindOf = (a: string) => { const k = artistKindOf(a); return k === 'band' || k === 'person' ? k : ''; };
    const blockRow = (a: string, label: boolean) => `<li><span class="rplay"></span><span class="cell">${esc(a)}</span><span class="ops">
          <button type="button" class="linkbtn" data-unblock="${esc(a)}"${label ? ' data-label' : ''}>${h('解除', 'Unblock')}</button></span></li>`;
    const groups: [string, string, string[], boolean][] = [
      ['屏蔽的乐队', 'Blocked bands', block.filter((a) => kindOf(a) === 'band'), false],
      ['屏蔽的艺人', 'Blocked artists', block.filter((a) => kindOf(a) === 'person'), false],
      ['屏蔽的音乐人', 'Blocked musicians', block.filter((a) => kindOf(a) === ''), false],
      ['屏蔽的发行方', 'Blocked labels', blockL, true],
    ];
    document.getElementById('block-list')!.innerHTML = groups.filter((g) => g[2].length).map(([zh, en, l, label]) =>
      `<li class="bl-h small muted">${h(`${zh} ${l.length}`, `${en} ${l.length}`)}</li>` + l.map((a) => blockRow(a, label)).join('')).join('');
    if (total && !poolAsked) { poolAsked = true; void loadPool().then(render); }
    window.dispatchEvent(new CustomEvent('tovcore:sync-add')); // 让「＋」显示已选状态
  }

  const search = document.getElementById('library-search') as HTMLInputElement;
  const sort = document.getElementById('library-sort') as HTMLSelectElement;
  const refreshLibraryControls = () => {
    sort.options[0].text = t('最近修改', 'Recently updated');
    sort.options[1].text = t('名称', 'Name');
  };
  refreshLibraryControls();
  onLang(refreshLibraryControls, signal);
  const clearFilters = () => {
    playlistQuery = '';
    playlistSort = 'recent';
    search.value = '';
    sort.value = 'recent';
    render();
  };
  search.addEventListener('input', () => { playlistQuery = search.value; render(); }, { signal });
  sort.addEventListener('change', () => { playlistSort = sort.value as 'recent' | 'name'; render(); }, { signal });
  document.getElementById('clear-library-filters')!.addEventListener('click', clearFilters, { signal });
  document.getElementById('lists')!.addEventListener('toggle', (e) => {
    const det = (e.target as HTMLElement).closest<HTMLDetailsElement>('details.setlist-flow');
    if (!det) return;
    const plId = det.dataset.flowPl!;
    const sids = (det.dataset.flowSongs || '').split(',').filter(Boolean);
    if (det.open) {
      openFlows.add(plId);
      loadFlowFor(plId, sids);
    } else {
      openFlows.delete(plId);
    }
  }, true);
  document.getElementById('lists')!.addEventListener('input', (e) => {
    const inp = (e.target as HTMLElement).closest<HTMLInputElement>('[data-sadd-input]');
    if (!inp) return;
    const plId = inp.dataset.saddInput!;
    plSearchTerms.set(plId, inp.value);
    const pl = playlists().find((x) => x.id === plId);
    const slot = document.querySelector<HTMLElement>(`[data-sadd-results="${CSS.escape(plId)}"]`);
    if (pl && slot) slot.innerHTML = renderPlSearchResultsHtml(pl, inp.value);
  });
  document.getElementById('lists')!.addEventListener('click', (e) => {
    const saddPlay = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-sadd-play]');
    if (saddPlay) {
      const sid = saddPlay.dataset.saddPlay!;
      void playIds([sid], { startId: sid, shuffle: false, openYtSheet: true });
      return;
    }
    const saddToggle = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-sadd-toggle]');
    if (saddToggle) {
      const sid = saddToggle.dataset.saddToggle!;
      const plId = saddToggle.dataset.saddPl!;
      openSearchPls.add(plId);
      toggleInPlaylist(plId, sid);
      const pl = playlists().find((x) => x.id === plId);
      const nowIn = Boolean(pl?.songs.includes(sid));
      toast(nowIn ? t(`已加入「${pl?.name}」`, `Added to “${pl?.name}”`) : t(`已从「${pl?.name}」移除`, `Removed from “${pl?.name}”`));
      return;
    }
    const flowPlay = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-flow-play]');
    if (flowPlay) {
      const sid = flowPlay.dataset.flowPlay!;
      void playIds([sid], { startId: sid, shuffle: false, openYtSheet: true });
      return;
    }
    const flowAdd = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-flow-add]');
    if (flowAdd) {
      const sid = flowAdd.dataset.flowAdd!;
      const plId = flowAdd.dataset.flowTarget!;
      openFlows.add(plId);
      const added = addToPlaylist(plId, [sid]);
      if (added) {
        queueRecoSignal('ADD_TO_PLAYLIST', { songId: sid, shelfId: 'setlist_flow' }, 500);
        toast(t('已加入歌单，正在更新下一首建议', 'Added to playlist — updating next-song suggestions'));
      }
      return;
    }
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-op]');
    if ((e.target as HTMLElement).closest('[data-clear-library]')) { clearFilters(); return; }
    if (!b) return;
    const id = b.closest<HTMLElement>('[data-pl]')!.dataset.pl!;
    const p = playlists().find((x) => x.id === id)!;
    const i = Number(b.dataset.i);
    switch (b.dataset.op) {
      case 'search-add':
        if (openSearchPls.has(id)) openSearchPls.delete(id);
        else openSearchPls.add(id);
        render();
        if (openSearchPls.has(id)) {
          document.querySelector<HTMLInputElement>(`[data-sadd-input="${CSS.escape(id)}"]`)?.focus();
        }
        break;
      case 'tv':
        openTvCast({ name: p.name, songs: p.songs, plan: p.plan });
        break;
      case 'group-sync':
        void openWebGroupShareForPlaylist(p);
        break;
      case 'up': updatePlaylist(id, (q) => { [q.songs[i - 1], q.songs[i]] = [q.songs[i], q.songs[i - 1]]; }); break;
      case 'down': updatePlaylist(id, (q) => { [q.songs[i + 1], q.songs[i]] = [q.songs[i], q.songs[i + 1]]; }); break;
      case 'rm': {
        const targetId = p.songs[i];
        const removedMeta = targetId ? p.plan?.ext?.[targetId] : undefined;
        const removedUploadUrl = targetId && isPrivateUploadedExtEntry(targetId, removedMeta) ? removedMeta?.u : undefined;
        updatePlaylist(id, (q) => {
          const [x] = q.songs.splice(i, 1);
          if (q.plan && x && !q.songs.includes(x)) {
            delete q.plan.slots[x];
            if (q.plan.videos) delete q.plan.videos[x];
            if (q.plan.ext) delete q.plan.ext[x];
          }
        });
        if (removedUploadUrl) cleanupUnusedUploadedAudio([removedUploadUrl]);
        break;
      }
      case 'private-share':
        toast(t('含自传音频的歌单仅限本机和小组电视播放，不会公开分享；如需公开原创请去「上传原创」', 'Playlists with uploaded audio stay local to your device & group TV and are not shared publicly. To publish an original, go to “Upload original”.'));
        break;
      case 'share': if (p.code) share(publicUrl(p.code), p.name); break;
      case 'publish': { // D-141：有歌就自动公开；这里是还没同步拿到短码时，当场要一个再分享
        if (!getUser()) {
          toast(t('先登录：歌单要存进账号，别人才打得开', 'Sign in first: playlists live in your account so others can open them'));
          document.getElementById('auth-btn')?.click();
          break;
        }
        b.disabled = true;
        setPublished(p, true)
          .then((code) => { setPublishState(id, code, Date.now()); share(publicUrl(code), p.name); })
          .catch(() => { b.disabled = false; toast(t('分享失败，请检查网络后再试', 'Couldn’t share. Check your connection and try again')); });
        break;
      }
      case 'text': copy(textOf(p), t('已复制歌单文字', 'Playlist copied as text')); break;
      case 'rename': {
        const n = prompt(t('歌单新名称', 'New playlist name'), p.name);
        if (n && n.trim()) updatePlaylist(id, (q) => { q.name = n.trim(); });
        break;
      }
      case 'del':
        if (confirm(t(`删除歌单「${p.name}」？`, `Delete playlist “${p.name}”?`))) {
          const uploadedUrls = uploadedAudioUrlsInPlaylist(p);
          deletePlaylist(id);
          cleanupUnusedUploadedAudio(uploadedUrls);
          toast(t('已删除', 'Deleted'));
        }
        break;
    }
  });

  document.getElementById('lists')!.addEventListener('change', (e) => {
    const inp = (e.target as HTMLElement).closest<HTMLInputElement>('input[data-meta]');
    if (!inp) return;
    const id = inp.closest<HTMLElement>('[data-pl]')!.dataset.pl!;
    const k = inp.dataset.meta as 'theme' | 'text';
    updatePlaylist(id, (q) => {
      q.plan = { ...(q.plan ?? { theme: '', text: '', slots: {} }), [k]: inp.value.trim().slice(0, 100) } as Plan;
    });
  });

  // 不填名字就叫「新歌单」，不写日期（JOSHUA 2026-10-25「歌单不要写日期，没必要」）
  const defaultName = () => t('新歌单', 'New playlist');

  document.getElementById('new-form')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('new-name') as HTMLInputElement;
    const p = createPlaylist(input.value.trim() || defaultName());
    openSearchPls.add(p.id);
    input.value = '';
    toast(t(`已新建「${p.name}」`, `Created “${p.name}”`));
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`[data-sadd-input="${CSS.escape(p.id)}"]`)?.focus());
  });

  // 手机里的歌（D-149）：只读本机存的歌名，不靠歌曲索引，没网也能放；D-406 不列歌名、不放说明，只显示首数
  let cached: Cached[] = [];
  async function renderCached() {
    cached = await cachedList().catch(() => []);
    document.getElementById('cached-n')!.innerHTML = cached.length ? h(`${cached.length} 首`, `${cached.length} ${cached.length === 1 ? 'song' : 'songs'}`) : '';
    document.getElementById('cached-acts')!.hidden = !cached.length;
  }
  // 收藏的乐团（D-460）：点名字去音乐人页，✕ 取消收藏
  let artistMap: Record<string, string> | null = null;
  function renderArtists() {
    const box = document.getElementById('saved-artists')!;
    const as = marked('moreArtist');
    box.hidden = !as.length;
    if (!as.length) { box.innerHTML = ''; return; }
    if (!artistMap) { artistMap = {}; void fetch('/artist-urls.json').then((r) => (r.ok ? r.json() : {})).then((m) => { artistMap = m; renderArtists(); }).catch(() => {}); }
    box.innerHTML = `<p class="small muted">${h('收藏的乐团 · 电台多放 TA 们的歌', 'Saved artists · played more on radio')}</p>`
      + as.map((a) => `<span class="sa-chip">${artistMap?.[a] ? `<a href="${esc(artistMap[a])}">${esc(a)}</a>` : esc(a)}<button type="button" data-unartist="${esc(a)}" aria-label="${t('取消收藏', 'Remove')}">✕</button></span>`).join('');
  }
  document.getElementById('saved-artists')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-unartist]');
    if (b) { toggleMark('moreArtist', b.dataset.unartist!); toast(t(`已取消收藏「${b.dataset.unartist}」`, `Removed ${b.dataset.unartist} from saved artists`)); }
  });
  // 收藏多选（D-451）：勾选存在 picked，render 时照着画；导入用对话框选歌单
  function renderSel(saved: string[]) {
    for (const id of picked) if (!saved.includes(id)) picked.delete(id);
    document.getElementById('sel-on')!.hidden = selecting || !saved.length;
    document.getElementById('sel-bar')!.hidden = !selecting;
    document.getElementById('sel-all')!.textContent = picked.size === saved.length ? t('全不选', 'Select none') : t('全选', 'Select all');
    document.getElementById('sel-n')!.textContent = t(`已选 ${picked.size} 首`, `${picked.size} selected`);
    (document.getElementById('sel-go') as HTMLButtonElement).disabled = !picked.size;
  }
  const setSel = (on: boolean) => { selecting = on; picked.clear(); render(); };
  document.getElementById('sel-on')!.addEventListener('click', () => setSel(true));
  document.getElementById('sel-off')!.addEventListener('click', () => setSel(false));
  document.getElementById('sel-all')!.addEventListener('click', () => {
    const saved = marked('saved');
    if (picked.size === saved.length) picked.clear(); else saved.forEach((id) => picked.add(id));
    render();
  });
  const dlg = document.getElementById('sel-dlg') as HTMLDialogElement;
  const pickedIds = () => marked('saved').filter((id) => picked.has(id));
  function importInto(p: Playlist) {
    const n = addToPlaylist(p.id, pickedIds());
    toast(n ? t(`已加入「${p.name}」${n} 首`, `Added ${n} to “${p.name}”`) : t(`这些歌已经都在「${p.name}」里了`, `Already all in “${p.name}”`));
    dlg.close(); setSel(false);
  }
  document.getElementById('sel-go')!.addEventListener('click', () => {
    const ps = playlists();
    const btn = (p: Playlist) => `<button type="button" class="sel-pl" data-to="${p.id}">${esc(plName(p.name))} <span class="muted">· ${p.songs.length}</span></button>`;
    document.getElementById('sel-h')!.textContent = t(`把 ${picked.size} 首放进歌单`, `Add ${picked.size} songs to`);
    document.getElementById('sel-pls')!.innerHTML = ps.map(btn).join('');
    (document.getElementById('sel-name') as HTMLInputElement).placeholder = t('新歌单名（不填就叫「我的收藏」）', 'New playlist (default: My saved songs)');
    dlg.showModal();
  });
  document.getElementById('sel-pls')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-to]');
    const p = b && playlists().find((x) => x.id === b.dataset.to);
    if (p) importInto(p);
  });
  document.getElementById('sel-new')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('sel-name') as HTMLInputElement;
    const p = createPlaylist(input.value.trim() || t('我的收藏', 'My saved songs'));
    input.value = '';
    importInto(p);
  });
  document.getElementById('sel-close')!.addEventListener('click', () => dlg.close());

  // 取消收藏 / 恢复不再听（D-144 改版时这两个监听丢了，D-161 补回）/ 解除屏蔽音乐人
  document.getElementById('saved-list')!.addEventListener('change', (e) => {
    const c = (e.target as HTMLElement).closest<HTMLInputElement>('[data-sel]');
    if (!c) return;
    if (c.checked) picked.add(c.dataset.sel!); else picked.delete(c.dataset.sel!);
    renderSel(marked('saved'));
  });
  document.getElementById('saved-list')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-unsave]');
    if (b) { toggleMark('saved', b.dataset.unsave!); toast(t('已取消收藏', 'Removed from saved')); }
  });
  document.getElementById('skip-list')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-unskip]');
    if (b) { toggleMark('skip', b.dataset.unskip!); toast(t('已恢复，这首会照常播放', 'Restored. This song will play again')); }
  });
  document.getElementById('block-list')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-unblock]');
    if (b) { if (b.hasAttribute('data-label')) blockLabel(b.dataset.unblock!); else blockArtist(b.dataset.unblock!); }
  });
  document.getElementById('cached')!.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.hasAttribute('data-cached-play')) playNow(cached, 0, { shuffle: b.hasAttribute('data-shuffle-c') });
    else if (b.hasAttribute('data-cached-clear') && confirm(t('删掉这个浏览器里存的全部歌？收藏和歌单不受影响，以后再听会重新下载。', 'Remove all songs kept in this browser? Saved songs and playlists stay; songs download again when played.'))) await clearCached();
  });
  const auto = document.getElementById('cached-auto') as HTMLInputElement;
  auto.checked = autoSave();
  auto.addEventListener('change', () => setAutoSave(auto.checked), { signal });
  window.addEventListener('tovcore:audiocache', renderCached, { signal });
  onLang(renderCached, signal);
  renderCached();
  // 没网时打开网站回这一页（sw.js）：联网打开时把本页和它用到的 /_astro/ 文件存一份，每次覆盖成最新的
  if (navigator.onLine && 'caches' in window) setTimeout(async () => {
    try {
      const files = performance.getEntriesByType('resource').map((r) => new URL(r.name)).filter((u) => u.origin === location.origin && (u.pathname.startsWith('/_astro/') || u.pathname.startsWith('/fonts/'))).map((u) => u.pathname);
      await caches.delete('tovcore-offline-v1');
      const c = await caches.open('tovcore-offline-v1');
      await c.addAll(['/playlists/', ...new Set(files)]);
    } catch {}
  }, 3000);

  window.addEventListener('tovcore:store', render, { signal });
  onLang(render, signal); // aria-label、日期跟着换
  songIndex().then((m) => {
    idx = m;
    render();
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: 'start' });
  });
});
