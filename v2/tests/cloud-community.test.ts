import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanImportedMetadata, parseImportInput } from '../../web/src/lib/ext-tracks.ts';
import {
  CloudSessionManager,
  fetchCommunitySongsV2,
  isLocallyBethelBlocked,
  parseStoredSession,
  serializeSession,
  type CloudSessionV2,
} from '../bundle/src/cloud-sync.ts';
import { CorpusEngine } from '../bundle/src/corpus.ts';
import { buildTvCastPayload } from '../bundle/src/tv-cast.ts';
import { SongFlags, type HotIndexV2 } from '../shared/protocol.ts';

test('CloudSessionManager: single-flight JWT refresh mutex deduplicates concurrent refreshes', async () => {
  let refreshCalls = 0;
  let lastUrl = '';
  const mockFetch = (async (url: string | URL) => {
    refreshCalls++;
    lastUrl = String(url);
    await new Promise((r) => setTimeout(r, 25));
    return new Response(
      JSON.stringify({
        ok: true,
        access_token: 'new-es256-access-token',
        refresh_token: 'rotated-refresh-token',
        expires_in: 3600,
        user: { id: '11111111-2222-3333-4444-555555555555', email: 'test@tovcore.com' },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const updates: Array<CloudSessionV2 | null> = [];
  const mgr = new CloudSessionManager({
    fetchImpl: mockFetch,
    apiBase: 'https://tovcore.com',
    onSessionUpdated: (s) => {
      updates.push(s);
    },
  });
  mgr.setSession({
    accessToken: 'expiring-token-123456',
    refreshToken: 'old-refresh-token',
    expiresAtMs: Date.now() - 1000,
    userId: '11111111-2222-3333-4444-555555555555',
    email: 'test@tovcore.com',
    displayName: 'Tester',
  });

  const results = await Promise.all([
    mgr.ensureValidSession(),
    mgr.ensureValidSession(),
    mgr.ensureValidSession(),
    mgr.ensureValidSession(),
    mgr.ensureValidSession(),
  ]);

  assert.equal(refreshCalls, 1, 'Concurrent calls must share ONE refresh request');
  assert.equal(lastUrl, 'https://tovcore.com/api/auth/refresh');
  for (const r of results) {
    assert.equal(r?.accessToken, 'new-es256-access-token');
    assert.equal(r?.refreshToken, 'rotated-refresh-token');
  }
  assert.equal(updates.length, 1);
  const roundTrip = parseStoredSession(serializeSession(results[0]!));
  assert.equal(roundTrip?.accessToken, 'new-es256-access-token');
});

test('v2/bundle shares web/src/lib/ext-tracks.ts, aligns PlaylistExtEntryV2.lyr, and preserves TV cast ext', () => {
  const parsed = parseImportInput('https://youtu.be/dQw4w9WgXcQ\nhttps://cdn.example.org/song.mp3');
  assert.equal(parsed.items.length, 2);
  const cleaned = cleanImportedMetadata('02. 奇异恩典 (Official MV) [4K]');
  assert.equal(cleaned.title, '奇异恩典');

  const json = buildTvCastPayload({
    name: '主日选歌单',
    songIds: ['yt:dQw4w9WgXcQ', 'u:ab12cd34ef56'],
    plan: {
      ext: {
        'yt:dQw4w9WgXcQ': { t: '主恩典', a: '小组实录', v: 'dQw4w9WgXcQ', lyr: '主恩典够我用', k: 'yt' },
        'u:ab12cd34ef56': { t: '音频直链', u: 'https://cdn.example.org/song.mp3', k: 'audio' },
      },
    },
  });
  const payload = JSON.parse(json) as {
    ids: string[];
    vids: Record<string, string>;
    ext: Record<string, { t: string; lyr?: string }>;
  };
  assert.deepEqual(payload.ids, ['yt:dQw4w9WgXcQ', 'u:ab12cd34ef56']);
  assert.equal(payload.vids['yt:dQw4w9WgXcQ'], 'dQw4w9WgXcQ');
  assert.equal(payload.ext['yt:dQw4w9WgXcQ']?.lyr, '主恩典够我用');
  assert.equal(payload.ext['u:ab12cd34ef56']?.t, '音频直链');
});

test('isLocallyBethelBlocked blocks Bethel-circle tracks locally before API or offline add', () => {
  assert.equal(isLocallyBethelBlocked(['Goodness of God', 'Bethel Music'], false), true);
  assert.equal(isLocallyBethelBlocked(['伯特利敬拜', ''], false), true);
  assert.equal(isLocallyBethelBlocked(['Gratitude', 'Brandon Lake'], false), true);
  assert.equal(isLocallyBethelBlocked(['奇异恩典', '赞美之泉'], false), false);
  assert.equal(isLocallyBethelBlocked(['Goodness of God', 'Bethel Music'], true), false);
});

test('CorpusEngine & fetchCommunitySongsV2: unified 5-state enum (active only) and lyr field alignment', async () => {
  const mockFetch = (async () =>
    new Response(
      JSON.stringify({
        ok: true,
        items: [
          {
            song_id: 'yt:newVideo1234',
            kind: 'youtube',
            yt_id: 'newVideo1234',
            audio_url: null,
            audio_path: null,
            title: '新收录诗歌',
            artist: '团契敬拜',
            lang: 'zh',
            lyrics: '主是我力量',
            canonical_song_id: null,
            author_name: '弟兄',
            report_count: 0,
            status: 'active',
            created_at: '2026-11-23T00:00:00Z',
          },
          {
            song_id: 'yt:hiddenVid123',
            kind: 'youtube',
            yt_id: 'hiddenVid123',
            audio_url: null,
            audio_path: null,
            title: '被隐藏曲目',
            artist: '测试',
            lang: 'zh',
            lyrics: '',
            canonical_song_id: null,
            author_name: null,
            report_count: 3,
            status: 'hidden',
            created_at: '2026-11-23T00:00:00Z',
          },
          {
            song_id: 'yt:withdrawn123',
            kind: 'youtube',
            yt_id: 'withdrawn123',
            audio_url: null,
            audio_path: null,
            title: '已撤回曲目',
            artist: '测试',
            lang: 'zh',
            lyrics: '',
            canonical_song_id: null,
            author_name: null,
            report_count: 0,
            status: 'withdrawn',
            created_at: '2026-11-23T00:00:00Z',
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as unknown as typeof fetch;

  const rows = await fetchCommunitySongsV2(50, mockFetch, 'https://tovcore.com');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.song_id, 'yt:newVideo1234');

  const corpus = new CorpusEngine();
  const mockIndex: HotIndexV2 = {
    schemaVersion: 2,
    generatedAt: '2026-11-23T00:00:00Z',
    bethelPlay: false,
    dicts: {
      artists: ['赞美之泉'],
      artistsEn: ['Stream of Praise'],
      themes: [],
      scenes: [],
      books: [],
      channels: [],
      styles: [],
      focus: [],
    },
    popularArtistIdxs: [0],
    aliases: {},
    rows: [
      ['1001', '恩典之路', 'Path of Grace', 0, 92, SongFlags.HAS_EVAL, 'a1001', 'existingVid1', -1, [], [], ''],
    ],
  };
  corpus.attachHotIndex(mockIndex);
  assert.equal(corpus.findSongIdByYoutubeId('existingVid1'), '1001');
  assert.equal(corpus.findSongIdByYoutubeId('unknownVid11'), null);

  corpus.setCommunitySongs(rows);
  const hit = corpus.querySongs({ q: '新收录', limit: 10 });
  assert.equal(hit.items.length, 1);
  assert.equal(hit.items[0]?.id, 'yt:newVideo1234');
  assert.equal(hit.items[0]?.isCommunity, true);
  assert.equal(hit.items[0]?.score, null);

  const extSong = corpus.getSongById('u:custom123456', {
    'u:custom123456': {
      t: '本地录制',
      a: '诗班',
      u: 'https://dl.tovcore.com/community-audio/11111111-1111-1111-1111-111111111111/abc123def456.mp3',
      lyr: '第一段主歌歌词',
      k: 'upload',
    },
  });
  assert.equal(extSong?.title, '本地录制');
  assert.equal(extSong?.lyricsText, '第一段主歌歌词');
  assert.equal(
    extSong?.externalAudioUrl,
    'https://dl.tovcore.com/community-audio/11111111-1111-1111-1111-111111111111/abc123def456.mp3',
  );
});
