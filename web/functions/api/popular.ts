// Shared live ranking for web and native apps. Pure Cloudflare D1 + Edge Cache (60s).
import { computePopularPlaysD1 } from '../../../workers/tovcore-sync/src/db-gateway.ts';
import type { SyncEnv } from '../../../workers/tovcore-sync/src/types.ts';
import { rankArtists } from '../_shared/popular';

type Ctx = { request: Request; env: SyncEnv; waitUntil: (p: Promise<unknown>) => void };

export const onRequestGet = async (ctx: Ctx) => {
  const { request, env } = ctx;
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(`${new URL(request.url).origin}/__popular/v2`);
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=30', 'access-control-allow-origin': '*' };
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, { headers });
  try {
    if (!env.DB) throw new Error('db unavailable');
    const [stats, index] = await Promise.all([
      computePopularPlaysD1(env.DB),
      fetch(new URL('/app/popular-map.json', request.url)),
    ]);
    if (!index.ok) throw new Error('popular unavailable');
    const body = JSON.stringify({ at: new Date().toISOString(), artists: rankArtists(stats, await index.json()) });
    ctx.waitUntil(cache.put(key, new Response(body, { headers: { ...headers, 'cache-control': 'public, max-age=60' } })));
    return new Response(body, { headers });
  } catch {
    return new Response(JSON.stringify({ error: 'popular unavailable' }), { status: 502, headers: { ...headers, 'cache-control': 'no-store' } });
  }
};
