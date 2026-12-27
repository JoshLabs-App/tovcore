import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preferEvaluation } from '../src/lib/evaluation-selection.ts';

test('a reviewed group member replaces the older full score with its complete translation pair', () => {
  const old = { rubricVersion: '3.3', score: 9.4, en: { summary: 'Old' } };
  const reviewed = { rubricVersion: '3.3', score: 8.4, en: { summary: 'Reviewed translation' } };
  const marked = new WeakSet([reviewed]);
  const selected = [null, old, reviewed].reduce((a, b) => preferEvaluation(a, b, x => marked.has(x)), null);
  assert.equal(selected, reviewed);
  assert.equal(selected?.en.summary, 'Reviewed translation');
  assert.equal(preferEvaluation(reviewed, old, x => marked.has(x)), reviewed);
});

test('cross-artist merge keeps the first reviewed source and only replaces an older source', () => {
  const old = { rubricVersion: '3.3' };
  const first = { rubricVersion: '3.3' };
  const second = { rubricVersion: '3.3' };
  const marked = new WeakSet([first, second]);
  assert.equal(preferEvaluation(old, first, x => marked.has(x)), first);
  assert.equal(preferEvaluation(first, second, x => marked.has(x)), first);
});

test('unreviewed full/lite/null selection retains the previous fallback and stable order', () => {
  const lite = { rubricVersion: 'lite-3' };
  const full = { rubricVersion: '2.0' };
  const other = { rubricVersion: '3.3' };
  const no = () => false;
  assert.equal(preferEvaluation(null, null, no), null);
  assert.equal(preferEvaluation(null, lite, no), lite);
  assert.equal(preferEvaluation(lite, full, no), full);
  assert.equal(preferEvaluation(full, lite, no), full);
  assert.equal(preferEvaluation(full, other, no), full);
  assert.equal(preferEvaluation(full, null, no), full);
});

test('cross-artist fallback retains its existing first score even when it is lite', () => {
  const lite = { rubricVersion: 'lite-3' };
  const full = { rubricVersion: '3.3' };
  assert.equal(preferEvaluation(lite, full, () => false, false), lite);
  assert.equal(preferEvaluation(lite, full, x => x === full, false), full);
});

test('fresh (re-scored under the newest standard) beats an older full score but never an approved release', () => {
  const old = { rubricVersion: '3.3' };
  const fresh = { rubricVersion: '3.3' };
  const released = { rubricVersion: '3.3' };
  const isFresh = (x: object) => x === fresh;
  const isReviewed = (x: object) => x === released;
  assert.equal(preferEvaluation(old, fresh, isReviewed, true, isFresh), fresh);
  assert.equal(preferEvaluation(fresh, old, isReviewed, true, isFresh), fresh);
  assert.equal(preferEvaluation(fresh, released, isReviewed, true, isFresh), released);
  assert.equal(preferEvaluation(released, fresh, isReviewed, true, isFresh), released);
  assert.equal(preferEvaluation(old, fresh, isReviewed), old);   // 不传 isFresh 时和原来一样：第一条说了算
});
