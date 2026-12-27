import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankArtists } from '../functions/_shared/popular.ts';
test('popular sums actual plays, excludes hidden songs and does not seed editorial artists', () => {
  const index = { songs: { a: 'A', b: 'A', c: 'B' }, artists: {
    A: { name: 'A', en: 'A', url: '/artist/a', count: 2 }, B: { name: 'B', en: 'B', url: '/artist/b', count: 900 }, C: { name: 'C', en: 'C', url: '/artist/c', count: 1000 },
  } };
  assert.deepEqual(rankArtists([{ id: 'a', plays: 3 }, { id: 'b', plays: 4 }, { id: 'c', plays: 6 }, { id: 'hidden', plays: 999 }], index).map(a => [a.name, a.plays]), [['A', 7], ['B', 6]]);
  assert.deepEqual(rankArtists([], index), []);
});
