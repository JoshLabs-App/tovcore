import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fnv1aBucket,
  signAnonToken,
  verifyAnonToken,
  emptyProfile,
  mergeTwoProfiles,
  applySyncPayload,
  buildRecommendationShelves,
} from '../../workers/tovcore-reco/src/core.js';

const MOCK_STARTER = {
  v: 2,
  themes: {
    zh: { cross: '十字架', grace: '恩典', praise: '赞美' },
    en: { cross: 'The Cross', grace: 'Grace', praise: 'Praise' },
  },
  clusters: {
    zh_modern_praise: {
      id: 'zh_modern_praise',
      lang: 'zh',
      zh: '华语现代敬拜与颂赞',
      en: 'Mandarin Modern Worship',
      descZh: '现代敬拜团高分诗歌',
      descEn: 'Contemporary Mandarin worship',
      color: '#5b46a8',
      songs: [
        { id: 't03', t: '宝贵十架', te: 'Precious Cross', a: '赞美之泉', l: 'zh', th: 8.8, tp: 's', cl: 'zh_modern_praise', tm: ['cross', 'grace'] },
        { id: 'z101', t: '荣耀的呼召', te: 'Glorious Calling', a: '赞美之泉', l: 'zh', th: 8.4, tp: 'f', cl: 'zh_modern_praise', tm: ['praise'] },
        { id: 'z102', t: '恢复敬拜', te: 'Restore Worship', a: '约书亚乐团', l: 'zh', th: 8.2, tp: 'f', cl: 'zh_modern_praise', tm: ['praise'] },
        { id: 'z103', t: '主居首位', te: 'Christ Be First', a: '生命河灵粮堂', l: 'zh', th: 8.6, tp: 'f', cl: 'zh_modern_praise', tm: ['praise'] },
      ],
    },
    zh_scripture_psalm: {
      id: 'zh_scripture_psalm',
      lang: 'zh',
      zh: '诗篇经文与生命见证',
      en: 'Psalms & Scripture Songs',
      descZh: '紧扣圣经章节',
      descEn: 'Scripture-rooted psalms',
      color: '#2c7a5b',
      songs: [
        { id: 'z201', t: '耶和华是我的牧者', te: 'The Lord Is My Shepherd', a: '小羊诗歌', l: 'zh', th: 9.0, tp: 's', cl: 'zh_scripture_psalm', rz: ['诗篇 23'] },
        { id: 'z202', t: '诗篇二十三篇', te: 'Psalm 23', a: '泥土音乐', l: 'zh', th: 8.6, tp: 's', cl: 'zh_scripture_psalm', rz: ['诗篇 23'] },
      ],
    },
    zh_quiet_devotion: {
      id: 'zh_quiet_devotion',
      lang: 'zh',
      zh: '十架恩典与安静灵修',
      en: 'Cross, Grace & Quiet Devotion',
      descZh: '安静慢歌',
      descEn: 'Reflective slow songs',
      color: '#7c4d3a',
      songs: [
        { id: 'z301', t: '客西马尼', te: 'Gethsemane', a: '小羊诗歌', l: 'zh', th: 9.4, tp: 's', cl: 'zh_quiet_devotion', tm: ['cross'], rz: ['马太福音 26'] },
      ],
    },
    zh_hymn_classic: {
      id: 'zh_hymn_classic',
      lang: 'zh',
      zh: '经典圣诗与教义颂赞',
      en: 'Classic Chinese Hymns',
      descZh: '传统圣诗',
      descEn: 'Traditional hymns',
      color: '#2b5b84',
      songs: [
        { id: 't01', t: '圣哉三一歌', te: 'Holy Holy Holy', a: '传统圣诗', l: 'zh', th: 9.0, tp: 'f', cl: 'zh_hymn_classic' },
        { id: 't02', t: '奇异恩典', te: 'Amazing Grace', a: '传统圣诗', l: 'zh', th: 9.0, tp: 's', cl: 'zh_hymn_classic' },
      ],
    },
  },
  contexts: {
    zh: {
      morning: [
        { id: 'z201', t: '耶和华是我的牧者', te: 'The Lord Is My Shepherd', a: '小羊诗歌', l: 'zh', th: 9.0, tp: 's', cl: 'zh_scripture_psalm', rz: ['诗篇 23'] },
        { id: 't02', t: '奇异恩典', te: 'Amazing Grace', a: '传统圣诗', l: 'zh', th: 9.0, tp: 's', cl: 'zh_hymn_classic' },
        { id: 'z301', t: '客西马尼', te: 'Gethsemane', a: '小羊诗歌', l: 'zh', th: 9.4, tp: 's', cl: 'zh_quiet_devotion' },
      ],
      evening: [
        { id: 'z301', t: '客西马尼', te: 'Gethsemane', a: '小羊诗歌', l: 'zh', th: 9.4, tp: 's', cl: 'zh_quiet_devotion' },
      ],
      sunday: [
        { id: 't01', t: '圣哉三一歌', te: 'Holy Holy Holy', a: '传统圣诗', l: 'zh', th: 9.0, tp: 'f', cl: 'zh_hymn_classic' },
      ],
      deep_gems: [
        { id: 'z301', t: '客西马尼', te: 'Gethsemane', a: '小羊诗歌', l: 'zh', th: 9.4, tp: 's', cl: 'zh_quiet_devotion', rz: ['马太福音 26'] },
        { id: 'z202', t: '诗篇二十三篇', te: 'Psalm 23', a: '泥土音乐', l: 'zh', th: 8.6, tp: 's', cl: 'zh_scripture_psalm', rz: ['诗篇 23'] },
      ],
    },
  },
};

function createMockEnv() {
  const buckets: Record<string, Record<string, unknown>> = {};
  const allSongs = [
    ...MOCK_STARTER.clusters.zh_modern_praise.songs,
    ...MOCK_STARTER.clusters.zh_scripture_psalm.songs,
    ...MOCK_STARTER.clusters.zh_quiet_devotion.songs,
    ...MOCK_STARTER.clusters.zh_hymn_classic.songs,
  ];
  for (const s of allSongs) {
    const b = fnv1aBucket(s.id);
    buckets[b] ??= {};
    buckets[b][s.id] = {
      c: s,
      s: allSongs
        .filter((x) => x.id !== s.id)
        .slice(0, 4)
        .map((x) => [x.id, 3.8, '同引经文 诗篇 23', 'Shares Scripture Psalm 23']),
      n: allSongs
        .filter((x) => x.id !== s.id)
        .slice(0, 3)
        .map((x) => [x.id, 4.1, '敬拜流向自然衔接', 'Smooth worship transition']),
    };
  }
  return {
    ACTOR_HMAC_SECRET: 'unit-test-hmac-secret',
    MEDIA: {
      async get(key: string) {
        if (key === 'reco/starter-pools-v2.json') {
          return { async json() { return MOCK_STARTER; } };
        }
        const m = /^reco\/sim-v2\/([0-9a-f]{2})\.json$/.exec(key);
        if (m) {
          return { async json() { return buckets[m[1]] || {}; } };
        }
        return null;
      },
    },
  };
}

test('fnv1aBucket deterministically maps song IDs to 64 hex buckets', () => {
  const b = fnv1aBucket('t03');
  assert.match(b, /^[0-9a-f]{2}$/);
  assert.equal(fnv1aBucket('t03'), b);
  assert.ok(parseInt(b, 16) >= 0 && parseInt(b, 16) < 64);
});

test('signAnonToken issues verifiable HMAC tokens and rejects tampering', async () => {
  const env = createMockEnv();
  const tok = await signAnonToken('device-abc-123', env);
  assert.ok(tok.startsWith('anon:device-abc-123.'));
  assert.equal(await verifyAnonToken(tok, env), 'anon:device-abc-123');
  assert.equal(await verifyAnonToken(tok + 'tamper', env), null);
  assert.equal(await verifyAnonToken('anon:other-device.' + tok.split('.')[1], env), null);
});

interface TestProfile {
  v: number;
  recent: { id: string; t: string; a: string; at: number }[];
  clearRecentAt: number;
  searches: string[];
  clearSearchesAt: number;
  stats: Record<string, number[]>;
  weights: Record<string, number>;
  clusters: unknown[];
  weekly: unknown;
  shelfStats: Record<string, number[]>;
  seenEvents: string[];
  updatedAt: number;
}

test('mergeTwoProfiles merges recent history, respects clearRecentAt tombstone, and combines stats', () => {
  const acct = emptyProfile() as TestProfile;
  acct.recent = [{ id: 't01', t: '圣哉三一歌', a: '传统圣诗', at: 1000 }];
  acct.clearRecentAt = 1500;
  acct.stats = { t01: [1, 1, 0, 0, 0, 1, 0, 1000] };

  const anon = emptyProfile() as TestProfile;
  anon.recent = [
    { id: 't02', t: '奇异恩典', a: '传统圣诗', at: 1200 }, // before clearRecentAt=1500 -> must be filtered out!
    { id: 't03', t: '宝贵十架', a: '赞美之泉', at: 2000 }, // after clearRecentAt=1500 -> must be kept!
  ];
  anon.searches = ['宝贵十架', '诗篇 23'];
  anon.stats = { t03: [2, 2, 1, 0, 0, 1, 1, 2000] };

  const merged = mergeTwoProfiles(acct, anon) as TestProfile;
  assert.deepEqual(merged.recent.map((x) => x.id), ['t03']);
  assert.deepEqual(merged.searches, ['宝贵十架', '诗篇 23']);
  assert.equal(merged.stats.t01[5], 1);
  assert.equal(merged.stats.t03[2], 1);
});

test('applySyncPayload deduplicates events and builds multi-cluster Spotify shelves & setlist flow', async () => {
  const env = createMockEnv();
  const profile = emptyProfile() as TestProfile;

  await applySyncPayload(
    profile,
    {
      recent: [{ id: 't03', t: '宝贵十架', a: '赞美之泉', at: 5000 }],
      searches: ['赞美之泉'],
      saved: ['t03'],
      playlists: [{ id: 'pl-1', songs: ['t03', 'z201'] }],
      events: [
        { id: 'ev-1', type: 'PLAY_COMPLETE', songId: 't03', at: 5000 },
        { id: 'ev-1', type: 'PLAY_COMPLETE', songId: 't03', at: 5000 }, // duplicate eventId must be ignored
        { id: 'ev-2', type: 'REPLAY', songId: 't03', at: 5100 },
      ],
    },
    env,
  );

  // ev-1 should only be counted once
  assert.equal(profile.stats.t03[1], 1);
  assert.equal(profile.stats.t03[2], 1);
  assert.equal(profile.stats.t03[5], 1);
  assert.equal(profile.stats.t03[6], 1);

  const reco = (await buildRecommendationShelves(profile, env, {
    lang: 'zh',
    hour: 8,
    day: 1,
    setlist: ['t03'],
  })) as {
    dailyMixes: { tracks: { id: string }[] }[];
    discoverWeekly: { tracks: { id: string }[] };
    shelves: { id: string; titleZh: string; tracks: { id: string }[] }[];
    setlistFlow: { id: string }[];
  };

  assert.equal(reco.dailyMixes.length, 3);
  assert.ok(reco.discoverWeekly.tracks.length > 0);
  // Discover Weekly must exclude already-heard songs (t03, z201)
  assert.equal(reco.discoverWeekly.tracks.some((x) => x.id === 't03'), false);
  // Seeded shelf ("Because you listened to 宝贵十架") must be present
  const seeded = reco.shelves.find((s) => s.id === 'because_you_played');
  assert.ok(seeded);
  assert.match(seeded.titleZh, /宝贵十架/);
  // Setlist flow must recommend next songs after t03
  assert.ok(reco.setlistFlow.length > 0);
  assert.equal(reco.setlistFlow.some((x) => x.id === 't03'), false);
});
