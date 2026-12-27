// Edge R2 direct mirror for `/version.json` across tovcore.com / sg.askbible.me failover
interface VersionR2Object {
  body: ReadableStream;
  size: number;
  httpEtag?: string;
}

interface VersionEnv {
  MEDIA?: {
    get(key: string): Promise<VersionR2Object | null>;
  };
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Cache-Control',
};

export async function onRequest(context: {
  request: Request;
  env: VersionEnv;
}): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: CORS_HEADERS });
  }
  if (!env.MEDIA) {
    return new Response(JSON.stringify({ error: 'media_binding_missing' }), {
      status: 503,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  const obj = await env.MEDIA.get('version.json');
  if (!obj) {
    return new Response(JSON.stringify({ error: 'not_found' }), {
      status: 404,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const headers: Record<string, string> = {
    ...CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(obj.size),
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  };
  if (obj.httpEtag) headers.ETag = obj.httpEtag;

  if (request.method === 'HEAD') {
    await obj.body.cancel();
    return new Response(null, { status: 200, headers });
  }
  return new Response(obj.body, { status: 200, headers });
}
