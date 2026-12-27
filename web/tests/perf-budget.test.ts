import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

test('静态构建产物与字体带 immutable 长期缓存头', () => {
  const h = read('public/_headers');
  assert.match(h, /\/_astro\/\*[\s\S]*Cache-Control:\s*public,\s*max-age=31536000,\s*immutable/);
  assert.match(h, /\/fonts\/\*[\s\S]*Cache-Control:\s*public,\s*max-age=31536000,\s*immutable/);
});

test('Service Worker 对 /_astro/ 和 /fonts/ 走独立静态缓存优先策略，/app/ 走 SWR', () => {
  const sw = read('public/sw.js');
  assert.match(sw, /tovcore-static-v1/);
  assert.match(sw, /caches\.match\(req/);
  assert.match(sw, /APP_SHELL[\s\S]*e\.waitUntil\(net\)/);
  assert.doesNotMatch(sw, /req\.mode === 'navigate'[\s\S]*cache:\s*'no-cache'/);
});

test('浏览器端音频脚本已拆分大表至 /audio-map.json，不再直接静态打包 421KB 映射', () => {
  const player = read('src/scripts/player.ts');
  assert.match(player, /from '\.\/audio-client'/);
  assert.doesNotMatch(player, /from '\.\.\/lib\/audio'/);
  const reco = read('src/scripts/reco.ts');
  assert.match(reco, /from '\.\/audio-client'/);
  assert.doesNotMatch(reco, /from '\.\.\/lib\/audio'/);
  assert.match(read('src/pages/audio-map.json.ts'), /export function GET/);
});

test('主标题字体子集控制在 450KB 以内', () => {
  const bytes = statSync(join(root, 'public/fonts/TovCoreTitle-Bold.woff2')).size;
  assert.ok(bytes > 0 && bytes <= 450 * 1024, `TovCoreTitle-Bold.woff2 过大: ${bytes} bytes`);
});

test('试听封面图带明确宽高以防止布局偏移', () => {
  assert.match(read('src/lib/ssr/song-render.ts'), /hqdefault\.jpg"[^>]*width="480" height="360"/);
  assert.match(read('src/components/SongLinks.astro'), /mqdefault\.jpg"[^>]*width="320" height="180"/);
});

test('音频起播性能门禁：预建连非匿名连接池 + 双卡座预缓冲 + 零等待点播', () => {
  const base = read('src/layouts/Base.astro');
  assert.match(base, /<link rel="preconnect" href="https:\/\/play\.izanm\.org"\s*\/>/);
  assert.match(base, /<link rel="preconnect" href="https:\/\/play\.j53\.net"\s*\/>/);
  const player = read('src/scripts/player.ts');
  assert.match(player, /const deckA = makeAudioDeck\(\)/);
  assert.match(player, /const deckB = makeAudioDeck\(\)/);
  assert.match(player, /export async function playIds\(/);
});
