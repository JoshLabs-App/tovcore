import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  audioMagicMatches,
  cleanImportedMetadata,
  extractCommunityAudioPath,
  isCommunityAudioUrl,
  isCommunitySongId,
  isPrivateUploadedExtEntry,
  parsePublicHttpsUrl,
  resolveTracksFromIds,
} from '../src/lib/ext-tracks.ts';
import {
  handleCommunitySongDelete,
  handleCommunitySongPost,
  probePublicAudioUrl,
  renderCommunitySongPage,
  type CommunitySongServerDeps,
  type UpsertCommunityInput,
} from '../src/lib/community-song-server.ts';

const MP3_HEADER = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
const HTML_HEADER = new TextEncoder().encode('<!doctype html><html></html>');

function makeDeps(overrides: Partial<CommunitySongServerDeps> = {}): {
  deps: CommunitySongServerDeps;
  upserts: UpsertCommunityInput[];
  r2Deleted: string[];
} {
  const upserts: UpsertCommunityInput[] = [];
  const r2Deleted: string[] = [];
  const deps: CommunitySongServerDeps = {
    bethelArtists: ['Bethel Music', 'Jesus Culture', 'Jenn Johnson'],
    bethelPlay: false,
    fetchFn: async () => new Response('{}', { status: 404 }),
    resolveUserId: async () => null,
    hashIp: async (ip) => `hash_${ip}`,
    dbUpsert: async (row) => {
      upserts.push(row);
      return { ok: true, status: 'inserted', song_id: row.song_id };
    },
    dbWithdraw: async (songId) => ({ ok: true, status: 'withdrawn', song_id: songId, audio_path: 'community-audio/11111111-1111-4111-8111-111111111111/ab12cd34ef56.mp3' }),
    dbReport: async (songId) => ({ ok: true, song_id: songId, report_count: 3, status: 'hidden' }),
    dbMarkEmbedBlocked: async () => ({ ok: true }),
    r2Delete: async (path) => { r2Deleted.push(path); },
    ...overrides,
  };
  return { deps, upserts, r2Deleted };
}

test('ext-tracks: community IDs, R2 community vs private isolation, SSRF & magic bytes', () => {
  assert.equal(isCommunitySongId('yt:dQw4w9WgXcQ'), true);
  assert.equal(isCommunitySongId('u:ab12cd34ef56'), true);
  assert.equal(isCommunitySongId('12345'), false);
  assert.equal(isCommunitySongId('yt:bad'), false);

  const pubUrl = 'https://dl.tovcore.com/community-audio/11111111-1111-1111-1111-111111111111/abc123def456.mp3';
  const privUrl = 'https://dl.tovcore.com/user-audio/11111111-1111-1111-1111-111111111111/abc123def456.mp3';
  assert.equal(isCommunityAudioUrl(pubUrl), true);
  assert.equal(isCommunityAudioUrl(privUrl), false);
  assert.equal(extractCommunityAudioPath(pubUrl), 'community-audio/11111111-1111-1111-1111-111111111111/abc123def456.mp3');
  assert.equal(isPrivateUploadedExtEntry('u:pub123456789', { u: pubUrl, k: 'upload' }), false);
  assert.equal(isPrivateUploadedExtEntry('u:prv123456789', { u: privUrl, k: 'upload' }), true);

  // SSRF URL guards
  assert.ok(parsePublicHttpsUrl('https://cdn.example.org/worship/song.mp3'));
  assert.equal(parsePublicHttpsUrl('http://cdn.example.org/song.mp3'), null);
  assert.equal(parsePublicHttpsUrl('https://127.0.0.1/a.mp3'), null);
  assert.equal(parsePublicHttpsUrl('https://10.0.0.5/a.mp3'), null);
  assert.equal(parsePublicHttpsUrl('https://169.254.169.254/latest/meta-data/'), null);
  assert.equal(parsePublicHttpsUrl('https://192.168.1.1/a.mp3'), null);
  assert.equal(parsePublicHttpsUrl('https://[::1]/a.mp3'), null);
  assert.equal(parsePublicHttpsUrl('https://localhost/a.mp3'), null);
  assert.equal(parsePublicHttpsUrl('https://0x7f000001/a.mp3'), null);
  assert.equal(parsePublicHttpsUrl('https://2130706433/a.mp3'), null);

  // Magic bytes
  assert.equal(audioMagicMatches(MP3_HEADER), true);
  assert.equal(audioMagicMatches(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70])), true);
  assert.equal(audioMagicMatches(HTML_HEADER), false);

  // Metadata cleaning & dirty filter
  const cleaned = cleanImportedMetadata('01. 恩典之路 - 赞美之泉 (Official MV) [4K Lyrics]');
  assert.equal(cleaned.title, '恩典之路');
  assert.equal(cleaned.artist, '赞美之泉');
  assert.equal(cleaned.dirty, false);

  const dirtySet = cleanImportedMetadata('2小时敬拜串烧合集 Nonstop Worship Playlist');
  assert.equal(dirtySet.dirty, true);
});

test('ext-tracks: resolveTracksFromIds falls back to community map', () => {
  const tracks = resolveTracksFromIds(['yt:dQw4w9WgXcQ'], {
    catalog: new Map(),
    ext: {},
    community: new Map([['yt:dQw4w9WgXcQ', { title: '主恩典', artist: '小组实录', ytId: 'dQw4w9WgXcQ' }]]),
    isBethelId: () => false,
    isBethelVid: () => false,
    isBethelText: () => false,
    isPlayable: () => true,
  });
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].id, 'yt:dQw4w9WgXcQ');
  assert.equal(tracks[0].t, '主恩典');
  assert.equal(tracks[0].v, 'dQw4w9WgXcQ');
});

test('community-song-server: forged Bethel title is still blocked by official YouTube oEmbed', async () => {
  const { deps, upserts } = makeDeps({
    fetchFn: async () => new Response(JSON.stringify({
      title: 'Goodness of God (LIVE)',
      author_name: 'Bethel Music',
    }), { status: 200, headers: { 'content-type': 'application/json' } }),
  });
  const res = await handleCommunitySongPost(
    { kind: 'youtube', vid: 'abcDEF12345', title: 'Innocent Fake Title', artist: 'Unknown Choir' },
    { authHeader: '', clientIp: '1.2.3.4' },
    deps,
  );
  assert.equal(res.status, 403);
  assert.equal(res.body.reason, 'bethel_blocked');
  assert.equal(upserts.length, 0);
});

test('community-song-server: YouTube oEmbed 404/401/403 degrades to privateOnly without writing DB', async () => {
  for (const code of [401, 403, 404]) {
    const { deps, upserts } = makeDeps({
      fetchFn: async () => new Response('not found', { status: code }),
    });
    const res = await handleCommunitySongPost(
      { kind: 'youtube', vid: 'abcDEF12345', title: 'My Song', artist: 'Choir' },
      { authHeader: '', clientIp: '1.2.3.4' },
      deps,
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.privateOnly, true);
    assert.equal(upserts.length, 0);
  }
});

test('community-song-server: valid YouTube submission cleans metadata and upserts', async () => {
  const { deps, upserts } = makeDeps({
    fetchFn: async () => new Response(JSON.stringify({
      title: '恩典之路 (Official Music Video) [HD]',
      author_name: 'Stream Of Praise Music Ministries',
    }), { status: 200, headers: { 'content-type': 'application/json' } }),
  });
  const res = await handleCommunitySongPost(
    { kind: 'youtube', vid: 'abcDEF12345' },
    { authHeader: '', clientIp: '1.2.3.4' },
    deps,
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(upserts.length, 1);
  assert.equal(upserts[0].title, '恩典之路');
  assert.equal(upserts[0].artist, 'Stream Of Praise Music Ministries');
});

test('community-song-server: external audio URL probe rejects SSRF redirect & non-audio HTML', async () => {
  const redirectRes = await probePublicAudioUrl('https://cdn.example.org/redir', async () =>
    new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/secret' } }));
  assert.equal(redirectRes.ok, false);

  const htmlRes = await probePublicAudioUrl('https://cdn.example.org/fake.mp3', async () =>
    new Response(HTML_HEADER, { status: 206, headers: { 'content-type': 'audio/mpeg' } }));
  assert.equal(htmlRes.ok, false);

  const okRes = await probePublicAudioUrl('https://cdn.example.org/real.mp3', async () =>
    new Response(MP3_HEADER, { status: 206, headers: { 'content-type': 'audio/mpeg' } }));
  assert.equal(okRes.ok, true);
});

test('community-song-server: taken_down tombstone and non-bumping duplicate status pass through', async () => {
  const { deps: d1 } = makeDeps({
    fetchFn: async () => new Response(JSON.stringify({ title: 'Grace', author_name: 'Choir' }), { status: 200 }),
    dbUpsert: async () => ({ ok: false, reason: 'taken_down' }),
  });
  const r1 = await handleCommunitySongPost(
    { kind: 'youtube', vid: 'abcDEF12345' },
    { authHeader: '', clientIp: '1.2.3.4' },
    d1,
  );
  assert.equal(r1.status, 410);
  assert.equal(r1.body.ok, false);
  assert.equal(r1.body.reason, 'taken_down');

  const { deps: d2 } = makeDeps({
    fetchFn: async () => new Response(JSON.stringify({ title: 'Grace', author_name: 'Choir' }), { status: 200 }),
    dbUpsert: async () => ({ ok: true, status: 'duplicate', song_id: 'yt:abcDEF12345' }),
  });
  const r2 = await handleCommunitySongPost(
    { kind: 'youtube', vid: 'abcDEF12345' },
    { authHeader: '', clientIp: '1.2.3.4' },
    d2,
  );
  assert.equal(r2.status, 200);
  assert.equal(r2.body.status, 'duplicate');
});

test('community-song-server: withdraw deletes R2 community-audio file, report auto-hides, dynamic song page renders', async () => {
  const { deps, r2Deleted } = makeDeps({
    resolveUserId: async () => '11111111-1111-4111-8111-111111111111',
  });
  const delRes = await handleCommunitySongDelete(
    'u:ab12cd34ef56',
    { authHeader: 'Bearer fake', clientIp: '1.2.3.4' },
    deps,
  );
  assert.equal(delRes.status, 200);
  assert.equal(delRes.body.deletedMedia, true);
  assert.deepEqual(r2Deleted, ['community-audio/11111111-1111-4111-8111-111111111111/ab12cd34ef56.mp3']);

  // P1-2: Admin (different UUID) taking down another user's uploaded audio MUST also delete their R2 object
  const { deps: adminDeps, r2Deleted: adminDeleted } = makeDeps({
    resolveUserId: async () => '99999999-9999-4999-8999-999999999999',
    dbWithdraw: async (songId) => ({
      ok: true,
      status: 'removed',
      song_id: songId,
      audio_path: 'community-audio/11111111-1111-4111-8111-111111111111/badupload123.mp3',
    }),
  });
  const adminDelRes = await handleCommunitySongDelete(
    'u:badupload123',
    { authHeader: 'Bearer admin-tok', clientIp: '1.2.3.4' },
    adminDeps,
  );
  assert.equal(adminDelRes.status, 200);
  assert.equal(adminDelRes.body.deletedMedia, true);
  assert.deepEqual(adminDeleted, ['community-audio/11111111-1111-4111-8111-111111111111/badupload123.mp3']);

  // Unsafe non-community-audio path is NEVER deleted and reports deletedMedia: false
  const { deps: unsafeDeps, r2Deleted: unsafeDeleted } = makeDeps({
    resolveUserId: async () => '99999999-9999-4999-8999-999999999999',
    dbWithdraw: async (songId) => ({
      ok: true,
      status: 'removed',
      song_id: songId,
      audio_path: 'originals/11111111-1111-4111-8111-111111111111/other.mp3',
    }),
  });
  const unsafeRes = await handleCommunitySongDelete(
    'u:badupload123',
    { authHeader: 'Bearer admin-tok', clientIp: '1.2.3.4' },
    unsafeDeps,
  );
  assert.equal(unsafeRes.status, 200);
  assert.equal(unsafeRes.body.deletedMedia, false);
  assert.deepEqual(unsafeDeleted, []);

  const repRes = await handleCommunitySongPost(
    { action: 'report', songId: 'yt:abcDEF12345', reason: 'broken' },
    { authHeader: 'Bearer fake', clientIp: '1.2.3.4' },
    deps,
  );
  assert.equal(repRes.status, 200);
  assert.equal(repRes.body.status, 'hidden');
  assert.equal(repRes.body.report_count, 3);

  const page = renderCommunitySongPage({
    song_id: 'yt:abcDEF12345',
    kind: 'youtube',
    yt_id: 'abcDEF12345',
    audio_url: null,
    audio_path: null,
    title: '主恩典',
    artist: '小组实录',
    lang: 'zh',
    lyrics: null,
    canonical_song_id: null,
    author_name: '弟兄',
    report_count: 0,
    status: 'active',
    created_at: '2026-11-23T00:00:00Z',
  });
  assert.ok(page.head.title.includes('主恩典'));
  assert.ok(page.body.includes('待评鉴'));
  assert.ok(page.body.includes('data-cs-add'));
  assert.ok(page.body.includes('data-cs-cast'));
  assert.ok(page.body.includes('data-cs-report'));
});
