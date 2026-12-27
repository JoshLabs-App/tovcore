// 电台静态诗句挑法（D-416，同安卓 excerptOf）。跑：cd web && npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { excerptOf, excerptChunks } from '../src/lib/excerpt.ts';

test('有副歌用第一段副歌，前两行主句、第三行次句', () => {
  const body = '主歌1\n第一行\n第二行\n\n副歌\n哈利路亚 赞美主\n祂是我的磐石\n永远不改变\n第四行\n\n副歌2\n别的副歌';
  assert.deepEqual(excerptOf(body), { main: ['哈利路亚 赞美主', '祂是我的磐石'], rest: '永远不改变' });
});

test('前副歌不算副歌；没有副歌用第一段', () => {
  assert.deepEqual(excerptOf('前副歌\n预备的心\n\nVerse\nA\nB'), { main: ['预备的心'], rest: null });
  assert.deepEqual(excerptOf('奇异恩典\n何等甘甜'), { main: ['奇异恩典', '何等甘甜'], rest: null });
});

test('段名单独一段挂到下一段上', () => {
  assert.deepEqual(excerptOf('Chorus\n\nHow great\nis our God'), { main: ['How great', 'is our God'], rest: null });
});

test('单行超过 18 字就少取；第一行就超了挑不出来', () => {
  const long = '一二三四五六七八九十一二三四五六七八九';   // 19 字
  assert.deepEqual(excerptOf(`短句一\n短句二\n${long}`), { main: ['短句一', '短句二'], rest: null });
  assert.deepEqual(excerptOf(`短句一\n${long}\n短句三`), { main: ['短句一'], rest: null });
  assert.equal(excerptOf(`${long}\n短句`), null);
  assert.deepEqual(excerptOf(long.slice(1)), { main: [long.slice(1)], rest: null });   // 正好 18 字可以
});

test('空歌词返回 null', () => {
  assert.equal(excerptOf(''), null);
  assert.equal(excerptOf('\n\n副歌\n'), null);
});

test('署名行（词曲：xx）不当诗句', () => {
  assert.deepEqual(excerptOf('词曲：盛晓玫\n\n站在十字路口\n我不知往哪走'), { main: ['站在十字路口', '我不知往哪走'], rest: null });
  assert.deepEqual(excerptOf('作词：甲\n作曲：乙\n第一句'), { main: ['第一句'], rest: null });
});

test('两行一组轮播：按段两行一组，重复副歌只留一次，署名行去掉（D-419）', () => {
  const body = '主歌\n词曲：某某\nA\nB\nC\n\n副歌\nX\nY\n\n主歌2\nD\nE\n\n副歌\nX\nY';
  assert.deepEqual(excerptChunks(body), [['A', 'B'], ['C'], ['X', 'Y'], ['D', 'E']]);
  assert.equal(excerptChunks(''), null);
});
