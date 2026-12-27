import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { SongView } from '../bundle/src/corpus.ts';
import type { NativePlaybackState } from '../shared/protocol.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOT_INDEX_PATH = path.resolve(__dirname, '..', 'dist', 'corpus', 'hot-index.json');

// Minimal browser globals so TovCoreSpotifyV2 + HostBridgeClient run cleanly in Node tests
const memStorage = new Map<string, string>();
const localStorageShim = {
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
if (!g.localStorage) g.localStorage = localStorageShim;
if (!g.sessionStorage) g.sessionStorage = localStorageShim;
if (!g.requestAnimationFrame) {
  g.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
}

let nativeEventCallback: ((st: NativePlaybackState) => void) | null = null;
const hostCalls: Array<{ action: string; payload: Record<string, unknown> }> = [];

if (!g.window) {
  const win: Record<string, unknown> = {
    location: {
      search: '',
      protocol: 'https:',
      origin: 'https://appassets.tovcore.local',
      host: 'appassets.tovcore.local',
    },
    innerWidth: 390,
    innerHeight: 844,
    addEventListener: () => {},
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    TovAndroidHost: {
      postMessage(jsonStr: string) {
        const msg = JSON.parse(jsonStr) as {
          id: number;
          action: string;
          payload: Record<string, unknown>;
        };
        hostCalls.push({ action: msg.action, payload: msg.payload });
        const resolve = win.__tovHostResolve as
          | ((r: { id: number; ok: boolean; data: unknown }) => void)
          | undefined;
        queueMicrotask(() => {
          if (msg.action === 'host.info') {
            resolve?.({
              id: msg.id,
              ok: true,
              data: { platform: 'android', shellVersion: '2.1.5 (69)', nativeAudio: true },
            });
          } else if (msg.action === 'keychain.get') {
            resolve?.({ id: msg.id, ok: true, data: { token: null } });
          } else {
            resolve?.({ id: msg.id, ok: true, data: { ok: true } });
          }
        });
      },
    },
  };
  g.window = win;
}

if (!g.document) {
  g.document = {
    documentElement: {
      dataset: {},
      lang: 'zh-CN',
      setAttribute: () => {},
      getAttribute: () => null,
      classList: { toggle: () => {}, add: () => {}, remove: () => {} },
    },
    body: {
      appendChild: () => {},
      classList: { toggle: () => {}, add: () => {}, remove: () => {} },
    },
    activeElement: null,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
}

const rawHotIndexStr = fs.readFileSync(HOT_INDEX_PATH, 'utf8');

const origFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = String(input);
  if (u.includes('hot-index')) {
    return new Response(rawHotIndexStr, {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  if (u.includes('/corpus/shards/')) {
    return new Response(JSON.stringify({ shard: 0, songs: {}, verses: {} }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  if (u.includes('/lyrics/v1/') || u.includes('/api/community-song')) {
    return new Response(JSON.stringify({ songs: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  return origFetch(input as RequestInfo);
}) as typeof fetch;

const { TovCoreSpotifyV2 } = await import('../bundle/src/app.ts');
nativeEventCallback = (g.window as Record<string, unknown>)
  .__tovOnNativePlayerEvent as (st: NativePlaybackState) => void;

interface InternalApp {
  boot(): Promise<void>;
  store: { state: { recentSongIds: string[] } };
  corpus: { getSongById(id: string): SongView | null };
  launchDouyinFeed(resetSeed?: boolean, forceStart?: boolean): Promise<void>;
  startContextPlayback(
    songs: SongView[],
    index: number,
    label: string,
    openNowPlaying?: boolean,
    playlistId?: string,
    asFeed?: boolean,
  ): Promise<void>;
  skipNext(byUser?: boolean): Promise<void>;
  skipPrev(fromFeedGesture?: boolean): Promise<void>;
  handleFeedWheel(dy: number): boolean;
  toastText: string;
  nowPlaying: SongView | null;
  contextQueue: SongView[];
  contextIdx: number;
  playback: { positionSec: number };
  lastFeedStepMs: number;
  wheelLatched: boolean;
}

async function createBootedApp(seedRecentIds: string[] = []): Promise<InternalApp> {
  memStorage.clear();
  hostCalls.length = 0;
  const app = new TovCoreSpotifyV2() as unknown as InternalApp & { seedSessionSeenFromStore(): void; rebuildDailyMixes(): void };
  await app.boot();
  if (seedRecentIds.length > 0) {
    app.store.state.recentSongIds = [...seedRecentIds];
    app.seedSessionSeenFromStore();
    app.rebuildDailyMixes();
  }
  return app;
}

test('Feed Regression #1: 45 consecutive skips NEVER repeat 16844《恳求圣灵降临》or any song, and emit ZERO internal direction-switch toasts', async () => {
  // Even when 16844《恳求圣灵降临》was previously in recentSongIds:
  const app = await createBootedApp(['16844']);
  const target16844 = app.corpus.getSongById('16844') as SongView | null;
  assert.ok(target16844, '16844《恳求圣灵降临》must exist in corpus');
  assert.equal(target16844.title, '恳求圣灵降临');

  await app.launchDouyinFeed(true, true);
  assert.equal(app.toastText, '', 'Launching feed must not show internal toast');

  const playedIds: string[] = [];
  if (app.nowPlaying) playedIds.push(app.nowPlaying!.id);

  // Simulate user swiping through 45 songs in a row (early skips at 2.5s)
  for (let i = 0; i < 45; i++) {
    app.playback.positionSec = 2.5;
    await app.skipNext(true);
    assert.ok(app.nowPlaying, `Track at step ${i + 1} must be defined`);
    playedIds.push(app.nowPlaying!.id);
    assert.equal(
      app.toastText,
      '',
      `Step ${i + 1}: internal radio toast must stay empty, got "${app.toastText}"`,
    );
  }

  const uniqueIds = new Set(playedIds);
  assert.equal(
    uniqueIds.size,
    playedIds.length,
    `Expected 46 distinct tracks across 45 consecutive skips, got ${uniqueIds.size} unique in ${playedIds.length}`,
  );
  assert.equal(
    playedIds.includes('16844'),
    false,
    '16844《恳求圣灵降临》already in recentSongIds must NOT bounce back into the session',
  );

  // Also verify: if user explicitly starts on 16844 and skips 35 times, 16844 NEVER comes back!
  await app.startContextPlayback([target16844, ...app.contextQueue.slice(0, 10)], 0, '我的电台 · 播放流', true, '', true);
  assert.equal(app.nowPlaying!.id, '16844');
  for (let i = 0; i < 35; i++) {
    app.playback.positionSec = 1.8;
    await app.skipNext(true);
    assert.notEqual(
      app.nowPlaying!.id,
      '16844',
      `16844《恳求圣灵降临》must never return on skip #${i + 1}`,
    );
    assert.equal(app.toastText, '');
  }
});

test('Feed Regression #2: Single wheel momentum burst & swipe up/down/up strictly advance 1 song per gesture', async () => {
  const app = await createBootedApp();
  await app.launchDouyinFeed(true, true);

  const s0 = app.contextQueue[0]!.id;
  const s1 = app.contextQueue[1]!.id;
  const s2 = app.contextQueue[2]!.id;
  assert.equal(app.nowPlaying!.id, s0);

  // 1. Simulate a 20-event trackpad momentum wheel stream (deltaY decaying from 140 -> 35)
  let acceptedCount = 0;
  for (const dy of [140, 132, 120, 110, 98, 90, 84, 76, 70, 64, 58, 52, 48, 44, 40, 38, 36, 35]) {
    if (app.handleFeedWheel(dy)) acceptedCount++;
  }
  // Wait microtasks for skipNext
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(acceptedCount, 1, 'Continuous wheel momentum stream must latch and fire strictly ONCE');
  assert.equal(app.nowPlaying!.id, s1, 'One wheel flick must move from s0 to s1 (never jump to s2/s3)');

  // 2. Advance one more song to s2 (`s0 -> s1 -> s2`)
  app.lastFeedStepMs = 0;
  app.wheelLatched = false;
  await app.skipNext(true);
  assert.equal(app.nowPlaying!.id, s2);

  // 3. Even when positionSec > 4s (e.g. 15s), swiping down in feed (`skipPrev(true)`) MUST go to previous song s1 (NOT seek s2 to 0s!)
  app.playback.positionSec = 15;
  await app.skipPrev(true);
  assert.equal(app.nowPlaying!.id, s1, 'Swipe down in feed must step back 1 song to s1 even when positionSec > 4s');
  assert.equal(app.contextIdx, 1, 'contextIdx must stay aligned at 1');

  // 4. Swipe down again -> s0 (`contextIdx === 0`), then swipe up ONCE -> MUST step strictly 1 song to s1 (never jump straight to s3!)
  app.playback.positionSec = 9;
  await app.skipPrev(true);
  assert.equal(app.nowPlaying!.id, s0);
  assert.equal(app.contextIdx, 0);

  await app.skipNext(true);
  assert.equal(app.nowPlaying!.id, s1, 'Swiping up after swiping back must step strictly 1 song to s1');
});

test('Feed Regression #3: Stale async error/ended events from previous song never cause double-skip or toast', async () => {
  const app = await createBootedApp();
  await app.launchDouyinFeed(true, true);

  const s0 = app.contextQueue[0]!.id;
  const s1 = app.contextQueue[1]!.id;
  const s2 = app.contextQueue[2]!.id;
  assert.equal(app.nowPlaying!.id, s0);

  // Case A: Song s0 emits an error (scheduling 350ms auto-skip), AND user immediately swipes to s1 at 50ms:
  assert.ok(nativeEventCallback);
  nativeEventCallback({
    songId: s0,
    title: 'Old Song',
    artist: 'Artist',
    sourceKind: 'youtube',
    playing: false,
    positionSec: 0,
    durationSec: 0,
    usingCachedFile: false,
    error: '视频暂不可用',
  });
  assert.equal(app.toastText, '', 'Single source error must NOT pop internal toast');

  // User swipes to s1 before the 350ms timer fires
  await app.skipNext(true);
  assert.equal(app.nowPlaying!.id, s1);

  // Late stale error AND late ended event from s0 arrive AFTER switching to s1
  nativeEventCallback({
    songId: s0,
    title: 'Old Song',
    artist: 'Artist',
    sourceKind: 'youtube',
    playing: false,
    positionSec: 0,
    durationSec: 0,
    usingCachedFile: false,
    error: 'Stale error from s0',
    ended: true,
  });

  // Also test spurious 0.2s ended event right after s1 load
  nativeEventCallback({
    songId: s1,
    title: 'Current Song',
    artist: 'Artist',
    sourceKind: 'youtube',
    playing: false,
    positionSec: 0.2,
    durationSec: 215,
    usingCachedFile: false,
    error: null,
    ended: true,
  });

  // Wait 420ms past the 350ms errorSkipTimer window
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(
    app.nowPlaying!.id,
    s1,
    `Stale error/timer/spurious-ended must NEVER skip away from s1 (was ${app.nowPlaying!.id}, s2=${s2})`,
  );
  assert.equal(app.toastText, '');
});

test('Feed Regression #4: Tapping "视频" quick pill strictly switches to video-only queue & never plays audio on subsequent skips', async () => {
  const app = (await createBootedApp()) as InternalApp & {
    applyFeedQuickSource(mode: 'audio' | 'video'): Promise<void>;
    feedPrefs: { allowVideo: boolean; allowAudio: boolean };
    preferYoutube: boolean;
    corpus: {
      getSongById(id: string): SongView | null;
      inspectAndSampleFeed(opts: unknown): { queue: SongView[] };
    };
  };

  await app.launchDouyinFeed(true, true);

  // Start on a dual-source song (has both audioId and youtubeId) while audio-only tracks sit behind it
  const dualSong = app.contextQueue.find((s) => Boolean(s.audioId) && Boolean(s.youtubeId));
  const audioOnlySongs = app.contextQueue.filter((s) => Boolean(s.audioId) && !s.youtubeId);
  if (dualSong && audioOnlySongs.length > 0) {
    await app.startContextPlayback(
      [dualSong, ...audioOnlySongs],
      0,
      '我的电台 · 播放流',
      true,
      '',
      true,
    );
  }

  hostCalls.length = 0;
  await app.applyFeedQuickSource('video');

  assert.equal(app.feedPrefs.allowVideo, true);
  assert.equal(app.feedPrefs.allowAudio, false, 'Quick "视频" pill must disable allowAudio');
  assert.equal(app.preferYoutube, true);
  assert.ok(app.nowPlaying?.youtubeId, 'Current track must have a YouTube video');

  const firstLoad = [...hostCalls].reverse().find((c) => c.action === 'player.load');
  assert.ok(firstLoad, 'Expected player.load call');
  assert.equal(firstLoad.payload.sourceKind, 'youtube');
  assert.equal(firstLoad.payload.allowAudioFallback, false);

  // Swipe through 25 tracks (crossing queue top-up boundary): every single one must be YouTube video
  for (let i = 0; i < 25; i++) {
    hostCalls.length = 0;
    app.playback.positionSec = 1.5;
    await app.skipNext(true);
    assert.ok(app.nowPlaying?.youtubeId, `Step ${i + 1}: track ${app.nowPlaying?.id} must have youtubeId`);
    const loadCall = [...hostCalls].reverse().find((c) => c.action === 'player.load');
    assert.ok(loadCall, `Step ${i + 1}: expected player.load`);
    assert.equal(loadCall.payload.sourceKind, 'youtube', `Step ${i + 1} must play youtube, never mp3`);
    assert.equal(loadCall.payload.allowAudioFallback, false, `Step ${i + 1} must forbid audio fallback`);
  }

  // Symmetrically, tapping "音频" must switch to audio-only and never play video
  hostCalls.length = 0;
  await app.applyFeedQuickSource('audio');
  assert.equal(app.feedPrefs.allowAudio, true);
  assert.equal(app.feedPrefs.allowVideo, false, 'Quick "音频" pill must disable allowVideo');
  assert.equal(app.preferYoutube, false);
  assert.ok(app.nowPlaying?.audioId, 'Current track must have an audioId');

  for (let i = 0; i < 12; i++) {
    hostCalls.length = 0;
    app.playback.positionSec = 1.5;
    await app.skipNext(true);
    assert.ok(app.nowPlaying?.audioId, `Audio step ${i + 1}: track ${app.nowPlaying?.id} must have audioId`);
    const loadCall = [...hostCalls].reverse().find((c) => c.action === 'player.load');
    assert.ok(loadCall, `Audio step ${i + 1}: expected player.load`);
    assert.equal(loadCall.payload.sourceKind, 'mp3', `Audio step ${i + 1} must play mp3, never youtube`);
    assert.equal(loadCall.payload.allowVideoFallback, false, `Audio step ${i + 1} must forbid video fallback`);
  }
});
