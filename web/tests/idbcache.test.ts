import { test } from 'node:test';
import assert from 'node:assert/strict';

Object.defineProperty(globalThis, 'indexedDB', { configurable: true, writable: true, value: undefined });
let sequence = 0;
const fresh = () => import(`../src/scripts/idbcache.ts?test=${++sequence}`);

test('blocked storage falls back to network and closes a late connection', async (t) => {
  const req: any = {};
  t.mock.method(globalThis, 'fetch', async () => new Response('{"songs":3}'));
  t.mock.property(globalThis, 'indexedDB', { open: () => req } as unknown as IDBFactory);
  const { fetchCachedJson } = await fresh();
  const result = fetchCachedJson('/blocked.json');
  req.onblocked();
  assert.deepEqual(await result, { songs: 3 });
  let closed = false;
  req.result = { close: () => { closed = true; } };
  req.onsuccess();
  assert.equal(closed, true);
});

test('storage open timeout and aborted reads cannot hang search', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', async () => new Response('[1]'));
  t.mock.property(globalThis, 'indexedDB', { open: () => ({}) } as unknown as IDBFactory);
  const first = await fresh();
  const timeout = first.fetchCachedJson('/timeout.json');
  t.mock.timers.tick(1000);
  assert.deepEqual(await timeout, [1]);

  const req: any = {}, tx: any = { objectStore: () => ({ get: () => ({}) }) };
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { open: () => req } });
  const second = await fresh();
  const aborted = second.fetchCachedJson('/abort.json');
  req.result = { transaction: () => tx };
  req.onsuccess();
  await Promise.resolve();
  tx.onabort();
  assert.deepEqual(await aborted, [1]);
});

test('simultaneous callers share a JSON download and failed requests remain retryable', async (t) => {
  t.mock.property(globalThis, 'indexedDB', undefined);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response('[]', { status: calls === 1 ? 503 : 200 }); });
  const { fetchCachedJson } = await fresh();
  const failures = await Promise.allSettled([fetchCachedJson('/shared.json'), fetchCachedJson('/shared.json')]);
  assert.equal(calls, 1);
  assert.ok(failures.every((r) => r.status === 'rejected'));
  assert.deepEqual(await fetchCachedJson('/shared.json'), []);
  assert.equal(calls, 2);
});

test('cross-version release reuses cached data when dataHashes match without re-downloading payload', async (t) => {
  const store = new Map<string, unknown>([
    ['/search-index.json', { v: 'old-version', dh: 'abc1234567', d: [['1', '奇异恩典']] }],
  ]);
  const makeReq = (exec: () => void) => {
    const req: any = {};
    queueMicrotask(exec);
    return req;
  };
  const db: any = {
    objectStoreNames: { contains: () => true },
    transaction: () => ({
      objectStore: () => ({
        get: (k: string) => {
          const req: any = {};
          queueMicrotask(() => { req.result = store.get(k); req.onsuccess?.(); });
          return req;
        },
        put: (val: unknown, k: string) => {
          store.set(k, val);
          return {};
        },
      }),
    }),
  };
  const openReq: any = {};
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open: () => {
        queueMicrotask(() => { openReq.result = db; openReq.onsuccess?.(); });
        return openReq;
      },
    },
  });

  const fetchedUrls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const u = String(input);
    fetchedUrls.push(u);
    assert.equal(u, '/app-version.json');
    return new Response(JSON.stringify({ version: 'new-version', dataHashes: { '/search-index.json': 'abc1234567' } }));
  });

  const { fetchCachedJson } = await fresh();
  const data = await fetchCachedJson('/search-index.json');
  assert.deepEqual(data, [['1', '奇异恩典']]);
  assert.deepEqual(fetchedUrls, ['/app-version.json']);
});
