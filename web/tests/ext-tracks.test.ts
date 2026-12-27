import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import ts from 'typescript';
import * as extTracks from '../src/lib/ext-tracks.ts';
import {
  EXT_TOTAL_MAX_BYTES,
  PLAN_TOTAL_MAX_BYTES,
  cleanExtMap,
  extractUploadedMediaPath,
  hasPrivateUploadedAudio,
  utf8ByteLen,
  defaultTitleFromAudioUrl,
  extractYoutubeVid,
  isCustomTrackId,
  isDirectAudioUrl,
  isOriginalId,
  isSafeHttpUrl,
  isUrlExtId,
  isYtExtId,
  makeUrlTrackId,
  matchesBethelKeywords,
  parseImportInput,
  resolveTracksFromIds,
} from '../src/lib/ext-tracks.ts';

const here = dirname(fileURLToPath(import.meta.url));
const bethelJson = JSON.parse(readFileSync(resolve(here, '../../data/bethel.json'), 'utf8')) as {
  artists: Record<string, unknown>;
  songs: Record<string, number>;
};
const bethelArtists = Object.keys(bethelJson.artists);

function loadScript(relPath: string, deps: Record<string, unknown>) {
  const code = ts.transpileModule(readFileSync(resolve(here, relPath), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports: Record<string, any> = {};
  runInContext(
    code,
    createContext({
      exports,
      require: (name: string) => {
        if (!(name in deps)) throw new Error('Unexpected dependency ' + name);
        return deps[name];
      },
      console: { warn() {} },
      crypto,
      performance,
      setTimeout,
      clearTimeout,
    }),
  );
  return exports;
}

test('ID helpers distinguish yt:, u:, o- and catalog IDs accurately', () => {
  assert.equal(isYtExtId('yt:dQw4w9WgXcQ'), true);
  assert.equal(isYtExtId('yt:short'), false);
  assert.equal(isUrlExtId('u:abc123def4'), true);
  assert.equal(isUrlExtId('u:a'), false);
  assert.equal(isOriginalId('o-ab12cd'), true);
  assert.equal(isOriginalId('o-AB12CD'), false);
  assert.equal(isCustomTrackId('yt:dQw4w9WgXcQ'), true);
  assert.equal(isCustomTrackId('u:abc123def4'), true);
  assert.equal(isCustomTrackId('o-ab12cd'), true);
  assert.equal(isCustomTrackId('1024'), false);
});

test('extractYoutubeVid handles watch, youtu.be, shorts, music, embed, live and rejects playlist-only', () => {
  assert.equal(extractYoutubeVid('https://youtu.be/dQw4w9WgXcQ?si=xyz'), 'dQw4w9WgXcQ');
  assert.equal(extractYoutubeVid('https://www.youtube.com/watch?v=abcDEF123_-&t=42s'), 'abcDEF123_-');
  assert.equal(extractYoutubeVid('https://m.youtube.com/shorts/12345678901?feature=share'), '12345678901');
  assert.equal(extractYoutubeVid('https://music.youtube.com/watch?v=ZzYyXx12345'), 'ZzYyXx12345');
  assert.equal(extractYoutubeVid('https://www.youtube.com/live/LiveId12345'), 'LiveId12345');
  assert.equal(extractYoutubeVid('https://www.youtube.com/playlist?list=PL1234567890'), null);
});

test('parseImportInput extracts mixed WeChat chat text with YouTube + direct audio URLs (with query params), deduplicates and strips punctuation', () => {
  const wechatMsg = [
    '主日小组选歌单：',
    '1. 敬拜开场 https://youtu.be/dQw4w9WgXcQ，大家先听听！',
    '2. 重复贴一遍 https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s',
    '3. 第二首 https://m.youtube.com/shorts/AbCdEf12345）',
    '4. 伴奏音频（带签名参数）：https://cdn.church.org/audio/%E5%A5%87%E5%BC%82%E6%81%A9%E5%85%B8_v2.m4a?token=secret123&exp=99999。',
    '5. 明文 http 音频：http://files.example.com/song/grace.mp3',
    '6. 整张播放列表：https://www.youtube.com/playlist?list=PLabcdef123456',
  ].join('\n');

  const res = parseImportInput(wechatMsg);
  assert.equal(res.items.length, 4);
  assert.equal(res.duplicates, 1);
  assert.equal(res.playlistLinks.length, 1);
  assert.equal(res.rejected.length, 0);

  assert.deepEqual(
    res.items.map((x) => [x.kind, x.id]),
    [
      ['yt', 'yt:dQw4w9WgXcQ'],
      ['yt', 'yt:AbCdEf12345'],
      ['audio', makeUrlTrackId('https://cdn.church.org/audio/%E5%A5%87%E5%BC%82%E6%81%A9%E5%85%B8_v2.m4a?token=secret123&exp=99999')],
      ['audio', makeUrlTrackId('http://files.example.com/song/grace.mp3')],
    ],
  );
  const m4aItem = res.items[2];
  assert.equal(m4aItem.kind, 'audio');
  if (m4aItem.kind === 'audio') {
    assert.equal(m4aItem.title, '奇异恩典 v2');
    assert.equal(m4aItem.insecureHttp, false);
  }
  const httpItem = res.items[3];
  assert.equal(httpItem.kind, 'audio');
  if (httpItem.kind === 'audio') {
    assert.equal(httpItem.title, 'grace');
    assert.equal(httpItem.insecureHttp, true);
  }
});

test('parseImportInput emits non-audio http(s) URL as generic candidate and rejects unsafe protocols', () => {
  const res = parseImportInput(
    'javascript:alert(1) data:audio/mp3;base64,AAAA blob:https://a.com/1 file:///etc/passwd vbscript:msgbox(1) https://drive.example.com/download?id=9988',
  );
  assert.equal(res.items.length, 0);
  assert.equal(res.rejected.length, 5);
  assert.equal(res.genericUrls.length, 1);
  assert.equal(res.genericUrls[0].url, 'https://drive.example.com/download?id=9988');
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('https://cdn.example.com/a.mp3'), true);
  assert.equal(isDirectAudioUrl('https://cdn.example.com/a.AAC?sig=1'), true);
  assert.equal(defaultTitleFromAudioUrl('https://cdn.example.com/tracks/Our_God+Reigns.wav'), 'Our God Reigns');
});

test('Bethel keyword defense blocks Bethel Music, Jenn Johnson, 伯特利 across title/artist/URL and respects bethelPlay override', () => {
  assert.equal(matchesBethelKeywords(['Goodness of God', 'Bethel Music'], bethelArtists, false), true);
  assert.equal(matchesBethelKeywords(['神的美善', '伯特利敬拜'], bethelArtists, false), true);
  assert.equal(matchesBethelKeywords(['Custom Track', '', 'https://cdn.example.com/jenn_johnson_live.mp3'], bethelArtists, false), true);
  assert.equal(matchesBethelKeywords(['奇异恩典', '赞美之泉', 'https://cdn.example.com/grace.mp3'], bethelArtists, false), false);
  // bethel-switch.json play=true override disables the block
  assert.equal(matchesBethelKeywords(['Goodness of God', 'Bethel Music'], bethelArtists, true), false);
});

test('cleanExtMap rejects unsafe protocols, clamps fields, and enforces total byte budget', () => {
  const cleaned = cleanExtMap({
    'u:good123456': { t: '  奇异恩典  ', a: '小组合唱', u: 'https://cdn.example.com/grace.mp3', k: 'audio' },
    'u:evil123456': { t: 'XSS', u: 'javascript:alert(1)', k: 'audio' },
    'u:data123456': { t: 'Data', u: 'data:audio/mp3;base64,AAA', k: 'audio' },
    'yt:dQw4w9WgXcQ': { t: 'External YT', v: 'dQw4w9WgXcQ', lyr: 'Line 1\nLine 2', k: 'yt' },
    '1024': { t: 'Catalog ID should not live in ext' },
  });
  assert.ok(cleaned);
  assert.deepEqual(Object.keys(cleaned).sort(), ['u:good123456', 'yt:dQw4w9WgXcQ']);
  assert.equal(cleaned['u:good123456'].t, '奇异恩典');

  // Budget cap drops lyrics first while preserving tracks
  const bigLyrics = '主啊我赞美你\n'.repeat(300);
  const many: Record<string, unknown> = {};
  for (let i = 0; i < 6; i++) {
    many[`u:track0000${i}`] = { t: `Track ${i}`, u: `https://cdn.example.com/${i}.mp3`, lyr: bigLyrics, k: 'audio' };
  }
  const capped = cleanExtMap(many, 1500);
  assert.ok(capped);
  assert.ok(new TextEncoder().encode(JSON.stringify(capped)).length <= 1500);
  assert.equal(Object.keys(capped).length, 6);
  assert.equal(capped['u:track00000'].lyr, undefined);
});

test('resolveTracksFromIds builds mixed queue (catalog + yt: + u: + o-) and filters Bethel / unsafe URLs', () => {
  const bethelVid = Object.keys(bethelJson.songs).find((k) => k.startsWith('yt-') && k.length === 14)?.slice(3) ?? 'bethelVid11';
  const catalog = new Map<string, readonly [string, string, string, string]>([
    ['1001', ['1001', '奇异恩典', '奇異恩典', '传统圣诗']],
    ['1002', ['1002', '被屏蔽曲目', '被屏蔽曲目', 'Bethel Music']],
  ]);
  const originals = new Map([
    ['ab12cd', { title: '清晨祷告', credits: '小组弟兄', url: 'https://dl.tovcore.com/originals/u1/orig.mp3', lyrics: '清晨我向你仰望' }],
  ]);

  const tracks = resolveTracksFromIds(
    ['1001', '1002', `yt:${bethelVid}`, 'yt:AbCdEf12345', 'yt:ZzYyXx98765', 'u:good123456', 'u:bad1234567', 'o-ab12cd'],
    {
      catalog,
      originals,
      ext: {
        'yt:AbCdEf12345': { t: '敬拜新歌', a: '某教会', v: 'AbCdEf12345', lyr: '自定义歌词', k: 'yt' },
        'yt:ZzYyXx98765': { t: 'Raise A Hallelujah', a: 'Bethel Music', v: 'ZzYyXx98765', k: 'yt' },
        'u:good123456': { t: '小组伴奏', u: 'https://dl.tovcore.com/originals/u1/bg.m4a', k: 'upload' },
        'u:bad1234567': { t: 'Bad Proto', u: 'javascript:alert(1)', k: 'audio' },
      },
      isBethelId: (id) => id === '1002',
      isBethelVid: (v) => v === bethelVid,
      isBethelText: (...fields) => matchesBethelKeywords(fields, bethelArtists, false),
      isPlayable: (id) => id === '1001',
    },
  );

  assert.deepEqual(
    tracks.map((tr) => ({ id: tr.id, t: tr.t, v: tr.v, u: tr.u, lyr: tr.lyr })),
    [
      { id: '1001', t: '奇异恩典', v: undefined, u: undefined, lyr: undefined },
      { id: 'yt:AbCdEf12345', t: '敬拜新歌', v: 'AbCdEf12345', u: undefined, lyr: '自定义歌词' },
      { id: 'u:good123456', t: '小组伴奏', v: undefined, u: 'https://dl.tovcore.com/originals/u1/bg.m4a', lyr: undefined },
      { id: 'o-ab12cd', t: '清晨祷告', v: undefined, u: 'https://dl.tovcore.com/originals/u1/orig.mp3', lyr: '清晨我向你仰望' },
    ],
  );
});

test('parseImportInput: 微信群紧贴全角括号与汉字的 YouTube / MP3 链接及坏链接告警', () => {
  const msg = [
    '1. 开场：https://youtu.be/dQw4w9WgXcQ（慢歌）',
    '2. 回应https://youtu.be/abcDEF12345慢歌',
    '3. 伴奏：https://cdn.example.org/songs/奇异恩典.mp3（主日）',
    '4. 紧贴汉字音频：https://cdn.example.org/songs/恩典之路.mp3慢歌',
    '5. 残缺链接：https://youtu.be/short1',
  ].join('\n');
  const res = parseImportInput(msg);
  assert.equal(res.items.length, 4);
  assert.equal(res.items[0].kind, 'yt');
  assert.equal(res.items[0].id, 'yt:dQw4w9WgXcQ');
  assert.equal(res.items[1].kind, 'yt');
  assert.equal(res.items[1].id, 'yt:abcDEF12345');
  assert.equal(res.items[2].kind, 'audio');
  assert.equal(res.items[2].title, '奇异恩典');
  assert.equal(res.items[3].kind, 'audio');
  assert.equal(res.items[3].title, '恩典之路');
  assert.equal(res.invalidYoutubeLinks.length, 1);
  assert.ok(res.invalidYoutubeLinks[0].includes('youtu.be/short1'));
});

test('cleanExtMap & cleanPlan: 6 首 4000 字长歌词严格裁剪至 <= 16KB（d1-sync 20KB 约束安全线内）', () => {
  const lyr4000 = '哈利路亚赞美主恩典无穷 '.repeat(350).slice(0, 4000);
  assert.equal(lyr4000.length, 4000);

  const raw: Record<string, any> = {};
  const slots: Record<string, string> = {};
  const videos: Record<string, string> = {};
  for (let i = 0; i < 6; i++) {
    const id = `u:track0000${i}`;
    raw[id] = {
      t: `敬拜诗歌 ${i}`,
      a: '小组敬拜',
      u: `https://cdn.example.org/song-${i}.mp3`,
      lyr: lyr4000,
      k: 'audio',
    };
    slots[id] = 'c';
    videos[`song-${i}`] = `dQw4w9WgX0${i}`;
  }

  const cleanedExt = cleanExtMap(raw);
  assert.ok(cleanedExt);
  const extBytes = utf8ByteLen(JSON.stringify(cleanedExt));
  assert.ok(extBytes <= EXT_TOTAL_MAX_BYTES, `expected ext <= ${EXT_TOTAL_MAX_BYTES}, got ${extBytes}`);

  const planMod = loadScript('../src/scripts/plan.ts', {
    './i18n': { t: (zh: string) => zh },
    '../lib/ext-tracks': extTracks,
  });
  const cleanedPlan = planMod.cleanPlan({
    theme: '主日敬拜：神的信实与慈爱',
    text: '诗篇 100:1-5',
    slots,
    videos,
    ext: raw,
    kind: 'set',
  });
  assert.ok(cleanedPlan);
  const planBytes = utf8ByteLen(JSON.stringify(cleanedPlan));
  assert.ok(planBytes <= PLAN_TOTAL_MAX_BYTES, `expected plan <= ${PLAN_TOTAL_MAX_BYTES}, got ${planBytes}`);
  assert.equal(Object.keys(cleanedPlan.ext ?? {}).length, 6);
});

test('sync.ts oversized(p): 拦截 > 16KB 的超大 plan，不阻塞同步与退出登录', () => {
  const syncMod = loadScript('../src/scripts/sync.ts', {
    './auth': {},
    './public': {},
    './store': { MARKS: [], PLAYLIST_LIMIT: 500, playlistLimitMessage: () => '' },
    './i18n': { t: (zh: string) => zh },
    './recodb': {},
    './plan': { cleanPlan: (p: any) => p },
  });

  const oversizedPlan = {
    theme: '',
    text: '',
    slots: {},
    ext: { 'u:big1234567': { t: '超长歌词', u: 'https://cdn.example.org/big.mp3', lyr: '赞美主'.repeat(1850), k: 'audio' } },
  };
  assert.ok(utf8ByteLen(JSON.stringify(oversizedPlan)) > PLAN_TOTAL_MAX_BYTES);
  assert.equal(
    syncMod.oversized({ id: 'p-big', name: '超大旧草稿', songs: ['u:big1234567'], updated: 1000, plan: oversizedPlan }),
    true,
  );
  // 已删除的墓碑不受 oversized 拦截
  assert.equal(
    syncMod.oversized({ id: 'p-big', name: '已删草稿', songs: ['u:big1234567'], updated: 1000, deleted: 1000, plan: oversizedPlan }),
    false,
  );
  // <= 16KB 的正常 plan 允许同步
  const normalPlan = {
    theme: '主日',
    text: '诗篇 23',
    slots: {},
    ext: { 'u:ok12345678': { t: '奇异恩典', u: 'https://cdn.example.org/grace.mp3', lyr: '奇异恩典何等甘甜', k: 'audio' } },
  };
  assert.ok(utf8ByteLen(JSON.stringify(normalPlan)) <= PLAN_TOTAL_MAX_BYTES);
  assert.equal(
    syncMod.oversized({ id: 'p-ok', name: '正常歌单', songs: ['u:ok12345678'], updated: 1000, plan: normalPlan }),
    false,
  );
});

test('自传音频识别与 R2 路径提取：区分 u: 私传与 o- 公开原创', () => {
  const uid = '11111111-2222-3333-4444-555555555555';
  const userUrl = `https://dl.tovcore.com/user-audio/${uid}/abc123def456.mp3`;
  const origUrl = `https://dl.tovcore.com/originals/${uid}/xyz789uvw012.mp3`;
  assert.equal(extractUploadedMediaPath(userUrl), `user-audio/${uid}/abc123def456.mp3`);
  assert.equal(extractUploadedMediaPath(origUrl), `originals/${uid}/xyz789uvw012.mp3`);
  assert.equal(extractUploadedMediaPath('https://evil.example.com/user-audio/1/2.mp3'), null);

  assert.equal(hasPrivateUploadedAudio({ ext: { 'u:abcd1234ef': { t: '伴奏', u: userUrl, k: 'upload' } } }), true);
  assert.equal(hasPrivateUploadedAudio({ ext: { 'o-abc123': { t: '我的原创', u: origUrl, k: 'orig' } } }), false);
  assert.equal(hasPrivateUploadedAudio({ ext: { 'u:abcd1234ef': { t: '外链', u: 'https://cdn.example.org/a.mp3', k: 'audio' } } }), false);
});
