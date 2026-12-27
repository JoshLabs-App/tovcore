import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { onRequest } from '../functions/app/evaluations.json.ts';

const payload = { version: 2, generated_at: '2026-11-17T00:00:00Z', evaluations: {
  t01: { score: 9, theology: 4.5, summary: '圣哉 / Holy', hits: [{ code: 'R10', line: '三一', why: '三一论' }] },
} };
const bytes = gzipSync(JSON.stringify(payload));
const base = 'https://tovcore.com/app/evaluations.json';
const env = { ASSETS: { fetch: async (r: Request | string) => {
  assert.equal(new Request(r).url, 'https://tovcore.com/app/evaluations.bin');
  assert.equal(new Request(r).headers.get('range'), null);
  return new Response(bytes, { headers: { 'content-type': 'application/octet-stream', etag: '"build-1"' } });
} } };

test('App receives the complete original JSON contract from the compressed asset, including with a Range header', async () => {
  const response = await onRequest({ request: new Request(base, { headers: { range: 'bytes=0-10' } }), env });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type')!, /application\/json/);
  assert.equal(response.headers.get('content-encoding'), null);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(await response.json(), payload);
});

test('App ETag cache revalidation accepts weak, strong and list validators', async () => {
  for (const validator of ['W/"build-1"', '"build-1"', '"old", W/"build-1"', '*']) {
    const response = await onRequest({ request: new Request(base, { headers: { 'if-none-match': validator } }), env });
    assert.equal(response.status, 304);
    assert.equal(response.headers.get('etag'), 'W/"build-1"');
    assert.equal(await response.text(), '');
  }
  const changed = await onRequest({ request: new Request(base, { headers: { 'if-none-match': 'W/"old"' } }), env });
  assert.deepEqual(await changed.json(), payload);
});

test('HEAD reports JSON headers with no body and unsupported writes are rejected', async () => {
  const head = await onRequest({ request: new Request(base, { method: 'HEAD' }), env });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('etag'), 'W/"build-1"');
  assert.equal(await head.text(), '');
  const post = await onRequest({ request: new Request(base, { method: 'POST' }), env });
  assert.equal(post.status, 405);
});

test('a missing asset or Pages HTML fallback does not become a successful JSON response', async () => {
  for (const status of [200, 404]) {
    const response = await onRequest({ request: new Request(base), env: { ASSETS: {
      fetch: async () => new Response('<html>Not found</html>', { status, headers: { 'content-type': 'text/html' } }),
    } } });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { error: 'Evaluations temporarily unavailable' });
  }
});
