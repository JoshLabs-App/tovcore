// Edge R2 direct reader for V2 Web App `/corpus/*` -> R2 bucket `tovcore-media`
// Supports 0-hop direct reads, HTTP 206 Range, and on-demand TOVPACK2 shard slicing for `/corpus/shards/<bucket>.json`.
interface R2ObjectBodyLike {
  body: ReadableStream;
  size: number;
  etag?: string;
  httpEtag?: string;
  range?: { offset?: number; length?: number };
  httpMetadata?: { contentType?: string };
  arrayBuffer(): Promise<ArrayBuffer>;
}

interface CorpusEnv {
  MEDIA?: {
    get(
      key: string,
      options?: { range?: Headers | { offset: number; length: number } },
    ): Promise<R2ObjectBodyLike | null>;
  };
}

let cachedPackDir: { offsets: Int32Array; lengths: Int32Array; loadedAt: number } | null = null;
const PACK_DIR_TTL_MS = 10 * 60 * 1000;

function getDefaultCache(): Cache | undefined {
  return typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;
}

function isImmutableCorpusAsset(clean: string): boolean {
  return (
    /^hot-index\.[a-f0-9]{8,}\.json(?:\.gz)?$/i.test(clean) ||
    /^tovcore-offline\.[a-f0-9]{8,}\.pack$/i.test(clean)
  );
}

function ifNoneMatchHit(request: Request, etag: string): boolean {
  if (!etag) return false;
  const bare = etag.replace(/^W\//, '');
  const header = request.headers.get('if-none-match');
  if (!header) return false;
  return header
    .split(',')
    .some((tag) => {
      const t = tag.trim();
      return t === '*' || t.replace(/^W\//, '') === bare;
    });
}

async function ensurePackDir(media: NonNullable<CorpusEnv['MEDIA']>) {
  if (cachedPackDir && Date.now() - cachedPackDir.loadedAt < PACK_DIR_TTL_MS) {
    return cachedPackDir;
  }
  const dirObj = await media.get('v2/corpus/pack-dir.bin');
  if (!dirObj) return null;
  const buf = await dirObj.arrayBuffer();
  const bytes = new Uint8Array(buf);
  if (bytes.length < 24) return null;
  const magic = String.fromCharCode(...bytes.slice(0, 8));
  if (magic !== 'TOVPACK2') return null;
  const view = new DataView(buf);
  const count = view.getInt32(8, true);
  if (bytes.length < 16 + count * 8) return null;
  const offsets = new Int32Array(count);
  const lengths = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const pos = 16 + i * 8;
    offsets[i] = view.getInt32(pos, true);
    lengths[i] = view.getInt32(pos + 4, true);
  }
  cachedPackDir = { offsets, lengths, loadedAt: Date.now() };
  return cachedPackDir;
}

async function serveShardFromPack(
  request: Request,
  waitUntil: ((p: Promise<unknown>) => void) | undefined,
  media: NonNullable<CorpusEnv['MEDIA']>,
  bucketIdx: number,
): Promise<Response> {
  const emptyJson = () =>
    new Response(JSON.stringify({ shard: bucketIdx, songs: {}, verses: {} }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400',
      },
    });

  const edgeCache = getDefaultCache();
  const edgeKey = new Request(new URL(request.url).toString(), { method: 'GET' });
  if (edgeCache && !request.headers.has('range')) {
    const cached = await edgeCache.match(edgeKey);
    if (cached) {
      const etag = cached.headers.get('etag') || '';
      if (ifNoneMatchHit(request, etag)) {
        return new Response(null, { status: 304, headers: cached.headers });
      }
      return cached;
    }
  }

  const dir = await ensurePackDir(media);
  if (!dir || bucketIdx < 0 || bucketIdx >= dir.offsets.length) return emptyJson();
  const offset = dir.offsets[bucketIdx]!;
  const length = dir.lengths[bucketIdx]!;
  if (offset <= 0 || length <= 0) return emptyJson();

  const sliceObj = await media.get('v2/corpus/tovcore-offline.pack', { range: { offset, length } });
  if (!sliceObj) return emptyJson();

  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400',
  });
  const etag = sliceObj.httpEtag || (sliceObj.etag ? `"${sliceObj.etag}-s${bucketIdx}"` : '');
  if (etag) headers.set('ETag', etag);

  if (request.method === 'HEAD') {
    await sliceObj.body.cancel();
    return new Response(null, { status: 200, headers });
  }

  const decompressed = sliceObj.body.pipeThrough(new DecompressionStream('deflate-raw'));
  const resp = new Response(decompressed, { status: 200, headers });
  if (edgeCache && request.method === 'GET') {
    const toCache = resp.clone();
    const putP = edgeCache.put(edgeKey, toCache).catch(() => {});
    if (waitUntil) waitUntil(putP);
    else void putP;
  }
  return resp;
}

export const onRequest = async (context: {
  request: Request;
  env: CorpusEnv;
  params: { path?: string | string[] };
  waitUntil?: (p: Promise<unknown>) => void;
}) => {
  if (context.request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Range, Cache-Control',
      },
    });
  }
  if (context.request.method !== 'GET' && context.request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 });
  }
  const raw = Array.isArray(context.params.path) ? context.params.path.join('/') : String(context.params.path || '');
  const clean = raw.replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\')) {
    return new Response('Bad Request', { status: 400 });
  }
  if (!context.env.MEDIA) {
    return new Response('Storage unavailable', { status: 503 });
  }

  // On-demand TOVPACK2 shard slicing for `/corpus/shards/<bucket>.json`
  const shardMatch = /^shards\/(\d+)\.json$/.exec(clean);
  if (shardMatch) {
    return serveShardFromPack(context.request, context.waitUntil, context.env.MEDIA, Number(shardMatch[1]));
  }

  const isDelta = clean === 'catalog-delta.json';
  const hasRange = context.request.headers.has('range');
  const edgeCache = !isDelta && !hasRange ? getDefaultCache() : undefined;
  const edgeKey = edgeCache ? new Request(new URL(context.request.url).toString(), { method: 'GET' }) : undefined;

  if (edgeCache && edgeKey) {
    const hit = await edgeCache.match(edgeKey);
    if (hit) {
      const etag = hit.headers.get('etag') || '';
      if (ifNoneMatchHit(context.request, etag)) {
        return new Response(null, { status: 304, headers: hit.headers });
      }
      return hit;
    }
  }

  const r2Key = isDelta ? 'corpus/catalog-delta.json' : `v2/corpus/${clean}`;
  const obj = await context.env.MEDIA.get(r2Key, hasRange ? { range: context.request.headers } : undefined);
  if (!obj) {
    return new Response('Not Found', { status: 404 });
  }

  const ext = clean.split('.').pop()?.toLowerCase() || '';
  const defaultType = ext === 'json' ? 'application/json; charset=utf-8' : 'application/octet-stream';
  const cacheControl = isDelta
    ? 'no-store, no-cache'
    : isImmutableCorpusAsset(clean)
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=300, stale-while-revalidate=86400';

  const headers = new Headers();
  headers.set('Content-Type', obj.httpMetadata?.contentType || defaultType);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Cache-Control', cacheControl);

  const etag = obj.httpEtag || (obj.etag ? `"${obj.etag}"` : '');
  if (etag) headers.set('ETag', etag);

  if (!hasRange && etag && ifNoneMatchHit(context.request, etag)) {
    await obj.body.cancel();
    return new Response(null, { status: 304, headers });
  }

  if (hasRange && obj.range && typeof obj.range.offset === 'number' && typeof obj.range.length === 'number') {
    const start = obj.range.offset;
    const end = start + obj.range.length - 1;
    headers.set('Content-Range', `bytes ${start}-${end}/${obj.size}`);
    headers.set('Content-Length', String(obj.range.length));
    return new Response(obj.body, { status: 206, headers });
  }

  if (context.request.method === 'HEAD') {
    await obj.body.cancel();
    headers.set('Content-Length', String(obj.size));
    return new Response(null, { status: 200, headers });
  }

  headers.set('Content-Length', String(obj.size));
  const resp = new Response(obj.body, { status: 200, headers });
  if (edgeCache && edgeKey && !clean.endsWith('.pack')) {
    const toCache = resp.clone();
    const putP = edgeCache.put(edgeKey, toCache).catch(() => {});
    if (context.waitUntil) context.waitUntil(putP);
    else void putP;
  }
  return resp;
};
