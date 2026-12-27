import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fnv1aBucket, pickPrimaryVerse } from '../src/lib/tv-scripture.ts';
import { fnv1aShard } from '../../v2/shared/hash.ts';

test('fnv1aBucket 与 V2 1024 分片桶号一致', () => {
  for (const id of ['21', '104', 't01', 'en-3c3cd582', 'yt-Hb4n9E3029E']) {
    assert.equal(fnv1aBucket(id), fnv1aShard(id), id);
  }
});

test('pickPrimaryVerse 优先挑逐字经文与含原文正文的引用并计算附加经文数', () => {
  const card = pickPrimaryVerse(
    {
      meta: {
        bibleText: { cov: 0.9, refs: ['诗篇 23:1-2'] },
        scripture: ['诗篇 23:1-2', '约翰福音 10:11'],
      },
      eval: {
        scriptureRefs: ['希伯来书 13:20'],
      },
    },
    {
      '诗篇 23:1-2': {
        ref: '诗篇 23:1-2',
        zh: [
          ['1', '耶和华是我的牧者，我必不至缺乏。'],
          ['2', '他使我躺卧在青草地上，领我在可安歇的水边。'],
        ],
        en: [
          ['1', 'Yahweh is my shepherd; I shall lack nothing.'],
          ['2', 'He makes me lie down in green pastures.'],
        ],
      },
    },
  );
  assert.ok(card);
  assert.equal(card.ref, '诗篇 23:1-2');
  assert.equal(card.extraCount, 2);
  assert.match(card.zhText, /耶和华是我的牧者/);
  assert.match(card.enText, /Yahweh is my shepherd/);
});

test('pickPrimaryVerse 无经文时返回 null', () => {
  assert.equal(pickPrimaryVerse(null, {}), null);
  assert.equal(pickPrimaryVerse({ meta: {}, eval: {} }, {}), null);
});
