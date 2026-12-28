/**
 * TovCore Remote MCP Endpoint (`POST /mcp` & `POST /api/mcp`, Streamable HTTP JSON-RPC 2.0)
 *
 * Full Open-Ecosystem AI Architecture:
 *   - Progressive Discovery: `get_system_manifest` + MCP Resources + MCP Prompts.
 *   - Deep Theological Read Tools (Tier 0): `search_songs`, `search_by_scripture`,
 *     `get_song_detail` (with R2 TOVPACK2 full theological review), `list_popular_songs`,
 *     `plan_worship_setlist`, `audit_setlist`, `find_similar_songs`, `get_my_playlists`, `list_my_proposals`.
 *   - Two-Phase Write Proposals (Tier 1, zero direct mutation):
 *     `propose_setlist_save`, `propose_playlist_patch`, `propose_live_queue`.
 *   - Supports both zero-auth read-only access and revocable Personal AI Tokens (`Bearer tvc_...`) / Bearer JWT.
 */
import { getCommunitySongsByIdsD1, listActiveCommunitySongsD1 } from './community-d1.ts';
import { computePopularPlaysD1, computeVoteTotalsD1 } from './db-gateway.ts';
import { verifyActiveSession } from './jwt.ts';
import {
  __resetPackCacheForTests,
  buildPromptMessages,
  loadSongDetailFromPack,
  MCP_PROMPTS,
  MCP_RESOURCE_TEMPLATES,
  MCP_RESOURCES,
  RUBRIC_MARKDOWN,
  SCENARIOS_MARKDOWN,
  type SongDetailShardPayload,
} from './mcp-pack.ts';
import { __resetMcpTokenTablesForTests, recordAnonymousGap, verifyMcpCallerAuth } from './mcp-tokens.ts';
import { type ActiveSessionAuth, CORS_HEADERS, jsonResponse, sha256Hex, type SyncEnv } from './types.ts';
import {
  MCP_PROTOCOL,
  SERVER_VERSION,
  LANG_ZH,
  LANG_EN,
  LANG_KO,
  LANG_JA,
  FLAG_TEMPO_FAST,
  FLAG_TEMPO_SLOW,
  FLAG_HAS_EVAL,
  FLAG_IS_BETHEL,
  type HotIndexCompact,
  type FormattedMcpSong,
  type McpProposalRow,
  __resetMcpCacheForTests,
  ensureMcpProposalsTable,
  rpcOk,
  rpcErr,
  toolResult,
  type McpToolDef,
  MCP_TOOLS,
  loadHotIndex,
} from './mcp-catalog.ts';
import {
  langCodeOf,
  formatHotRow,
  resolveSongInHot,
  findSimilarInHot,
  matchesAnyNegative,
  normalizeScriptureToken,
  formatSongDossierMarkdown,
  persistProposal,
} from './mcp-songs.ts';
import { executeMcpTool } from './mcp-execute.ts';

export { __resetMcpCacheForTests, ensureMcpProposalsTable, MCP_TOOLS, loadHotIndex, formatHotRow, executeMcpTool };
export type { HotIndexCompact, FormattedMcpSong, McpProposalRow };

async function readMcpResource(uri: string, env: SyncEnv) {
  if (uri === 'tovcore://rubric') {
    return { contents: [{ uri, mimeType: 'text/markdown', text: RUBRIC_MARKDOWN }] };
  }
  if (uri === 'tovcore://scenarios') {
    return { contents: [{ uri, mimeType: 'text/markdown', text: SCENARIOS_MARKDOWN }] };
  }
  if (uri === 'tovcore://themes') {
    const hot = await loadHotIndex(env);
    return {
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(
            {
              themes: hot?.dicts?.themes ?? [],
              books: hot?.dicts?.books ?? [],
            },
            null,
            2,
          ),
        },
      ],
    };
  }
  const songMatch = /^tovcore:\/\/song\/(.+)$/.exec(uri);
  if (songMatch?.[1]) {
    const songId = decodeURIComponent(songMatch[1]);
    const hot = await loadHotIndex(env);
    const found = hot?.rows?.find((r) => r[0] === songId);
    if (!found || !hot?.dicts) return null;
    const song = formatHotRow(found, hot.dicts);
    const detail = await loadSongDetailFromPack(env, songId);
    return {
      contents: [{ uri, mimeType: 'text/markdown', text: formatSongDossierMarkdown(song, detail) }],
    };
  }
  return null;
}

async function handleMcpMessage(msg: Record<string, unknown>, env: SyncEnv, auth: ActiveSessionAuth | null, creatorKey: string) {
  const id = msg?.id;
  if (id === undefined || id === null) return null; // JSON-RPC notification
  const method = String(msg.method || '');
  const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<string, unknown>;

  switch (method) {
    case 'initialize':
      return rpcOk(id, {
        protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : MCP_PROTOCOL,
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
          prompts: { listChanged: false },
        },
        serverInfo: {
          name: 'tovcore-cloud',
          title: 'TovCore MCP · Worship & Theological Review',
          version: SERVER_VERSION,
        },
        instructions:
          'TovCore Remote MCP. 1) Call get_system_manifest or read tovcore://rubric for D-428 & 0-10 rules. 2) Use search_songs, search_by_scripture, get_song_detail, audit_setlist, find_similar_songs, and plan_worship_setlist for deep theological lookup & planning. 3) Write intents (propose_setlist_save, propose_playlist_patch, propose_live_queue) stage 1-tap confirmation cards only and never mutate user accounts directly. 4) To make projection slides, plan the setlist first, then call create_worship_slides with songIds and give the user the returned pptxUrl (download) and projectorUrl (TV/projector); never write lyrics yourself. For group worship （小组诗歌）, pass per-song youtubeUrl （官方嵌入） or audioUrl （爱赞美直链/页面链接） in songs/sources — projectorUrl then includes playback controls with big lyrics.',
      });
    case 'ping':
      return rpcOk(id, {});
    case 'tools/list':
      return rpcOk(id, {
        tools: MCP_TOOLS.map((t) => ({
          name: t.name,
          title: t.name,
          description: `[Tier ${t.tier} · ${t.domain}] ${t.description}`,
          inputSchema: t.inputSchema,
          annotations: { ...t.annotations, openWorldHint: false },
        })),
      });
    case 'tools/call': {
      const toolName = String(params.name || '');
      const toolArgs = (params.arguments && typeof params.arguments === 'object'
        ? params.arguments
        : {}) as Record<string, unknown>;
      return rpcOk(id, await executeMcpTool(env, toolName, toolArgs, auth, { creatorKey }));
    }
    case 'resources/list':
      return rpcOk(id, { resources: MCP_RESOURCES });
    case 'resources/templates/list':
      return rpcOk(id, { resourceTemplates: MCP_RESOURCE_TEMPLATES });
    case 'resources/read': {
      const uri = String(params.uri || '').trim();
      const res = await readMcpResource(uri, env);
      if (!res) return rpcErr(id, -32002, `resource not found: ${uri}`);
      return rpcOk(id, res);
    }
    case 'prompts/list':
      return rpcOk(id, { prompts: MCP_PROMPTS });
    case 'prompts/get': {
      const pName = String(params.name || '').trim();
      const pArgs = (params.arguments && typeof params.arguments === 'object'
        ? params.arguments
        : {}) as Record<string, string>;
      const messages = buildPromptMessages(pName, pArgs);
      if (!messages) return rpcErr(id, -32602, `unknown prompt: ${pName}`);
      return rpcOk(id, { description: MCP_PROMPTS.find((p) => p.name === pName)?.description || pName, messages });
    }
    default:
      return rpcErr(id, -32601, `method not found: ${method}`);
  }
}

export async function handleMcp(request: Request, env: SyncEnv): Promise<Response> {
  if (request.method === 'GET') {
    return jsonResponse(
      {
        service: 'tovcore-mcp',
        brand: 'TovCore',
        protocol: MCP_PROTOCOL,
        version: SERVER_VERSION,
        transport: 'Streamable HTTP POST (JSON-RPC 2.0)',
        docsUrl: 'https://tovcore.com/mcp/',
        llmsTxt: 'https://tovcore.com/llms.txt',
        discoveryUrl: 'https://tovcore.com/.well-known/mcp.json',
        hint: 'Send JSON-RPC 2.0 POST requests (initialize, tools/list, tools/call, resources/list, prompts/list) to this endpoint.',
      },
      405,
    );
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(rpcErr(null, -32700, 'parse error'), 400);
  }

  const rawAuth = request.headers.get('authorization') || '';
  const auth = rawAuth ? await verifyMcpCallerAuth(rawAuth, env) : null;
  // 投影片限流/幂等归属：登录按账号，匿名按 IP 哈希（不存原始 IP）
  const ip = request.headers.get('cf-connecting-ip') || ((request.headers.get('x-forwarded-for') || '').split(',')[0] ?? '').trim();
  const creatorKey = auth?.userId ? `user:${auth.userId}` : ip ? `ip:${(await sha256Hex(ip)).slice(0, 24)}` : 'anon:unknown';

  const batch = Array.isArray(body) ? body : [body];
  const responses: unknown[] = [];
  for (const item of batch) {
    if (!item || typeof item !== 'object') {
      responses.push(rpcErr(null, -32600, 'invalid request'));
      continue;
    }
    const res = await handleMcpMessage(item as Record<string, unknown>, env, auth, creatorKey);
    if (res) responses.push(res);
  }

  if (responses.length === 0) {
    return new Response(null, { status: 202, headers: CORS_HEADERS });
  }
  return jsonResponse(Array.isArray(body) ? responses : responses[0]);
}

export async function handleMcpInboxRoute(request: Request, env: SyncEnv, subPath: string): Promise<Response> {
  const rawAuth = request.headers.get('authorization') || '';
  const auth = await verifyActiveSession(rawAuth, env);
  if (!auth) {
    return jsonResponse({ error: 'login required' }, 401);
  }
  await ensureMcpProposalsTable(env);

  if ((subPath === '' || subPath === '/') && request.method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT * FROM tovcore_mcp_proposals WHERE user_id = ? AND status = ? ORDER BY created_at DESC LIMIT 30',
    )
      .bind(auth.userId, 'pending')
      .all<McpProposalRow>();
    const items = (results || []).map((r) => ({
      proposalId: r.proposal_id,
      kind: r.kind,
      title: r.title,
      songIds: JSON.parse(r.song_ids_json || '[]') as string[],
      notes: r.notes,
      source: r.source,
      status: r.status,
      createdAt: r.created_at,
    }));
    return jsonResponse({ ok: true, items });
  }

  const confirmMatch = subPath.match(/^\/([^/]+)\/confirm$/);
  if (confirmMatch?.[1] && request.method === 'POST') {
    const proposalId = decodeURIComponent(confirmMatch[1]);
    const row = await env.DB.prepare('SELECT * FROM tovcore_mcp_proposals WHERE proposal_id = ? AND user_id = ?')
      .bind(proposalId, auth.userId)
      .first<McpProposalRow>();
    if (!row) return jsonResponse({ error: 'proposal_not_found' }, 404);
    await env.DB.prepare('UPDATE tovcore_mcp_proposals SET status = ?, decided_at = ? WHERE proposal_id = ? AND user_id = ?')
      .bind('confirmed', Date.now(), proposalId, auth.userId)
      .run();
    return jsonResponse({
      ok: true,
      proposalId,
      kind: row.kind,
      title: row.title,
      songIds: JSON.parse(row.song_ids_json || '[]') as string[],
      notes: row.notes,
    });
  }

  const rejectMatch = subPath.match(/^\/([^/]+)\/reject$/);
  if (rejectMatch?.[1] && request.method === 'POST') {
    const proposalId = decodeURIComponent(rejectMatch[1]);
    await env.DB.prepare('UPDATE tovcore_mcp_proposals SET status = ?, decided_at = ? WHERE proposal_id = ? AND user_id = ?')
      .bind('rejected', Date.now(), proposalId, auth.userId)
      .run();
    return jsonResponse({ ok: true, proposalId, status: 'rejected' });
  }

  return jsonResponse({ error: 'not_found' }, 404);
}
