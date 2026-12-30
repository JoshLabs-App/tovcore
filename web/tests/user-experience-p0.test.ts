import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
const read = (rel: string) => fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), rel), 'utf8');

test('cold start does not autoplay or auto-enter fullscreen; home shows list + big play', () => {
  const base = read('../src/layouts/Base.astro');
  assert.ok(!base.includes('playRadio(radio().lane)'), 'no cold-start autoplay');
  assert.ok(!base.includes("[data-pl-open]')?.click()"), 'no cold-start player open');
  const player = read('../src/scripts/player.ts');
  // 手机横屏例外（D-328 恢复，JOSHUA 2026-12-29「要跟手机横屏的那种感觉」）：粗指针 + 横向 + 高 ≤ 500px、正在放歌且在电台页 / 正在播放页才自动进同一舞台；冷启动 / 没在放不进
  assert.match(player, /landMq = matchMedia\('\(orientation: landscape\) and \(max-height: 500px\) and \(pointer: coarse\)'\)/, 'phone landscape stage is coarse-pointer small-height only');
  assert.match(player, /!current\(\) \|\| !isPlaying\(\)/, 'phone landscape stage needs a playing song');
  // 横屏小窗（会议共享）例外：只在横向 + 高 ≤ 640px 的小窗、且正在放歌时才自动铺满（D-492 恢复，JOSHUA 2026-12-29）；正常大窗口仍不自动进
  assert.match(player, /wideMq = matchMedia\('\(orientation: landscape\) and \(max-height: 640px\) and \(pointer: fine\)'\)/, 'small landscape window only');
  assert.match(player, /if \(!current\(\)\) return;\s*\n\s*wideAuto = true;/, 'mini stage needs a playing song');
  const radio = read('../src/components/RadioScreen.astro');
  assert.match(radio, /data-rd-bigplay/, 'always-visible big play button');
  assert.match(radio, /rd-home-list/, 'first-screen song list');
  assert.ok(!radio.includes('打开网页版 App'), 'no open-web-app link on web home');
  assert.ok(!radio.includes(":has(.rd-on:not([hidden])) .rd-hero { display: none; }"), 'hero play stays while playing');
});

test('MCP is out of main navigation, footer developer entry in plain language', () => {
  const desktop = read('../src/components/DesktopApp.astro');
  assert.ok(!desktop.includes('开放 MCP'), 'no MCP in desktop main nav');
  assert.match(desktop, /开发者：让 AI 助手帮你选歌（可选）/);
  const base = read('../src/layouts/Base.astro');
  assert.ok(!base.includes('开放 MCP'), 'no MCP jargon in layout');
  assert.match(base, /让 AI 助手帮你选歌（可选）/);
});

test('fullscreen always shows play/pause and back-to-list, Esc exits', () => {
  const full = read('../src/components/FullLayer.astro');
  assert.match(full, /返回列表/);
  assert.match(full, /data-fz-toggle/);
  assert.match(full, /Escape.*exitFull/s);
  assert.ok(!full.includes('setTimeout(() => exitB.classList.remove'), 'exit never fades out');
  const mini = read('../src/components/MiniPlayerButton.astro');
  assert.match(mini, /小窗播放/);
  assert.ok(!mini.includes('悬浮'));
});

test('desktop first screen shows list; back-to-list not covered by gesture layer', () => {
  const radio = read('../src/components/RadioScreen.astro');
  assert.match(radio, /@media \(min-width: 641px\) \{[^}]*--radio-stage-h: max\(360px, min\(56dvh/, 'desktop stage not full height');
  const full = read('../src/components/FullLayer.astro');
  assert.match(full, /html\.a-full\.fz-audio-lyrics\) \.fz-fg \{ pointer-events: none; \}/, 'gesture layer does not cover audio-fullscreen buttons');
  const player = read('../src/scripts/player.ts');
  assert.match(player, /querySelector<HTMLElement>\('\.rd-home-song'\)/, 'exit scrolls to first list item');
});
