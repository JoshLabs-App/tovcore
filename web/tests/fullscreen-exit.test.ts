import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const read = (rel: string) => fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), rel), 'utf8');

// 回归门禁：JOSHUA 2026-12-27 iPhone 报「在我的歌单中有一个全屏，点了，就不能够退出，找不到退出的」。
// 根因 FullLayer 把退出 × 藏掉、只靠转回竖屏/Esc；iPhone 没 Esc、转屏可能被锁。
test('every fullscreen surface has a visible touch exit', () => {
  const full = read('../src/components/FullLayer.astro');
  assert.match(full, /class="fz-exit on"/, 'fullscreen layer exit button always visible');
  assert.match(full, /exitB\.addEventListener\('click'.*P\.exitFull\(\)/, 'exit button calls exitFull');
  assert.match(full, /fg\.addEventListener\('pointerdown'.*showExit\(\)/s, 'touch re-shows exit button');
  assert.ok(!full.includes('全屏不要 ×'), 'old no-exit rule removed');

  const proj = read('../../workers/tovcore-sync/src/slide-projector.ts');
  assert.match(proj, /id="fs-exit"/, 'projector exit button exists');
  assert.match(proj, /pseudoFs/, 'projector pseudo-fullscreen fallback for iPhone Safari');
  assert.match(proj, /touchstart',fsWake/, 'projector touch wakes controls');

  const fx = read('../src/pages/slides/effects.astro');
  assert.match(fx, /id="fx-full-close">✕/, 'effects fullscreen exit labelled');
  assert.match(fx, /#fx-full-close \{[^}]*min-height: 44px/, 'effects exit touch target 44px');

  const show = read('../src/pages/show.astro');
  assert.match(show, /touchstart', wake/, 'show touch wakes exit button');
  assert.ok(!show.includes('fsBtn.hidden = true'), 'show never hides the only exit on iPhone');
});
