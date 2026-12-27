// 社区实时动态曲库服务端接口（纯 Cloudflare D1 + R2，零外部数据库依赖）：
//   GET    /api/community-song?limit=100 | ?ids=yt:...,u:... → 公开只读「最新收录」列表与批量查询
//   POST   /api/community-song                               → 服务端 8 道防线核验后写入 D1 tovcore_community_songs
//   POST   /api/community-song (action=report | embed_error) → 举报（满 3 次自动 hidden 墓碑）或禁嵌自动撤下
//   DELETE /api/community-song?id=<songId>                   → 本人/管理员撤回公开（withdrawn 墓碑）并同步删 R2 community-audio/<uid>/

import bethelData from '../../../data/bethel.json';
import bethelSwitch from '../../../data/bethel-switch.json';
import {
  getCommunitySongsByIdsD1,
  listActiveCommunitySongsD1,
  markEmbedBlockedD1,
  reportCommunitySongD1,
  upsertCommunitySongD1,
  withdrawCommunitySongD1,
} from '../../../workers/tovcore-sync/src/community-d1.ts';
import { verifyActiveSession } from '../../../workers/tovcore-sync/src/jwt.ts';
import { sha256Hex, type SyncEnv } from '../../../workers/tovcore-sync/src/types.ts';
import {
  handleCommunitySongDelete,
  handleCommunitySongPost,
  type CommunitySongServerDeps,
} from '../../src/lib/community-song-server';

type Ctx = { request: Request; env: SyncEnv };

const BETHEL_ARTISTS = Object.keys((bethelData as { artists?: Record<string, unknown> }).artists ?? {});
const BETHEL_PLAY = Boolean((bethelSwitch as { play?: boolean }).play);

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
};

const json = (body: unknown, status = 200, cache = 'no-store') =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cache,
      ...CORS_HEADERS,
    },
  });

function buildDeps(env: SyncEnv): CommunitySongServerDeps | null {
  if (!env.DB) return null;
  return {
    bethelArtists: BETHEL_ARTISTS,
    bethelPlay: BETHEL_PLAY,
    fetchFn: fetch,
    resolveUserId: async (authHeader: string) => {
      const auth = await verifyActiveSession(authHeader, env);
      return auth?.userId ?? null;
    },
    hashIp: (ip: string) => sha256Hex(`tovcore-cs:${ip}`),
    dbUpsert: (row) => upsertCommunitySongD1(env.DB, row),
    dbWithdraw: (songId, userId, ipHash) => withdrawCommunitySongD1(env.DB, songId, userId, ipHash),
    dbReport: (songId, reporterKey, userId, reason) => reportCommunitySongD1(env.DB, songId, reporterKey, userId, reason),
    dbMarkEmbedBlocked: (songId) => markEmbedBlockedD1(env.DB, songId),
    r2Delete: env.MEDIA
      ? async (path: string) => {
          await env.MEDIA!.delete(path);
        }
      : undefined,
  };
}

export const onRequestOptions = async () => new Response(null, { status: 204, headers: CORS_HEADERS });

export const onRequestGet = async ({ request, env }: Ctx) => {
  if (!env.DB) return json({ ok: false, items: [], reason: 'server_not_configured' }, 503);
  const sp = new URL(request.url).searchParams;
  try {
    const idsParam = sp.get('ids');
    if (idsParam) {
      const items = await getCommunitySongsByIdsD1(env.DB, idsParam.split(','));
      return json({ ok: true, items }, 200, 'public, max-age=15');
    }
    const limit = Number(sp.get('limit') || 100);
    const items = await listActiveCommunitySongsD1(env.DB, limit);
    return json({ ok: true, items }, 200, 'public, max-age=15');
  } catch (err) {
    return json({ ok: false, items: [], reason: 'server_error', detail: (err as Error).message }, 502);
  }
};

export const onRequestPost = async ({ request, env }: Ctx) => {
  const deps = buildDeps(env);
  if (!deps) return json({ ok: false, privateOnly: true, reason: 'server_not_configured' }, 503);
  let payload: Record<string, unknown>;
  try {
    payload = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, reason: 'invalid_json' }, 400);
  }
  const clientIp = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '';
  const authHeader = request.headers.get('authorization') || '';
  try {
    const res = await handleCommunitySongPost(payload, { authHeader, clientIp }, deps);
    return json(res.body, res.status);
  } catch (err) {
    return json({ ok: false, privateOnly: true, reason: 'server_error', detail: (err as Error).message }, 502);
  }
};

export const onRequestDelete = async ({ request, env }: Ctx) => {
  const deps = buildDeps(env);
  if (!deps) return json({ ok: false, reason: 'server_not_configured' }, 503);
  const songId = new URL(request.url).searchParams.get('id') || '';
  const clientIp = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '';
  const authHeader = request.headers.get('authorization') || '';
  try {
    const res = await handleCommunitySongDelete(songId, { authHeader, clientIp }, deps);
    return json(res.body, res.status);
  } catch (err) {
    return json({ ok: false, reason: 'server_error', detail: (err as Error).message }, 502);
  }
};
