import bethelSwitch from '../../../data/bethel-switch.json' with { type: 'json' };
import bethelData from '../../../data/bethel.json' with { type: 'json' };
import youtubeData from '../../../data/youtube.json' with { type: 'json' };
import {
  cleanExtMap,
  EXT_ARTIST_MAX_CHARS,
  EXT_LYR_MAX_CHARS,
  EXT_TITLE_MAX_CHARS,
  isCustomTrackId,
  isPrivateUploadedExtEntry,
  isUrlExtId,
  isYtExtId,
  matchesBethelKeywords,
  parseSafeHttpUrl,
  utf8ByteLen,
  ytExtVid,
  type ExtTrack,
  type ExtTrackMap,
} from '../../../v2/shared/ext-tracks.ts';

export const GROUP_CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
export const GROUP_CODE_RE = /^[23456789abcdefghjkmnpqrstuvwxyz]{8}$/;
export const MAX_GROUP_SONGS = 50;
export const MAX_GROUP_BODY_BYTES = 32 * 1024;
export const MAX_WS_CONN_PER_ROOM = 80;
export const MAX_WS_FRAME_BYTES = 8 * 1024;
export const GROUP_DEFAULT_TTL_MS = 30 * 24 * 3600 * 1000;
const YT_VID_RE = /^[A-Za-z0-9_-]{11}$/;

const bethelRaw = bethelData as unknown as { artists?: Record<string, unknown>; songs?: Record<string, number> };
const BETHEL_PLAY = Boolean((bethelSwitch as { play?: boolean }).play);
const BETHEL_ARTISTS = Object.keys(bethelRaw.artists ?? {});
const BETHEL_SONG_IDS = new Set<string>(BETHEL_PLAY ? [] : Object.keys(bethelRaw.songs ?? {}));
const BETHEL_VIDS = new Set<string>();
if (!BETHEL_PLAY) {
  const ytMap = youtubeData as Record<string, { id?: string }>;
  for (const sid of BETHEL_SONG_IDS) {
    if (sid.startsWith('yt-') && sid.length === 14) BETHEL_VIDS.add(sid.slice(3));
    const hit = ytMap[sid];
    if (hit?.id) BETHEL_VIDS.add(hit.id);
  }
}

export interface GroupSongItem {
  id: string;
  title: string;
  artist: string;
  vid?: string;
  audioId?: string;
  audioUrl?: string;
  lyr?: string;
}

export interface GroupSongsSnapshot {
  items: GroupSongItem[];
  videos: Record<string, string>;
  ext: ExtTrackMap;
}

export interface GroupPlaybackState {
  rev: number;
  trackIdx: number;
  songId: string;
  sourceKind: 'youtube' | 'mp3' | 'none';
  vid: string;
  status: 'playing' | 'paused' | 'ended';
  posSec: number;
  durSec: number;
}

export function generateGroupCode(): string {
  const out: string[] = [];
  const limit = 248; // 31 * 8 = 248 -> zero modulo bias
  const buf = new Uint8Array(24);
  while (out.length < 8) {
    crypto.getRandomValues(buf);
    for (const b of buf) {
      if (b < limit) {
        out.push(GROUP_CODE_ALPHABET[b % 31]!);
        if (out.length === 8) break;
      }
    }
  }
  return out.join('');
}

function isBethelHit(fields: {
  id: string;
  vid?: string;
  title?: string;
  artist?: string;
  audioUrl?: string;
  ext?: ExtTrack;
}): boolean {
  if (BETHEL_PLAY) return false;
  if (BETHEL_SONG_IDS.has(fields.id)) return true;
  if (fields.vid && BETHEL_VIDS.has(fields.vid)) return true;
  if (fields.id.startsWith('yt:') && BETHEL_VIDS.has(fields.id.slice(3))) return true;
  return matchesBethelKeywords(
    [fields.id, fields.title, fields.artist, fields.audioUrl, fields.ext?.t, fields.ext?.a, fields.ext?.u],
    BETHEL_ARTISTS,
    BETHEL_PLAY,
  );
}

export function sanitizeGroupSongs(
  rawInput: unknown,
):
  | { ok: true; snapshot: GroupSongsSnapshot; songsJson: string; filteredCount: number }
  | { ok: false; status: number; error: string; filteredCount?: number } {
  if (!rawInput || typeof rawInput !== 'object') {
    return { ok: false, status: 400, error: 'invalid_songs' };
  }
  const obj = Array.isArray(rawInput)
    ? { items: rawInput }
    : (rawInput as { items?: unknown; ids?: unknown; videos?: unknown; ext?: unknown });

  const rawVideos =
    obj.videos && typeof obj.videos === 'object' && !Array.isArray(obj.videos)
      ? (obj.videos as Record<string, unknown>)
      : {};
  const rawExtObj =
    obj.ext && typeof obj.ext === 'object' && !Array.isArray(obj.ext)
      ? (obj.ext as Record<string, unknown>)
      : {};
  const cleanedExt = cleanExtMap(rawExtObj, 28 * 1024) ?? {};

  const rawEntries: Array<Record<string, unknown>> = Array.isArray(obj.items)
    ? obj.items.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    : Array.isArray(obj.ids)
      ? obj.ids.filter((x): x is string => typeof x === 'string').map((id) => ({ id }))
      : [];

  if (rawEntries.length === 0) return { ok: false, status: 400, error: 'no_valid_songs', filteredCount: 0 };
  if (rawEntries.length > MAX_GROUP_SONGS) return { ok: false, status: 400, error: 'too_many_songs' };

  let filteredCount = 0;
  const items: GroupSongItem[] = [];
  const videos: Record<string, string> = {};
  const ext: ExtTrackMap = {};
  const seen = new Set<string>();

  for (const raw of rawEntries) {
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id || id.length > 64 || /[\u0000-\u001f\s]/.test(id) || seen.has(id)) {
      filteredCount += 1;
      continue;
    }

    const rawExtEntry =
      rawExtObj[id] && typeof rawExtObj[id] === 'object' ? (rawExtObj[id] as Record<string, unknown>) : undefined;
    const safeExtEntry = cleanedExt[id];

    const rawItemUrl =
      typeof raw.audioUrl === 'string' ? raw.audioUrl.trim() : typeof raw.u === 'string' ? raw.u.trim() : '';
    const rawExtUrl = typeof rawExtEntry?.u === 'string' ? rawExtEntry.u.trim() : '';
    if ((rawItemUrl && !parseSafeHttpUrl(rawItemUrl)) || (rawExtUrl && !parseSafeHttpUrl(rawExtUrl))) {
      filteredCount += 1;
      continue;
    }
    if (isPrivateUploadedExtEntry(id, safeExtEntry ?? (rawExtEntry as Pick<ExtTrack, 'k' | 'u'> | undefined))) {
      filteredCount += 1;
      continue;
    }

    const parsedAudioUrl = rawItemUrl ? parseSafeHttpUrl(rawItemUrl)?.href : safeExtEntry?.u;
    if (isUrlExtId(id) && !parsedAudioUrl) {
      filteredCount += 1;
      continue;
    }

    const candVid =
      (typeof raw.vid === 'string' && YT_VID_RE.test(raw.vid.trim()) ? raw.vid.trim() : '') ||
      (typeof raw.youtubeId === 'string' && YT_VID_RE.test(raw.youtubeId.trim()) ? raw.youtubeId.trim() : '') ||
      (typeof rawVideos[id] === 'string' && YT_VID_RE.test((rawVideos[id] as string).trim())
        ? (rawVideos[id] as string).trim()
        : '') ||
      (safeExtEntry?.v && YT_VID_RE.test(safeExtEntry.v) ? safeExtEntry.v : '') ||
      (isYtExtId(id) ? ytExtVid(id) : '');

    if (isYtExtId(id) && !YT_VID_RE.test(candVid)) {
      filteredCount += 1;
      continue;
    }

    const title = ((typeof raw.title === 'string' && raw.title.trim()) || safeExtEntry?.t || id).slice(
      0,
      EXT_TITLE_MAX_CHARS,
    );
    const artist = ((typeof raw.artist === 'string' && raw.artist.trim()) || safeExtEntry?.a || '').slice(
      0,
      EXT_ARTIST_MAX_CHARS,
    );
    const audioId =
      typeof raw.audioId === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(raw.audioId.trim())
        ? raw.audioId.trim()
        : undefined;
    const lyr =
      ((typeof raw.lyr === 'string' && raw.lyr.trim()) || safeExtEntry?.lyr || '').slice(0, EXT_LYR_MAX_CHARS) ||
      undefined;

    if (isBethelHit({ id, vid: candVid || undefined, title, artist, audioUrl: parsedAudioUrl, ext: safeExtEntry })) {
      filteredCount += 1;
      continue;
    }

    seen.add(id);
    items.push({
      id,
      title,
      artist,
      ...(candVid ? { vid: candVid } : {}),
      ...(audioId ? { audioId } : {}),
      ...(parsedAudioUrl ? { audioUrl: parsedAudioUrl } : {}),
      ...(lyr ? { lyr } : {}),
    });
    if (candVid) videos[id] = candVid;
    if (safeExtEntry) {
      ext[id] = safeExtEntry;
    } else if (isCustomTrackId(id)) {
      ext[id] = {
        t: title,
        ...(artist ? { a: artist } : {}),
        ...(parsedAudioUrl ? { u: parsedAudioUrl } : {}),
        ...(candVid ? { v: candVid } : {}),
        ...(lyr ? { lyr } : {}),
        k: parsedAudioUrl ? 'audio' : 'yt',
      };
    }
  }

  if (items.length === 0) {
    return { ok: false, status: 400, error: 'no_valid_songs', filteredCount };
  }

  const snapshot: GroupSongsSnapshot = { items, videos, ext };
  let songsJson = JSON.stringify(snapshot);
  if (utf8ByteLen(songsJson) > MAX_GROUP_BODY_BYTES) {
    for (const it of snapshot.items) delete it.lyr;
    for (const k of Object.keys(snapshot.ext)) {
      if (snapshot.ext[k]) delete snapshot.ext[k]!.lyr;
    }
    songsJson = JSON.stringify(snapshot);
    if (utf8ByteLen(songsJson) > MAX_GROUP_BODY_BYTES) {
      return { ok: false, status: 413, error: 'payload_too_large' };
    }
  }

  return { ok: true, snapshot, songsJson, filteredCount };
}
