import assert from 'node:assert/strict';
import test from 'node:test';
import { snapshotProblem } from '../scripts/site-data.mjs';

const now = Date.parse('2026-12-13T06:00:00Z');
const rows = { admin_edits: [], revisions: [], song_hidden: [], user_youtube: [] };

test('云端 D1 快照：新鲜且四份名单齐全才可用', () => {
  assert.equal(snapshotProblem({ generatedAt: '2026-12-13T05:00:00Z', rows }, now), null);
  assert.match(snapshotProblem({ generatedAt: '2026-12-13T01:00:00Z', rows }, now)!, /过期/);
  assert.match(snapshotProblem({ generatedAt: '2026-12-13T05:00:00Z', rows: { ...rows, song_hidden: undefined } }, now)!, /song_hidden/);
  assert.ok(snapshotProblem({}, now));
});
