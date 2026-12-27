import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, words, score, loose } from '../src/scripts/fuzzy.ts';

const s = (title: string, q: string, rest = '') => score([fold(title)], fold(title) + ' ' + fold(rest), words(q));

test('你 / 妳 / 祢 、他 / 祂 算同一个字（D-401）', () => {
  assert.equal(fold('妳是我的神'), '你是我的神');
  assert.equal(s('祢是我的神', '你是我'), 4);
  assert.equal(s('你的爱', '祢的爱'), 4);
  assert.equal(s('祂的名', '他的名'), 4);
  assert.equal(fold('她它牠'), '她它牠'); // 她 / 它 / 牠 不并
});

test('不管空格标点大小写', () => {
  assert.equal(s('Amazing Grace', 'amazinggrace'), 4);
  assert.equal(s('奇异恩典', '奇异 恩典'), 4);
  assert.equal(s('我心，灵得安宁', '心灵得安'), 3);
});

test('跳字命中排最后，太短不跳', () => {
  assert.equal(s('奇异恩典', '奇恩典'), 1);
  assert.equal(s('Amazing Grace', 'amzing'), 1);
  assert.equal(loose('abcdefghijk', 'ak'), false);
  assert.equal(loose('奇异的恩典大爱', '奇爱'), false); // 跨度超过 2 倍
});

test('几个词各自命中', () => {
  assert.equal(s('奇异恩典', 'hillsong 恩典', 'Hillsong Worship'), 2);
  assert.equal(s('奇异恩典', '完全不相干'), 0);
});
