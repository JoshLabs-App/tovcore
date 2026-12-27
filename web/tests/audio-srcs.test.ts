// 爱赞美 mp3 地址链（D-542）：代理优先、直连回退。跑：cd web && npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zanmeiUrls, noteSrcFailed, ZANMEI_URL_RE } from '../src/scripts/player/audio-srcs.ts';

test('代理优先，其后爱赞美主/备直连', () => {
  assert.deepEqual(zanmeiUrls('33302'), [
    'https://tovcore.com/api/audio/33302.mp3',
    'https://play.izanm.org/song/p/33302.mp3',
    'https://play.j53.net/song/p/33302.mp3',
  ]);
});

test('代理失败后降到直连之后；直连失败换主备顺序', () => {
  noteSrcFailed('https://tovcore.com/api/audio/33302.mp3');
  assert.deepEqual(zanmeiUrls('33302'), [
    'https://play.izanm.org/song/p/33302.mp3',
    'https://play.j53.net/song/p/33302.mp3',
    'https://tovcore.com/api/audio/33302.mp3',
  ]);
  noteSrcFailed('https://play.izanm.org/song/p/33302.mp3');
  assert.deepEqual(zanmeiUrls('33302'), [
    'https://play.j53.net/song/p/33302.mp3',
    'https://play.izanm.org/song/p/33302.mp3',
    'https://tovcore.com/api/audio/33302.mp3',
  ]);
});

test('直连地址正则只认爱赞美主/备', () => {
  assert.equal(ZANMEI_URL_RE.exec('https://play.izanm.org/song/p/42.mp3')?.[1], '42');
  assert.equal(ZANMEI_URL_RE.exec('https://tovcore.com/api/audio/42.mp3'), null);
});
