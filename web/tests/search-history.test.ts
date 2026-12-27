import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSearchHistory, recordSearch, removeSearch, SEARCH_HISTORY_LIMIT } from '../src/lib/search-history.ts';

test('history normalizes, deduplicates case-insensitively, and stays bounded', () => {
  const items = normalizeSearchHistory([' Grace  Song ', 'grace song', 2, ...Array.from({ length: 12 }, (_, i) => `song ${i}`)]);
  assert.equal(items[0], 'Grace Song');
  assert.equal(items.length, SEARCH_HISTORY_LIMIT);
  assert.equal(items.includes('song 7'), false);
});

test('recording moves the chosen query to the top and ignores empty input', () => {
  assert.deepEqual(recordSearch(['old', 'new'], '  OLD  '), ['OLD', 'new']);
  assert.deepEqual(recordSearch(['old'], '  '), ['old']);
});

test('remove deletes a query without changing the others', () => {
  assert.deepEqual(removeSearch(['one', 'Two', 'three'], 'two'), ['one', 'three']);
});
