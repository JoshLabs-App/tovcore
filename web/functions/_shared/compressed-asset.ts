export type AssetContext = { request: Request; env: { ASSETS: { fetch: (r: Request | string) => Promise<Response> } } };

export async function serveCompressedAsset({ request, env }: AssetContext, assetPath: string, contentType: string): Promise<Response> {
  const headers = new Headers({
    'content-type': contentType,
    'cache-control': 'public, max-age=300, stale-while-revalidate=3600',
    'vary': 'Accept-Encoding',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  });
  if (contentType.startsWith('application/json')) headers.set('access-control-allow-origin', '*');
  if (request.method === 'OPTIONS') {
    headers.set('access-control-allow-methods', 'GET, HEAD, OPTIONS');
    headers.set('access-control-allow-headers', 'If-None-Match');
    return new Response(null, { status: 204, headers });
  }
  if (!['GET', 'HEAD'].includes(request.method)) {
    headers.set('allow', 'GET, HEAD, OPTIONS');
    return new Response(null, { status: 405, headers });
  }
  // Fetch the entire compressed asset without the client's Range/validator headers.
  const asset = await env.ASSETS.fetch(new Request(new URL(assetPath, request.url), { headers: { 'accept-encoding': 'identity' } }));
  if (!asset.ok || !asset.body || (asset.headers.get('content-encoding') && asset.headers.get('content-encoding') !== 'identity')
      || !asset.headers.get('content-type')?.startsWith('application/octet-stream')) {
    await asset.body?.cancel();
    headers.set('cache-control', 'no-store'); headers.set('retry-after', '60');
    return new Response(null, { status: 503, headers });
  }
  const etag = asset.headers.get('etag')?.replace(/^W\//, '');
  if (etag) headers.set('etag', `W/${etag}`);
  const matches = request.headers.get('if-none-match')?.split(',').some(tag => tag.trim() === '*' || (etag && tag.trim().replace(/^W\//, '') === etag));
  if (matches || request.method === 'HEAD') {
    await asset.body.cancel();
    return new Response(null, { status: matches ? 304 : 200, headers });
  }
  if (/\bgzip\b/i.test(request.headers.get('accept-encoding') || '')) {
    headers.set('content-encoding', 'gzip');
    const len = asset.headers.get('content-length');
    if (len) headers.set('content-length', len);
    return new Response(asset.body, { status: 200, headers, encodeBody: 'manual' } as ResponseInit);
  }
  return new Response(asset.body.pipeThrough(new DecompressionStream('gzip')), { headers });
}
