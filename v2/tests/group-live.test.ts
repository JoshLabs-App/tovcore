import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { SongView } from '../bundle/src/corpus.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const V2_ROOT = path.resolve(__dirname, '..');

const memStorage = new Map<string, string>();
const storageShim = {
  getItem: (k: string) => memStorage.get(k) ?? null,
  setItem: (k: string, v: string) => {
    memStorage.set(k, String(v));
  },
  removeItem: (k: string) => {
    memStorage.delete(k);
  },
  clear: () => {
    memStorage.clear();
  },
};

const g = globalThis as Record<string, unknown>;
if (!g.localStorage) g.localStorage = storageShim;
if (!g.sessionStorage) g.sessionStorage = storageShim;

// Minimal canvas mock for Node test environment so renderGroupPosterDataUrl runs its full drawing pipeline
if (!g.document) {
  const baseCtx: Record<string, unknown> = {
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
    measureText: (txt: string) => ({ width: String(txt).length * 24 }),
  };
  const fakeCtx = new Proxy(baseCtx, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop: string, val: unknown) {
      target[prop] = val;
      return true;
    },
  });
  g.document = {
    createElement: (tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => fakeCtx,
          toDataURL: () =>
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        };
      }
      return { style: {}, click: () => {}, remove: () => {}, select: () => {} };
    },
    body: { appendChild: () => {} },
    querySelector: () => null, getElementById: () => null,
  };
}

class MockWebSocket {
  static OPEN = 1;
  url: string;
  readyState = 1;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(url: string) {
    this.url = url;
    queueMicrotask(() => {
      this.onopen?.();
      this.onmessage?.({ data: JSON.stringify({ type: 'host_ok', memberCount: 4 }) });
    });
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.readyState = 3;
  }
}
g.WebSocket = MockWebSocket;

test('GroupLiveHostV2 creates & reuses /g/<code> session via PUT, filters private uploads, and reports non-radio playback', async () => {
  memStorage.clear();
  const fetchCalls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const headers = (init?.headers as Record<string, string>) || {};
    fetchCalls.push({ url, method, headers });
    if (method === 'POST') {
      return new Response(
        JSON.stringify({
          ok: true,
          code: '23456789',
          hostToken: 'tok_secret_host_23456789abcdefghjkmnpqrstuvwxyz',
          shareUrl: 'https://tovcore.com/g/23456789',
          expiresAt: Date.now() + 86400_000 * 30,
          filteredCount: 0,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        ok: true,
        code: '23456789',
        shareUrl: 'https://tovcore.com/g/23456789',
        expiresAt: Date.now() + 86400_000 * 30,
        filteredCount: 0,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const { GroupLiveHostV2 } = await import('../bundle/src/group-live-ui.ts');
    const toasts: string[] = [];
    const ui = new GroupLiveHostV2(() => {}, (m) => toasts.push(m));

    const sampleSong: SongView = {
      rowIdx: 0, id: 'yt:dQw4w9WgXcQ', title: '奇异恩典 Amazing Grace', titleEn: 'Amazing Grace',
      artist: '赞美之泉', artistEn: 'Stream of Praise', artistIdx: 0, score: 9.2, lang: 'zh', tempo: 's',
      styleCode: 'hymn', focusCode: 'grace', eraCode: 'modern', hasEval: false, isBethel: false, isBibleText: false,
      audioId: '', youtubeId: 'dQw4w9WgXcQ', youtubeChannel: '', playable: true, themeIdxs: [], bookIdxs: [], isCommunity: true,
    };
    const privateUpload: SongView = {
      ...sampleSong,
      id: 'u:priv12345678',
      title: '私密录音',
      youtubeId: '',
      externalAudioUrl: 'https://tovcore.com/api/originals-file?key=user/priv.mp3',
    };

    // 1. First open -> POST creates session and strips private upload
    await ui.openForTarget({
      key: 'pl:test-1',
      name: '主日敬拜歌单',
      songs: [sampleSong, privateUpload],
      plan: {
        ext: {
          'yt:dQw4w9WgXcQ': { t: '奇异恩典 Amazing Grace', a: '赞美之泉', v: 'dQw4w9WgXcQ', k: 'yt' },
          'u:priv12345678': { t: '私密录音', u: 'https://tovcore.com/api/originals-file?key=user/priv.mp3', k: 'upload' },
        },
      },
      currentSongId: 'yt:dQw4w9WgXcQ',
      sourceKind: 'youtube',
      playing: true,
      posSec: 18.4,
      durSec: 210,
      lang: 'zh',
    });

    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0]?.method, 'POST');
    assert.equal(ui.sessionCode, '23456789');
    assert.equal(ui.copyText, '【主日敬拜歌单（1首）】点链接手机静音同步跟唱：https://tovcore.com/g/23456789');
    assert.ok(ui.posterDataUrl.startsWith('data:image/png;base64,'));

    const modalHtml = ui.renderModalHtml('zh');
    assert.match(modalHtml, /保存 \/ 发送二维码海报/);
    assert.match(modalHtml, /复制小组分享链接/);

    // 2. Second open on same playlistKey -> PUT updates in place with X-Group-Host-Token
    await ui.openForTarget({
      key: 'pl:test-1',
      name: '主日敬拜歌单（更新）',
      songs: [sampleSong],
      playing: false,
      posSec: 0,
      lang: 'zh',
    });
    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls[1]?.method, 'PUT');
    assert.equal(fetchCalls[1]?.headers['X-Group-Host-Token'], 'tok_secret_host_23456789abcdefghjkmnpqrstuvwxyz');

    // 3. Banner lifecycle
    ui.showCreatedBanner('test-1', '主日敬拜歌单');
    assert.match(ui.renderBannerHtml('zh'), /歌单已建好 · 发给小组静音同步跟唱/);
    ui.dismissBanner();
    assert.equal(ui.renderBannerHtml('zh'), '');
    ui.stop();
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('V2 CSS touch targets (>= 38px / >= 46px), Web YT enablejsapi=1, and Native system.share contracts', () => {
  const styles = fs.readFileSync(path.join(V2_ROOT, 'bundle/styles.css'), 'utf8');
  assert.match(styles, /\.im-action-pill\s*\{[^}]*min-height:\s*38px/s);
  assert.match(styles, /\.v2-grp-btn\s*\{[^}]*min-height:\s*46px/s);

  const appTs = [path.join(V2_ROOT, 'bundle/src/app.ts'), ...fs.readdirSync(path.join(V2_ROOT, 'bundle/src/app')).sort().map((n) => path.join(V2_ROOT, 'bundle/src/app', n))].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  assert.match(appTs, /youtube-nocookie\.com\/embed\/\$\{esc\(cur\.youtubeId\)\}\?autoplay=1&playsinline=1&enablejsapi=1/);
  assert.match(appTs, /data-act="open-group-sync-context"/);
  assert.match(appTs, /data-act="open-group-sync-now"/);

  const bridgeTs = fs.readFileSync(path.join(V2_ROOT, 'bundle/src/bridge.ts'), 'utf8');
  assert.match(bridgeTs, /infoDelivery/);
  assert.match(bridgeTs, /imageDataUrl/);

  const filePathsXml = fs.readFileSync(
    path.join(V2_ROOT, 'shells/android/app/src/main/res/xml/file_paths.xml'),
    'utf8',
  );
  assert.match(filePathsXml, /<cache-path\s+name="share"\s+path="share\/"\s*\/>/);

  const mainKt = fs.readFileSync(
    path.join(V2_ROOT, 'shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt'),
    'utf8',
  );
  assert.match(mainKt, /FileProvider\.getUriForFile/);
  assert.match(mainKt, /Intent\.EXTRA_STREAM/);

  const hostSwift = fs.readFileSync(
    path.join(V2_ROOT, 'shells/apple/Sources/TovCoreV2/HostWebView.swift'),
    'utf8',
  );
  assert.match(hostSwift, /case "system\.share":/);
});

test('P0-2 & P1-3: rejects invalid/undefined code or short hostToken, purges poisoned cache, and sends status=ended on endSession()', async () => {
  memStorage.clear();
  // Seed poisoned cache entry (/g/undefined & short token)
  memStorage.set(
    'tovcore:group-host:v1',
    JSON.stringify({
      'pl:poisoned': {
        playlistKey: 'pl:poisoned',
        code: 'undefined',
        hostToken: 'short',
        shareUrl: 'https://tovcore.com/g/undefined',
        expiresAt: Date.now() + 86400_000,
      },
    }),
  );

  const sockets: MockWebSocket[] = [];
  const OrigWS = g.WebSocket;
  class SpyWebSocket extends MockWebSocket {
    constructor(url: string) {
      super(url);
      sockets.push(this);
    }
  }
  g.WebSocket = SpyWebSocket;

  let badResponseMode = true;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    if (badResponseMode) {
      return new Response(
        JSON.stringify({ ok: true, code: undefined, hostToken: 'too_short' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        ok: true,
        code: 'abcdefgh',
        hostToken: 'host_token_valid_32_chars_minimum_9876543210',
        shareUrl: 'https://tovcore.com/g/abcdefgh',
        expiresAt: Date.now() + 86400_000,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const { GroupLiveHostV2 } = await import('../bundle/src/group-live-ui.ts');
    const toasts: string[] = [];
    const ui = new GroupLiveHostV2(() => {}, (m) => toasts.push(m));
    const song: SongView = {
      rowIdx: 0, id: 'yt:dQw4w9WgXcQ', title: '奇异恩典', titleEn: 'Amazing Grace',
      artist: '赞美之泉', artistEn: 'SOP', artistIdx: 0, score: 9.0, lang: 'zh', tempo: 's',
      styleCode: 'hymn', focusCode: 'grace', eraCode: 'modern', hasEval: false,
      isBethel: false, isBibleText: false, audioId: '', youtubeId: 'dQw4w9WgXcQ',
      youtubeChannel: '', playable: true, themeIdxs: [], bookIdxs: [], isCommunity: true,
    };

    // 1) Malformed response -> rejected with invalid_session_response, never /g/undefined
    await ui.openForTarget({
      key: 'pl:poisoned',
      name: '测试歌单',
      songs: [song],
      playing: true,
      posSec: 5,
      lang: 'zh',
    });
    assert.equal(ui.isActive, false);
    assert.ok(!ui.shareUrl.includes('undefined'), 'shareUrl must never contain undefined');
    assert.ok(!(memStorage.get('tovcore:group-host:v1') || '').includes('undefined'), 'poisoned cache must be purged');

    // 2) Valid response -> opens WS, renders 结束本次同屏, and endSession() sends status: 'ended' before closing WS
    badResponseMode = false;
    await ui.openForTarget({
      key: 'pl:clean',
      name: '测试歌单',
      songs: [song],
      currentSongId: song.id,
      sourceKind: 'youtube',
      playing: true,
      posSec: 12,
      durSec: 180,
      lang: 'zh',
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ui.isActive, true);
    assert.match(ui.renderModalHtml('zh'), /结束本次同屏/);

    const activeSock = sockets[sockets.length - 1]!;
    ui.endSession('zh');
    assert.equal(ui.isActive, false);
    assert.equal(activeSock.readyState, 3, 'WebSocket must close on endSession');
    const endedFrame = activeSock.sent.map((s) => JSON.parse(s)).find((m) => m.type === 'host_state' && m.status === 'ended');
    assert.ok(endedFrame, 'endSession must broadcast host_state with status=ended before closing WS');
    assert.equal(endedFrame.force, true);
    assert.ok(toasts.includes('已结束本次小组同屏'));

    const styles = fs.readFileSync(path.join(V2_ROOT, 'bundle/styles.css'), 'utf8');
    assert.match(styles, /\.v2-grp-banner\s*\{[^}]*width:\s*calc\(100%\s*-\s*24px\)/s);
    assert.match(styles, /\.v2-grp-banner\s*\{[^}]*top:\s*calc\(env\(safe-area-inset-top,\s*0px\)\s*\+\s*56px\)/s);
  } finally {
    globalThis.fetch = origFetch;
    g.WebSocket = OrigWS;
  }
});
test('P1-A & P1-B: dual YouTube iframes stay paused without hidden-iframe bounce, and ● 同屏·N reopens active room even after browsing another playlist', async () => {
  // --- P1-A: Dual YouTube iframe pause & non-active iframe message isolation ---
  const origWin = g.window;
  const origDoc = g.document;
  const msgListeners: Array<(ev: { origin: string; data: string; source: unknown }) => void> = [];
  const hiddenPosted: string[] = [];
  const visiblePosted: string[] = [];
  const hiddenWin = { postMessage: (d: string) => hiddenPosted.push(d) };
  const visibleWin = { postMessage: (d: string) => visiblePosted.push(d) };
  const hiddenIfr = { contentWindow: hiddenWin, getBoundingClientRect: () => ({ width: 0, height: 0 }) };
  const visibleIfr = { contentWindow: visibleWin, getBoundingClientRect: () => ({ width: 390, height: 219 }) };

  g.window = {
    addEventListener: (ev: string, fn: (e: { origin: string; data: string; source: unknown }) => void) => {
      if (ev === 'message') msgListeners.push(fn);
    },
  };
  g.document = {
    ...(origDoc as Record<string, unknown>),
    querySelector: () => hiddenIfr,
    querySelectorAll: (sel: string) => (sel.includes('#im-feed-') ? [visibleIfr] : [hiddenIfr, visibleIfr]),
  };

  try {
    const { HostBridgeClient } = await import('../bundle/src/bridge.ts');
    const bridge = new HostBridgeClient();
    await bridge.invoke('player.load', {
      songId: 'yt:dQw4w9WgXcQ', title: 'Amazing Grace', artist: 'SOP',
      audioUrl: '', youtubeId: 'dQw4w9WgXcQ', sourceKind: 'youtube', autoplay: true,
    });
    await bridge.invoke('player.control', { cmd: 'pause' });
    assert.ok(hiddenPosted.some((m) => m.includes('"pauseVideo"')), 'hidden iframe must receive pauseVideo');
    assert.ok(visiblePosted.some((m) => m.includes('"pauseVideo"')), 'visible feed iframe must receive pauseVideo');

    // Hidden 0x0 iframe reports playerState=1 -> must be ignored & muted/paused, never bouncing state back to playing
    for (const fn of msgListeners) {
      fn({ origin: 'https://www.youtube-nocookie.com', source: hiddenWin, data: JSON.stringify({ event: 'infoDelivery', info: { playerState: 1, currentTime: 25 } }) });
    }
    const stAfterHidden = (await bridge.invoke('player.state', {})) as { playing: boolean };
    assert.equal(stAfterHidden.playing, false, 'hidden iframe playerState=1 must NEVER flip host back to playing');

    // In-flight playerState=1 from visible iframe right after pause is also suppressed & re-paused
    for (const fn of msgListeners) {
      fn({ origin: 'https://www.youtube-nocookie.com', source: visibleWin, data: JSON.stringify({ event: 'infoDelivery', info: { playerState: 1, currentTime: 26 } }) });
    }
    const stAfterInFlight = (await bridge.invoke('player.state', {})) as { playing: boolean };
    assert.equal(stAfterInFlight.playing, false, 'in-flight playerState=1 during pause guard must NOT bounce to playing');
  } finally {
    g.window = origWin;
    g.document = origDoc;
  }

  // --- P1-B: Browsing another playlist never orphans active sync room on open-group-sync-now ---
  memStorage.clear();
  const sockets: MockWebSocket[] = [];
  const OrigWS = g.WebSocket;
  g.WebSocket = class extends MockWebSocket {
    constructor(url: string) { super(url); sockets.push(this); }
  };
  const postBodies: Array<Record<string, unknown>> = [];
  const origFetch = globalThis.fetch;
  let seq = 0;
  const codes = ['m6pxnyxs', '23qj9bx3'];
  globalThis.fetch = (async (_in: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method || 'GET') === 'POST' && init?.body) postBodies.push(JSON.parse(String(init.body)));
    const code = codes[Math.min(seq++, codes.length - 1)]!;
    return new Response(JSON.stringify({
      ok: true, code, hostToken: `host_token_valid_32_chars_minimum_${code}`,
      shareUrl: `https://tovcore.com/g/${code}`, expiresAt: Date.now() + 86400_000,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const { GroupLiveHostV2 } = await import('../bundle/src/group-live-ui.ts');
    const { TovCoreSpotifyV2 } = await import('../bundle/src/app.ts');
    const ui = new GroupLiveHostV2(() => {}, () => {});
    const songA: SongView = {
      rowIdx: 0, id: 'yt:dQw4w9WgXcQ', title: '诗歌A', titleEn: 'Song A', artist: 'SOP', artistEn: 'SOP',
      artistIdx: 0, score: 9.1, lang: 'zh', tempo: 's', styleCode: 'hymn', focusCode: 'grace', eraCode: 'modern',
      hasEval: false, isBethel: false, isBibleText: false, audioId: '', youtubeId: 'dQw4w9WgXcQ',
      youtubeChannel: '', playable: true, themeIdxs: [], bookIdxs: [], isCommunity: true,
    };
    const hostCtx = {
      groupLive: ui, feedQueueOpen: true, feedLandSide: 1, uiLang: 'zh' as const,
      playingPlaylistId: 'pl-a', viewingPlaylistId: 'pl-b', viewingContextTitle: '别的歌单B', viewingContextSongs: [songA],
      contextTitle: '原歌单A', contextQueue: [songA], nowPlaying: songA,
      playback: { songId: songA.id, title: songA.title, artist: songA.artist, sourceKind: 'youtube' as const, playing: true, positionSec: 32, durationSec: 180, usingCachedFile: false, error: null },
      store: { state: { playlists: new Map([['pl-a', { playlistId: 'pl-a', name: '原歌单A', songIds: [songA.id], plan: {} }], ['pl-b', { playlistId: 'pl-b', name: '别的歌单B', songIds: [songA.id], plan: {} }]]) } },
      t: (z: string) => z,
    };

    // 1) Before sync active: tapping 📲 同屏 in feed uses playingPlaylistId (pl-a), NOT viewingPlaylistId (pl-b)
    TovCoreSpotifyV2.prototype.openGroupSyncFromAction.call(hostCtx, 'open-group-sync-now');
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(ui.sessionCode, 'm6pxnyxs');
    assert.equal(postBodies[0]?.title, '原歌单A');
    const roomASock = sockets[0]!;
    ui.closeModal();

    // 2) While sync active on m6pxnyxs, host browses pl-b and taps ● 同屏·N -> must reopen m6pxnyxs without creating 23qj9bx3!
    TovCoreSpotifyV2.prototype.openGroupSyncFromAction.call(hostCtx, 'open-group-sync-now');
    assert.equal(ui.modalOpen, true);
    assert.equal(ui.sessionCode, 'm6pxnyxs');
    assert.equal(sockets.length, 1, 'must NOT open a second empty room socket');

    // 3) Clicking 结束本次同屏 ends original room m6pxnyxs so connected members receive status=ended
    ui.endSession('zh');
    const endedMsg = roomASock.sent.map((s) => JSON.parse(s)).find((m) => m.type === 'host_state' && m.status === 'ended');
    assert.ok(endedMsg, 'original room m6pxnyxs must receive status=ended');
  } finally {
    globalThis.fetch = origFetch;
    g.WebSocket = OrigWS;
  }
});

test('Android launch brand logo & English group-live immediate seek/duration calibration contracts', async () => {
  // 1) Android native SplashScreen + Adaptive Icon + WebView boot-logo contracts
  const manifestXml = fs.readFileSync(
    path.join(V2_ROOT, 'shells/android/app/src/main/AndroidManifest.xml'),
    'utf8',
  );
  assert.match(manifestXml, /android:theme="@style\/Theme\.TovCore"/);
  assert.match(manifestXml, /android:roundIcon="@mipmap\/ic_launcher_round"/);

  const v31Theme = fs.readFileSync(
    path.join(V2_ROOT, 'shells/android/app/src/main/res/values-v31/themes.xml'),
    'utf8',
  );
  assert.match(v31Theme, /windowSplashScreenAnimatedIcon">@drawable\/ic_splash_logo/);
  assert.match(v31Theme, /windowSplashScreenBackground">@color\/splash_bg/);

  const adaptiveXml = fs.readFileSync(
    path.join(V2_ROOT, 'shells/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml'),
    'utf8',
  );
  assert.match(adaptiveXml, /<adaptive-icon/);
  assert.match(adaptiveXml, /@mipmap\/ic_launcher_foreground/);

  const indexHtml = fs.readFileSync(path.join(V2_ROOT, 'bundle/index.html'), 'utf8');
  assert.match(indexHtml, /<img class="boot-logo" src="data:image\/webp;base64,/);
  assert.ok(!indexHtml.includes('boot-mark'), 'index.html must use real TOV brand logo instead of text circle');

  // 2) GroupLiveHostV2 immediately broadcasts seek / buffer-calibration jumps within the 1.2s throttle window
  memStorage.clear();
  const sockets: MockWebSocket[] = [];
  const OrigWS = g.WebSocket;
  class SpyWS extends MockWebSocket {
    constructor(url: string) {
      super(url);
      sockets.push(this);
    }
  }
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        ok: true,
        code: 'k8pq4wzx',
        hostToken: 'host_token_valid_32_chars_minimum_k8pq4wzx',
        shareUrl: 'https://tovcore.com/g/k8pq4wzx',
        expiresAt: Date.now() + 86400_000,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;
  g.WebSocket = SpyWS;

  try {
    const { GroupLiveHostV2 } = await import('../bundle/src/group-live-ui.ts');
    const ui = new GroupLiveHostV2(() => {}, () => {});
    const enSong: SongView = {
      rowIdx: 0, id: 'yt-hwc2d1Xt8gM', title: 'Yet Not I', titleEn: 'Yet Not I',
      artist: 'CityAlight', artistEn: 'CityAlight', artistIdx: 0, score: 9.6, lang: 'en', tempo: 's',
      styleCode: 'hymn', focusCode: 'grace', eraCode: 'recent', hasEval: true, isBethel: false, isBibleText: false,
      audioId: '', youtubeId: 'hwc2d1Xt8gM', youtubeChannel: 'CityAlight', playable: true, themeIdxs: [], bookIdxs: [],
    };
    await ui.openForTarget({
      key: 'pl:en-sync',
      name: 'English Worship',
      songs: [enSong],
      currentSongId: enSong.id,
      sourceKind: 'youtube',
      playing: true,
      posSec: 0,
      durSec: 0,
      lang: 'zh',
    });
    await new Promise((r) => setTimeout(r, 15));
    const ws = sockets[0]!;
    const beforeCount = ws.sent.length;

    // Simulate initial 0s state report followed <100ms later by real YouTube duration + seek to 48s
    ui.reportPlayback(
      { songId: enSong.id, title: enSong.title, artist: enSong.artist, sourceKind: 'youtube', playing: true, positionSec: 0, durationSec: 0, usingCachedFile: false, error: null },
      false,
    );
    ui.reportPlayback(
      { songId: enSong.id, title: enSong.title, artist: enSong.artist, sourceKind: 'youtube', playing: true, positionSec: 48.2, durationSec: 312, usingCachedFile: false, error: null },
      false,
    );
    const states = ws.sent
      .slice(beforeCount)
      .map((s) => JSON.parse(s))
      .filter((m) => m.type === 'host_state');
    assert.ok(states.some((m) => Math.abs(m.posSec - 48.2) < 0.5 && m.durSec === 312), 'Seek/duration calibration must push immediately without 1.2s throttle drop');
    ui.stop();
  } finally {
    globalThis.fetch = origFetch;
    g.WebSocket = OrigWS;
  }
});
