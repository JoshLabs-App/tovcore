import { utf8ByteLen } from '../../../v2/shared/ext-tracks.ts';
import {
  generateGroupCode,
  GROUP_CODE_ALPHABET,
  GROUP_CODE_RE,
  GROUP_DEFAULT_TTL_MS,
  MAX_GROUP_BODY_BYTES,
  MAX_GROUP_SONGS,
  MAX_WS_CONN_PER_ROOM,
  MAX_WS_FRAME_BYTES,
  sanitizeGroupSongs,
  type GroupPlaybackState,
  type GroupSongItem,
  type GroupSongsSnapshot,
} from './group-live-sanitize.ts';
import { verifyActiveSession } from './jwt.ts';
import { jsonResponse, randomHex, sha256Hex, type SyncEnv } from './types.ts';

export {
  generateGroupCode,
  GROUP_CODE_ALPHABET,
  GROUP_CODE_RE,
  GROUP_DEFAULT_TTL_MS,
  MAX_GROUP_BODY_BYTES,
  MAX_GROUP_SONGS,
  MAX_WS_CONN_PER_ROOM,
  MAX_WS_FRAME_BYTES,
  sanitizeGroupSongs,
  type GroupPlaybackState,
  type GroupSongItem,
  type GroupSongsSnapshot,
};

const RATE_LIMIT_WINDOW_MS = 3600 * 1000;
const RATE_LIMIT_MAX_PER_HOUR = 20;
const initializedDbs = new WeakSet<object>();
const ipCreateBuckets = new Map<string, number[]>();

export function resetGroupRateLimitForTest(): void {
  ipCreateBuckets.clear();
}

async function ensureGroupSessionsSchema(db: SyncEnv['DB']): Promise<void> {
  if (initializedDbs.has(db)) return;
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS tovcore_group_sessions (
        code TEXT PRIMARY KEY,
        host_token_hash TEXT NOT NULL,
        owner_user_id TEXT,
        title TEXT NOT NULL,
        theme TEXT DEFAULT '',
        scripture TEXT DEFAULT '',
        songs_json TEXT NOT NULL,
        state_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )`,
    ),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_group_sessions_expires ON tovcore_group_sessions(expires_at)'),
  ]);
  initializedDbs.add(db);
}

function checkIpSlidingWindow(ipKey: string, nowMs: number): boolean {
  const cutoff = nowMs - RATE_LIMIT_WINDOW_MS;
  const prev = (ipCreateBuckets.get(ipKey) ?? []).filter((t) => t > cutoff);
  if (prev.length >= RATE_LIMIT_MAX_PER_HOUR) {
    ipCreateBuckets.set(ipKey, prev);
    return false;
  }
  prev.push(nowMs);
  ipCreateBuckets.set(ipKey, prev);
  if (ipCreateBuckets.size > 4000) {
    const oldestKey = ipCreateBuckets.keys().next().value;
    if (oldestKey) ipCreateBuckets.delete(oldestKey);
  }
  return true;
}

function parseClientIp(request: Request): string {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'
  );
}

export async function handleGroupLiveRoute(request: Request, env: SyncEnv, subPath: string): Promise<Response> {
  await ensureGroupSessionsSchema(env.DB);
  const nowMs = Date.now();
  const url = new URL(request.url);

  // WebSocket upgrade: /api/v2/group-live/ws?code=<code>
  if (subPath === '/ws' && request.method === 'GET') {
    if (url.searchParams.has('hostToken') || url.searchParams.has('token') || url.searchParams.has('host_token')) {
      return jsonResponse({ ok: false, error: 'token_in_query_forbidden' }, 400);
    }
    const code = (url.searchParams.get('code') || '').trim().toLowerCase();
    if (!GROUP_CODE_RE.test(code)) return jsonResponse({ ok: false, error: 'invalid_code' }, 404);
    if (!env.LIVE_HUB) return jsonResponse({ ok: false, error: 'live_hub_unavailable' }, 503);

    const row = await env.DB.prepare(
      'SELECT code, host_token_hash, state_json, expires_at FROM tovcore_group_sessions WHERE code = ? LIMIT 1',
    )
      .bind(code)
      .first<{ code: string; host_token_hash: string; state_json: string | null; expires_at: number }>();
    if (!row) return jsonResponse({ ok: false, error: 'not_found' }, 404);
    if (Number(row.expires_at) <= nowMs) return jsonResponse({ ok: false, error: 'session_expired' }, 410);

    const fwdHeaders = new Headers(request.headers);
    fwdHeaders.delete('X-Internal-Initial-State');
    fwdHeaders.set('X-Internal-Group-Code', code);
    fwdHeaders.set('X-Internal-Token-Hash', row.host_token_hash);
    if (row.state_json) fwdHeaders.set('X-Internal-Initial-State', encodeURIComponent(row.state_json));
    const doId = env.LIVE_HUB.idFromName(`grp:${code}`);
    return env.LIVE_HUB.get(doId).fetch(new Request(request.url, { method: 'GET', headers: fwdHeaders }));
  }

  // POST /api/v2/group-live/sessions
  if (subPath === '/sessions' && request.method === 'POST') {
    const contentLen = Number(request.headers.get('content-length') || 0);
    if (contentLen > MAX_GROUP_BODY_BYTES) return jsonResponse({ ok: false, error: 'payload_too_large' }, 413);
    const rawBody = await request.text();
    if (utf8ByteLen(rawBody) > MAX_GROUP_BODY_BYTES) {
      return jsonResponse({ ok: false, error: 'payload_too_large' }, 413);
    }

    const ipHash = await sha256Hex(`tovcore-gl-ip:${parseClientIp(request)}`);
    if (!checkIpSlidingWindow(ipHash, nowMs)) {
      return jsonResponse({ ok: false, error: 'rate_limited' }, 429);
    }

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody || '{}') as Record<string, unknown>;
    } catch {
      return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
    }

    const cleaned = sanitizeGroupSongs(body.songs);
    if (!cleaned.ok) {
      return jsonResponse(
        { ok: false, error: cleaned.error, ...(cleaned.filteredCount != null ? { filteredCount: cleaned.filteredCount } : {}) },
        cleaned.status,
      );
    }

    const title = String(body.title || '小组敬拜歌单').trim().slice(0, 60) || '小组敬拜歌单';
    const theme = String(body.theme || '').trim().slice(0, 120);
    const scripture = String(body.scripture || '').trim().slice(0, 120);
    const rawAuth = request.headers.get('authorization') || '';
    const auth = rawAuth ? await verifyActiveSession(rawAuth, env, nowMs) : null;

    let code = '';
    for (let attempt = 0; attempt < 6; attempt++) {
      const candidate = generateGroupCode();
      const exists = await env.DB.prepare('SELECT 1 AS x FROM tovcore_group_sessions WHERE code = ? LIMIT 1')
        .bind(candidate)
        .first<{ x: number }>();
      if (!exists) {
        code = candidate;
        break;
      }
    }
    if (!code) return jsonResponse({ ok: false, error: 'code_exhausted' }, 503);

    const hostToken = randomHex(32);
    const hostTokenHash = await sha256Hex(hostToken);
    const expiresAt = nowMs + GROUP_DEFAULT_TTL_MS;

    await env.DB.prepare(
      `INSERT INTO tovcore_group_sessions
        (code, host_token_hash, owner_user_id, title, theme, scripture, songs_json, state_json, created_at, updated_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    )
      .bind(code, hostTokenHash, auth?.userId ?? null, title, theme, scripture, cleaned.songsJson, nowMs, nowMs, expiresAt)
      .run();

    return jsonResponse({
      ok: true,
      code,
      shareUrl: `https://tovcore.com/g/${code}`,
      hostToken,
      filteredCount: cleaned.filteredCount,
      expiresAt,
    });
  }

  // Match /sessions/:code
  const sessionMatch = /^\/sessions\/([A-Za-z0-9_-]+)$/.exec(subPath);
  if (sessionMatch) {
    const code = (sessionMatch[1] || '').toLowerCase();
    if (!GROUP_CODE_RE.test(code)) return jsonResponse({ ok: false, error: 'not_found' }, 404);

    if (request.method === 'GET') {
      const row = await env.DB.prepare(
        `SELECT code, title, theme, scripture, songs_json, state_json, updated_at, expires_at
           FROM tovcore_group_sessions
          WHERE code = ?
          LIMIT 1`,
      )
        .bind(code)
        .first<{
          code: string;
          title: string;
          theme: string;
          scripture: string;
          songs_json: string;
          state_json: string | null;
          updated_at: number;
          expires_at: number;
        }>();
      if (!row) return jsonResponse({ ok: false, error: 'not_found' }, 404);
      if (Number(row.expires_at) <= nowMs) return jsonResponse({ ok: false, error: 'session_expired', code }, 410);

      let songs: GroupSongsSnapshot = { items: [], videos: {}, ext: {} };
      let state: GroupPlaybackState | null = null;
      try {
        songs = JSON.parse(row.songs_json) as GroupSongsSnapshot;
      } catch {}
      try {
        if (row.state_json) state = JSON.parse(row.state_json) as GroupPlaybackState;
      } catch {}

      return jsonResponse({
        ok: true,
        code: row.code,
        title: row.title,
        theme: row.theme || '',
        scripture: row.scripture || '',
        songs,
        state,
        serverNow: nowMs,
        expiresAt: Number(row.expires_at),
      });
    }

    if (request.method === 'PUT') {
      const hostToken = (request.headers.get('x-group-host-token') || '').trim();
      if (!hostToken) return jsonResponse({ ok: false, error: 'missing_host_token' }, 401);

      const contentLen = Number(request.headers.get('content-length') || 0);
      if (contentLen > MAX_GROUP_BODY_BYTES) return jsonResponse({ ok: false, error: 'payload_too_large' }, 413);
      const rawBody = await request.text();
      if (utf8ByteLen(rawBody) > MAX_GROUP_BODY_BYTES) {
        return jsonResponse({ ok: false, error: 'payload_too_large' }, 413);
      }

      const row = await env.DB.prepare('SELECT host_token_hash FROM tovcore_group_sessions WHERE code = ? LIMIT 1')
        .bind(code)
        .first<{ host_token_hash: string }>();
      if (!row) return jsonResponse({ ok: false, error: 'not_found' }, 404);

      const tokenHash = await sha256Hex(hostToken);
      if (tokenHash !== row.host_token_hash) {
        return jsonResponse({ ok: false, error: 'invalid_host_token' }, 403);
      }

      let body: Record<string, unknown>;
      try {
        body = JSON.parse(rawBody || '{}') as Record<string, unknown>;
      } catch {
        return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
      }

      const cleaned = sanitizeGroupSongs(body.songs);
      if (!cleaned.ok) {
        return jsonResponse(
          { ok: false, error: cleaned.error, ...(cleaned.filteredCount != null ? { filteredCount: cleaned.filteredCount } : {}) },
          cleaned.status,
        );
      }

      const title = String(body.title || '小组敬拜歌单').trim().slice(0, 60) || '小组敬拜歌单';
      const theme = String(body.theme || '').trim().slice(0, 120);
      const scripture = String(body.scripture || '').trim().slice(0, 120);
      const expiresAt = nowMs + GROUP_DEFAULT_TTL_MS;

      await env.DB.prepare(
        `UPDATE tovcore_group_sessions
            SET title = ?, theme = ?, scripture = ?, songs_json = ?, updated_at = ?, expires_at = ?
          WHERE code = ?`,
      )
        .bind(title, theme, scripture, cleaned.songsJson, nowMs, expiresAt, code)
        .run();

      if (env.LIVE_HUB) {
        const doId = env.LIVE_HUB.idFromName(`grp:${code}`);
        await env.LIVE_HUB.get(doId)
          .fetch(
            new Request('https://do.internal/internal/playlist-updated', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ code, title, theme, scripture, songs: cleaned.snapshot, updatedAt: nowMs, expiresAt }),
            }),
          )
          .catch(() => {});
      }

      return jsonResponse({
        ok: true,
        code,
        shareUrl: `https://tovcore.com/g/${code}`,
        filteredCount: cleaned.filteredCount,
        expiresAt,
      });
    }

    if (request.method === 'DELETE') {
      const hostToken = (request.headers.get('x-group-host-token') || '').trim();
      if (!hostToken) return jsonResponse({ ok: false, error: 'missing_host_token' }, 401);
      const row = await env.DB.prepare('SELECT host_token_hash FROM tovcore_group_sessions WHERE code = ? LIMIT 1')
        .bind(code)
        .first<{ host_token_hash: string }>();
      if (!row) return jsonResponse({ ok: false, error: 'not_found' }, 404);
      if ((await sha256Hex(hostToken)) !== row.host_token_hash) {
        return jsonResponse({ ok: false, error: 'invalid_host_token' }, 403);
      }
      await env.DB.prepare('DELETE FROM tovcore_group_sessions WHERE code = ?').bind(code).run();
      return jsonResponse({ ok: true, deleted: code });
    }
  }

  return jsonResponse({ ok: false, error: 'not_found' }, 404);
}
