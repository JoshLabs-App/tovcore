import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readScoreSwitch } from '../src/lib/score-switch.ts';

// Private ops data is not in the public repo; data-dependent tests skip there.
import { existsSync as __existsSync } from 'node:fs';
const MISSING_PRIVATE_DATA = !__existsSync(new URL('../../data/score-switch/keep-live-nogod-46.json', import.meta.url));


const ROOT = path.resolve(import.meta.dirname, '../..');
const ids = (f: string): string[] => JSON.parse(fs.readFileSync(path.join(ROOT, 'data/score-switch', f), 'utf8')).ids;

test('评分开关：名单大小对得上，采用 v33s 时 46 首 + 28 首继续用 v33r', { skip: MISSING_PRIVATE_DATA }, () => {
  assert.equal(ids('keep-live-nogod-46.json').length, 46);
  assert.equal(ids('keep-v33r-newdrop-28.json').length, 28);
  assert.equal(ids('rollback-light-560.json').length, 560);
  assert.equal(ids('hold-lite-144.json').length, 144);
  const sw = readScoreSwitch(ROOT);
  const sj = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/score-switch.json'), 'utf8'));
  assert.equal(sw.useV33s, !!sj.use_v33s);
  if (sj.keep_live_nogod46) for (const id of ids('keep-live-nogod-46.json')) assert.ok(sw.skipV33s(id), id);
  if (sj.keep_v33r_newdrop28) for (const id of ids('keep-v33r-newdrop-28.json')) assert.ok(sw.skipV33s(id), id);
  assert.equal(sw.skipV33s('z1'), false);
});

test('评分开关：缺文件时全部按「不开」处理', () => {
  const sw = readScoreSwitch('/nonexistent-root');
  assert.equal(sw.useV33s, false);
  assert.equal(sw.skipV33s('z1'), false);
  assert.equal(sw.rollbackIds.size, 0);
});

test('46 首和 28 首互不重叠，且都在 v33s 结果里', { skip: MISSING_PRIVATE_DATA }, () => {
  const a = new Set(ids('keep-live-nogod-46.json'));
  for (const id of ids('keep-v33r-newdrop-28.json')) assert.ok(!a.has(id), id);
  for (const id of [...a]) assert.ok(fs.existsSync(path.join(ROOT, 'trial/results-local/v33s-claude-sonnet', `${id}.json`)) || fs.existsSync(path.join(ROOT, 'trial/results-local/v33r-claude-sonnet', `${id}.json`)), id);
});

test('评分开关：v33u 盖在 v33s 之后，46 / 28 首例外只挡 v33s、不挡 v33u；hide_lite_nolyrics 只在开着时生效', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-'));
  fs.mkdirSync(path.join(tmp, 'data/score-switch'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'data/score-switch.json'), JSON.stringify({ use_v33s: true, use_v33u: true, keep_live_nogod46: true, hide_lite_nolyrics: true }));
  fs.writeFileSync(path.join(tmp, 'data/score-switch/keep-live-nogod-46.json'), JSON.stringify({ ids: ['z1'] }));
  fs.writeFileSync(path.join(tmp, 'data/score-switch/hide-lite-nolyrics.json'), JSON.stringify({ ids: ['z9'] }));
  const sw = readScoreSwitch(tmp);
  assert.deepEqual(sw.overlays.map((o) => o.dir), ['v33s-claude-sonnet', 'v33u-claude-sonnet']);
  assert.equal(sw.overlays[0].skip('z1'), true);   // v33s 不盖 46 首
  assert.equal(sw.overlays[1].skip('z1'), false);  // v33u 放行
  assert.equal(sw.hideLite('z9'), true);
  assert.equal(sw.hideLite('z8'), false);
  fs.writeFileSync(path.join(tmp, 'data/score-switch.json'), JSON.stringify({ use_v33s: true, hide_lite_nolyrics: false }));
  const off = readScoreSwitch(tmp);
  assert.deepEqual(off.overlays.map((o) => o.i18n), ['v33s']);
  assert.equal(off.hideLite('z9'), false);         // 开关关着：名单不生效，一键恢复
});

test('仓库里的 hide-lite-nolyrics 名单：格式对（z + 数字）', () => {
  const f = path.join(ROOT, 'data/score-switch/hide-lite-nolyrics.json');
  if (!fs.existsSync(f)) return;
  const hide = ids('hide-lite-nolyrics.json');
  assert.ok(hide.length > 0);
  for (const id of hide.slice(0, 200)) assert.ok(/^z\d+$/.test(id), id);
});

test('评分开关：同组新评优先、已发布批次让位名单只在开着时生效', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-'));
  fs.mkdirSync(path.join(tmp, 'data/score-switch'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'data/score-switch/v33u-over-release.json'), JSON.stringify({ ids: ['z52192'] }));
  fs.writeFileSync(path.join(tmp, 'data/score-switch.json'), JSON.stringify({ prefer_v33u_in_group: true, v33u_over_release: true }));
  const on = readScoreSwitch(tmp);
  assert.equal(on.preferFresh, true);
  assert.equal(on.overrideRelease.has('z52192'), true);
  fs.writeFileSync(path.join(tmp, 'data/score-switch.json'), JSON.stringify({}));
  const off = readScoreSwitch(tmp);
  assert.equal(off.preferFresh, false);
  assert.equal(off.overrideRelease.size, 0);
});

test('仓库里的 v33u-over-release 名单只有 z52192', { skip: MISSING_PRIVATE_DATA }, () => {
  assert.deepEqual(ids('v33u-over-release.json'), ['z52192']);
});
