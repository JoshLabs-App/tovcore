// player.ts 拆出的提示条、封面/评分索引与「按 id 组队列」部分（纯搬移，无顶层副作用）
import { type ExtTrackMap, cleanExtMap, isCustomTrackId, isOriginalId, isSafeHttpUrl, isUrlExtId, isYtExtId, originalCode, resolveTracksFromIds, ytExtVid } from '../../lib/ext-tracks';
import { type Row, playlists, songIndex, toast } from '../store';
import { type Tier } from '../../lib/tier';
import { type Track, current, emit, idx, playNow, playable, setIdx, setMeta, st, toggle, trackYt } from '../player';
import { fetchCommunitySongsByIds, getCachedCommunitySong } from '../community-songs';
import { getOriginal, mediaUrl } from '../originals';
import { ensureAudioMap, isBethel, isBethelText, isBethelVid } from '../audio-client';
import { poolSong } from '../reco';
import { t } from '../i18n';

let hintText: string | null = null, hintTimer = 0;
export const hint = () => hintText;
export function showHint(text: string, ms = 4000) {
  hintText = text;
  clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => { hintText = null; window.dispatchEvent(new CustomEvent('tovcore:player')); }, ms);
  window.dispatchEvent(new CustomEvent('tovcore:player'));
}

// ---- 只有编号的（歌单页、公开歌单是浏览器里画的）：从搜索索引补歌名音乐人，封面分级另一份小索引（只收评过的歌） ----
let coversP: Promise<Record<string, Tier>> | null = null;
const covers = () => (coversP ??= fetch('/covers-index.json').then((r) => r.json()).catch(() => ({})));
let ratingsP: Promise<Record<string, number>> | null = null;
export const ratings = () => (ratingsP ??= fetch('/ratings-index.json').then((r) => r.json()).catch(() => ({})));

/** 从本机歌单收集兜底的 plan.ext / plan.videos（供 TV 选歌或未传 ext 时补全元数据） */
export function localPlaylistMeta(listIds?: string[]): { ext: ExtTrackMap; vids: Record<string, string> } {
  const ext: ExtTrackMap = {};
  const vids: Record<string, string> = {};
  const filter = listIds ? new Set(listIds) : null;
  for (const p of playlists()) {
    if (filter && !filter.has(p.id)) continue;
    if (p.plan?.ext) Object.assign(ext, p.plan.ext);
    if (p.plan?.videos) Object.assign(vids, p.plan.videos);
  }
  return { ext, vids };
}

/** vids：歌单指定的视频（D-315，plan.videos）；ext：外部自备曲目元数据（yt:<vid> / u:<id> / o-<code>） */
export async function tracksFromIds(ids: string[], vids: Record<string, string> = {}, ext: ExtTrackMap = {}): Promise<Track[]> {
  const local = localPlaylistMeta();
  const mergedVids = { ...local.vids, ...vids };
  const mergedExt: ExtTrackMap = { ...local.ext, ...(cleanExtMap(ext) ?? {}) };
  const missingOrigCodes = [...new Set(ids.filter((id) => isOriginalId(id) && !mergedExt[id]?.u).map(originalCode).filter(Boolean))];
  const missingCommIds = [...new Set(ids.filter((id) => {
    if (!isYtExtId(id) && !isUrlExtId(id)) return false;
    const m = mergedExt[id];
    const cached = getCachedCommunitySong(id);
    const hasCore = isYtExtId(id) ? Boolean(m?.t) : Boolean(m?.u);
    const hasLyr = Boolean(m?.lyr || cached?.lyrics);
    return (!hasCore || !hasLyr) && !cached;
  }))];
  const needsCatalog = ids.some((id) => !isCustomTrackId(id) || Boolean(getCachedCommunitySong(id)?.canonical_song_id));
  const [catIdx, cv, origList, commMap] = await Promise.all([
    needsCatalog ? songIndex().then((m) => { setIdx(m); return m; }) : Promise.resolve(idx ?? new Map<string, Row>()),
    needsCatalog ? covers() : Promise.resolve({} as Record<string, Tier>),
    Promise.all(missingOrigCodes.map(async (code) => {
      const o = await getOriginal(code).catch(() => null);
      return o && o.audio_path ? ([code, { title: o.title, credits: o.credits, url: mediaUrl(o.audio_path), lyrics: o.lyrics }] as const) : null;
    })),
    missingCommIds.length ? fetchCommunitySongsByIds(missingCommIds) : Promise.resolve(new Map()),
    ensureAudioMap().catch(() => {}),
  ]);
  const originals = new Map(origList.filter((x): x is NonNullable<typeof x> => !!x));
  const community = new Map<string, { title: string; artist: string; ytId?: string; audioUrl?: string; lyrics?: string; canonicalSongId?: string }>();
  for (const id of ids) {
    if (!isYtExtId(id) && !isUrlExtId(id)) continue;
    const cached = getCachedCommunitySong(id);
    if (cached) {
      community.set(id, {
        title: cached.title,
        artist: cached.artist,
        ...(cached.yt_id ? { ytId: cached.yt_id } : {}),
        ...(cached.audio_url ? { audioUrl: cached.audio_url } : {}),
        ...(cached.lyrics ? { lyrics: cached.lyrics } : {}),
        ...(cached.canonical_song_id ? { canonicalSongId: cached.canonical_song_id } : {}),
      });
    }
  }
  for (const [cid, row] of commMap) {
    community.set(cid, {
      title: row.title,
      artist: row.artist,
      ...(row.yt_id ? { ytId: row.yt_id } : {}),
      ...(row.audio_url ? { audioUrl: row.audio_url } : {}),
      ...(row.lyrics ? { lyrics: row.lyrics } : {}),
      ...(row.canonical_song_id ? { canonicalSongId: row.canonical_song_id } : {}),
    });
  }
  return resolveTracksFromIds(ids, {
    vids: mergedVids,
    ext: mergedExt,
    catalog: catIdx,
    covers: cv,
    originals,
    community,
    isBethelId: isBethel,
    isBethelVid,
    isBethelText,
    isPlayable: playable,
  }).map((x): Track => ({ id: x.id, t: x.t, a: x.a, ...(x.g ? { g: x.g as Tier } : {}), ...(x.u ? { u: x.u } : {}), ...(x.v ? { v: x.v } : {}), ...(x.lyr ? { lyr: x.lyr } : {}) }));
}

export function buildSyncStub(id: string, vids: Record<string, string>, ext: ExtTrackMap): Track | null {
  if (!id || isBethel(id)) return null;
  const m = ext[id];
  if (isYtExtId(id)) {
    const comm = getCachedCommunitySong(id);
    const vid = vids[id] || m?.v || comm?.yt_id || ytExtVid(id);
    const tStr = m?.t || comm?.title || id;
    const aStr = m?.a || comm?.artist || '';
    const lyr = m?.lyr || comm?.lyrics || '';
    if (!vid || isBethelVid(vid) || isBethelText(tStr, aStr)) return null;
    return { id, t: tStr, a: aStr, v: vid, ...(lyr ? { lyr } : {}) };
  }
  if (isUrlExtId(id)) {
    const comm = getCachedCommunitySong(id);
    const u = m?.u || comm?.audio_url || '';
    const tStr = m?.t || comm?.title || id;
    const aStr = m?.a || comm?.artist || '';
    const lyr = m?.lyr || comm?.lyrics || '';
    if (!u || !isSafeHttpUrl(u) || isBethelText(tStr, aStr, u)) return null;
    return { id, t: tStr, a: aStr, u, ...(lyr ? { lyr } : {}) };
  }
  if (isOriginalId(id)) {
    if (!m?.u || !isSafeHttpUrl(m.u)) return null;
    return { id, t: m.t || id, a: m.a || '', u: m.u, ...(m.lyr ? { lyr: m.lyr } : {}) };
  }
  const pinned = vids[id];
  if (!((pinned && !isBethelVid(pinned)) || playable(id))) return null;
  const row = idx?.get(id);
  const p = poolSong(id);
  return {
    id: row?.[0] || id,
    t: row?.[1] || p?.title || m?.t || id,
    a: row?.[3] || p?.artist || m?.a || '',
    ...(p?.tier ? { g: p.tier as Tier } : {}),
    ...(pinned ? { v: pinned } : {}),
  };
}
