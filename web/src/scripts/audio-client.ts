// 浏览器端轻量音频映射：从 /audio-map.json（IndexedDB 指纹缓存）按需水合，避免把 421KB 静态表打进全站首屏 JS
import trialZanmei from '../../../data/trial-zanmei.json';
import youtubeOnly from '../../../data/youtube-only.json';
import { play as bethelPlay } from '../../../data/bethel-switch.json';
import { matchesBethelKeywords } from '../lib/ext-tracks';
import { fetchCachedJson } from './idbcache';

interface CompactAudioMap {
  na: number[];
  ch: string[];
  yt: Record<string, [string, number]>;
  cy: Record<string, number>;
  zy: { c: string[]; v: Record<string, [string, number]> };
  bh: string[];
  uy: Record<string, [string, string]>;
}

const rawBethelArtists = import.meta.env?.PUBLIC_BETHEL_ARTISTS;
export const BETHEL_ARTISTS: string[] = Array.isArray(rawBethelArtists) ? rawBethelArtists : [];

const BETHEL = new Set<string>();
const NO = new Set<string>();
const TRIAL = trialZanmei as unknown as Record<string, { zanmei: number | null; audio: boolean }>;
const YT = new Map<string, { id: string; channel: string; user?: true }>();
const BETHEL_VIDS = new Set<string>();
const VID_TO_SONG = new Map<string, string>();
const YT_ONLY = new Set<string>((youtubeOnly as { ids: string[] }).ids);

const UKEY = 'tovcore:user-yt';
const USER = new Set<string>();
const loadUser = (): Record<string, [string, string]> => {
  try { return JSON.parse(localStorage.getItem(UKEY) || '{}'); } catch { return {}; }
};

function mergeUserYt(entries: Iterable<[string, [string, string]]>): void {
  for (const [sid, [vid, by]] of entries) {
    if (!YT.has(sid)) {
      USER.add(sid);
      YT.set(sid, { id: vid, channel: by, user: true });
      if (!BETHEL.has(sid) && !VID_TO_SONG.has(vid)) VID_TO_SONG.set(vid, sid);
    }
  }
}

let hydrated = false;
let hydratePromise: Promise<void> | null = null;

function applyCompactMap(d: CompactAudioMap): void {
  if (hydrated) return;
  hydrated = true;

  for (const n of d.na || []) NO.add(String(n));

  if (!bethelPlay) {
    for (const sid of d.bh || []) BETHEL.add(sid);
  }

  const ch = d.ch || [];
  for (const [k8, [vid, ci]] of Object.entries(d.yt || {})) {
    YT.set(`en-${k8}`, { id: vid, channel: ci >= 0 ? (ch[ci] || '') : '' });
  }
  for (const [vid, ci] of Object.entries(d.cy || {})) {
    YT.set(`yt-${vid}`, { id: vid, channel: ci >= 0 ? (ch[ci] || '') : '' });
  }
  if (d.zy?.v) {
    for (const [zid, [vid, ci]] of Object.entries(d.zy.v)) {
      YT.set(zid, { id: vid, channel: d.zy.c?.[ci] || '' });
    }
  }

  if (!bethelPlay) {
    for (const sid of BETHEL) {
      if (sid.startsWith('yt-') && sid.length === 14) BETHEL_VIDS.add(sid.slice(3));
      const hit = YT.get(sid);
      if (hit?.id) BETHEL_VIDS.add(hit.id);
    }
  }

  for (const [sid, info] of YT) {
    if (BETHEL.has(sid) || !info.id) continue;
    const prev = VID_TO_SONG.get(info.id);
    if (!prev || (prev.startsWith('yt-') && !sid.startsWith('yt-'))) VID_TO_SONG.set(info.id, sid);
  }

  if (typeof localStorage !== 'undefined') mergeUserYt(Object.entries(loadUser()));
  mergeUserYt(
    Object.entries(d.uy || {}).filter(([sid]) => !YT.has(sid) && !audioIdRaw(sid)),
  );
}

export const audioMapReady = () => hydrated;

export function ensureAudioMap(): Promise<void> {
  if (hydrated) return Promise.resolve();
  if (hydratePromise) return hydratePromise;
  hydratePromise = fetchCachedJson<CompactAudioMap>('/audio-map.json')
    .then((d) => { applyCompactMap(d); })
    .catch((e) => { hydratePromise = null; throw e; });
  return hydratePromise;
}

if (typeof window !== 'undefined') {
  if (typeof localStorage !== 'undefined') mergeUserYt(Object.entries(loadUser()));
  setTimeout(() => { void ensureAudioMap().catch(() => {}); }, 80);
}

const audioIdRaw = (id: string): string => {
  if (YT_ONLY.has(id) || BETHEL.has(id)) return '';
  const t = TRIAL[id];
  if (t) return t.audio && t.zanmei ? String(t.zanmei) : '';
  return /^\d+$/.test(id) && !NO.has(id) ? id : '';
};

export const isBethel = (id: string) => BETHEL.has(id);
export const isBethelVid = (vid: string) => !!vid && !bethelPlay && BETHEL_VIDS.has(vid);
export const isBethelText = (...fields: (string | undefined | null)[]) =>
  matchesBethelKeywords(fields, BETHEL_ARTISTS, bethelPlay);

export const addUserYoutube = (songId: string, vid: string, by: string, replace = false) => {
  if (BETHEL.has(songId) || isBethelVid(vid)) return;
  if (YT.has(songId) && !(replace && USER.has(songId))) return;
  USER.add(songId);
  YT.set(songId, { id: vid, channel: by, user: true });
  if (!VID_TO_SONG.has(vid)) VID_TO_SONG.set(vid, songId);
  try {
    const m = loadUser();
    delete m[songId];
    m[songId] = [vid, by];
    const ks = Object.keys(m);
    for (const k of ks.slice(0, Math.max(0, ks.length - 300))) delete m[k];
    localStorage.setItem(UKEY, JSON.stringify(m));
  } catch {}
};

export const audioId = audioIdRaw;
export const songIdByYoutubeVid = (vid: string): string | null =>
  isBethelVid(vid) ? null : VID_TO_SONG.get(vid) ?? null;

export const youtubeOf = (id: string) => {
  if (BETHEL.has(id)) return null;
  const hit = YT.get(id);
  if (hit) return hit;
  if (!hydrated && id.startsWith('yt-') && id.length === 14) {
    return { id: id.slice(3), channel: '' };
  }
  return null;
};

export const hasAudio = (id: string) => !!audioId(id) || !!youtubeOf(id);
export const bothSources = (id: string) => !!audioId(id) && !!youtubeOf(id);
