// Web 端组长「小组同屏」分享弹窗、8 秒建单横幅与实时播放状态上报。
// 约束：零野生色值（100% var(--*) 设计令牌）、弹窗打开绝不暂停当前播放、按钮尺寸 >= 44px。
import {
  GROUP_LIVE_API_BASE,
  GroupHostController,
  type GroupSongSnapshotItem,
  type GroupSongsPayload,
} from '../lib/group-sync-client';
import { dataUrlToPngFile, formatGroupCopyText, renderGroupPosterDataUrl, triggerPosterDownload } from '../lib/group-poster';
import { cleanExtMap, isCustomTrackId, isPrivateUploadedExtEntry, isUploadedMediaUrl, isUrlExtId, isYtExtId, ytExtVid, type ExtTrackMap } from '../lib/ext-tracks';
import { audioId, isBethel, isBethelText, isBethelVid, youtubeOf } from './audio-client';
import { h, t } from './i18n';
import { groupSyncErrorText } from '../lib/group-sync-errors';
import { getPlaylist, plName, playlists, songIndex, toast, type Playlist } from './store';
import * as P from './player';

let activePlaylistKey = '';
let activePlaylistId = '';
let activeItems: GroupSongSnapshotItem[] = [];
let posterDialog: HTMLDialogElement | null = null;
let bannerEl: HTMLElement | null = null;
let bannerTimer = 0;
let stylesInjected = false;

const host = new GroupHostController({ apiBase: GROUP_LIVE_API_BASE });
host.onStatusChange(() => notifyUiChanged());

function notifyUiChanged(): void {
  window.dispatchEvent(new CustomEvent('tovcore:group-host'));
  if (!posterDialog?.open) return;
  const el = posterDialog.querySelector<HTMLElement>('[data-grp-live]');
  const endBtn = posterDialog.querySelector<HTMLButtonElement>('[data-grp-end]');
  const st = host.getStatus();
  if (el) el.textContent = st.active ? t(`● 同屏中 · ${st.memberCount} 人在线`, `● Live · ${st.memberCount} joined`) : '';
  if (endBtn) endBtn.hidden = !st.active;
}

export function getWebGroupHostStatus(): { active: boolean; code: string; memberCount: number; playlistId: string } {
  const st = host.getStatus();
  return { active: st.active, code: st.code, memberCount: st.memberCount, playlistId: activePlaylistId };
}

export function setWebActivePlaylistId(plId: string): void {
  activePlaylistId = plId;
  window.dispatchEvent(new CustomEvent('tovcore:group-host'));
}

function injectStyles(): void {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  const style = document.createElement('style');
  style.dataset.tcGroupHost = '1';
  style.textContent = `
    .grp-banner { position: fixed; top: calc(env(safe-area-inset-top, 0px) + 56px); left: 50%; transform: translateX(-50%); z-index: 95; width: calc(100% - 24px); max-width: 440px; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 14px; border-radius: 14px; background: var(--surface); color: var(--text-primary); border: 1px solid var(--border); box-shadow: 0 12px 32px color-mix(in srgb, var(--text-primary) 18%, transparent); }
    .grp-banner[hidden] { display: none; }
    .grp-banner-txt { font-size: 0.9rem; font-weight: 600; line-height: 1.35; }
    .grp-banner-btn { flex: none; min-height: 40px; padding: 0 14px; border-radius: 999px; border: 0; cursor: pointer; background: var(--button-primary); color: var(--button-primary-text); font: inherit; font-size: 0.85rem; font-weight: 600; }
    .grp-dlg { width: min(92vw, 410px); max-height: 90dvh; margin: auto; padding: 18px; border-radius: 20px; border: 1px solid var(--border); background: var(--surface); color: var(--text-primary); box-shadow: 0 20px 56px color-mix(in srgb, var(--text-primary) 28%, transparent); }
    .grp-dlg::backdrop { background: color-mix(in srgb, var(--text-primary) 52%, transparent); backdrop-filter: blur(4px); }
    .grp-dlg-hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
    .grp-dlg-ttl { margin: 0; font-size: 1.05rem; font-weight: 700; }
    .grp-dlg-x { width: 40px; height: 40px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface-soft); color: var(--text-secondary); font-size: 1rem; cursor: pointer; }
    .grp-dlg-sub { margin: 0 0 12px; font-size: 0.84rem; color: var(--text-secondary); line-height: 1.45; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .grp-dlg-live { font-weight: 600; color: var(--link); white-space: nowrap; }
    .grp-poster-box { width: 100%; aspect-ratio: 3 / 4; max-height: 44dvh; display: flex; align-items: center; justify-content: center; background: var(--surface-soft); border-radius: 14px; overflow: hidden; border: 1px solid var(--border); margin-bottom: 12px; }
    .grp-poster-box img { width: 100%; height: 100%; object-fit: contain; display: block; }
    .grp-dlg-acts { display: flex; flex-direction: column; gap: 8px; }
    .grp-act-btn { min-height: 46px; width: 100%; border-radius: 12px; font: inherit; font-size: 0.95rem; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 0 16px; }
    .grp-act-btn[hidden] { display: none !important; }
    .grp-act-btn--pri { border: 0; background: var(--button-primary); color: var(--button-primary-text); }
    .grp-act-btn--sec { border: 1px solid var(--border); background: var(--surface-soft); color: var(--text-primary); }
    .grp-act-btn--end { min-height: 40px; border: 1px solid color-mix(in srgb, var(--error) 42%, var(--border)); background: var(--surface); color: var(--error); font-size: 0.88rem; }
  `;
  document.head.appendChild(style);
}

interface BuiltSession {
  key: string;
  title: string;
  theme?: string;
  scripture?: string;
  songs: GroupSongsPayload;
}

async function buildPayloadFromPlaylist(p: Playlist): Promise<BuiltSession | null> {
  const rawExt = cleanExtMap(p.plan?.ext) ?? {};
  const safeIds = p.songs.filter((id) => {
    const meta = rawExt[id];
    if (isPrivateUploadedExtEntry(id, meta) || isBethel(id)) return false;
    const vid = p.plan?.videos?.[id] || meta?.v || (isYtExtId(id) ? ytExtVid(id) : '');
    if (vid && isBethelVid(vid)) return false;
    return !(meta && isBethelText(meta.t, meta.a, meta.u));
  }).slice(0, 50);
  if (!safeIds.length) return null;

  const idxMap = await songIndex().catch(() => new Map());
  const safeExt: ExtTrackMap = {};
  const safeVideos: Record<string, string> = {};
  const items: GroupSongSnapshotItem[] = [];
  for (const id of safeIds) {
    const meta = rawExt[id];
    if (meta) safeExt[id] = meta;
    if (p.plan?.videos?.[id]) safeVideos[id] = p.plan.videos[id];
    const row = idxMap.get(id);
    const vid = p.plan?.videos?.[id] || meta?.v || (isYtExtId(id) ? ytExtVid(id) : youtubeOf(id)?.id || '');
    const aid = !isCustomTrackId(id) ? audioId(id) || '' : '';
    items.push({
      id,
      title: meta?.t || String(row?.[1] || id),
      artist: meta?.a || String(row?.[3] || ''),
      ...(vid ? { vid } : {}),
      ...(aid ? { audioId: aid } : {}),
      ...(meta?.u ? { audioUrl: meta.u } : {}),
      ...(meta?.lyr ? { lyr: meta.lyr } : {}),
    });
  }

  return {
    key: `pl:${p.id}`,
    title: plName(p.name) || t('小组敬拜歌单', 'Group Setlist'),
    theme: p.plan?.theme ?? '',
    scripture: p.plan?.text ?? '',
    songs: {
      items,
      ...(Object.keys(safeVideos).length ? { videos: safeVideos } : {}),
      ...(Object.keys(safeExt).length ? { ext: safeExt } : {}),
    },
  };
}

function buildPayloadFromCurrentQueue(): BuiltSession | null {
  const q = P.queue().filter((tr) => !(isUrlExtId(tr.id) && isUploadedMediaUrl(tr.u))).slice(0, 50);
  if (!q.length) return null;
  const extRaw: ExtTrackMap = {};
  const videos: Record<string, string> = {};
  const items: GroupSongSnapshotItem[] = [];
  for (const x of q) {
    const vid = x.v || (isYtExtId(x.id) ? ytExtVid(x.id) : youtubeOf(x.id)?.id || '');
    const aid = !isCustomTrackId(x.id) ? audioId(x.id) || '' : '';
    if (isCustomTrackId(x.id)) {
      extRaw[x.id] = {
        t: x.t,
        ...(x.a ? { a: x.a } : {}),
        ...(x.u ? { u: x.u } : {}),
        ...(vid ? { v: vid } : {}),
        ...(x.lyr ? { lyr: x.lyr } : {}),
        k: isYtExtId(x.id) ? 'yt' : isUrlExtId(x.id) ? 'audio' : 'orig',
      };
    } else if (x.v) {
      videos[x.id] = x.v;
    }
    items.push({
      id: x.id,
      title: x.t,
      artist: x.a || '',
      ...(vid ? { vid } : {}),
      ...(aid ? { audioId: aid } : {}),
      ...(x.u ? { audioUrl: x.u } : {}),
      ...(x.lyr ? { lyr: x.lyr } : {}),
    });
  }
  return {
    key: `queue:${items.slice(0, 8).map((x) => x.id).join(',')}`,
    title: t('小组敬拜同屏', 'Group Worship Sync'),
    songs: {
      items,
      ...(Object.keys(videos).length ? { videos } : {}),
      ...(Object.keys(extRaw).length ? { ext: cleanExtMap(extRaw) } : {}),
    },
  };
}

function ensureDialog(): HTMLDialogElement {
  injectStyles();
  if (posterDialog?.isConnected) return posterDialog;
  const dlg = document.createElement('dialog');
  dlg.className = 'grp-dlg';
  dlg.innerHTML = `
    <div class="grp-dlg-hd">
      <h3 class="grp-dlg-ttl" data-grp-ttl></h3>
      <button type="button" class="grp-dlg-x" data-grp-close aria-label="Close">✕</button>
    </div>
    <p class="grp-dlg-sub"><span data-grp-hint></span><span class="grp-dlg-live" data-grp-live></span></p>
    <div class="grp-poster-box"><span class="small muted" data-grp-loading></span><img data-grp-img alt="QR Poster" hidden /></div>
    <div class="grp-dlg-acts">
      <button type="button" class="grp-act-btn grp-act-btn--pri" data-grp-save></button>
      <button type="button" class="grp-act-btn grp-act-btn--sec" data-grp-copy></button>
      <button type="button" class="grp-act-btn grp-act-btn--end" data-grp-end hidden></button>
    </div>
  `;
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || (e.target as HTMLElement).closest('[data-grp-close]')) dlg.close();
  });
  document.body.appendChild(dlg);
  posterDialog = dlg;
  return dlg;
}

export async function openWebGroupShareForPlaylist(playlist: Playlist): Promise<void> {
  const built = await buildPayloadFromPlaylist(playlist);
  if (!built) {
    toast(t('该歌单仅含私密自传音频，仅支持本机与电视播放', 'Private uploaded audio stays on this device & TV only'));
    return;
  }
  activePlaylistId = playlist.id;
  await openPosterWithBuilt(built, playlist);
}

export async function openWebGroupShareForCurrentQueue(): Promise<void> {
  if (activePlaylistId) {
    const pl = getPlaylist(activePlaylistId);
    const cur = P.current();
    if (pl && pl.songs.length && (!cur || pl.songs.includes(cur.id))) {
      await openWebGroupShareForPlaylist(pl);
      return;
    }
  }
  const qIds = P.queue().map((x) => x.id);
  const matchedPl = qIds.length ? playlists().find((p) => p.songs.length === qIds.length && p.songs.every((id, i) => id === qIds[i])) : undefined;
  if (matchedPl) {
    activePlaylistId = matchedPl.id;
    await openWebGroupShareForPlaylist(matchedPl);
    return;
  }
  const built = buildPayloadFromCurrentQueue();
  if (!built) {
    toast(t('当前没有可同屏的歌单队列', 'No active setlist queue to share'));
    return;
  }
  await openPosterWithBuilt(built);
}

async function openPosterWithBuilt(built: BuiltSession, sourcePlaylist?: Playlist): Promise<void> {
  const dlg = ensureDialog();
  dlg.querySelector('[data-grp-ttl]')!.textContent = t('小组静音同步跟唱', 'Group Muted Follow-Along');
  dlg.querySelector('[data-grp-hint]')!.textContent = t('发给组员即可循环练唱、当幻灯片投屏，聚会时手机同步看歌词', 'Members can loop-practice, open slides, or sync lyrics live on phones');
  const loadingEl = dlg.querySelector<HTMLElement>('[data-grp-loading]')!;
  const imgEl = dlg.querySelector<HTMLImageElement>('[data-grp-img]')!;
  const saveBtn = dlg.querySelector<HTMLButtonElement>('[data-grp-save]')!;
  const copyBtn = dlg.querySelector<HTMLButtonElement>('[data-grp-copy]')!;
  const endBtn = dlg.querySelector<HTMLButtonElement>('[data-grp-end]')!;
  loadingEl.textContent = t('正在生成同屏房间与海报…', 'Preparing room & poster…');
  loadingEl.hidden = false;
  imgEl.hidden = true;
  saveBtn.disabled = true;
  copyBtn.disabled = true;
  saveBtn.textContent = t('保存 / 发送二维码海报', 'Save / Share QR Poster');
  copyBtn.textContent = t('复制小组分享链接', 'Copy Group Link');
  endBtn.textContent = t('结束本次同屏', 'End Group Sync');
  endBtn.hidden = !host.getStatus().active;
  if (!dlg.open) dlg.showModal();

  const res = await host.ensureSession({
    playlistKey: built.key,
    title: built.title,
    theme: built.theme,
    scripture: built.scripture,
    songs: built.songs,
  });
  if (!res.ok) {
    loadingEl.textContent = groupSyncErrorText(res.error, t('zh', 'en') === 'en' ? 'en' : 'zh');
    return;
  }

  activePlaylistKey = built.key;
  activeItems = built.songs.items;
  notifyUiChanged();
  pushCurrentPlayerState(true);

  const dataUrl = renderGroupPosterDataUrl({
    title: built.title,
    shareUrl: res.record.shareUrl,
    songCount: built.songs.items.length,
    songTitles: built.songs.items.slice(0, 5).map((x) => x.title),
    theme: built.theme,
    scripture: built.scripture,
  });
  imgEl.src = dataUrl;
  imgEl.hidden = false;
  loadingEl.hidden = true;
  saveBtn.disabled = false;
  copyBtn.disabled = false;

  const copyText = formatGroupCopyText(built.title, built.songs.items.length, res.record.shareUrl);
  saveBtn.onclick = async () => {
    const file = dataUrlToPngFile(dataUrl, `tovcore-group-${res.record.code}.png`);
    if (file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: built.title, text: copyText });
        return;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
      }
    }
    triggerPosterDownload(dataUrl, `tovcore-group-${res.record.code}.png`);
    toast(t('海报已保存，可直接发到微信群', 'Poster downloaded — ready to share'));
  };
  copyBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(copyText);
      toast(t('已复制同屏链接，直接粘贴到群里即可', 'Sync link copied to clipboard'));
    } catch {
      prompt(t('复制以下同屏链接：', 'Copy sync link:'), copyText);
    }
  };
  endBtn.onclick = () => {
    const fallbackSong = activeItems[0]?.id || built.songs.items[0]?.id || 'session_end';
    host.endSession(fallbackSong);
    activePlaylistKey = '';
    activeItems = [];
    notifyUiChanged();
    dlg.close();
    toast(t('已结束本次小组同屏', 'Group sync session ended'));
  };

  if (sourcePlaylist && !P.current()) {
    const tracks = await P.tracksFromIds(sourcePlaylist.songs, sourcePlaylist.plan?.videos, sourcePlaylist.plan?.ext);
    if (tracks.length && !P.current()) P.playNow(tracks, 0, { shuffle: false, from: 'playlist' });
  }
}

export function showGroupCreatedBanner(playlist: Playlist): void {
  if (!playlist.songs.length) return;
  injectStyles();
  if (!bannerEl?.isConnected) {
    bannerEl = document.createElement('div');
    bannerEl.className = 'grp-banner';
    bannerEl.setAttribute('role', 'status');
    document.body.appendChild(bannerEl);
  }
  bannerEl.innerHTML = `<span class="grp-banner-txt">${h('歌单已建好 · 发给小组静音同步跟唱', 'Setlist ready · Share for muted group sync')}</span><button type="button" class="grp-banner-btn" data-grp-banner-open>${h('出示二维码 / 分享', 'Show QR / Share')}</button>`;
  bannerEl.hidden = false;
  bannerEl.querySelector<HTMLButtonElement>('[data-grp-banner-open]')!.onclick = () => {
    bannerEl!.hidden = true;
    clearTimeout(bannerTimer);
    void openWebGroupShareForPlaylist(playlist);
  };
  clearTimeout(bannerTimer);
  bannerTimer = window.setTimeout(() => { if (bannerEl) bannerEl.hidden = true; }, 8000);
}

function pushCurrentPlayerState(immediate = false): void {
  if (!host.getStatus().active || !activeItems.length || P.radio().on) return;
  const cur = P.current();
  const idx = cur ? activeItems.findIndex((x) => x.id === cur.id) : 0;
  const targetIdx = idx >= 0 ? idx : 0;
  const item = activeItems[targetIdx]!;
  if (cur && idx < 0 && !immediate) return;
  const activeVid = P.currentVideo() || item.vid || '';
  const isYtNow = Boolean(P.currentVideo());
  host.reportPlayback(
    {
      trackIdx: targetIdx,
      songId: item.id,
      sourceKind: isYtNow || (!item.audioId && !item.audioUrl && item.vid) ? 'youtube' : item.audioId || item.audioUrl ? 'mp3' : 'none',
      vid: activeVid,
      status: idx >= 0 && P.isPlaying() ? 'playing' : 'paused',
      posSec: idx >= 0 ? Math.max(0, P.media.currentTime || 0) : 0,
      durSec: idx >= 0 && Number.isFinite(P.media.duration) ? Math.max(0, P.media.duration || 0) : 0,
    },
    immediate,
  );
}

let lastTimeReportAt = 0;
let lastReportedPosSec = 0;
let lastReportedDurSec = 0;
let lastReportedSongId = '';
function bindPlayerListenersOnce(): void {
  if (typeof window === 'undefined') return;
  const win = window as Window & { __tcGroupHostBound?: boolean };
  if (win.__tcGroupHostBound) return;
  win.__tcGroupHostBound = true;
  window.addEventListener('tovcore:player', () => {
    lastReportedSongId = P.current()?.id || '';
    lastReportedPosSec = Math.max(0, P.media.currentTime || 0);
    lastReportedDurSec = Number.isFinite(P.media.duration) ? Math.max(0, P.media.duration || 0) : 0;
    lastTimeReportAt = performance.now();
    pushCurrentPlayerState(true);
  });
  P.media.addEventListener('seeked', () => {
    lastReportedPosSec = Math.max(0, P.media.currentTime || 0);
    lastTimeReportAt = performance.now();
    pushCurrentPlayerState(true);
  });
  P.media.addEventListener('timeupdate', () => {
    const now = performance.now();
    const curId = P.current()?.id || '';
    const curPos = Math.max(0, P.media.currentTime || 0);
    const curDur = Number.isFinite(P.media.duration) ? Math.max(0, P.media.duration || 0) : 0;
    const expectedPos =
      curId === lastReportedSongId && lastTimeReportAt > 0
        ? lastReportedPosSec + Math.max(0, now - lastTimeReportAt) / 1000
        : curPos;
    const jumped = Math.abs(curPos - expectedPos) > 1.5 || (lastReportedDurSec <= 0 && curDur > 0);
    if (!jumped && now - lastTimeReportAt < 1200) return;
    lastTimeReportAt = now;
    lastReportedSongId = curId;
    lastReportedPosSec = curPos;
    lastReportedDurSec = curDur;
    pushCurrentPlayerState(jumped);
  });
  P.media.addEventListener('durationchange', () => pushCurrentPlayerState(true));
  document.addEventListener('click', (e) => {
    const playTrigger = (e.target as HTMLElement).closest<HTMLElement>('[data-play-ids]');
    const plCard = playTrigger?.closest<HTMLElement>('[data-pl]');
    if (plCard?.dataset.pl) activePlaylistId = plCard.dataset.pl;
  }, true);
  window.addEventListener('tovcore:store', () => {
    if (!activePlaylistKey.startsWith('pl:') || !activePlaylistId) return;
    const pl = getPlaylist(activePlaylistId);
    if (!pl?.songs.length) return;
    void buildPayloadFromPlaylist(pl).then((built) => {
      if (!built) return;
      activeItems = built.songs.items;
      void host.ensureSession({
        playlistKey: built.key,
        title: built.title,
        theme: built.theme,
        scripture: built.scripture,
        songs: built.songs,
      }).catch(() => {});
    });
  });
}

bindPlayerListenersOnce();
