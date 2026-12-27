import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLyricPages, buildLyricPagesFromLines, splitEven } from '../shared/lyric-pages.ts';

test('空行分段：一段一屏，段名当标题不算歌词行', () => {
  const pages = buildLyricPages('主歌1\n第一句\n第二句\n\n副歌\n哈利路亚\n荣耀归主\n万民欢呼');
  assert.equal(pages.length, 2);
  assert.deepEqual(pages[0], { label: '主歌1', zh: ['第一句', '第二句'], en: [] });
  assert.equal(pages[1]!.label, '副歌');
  assert.equal(pages[1]!.zh.length, 3);
});

test('超过 4 行平均切开：7 行是 4+3，9 行是 3+3+3，不会出现孤零零 1 行', () => {
  assert.deepEqual(splitEven([1, 2, 3, 4, 5, 6, 7], 4).map((p) => p.length), [4, 3]);
  assert.deepEqual(splitEven([1, 2, 3, 4, 5, 6, 7, 8, 9], 4).map((p) => p.length), [3, 3, 3]);
  assert.deepEqual(splitEven([1, 2, 3, 4, 5], 4).map((p) => p.length), [3, 2]);
  const pages = buildLyricPages('a\nb\nc\nd\ne');
  assert.deepEqual(pages.map((p) => p.zh.length), [3, 2]);
});

test('译文逐行对得上才配对，行数对不上就不配（不配错行）', () => {
  const ok = buildLyricPages('我爱你\n赞美你\n\n荣耀归你', 'I love you\nPraise you\n\nGlory to you');
  assert.deepEqual(ok.map((p) => p.en), [['I love you', 'Praise you'], ['Glory to you']]);
  // 译文少一行：整首不配对
  const bad = buildLyricPages('我爱你\n赞美你\n\n荣耀归你', 'I love you\nPraise you');
  assert.deepEqual(bad.map((p) => p.en), [[], []]);
});

test('译文的分段方式和原文不同也能按行对上', () => {
  const pages = buildLyricPages('一\n二\n\n三\n四', 'one\ntwo\nthree\nfour');
  assert.deepEqual(pages.map((p) => p.en), [['one', 'two'], ['three', 'four']]);
});

test('LRC：时间戳去掉，空行当间奏分段，译文个别行为空也按行对齐', () => {
  const pages = buildLyricPagesFromLines(['[00:01.00]甲', '乙', '', '丙'], ['a', '', '', 'c']);
  assert.equal(pages.length, 2);
  assert.deepEqual(pages[0], { zh: ['甲', '乙'], en: ['a', ''] });
  assert.deepEqual(pages[1], { zh: ['丙'], en: ['c'] });
});

test('没有歌词：返回空数组（调用方要提示，不拿歌名冒充）', () => {
  assert.deepEqual(buildLyricPages(''), []);
  assert.deepEqual(buildLyricPages('\n \n'), []);
  assert.deepEqual(buildLyricPagesFromLines([], []), []);
});
