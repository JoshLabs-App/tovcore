// ImportSongsPanel 的「存入歌单」逻辑（从 ImportSongsPanel.astro 原样拆出；闭包状态经 ctx 读写）
import {
  EXT_ARTIST_MAX_CHARS,
  EXT_LYR_MAX_CHARS,
  EXT_TITLE_MAX_CHARS,
  cleanExtMap,
  parsePublicHttpsUrl,
  parseSafeHttpUrl,
  type ExtTrack,
  type ExtTrackMap,
  type GenericUrlCandidate,
} from '../../lib/ext-tracks';
import { t } from '../../scripts/i18n';
import { submitCommunitySong } from '../../scripts/community-songs';
import { PICK_CUR_KEY, createPlaylist, currentSetlist, getPlaylist, plName, toast, updatePlaylist, type Playlist } from '../../scripts/store';
import { showGroupCreatedBanner } from '../../scripts/group-host-web';
import { checkBethel, newPickSetlist, type DraftItem, type SavedSnapshot } from './model';

export interface SaveCtx {
  mode: 'pick' | 'playlists';
  signal: AbortSignal;
  ta: HTMLTextAreaElement;
  parseStat: HTMLElement;
  alertsBox: HTMLElement;
  doneBox: HTMLElement;
  doneMsg: HTMLElement;
  plSel: HTMLSelectElement | null;
  newNameIn: HTMLInputElement | null;
  openNewLink: HTMLAnchorElement | null;
  withdrawBtn: HTMLButtonElement | null;
  openPlLink: HTMLAnchorElement | null;
  promotedGenericUrls: Set<string>;
  items: DraftItem[];
  genericCandidates: GenericUrlCandidate[];
  lastSaved: SavedSnapshot | null;
  renderList: () => void;
  renderGeneric: () => void;
}

export function makeSaveItems(c: SaveCtx) {
  const { mode, signal, ta, parseStat, alertsBox, doneBox, doneMsg, plSel, newNameIn, openNewLink, withdrawBtn, openPlLink, promotedGenericUrls, renderList, renderGeneric } = c;
  return async function saveItems(forceNewSetlist = false) {
    const valid: DraftItem[] = [];
    for (const it of c.items) {
      checkBethel(it);
      if (it.blocked) continue;
      if ((it.kind === 'audio' || it.kind === 'upload') && (!it.url || !parseSafeHttpUrl(it.url))) continue;
      valid.push(it);
    }
    if (!valid.length) {
      renderList();
      toast(t('没有可存入的有效歌曲', 'No valid songs to save'));
      return;
    }

    const addIds = valid.map((x) => x.id);
    const videosPatch: Record<string, string> = {};
    const extPatch: ExtTrackMap = {};
    const uploadedUrls: string[] = [];
    const discards = new Map<string, () => Promise<void>>();
    for (const it of valid) {
      if (it.vid) videosPatch[it.id] = it.vid;
      if (it.kind === 'upload' && !it.publicUpload && it.url) {
        uploadedUrls.push(it.url);
        if (it.discard) discards.set(it.url, it.discard);
      }
      if (it.kind === 'catalog') continue;
      const entry: ExtTrack = {
        t: (it.title || it.id).trim().slice(0, EXT_TITLE_MAX_CHARS),
        ...(it.artist.trim() ? { a: it.artist.trim().slice(0, EXT_ARTIST_MAX_CHARS) } : {}),
        ...(it.url ? { u: it.url } : {}),
        ...(it.vid ? { v: it.vid } : {}),
        ...(it.lyr.trim() ? { lyr: it.lyr.trim().slice(0, EXT_LYR_MAX_CHARS) } : {}),
        k: it.kind === 'yt' ? 'yt' : it.kind === 'upload' && !it.publicUpload ? 'upload' : 'audio',
      };
      extPatch[it.id] = entry;
    }

    let target: Playlist | undefined;
    let createdNew = false;
    let prevSongs: string[] = [];
    let prevPlan: Playlist['plan'];
    let prevCurPick: string | null = null;
    try { prevCurPick = localStorage.getItem(PICK_CUR_KEY); } catch {}

    if (mode === 'pick') {
      const cur = forceNewSetlist ? undefined : currentSetlist();
      if (cur) {
        target = cur;
        prevSongs = [...cur.songs];
        prevPlan = cur.plan ? structuredClone(cur.plan) : undefined;
      } else {
        target = newPickSetlist(addIds, videosPatch, cleanExtMap(extPatch));
        createdNew = true;
      }
    } else {
      const selVal = plSel?.value ?? '__new__';
      if (selVal === '__new__' || !getPlaylist(selVal)) {
        const customName = newNameIn?.value.trim() || t('小组歌单', 'Group playlist');
        const cleanExt = cleanExtMap(extPatch);
        const hasVids = Object.keys(videosPatch).length > 0;
        target = createPlaylist(
          customName,
          addIds,
          cleanExt || hasVids
            ? {
                theme: '',
                text: '',
                slots: {},
                ...(hasVids ? { videos: videosPatch } : {}),
                ...(cleanExt ? { ext: cleanExt } : {}),
              }
            : undefined,
        );
        createdNew = true;
      } else {
        target = getPlaylist(selVal)!;
        prevSongs = [...target.songs];
        prevPlan = target.plan ? structuredClone(target.plan) : undefined;
      }
    }

    let addedCount = addIds.length;
    if (!createdNew && target) {
      const existing = new Set(target.songs);
      const toAdd = addIds.filter((id) => !existing.has(id));
      addedCount = toAdd.length;
      updatePlaylist(target.id, (q) => {
        q.songs = [...q.songs, ...toAdd];
        const mergedVideos = { ...(q.plan?.videos ?? {}), ...videosPatch };
        const mergedExt = cleanExtMap({ ...(q.plan?.ext ?? {}), ...extPatch });
        if (mergedExt || Object.keys(mergedVideos).length) {
          q.plan = {
            ...(q.plan ?? { theme: '', text: '', slots: {} }),
            ...(Object.keys(mergedVideos).length ? { videos: mergedVideos } : {}),
            ...(mergedExt ? { ext: mergedExt } : {}),
          };
        }
      });
      target = getPlaylist(target.id) ?? target;
    }

    const publishedIds: string[] = [];
    c.lastSaved = {
      playlistId: target.id,
      createdNew,
      prevSongs,
      prevPlan,
      prevCurPick,
      uploadedUrls,
      discards,
      publishedIds,
    };

    // 清空草稿，立即展示保存成功与电视播放/本机连播/撤回栏（不阻塞开播）
    ta.value = '';
    c.items = [];
    c.genericCandidates = [];
    promotedGenericUrls.clear();
    alertsBox.innerHTML = '';
    parseStat.textContent = '';
    renderGeneric();
    renderList();

    const baseDoneText =
      addedCount > 0
        ? t(`已存入「${plName(target.name)}」（新增 ${addedCount} 首，共 ${target.songs.length} 首）`, `Saved to “${plName(target.name)}” (+${addedCount}, ${target.songs.length} total)`)
        : t(`这些歌已在「${plName(target.name)}」中，已更新歌名与附加信息`, `Already in “${plName(target.name)}” — metadata updated`);
    doneMsg.textContent = baseDoneText;
    if (openPlLink) openPlLink.href = `/playlists#${target.id}`;
    if (openNewLink) openNewLink.hidden = true;
    if (withdrawBtn) withdrawBtn.hidden = true;
    doneBox.hidden = false;
    toast(t('已存入歌单', 'Saved to playlist'));
    if (valid.some((x) => x.kind !== 'upload' || x.publicUpload)) showGroupCreatedBanner(target);

    // 后台并发自动写入公共曲库「最新收录」（公开 YouTube / HTTPS 音频直链 + 勾选公开的自传音频）
    const toPublish = valid.filter(
      (x) =>
        x.kind === 'yt' ||
        (x.kind === 'audio' && !!x.url && !!parsePublicHttpsUrl(x.url)) ||
        (x.kind === 'upload' && x.publicUpload && !!x.audioPath),
    );
    if (toPublish.length) {
      void Promise.all(
        toPublish.map(async (it) => {
          if (it.kind === 'yt' && it.vid) {
            return submitCommunitySong({ kind: 'youtube', vid: it.vid, url: it.url, title: it.title, artist: it.artist, lyrics: it.lyr });
          }
          if (it.kind === 'audio' && it.url) {
            return submitCommunitySong({ kind: 'audio_url', url: it.url, title: it.title, artist: it.artist, lyrics: it.lyr });
          }
          if (it.kind === 'upload' && it.audioPath) {
            return submitCommunitySong({ kind: 'upload', audioPath: it.audioPath, title: it.title, artist: it.artist, lyrics: it.lyr });
          }
          return { ok: false };
        }),
      ).then((results) => {
        if (signal.aborted) return;
        let addedNew = 0;
        let existed = 0;
        for (const r of results) {
          if (r.ok && r.song_id) {
            if (!r.existed) {
              addedNew++;
              publishedIds.push(r.song_id);
            } else {
              existed++;
            }
          }
        }
        if (addedNew > 0) {
          doneMsg.textContent = t(
            `${baseDoneText}；其中 ${addedNew} 首新歌已同步至「最新收录」`,
            `${baseDoneText}; ${addedNew} new song(s) published to “New”`,
          );
          if (openNewLink) openNewLink.hidden = false;
          if (withdrawBtn) withdrawBtn.hidden = false;
          toast(t(`已加入歌单并同步至曲库「最新收录」（${addedNew} 首）`, `Saved & published ${addedNew} song(s) to “New”`));
        } else if (existed > 0) {
          doneMsg.textContent = t(
            `${baseDoneText}（曲库「最新收录」已收录）`,
            `${baseDoneText} (already in “New”)`,
          );
          if (openNewLink) openNewLink.hidden = false;
        }
      });
    }
  };
}
