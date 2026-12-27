import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, access, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { compressLargeAssets } from '../scripts/compress-large-assets.mjs';
import { onRequest as catalog } from '../functions/app/catalog.json.ts';
import { onRequest as top } from '../functions/top/c/[[path]].ts';

test('large generated assets retain exact bytes through compression and a hash manifest', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tovcore-large-assets-test-'));
  try {
    await mkdir(path.join(root, 'app')); await mkdir(path.join(root, 'top/c'), { recursive: true });
    const originals = { 'app/catalog.json': '{"songs":["圣哉"]}', 'top/c/index.html': '<!doctype html><p>原文 / original</p>' };
    for (const [name, text] of Object.entries(originals)) await writeFile(path.join(root, name), text);
    const manifest = await compressLargeAssets(pathToFileURL(root + path.sep));
    for (const row of manifest) {
      const bytes = gunzipSync(await readFile(path.join(root, row.asset)));
      assert.equal(bytes.toString(), originals[row.source as keyof typeof originals]);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), row.sha256);
      await assert.rejects(access(path.join(root, row.source)));
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

for (const [handler, url, asset, type] of [
  [catalog, '/app/catalog.json', '/__large/catalog.bin', 'application/json'],
  [top, '/top/c/', '/__large/top-c.bin', 'text/html'],
] as const) {
  test(`${url} serves exact original content, HEAD and validators at the existing URL`, async () => {
    const original = 'Original 原文\n'.repeat(100);
    const env = { ASSETS: { fetch: async (input: Request | string) => {
      const request = new Request(input); assert.equal(new URL(request.url).pathname, asset);
      assert.equal(request.headers.get('range'), null); assert.equal(request.headers.get('if-none-match'), null);
      assert.equal(request.headers.get('accept-encoding'), 'identity');
      return new Response(gzipSync(original), { headers: { 'content-type': 'application/octet-stream', etag: '"one"' } });
    } } };
    const base = 'https://tovcore.com' + url;
    const response = await handler({ request: new Request(base, { headers: { range: 'bytes=0-5' } }), env });
    assert.equal(response.status, 200); assert.match(response.headers.get('content-type')!, new RegExp(type));
    assert.equal(await response.text(), original);
    for (const tag of ['"one"', 'W/"one"', '"old", W/"one"', '*']) {
      const cached = await handler({ request: new Request(base, { headers: { 'if-none-match': tag } }), env });
      assert.equal(cached.status, 304); assert.equal(await cached.text(), '');
    }
    const head = await handler({ request: new Request(base, { method: 'HEAD' }), env });
    assert.equal(head.status, 200); assert.equal(await head.text(), '');
    assert.equal((await handler({ request: new Request(base, { method: 'POST' }), env })).status, 405);
    const missing = await handler({ request: new Request(base), env: { ASSETS: { fetch: async () => new Response('fallback', { headers: { 'content-type': 'text/html' } }) } } });
    assert.equal(missing.status, 503); assert.equal(missing.headers.get('cache-control'), 'no-store');
    const gzRes = await handler({ request: new Request(base, { headers: { 'accept-encoding': 'gzip, deflate, br' } }), env });
    assert.equal(gzRes.status, 200);
    assert.equal(gzRes.headers.get('content-encoding'), 'gzip');
    assert.equal(gzRes.headers.get('vary'), 'Accept-Encoding');
    assert.equal(gunzipSync(Buffer.from(await gzRes.arrayBuffer())).toString(), original);
  });
}

test('top C alternate URLs work and unrelated paths fall through to normal assets', async () => {
  for (const suffix of ['', '/', '/index.html']) {
    const response = await top({ request: new Request('https://tovcore.com/top/c' + suffix), env: { ASSETS: { fetch: async (input: Request | string) => {
      assert.equal(new URL(new Request(input).url).pathname, '/__large/top-c.bin');
      return new Response(gzipSync('<p>top</p>'), { headers: { 'content-type': 'application/octet-stream' } });
    } } } });
    assert.equal(await response.text(), '<p>top</p>');
  }
  const response = await top({ request: new Request('https://tovcore.com/top/c/missing'), env: { ASSETS: { fetch: async () => new Response('not found', { status: 404 }) } } });
  assert.equal(response.status, 404);
});
