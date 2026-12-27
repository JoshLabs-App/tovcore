import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { HostBridgeClient } from '../bundle/src/bridge.ts';
import { applyIncomingDeepLink } from '../bundle/src/app/deep-link.ts';
import {
  PACK_SIGNING_ALG,
  PACK_SIGNING_PUBLIC_KEY_B64,
  canonicalManifestPayload,
  signManifest,
  verifyManifestSignature,
} from '../compiler/pack-sign.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('publish-pack freezes v2 unless --unlock-legacy-v2 is passed and defaults to v3', () => {
  const locked = spawnSync(
    process.execPath,
    ['compiler/publish-pack.mjs', '--track', 'v2', '--dry-run'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  assert.equal(locked.status, 2, 'v2 track must be refused without --unlock-legacy-v2');
  assert.match(locked.stderr, /冻结|--unlock-legacy-v2/);

  const v3Dry = spawnSync(
    process.execPath,
    ['compiler/publish-pack.mjs', '--track', 'v3', '--dry-run'],
    // 线上地址指到连不上的端口：测试不依赖真实网络，也不会因本地包编号落后线上而误报
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, TOV_PACK_PUBLIC_BASE: 'http://127.0.0.1:1' } },
  );
  assert.equal(v3Dry.status, 0, `v3 dry-run failed: ${v3Dry.stderr}`);
  assert.match(v3Dry.stdout, /track=v3 channel=stable/);
});

test('HostBridgeClient reports bootHealthy once and triggers commitPending before silent reload', async () => {
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevDoc = (globalThis as { document?: unknown }).document;
  const calls: Array<{ id: number; action: string; payload: unknown }> = [];
  let reloaded = false;

  (globalThis as { window?: unknown }).window = {
    location: {
      hash: '',
      scrollY: 0,
      reload() {
        reloaded = true;
      },
    },
    addEventListener() {},
    webkit: {
      messageHandlers: {
        tovHost: {
          postMessage(msg: { id: number; action: string; payload: unknown }) {
            calls.push(msg);
            queueMicrotask(() => {
              (globalThis as { window: { __tovHostResolve?: (r: unknown) => void } }).window.__tovHostResolve?.({
                id: msg.id,
                ok: true,
                data: { ok: true, swapped: true },
              });
            });
          },
        },
      },
    },
  };
  (globalThis as { document?: unknown }).document = {
    hidden: false,
    activeElement: null,
    querySelector() {
      return null;
    },
    addEventListener() {},
    getElementById() {
      return {
        children: [{}],
        textContent: 'TovCore 诗歌神学评鉴 · 精选歌单已渲染完成',
      };
    },
  };

  try {
    const client = new HostBridgeClient();
    client.confirmDomBootHealthy();
    client.confirmDomBootHealthy();
    await new Promise((r) => setTimeout(r, 30));

    const healthyCalls = calls.filter((c) => c.action === 'pack.bootHealthy');
    assert.equal(healthyCalls.length, 1, 'bootHealthy must fire exactly once');

    // bootFailed after healthy must be ignored
    client.reportBootFailed('late_error');
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(calls.filter((c) => c.action === 'pack.bootFailed').length, 0);

    // silent reload invokes pack.commitPending before window.location.reload()
    (client as unknown as { performSilentPackReload: () => void }).performSilentPackReload();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(calls.filter((c) => c.action === 'pack.commitPending').length, 1);
    assert.equal(reloaded, true);
  } finally {
    (globalThis as { window?: unknown }).window = prevWin;
    (globalThis as { document?: unknown }).document = prevDoc;
  }
});

test('HostBridgeClient reports bootFailed idempotently before healthy confirmation', async () => {
  const prevWin = (globalThis as { window?: unknown }).window;
  const calls: Array<{ id: number; action: string; payload: { reason?: string } }> = [];

  (globalThis as { window?: unknown }).window = {
    location: { hash: '', scrollY: 0, reload() {} },
    addEventListener() {},
    TovAndroidHost: {
      postMessage(raw: string) {
        const msg = JSON.parse(raw) as { id: number; action: string; payload: { reason?: string } };
        calls.push(msg);
        queueMicrotask(() => {
          (globalThis as { window: { __tovHostResolve?: (r: unknown) => void } }).window.__tovHostResolve?.({
            id: msg.id,
            ok: true,
            data: { ok: true, rolledBack: true },
          });
        });
      },
    },
  };

  try {
    const client = new HostBridgeClient();
    client.reportBootFailed('syntax_crash_1');
    client.reportBootFailed('syntax_crash_2');
    await new Promise((r) => setTimeout(r, 20));
    const failedCalls = calls.filter((c) => c.action === 'pack.bootFailed');
    assert.equal(failedCalls.length, 1);
    assert.equal(failedCalls[0]?.payload.reason, 'syntax_crash_1');
  } finally {
    (globalThis as { window?: unknown }).window = prevWin;
  }
});

test('BootHealthReporter ignores benign fetch rejections, reports even when hidden, and skips reload when swapped is false', async () => {
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevDoc = (globalThis as { document?: unknown }).document;
  const calls: Array<{ id: number; action: string; payload: unknown }> = [];
  const winListeners: Record<string, Array<(ev: unknown) => void>> = {};
  const docListeners: Record<string, Array<() => void>> = {};
  let reloaded = false;
  let hidden = true;

  (globalThis as { window?: unknown }).window = {
    location: {
      hash: '',
      scrollY: 0,
      reload() {
        reloaded = true;
      },
    },
    addEventListener(type: string, fn: (ev: unknown) => void) {
      (winListeners[type] ||= []).push(fn);
    },
    webkit: {
      messageHandlers: {
        tovHost: {
          postMessage(msg: { id: number; action: string; payload: unknown }) {
            calls.push(msg);
            queueMicrotask(() => {
              (globalThis as { window: { __tovHostResolve?: (r: unknown) => void } }).window.__tovHostResolve?.({
                id: msg.id,
                ok: true,
                data: msg.action === 'pack.commitPending' ? { ok: false, swapped: false } : { ok: true },
              });
            });
          },
        },
      },
    },
  };
  (globalThis as { document?: unknown }).document = {
    get hidden() {
      return hidden;
    },
    activeElement: null,
    querySelector() {
      return null;
    },
    addEventListener(type: string, fn: () => void) {
      (docListeners[type] ||= []).push(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      docListeners[type] = (docListeners[type] || []).filter((x) => x !== fn);
    },
    getElementById() {
      return {
        children: [{}],
        textContent: 'TovCore 诗歌神学评鉴 · 前台渲染完成',
      };
    },
  };

  try {
    const client = new HostBridgeClient();
    // 1. Benign network rejection must NOT trigger bootFailed
    for (const fn of winListeners.unhandledrejection || []) {
      fn({ reason: new TypeError('Failed to fetch') });
    }
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(calls.filter((c) => c.action === 'pack.bootFailed').length, 0);

    // 2. Hidden native page still reports bootHealthy via timer fallback (no 6s watchdog false-kill)
    client.confirmDomBootHealthy();
    await new Promise((r) => setTimeout(r, 75));
    assert.equal(calls.filter((c) => c.action === 'pack.bootHealthy').length, 1);
    void hidden;
    void docListeners;

    // 3. performSilentPackReload must NOT reload when commitPending returns swapped: false
    (client as unknown as { performSilentPackReload: () => void }).performSilentPackReload();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(calls.filter((c) => c.action === 'pack.commitPending').length, 1);
    assert.equal(reloaded, false);
  } finally {
    (globalThis as { window?: unknown }).window = prevWin;
    (globalThis as { document?: unknown }).document = prevDoc;
  }
});

test('HostBridgeClient dispatches deep links and handles extra Web fallback utilities', async () => {
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevNav = (globalThis as { navigator?: unknown }).navigator;
  let copied = '';
  let openedUrl = '';
  let receivedDeepLink = '';

  (globalThis as { window?: unknown }).window = {
    location: { hash: '', scrollY: 0, reload() {} },
    addEventListener() {},
    open(url: string) {
      openedUrl = url;
    },
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        async writeText(text: string) {
          copied = text;
        },
      },
    },
  });

  try {
    const client = new HostBridgeClient();
    client.onDeepLink = (u) => {
      receivedDeepLink = u;
    };
    (globalThis as { window: { __tovOnDeepLink?: (u: string) => void } }).window.__tovOnDeepLink?.(
      'https://tovcore.com/song/t01',
    );
    assert.equal(receivedDeepLink, 'https://tovcore.com/song/t01');

    await client.invoke('system.copyText', { text: '圣诗分享' });
    assert.equal(copied, '圣诗分享');

    await client.invoke('system.openExternal', { url: 'https://sg.askbible.me/' });
    assert.equal(openedUrl, 'https://sg.askbible.me/');

    const ytRes = (await client.invoke('host.ytConfig', { embedHost: 'https://www.youtube.com' })) as { ok?: boolean };
    assert.equal(ytRes.ok, true);
    const mirrorRes = (await client.invoke('host.setDataMirrors', { origins: ['https://tovcore.com'] })) as { ok?: boolean };
    assert.equal(mirrorRes.ok, true);
    const wakeRes = (await client.invoke('system.keepAwake', { enabled: true })) as { ok?: boolean };
    assert.equal(wakeRes.ok, true);
    const hapticRes = (await client.invoke('system.haptic', { style: 'light' })) as { ok?: boolean };
    assert.equal(hapticRes.ok, true);
    const basesRes = (await client.invoke('pack.setBases', { bases: ['https://dl.tovcore.com/v3/'] })) as { ok?: boolean };
    assert.equal(basesRes.ok, true);
  } finally {
    (globalThis as { window?: unknown }).window = prevWin;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNav });
  }
});

test('applyIncomingDeepLink routes tovcore:// and web deep links safely with autoplay disabled', () => {
  const calls: Array<{ type: string; arg: unknown }> = [];
  const fakeSong = { id: 't01', title: '奇异恩典', artist: 'John Newton', tempo: 'slow', playable: true };
  const fakeApp = {
    viewingContextTitle: '',
    viewingContextSub: '',
    viewingContextSongs: [] as unknown[],
    viewingPlaylistId: 'old' as string | null,
    route: 'home',
    searchQuery: '',
    corpus: {
      getSongById(id: string) {
        return id === 't01' ? fakeSong : null;
      },
    },
    songTitle: (s: { title: string }) => s.title,
    songArtist: (s: { artist: string }) => s.artist,
    async startContextPlayback(_songs: unknown[], _idx: number, _title: string, _radio: boolean, _lane: string, autoplay: boolean) {
      calls.push({ type: 'start', arg: autoplay });
    },
    async launchDouyinFeed(auto: boolean) {
      calls.push({ type: 'feed', arg: auto });
    },
    render() {
      calls.push({ type: 'render', arg: true });
    },
  };

  assert.equal(applyIncomingDeepLink(fakeApp as never, 'https://evil.example.com/song/t01'), false);
  assert.equal(applyIncomingDeepLink(fakeApp as never, 'tovcore://song/t01'), true);
  assert.equal(fakeApp.route, 'context');
  assert.equal(fakeApp.viewingPlaylistId, null);
  assert.equal(calls.some((c) => c.type === 'start' && c.arg === false), true);

  assert.equal(applyIncomingDeepLink(fakeApp as never, 'https://sg.askbible.me/?q=恩典'), true);
  assert.equal(fakeApp.route, 'search');
  assert.equal(fakeApp.searchQuery, '恩典');

  assert.equal(applyIncomingDeepLink(fakeApp as never, 'https://tovcore.com/feed'), true);
  assert.equal(calls.some((c) => c.type === 'feed' && c.arg === true), true);
});

test('pack-sign.mjs signs canonical manifest with ECDSA P-256 and rejects tampering', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const pubB64 = (publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64');

  const manifest = {
    schemaVersion: 1,
    hostProtocol: 1,
    shellProtocolVersion: 1,
    version: '2.1.13',
    bundleId: 'abc123def456',
    builtAt: 1_796_858_319_660,
    entry: 'bundle/index.html',
    objectPrefix: 'bundles/abc123def456/',
    mirrors: ['https://dl.tovcore.com/v3/', 'https://tovcore.com/v3'],
    files: [
      { path: 'bundle/index.html', sha256: 'AA'.repeat(32), size: 100 },
      { path: 'bundle/app.js', sha256: 'BB'.repeat(32), size: 200 },
    ],
  };

  const payload = canonicalManifestPayload(manifest);
  assert.match(payload, /^TOVPACK-SIG-V1\n/);
  assert.match(payload, /mirrors=https:\/\/dl\.tovcore\.com\/v3,https:\/\/tovcore\.com\/v3/);

  const signed = signManifest(manifest, privPem);
  assert.equal(signed.sigAlg, PACK_SIGNING_ALG);
  assert.equal(verifyManifestSignature(signed, pubB64), true);

  // Reject tampering of bundleId, file hash, or mirrors
  assert.equal(verifyManifestSignature({ ...signed, bundleId: 'evil99999999' }, pubB64), false);
  assert.equal(
    verifyManifestSignature(
      { ...signed, files: [{ path: 'bundle/index.html', sha256: 'cc'.repeat(32), size: 100 }] },
      pubB64,
    ),
    false,
  );
  assert.equal(
    verifyManifestSignature({ ...signed, mirrors: ['https://evil.example.com/v3'] }, pubB64),
    false,
  );
  // Production public key must reject test-key signed manifest
  assert.equal(verifyManifestSignature(signed, PACK_SIGNING_PUBLIC_KEY_B64), false);
});
