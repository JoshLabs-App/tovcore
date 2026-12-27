// Edge R2 direct mirror for static lyrics (`/lyrics/v1/*`) across tovcore.com / sg.askbible.me failover
interface LyricsR2Object {
  body: ReadableStream;
  size: number;
  httpEtag?: string;
  etag?: string;
  range?: { offset?: number; length?: number };
}

interface LyricsEnv {
  MEDIA?: {
    get(
      key: string,
      options?: { range?: Headers },
    ): Promise<LyricsR2Object | null>;
  };
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Range, Cache-Control',
};

function isSafeLyricsRel(clean: string): boolean {
  if (!clean || clean.includes('..') || clean.includes('\\') || clean.startsWith('/')) {
    return false;
  }
  return /^v1\/[A-Za-z0-9._/-]+\.json$/.test(clean);
}

export async function onRequest(context: {
  request: Request;
  env: LyricsEnv;
  params: { path?: string | string[] };
}): Promise<Response> {
  const { request, env, params } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: CORS_HEADERS });
  }
  const rawParts = Array.isArray(params.path) ? params.path : params.path ? [params.path] : [];
  const clean = rawParts.map((s) => decodeURIComponent(String(s || ''))).join('/').replace(/^\/+/, '');
  if (!isSafeLyricsRel(clean)) {
    return new Response(JSON.stringify({ error: 'invalid_path' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  if (!env.MEDIA) {
    return new Response(JSON.stringify({ error: 'media_binding_missing' }), {
      status: 503,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  const hasRange = request.method === 'GET' && request.headers.has('range');
  const obj = await env.MEDIA.get(`lyrics/${clean}`, hasRange ? { range: request.headers } : undefined);
  if (!obj) {
    return new Response(JSON.stringify({ error: 'not_found' }), {
      status: 404,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const headers = new Headers({
    ...CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400',
  });
  const etag = obj.httpEtag || (obj.etag ? `"${obj.etag}"` : '');
  if (etag) headers.set('ETag', etag);

  if (hasRange && obj.range && typeof obj.range.offset === 'number' && typeof obj.range.length === 'number') {
    const start = obj.range.offset;
    const end = start + obj.range.length - 1;
    headers.set('Content-Range', `bytes ${start}-${end}/${obj.size}`);
    headers.set('Content-Length', String(obj.range.length));
    return new Response(obj.body, { status: 206, headers });
  }

  headers.set('Content-Length', String(obj.size));
  if (request.method === 'HEAD') {
    await obj.body.cancel();
    return new Response(null, { status: 200, headers });
  }
  return new Response(obj.body, { status: 200, headers });
}
