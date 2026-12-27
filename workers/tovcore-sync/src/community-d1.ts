import type { D1DatabaseLike } from './types.ts';

export type CommunitySongStatus = 'active' | 'hidden' | 'withdrawn' | 'removed' | 'promoted';

export interface CommunitySongD1Row {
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
  user_id?: string | null;
  author_name: string;
  report_count: number;
  status: CommunitySongStatus;
  created_at: string;
  updated_at?: string;
}

export interface UpsertCommunityD1Input {
  song_id: string;
  kind: 'youtube' | 'audio_url' | 'upload';
  yt_id: string | null;
  audio_url: string | null;
  audio_path: string | null;
  title: string;
  artist: string;
  lang: 'zh' | 'en' | 'other';
  lyrics: string | null;
  user_id: string | null;
  author_name: string | null;
  ip_hash: string | null;
}

export interface UpsertCommunityD1Result {
  ok: boolean;
  existed?: boolean;
  song_id?: string;
  canonical_song_id?: string | null;
  status?: CommunitySongStatus;
  reason?: string;
}

export interface WithdrawCommunityD1Result {
  ok: boolean;
  song_id?: string;
  audio_path?: string | null;
  reason?: string;
}

export interface ReportCommunityD1Result {
  ok: boolean;
  song_id?: string;
  report_count?: number;
  status?: CommunitySongStatus;
  reason?: string;
}

const TOMBSTONE_STATUSES = new Set<string>(['hidden', 'withdrawn', 'removed']);
const PUBLIC_COLS =
  'song_id, kind, yt_id, audio_url, audio_path, title, artist, lang, lyrics, canonical_song_id, author_name, report_count, status, created_at, updated_at';

export async function listActiveCommunitySongsD1(db: D1DatabaseLike, limit = 100): Promise<CommunitySongD1Row[]> {
  const lim = Math.min(200, Math.max(1, Math.floor(limit || 100)));
  const res = await db
    .prepare(
      `SELECT ${PUBLIC_COLS}
         FROM tovcore_community_songs
        WHERE status = 'active' AND report_count < 3 AND canonical_song_id IS NULL
        ORDER BY created_at DESC
        LIMIT ?`,
    )
    .bind(lim)
    .all<CommunitySongD1Row>();
  return res.results ?? [];
}

export async function getCommunitySongsByIdsD1(db: D1DatabaseLike, ids: string[]): Promise<CommunitySongD1Row[]> {
  const clean = [...new Set(ids.map((s) => s.trim()).filter((s) => /^(yt:[A-Za-z0-9_-]{11}|u:[a-z0-9_-]{6,48})$/.test(s)))].slice(0, 60);
  if (!clean.length) return [];
  const ph = clean.map(() => '?').join(',');
  const res = await db
    .prepare(
      `SELECT ${PUBLIC_COLS}
         FROM tovcore_community_songs
        WHERE song_id IN (${ph}) AND status = 'active' AND report_count < 3`,
    )
    .bind(...clean)
    .all<CommunitySongD1Row>();
  return res.results ?? [];
}

export async function getCommunitySongForSsrD1(db: D1DatabaseLike, songId: string): Promise<CommunitySongD1Row | null> {
  return db
    .prepare(`SELECT ${PUBLIC_COLS} FROM tovcore_community_songs WHERE song_id = ? LIMIT 1`)
    .bind(songId)
    .first<CommunitySongD1Row>();
}

export async function upsertCommunitySongD1(
  db: D1DatabaseLike,
  input: UpsertCommunityD1Input,
  nowIso = new Date().toISOString(),
): Promise<UpsertCommunityD1Result> {
  // Check existing by song_id, yt_id, or audio_url
  let existing = await db
    .prepare('SELECT song_id, status, canonical_song_id FROM tovcore_community_songs WHERE song_id = ? LIMIT 1')
    .bind(input.song_id)
    .first<{ song_id: string; status: CommunitySongStatus; canonical_song_id: string | null }>();

  if (!existing && input.yt_id) {
    existing = await db
      .prepare('SELECT song_id, status, canonical_song_id FROM tovcore_community_songs WHERE yt_id = ? LIMIT 1')
      .bind(input.yt_id)
      .first<{ song_id: string; status: CommunitySongStatus; canonical_song_id: string | null }>();
  }
  if (!existing && input.audio_url) {
    existing = await db
      .prepare('SELECT song_id, status, canonical_song_id FROM tovcore_community_songs WHERE audio_url = ? LIMIT 1')
      .bind(input.audio_url)
      .first<{ song_id: string; status: CommunitySongStatus; canonical_song_id: string | null }>();
  }

  if (existing) {
    // Tombstone lock: hidden / withdrawn / removed NEVER resurrect
    if (TOMBSTONE_STATUSES.has(existing.status)) {
      return { ok: false, reason: 'taken_down', status: existing.status, song_id: existing.song_id };
    }
    // Promoted to static catalog: return canonical redirect
    if (existing.status === 'promoted' || existing.canonical_song_id) {
      return {
        ok: true,
        existed: true,
        song_id: existing.song_id,
        canonical_song_id: existing.canonical_song_id,
        status: 'promoted',
      };
    }
    // Already active: deduplicate WITHOUT refreshing created_at!
    return {
      ok: true,
      existed: true,
      song_id: existing.song_id,
      canonical_song_id: null,
      status: 'active',
    };
  }

  // Ban check for signed-in users
  if (input.user_id) {
    const banned = await db
      .prepare('SELECT 1 AS x FROM tovcore_banned_users WHERE user_id = ? LIMIT 1')
      .bind(input.user_id)
      .first<{ x: number }>();
    if (banned) return { ok: false, reason: 'banned' };
  }

  // 24h rate limit (max 20 inserts per ip_hash)
  if (input.ip_hash) {
    const sinceIso = new Date(Date.parse(nowIso) - 24 * 3600 * 1000).toISOString();
    const rate = await db
      .prepare('SELECT COUNT(*) AS n FROM tovcore_community_songs WHERE ip_hash = ? AND created_at >= ?')
      .bind(input.ip_hash, sinceIso)
      .first<{ n: number }>();
    if ((rate?.n ?? 0) >= 20) {
      return { ok: false, reason: 'rate_limited' };
    }
  }

  await db
    .prepare(
      `INSERT INTO tovcore_community_songs
        (song_id, kind, yt_id, audio_url, audio_path, title, artist, lang, lyrics, canonical_song_id, user_id, author_name, ip_hash, report_count, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0, 'active', ?, ?)`,
    )
    .bind(
      input.song_id,
      input.kind,
      input.yt_id,
      input.audio_url,
      input.audio_path,
      input.title,
      input.artist || '',
      input.lang || 'zh',
      input.lyrics,
      input.user_id,
      (input.author_name || '弟兄姊妹').trim().slice(0, 40) || '弟兄姊妹',
      input.ip_hash,
      nowIso,
      nowIso,
    )
    .run();

  return {
    ok: true,
    existed: false,
    song_id: input.song_id,
    canonical_song_id: null,
    status: 'active',
  };
}

export async function withdrawCommunitySongD1(
  db: D1DatabaseLike,
  songId: string,
  userId: string | null,
  ipHash: string | null,
  nowIso = new Date().toISOString(),
): Promise<WithdrawCommunityD1Result> {
  const row = await db
    .prepare('SELECT song_id, user_id, ip_hash, audio_path, status FROM tovcore_community_songs WHERE song_id = ? LIMIT 1')
    .bind(songId)
    .first<{ song_id: string; user_id: string | null; ip_hash: string | null; audio_path: string | null; status: CommunitySongStatus }>();
  if (!row) return { ok: false, reason: 'not_found' };

  // Strict ownership: signed-in user matches user_id, or admin, or anonymous same ip_hash when row.user_id IS NULL
  let allowed = false;
  if (userId && row.user_id && row.user_id === userId) {
    allowed = true;
  } else if (userId) {
    const admin = await db
      .prepare('SELECT is_admin FROM tovcore_users WHERE user_id = ? LIMIT 1')
      .bind(userId)
      .first<{ is_admin: number }>();
    if (admin?.is_admin === 1) allowed = true;
  } else if (!row.user_id && ipHash && row.ip_hash && row.ip_hash === ipHash) {
    allowed = true;
  }
  if (!allowed) return { ok: false, reason: 'forbidden' };

  // Set tombstone status = 'withdrawn' (permanently locked, never resurrected)
  await db
    .prepare(`UPDATE tovcore_community_songs SET status = 'withdrawn', updated_at = ? WHERE song_id = ?`)
    .bind(nowIso, songId)
    .run();

  return { ok: true, song_id: songId, audio_path: row.audio_path };
}

export async function reportCommunitySongD1(
  db: D1DatabaseLike,
  songId: string,
  reporterKey: string,
  userId: string | null,
  reason: string | null,
  nowIso = new Date().toISOString(),
): Promise<ReportCommunityD1Result> {
  const row = await db
    .prepare('SELECT song_id, status FROM tovcore_community_songs WHERE song_id = ? LIMIT 1')
    .bind(songId)
    .first<{ song_id: string; status: CommunitySongStatus }>();
  if (!row) return { ok: false, reason: 'not_found' };

  await db
    .prepare(
      `INSERT OR IGNORE INTO tovcore_community_song_reports (song_id, reporter_key, user_id, reason, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(songId, reporterKey, userId, reason ? reason.slice(0, 200) : null, nowIso)
    .run();

  const cntRow = await db
    .prepare('SELECT COUNT(*) AS n FROM tovcore_community_song_reports WHERE song_id = ?')
    .bind(songId)
    .first<{ n: number }>();
  const count = Number(cntRow?.n ?? 0);
  const nextStatus: CommunitySongStatus =
    count >= 3 && row.status === 'active' ? 'hidden' : row.status;

  await db
    .prepare('UPDATE tovcore_community_songs SET report_count = ?, status = ?, updated_at = ? WHERE song_id = ?')
    .bind(count, nextStatus, nowIso, songId)
    .run();

  return { ok: true, song_id: songId, report_count: count, status: nextStatus };
}

export async function markEmbedBlockedD1(
  db: D1DatabaseLike,
  songId: string,
  nowIso = new Date().toISOString(),
): Promise<{ ok: boolean }> {
  await db
    .prepare(
      `UPDATE tovcore_community_songs
          SET status = CASE WHEN status = 'active' THEN 'hidden' ELSE status END,
              updated_at = ?
        WHERE song_id = ?`,
    )
    .bind(nowIso, songId)
    .run();
  return { ok: true };
}
