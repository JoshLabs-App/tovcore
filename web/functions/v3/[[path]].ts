// Edge R2 direct mirror for TovCore V3 Immortal Shell Pack (`dl.tovcore.com/v3/*` multi-domain failover)
// Serves `pack-manifest.json`, `pack-manifest-preview.json`, and `bundle/*` from R2 bucket `tovcore-media`.

interface V3R2Object {
  body: ReadableStream;
  size: number;
  httpEtag?: string;
}

interface V3Env {
  MEDIA?: {
    get(key: string): Promise<V3R2Object | null>;
  };
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Cache-Control',
};

const EXT_RE = '(?:html|css|js|mjs|json|svg|png|jpg|jpeg|webp|woff2|wasm|gz)';

function isSafeRel(rel: string): boolean {
  if (!rel || rel.startsWith('/') || rel.includes('..') || rel.includes('\\')) return false;
  if (rel === 'pack-manifest.json' || rel === 'pack-manifest-preview.json') return true;
  if (new RegExp(`^bundle\\/[A-Za-z0-9._/-]+\\.${EXT_RE}$`, 'i').test(rel)) return true;
  return new RegExp(`^bundles\\/[A-Za-z0-9_-]{6,64}\\/[A-Za-z0-9._/-]+\\.${EXT_RE}$`, 'i').test(rel);
}

function contentTypeFor(rel: string): string {
  if (rel.endsWith('.gz')) return 'application/gzip';
  if (rel.endsWith('.html')) return 'text/html; charset=utf-8';
  if (rel.endsWith('.css')) return 'text/css; charset=utf-8';
  if (rel.endsWith('.js') || rel.endsWith('.mjs')) return 'application/javascript; charset=utf-8';
  if (rel.endsWith('.json')) return 'application/json; charset=utf-8';
  if (rel.endsWith('.svg')) return 'image/svg+xml';
  if (rel.endsWith('.png')) return 'image/png';
  if (rel.endsWith('.jpg') || rel.endsWith('.jpeg')) return 'image/jpeg';
  if (rel.endsWith('.webp')) return 'image/webp';
  if (rel.endsWith('.woff2')) return 'font/woff2';
  if (rel.endsWith('.wasm')) return 'application/wasm';
  return 'application/octet-stream';
}

export async function onRequest(context: {
  request: Request;
  env: V3Env;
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
  if (!isSafeRel(clean)) {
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

  const obj = await env.MEDIA.get(`v3/${clean}`);
  if (!obj) {
    return new Response(JSON.stringify({ error: 'not_found' }), {
      status: 404,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const isManifest = clean === 'pack-manifest.json' || clean === 'pack-manifest-preview.json';
  const isImmutable = clean.startsWith('bundles/');
  const headers: Record<string, string> = {
    ...CORS_HEADERS,
    'Content-Type': contentTypeFor(clean),
    'Content-Length': String(obj.size),
    // D-529：一律 no-transform。Cloudflare 网页分析会给 Accept: text/html 的请求往 HTML 末尾插统计脚本，
    // 安卓壳逐文件核 sha256 不符就整包拒收（听到 D-318 真机查实；sg 镜像的 bundle/index.html 实测被插）
    'Cache-Control': isManifest
      ? 'no-store, no-cache, must-revalidate, no-transform'
      : isImmutable
        ? 'public, max-age=31536000, immutable, no-transform'
        : 'public, max-age=300, no-transform',
  };
  if (obj.httpEtag) headers.ETag = obj.httpEtag;
  return new Response(request.method === 'HEAD' ? null : obj.body, { status: 200, headers });
}
