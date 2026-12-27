import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { SongView } from '../bundle/src/corpus.ts';
import type { PlaylistRecordV2 } from '../shared/protocol.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOT_INDEX_PATH = path.resolve(__dirname, '..', 'dist', 'corpus', 'hot-index.json');
const STYLES_CSS_PATH = path.resolve(__dirname, '..', 'bundle', 'styles.css');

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
              data: { platform: 'android', shellVersion: '2.1.8 (71)', nativeAudio: true },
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
const communitySubmissions: Array<Record<string, unknown>> = [];
const oembedFixtures: Record<string, { title: string; author_name: string }> = {
  ytGrpVid001: { title: '01. 奇异恩典 Amazing Grace (Official MV)', author_name: '恩典团契敬拜' },
  ytGrpVid002: { title: '02. 主我到你面前 [4K Live]', author_name: '生命河小组' },
  ytGrpVid003: { title: '03. 唯独基督 In Christ Alone (Lyric Video)', author_name: '圣诗诗班' },
  ytBethelV09: { title: 'Goodness of God (Live)', author_name: 'Bethel Music' },
};

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const u = String(input);
  if (u.includes('hot-index')) {
    return new Response(rawHotIndexStr, {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  if (u.includes('youtube.com/oembed')) {
    const parsedUrl = new URL(u);
    const targetYt = parsedUrl.searchParams.get('url') || '';
    const m = /[?&]v=([A-Za-z0-9_-]{11})/.exec(targetYt);
    const vid = m?.[1] || '';
    const hit = oembedFixtures[vid];
    if (hit) {
      return new Response(JSON.stringify(hit), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404 });
  }
  if (u.includes('/api/community-song') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
    communitySubmissions.push(body);
    const vid = String(body.vid || '');
    if (vid === 'ytBethelV09') {
      return new Response(JSON.stringify({ ok: false, reason: 'bethel_blocked' }), {
        status: 422,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        ok: true,
        song_id: `yt:${vid}`,
        status: 'active',
        title: body.title || oembedFixtures[vid]?.title || `曲目-${vid}`,
        artist: body.artist || oembedFixtures[vid]?.author_name || '敬拜团',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }
  if (u.includes('/api/community-song')) {
    return new Response(JSON.stringify({ ok: true, items: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  if (u.includes('/corpus/shards/') || u.includes('/lyrics/v1/')) {
    return new Response(JSON.stringify({ shard: 0, songs: {}, verses: {} }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const { TovCoreSpotifyV2 } = await import('../bundle/src/app.ts');

interface TestableApp {
  boot(): Promise<void>;
  store: {
    state: { playlists: Map<string, PlaylistRecordV2> };
    createOrUpdatePlaylist(name: string, songIds: string[]): Promise<{ ok: boolean; playlist?: PlaylistRecordV2 }>;
  };
  corpus: { getSongById(id: string, ext?: unknown): SongView | null };
  route: string;
  searchQuery: string;
  importModalOpen: boolean;
  importTargetPlaylistId: string | null;
  importNewPlaylistName: string;
  importInputText: string;
  tvCastModalOpen: boolean;
  tvCastTarget: { name: string; songIds: string[]; startIndex?: number } | null;
  viewingPlaylistId: string | null;
  viewingContextTitle: string;
  viewingContextSongs: SongView[];
  nowPlaying: SongView | null;
  contextQueue: SongView[];
  contextIsRadio: boolean;
  feedOpen: boolean;
  feedQueueOpen: boolean;
  feedVideoAspect: number;
  feedLandscapeLock: boolean;
  feedLandStyleOpen: boolean;
  preferYoutube: boolean;
  shuffleOn: boolean;
  playback: { playing: boolean; songId: string | null };
  defaultGroupPlaylistName(): string;
  openImportModal(targetPlaylistId?: string | null, prefillText?: string): void;
  handleSearchQueryOrImport(rawVal: string): boolean;
  skipNext(byUser: boolean): Promise<void>;
  openTvCastFromAction(act: 'open-tv-cast-context' | 'open-tv-cast-now'): void;
  submitImportLinks(opts: {
    rawLinks: string;
    playlistChoice?: string;
    playlistName?: string;
    customTitle?: string;
    customArtist?: string;
    mode?: 'play' | 'tv';
  }): Promise<{ ok: boolean; added: number; published: number; playlistId?: string }>;
  renderHomeStage(): string;
  renderSearchStage(): string;
  renderMobileLibraryStage(): string;
  renderFeedPlaylistPicker(cur: SongView): string;
  renderImportLinkModal(): string;
  renderImmersiveFeedOverlay(): string;
  renderImmersiveLandscapeOverlay(cur: SongView): string;
}

async function createApp(): Promise<TestableApp> {
  memStorage.clear();
  hostCalls.length = 0;
  communitySubmissions.length = 0;
  const app = new TovCoreSpotifyV2() as unknown as TestableApp;
  await app.boot();
  return app;
}

test('YouTube Group Setlist #1: Opening import modal from Home/Create/Library defaults to __new__ ("小组歌单 M/d") even when old playlists exist', async () => {
  const app = await createApp();
  const oldPl = await app.store.createOrUpdatePlaylist('上个月旧歌单', ['1001']);
  assert.ok(oldPl.playlist?.playlistId);

  app.openImportModal();
  assert.equal(app.importModalOpen, true);
  assert.equal(app.importTargetPlaylistId, '__new__', 'Must default to creating a new group setlist');
  assert.match(app.importNewPlaylistName, /^小组歌单 \d{1,2}\/\d{1,2}$/);

  const modalHtml = app.renderImportLinkModal();
  assert.ok(modalHtml.includes('粘贴链接添加到歌单'));
  assert.match(modalHtml, /<option value="__new__" selected>/);
  assert.ok(modalHtml.includes('加入并播放'));
  assert.ok(modalHtml.includes('加入并投电视'));

  // Opening from inside a specific playlist detail explicitly keeps that playlist selected
  app.openImportModal(oldPl.playlist!.playlistId);
  assert.equal(app.importTargetPlaylistId, oldPl.playlist!.playlistId);
  const existingModalHtml = app.renderImportLinkModal();
  assert.ok(existingModalHtml.includes('粘贴链接添加到「上个月旧歌单」'));
  assert.ok(existingModalHtml.includes('添加到歌单'));
});

test('YouTube Group Setlist #2: Pasting 3 YouTube URLs creates group setlist with 3 distinct titles, auto-publishes to community-song, and immediately plays from track 1', async () => {
  const app = await createApp();
  await app.store.createOrUpdatePlaylist('旧歌单不应被误追加', []);

  const groupChatLinks = [
    '今晚小组敬拜歌单：',
    '1) https://www.youtube.com/watch?v=ytGrpVid001',
    '2) https://youtu.be/ytGrpVid002',
    '3) https://www.youtube.com/watch?v=ytGrpVid003',
  ].join('\n');

  // Even if customTitle had leftover text, multi-link import MUST NOT overwrite all 3 songs with one title
  const res = await app.submitImportLinks({
    rawLinks: groupChatLinks,
    playlistChoice: '__new__',
    playlistName: '周五小组敬拜 11/23',
    customTitle: '误填的单曲名不应覆盖多首',
    mode: 'play',
  });

  assert.equal(res.ok, true);
  assert.equal(res.added, 3);
  assert.equal(res.published, 3);
  assert.ok(res.playlistId);

  // Verify 3 community-song auto-publish calls with distinct videos & distinct titles
  assert.equal(communitySubmissions.length, 3);
  assert.deepEqual(
    communitySubmissions.map((c) => c.vid),
    ['ytGrpVid001', 'ytGrpVid002', 'ytGrpVid003'],
  );
  const submittedTitles = new Set(communitySubmissions.map((c) => c.title));
  assert.equal(submittedTitles.size, 3, 'Each YouTube song must carry its own distinct title');
  assert.ok(!submittedTitles.has('误填的单曲名不应覆盖多首'));

  // Verify created playlist has 3 distinct titles
  const pl = app.store.state.playlists.get(res.playlistId!)!;
  assert.equal(pl.name, '周五小组敬拜 11/23');
  assert.deepEqual(pl.songIds, ['yt:ytGrpVid001', 'yt:ytGrpVid002', 'yt:ytGrpVid003']);
  assert.equal(pl.plan?.ext?.['yt:ytGrpVid001']?.t, '奇异恩典 Amazing Grace');
  assert.equal(pl.plan?.ext?.['yt:ytGrpVid002']?.t, '主我到你面前');
  assert.equal(pl.plan?.ext?.['yt:ytGrpVid003']?.t, '唯独基督 In Christ Alone');

  // Verify app navigated to playlist context and immediately started playing track 1 in widescreen video feed
  assert.equal(app.route, 'context');
  assert.equal(app.viewingPlaylistId, pl.playlistId);
  assert.equal(app.feedOpen, true);
  assert.equal(app.feedVideoAspect, 0);
  assert.equal(app.shuffleOn, false);
  assert.equal(app.nowPlaying?.id, 'yt:ytGrpVid001');
  assert.equal(app.playback.playing, true);
  assert.equal(app.contextQueue.length, 3);
});

test('YouTube Group Setlist #3: Search input paste auto-opens import modal & Bethel-only links never create 0-song empty playlist', async () => {
  const app = await createApp();

  // Normal search text returns false and stays in search
  assert.equal(app.handleSearchQueryOrImport('奇异恩典'), false);
  assert.equal(app.importModalOpen, false);

  // Pasting YouTube URLs into search box triggers import modal with __new__ and prefilled links
  const triggered = app.handleSearchQueryOrImport('https://youtu.be/ytGrpVid001\nhttps://youtu.be/ytGrpVid002');
  assert.equal(triggered, true);
  assert.equal(app.searchQuery, '');
  assert.equal(app.importModalOpen, true);
  assert.equal(app.importTargetPlaylistId, '__new__');
  assert.ok(app.importInputText.includes('ytGrpVid001'));

  // Bethel-blocked YouTube link must be rejected without creating an empty playlist
  const beforeCount = app.store.state.playlists.size;
  const blockedRes = await app.submitImportLinks({
    rawLinks: 'https://www.youtube.com/watch?v=ytBethelV09',
    playlistChoice: '__new__',
  });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.added, 0);
  assert.equal(app.store.state.playlists.size, beforeCount, 'Must NOT create 0-song empty playlist');
});

test('YouTube Group Setlist #4: Unified playlist UX (single create entry, in-playlist search & paste-link, global add-to-playlist picker)', async () => {
  const app = await createApp();
  const sampleSong = app.corpus.getSongById('16844')!;

  const homeHtml = app.renderHomeStage();
  const searchHtml = app.renderSearchStage();
  const libHtml = app.renderMobileLibraryStage();
  const createSheetHtml = (app as unknown as { renderCreateActionSheet: () => string }).renderCreateActionSheet();
  const feedPickerHtml = app.renderFeedPlaylistPicker(sampleSong);
  const modalHtml = app.renderImportLinkModal();
  const css = fs.readFileSync(STYLES_CSS_PATH, 'utf8');

  // Split "YouTube group setlist" & "Sunday worship set" entry points are removed
  assert.ok(!homeHtml.includes('贴 YouTube 链接 · 生成小组歌单'), 'Home banner must be removed');
  assert.ok(!searchHtml.includes('粘贴几个 YouTube 地址，一键生成小组歌单'), 'Search landing banner must be removed');
  assert.ok(!libHtml.includes('YouTube 小组歌单'), 'Library YouTube setlist pill must be removed');
  assert.ok(libHtml.includes('新建歌单'), 'Library header should offer unified New Playlist');
  assert.ok(!createSheetHtml.includes('主日敬拜流程歌单'), 'Create sheet must not split Sunday Worship Set');
  assert.ok(!createSheetHtml.includes('贴 YouTube 链接 · 生成小组歌单'), 'Create sheet must not split YouTube Group Setlist');
  assert.ok(createSheetHtml.includes('新建歌单'), 'Create sheet must provide unified New Playlist');
  assert.ok(!feedPickerHtml.includes('YouTube 歌单'), 'Playlist picker should not split YouTube Set');
  assert.ok(feedPickerHtml.includes('新建并加入'), 'Playlist picker should support creating and adding');

  // Inside a playlist, both Search & Add and Paste Link are available
  const created = await app.store.createOrUpdatePlaylist('测试统一歌单', []);
  assert.ok(created.playlist);
  app.viewingPlaylistId = created.playlist.playlistId;
  app.viewingContextTitle = created.playlist.name;
  app.viewingContextSongs = [];
  const ctxHtml = (app as unknown as { renderContextStage: () => string }).renderContextStage();
  assert.ok(ctxHtml.includes('搜索加歌'), 'Playlist view must offer Search & Add');
  assert.ok(ctxHtml.includes('粘贴链接'), 'Playlist view must offer Paste Link');
  assert.ok(ctxHtml.includes('id="pl-add-search-input"'), 'Empty playlist must show inline search input');

  // Searching inside a playlist returns real songs with one-tap add button
  (app as unknown as { playlistAddSearchQuery: string }).playlistAddSearchQuery = sampleSong.title.slice(0, 2);
  const plSearchHtml = (app as unknown as { renderPlaylistAddSearchResults: (id: string) => string }).renderPlaylistAddSearchResults(created.playlist.playlistId);
  assert.ok(plSearchHtml.includes('data-act="pl-toggle-song"'), 'In-playlist search must render add button');

  // Verify CSS & inline min-heights are >= 38px
  const checkMinHeights = (src: string, label: string) => {
    for (const m of src.matchAll(/min-height:\s*(\d+)px/g)) {
      const px = Number(m[1]);
      assert.ok(px >= 38, `${label} has min-height ${px}px < 38px`);
    }
  };
  checkMinHeights(homeHtml, 'Home stage');
  checkMinHeights(libHtml, 'Library stage');
  checkMinHeights(ctxHtml, 'Context stage');
  checkMinHeights(feedPickerHtml, 'Feed playlist picker');
  checkMinHeights(modalHtml, 'Import modal');
  assert.match(css, /\.im-action-pill\s*\{[^}]*min-height:\s*38px/);
});

test('YouTube Group Setlist #5: Group playback reuses 16:9 widescreen video feed player, exposes 1-tap landscape & Play-on-TV controls, and never leaks radio top-up tracks', async () => {
  const app = await createApp();
  // Simulate user previously stuck in 1:1 square aspect ratio
  app.feedVideoAspect = 1;

  const res = await app.submitImportLinks({
    rawLinks: [
      'https://www.youtube.com/watch?v=ytGrpVid001',
      'https://youtu.be/ytGrpVid002',
      'https://www.youtube.com/watch?v=ytGrpVid003',
    ].join('\n'),
    playlistChoice: '__new__',
    playlistName: '周日小组敬拜 11/24',
    mode: 'play',
  });

  assert.equal(res.ok, true);
  assert.equal(app.feedOpen, true, 'Group playback must directly open the widescreen video feed');
  assert.equal(app.feedVideoAspect, 0, 'Group playback must reset 1:1 square back to 16:9 widescreen');
  assert.equal(app.preferYoutube, true, 'Group playback must prefer YouTube video');
  assert.equal(app.contextIsRadio, false, 'Group playlist playback must NOT be marked as radio');

  // Swiping/advancing through playlist tracks must strictly stay in the 3-song group setlist without radio top-up
  await app.skipNext(true);
  assert.equal(app.nowPlaying?.id, 'yt:ytGrpVid002');
  assert.equal(app.contextIsRadio, false);
  assert.equal(app.contextQueue.length, 3, 'Must NEVER append random radio songs to group setlist');

  const feedHtml = app.renderImmersiveFeedOverlay();
  assert.ok(feedHtml.includes('im-group-bar'), 'Widescreen & TV action bar must render in group feed');
  assert.ok(feedHtml.includes('data-act="feed-enter-landscape"'), '1-tap landscape fullscreen button missing');
  assert.ok(feedHtml.includes('宽屏全屏'), 'Landscape fullscreen label missing');
  assert.ok(feedHtml.includes('data-act="open-tv-cast-now"'), 'Play-on-TV button missing');
  assert.ok(feedHtml.includes('播放到电视'), 'Play-on-TV label missing');
  assert.ok(feedHtml.includes('data-act="open-feed-queue"'), 'Queue switcher button missing');

  // Entering landscape widescreen shows only the TOV logo in top-right (no standalone TV or X buttons);
  // Play-on-TV (text-only, no icon) lives inside the TOV popover.
  app.feedLandscapeLock = true;
  const landHtml = app.renderImmersiveLandscapeOverlay(app.nowPlaying!);
  assert.ok(landHtml.includes('im-land-tov-logo'), 'Landscape top-right must render TOV brand logo');
  assert.ok(!landHtml.includes('data-act="feed-exit-landscape"'), 'Landscape top-right must NOT render X exit button');
  assert.ok(!landHtml.includes('data-act="open-tv-cast-now"'), 'Standalone TV button must be inside TOV popover, not top-right');

  app.feedLandStyleOpen = true;
  const landPopoverHtml = app.renderImmersiveLandscapeOverlay(app.nowPlaying!);
  assert.ok(landPopoverHtml.includes('data-act="open-tv-cast-now"'), 'TOV popover must expose Play-on-TV');
  assert.ok(
    landPopoverHtml.includes('class="im-land-chip im-land-tv-btn" data-act="open-tv-cast-now">播放到电视</button>'),
    'TOV popover Play-on-TV button must be plain text with no icon',
  );

  // Triggering Play-on-TV closes the TOV popover and casts the entire 3-song group setlist starting from current track (#2 -> index 1)
  app.openTvCastFromAction('open-tv-cast-now');
  assert.equal(app.feedLandStyleOpen, false, 'Opening TV cast must close TOV popover');
  assert.equal(app.tvCastModalOpen, true);
  assert.deepEqual(app.tvCastTarget?.songIds, ['yt:ytGrpVid001', 'yt:ytGrpVid002', 'yt:ytGrpVid003']);
  assert.equal(app.tvCastTarget?.startIndex, 1);

  // Apple TV / Big-Screen Stage card is exposed inside TV Cast modal and enters full-screen Scripture + lyrics stage
  const castModalHtml = (app as unknown as { renderTvCastModal: () => string }).renderTvCastModal();
  assert.ok(castModalHtml.includes('data-act="enter-v2-tv-stage"'), 'Apple TV big-screen stage action missing');
  assert.ok(castModalHtml.includes('data-act="prompt-v2-airplay"'), 'AirPlay action missing');
  await (app as unknown as { enterV2TvStageFromCast: () => Promise<void> }).enterV2TvStageFromCast();
  assert.equal(app.tvCastModalOpen, false, 'Entering TV stage must close TV cast modal');
  assert.equal(app.feedLandscapeLock, true, 'Entering TV stage must lock big-screen landscape overlay');
});
