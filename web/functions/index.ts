// sg.askbible.me 根路径分流：浏览器无参访问出单项目轻量说明页；tovcore.com、电视端及带参请求保留原电台主页
type PagesCtx = {
  request: Request;
  env: { ASSETS: { fetch: (r: Request | string) => Promise<Response> } };
  next: () => Promise<Response>;
};

const TV_UA_RE = /\b(SMART-?TV|SmartTV|Tizen|Web0S|webOS\.TV|NetCast|VIDAA|HbbTV)\b/i;

export async function onRequestGet({ request, env, next }: PagesCtx): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname.toLowerCase() !== 'sg.askbible.me' || url.pathname !== '/') {
    return next();
  }
  const hasAppParam = ['play', 'code', 'tv', 'embed'].some((k) => url.searchParams.has(k));
  const ua = request.headers.get('user-agent') || '';
  if (hasAppParam || TV_UA_RE.test(ua)) {
    return next();
  }
  const siteRes = await env.ASSETS.fetch(new Request(new URL('/sg-home.html', url.origin), { method: 'GET' }));
  if (!siteRes.ok) return next();
  const headers = new Headers(siteRes.headers);
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400');
  return new Response(siteRes.body, { status: 200, headers });
}
