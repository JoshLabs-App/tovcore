// 整站投票汇总（纯 Cloudflare D1 单次聚合，无 1000 行截断限制，边缘缓存 5 分钟）
import { computeVoteTotalsD1 } from '../../../workers/tovcore-sync/src/db-gateway.ts';
import type { SyncEnv } from '../../../workers/tovcore-sync/src/types.ts';

type Ctx = { request: Request; env: SyncEnv; waitUntil: (p: Promise<unknown>) => void };

const EDGE_TTL = 300;
const BROWSER_TTL = 60;

export const onRequestGet = async ({ request, env, waitUntil }: Ctx) => {
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(`${new URL(request.url).origin}/__vote-totals/v4`);
  const hit = await cache.match(key);
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': `public, max-age=${BROWSER_TTL}`,
    'access-control-allow-origin': '*',
  };
  if (hit) return new Response(hit.body, { headers });
  let body: string;
  try {
    if (!env.DB) throw new Error('db unavailable');
    const totals = await computeVoteTotalsD1(env.DB);
    body = JSON.stringify({ at: new Date().toISOString(), ...totals });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), {
      status: 502,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  waitUntil(cache.put(key, new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${EDGE_TTL}` } })));
  return new Response(body, { headers });
};
