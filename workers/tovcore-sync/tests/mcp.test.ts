import assert from 'node:assert/strict';
import test from 'node:test';
import { __resetMcpCacheForTests, handleMcp } from '../src/mcp.ts';
import { fnv1aShard } from '../src/mcp-pack.ts';
import { handleMcpTokensRoute } from '../src/mcp-tokens.ts';
import { sha256Hex, type D1DatabaseLike, type R2BucketLike, type SyncEnv } from '../src/types.ts';

async function deflateRaw(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function makeMockEnv(opts?: { personalToken?: string; playlists?: Array<{ id: string; name: string; songIds: string[] }> }): Promise<SyncEnv> {
  const hotIndex = {
    schemaVersion: 2,
    generatedAt: '2026-11-27T00:00:00Z',
    dicts: {
      artists: ['赞美之泉', 'CityAlight', 'Bethel Music'],
      artistsEn: ['Stream of Praise', 'CityAlight', 'Bethel Music'],
      themes: [{ code: 'cross', zh: '十字架', en: 'Cross' }],
      books: [{ code: 'psa', zh: '诗篇', en: 'Psalms' }],
    },
    rows: [
      ['t01', '全能的主', 'Almighty God', 0, 92, 0 | (1 << 2) | (1 << 4), 'a1', 'yt1', -1, [0], [0], ''],
      ['t02', '唯有基督', 'In Christ Alone', 1, 95, 1 | (1 << 3) | (1 << 4), 'a2', 'yt2', -1, [0], [0], ''],
      ['t03', '主恩典够用', 'Grace Is Enough', 0, 88, 0 | (1 << 3) | (1 << 4), 'a3', 'yt3', -1, [0], [0], ''],
      ['t04', 'Bethel Sample', 'Bethel Sample', 2, 90, 0 | (1 << 2) | (1 << 5), '', 'yt4', -1, [0], [0], ''],
      ['t05', '偏低测试歌', 'Low Score Song', 0, 68, 0 | (1 << 3) | (1 << 4), 'a5', '', -1, [0], [0], ''],
    ],
  };
  const hotBytes = new TextEncoder().encode(JSON.stringify(hotIndex));

  // Build a real TOVPACK2 directory + deflate-raw shard for song 't01'
  const bucket = fnv1aShard('t01');
  const shardJson = JSON.stringify({
    shard: bucket,
    songs: {
      t01: {
        eval: {
          score: 9.2,
          rubricVersion: 'v3.3',
          sub: { B: 9.5, F: 9.5, C: 9.2, U: 5.5 },
          summary: '以三一神为中心的稳健会众赞美诗歌，紧扣诗篇主权主题。',
          biblicalReason: '词句忠于诗篇与启示录关于神全能主权的启示。',
          focusReason: '敬拜焦点完全指向神本身。',
          clarityReason: '神与人的关系清楚明确。',
          scriptureRefs: ['诗篇 23:1', '罗马书 8:28'],
        },
        meta: {
          year: '2021',
          albums: ['敬拜精选'],
        },
      },
    },
  });
  const shardCompressed = await deflateRaw(shardJson);
  const packOffset = 16;
  const packBuf = new Uint8Array(packOffset + shardCompressed.length);
  packBuf.set(shardCompressed, packOffset);

  const dirBuf = new ArrayBuffer(16 + 1024 * 8);
  const dirBytes = new Uint8Array(dirBuf);
  dirBytes.set(new TextEncoder().encode('TOVPACK2'), 0);
  const dirView = new DataView(dirBuf);
  dirView.setInt32(8, 1024, true);
  dirView.setInt32(16 + bucket * 8, packOffset, true);
  dirView.setInt32(16 + bucket * 8 + 4, shardCompressed.length, true);

  const MEDIA: R2BucketLike = {
    async get(key, options) {
      if (key === 'v2/corpus/hot-index.json') {
        return {
          body: null,
          async arrayBuffer() {
            return hotBytes.buffer.slice(hotBytes.byteOffset, hotBytes.byteOffset + hotBytes.byteLength);
          },
        };
      }
      if (key === 'v2/corpus/pack-dir.bin') {
        return {
          body: null,
          async arrayBuffer() {
            return dirBuf.slice(0);
          },
        };
      }
      if (key === 'v2/corpus/tovcore-offline.pack') {
        const range = options?.range && !('get' in options.range) ? options.range : { offset: 0, length: packBuf.length };
        const sliced = packBuf.slice(range.offset, range.offset + range.length);
        return {
          body: new Blob([sliced]).stream(),
          async arrayBuffer() {
            return sliced.buffer.slice(sliced.byteOffset, sliced.byteOffset + sliced.byteLength);
          },
        };
      }
      return null;
    },
    async put() {
      return {};
    },
    async delete() {
      return {};
    },
    async list() {
      return { objects: [], truncated: false };
    },
  };

  const tokenHash = opts?.personalToken ? await sha256Hex(opts.personalToken) : null;
  const recordedGaps: string[] = [];

  const DB: D1DatabaseLike = {
    prepare(query: string) {
      let bound: unknown[] = [];
      return {
        bind(...values: unknown[]) {
          bound = values;
          return this;
        },
        async first<T>() {
          if (query.includes('FROM tovcore_mcp_tokens') && tokenHash && bound[0] === tokenHash) {
            return {
              token_id: 'tok_demo',
              user_id: '11111111-1111-4111-8111-111111111111',
              email: 'leader@tovcore.com',
              display_name: '主领测试',
              public_id: 'leader1',
              is_admin: 0,
              status: 'active',
            } as T;
          }
          return null;
        },
        async all<T>() {
          if (query.includes('FROM tovcore_playlists')) {
            return {
              results: (opts?.playlists || []).map((p) => ({
                id: p.id,
                name: p.name,
                song_ids_json: JSON.stringify(p.songIds),
                updated_at: '2026-11-27T00:00:00Z',
              })) as T[],
            };
          }
          return { results: [] };
        },
        async run() {
          if (query.includes('INTO tovcore_mcp_gaps')) {
            recordedGaps.push(String(bound[0] || ''));
          }
          return { success: true };
        },
      };
    },
    async batch() {
      return [];
    },
  };

  return Object.assign({ DB, MEDIA }, { __recordedGaps: recordedGaps }) as SyncEnv & { __recordedGaps: string[] };
}

async function rpc(env: SyncEnv, payload: unknown, authHeader?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authHeader) headers.Authorization = authHeader;
  const req = new Request('https://tovcore-sync.joshlabs.app/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const res = await handleMcp(req, env);
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

test('MCP GET returns 405 with transport & discovery hints', async () => {
  const env = await makeMockEnv();
  const res = await handleMcp(new Request('https://tovcore-sync.joshlabs.app/mcp', { method: 'GET' }), env);
  assert.equal(res.status, 405);
  const body = (await res.json()) as Record<string, any>;
  assert.equal(body.service, 'tovcore-mcp');
  assert.equal(body.llmsTxt, 'https://tovcore.com/llms.txt');
});

test('MCP initialize + tools/list + resources + prompts', async () => {
  __resetMcpCacheForTests();
  const env = await makeMockEnv();

  const init = await rpc(env, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(init.status, 200);
  assert.equal(init.body.result.serverInfo.name, 'tovcore-cloud');
  assert.ok(init.body.result.capabilities.resources);
  assert.ok(init.body.result.capabilities.prompts);

  const listed = await rpc(env, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const names = listed.body.result.tools.map((t: any) => t.name);
  assert.equal(names.length, 14);
  for (const expected of [
    'get_system_manifest',
    'search_songs',
    'get_song_detail',
    'audit_setlist',
    'find_similar_songs',
    'get_my_playlists',
    'propose_setlist_save',
    'propose_playlist_patch',
    'propose_live_queue',
    'create_worship_slides',
  ]) {
    assert.ok(names.includes(expected), `missing tool ${expected}`);
  }

  const resList = await rpc(env, { jsonrpc: '2.0', id: 3, method: 'resources/list' });
  assert.ok(resList.body.result.resources.some((r: any) => r.uri === 'tovcore://rubric'));
  assert.ok(resList.body.result.resources.some((r: any) => r.uri === 'tovcore://scenarios'));

  const rubric = await rpc(env, { jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'tovcore://rubric' } });
  assert.ok(rubric.body.result.contents[0].text.includes('v3.3'));

  const songRes = await rpc(env, { jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'tovcore://song/t01' } });
  assert.ok(songRes.body.result.contents[0].text.includes('全能的主'));
  assert.ok(songRes.body.result.contents[0].text.includes('以三一神为中心'));

  const prompts = await rpc(env, { jsonrpc: '2.0', id: 6, method: 'prompts/list' });
  assert.equal(prompts.body.result.prompts.length, 3);

  const promptGet = await rpc(env, {
    jsonrpc: '2.0',
    id: 7,
    method: 'prompts/get',
    params: { name: 'sunday-worship-planner', arguments: { themeOrScripture: '罗马书 8 章' } },
  });
  assert.ok(promptGet.body.result.messages[0].content.text.includes('罗马书 8 章'));
});

test('MCP get_song_detail reads full R2 TOVPACK2 theological review', async () => {
  __resetMcpCacheForTests();
  const env = await makeMockEnv();
  const res = await rpc(env, {
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: 'get_song_detail', arguments: { songId: 't01' } },
  });
  const sc = res.body.result.structuredContent;
  assert.equal(sc.found, true);
  assert.equal(sc.source, 'r2-hot-index+pack-shard');
  assert.equal(sc.theologicalReview.rubricVersion, 'v3.3');
  assert.equal(sc.theologicalReview.sub.B, 9.5);
  assert.ok(sc.song.markdownUrl.endsWith('/song/t01.md'));
});

test('MCP audit_setlist flags low scores, D-428 Bethel hits, and suggests replacements', async () => {
  __resetMcpCacheForTests();
  const env = await makeMockEnv();
  const res = await rpc(env, {
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: { name: 'audit_setlist', arguments: { songs: ['t01', 't04', 't05', '未收录的诗歌'], minScore: 8.0 } },
  });
  const sc = res.body.result.structuredContent;
  assert.equal(sc.checkedCount, 4);
  assert.ok(sc.warningCount >= 3);
  const bethelItem = sc.items.find((x: any) => x.input === 't04');
  assert.equal(bethelItem.status, 'needs_attention');
  assert.ok(bethelItem.suggestedReplacements.length >= 1);
  const lowItem = sc.items.find((x: any) => x.input === 't05');
  assert.equal(lowItem.status, 'needs_attention');
});

test('MCP find_similar_songs excludes Bethel and respects minScore', async () => {
  __resetMcpCacheForTests();
  const env = await makeMockEnv();
  const res = await rpc(env, {
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: { name: 'find_similar_songs', arguments: { songId: 't05', minScore: 8.5, sameLang: true } },
  });
  const alts = res.body.result.structuredContent.alternatives;
  assert.ok(alts.length >= 1);
  assert.ok(alts.every((s: any) => !s.isBethel && s.score >= 8.5));
});

test('MCP Personal AI Token (tvc_...) unlocks get_my_playlists & two-phase proposals', async () => {
  __resetMcpCacheForTests();
  const personalToken = 'tvc_0123456789abcdef0123456789abcdef';
  const env = await makeMockEnv({
    personalToken,
    playlists: [{ id: 'pl-1', name: '上周主日', songIds: ['t01', 't03'] }],
  });

  // Without auth -> AUTH_REQUIRED
  const noAuth = await rpc(env, {
    jsonrpc: '2.0',
    id: 13,
    method: 'tools/call',
    params: { name: 'get_my_playlists', arguments: {} },
  });
  assert.equal(noAuth.body.result.isError, true);
  assert.equal(noAuth.body.result.structuredContent.error.code, 'AUTH_REQUIRED');

  // With Personal AI Token -> succeeds
  const authed = await rpc(
    env,
    { jsonrpc: '2.0', id: 14, method: 'tools/call', params: { name: 'get_my_playlists', arguments: {} } },
    `Bearer ${personalToken}`,
  );
  assert.equal(authed.body.result.structuredContent.count, 1);
  assert.equal(authed.body.result.structuredContent.playlists[0].name, '上周主日');

  // Propose playlist patch & live queue
  const patch = await rpc(
    env,
    {
      jsonrpc: '2.0',
      id: 15,
      method: 'tools/call',
      params: {
        name: 'propose_playlist_patch',
        arguments: { playlistId: 'pl-1', title: '本周主日', songIds: ['t01', 't02'], idempotency_key: 'patch-1', reason: '替换低分曲' },
      },
    },
    `Bearer ${personalToken}`,
  );
  assert.equal(patch.body.result.structuredContent.requiresOwnerConfirmation, true);
  assert.equal(patch.body.result.structuredContent.persistedToInbox, true);

  const live = await rpc(
    env,
    {
      jsonrpc: '2.0',
      id: 16,
      method: 'tools/call',
      params: {
        name: 'propose_live_queue',
        arguments: { title: '小组同屏敬拜', songIds: ['t01', 't03'], idempotency_key: 'live-1' },
      },
    },
    `Bearer ${personalToken}`,
  );
  assert.ok(live.body.result.structuredContent.card.confirmUrl.includes('live_queue=1'));

  // Token management route requires active session (rejects unauthenticated calls)
  const unauthTokens = await handleMcpTokensRoute(new Request('https://tovcore-sync.joshlabs.app/api/mcp/tokens'), env, '');
  assert.equal(unauthTokens.status, 401);
});

test('MCP plan_worship_setlist, search_by_scripture, negativeConstraints & forbidden guard', async () => {
  __resetMcpCacheForTests();
  const env = await makeMockEnv();

  const sc = await rpc(env, {
    jsonrpc: '2.0',
    id: 20,
    method: 'tools/call',
    params: { name: 'search_by_scripture', arguments: { scripture: '诗篇 23', lang: 'zh', minScore: 8.0 } },
  });
  assert.equal(sc.body.result.structuredContent.count, 2);

  const neg = await rpc(env, {
    jsonrpc: '2.0',
    id: 21,
    method: 'tools/call',
    params: {
      name: 'plan_worship_setlist',
      arguments: { lang: 'zh', count: 2, minScore: 8.0, negativeConstraints: ['全能的主'] },
    },
  });
  const negIds = neg.body.result.structuredContent.songs.map((s: any) => s.id);
  assert.ok(!negIds.includes('t01'));

  const forbidden = await rpc(env, {
    jsonrpc: '2.0',
    id: 22,
    method: 'tools/call',
    params: { name: 'delete_user_playlist', arguments: {} },
  });
  assert.equal(forbidden.body.result.isError, true);
  assert.equal(forbidden.body.result.structuredContent.error.code, 'MCP_CALLER_FORBIDDEN');
});
