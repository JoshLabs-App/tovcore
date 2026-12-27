import { test } from 'node:test';
import assert from 'node:assert/strict';
import { remember, removeCached, clearCached, cachedList } from '../src/scripts/audiocache.ts';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

test('deleting offline songs during download or cache write does not restore them later', async () => {
  const original = new Map<string, PropertyDescriptor | undefined>();
  const storage = new Map<string, string>(), bytes = new Map<string, Response>();
  let download = deferred<Response>(), putGate: ReturnType<typeof deferred<void>> | null = null;
  let putStarted = deferred<void>();
  const cache = {
    match: async (key: string) => bytes.get(key),
    put: async (key: string, response: Response) => { putStarted.resolve(); if (putGate) await putGate.promise; bytes.set(key, response); },
    delete: async (key: string) => bytes.delete(key),
    keys: async () => [...bytes.keys()].map((key) => new Request('https://tovcore.com' + key)),
  };
  const globals = {
    localStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) },
    caches: { open: async () => cache, delete: async () => { bytes.clear(); return true; } },
    window: new EventTarget(), navigator: {}, fetch: async () => download.promise,
  };
  try {
    for (const [name, value] of Object.entries(globals)) {
      original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    const tr = { id: 'z1', t: 'Test song', a: 'Test artist' };
    const saving = remember(tr, 'https://play.izanm.org/song/p/1.mp3', '1');
    await removeCached(tr.id); // It has not reached metadata yet.
    download.resolve(new Response('audio'));
    await saving;
    assert.deepEqual(await cachedList(), []);
    assert.equal(bytes.size, 0);

    download = deferred<Response>();
    const clearingDownload = remember(tr, 'https://play.izanm.org/song/p/1.mp3', '1');
    await clearCached();
    download.resolve(new Response('audio'));
    await clearingDownload;
    assert.deepEqual(await cachedList(), []);
    assert.equal(bytes.size, 0);

    download = deferred<Response>();
    putGate = deferred<void>(); putStarted = deferred<void>();
    const writing = remember(tr, 'https://play.izanm.org/song/p/1.mp3', '1');
    download.resolve(new Response('audio'));
    await putStarted.promise;
    const clearingWrite = clearCached();
    putGate.resolve();
    await Promise.all([writing, clearingWrite]);
    assert.deepEqual(await cachedList(), []);
    assert.equal(bytes.size, 0);

    putGate = null; download = deferred<Response>();
    const later = remember(tr, 'https://play.izanm.org/song/p/1.mp3', '1');
    download.resolve(new Response('audio'));
    await later;
    assert.equal((await cachedList()).length, 1, 'future playback can cache normally');
    await removeCached(tr.id);
    assert.deepEqual(await cachedList(), []);
    assert.equal(bytes.size, 0);
  } finally {
    for (const [name, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
