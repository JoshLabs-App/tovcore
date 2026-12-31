// 歌词双源一致性契约（2026-12-31，源起《抬起我的头》18348 误报「没歌词」）：
// TovCore 歌词有两套存放——D1 歌词库 tovcore_lyrics（用户发布/采集入库）与
// R2 静态歌词包 lyrics/v1/s/<分片>.json（D-475，采集歌词与时间轴歌词）。
// 判断一首歌「有没有歌词」必须两源都查：只查一源会把 1,969 首「静态包有、库里无」
// 的歌误判成没歌词（2026-12-31 全库对账数字，见 docs/CHECK-SYSTEM.md）。
// 本测试守住两个消费端的双源合并实现，防止以后有人改回单源查询。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const web = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const worker = (p: string) => readFileSync(new URL(`../../workers/tovcore-sync/src/${p}`, import.meta.url), 'utf8');

test('网页端 songLyrics 必须合并 D1 歌词库与 R2 静态歌词包两源', () => {
  const src = web('scripts/staticlyrics.ts');
  assert.ok(src.includes('tovcore_song_lyrics_v2'), '必须查 D1 歌词库 RPC');
  assert.ok(src.includes('LYRICS_BASE'), '必须读 R2 静态歌词包');
  assert.ok(src.includes('lyricsFile('), '必须按分片读静态歌词');
  assert.ok(src.includes('inDb'), '静态歌词必须按 id 与库内去重后合并，不能只取一源');
});

test('投影片 lyricCandidates 必须同时查 D1 歌词库与 R2 静态歌词包', () => {
  const src = worker('mcp-slides.ts');
  assert.ok(src.includes('tovcore_lyrics'), '必须查 D1 歌词库');
  assert.ok(src.includes('staticLyricsOf'), '必须读 R2 静态歌词包');
  assert.ok(src.includes('lyrics/v1/s/'), '静态歌词包路径必须与网页端同一套');
});

test('两端静态分片算法必须一致（FNV-1a 32 位 % 1024）', () => {
  for (const src of [web('scripts/staticlyrics.ts'), worker('mcp-slides.ts')]) {
    assert.ok(src.includes('0x811c9dc5'), 'FNV-1a 初值必须一致');
    assert.ok(src.includes('% 1024'), '分片数必须一致');
  }
});

test('歌曲页歌词区必须走双源合并的 songLyrics，不许直查单源', () => {
  const src = readFileSync(new URL('../components/UserLyrics.astro', import.meta.url), 'utf8');
  assert.ok(src.includes('songLyrics('), '歌词区必须用双源合并入口');
  assert.ok(!src.includes('tovcore_song_lyrics_v2'), '不许绕过合并层直查 D1 单源');
});
