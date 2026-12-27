// App 的 URL / version 2 数据格式照旧；构建产物用 gzip 避免 Pages 单文件大小上限。
// 解压走流，不把整份评鉴留在 Worker 内存里。
type Ctx = { request: Request; env: { ASSETS: { fetch: (r: Request | string) => Promise<Response> } } };

const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

export async function onRequest({ request, env }: Ctx): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
    ...HEADERS, 'access-control-allow-methods': 'GET, HEAD, OPTIONS', 'access-control-allow-headers': 'If-None-Match',
  } });
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, {
    status: 405, headers: { ...HEADERS, allow: 'GET, HEAD, OPTIONS' },
  });

  // 不传 Range / 条件头给压缩文件：客户端请求的是完整 JSON，不能把 gzip 片段当 JSON 返回。
  const url = new URL('/app/evaluations.bin', request.url);
  const asset = await env.ASSETS.fetch(new Request(url));
  if (!asset.ok || !asset.body || !asset.headers.get('content-type')?.startsWith('application/octet-stream')) {
    await asset.body?.cancel();
    return new Response(JSON.stringify({ error: 'Evaluations temporarily unavailable' }), {
      status: 503, headers: { ...HEADERS, 'cache-control': 'no-store', 'retry-after': '60' },
    });
  }
  const headers = new Headers({ ...HEADERS, 'cache-control': 'public, max-age=0, must-revalidate' });
  // 弱 ETag 同时适用于 HTTP 层的 gzip / Brotli / identity 表示。
  const assetTag = asset.headers.get('etag');
  const etag = assetTag ? assetTag.replace(/^W\//, '') : null;
  if (etag) headers.set('etag', `W/${etag}`);
  const matches = request.headers.get('if-none-match')?.split(',').some((tag) =>
    tag.trim() === '*' || (etag && tag.trim().replace(/^W\//, '') === etag));
  if (matches) {
    await asset.body.cancel();
    return new Response(null, { status: 304, headers });
  }
  if (request.method === 'HEAD') {
    await asset.body.cancel();
    return new Response(null, { headers });
  }
  return new Response(asset.body.pipeThrough(new DecompressionStream('gzip')), { headers });
}
