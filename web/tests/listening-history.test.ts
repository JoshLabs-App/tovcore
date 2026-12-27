import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HISTORY_LIMIT, recentTracks, withRecentTrack } from '../src/lib/listening-history.ts';

test('history tolerates damaged storage and strips invalid or duplicate entries', () => {
  assert.deepEqual(recentTracks(null), []);
  const valid = { id: '123', t: 'Song', a: 'Artist', at: 10 };
  assert.deepEqual(recentTracks([{}, null, valid, { ...valid, at: 5 }, { ...valid, id: 'bad', at: NaN }]), [valid]);
});
test('replaying a song moves it to the front and bounds storage', () => {
  const old = Array.from({ length: 30 }, (_, i) => ({ id: String(i), t: 'Song', a: '', at: i }));
  const next = withRecentTrack(old, { id: '8', t: 'Updated', a: 'Artist' }, 100);
  assert.equal(next.length, HISTORY_LIMIT);
  assert.deepEqual(next[0], { id: '8', t: 'Updated', a: 'Artist', at: 100 });
  assert.equal(next.filter((x) => x.id === '8').length, 1);
  assert.equal(old[0].id, '0');
});
