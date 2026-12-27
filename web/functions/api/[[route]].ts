// Cloudflare Pages 同源双模网关：
// - /api/db/table/<table> 与 /api/db/rpc/<fn> 与 /api/v2/* 在 Pages 本地直连 env.DB（tovcore-db）执行
// - /api/v2/group-live/*、/api/auth/* 与 /api/tv-login 同源转发至独立 Worker tovcore-sync（含 Durable Object LIVE_HUB 与私钥）

import { handleAuthRoute, handleTvLogin } from '../../../workers/tovcore-sync/src/auth.ts';
import { handleDbRpc, handleDbTable } from '../../../workers/tovcore-sync/src/db-gateway.ts';
import { CORS_HEADERS, jsonResponse, type SyncEnv } from '../../../workers/tovcore-sync/src/types.ts';
import { handleV2SyncRoute } from '../../../workers/tovcore-sync/src/v2-sync.ts';

type Ctx = { request: Request; env: SyncEnv };

async function proxyToSyncWorker(request: Request, env: SyncEnv): Promise<Response> {
  const upstream = (env.SYNC_UPSTREAM || 'https://tovcore-sync.joshlabs.app').replace(/\/+$/, '');
  const u = new URL(request.url);
  const target = `${upstream}${u.pathname}${u.search}`;
  if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
    return fetch(target, request);
  }
  const headers = new Headers(request.headers);
  headers.delete('host');
  const res = await fetch(target, {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
  });
  const outHeaders = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) outHeaders.set(k, v);
  outHeaders.set('Cache-Control', 'no-store');
  return new Response(res.body, { status: res.status, headers: outHeaders });
}

export const onRequest = async ({ request, env }: Ctx): Promise<Response> => {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === '/api/health') {
    return jsonResponse({ ok: true, service: 'tovcore-pages-api', ts: Date.now() });
  }

  // OpenWorship Remote MCP & Proposal Inbox -> proxy to tovcore-sync
  if (path === '/api/mcp' || path.startsWith('/api/mcp/')) {
    return proxyToSyncWorker(request, env);
  }

  // Auth & TV login: sign/send on dedicated tovcore-sync (or locally when private key is configured for local dev)
  if (path.startsWith('/api/auth/')) {
    if (env.AUTH_ES256_PRIVATE_JWK && env.DB) {
      return handleAuthRoute(request, env, path.slice('/api/auth'.length));
    }
    return proxyToSyncWorker(request, env);
  }
  if (path === '/api/tv-login') {
    if (env.AUTH_ES256_PRIVATE_JWK && env.DB) {
      return handleTvLogin(request, env);
    }
    return proxyToSyncWorker(request, env);
  }

  // Direct D1 database gateway (strict allowlist + session/RLS verification)
  if (path.startsWith('/api/db/table/')) {
    if (!env.DB) return proxyToSyncWorker(request, env);
    const table = decodeURIComponent(path.slice('/api/db/table/'.length));
    return handleDbTable(request, env, table);
  }
  if (path.startsWith('/api/db/rpc/')) {
    if (!env.DB) return proxyToSyncWorker(request, env);
    const fn = decodeURIComponent(path.slice('/api/db/rpc/'.length));
    return handleDbRpc(request, env, fn);
  }

  // Group Live Sync endpoints -> forward to tovcore-sync Worker (hosts LIVE_HUB Durable Object + IP rate limiter)
  if (path.startsWith('/api/v2/group-live/')) {
    return proxyToSyncWorker(request, env);
  }

  // V2 sync endpoints
  if (path.startsWith('/api/v2/')) {
    if (!env.DB) return proxyToSyncWorker(request, env);
    return handleV2SyncRoute(request, env, path.slice('/api/v2'.length));
  }

  return jsonResponse({ error: 'not_found' }, 404);
};
