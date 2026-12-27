import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { shardPaths } from '../src/lib/ssr/pack.ts';

const read = async (r: Response) => JSON.parse(gunzipSync(Buffer.from(await r.arrayBuffer())).toString());

test('song shards reuse cached bytes for the same fingerprint and rebuild when inputs change (D-521)', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tovcore-ssr-cache-'));
  const old = process.env.TOVCORE_SSR_CACHE;
  try {
    process.env.TOVCORE_SSR_CACHE = dir;
    let calls = 0;
    const view = (v: string) => { calls++; return v.toUpperCase(); };
    const items = [['a', 'x'], ['b', 'y']] as [string, string][];
    const n = (k: string) => shardPaths('v', () => items, () => k);
    const first = n('k1'), shards = first.paths().map((p) => p.props.n);
    const full = await Promise.all(shards.map(async (i) => read(first.file(i, view))));
    const built = calls;
    const again = n('k1');
    assert.deepEqual(await Promise.all(shards.map(async (i) => read(again.file(i, view)))), full);
    assert.equal(calls, built, 'same fingerprint must not recompute');
    await Promise.all(shards.map(async (i) => read(n('k2').file(i, view))));
    assert.equal(calls, built * 2, 'new fingerprint recomputes');
    process.env.TOVCORE_SSR_CACHE = 'off';
    const off = n('k1'); shards.forEach((i) => off.file(i, view)); assert.ok(calls > built * 2, 'off forces full');
  } finally {
    if (old === undefined) delete process.env.TOVCORE_SSR_CACHE; else process.env.TOVCORE_SSR_CACHE = old;
    await rm(dir, { recursive: true, force: true });
  }
});
