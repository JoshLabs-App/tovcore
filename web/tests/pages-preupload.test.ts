import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { collectAssets, partitionAssets, getUploadToken, preupload, findMissing } from '../scripts/preupload-pages-assets.mjs';

test('asset batches bound combined bytes and isolate a single oversized file', () => {
  const files = [3, 5, 12, 1, 4].map((size, index) => ({ name: `${index}.json`, size }));
  assert.deepEqual(partitionAssets(files, 8).map(batch => batch.map(file => file.size)), [[3, 5], [12], [1, 4]]);
  assert.deepEqual(partitionAssets([]), []);
});

test('pre-upload preserves nested paths and bytes, excludes deployment controls, cleans up', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tovcore-upload-test-'));
  try {
    const dist = path.join(root, 'dist'), tempRoot = path.join(root, 'tmp');
    await mkdir(path.join(dist, 'app'), { recursive: true }); await mkdir(tempRoot);
    await writeFile(path.join(dist, 'app', 'data.json'), '{"song":"恩典"}');
    await writeFile(path.join(dist, '_headers'), 'special');
    await mkdir(path.join(dist, '_worker.js')); await writeFile(path.join(dist, '_worker.js', 'index.js'), 'worker');
    let calls = 0;
    const result = await preupload(dist, 'tovcore', { missing: async () => null, tempRoot, log() {}, token: async () => 'test-jwt', run: async (args: string[], env: NodeJS.ProcessEnv) => {
      calls++;
      assert.equal(env.CF_PAGES_UPLOAD_JWT, 'test-jwt');
      assert.equal(env.WRANGLER_LOG_SANITIZE, 'true');
      assert.deepEqual(args.slice(0, 3), ['pages', 'project', 'upload']);
      assert.equal(await readFile(path.join(args[3], 'app/data.json'), 'utf8'), '{"song":"恩典"}');
      assert.deepEqual(await readdir(args[3]), ['app']);
      await writeFile(args[5], JSON.stringify({ '/app/data.json': 'a'.repeat(32) }));
    } });
    assert.deepEqual(result, { batches: 1, files: 1 }); assert.equal(calls, 1);
    assert.deepEqual(await readdir(tempRoot), []);
    assert.equal(await readFile(path.join(dist, 'app/data.json'), 'utf8'), '{"song":"恩典"}');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('upload failure or incomplete manifest stops pre-upload and cleans temporary assets', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tovcore-upload-test-'));
  try {
    const dist = path.join(root, 'dist'), tempRoot = path.join(root, 'tmp');
    await mkdir(dist); await mkdir(tempRoot); await writeFile(path.join(dist, 'a.json'), '{}');
    for (const run of [async () => { throw new Error('upload failed'); }, async (args: string[]) => { await writeFile(args[5], '{}'); }, async (args: string[]) => { await writeFile(args[5], '{"/a.json":"bad-hash"}'); }]) {
      await assert.rejects(preupload(dist, 'tovcore', { missing: async () => null, tempRoot, log() {}, wait: async () => {}, token: async () => 'test-jwt', run }));
      assert.deepEqual(await readdir(tempRoot), []);
    }
    await symlink('/etc/passwd', path.join(dist, 'link'));
    await assert.rejects(collectAssets(dist), /Unsupported asset type/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('transient token and upload failures retry the same batch with a fresh token', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tovcore-upload-retry-test-'));
  try {
    const dist = path.join(root, 'dist'), tempRoot = path.join(root, 'tmp');
    await mkdir(dist); await mkdir(tempRoot); await writeFile(path.join(dist, 'a.json'), '{}');
    let tokens = 0, uploads = 0;
    const directories: string[] = [], messages: string[] = [], waits: number[] = [];
    const result = await preupload(dist, 'tovcore', { missing: async () => null,
      tempRoot, log: (message: string) => messages.push(message), wait: async (ms: number) => { waits.push(ms); },
      token: async () => { if (++tokens === 1) throw new Error('secret token response'); return `fresh-${tokens}`; },
      run: async (args: string[], env: NodeJS.ProcessEnv) => {
        directories.push(args[3]);
        assert.equal(env.CF_PAGES_UPLOAD_JWT, `fresh-${tokens}`);
        if (++uploads === 1) { await writeFile(args[5], 'stale manifest'); throw new Error('secret upload response'); }
        await assert.rejects(readFile(args[5]), { code: 'ENOENT' });
        await writeFile(args[5], JSON.stringify({ '/a.json': 'a'.repeat(32) }));
      },
    });
    assert.deepEqual(result, { batches: 1, files: 1 });
    assert.equal(tokens, 3); assert.equal(uploads, 2); assert.equal(new Set(directories).size, 1);
    assert.deepEqual(waits, [5_000, 10_000]); assert.ok(messages.every(message => !message.includes('secret')));
    assert.deepEqual(await readdir(tempRoot), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('token retrieval uses authenticated project endpoint without logging response details', async () => {
  const env = { CLOUDFLARE_ACCOUNT_ID: 'account', CLOUDFLARE_API_TOKEN: 'api-token' };
  assert.equal(await getUploadToken('tovcore', env, async (url, options) => {
    assert.equal(url, 'https://api.cloudflare.com/client/v4/accounts/account/pages/projects/tovcore/upload-token');
    assert.ok(options);
    assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer api-token');
    assert.equal(options.redirect, 'error');
    return new Response(JSON.stringify({ success: true, result: { jwt: 'test-jwt' } }));
  }), 'test-jwt');
  await assert.rejects(getUploadToken('tovcore', env, async () => new Response('secret-error', { status: 403 })), /^Error: Pages upload-token request failed \(HTTP 403\)$/);
  await assert.rejects(getUploadToken('tovcore', env, async () => new Response('{"success":true,"result":{}}')), /valid token/);
});

test('only files Pages reports missing are pre-uploaded; none missing skips upload', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tovcore-upload-missing-test-'));
  try {
    const dist = path.join(root, 'dist'), tempRoot = path.join(root, 'tmp');
    await mkdir(dist); await mkdir(tempRoot);
    await writeFile(path.join(dist, 'a.json'), '{}'); await writeFile(path.join(dist, 'b.json'), '[]');
    const uploaded: string[][] = [];
    const run = async (args: string[]) => {
      const names = await readdir(args[3]); uploaded.push(names);
      await writeFile(args[5], JSON.stringify(Object.fromEntries(names.map(n => ['/' + n, 'c'.repeat(32)]))));
    };
    const base = { tempRoot, log() {}, token: async () => 'jwt', run };
    assert.deepEqual(await preupload(dist, 'tovcore', { ...base, missing: async (_d: string, files: any[]) => files.filter(f => f.name === 'b.json') }), { batches: 1, files: 1 });
    assert.deepEqual(uploaded, [['b.json']]);
    assert.deepEqual(await preupload(dist, 'tovcore', { ...base, missing: async () => [] }), { batches: 0, files: 0 });
    assert.equal(uploaded.length, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('findMissing maps check-missing hashes back to files and falls back to null on errors', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tovcore-missing-test-'));
  try {
    await writeFile(path.join(root, 'a.json'), '{}'); await writeFile(path.join(root, 'b.css'), 'x');
    const files = await collectAssets(root);
    const hasher = async () => (bytes: Buffer, name: string) => name + ':' + bytes.length;
    const ok = async (url: string, init: any) => ({ ok: true, json: async () => ({ success: true, result: [JSON.parse(init.body).hashes[1]] }) });
    const found = await findMissing(root, files, 'tovcore', { token: async () => 'jwt', hasher, fetcher: ok as any });
    assert.deepEqual(found!.map((f: { name: string }) => f.name), ['b.css']);
    assert.equal(await findMissing(root, files, 'tovcore', { token: async () => 'jwt', hasher, fetcher: (async () => ({ ok: false })) as any }), null);
    assert.equal(await findMissing(root, files, 'tovcore', { token: async () => { throw new Error('x'); }, hasher }), null);
  } finally { await rm(root, { recursive: true, force: true }); }
});
