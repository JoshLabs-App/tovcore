/**
 * TovCore Remote MCP — Personal AI Tokens (`tvc_...`) & Anonymous Catalog Gap Radar
 *
 * Allows non-technical worship leaders to generate a revocable personal token inside TovCore
 * (read playlists + stage proposals into their own inbox, never direct mutation) without
 * manually copying expiring JWTs. Also logs zero-PII catalog search misses to feed weekly harvest.
 */
import { verifyActiveSession } from './jwt.ts';
import { type ActiveSessionAuth, jsonResponse, randomHex, sha256Hex, type SyncEnv } from './types.ts';

let tokensTableEnsured = false;
let gapsTableEnsured = false;

export function __resetMcpTokenTablesForTests(): void {
  tokensTableEnsured = false;
  gapsTableEnsured = false;
}

export async function ensureMcpTokensTable(env: SyncEnv): Promise<void> {
  if (tokensTableEnsured || !env.DB) return;
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS tovcore_mcp_tokens (
        token_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT 'AI Client',
        token_hash TEXT NOT NULL UNIQUE,
        prefix TEXT NOT NULL,
        scopes TEXT NOT NULL DEFAULT 'read:playlists,write:proposals',
        created_at INTEGER NOT NULL,
        last_used_at INTEGER,
        revoked_at INTEGER
      )`,
    ).run();
    tokensTableEnsured = true;
  } catch {
    // Allow minimal unit test D1 mocks to continue
  }
}

export async function ensureMcpGapsTable(env: SyncEnv): Promise<void> {
  if (gapsTableEnsured || !env.DB) return;
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS tovcore_mcp_gaps (
        query_norm TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'search',
        sample_query TEXT NOT NULL,
        hit_count INTEGER NOT NULL DEFAULT 1,
        last_seen_at INTEGER NOT NULL
      )`,
    ).run();
    gapsTableEnsured = true;
  } catch {
    // Best-effort gap telemetry
  }
}

export async function recordAnonymousGap(env: SyncEnv, kind: 'search' | 'scripture' | 'audit', rawQuery: string): Promise<void> {
  if (!env.DB) return;
  const cleaned = rawQuery.trim().slice(0, 80);
  if (cleaned.length < 2) return;
  // Strip emails / phone-like numbers for strict zero-PII hygiene
  if (/@|\d{7,}/.test(cleaned)) return;
  const norm = `${kind}:${cleaned.toLowerCase()}`;
  await ensureMcpGapsTable(env);
  try {
    await env.DB.prepare(
      `INSERT INTO tovcore_mcp_gaps (query_norm, kind, sample_query, hit_count, last_seen_at)
       VALUES (?, ?, ?, 1, ?)
       ON CONFLICT(query_norm) DO UPDATE SET hit_count = hit_count + 1, last_seen_at = excluded.last_seen_at`,
    )
      .bind(norm, kind, cleaned, Date.now())
      .run();
  } catch {
    // Never fail a user MCP call due to gap logging
  }
}

/**
 * Resolve MCP caller identity from either a revocable Personal AI Token (`Bearer tvc_...`)
 * or a standard TovCore session Bearer JWT.
 */
export async function verifyMcpCallerAuth(rawAuth: string, env: SyncEnv): Promise<ActiveSessionAuth | null> {
  const trimmed = String(rawAuth || '').trim();
  if (!trimmed) return null;
  const m = /^Bearer\s+(tvc_[A-Za-z0-9_-]{24,96})$/i.exec(trimmed);
  if (m?.[1] && env.DB) {
    await ensureMcpTokensTable(env);
    const hash = await sha256Hex(m[1]);
    try {
      const row = await env.DB.prepare(
        `SELECT t.token_id, t.user_id, u.email, u.display_name, u.public_id, u.is_admin, u.status
           FROM tovcore_mcp_tokens t
           JOIN tovcore_users u ON u.user_id = t.user_id
          WHERE t.token_hash = ? AND t.revoked_at IS NULL`,
      )
        .bind(hash)
        .first<{
          token_id: string;
          user_id: string;
          email: string | null;
          display_name: string | null;
          public_id: string | null;
          is_admin: number;
          status: string;
        }>();
      if (!row || row.status !== 'active') return null;
      await env.DB.prepare('UPDATE tovcore_mcp_tokens SET last_used_at = ? WHERE token_id = ?')
        .bind(Date.now(), row.token_id)
        .run()
        .catch(() => {});
      return {
        userId: row.user_id,
        sessionId: `mcp_token:${row.token_id}`,
        email: row.email || '',
        displayName: row.display_name || (row.email ? row.email.split('@')[0] || '弟兄姊妹' : '弟兄姊妹'),
        publicId: row.public_id || null,
        isAdmin: false, // Personal AI tokens never inherit admin privileges
        isTv: false,
        isBanned: false,
      };
    } catch {
      return null;
    }
  }
  return verifyActiveSession(trimmed, env).catch(() => null);
}

/**
 * REST endpoints for managing personal AI tokens:
 * - GET    /api/mcp/tokens       (list active tokens for signed-in user)
 * - POST   /api/mcp/tokens       (create new `tvc_...` token; plaintext returned once)
 * - DELETE /api/mcp/tokens/:id   (revoke a token)
 */
export async function handleMcpTokensRoute(request: Request, env: SyncEnv, subPath: string): Promise<Response> {
  const rawAuth = request.headers.get('authorization') || '';
  const auth = await verifyActiveSession(rawAuth, env);
  if (!auth) {
    return jsonResponse({ error: 'login required' }, 401);
  }
  await ensureMcpTokensTable(env);

  if ((subPath === '' || subPath === '/') && request.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT token_id, label, prefix, scopes, created_at, last_used_at
         FROM tovcore_mcp_tokens
        WHERE user_id = ? AND revoked_at IS NULL
        ORDER BY created_at DESC LIMIT 20`,
    )
      .bind(auth.userId)
      .all<{
        token_id: string;
        label: string;
        prefix: string;
        scopes: string;
        created_at: number;
        last_used_at: number | null;
      }>();
    return jsonResponse({
      ok: true,
      tokens: (results || []).map((r) => ({
        tokenId: r.token_id,
        label: r.label,
        prefix: r.prefix,
        scopes: r.scopes.split(','),
        createdAt: r.created_at,
        lastUsedAt: r.last_used_at,
      })),
    });
  }

  if ((subPath === '' || subPath === '/') && request.method === 'POST') {
    let label = 'Claude / Cursor';
    try {
      const body = (await request.json()) as { label?: string };
      if (typeof body?.label === 'string' && body.label.trim()) {
        label = body.label.trim().slice(0, 40);
      }
    } catch {
      // Optional body
    }
    const tokenId = `tok_${randomHex(8)}`;
    const plainToken = `tvc_${randomHex(24)}`;
    const tokenHash = await sha256Hex(plainToken);
    const prefix = `${plainToken.slice(0, 10)}…${plainToken.slice(-4)}`;
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO tovcore_mcp_tokens (token_id, user_id, label, token_hash, prefix, scopes, created_at)
       VALUES (?, ?, ?, ?, ?, 'read:playlists,write:proposals', ?)`,
    )
      .bind(tokenId, auth.userId, label, tokenHash, prefix, now)
      .run();
    return jsonResponse({
      ok: true,
      tokenId,
      label,
      prefix,
      token: plainToken,
      scopes: ['read:playlists', 'write:proposals'],
      createdAt: now,
    });
  }

  const delMatch = subPath.match(/^\/([^/]+)$/);
  if (delMatch?.[1] && request.method === 'DELETE') {
    const tokenId = decodeURIComponent(delMatch[1]);
    await env.DB.prepare('UPDATE tovcore_mcp_tokens SET revoked_at = ? WHERE token_id = ? AND user_id = ?')
      .bind(Date.now(), tokenId, auth.userId)
      .run();
    return jsonResponse({ ok: true, tokenId, revoked: true });
  }

  return jsonResponse({ error: 'not_found' }, 404);
}
