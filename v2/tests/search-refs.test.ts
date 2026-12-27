import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchSearchRefs } from '../bundle/src/app/search-refs.ts';

const dicts = {
  books: [
    { code: 'jhn', zh: '约翰福音', en: 'John' },
    { code: '1jn', zh: '约翰一书', en: '1 John' },
    { code: 'psa', zh: '诗篇', en: 'Psalms' },
    { code: 'rut', zh: '路得记', en: 'Ruth' },
    { code: 'heb', zh: '希伯来书', en: 'Hebrews' },
  ],
  themes: [
    { code: 'grace', zh: '恩典', en: 'Grace' },
    { code: 'presence', zh: '神的同在', en: "God's Presence" },
  ],
};
const one = (q: string) => matchSearchRefs(q, dicts).map((h) => `${h.kind}:${h.zh}`);

test('全名 + 章节写法都认出经文', () => {
  for (const q of ['约翰福音', '约翰福音3:16', '约翰福音 3章16节', '约翰福音３：１６', 'John 3:16', 'john3 16', '1 John 4:8']) {
    assert.equal(one(q).length > 0, true, q);
  }
  assert.deepEqual(one('约翰福音3:16'), ['book:约翰福音']);
  assert.deepEqual(one('1 John 4:8'), ['book:约翰一书']);
});

test('简称只在带章节时认；单字不乱配', () => {
  assert.deepEqual(one('约3:16'), ['book:约翰福音']);
  assert.deepEqual(one('诗23'), ['book:诗篇']);
  assert.deepEqual(one('来11:1'), ['book:希伯来书']);
  assert.deepEqual(one('得'), []);
  assert.deepEqual(one('来'), []);
  assert.deepEqual(one('约'), []);
});

test('主题按名字或英文名认', () => {
  assert.deepEqual(one('恩典'), ['theme:恩典']);
  assert.deepEqual(one('同在'), ['theme:神的同在']);
  assert.deepEqual(one('grace'), ['theme:恩典']);
});

test('普通歌名 / 无关内容不冒出入口', () => {
  assert.deepEqual(one('奇异'), []);
  assert.deepEqual(one('zzzz'), []);
  assert.deepEqual(one(''), []);
  assert.deepEqual(matchSearchRefs('约翰福音', null), []);
});
