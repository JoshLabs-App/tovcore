// 纯 Cloudflare 云端用户画像与 Spotify 式混合推荐客户端（Worker + D1 + R2，纯 Cloudflare 架构）
// 1. 批量合并上报：收听历史(>3s)、最近搜索、完播/重播/<30s早跳、收藏、歌单顺序共现(Song2Vec & 敬拜流向)合并为单次请求。
// 2. 跨设备接力：云端画像返回后自动把跨端「最近听过」与「最近搜索」合并回本地存储。
// 3. 离线兜底（JoshBox 模式）：每次拉到的动态算法货架（Daily Mix 1-3、每周新发现、因为你常听、时段灵修）持久化缓存，断网 0ms 秒开。

import { getUser, getClient, onAuthChange, isAccountDeletionPending } from './auth';
import { listeningHistory, listeningClearedAt, mergeCloudListeningHistory } from './listening-history';
import { SEARCH_HISTORY_KEY, normalizeSearchHistory } from '../lib/search-history';
import { playlists, marked, isBlocked } from './store';
import { lang } from './i18n';

export interface CloudTrackCard {
  id: string;
  t: string;
  te?: string;
  a: string;
  l: 'zh' | 'en';
  th: number;
  tp?: string;
  cl?: string;
  tm?: string[];
  rz?: string[];
  re?: string[];
  sc?: string[];
  wz?: string;
  we?: string;
}

export interface CloudDailyMix {
  id: string;
  mixIndex: number;
  lang: 'zh' | 'en';
  titleZh: string;
  titleEn: string;
  shortZh: string;
  shortEn: string;
  subtitleZh: string;
  subtitleEn: string;
  color: string;
  weight: number;
  topArtists: string[];
  topThemes: { code: string; zh: string; en: string }[];
  tracks: CloudTrackCard[];
}

export interface CloudDiscoverWeekly {
  id: string;
  weekKey: string;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
  tracks: CloudTrackCard[];
}

export interface CloudTrackShelf {
  id: string;
  kind: 'tracks';
  badgeZh?: string;
  badgeEn?: string;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
  seedSong?: { id: string; t: string; te: string; a: string };
  tracks: CloudTrackCard[];
}

export interface CloudRecoResponse {
  ok: boolean;
  actorId: string;
  kind: 'account' | 'anon' | 'guest';
  actorToken?: string;
  weekKey: string;
  profile?: {
    recent: { id: string; t: string; a: string; at: number }[];
    clearRecentAt?: number;
    searches: string[];
    clearSearchesAt?: number;
    clusters: CloudDailyMix[];
    updatedAt: number;
  };
  dailyMixes: CloudDailyMix[];
  discoverWeekly: CloudDiscoverWeekly | null;
  shelves: CloudTrackShelf[];
  setlistFlow: CloudTrackCard[];
}

export interface QueuedRecoSignal {
  id: string;
  type:
    | 'PLAY_START'
    | 'PLAY_COMPLETE'
    | 'REPLAY'
    | 'EARLY_SKIP'
    | 'SKIP'
    | 'FAVORITE'
    | 'UNFAVORITE'
    | 'ADD_TO_PLAYLIST'
    | 'SEARCH_PLAY'
    | 'SHELF_IMPRESSION'
    | 'SHELF_PLAY';
  songId?: string;
  shelfId?: string;
  at: number;
}

const ACTOR_TOKEN_KEY = 'tovcore:reco-actor-token';
const DEVICE_ID_KEY = 'tovcore:reco-device';
const CACHE_KEY = 'tovcore:cloud-reco-shelves-v2';
const SEARCH_CLEARED_KEY = 'tovcore:search-cleared-at';
const WORKER_FALLBACK_ORIGIN = 'https://tovcore-reco.joshlabs.app';

let cachedResponse: CloudRecoResponse | null = null;
let pendingSignals: QueuedRecoSignal[] = [];
let flushTimer = 0;
let syncingP: Promise<CloudRecoResponse | null> | null = null;
let hooked = false;

try {
  const raw = localStorage.getItem(CACHE_KEY);
  if (raw) cachedResponse = JSON.parse(raw) as CloudRecoResponse;
} catch {}

function getDeviceId(): string {
  try {
    let d = localStorage.getItem(DEVICE_ID_KEY);
    if (!d) {
      d = `web-${crypto.randomUUID?.() || Math.random().toString(36).slice(2)}`;
      localStorage.setItem(DEVICE_ID_KEY, d);
    }
    return d;
  } catch {
    return 'web-ephemeral';
  }
}

function getActorToken(): string {
  try { return localStorage.getItem(ACTOR_TOKEN_KEY) || ''; } catch { return ''; }
}

function setActorToken(token: string) {
  if (!token) return;
  try { localStorage.setItem(ACTOR_TOKEN_KEY, token); } catch {}
}

function readLocalSearches(): string[] {
  try { return normalizeSearchHistory(JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || '[]')); }
  catch { return []; }
}

function readSearchClearedAt(): number {
  try { return Number(localStorage.getItem(SEARCH_CLEARED_KEY) || '0') || 0; }
  catch { return 0; }
}

export function markSearchHistoryCleared() {
  try { localStorage.setItem(SEARCH_CLEARED_KEY, String(Date.now())); } catch {}
  scheduleCloudRecoSync(400);
}

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const actorToken = getActorToken();
  if (actorToken) headers['X-TovCore-Actor'] = actorToken;

  const u = getUser();
  if (u && !isAccountDeletionPending(u.id)) {
    try {
      const sb = await getClient();
      const { data } = await sb.auth.getSession();
      if (data.session?.access_token && data.session.user.id === u.id) {
        headers['Authorization'] = `Bearer ${data.session.access_token}`;
      }
    } catch {}
  }
  return headers;
}

async function fetchRecoApi(path: string, init: RequestInit): Promise<CloudRecoResponse> {
  // Prefer same-origin `/api/reco/*` on tovcore.com; fallback to `https://tovcore-reco.joshlabs.app` in local `astro dev`
  try {
    const r = await fetch(`/api/reco${path}`, init);
    const ct = r.headers.get('content-type') || '';
    if (r.ok && ct.includes('application/json')) {
      return (await r.json()) as CloudRecoResponse;
    }
  } catch {}
  const r2 = await fetch(`${WORKER_FALLBACK_ORIGIN}/api/reco${path}`, init);
  if (!r2.ok) throw new Error(`reco status ${r2.status}`);
  return (await r2.json()) as CloudRecoResponse;
}

function applyCloudResponse(data: CloudRecoResponse) {
  if (!data || !data.ok) return;
  if (data.actorToken) setActorToken(data.actorToken);

  if (data.profile) {
    mergeCloudListeningHistory(data.profile.recent, data.profile.clearRecentAt || 0);
    // Merge remote search history if not recently cleared locally
    const localClear = readSearchClearedAt();
    const remoteClear = data.profile.clearSearchesAt || 0;
    if (remoteClear > localClear) {
      try {
        localStorage.setItem(SEARCH_CLEARED_KEY, String(remoteClear));
        localStorage.setItem(SEARCH_HISTORY_KEY, '[]');
      } catch {}
    } else if (Array.isArray(data.profile.searches) && data.profile.searches.length) {
      const cur = readLocalSearches();
      const merged = normalizeSearchHistory([...cur, ...data.profile.searches]);
      try { localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(merged)); } catch {}
    }
  }

  cachedResponse = data;
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch {}
  window.dispatchEvent(new CustomEvent('tovcore:cloud-reco', { detail: data }));
}

export const cloudShelvesState = (): CloudRecoResponse | null => cachedResponse;

export function queueRecoSignal(
  type: QueuedRecoSignal['type'],
  opts: { songId?: string; shelfId?: string } = {},
  flushMs = 900,
) {
  pendingSignals.push({
    id: crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    type,
    songId: opts.songId,
    shelfId: opts.shelfId,
    at: Date.now(),
  });
  if (pendingSignals.length > 80) pendingSignals = pendingSignals.slice(-80);
  scheduleCloudRecoSync(flushMs);
}

export function recordShelfPlay(shelfId: string, songId?: string) {
  queueRecoSignal('SHELF_PLAY', { shelfId, songId }, 600);
}

export function scheduleCloudRecoSync(delayMs = 900) {
  ensureHooks();
  if (flushTimer) window.clearTimeout(flushTimer);
  flushTimer = window.setTimeout(() => {
    flushTimer = 0;
    void syncCloudReco();
  }, delayMs);
}

export async function syncCloudReco(opts: { forceRefresh?: boolean; setlist?: string[] } = {}): Promise<CloudRecoResponse | null> {
  ensureHooks();
  if (syncingP && !opts.forceRefresh && !opts.setlist) return syncingP;

  const run = async (): Promise<CloudRecoResponse | null> => {
    const batchEvents = pendingSignals.splice(0, 60);
    const now = new Date();
    const payload = {
      deviceId: getDeviceId(),
      lang: lang(),
      hour: now.getHours(),
      day: now.getDay(),
      recent: listeningHistory(),
      clearRecentAt: listeningClearedAt(),
      searches: readLocalSearches(),
      clearSearchesAt: readSearchClearedAt(),
      events: batchEvents,
      saved: marked('saved').slice(0, 150),
      blockedArtists: marked('block').slice(0, 100),
      skippedSongs: marked('skip').slice(0, 150),
      playlists: playlists().slice(0, 8).map((p) => ({ id: p.id, songs: p.songs.slice(0, 40) })),
      ...(opts.setlist ? { setlist: opts.setlist } : {}),
      ...(opts.forceRefresh ? { forceRefresh: true } : {}),
    };

    try {
      const headers = await buildAuthHeaders();
      const data = await fetchRecoApi('/sync', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      applyCloudResponse(data);
      return data;
    } catch {
      // Re-queue unsent events on transient offline failure
      pendingSignals = [...batchEvents, ...pendingSignals].slice(-80);
      return cachedResponse;
    }
  };

  syncingP = run().finally(() => { syncingP = null; });
  return syncingP;
}

export async function fetchSetlistFlow(songIds: string[]): Promise<CloudTrackCard[]> {
  const clean = songIds.filter(Boolean).slice(-8);
  if (!clean.length) return [];
  try {
    const headers = await buildAuthHeaders();
    const params = new URLSearchParams({
      lang: lang(),
      setlist: clean.join(','),
      blocked: marked('block').slice(0, 40).join(','),
      skipped: marked('skip').slice(0, 60).join(','),
    });
    const data = await fetchRecoApi(`/setlist-flow?${params.toString()}`, {
      method: 'GET',
      headers,
    });
    return (data.setlistFlow || []).filter((c) => !isBlocked(c.a));
  } catch {
    return [];
  }
}

function ensureHooks() {
  if (hooked || typeof window === 'undefined') return;
  hooked = true;

  // When local listening history changes (>3s playback or clear), sync to cloud profile
  window.addEventListener('tovcore:history', (e) => {
    const detail = (e as CustomEvent<{ source?: string }>).detail;
    if (detail?.source === 'cloud') return;
    const latest = listeningHistory()[0];
    if (latest) {
      queueRecoSignal('PLAY_START', { songId: latest.id }, 800);
    } else {
      scheduleCloudRecoSync(400);
    }
  });

  // When store (favorites, playlists, blocks) changes, sync to cloud profile
  window.addEventListener('tovcore:store', () => {
    scheduleCloudRecoSync(1200);
  });

  // When language or auth changes, refresh shelves
  window.addEventListener('tovcore:lang', () => {
    scheduleCloudRecoSync(250);
  });

  onAuthChange(() => {
    scheduleCloudRecoSync(300);
  });
}
