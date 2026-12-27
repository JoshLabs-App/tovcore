// D-132：歌曲页 / 经文页打开时才生成。构建时只有一页外壳（/<kind>/__shell__/）和数据分片（/ssr-data/<kind>/<分片>.bin，
// gzip 过的 JSON），这里收到 /<kind>/<编号>/ 时：取分片 → 解压 → 找到这一页的数据 → 用 src/lib/ssr/ 里同一个渲染函数拼正文 → 填进外壳。
// 边缘缓存（caches.default，键带构建版本号）+ ETag / 304；不带斜杠 308 到带斜杠（canonical 都带斜杠，D-78）；
// 查不到的交回 Pages 原来的处理。取文件都走 env.ASSETS（静态文件，不算 Functions 请求）。
// O-257：浏览器也存 5 分钟（来回翻页不再打到这里）；查不到的键也记进边缘缓存（乱写的网址不再每次读分片 + 解析整张旧编号表），
// 旧编号表同一个 isolate 里只解析一次。
import { SHARDS, shardOf, shardName, type Kind } from '../../src/lib/ssr/shard';
import { fillShell, type Head } from '../../src/lib/ssr/html';

type Env = { ASSETS: { fetch: (r: Request | string) => Promise<Response> } };
type Ctx = { request: Request; env: Env; next: () => Promise<Response>; waitUntil: (p: Promise<unknown>) => void };
type Render<V> = (v: V) => { head: Head; body: string; body2: string };

// 和 public/_headers 同一套安全头（D-398）；_headers 只管静态文件，这里生成的页要自己带
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};
const MARKDOWN_CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-allow-headers': 'Accept, If-None-Match',
  'vary': 'Accept',
};

// 同一次部署里外壳、版本号、旧编号表不变，同一个 isolate 里只取一次
const memoJson = new Map<string, Promise<Record<string, string>>>();
const aliasMap = (env: Env, url: string) => {
  let p = memoJson.get(url);
  if (!p) {
    p = env.ASSETS.fetch(url).then((x) => (x.ok ? x.json() : {})).catch(() => ({})) as Promise<Record<string, string>>;
    memoJson.set(url, p);
  }
  return p;
};
const memo = new Map<string, Promise<string>>();
const text = (env: Env, url: string) => {
  let p = memo.get(url);
  if (!p) {
    p = env.ASSETS.fetch(url).then((r) => { if (!r.ok) throw new Error(`${url} ${r.status}`); return r.text(); });
    p.catch(() => memo.delete(url));
    memo.set(url, p);
  }
  return p;
};

const SHARD_LRU_CAP = 32;
const shardLru = new Map<string, Promise<Record<string, unknown> | null>>();

async function fetchAndDecodeShard(env: Env, url: string): Promise<Record<string, unknown> | null> {
  const res = await env.ASSETS.fetch(url);
  if (!res.ok || !res.body) return null;
  const buf = new Uint8Array(await res.arrayBuffer());
  // 文件是 gzip（1f 8b 开头）；万一中间哪一层已经解过压，就直接当 JSON
  const raw = buf[0] === 0x1f && buf[1] === 0x8b
    ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
    : new TextDecoder().decode(buf);
  return JSON.parse(raw);
}

function readShard(env: Env, url: string, version: string): Promise<Record<string, unknown> | null> {
  const cacheKey = `${version}:${url}`;
  const hit = shardLru.get(cacheKey);
  if (hit) {
    shardLru.delete(cacheKey);
    shardLru.set(cacheKey, hit);
    return hit;
  }
  const p = fetchAndDecodeShard(env, url).then(
    (data) => {
      if (!data) shardLru.delete(cacheKey);
      return data;
    },
    (err) => {
      shardLru.delete(cacheKey);
      throw err;
    },
  );
  if (shardLru.size >= SHARD_LRU_CAP) {
    const oldest = shardLru.keys().next().value;
    if (oldest !== undefined) shardLru.delete(oldest);
  }
  shardLru.set(cacheKey, p);
  return p;
}

/** 网址 → 数据键；不带结尾斜杠的给 308（和 Pages 静态页一样，canonical 都带斜杠，D-78）；不归这里管的给 null */
export type Route = (path: string) => { key: string } | { redirect: string } | null;
const slash = (path: string): { redirect: string } | null => (path.endsWith('/') ? null : { redirect: path + '/' });
const dec = (x: string) => { try { return decodeURIComponent(x); } catch { return null; } };
/** /song/<id>/、/v/<slug>/ */
export const oneSegment = (prefix: string): Route => (path) => {
  const m = path.match(new RegExp(`^/${prefix}/([^/]+)/?$`));
  const key = m && dec(m[1]);
  return key == null ? null : slash(path) ?? { key };
};
/** /topic/<slug>/ = 第 1 页，/topic/<slug>/<页>/（D-132 大列表分页）→ 键 topic/<slug>/<页> */
export const listRoute = (prefix: string): Route => (path) => {
  // 音乐人页另有四档子页 /artist/<slug>/<a|b|c|d>/（D-229 / O-130），键 artist/<slug>/<档>/<页>
  const m = path.match(new RegExp(`^/${prefix}/([^/]+)(?:/([a-d]))?(?:/([1-9]\\d*))?/?$`));
  const slug = m && dec(m[1]);
  if (slug == null || m![3] === '1' || (m![2] && prefix !== 'artist')) return null;
  return slash(path) ?? { key: `${prefix}/${slug}/${m![2] ? m![2] + '/' : ''}${m![3] ?? 1}` };
};
/** /songs/、/songs/<页>/、/songs/en/、/songs/en/<页>/ → 键 songs/<zh|en>/<页> */
export const songsRoute: Route = (path) => {
  const m = path.match(/^\/songs(\/en)?(?:\/([1-9]\d*))?\/?$/);
  if (!m || m[2] === '1') return null;
  return slash(path) ?? { key: `songs/${m[1] ? 'en' : 'zh'}/${m[2] ?? 1}` };
};

interface Opts<V> {
  kind: Kind; // 数据分片：/ssr-data/<kind>/<分片>.bin
  shell: string; // 外壳网址，如 /song/__shell__/
  route: Route;
  render: Render<V>;
  renderMarkdown?: (v: V) => string; // 可选：面向 AI / Agent 的低 Token Markdown 直出
  aliases?: (key: string) => string | null; // 数据里没有这个键时，查旧编号表（返回旧编号表的网址）
  aliasKey?: (key: string) => string; // 旧编号表里查哪个键（默认就是 key；音乐人页按网址段查，不带页码）
  redirectTo?: (to: string, key: string) => string; // 旧编号 → 新网址
}

export function serveSsr<V>(o: Opts<V>) {
  return async (ctx: Ctx): Promise<Response> => {
    const { request, env } = ctx;
    if (request.method === 'OPTIONS' && o.renderMarkdown) {
      return new Response(null, { status: 204, headers: { ...MARKDOWN_CORS_HEADERS, ...SECURITY_HEADERS } });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return ctx.next();
    const url = new URL(request.url);
    // tovcore.pages.dev 不过 tovcore.com 的防火墙 / 限流（D-398），生成页一律转回正式域名；<哈希>.tovcore.pages.dev 预览照旧
    if (url.hostname === 'tovcore.pages.dev') return Response.redirect(`https://tovcore.com${url.pathname}${url.search}`, 301);
    if (url.pathname === o.shell) return new Response('Not found', { status: 404 });

    const wantsMdPath = Boolean(o.renderMarkdown && url.pathname.endsWith('.md'));
    const wantsMdAccept = Boolean(o.renderMarkdown && /\btext\/markdown\b/i.test(request.headers.get('accept') || ''));
    const effectivePath = wantsMdPath ? `${url.pathname.slice(0, -3)}/` : url.pathname;
    const r = o.route(effectivePath);
    if (!r) return ctx.next();
    if ('redirect' in r) {
      if (!wantsMdPath && !wantsMdAccept) {
        return new Response(null, { status: 308, headers: { location: r.redirect + url.search } });
      }
      const r2 = o.route(r.redirect);
      if (!r2 || 'redirect' in r2) return ctx.next();
      return serveMarkdownOnly(ctx, o, url.origin, r2.key);
    }
    const { key } = r;
    if (wantsMdPath || wantsMdAccept) {
      return serveMarkdownOnly(ctx, o, url.origin, key);
    }

    const origin = url.origin;
    const version = (await text(env, `${origin}/ssr-data/version.txt`)).trim();
    const etag = `"${version}-${encodeURIComponent(key)}"`;
    const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300, stale-while-revalidate=3600', etag, ...SECURITY_HEADERS };
    if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });

    // 边缘缓存：键带构建版本号，部署新版自然换一批，不会拿到旧页
    const cache = (caches as unknown as { default: Cache }).default;
    const cacheKey = new Request(`${origin}/__ssr-cache/${version}/${o.kind}/${encodeURIComponent(key)}`);
    let html: string | undefined;
    const hit = await cache.match(cacheKey);
    if (hit?.headers.get('x-ssr-miss')) return ctx.next(); // 上次就查不到（O-257）
    if (hit) html = await hit.text();
    else {
      const [shard, shell] = await Promise.all([
        readShard(env, `${origin}/ssr-data/${o.kind}/${shardName(shardOf(key, SHARDS[o.kind]))}.bin`, version),
        text(env, origin + o.shell),
      ]);
      const view = shard?.[key] as V | undefined;
      if (!view) {
        // 合并掉的旧编号（D-128 / O-83）：301 到现在的页
        const table = o.aliases?.(key);
        if (table && o.redirectTo) {
          const map = await aliasMap(env, origin + table);
          const to = map[o.aliasKey ? o.aliasKey(key) : key];
          if (to) return new Response(null, { status: 301, headers: { location: o.redirectTo(to, key) + url.search } });
        }
        // 没有这一页：记一笔（1 小时），交回 Pages 原来的处理（和以前一样）。旧编号 301 不记，下次照样查表跳转
        if (!/^(?:yt:|u:)/.test(key)) {
          ctx.waitUntil(cache.put(cacheKey, new Response('', { headers: { 'x-ssr-miss': '1', 'cache-control': 'public, max-age=3600' } })));
        }
        return ctx.next();
      }
      const page = o.render(view);
      html = fillShell(shell, o.shell, page.head, page.body, page.body2);
      ctx.waitUntil(cache.put(cacheKey, new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=86400' } })));
    }
    return new Response(request.method === 'HEAD' ? null : html, { headers });
  };
}

async function serveMarkdownOnly<V>(ctx: Ctx, o: Opts<V>, origin: string, key: string): Promise<Response> {
  const { request, env } = ctx;
  const version = (await text(env, `${origin}/ssr-data/version.txt`).catch(() => 'v')).trim() || 'v';
  const shard = await readShard(env, `${origin}/ssr-data/${o.kind}/${shardName(shardOf(key, SHARDS[o.kind]))}.bin`, version);
  const view = shard?.[key] as V | undefined;
  if (!view || !o.renderMarkdown) {
    const table = o.aliases?.(key);
    if (table && o.redirectTo) {
      const map = await aliasMap(env, origin + table);
      const to = map[o.aliasKey ? o.aliasKey(key) : key];
      if (to) {
        const mdTarget = o.redirectTo(to, key).replace(/\/$/, '') + '.md';
        return new Response(null, { status: 301, headers: { location: mdTarget, 'access-control-allow-origin': '*', ...SECURITY_HEADERS } });
      }
    }
    return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*', ...SECURITY_HEADERS } });
  }
  const md = o.renderMarkdown(view);
  return new Response(request.method === 'HEAD' ? null : md, {
    status: 200,
    headers: {
      'content-type': 'text/markdown; charset=utf-8',
      'cache-control': 'public, max-age=300, stale-while-revalidate=3600',
      'access-control-allow-origin': '*',
      'vary': 'Accept',
      ...SECURITY_HEADERS,
    },
  });
}
