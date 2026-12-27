// 实时动态社区曲库（tovcore_community_songs）前端读写模块（纯 Cloudflare D1 同源接口）：
// - GET    /api/community-song?limit=100 | ?ids=... → 公开只读「最新收录」列表与批量查询
// - POST   /api/community-song                      → 服务端核验后写入 D1
// - DELETE /api/community-song?id=<songId>          → 本人撤回公开并清理 R2

import { getClient } from './auth';
import { isCommunitySongId, type ExtTrack } from '../lib/ext-tracks';

export type CommunitySongStatus = 'active' | 'hidden' | 'withdrawn' | 'removed' | 'promoted';

export interface CommunitySong {
  song_id: string;
  kind: 'youtube' | 'audio_url' | 'upload';
  yt_id: string | null;
  audio_url: string | null;
  audio_path: string | null;
  title: string;
  artist: string;
  lang: 'zh' | 'en' | 'other';
  lyrics: string | null;
  canonical_song_id: string | null;
  author_name: string;
  report_count: number;
  status: CommunitySongStatus;
  created_at: string;
}

const CACHE_TTL_MS = 60_000;

let listCache: CommunitySong[] | null = null;
let listLoadedAt = 0;
let listInFlight: Promise<CommunitySong[]> | null = null;
const byIdCache = new Map<string, CommunitySong>();

function cacheRows(rows: readonly CommunitySong[]): void {
  for (const r of rows) {
    if (r && typeof r.song_id === 'string') byIdCache.set(r.song_id, r);
  }
}

export function invalidateCommunitySongsCache(): void {
  listCache = null;
  listLoadedAt = 0;
  listInFlight = null;
  try {
    window.dispatchEvent(new CustomEvent('tovcore:community-songs-changed'));
  } catch {}
}

export function getCachedCommunitySong(id: string): CommunitySong | undefined {
  return byIdCache.get(id);
}

export function communitySongToExtTrack(s: CommunitySong): ExtTrack {
  return {
    t: s.title,
    ...(s.artist ? { a: s.artist } : {}),
    ...(s.yt_id ? { v: s.yt_id } : {}),
    ...(s.audio_url ? { u: s.audio_url } : {}),
    ...(s.lyrics ? { lyr: s.lyrics } : {}),
    k: s.kind === 'youtube' ? 'yt' : 'audio',
  };
}

/** 读取最新可见的社区收录歌曲（供「最新收录」、全站搜索与 /pick 合并展示） */
export async function listCommunitySongs(force = false, limit = 100): Promise<CommunitySong[]> {
  if (!force && listCache && Date.now() - listLoadedAt < CACHE_TTL_MS) {
    return listCache;
  }
  if (!force && listInFlight) return listInFlight;
  const run = (async () => {
    try {
      const lim = Math.min(200, Math.max(1, limit));
      const r = await fetch(`/api/community-song?limit=${lim}`);
      if (!r.ok) return listCache ?? [];
      const data = (await r.json()) as { ok?: boolean; items?: CommunitySong[] };
      const rows = Array.isArray(data?.items) ? data.items : [];
      listCache = rows;
      listLoadedAt = Date.now();
      cacheRows(rows);
      return rows;
    } catch {
      return listCache ?? [];
    } finally {
      listInFlight = null;
    }
  })();
  listInFlight = run;
  return run;
}

/** 按 ID 批量补查社区歌曲（供 player.ts tracksFromIds 在 plan.ext 缺失或被裁剪时兜底恢复） */
export async function fetchCommunitySongsByIds(ids: readonly string[]): Promise<Map<string, CommunitySong>> {
  const out = new Map<string, CommunitySong>();
  const missing: string[] = [];
  for (const id of ids) {
    if (!isCommunitySongId(id)) continue;
    const hit = byIdCache.get(id);
    if (hit) out.set(id, hit);
    else if (!missing.includes(id)) missing.push(id);
  }
  if (!missing.length) return out;
  try {
    const q = encodeURIComponent(missing.slice(0, 60).join(','));
    const r = await fetch(`/api/community-song?ids=${q}`);
    if (r.ok) {
      const data = (await r.json()) as { ok?: boolean; items?: CommunitySong[] };
      const rows = Array.isArray(data?.items) ? data.items : [];
      cacheRows(rows);
      for (const row of rows) out.set(row.song_id, row);
    }
  } catch {}
  return out;
}

export interface SubmitCommunitySongParams {
  kind: 'youtube' | 'audio_url' | 'upload';
  vid?: string;
  url?: string;
  audioPath?: string;
  title?: string;
  artist?: string;
  lang?: 'zh' | 'en' | 'other';
  lyrics?: string;
}

export interface SubmitCommunitySongResult {
  ok: boolean;
  existed?: boolean;
  privateOnly?: boolean;
  song_id?: string;
  canonical_song_id?: string | null;
  reason?: string;
  title?: string;
  artist?: string;
}

export async function submitCommunitySong(params: SubmitCommunitySongParams): Promise<SubmitCommunitySongResult> {
  const token = await getClient().then((c) => c.auth.getSession()).then((r) => r.data.session?.access_token ?? null).catch(() => null);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  try {
    const r = await fetch('/api/community-song', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = (await r.json().catch(() => ({ ok: false, reason: 'bad_response' }))) as SubmitCommunitySongResult;
    if (data.ok && data.song_id) {
      invalidateCommunitySongsCache();
    }
    return data;
  } catch {
    return { ok: false, privateOnly: true, reason: 'network_error' };
  }
}

export async function withdrawCommunitySong(songId: string): Promise<{ ok: boolean; reason?: string }> {
  const token = await getClient().then((c) => c.auth.getSession()).then((r) => r.data.session?.access_token ?? null).catch(() => null);
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  try {
    const r = await fetch(`/api/community-song?id=${encodeURIComponent(songId)}`, {
      method: 'DELETE',
      headers,
    });
    const data = (await r.json().catch(() => ({ ok: false }))) as { ok: boolean; reason?: string };
    if (data.ok) {
      byIdCache.delete(songId);
      invalidateCommunitySongsCache();
    }
    return data;
  } catch {
    return { ok: false, reason: 'network_error' };
  }
}

export async function reportCommunitySong(songId: string, reason = ''): Promise<{ ok: boolean; report_count?: number; status?: string }> {
  const token = await getClient().then((c) => c.auth.getSession()).then((r) => r.data.session?.access_token ?? null).catch(() => null);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  try {
    const r = await fetch('/api/community-song', {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'report', songId, reason }),
    });
    const data = (await r.json().catch(() => ({ ok: false }))) as { ok: boolean; report_count?: number; status?: string };
    if (data.status === 'hidden') {
      byIdCache.delete(songId);
      invalidateCommunitySongsCache();
    }
    return data;
  } catch {
    return { ok: false };
  }
}

export function reportEmbedBlocked(songId: string): void {
  if (!songId.startsWith('yt:')) return;
  void fetch('/api/community-song', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'embed_error', songId }),
  }).catch(() => {});
}
