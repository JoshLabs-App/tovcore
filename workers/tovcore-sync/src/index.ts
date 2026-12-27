import { EmailMessage } from 'cloudflare:email';
import { deleteAccountCore, handleAuthRoute, handleTvLogin } from './auth.ts';
import { getCommunitySongsByIdsD1, listActiveCommunitySongsD1 } from './community-d1.ts';
import { sweepStuckDeletions } from './account-delete.ts';
import { runHourlyDigest } from './cron.ts';
import { computePopularPlaysD1, computeVoteTotalsD1, handleDbRpc, handleDbTable } from './db-gateway.ts';
import { TovCoreLiveHub } from './group-live-do.ts';
import { handleGroupLiveRoute } from './group-live.ts';
import { verifyActiveSession } from './jwt.ts';
import { handleOwnerMetrics } from './owner-metrics.ts';
import { handleMcp, handleMcpInboxRoute } from './mcp.ts';
import { handleMcpTokensRoute } from './mcp-tokens.ts';
import { handleSlidesRoute } from './mcp-slides.ts';
import { CORS_HEADERS, jsonResponse, type SyncEnv } from './types.ts';
import { handleV2SyncRoute } from './v2-sync.ts';

export { TovCoreLiveHub };

export default {
  async fetch(request: Request, env: SyncEnv): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/health' || path === '/v2/health' || path === '/api/health') {
      return jsonResponse({ ok: true, service: 'tovcore-sync', ts: Date.now() });
    }

    // Remote MCP endpoint (Streamable HTTP JSON-RPC 2.0)
    if (path === '/mcp' || path === '/api/mcp') {
      return handleMcp(request, env);
    }

    // MCP 投影片 deck：投屏页 / PPTX 下载 / JSON 预览（D-543，经 Pages /api/mcp/* 代理同源到达）
    if (path.startsWith('/api/mcp/slides/')) {
      return handleSlidesRoute(request, env, path.slice('/api/mcp/slides'.length));
    }
    if (path.startsWith('/mcp/slides/')) {
      return handleSlidesRoute(request, env, path.slice('/mcp/slides'.length));
    }

    // MCP Proposal Inbox (two-phase confirmation for external MCP proposals)
    if (path === '/api/mcp/inbox' || path.startsWith('/api/mcp/inbox/')) {
      return handleMcpInboxRoute(request, env, path.slice('/api/mcp/inbox'.length));
    }

    // Personal AI Tokens (`tvc_...`) for revocable MCP access
    if (path === '/api/mcp/tokens' || path.startsWith('/api/mcp/tokens/')) {
      return handleMcpTokensRoute(request, env, path.slice('/api/mcp/tokens'.length));
    }

    // Auth routes: /api/auth/* or /v2/auth/*
    if (path.startsWith('/api/auth/')) {
      return handleAuthRoute(request, env, path.slice('/api/auth'.length));
    }
    if (path.startsWith('/v2/auth/')) {
      return handleAuthRoute(request, env, path.slice('/v2/auth'.length));
    }

    // TV pairing login: /api/tv-login or /v2/tv-login
    if (path === '/api/tv-login' || path === '/v2/tv-login') {
      return handleTvLogin(request, env);
    }

    // Group Live Sync sessions & WebSocket (guest-friendly, isolated from /v2/sync auth wall)
    if (path.startsWith('/api/v2/group-live/')) {
      return handleGroupLiveRoute(request, env, path.slice('/api/v2/group-live'.length));
    }
    if (path.startsWith('/v2/group-live/')) {
      return handleGroupLiveRoute(request, env, path.slice('/v2/group-live'.length));
    }

    // Legacy Live WebSocket room (isolated under legacy: namespace, stripped of internal headers)
    if ((path === '/v2/live/ws' || path === '/api/v2/live/ws') && env.LIVE_HUB) {
      const room = url.searchParams.get('room') || 'default';
      const id = env.LIVE_HUB.idFromName(`legacy:${room}`);
      const cleanHeaders = new Headers(request.headers);
      cleanHeaders.delete('X-Internal-Group-Code');
      cleanHeaders.delete('X-Internal-Token-Hash');
      cleanHeaders.delete('X-Internal-Initial-State');
      return env.LIVE_HUB.get(id).fetch(new Request(request.url, { method: request.method, headers: cleanHeaders }));
    }

    // V2 sync, blobs（已下线回 410）, originals, account delete: /api/v2/* or /v2/*
    if (path.startsWith('/api/v2/')) {
      return handleV2SyncRoute(request, env, path.slice('/api/v2'.length));
    }
    if (path.startsWith('/v2/sync/') || path.startsWith('/v2/blobs/') || path.startsWith('/v2/originals/') || path.startsWith('/v2/account/')) {
      return handleV2SyncRoute(request, env, path.slice('/v2'.length));
    }

    // Web DB Gateway: /api/db/table/<table> and /api/db/rpc/<fn>
    if (path.startsWith('/api/db/table/')) {
      const table = decodeURIComponent(path.slice('/api/db/table/'.length));
      return handleDbTable(request, env, table);
    }
    if (path.startsWith('/api/db/rpc/')) {
      const fn = decodeURIComponent(path.slice('/api/db/rpc/'.length));
      return handleDbRpc(request, env, fn);
    }

    // Read-only community songs list / batch lookup
    if (path === '/api/community-song' && request.method === 'GET') {
      const idsParam = url.searchParams.get('ids');
      if (idsParam) {
        const items = await getCommunitySongsByIdsD1(env.DB, idsParam.split(','));
        return jsonResponse({ ok: true, items });
      }
      const limit = Number(url.searchParams.get('limit') || 100);
      const items = await listActiveCommunitySongsD1(env.DB, limit);
      return jsonResponse({ ok: true, items });
    }

    // Account delete direct route
    if (path === '/api/delete-account' && request.method === 'POST') {
      const rawAuth = request.headers.get('authorization') || '';
      const auth = await verifyActiveSession(rawAuth, env);
      if (!auth) return jsonResponse({ error: 'login required' }, 401);
      const res = await deleteAccountCore(auth, rawAuth, env);
      if (!res.ok) return jsonResponse({ error: res.error || 'delete_failed' }, res.status);
      return jsonResponse({ ok: true, files: res.files });
    }

    // Bibi 只读脱敏业务指标（Bearer METRICS_TOKEN，仅数量）
    if (path === '/api/owner/metrics') {
      return handleOwnerMetrics(request, env);
    }

    // Popular plays & vote totals direct endpoints
    if (path === '/api/popular-plays' && request.method === 'GET') {
      return jsonResponse(await computePopularPlaysD1(env.DB));
    }
    if (path === '/api/vote-totals' && request.method === 'GET') {
      const totals = await computeVoteTotalsD1(env.DB);
      return jsonResponse({ at: new Date().toISOString(), ...totals });
    }

    // Manual report digest trigger (protected by X-Digest-Secret)
    if (path === '/run' && request.method === 'POST') {
      if (!env.DIGEST_SECRET || request.headers.get('x-digest-secret') !== env.DIGEST_SECRET) {
        return new Response('not found', { status: 404 });
      }
      const hours = Math.max(1, Math.min(72, Number(url.searchParams.get('hours') || 1)));
      const to = new Date();
      const from = new Date(to.getTime() - hours * 3600 * 1000);
      const out = await runHourlyDigest(env, from, to, (f, t, raw) => new EmailMessage(f, t, raw));
      return jsonResponse(out);
    }

    return jsonResponse({ error: 'not_found' }, 404);
  },

  async scheduled(ev: { scheduledTime: number }, env: SyncEnv): Promise<void> {
    const to = new Date(Math.floor(ev.scheduledTime / 3600000) * 3600000);
    const from = new Date(to.getTime() - 3600000);
    // 两个任务互不牵连：一个出错不拦另一个（出错的抛出让 Cloudflare 记失败）
    const errors: unknown[] = [];
    try {
      await runHourlyDigest(env, from, to, (f, t, raw) => new EmailMessage(f, t, raw));
    } catch (e) {
      errors.push(e);
    }
    // 把停在「删除中」超过 1 小时的账号接着删完（删号流程中途出错留下的）
    try {
      await sweepStuckDeletions(env, ev.scheduledTime);
    } catch (e) {
      errors.push(e);
    }
    if (errors.length) throw errors[0];
  },
};
