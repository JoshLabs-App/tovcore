// 电台第二期规则（D-279 / D-302）：读仓库根 recommendation/test-vectors/*.json，同安卓 RecoVectorsTest、iOS RecoVectorsTests 同一批。
// 浮点误差 ≤ 0.0001，只比 expected 里写了的字段（SPEC §11）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { feedback, explain, tier, type EvidenceDay } from '../src/lib/reco-rules.ts';

const load = (n: string) => JSON.parse(readFileSync(new URL(`../../recommendation/test-vectors/${n}.json`, import.meta.url), 'utf8')).cases as { id: string; input: any; expected: any }[];
const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) <= 1e-4, `${what}: ${a} ≉ ${b}`);
const sameW = (a: Record<string, number>, b: Record<string, number>, what: string) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) near(a[k] ?? 0, b[k] ?? 0, `${what} ${k}`);
};

for (const c of load('feedback')) test(`反馈 ${c.id}`, () => {
  const i = c.input, e = c.expected;
  const u = i.undo ? { key: i.undo.key, old: i.undo.old, ageSeconds: i.undo.age_seconds } : undefined;
  const r = feedback(i.long, i.session, i.features, i.action, i.chosen ?? [], i.song ?? '', u);
  assert.equal(r.event, e.event);
  if ('error' in e) assert.equal(r.error, e.error);
  if ('target' in e) assert.equal(r.target, e.target);
  if ('excluded_songs' in e) assert.deepEqual(r.excludedSongs, e.excluded_songs);
  if ('blocked_artists' in e) assert.deepEqual(r.blockedArtists, e.blocked_artists);
  sameW(r.long, e.long, 'long'); sameW(r.session, e.session, 'session');
});

for (const c of load('explanation')) test(`解释 ${c.id}`, () => {
  const i = c.input, e = c.expected;
  const r = explain(i.features, i.weights, i.explicit, i.picked_by === 'explore', i.lane);
  assert.equal(r.reason, e.reason); assert.equal(r.key, e.key); near(r.top, e.top, 'top');
  if (e.second === null) assert.equal(r.second, null);
  else { assert.equal(r.second?.reason, e.second.reason); assert.equal(r.second?.key, e.second.key); near(r.second!.value, e.second.value, 'second'); }
});

for (const c of load('taste-tier')) test(`三档 ${c.id}`, () => {
  const i = c.input;
  const days: EvidenceDay[] = i.days.map((d: any) => ({ age: d.age, pos: d.pos, posN: d.pos_n, posStrong: d.pos_strong, posSessions: d.pos_sessions,
    neg: d.neg, negN: d.neg_n, negStrong: d.neg_strong, negSessions: d.neg_sessions }));
  assert.deepEqual(tier(i.weight, i.current, i.pinned, days), c.expected);
});
