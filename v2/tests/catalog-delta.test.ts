import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CorpusEngine } from '../bundle/src/corpus.ts';
import { SongFlags, type CatalogDeltaV2, type HotIndexV2 } from '../shared/protocol.ts';

function makeBaseHotIndex(): HotIndexV2 {
  return {
    schemaVersion: 2,
    generatedAt: '2026-11-01T00:00:00Z',
    bethelPlay: false,
    dicts: {
      artists: ['赞美之泉', 'CityAlight'],
      artistsEn: ['Stream of Praise', 'CityAlight'],
      channels: ['StreamOfPraise'],
      themes: [],
      scenes: [],
      books: [],
      styles: [],
      focus: [],
    },
    popularArtistIdxs: [0, 1],
    aliases: {},
    added: {
      '1001': '2026-10-20',
    },
    rows: [
      ['1001', '恩典之路', 'The Path of Grace', 0, 88, SongFlags.LANG_ZH | SongFlags.HAS_EVAL, '1001', '', -1, [], [], ''],
    ],
  };
}

test('CorpusEngine.mergeCatalogDelta merges OTA new songs, verses, 1:1 Zanmei/YT interleaving, and community cap/dedup', async () => {
  const engine = new CorpusEngine();
  engine.attachHotIndex(makeBaseHotIndex());

  // 注入 4 首社区提交（含同名同音乐人重复项），验证最新收录最多取 2 首社区歌且同名去重
  engine.setCommunitySongs([
    { song_id: 'yt:commSong001', title: 'O Great God', artist: 'VHF', lang: 'en', kind: 'youtube', yt_id: 'commSong001', status: 'active', report_count: 0, audio_url: null, audio_path: null, lyrics: '', canonical_song_id: null, author_name: null, created_at: '2026-11-25T04:00:00Z' },
    { song_id: 'yt:commDup0002', title: 'O Great God', artist: 'VHF', lang: 'en', kind: 'youtube', yt_id: 'commDup0002', status: 'active', report_count: 0, audio_url: null, audio_path: null, lyrics: '', canonical_song_id: null, author_name: null, created_at: '2026-11-25T03:50:00Z' },
    { song_id: 'yt:commSong003', title: 'Be Thou My Vision', artist: 'Ascend', lang: 'en', kind: 'youtube', yt_id: 'commSong003', status: 'active', report_count: 0, audio_url: null, audio_path: null, lyrics: '', canonical_song_id: null, author_name: null, created_at: '2026-11-25T03:40:00Z' },
    { song_id: 'yt:commSong004', title: 'Third Community Song', artist: 'Choir', lang: 'en', kind: 'youtube', yt_id: 'commSong004', status: 'active', report_count: 0, audio_url: null, audio_path: null, lyrics: '', canonical_song_id: null, author_name: null, created_at: '2026-11-25T03:30:00Z' },
  ]);

  const delta: CatalogDeltaV2 = {
    schemaVersion: 2,
    generatedAt: '2026-11-25T00:00:00Z',
    since: '2026-11-01',
    dicts: {
      artists: ['CityAlight', '爱的印记音乐事工', '盛晓玫'],
      artistsEn: ['CityAlight', '', ' Amy Sand'],
      channels: ['CityAlight'],
    },
    aliases: { '54792': '54793' },
    added: {
      'yt-zhSongVid01': '2026-11-25',
      'yt-enSongVid02': '2026-11-25',
      '54793': '2026-11-25',
      '54800': '2026-11-25',
      '54799': '2026-11-25',
    },
    rows: [
      ['yt-zhSongVid01', '唯独圣洁的神', '', 0, -1, SongFlags.LANG_ZH, '', 'zhSongVid01', 0, [], [], ''],
      ['yt-enSongVid02', 'Alleluia', '', 0, -1, SongFlags.LANG_EN, '', 'enSongVid02', 0, [], [], ''],
      ['54793', '这些从秦国来', '', 1, -1, SongFlags.LANG_ZH, '54793', '', -1, [], [], ''],
      ['54800', '幸福', '', 2, -1, SongFlags.LANG_ZH, '54800', '', -1, [], [], ''],
      // 无音频无视频死链：getNewlyAddedSongs 必须拦截不展示
      ['54799', '无声死链测试', '', 1, -1, SongFlags.LANG_ZH, '', '', -1, [], [], ''],
    ],
    details: {
      'yt-zhSongVid01': { meta: { lyricist: 'Jonny Robinson', year: '2026' } },
      '54793': { meta: { scripture: ['以赛亚书 49:12'] } },
    },
    verses: {
      '以赛亚书 49:12': { ref: '以赛亚书 49:12', slug: 'isa-49', zh: [['12', '看哪，这些从远方来；这些从北方、从西方来；这些从秦国来。']], en: [['12', 'Behold, these shall come from far...']] },
    },
  };

  const merged = engine.mergeCatalogDelta(delta);
  assert.equal(merged, 5);
  assert.equal(engine.resolveId('54792'), '54793');

  // 搜索立即可命中 OTA 合并的新歌与新音乐人
  const searchHit = engine.querySongs({ q: '这些从秦国来' });
  assert.equal(searchHit.items.length, 1);
  assert.equal(searchHit.items[0]!.artist, '爱的印记音乐事工');
  assert.equal(searchHit.items[0]!.hasEval, false);
  assert.equal(searchHit.items[0]!.score, null);

  // 最新收录（全部）：社区提交最多 2 首且同名去重，同日内爱赞美华语歌与官方频道 yt-* 1:1 穿插，死链 54799 排除
  const allNew = engine.getNewlyAddedSongs({ ratedOnly: false, limit: 10 });
  assert.deepEqual(
    allNew.map((s) => s.id),
    ['yt:commSong001', 'yt:commSong003', '54793', 'yt-zhSongVid01', '54800', 'yt-enSongVid02', '1001'],
  );

  // 最新收录（只看已评鉴）：未评鉴新歌隐藏，仅展示已评鉴的 1001
  const ratedNew = engine.getNewlyAddedSongs({ ratedOnly: true, limit: 10 });
  assert.deepEqual(
    ratedNew.map((s) => s.id),
    ['1001'],
  );

  // 内联详情（0-RTT）：同时可读出新歌 meta 与经文正文 verses！
  const shard = await engine.loadSongDetailShard('54792');
  assert.deepEqual(shard.songs['54793']?.meta?.scripture, ['以赛亚书 49:12']);
  assert.equal(shard.verses['以赛亚书 49:12']?.zh?.[0]?.[1], '看哪，这些从远方来；这些从北方、从西方来；这些从秦国来。');

  // 幂等重复合并返回 0，不重复插入行
  assert.equal(engine.mergeCatalogDelta(delta), 0);
});
