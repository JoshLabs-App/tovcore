import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const PAGE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/pages/slides/effects.astro');
const src = fs.readFileSync(PAGE, 'utf8');

// 回归门禁：63c52b459 误删全屏三段 CSS，用户点卡片全屏后画布缩成左上角
// 300x150、歌词 16px 小字（「现在打开全屏它就出错。没有展示对。」2026-12-27）。
test('effects gallery fullscreen layer keeps its CSS (canvas fills, lyric centered large)', () => {
  assert.match(src, /#fx-full\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;/, '#fx-full fixed inset 0');
  assert.match(src, /#fx-full\[hidden\]\s*\{[^}]*display:\s*none;/, '#fx-full[hidden] display none');
  assert.match(src, /#fx-full-canvas\s*\{[^}]*position:\s*absolute;[^}]*width:\s*100%;[^}]*height:\s*100%;/, '#fx-full-canvas fills layer');
  assert.match(src, /#fx-full-lyric\s*\{[^}]*position:\s*absolute;[^}]*display:\s*flex;[^}]*font-size:\s*clamp\(/, '#fx-full-lyric centered large text');
  // 投影字号（追加十四 JOSHUA「有点大了…黄金比例是75吗」）：全屏两行示例
  // 与投屏页 ≤2 行同档 11.5vmin，文字区中间 75% 宽（左右各 12.5%）。
  assert.match(src, /#fx-full-lyric\s*\{[^}]*font-size:\s*clamp\(44px,\s*11\.5vmin,\s*155px\)/, '#fx-full-lyric projection size 11.5vmin');
  assert.match(src, /#fx-full-lyric\s*\{[^}]*padding:\s*11vh 12\.5vw/, '#fx-full-lyric middle 75% width');
  assert.ok(!src.includes('6.2vmin'), 'no old 6.2vmin small lyric size');
  assert.match(src, /id="fx-full" hidden/, 'fullscreen layer starts hidden');
  assert.match(src, /requestFullscreen/, 'openFull requests fullscreen');
});
