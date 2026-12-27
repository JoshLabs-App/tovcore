// 带时间轴歌词解析（D-414，同安卓 LrcTest）。跑：cd web && npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLrc, lrcIndexAt, pickLrc, lrcFocus, lrcForVideo, lrcLines, chunkAt } from '../src/lib/lrc.ts';

const sample = ['[ti:敬拜万世之王]', '[00:00.36]敬拜万世之王', '', '[01:28.68][00:20.23]',
  '[03:02.30][01:34.94][00:30.18]不将荣耀归你名 ', '[00:25]I want to be like You', '[00:24.5]主啊 有谁不敬畏你', '没有时间的行'].join('\n');

test('一行多个时间拆开排好、跳过标签、留间奏空行', () => {
  const l = parseLrc(sample);
  assert.deepEqual(l.map((x) => x.ms), [360, 20230, 24500, 25000, 30180, 88680, 94940, 182300]);
  assert.equal(l[0].text, '敬拜万世之王');
  assert.equal(l[1].text, '');
  assert.equal(l[2].text, '主啊 有谁不敬畏你');
  assert.equal(l[4].text, '不将荣耀归你名');
  assert.ok(!l.some((x) => x.text.includes('ti:') || x.text.includes('没有时间')));
});

test('三位小数和 offset', () => {
  const l = parseLrc('[offset:+500]\n[00:01.250]a\n[00:00.100]b');
  assert.deepEqual(l, [{ ms: 0, text: 'b' }, { ms: 750, text: 'a' }]);
});

test('开头空行去掉、没时间轴为空', () => {
  assert.deepEqual(parseLrc('[00:01.00]\n[00:02.00]x').map((x) => x.text), ['x']);
  assert.deepEqual(parseLrc('没有时间轴'), []);
});

test('当前行', () => {
  const l = parseLrc('[00:01]a\n[00:05]b\n[00:09]c');
  assert.deepEqual([500, 1000, 4999, 5000, 600000].map((ms) => lrcIndexAt(l, ms)), [-1, 0, 0, 1, 2]);
  assert.equal(lrcIndexAt([], 1000), -1);
});

test('只认同编号 mp3，再挑界面语言', () => {
  const rows = [{ lang: 'en', lrc: '[00:01]x', zanmei_id: '100' }, { lang: 'zh-Hans', lrc: '[00:01]y', zanmei_id: '100' }, { lang: 'zh-Hans', lrc: '[00:01]z', zanmei_id: '200' }];
  assert.equal(pickLrc(rows, '100', 'zh')?.lrc, '[00:01]y');
  assert.equal(pickLrc(rows, '100', 'en')?.lang, 'en');
  assert.equal(pickLrc(rows, '200', 'en')?.lrc, '[00:01]z');
  assert.equal(pickLrc(rows, '300', 'zh'), null);
  assert.equal(pickLrc(rows, '', 'zh'), null);
});

test('间奏：焦点停在上一句，记进入间奏多久（D-415）', () => {
  const l = parseLrc('[00:01]a\n[00:05]\n[00:06]\n[00:20]b');
  assert.deepEqual(lrcFocus(l, 3000), { idx: 0, gap: 0 });
  assert.deepEqual(lrcFocus(l, 7500), { idx: 0, gap: 2500 });   // 连着两个空行：从第一个算起
  assert.deepEqual(lrcFocus(l, 21000), { idx: 3, gap: 0 });
  assert.deepEqual(lrcFocus(l, 500), { idx: -1, gap: 0 });
});

test('放 YouTube：只认这个视频那行，中文翻译挂同一时间点；mp3 挑法不选它（D-421）', () => {
  const rows = [{ lang: 'en-yt', lrc: '[00:01.00]Hello\n[00:03.00]\n[00:05.00]World', zanmei_id: '', youtube: 'abc', trans: '[00:01.00]你好\n[00:05.00]世界' },
    { lang: 'en', lrc: '[00:01.00]Other', zanmei_id: '123' }];
  assert.deepEqual(lrcForVideo(rows, 'abc'), [{ ms: 1000, text: 'Hello', tr: '你好' }, { ms: 3000, text: '' }, { ms: 5000, text: 'World', tr: '世界' }]);
  assert.deepEqual(lrcForVideo(rows, 'zzz'), []);
  assert.equal(pickLrc([{ ...rows[0], zanmei_id: '9' }], '9', 'en'), null);
});

test('chunkAt 没时间轴按歌长平均换（D-430）', () => {
  assert.equal(chunkAt(4, 200_000, 0), 0);
  assert.equal(chunkAt(4, 200_000, 50_000), 1);
  assert.equal(chunkAt(4, 200_000, 260_000), 3);
  assert.equal(chunkAt(5, NaN, 16_500), 2);
  assert.equal(chunkAt(0, 200_000, 1000), -1);
});

test('lrcLines：mp3 那行（爱赞美英文）也带翻译，[offset] 两边一起挪（D-476 补）', () => {
  const r = { lang: 'en', lrc: '[offset:+500]\n[00:10.00]Holy\n[00:12.00]\n[00:15.00]Lord', zanmei_id: '1', youtube: '', trans: '[00:10.00]圣哉\n[00:12.00]\n[00:15.00]主' };
  assert.deepEqual(lrcLines(r), [{ ms: 9500, text: 'Holy', tr: '圣哉' }, { ms: 11500, text: '' }, { ms: 14500, text: 'Lord', tr: '主' }]);
  assert.deepEqual(lrcLines({ ...r, trans: '' }).map((l) => l.tr), [undefined, undefined, undefined]);
});
