// PPT 版分段（D-329）：同安卓 PptSectionsTest.kt 同一批用例。跑：cd web && node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePpt, seedPpt, serializePpt, labels, screensOf, typeOf } from '../src/scripts/sections.ts';

const V1 = 'a1\na2', V2 = 'b1\nb2', C = 'c1\nc2\nc3';

test('没段名的歌词：重复出现的段标副歌，其余是主歌，副歌只留一张卡', () => {
  const p = seedPpt(`${V1}\n\n${C}\n\n${V2}\n\n${C}`);
  assert.deepEqual(p.sections.map((s) => s.type), ['verse', 'chorus', 'verse']);
  assert.equal(p.order.length, 4);
  assert.equal(p.order[1], p.order[3]);
  assert.equal(serializePpt(p, 'zh-Hans'), `主歌 1\n${V1}\n\n副歌\n${C}\n\n主歌 2\n${V2}\n\n副歌\n${C}`);
});

test('只有一段：是主歌、不编号', () => {
  assert.equal(serializePpt(seedPpt(V1), 'zh-Hans'), `主歌\n${V1}`);
});

test('存的文字读回来：重复段收回一张卡，再存一遍不变', () => {
  const body = `主歌 1\n${V1}\n\n副歌\n${C}\n\n主歌 2\n${V2}\n\n副歌\n${C}\n\n副歌\n${C}`;
  const p = parsePpt(body);
  assert.equal(p.sections.length, 3);
  assert.equal(p.order.length, 5);
  assert.equal(serializePpt(p, 'zh-Hans'), body);
});

test('已写段名（含英文、括号、单独一块、只写段名表示重复）', () => {
  const p = seedPpt(`[Verse 1]\n${V1}\n\nChorus:\n\n${C}\n\nVerse 2\n${V2}\n\n(Chorus)`);
  assert.deepEqual(p.sections.map((s) => s.type), ['verse', 'chorus', 'verse']);
  assert.equal(p.order.length, 4);
  assert.equal(p.order[3], p.order[1]);
  assert.equal(serializePpt(p, 'en'), `Verse 1\n${V1}\n\nChorus\n${C}\n\nVerse 2\n${V2}\n\nChorus\n${C}`);
});

test('改了演唱顺序和类型', () => {
  const p = seedPpt(`${V1}\n\n${C}\n\n${V2}\n\n${C}`);
  const [v1, c, v2] = p.sections;
  v2.type = 'bridge';
  p.order = [v1.key, c.key, c.key, v2.key, c.key];
  assert.equal(serializePpt(p, 'zh-Hans'), `主歌\n${V1}\n\n副歌\n${C}\n\n副歌\n${C}\n\n桥段\n${V2}\n\n副歌\n${C}`);
  assert.equal(labels(p, 'zh-Hant').get(v2.key), '桥段');
});

test('不在演唱顺序里的卡、空卡不存；不标类型的卡没段名', () => {
  const p = seedPpt(`${V1}\n\n${C}\n\n${C}`);
  p.sections[0].type = 'none';
  p.sections.push({ key: 'x', type: 'verse', lines: ['zz'] });
  p.sections.push({ key: 'y', type: 'verse', lines: ['  '] });
  p.order.push('y');
  assert.equal(serializePpt(p, 'zh-Hans'), `${V1}\n\n副歌\n${C}\n\n副歌\n${C}`);
});

test('前副歌不算副歌；段名识别', () => {
  assert.equal(typeOf('前副歌'), 'prechorus');
  assert.equal(typeOf('Pre-Chorus'), 'prechorus');
  assert.equal(typeOf('副歌'), 'chorus');
  assert.equal(typeOf('桥段'), 'bridge');
  assert.equal(typeOf('结尾'), 'ending');
});

test('超过 6 行投屏平均切（同 D-194）', () => {
  assert.deepEqual(screensOf(6), [6]);
  assert.deepEqual(screensOf(7), [4, 3]);
  assert.deepEqual(screensOf(13), [5, 4, 4]);
});

test('开头「词曲：某某」署名不当主歌', () => {
  const p = seedPpt(`词曲：某某\n\n${V1}\n\n${C}\n\n${C}`);
  assert.deepEqual(p.sections.map((s) => s.type), ['none', 'verse', 'chorus']);
});
