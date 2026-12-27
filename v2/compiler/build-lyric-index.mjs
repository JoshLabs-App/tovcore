#!/usr/bin/env node
// 歌词全文检索索引构建（本机离线跑，零费用，只读本机歌词总表）：
//   node --experimental-strip-types v2/compiler/build-lyric-index.mjs [--out .cache/lyric-search] [--lyrics .cache/lyrics-static]
// 输入：.cache/lyrics-static/lyrics.jsonl（采集 / 用户歌词）+ timed.jsonl（时间轴歌词，取文字）
// 输出：<out>/meta.json（歌号表）+ <out>/b/<0..255>.json（词 → 差分歌序号）。传 R2 用 uv run harvest/lyric_search_publish.py（分片传到 lyrics/v1/<meta.base>/b/，meta 最后传）。
// 切词规则、规范化与客户端共用 v2/shared/lyric-search.ts，保证两端一致。
import { createReadStream, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LYRIC_SEARCH_SHARDS, LYRIC_SEARCH_VERSION, encodePostings, gramShard, lyricGrams, lyricNorm } from '../shared/lyric-search.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const OUT = resolve(ROOT, arg('--out', '.cache/lyric-search'));
const SRC = resolve(ROOT, arg('--lyrics', '.cache/lyrics-static'));

async function* rows(file) {
  if (!existsSync(file)) return;
  const rl = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
  for await (const line of rl) { if (line.trim()) { try { yield JSON.parse(line); } catch {} } }
}

const texts = new Map(); // 歌号 -> 规范化后的歌词全文（原文 + 译文 + 时间轴文字拼在一起）
const add = (id, raw) => {
  if (!id || !raw) return;
  const n = lyricNorm(String(raw).replace(/\[[0-9:.]+\]/g, ''));
  if (n) texts.set(String(id), (texts.get(String(id)) || '') + n);
};
for await (const r of rows(join(SRC, 'lyrics.jsonl'))) add(r.song_id, r.body);
for await (const r of rows(join(SRC, 'timed.jsonl'))) { add(r.song_id, r.lrc); add(r.song_id, r.trans); }

const ids = [...texts.keys()];
const post = new Map(); // 词 -> 歌序号[]（升序）
ids.forEach((id, i) => {
  for (const g of lyricGrams(texts.get(id))) {
    let l = post.get(g);
    if (!l) post.set(g, (l = []));
    l.push(i);
  }
});

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'b'), { recursive: true });
const shards = Array.from({ length: LYRIC_SEARCH_SHARDS }, () => ({}));
for (const [g, list] of post) shards[gramShard(g)][g] = encodePostings(list);
let bytes = 0, maxShard = 0;
shards.forEach((s, n) => {
  const json = JSON.stringify(s);
  bytes += json.length; maxShard = Math.max(maxShard, json.length);
  writeFileSync(join(OUT, 'b', `${n}.json`), json);
});
const builtAt = new Date().toISOString();
const base = `search/${builtAt.replace(/[-:T]/g, '').slice(0, 12)}`; // 例 search/202612231600
const meta = JSON.stringify({ v: LYRIC_SEARCH_VERSION, shards: LYRIC_SEARCH_SHARDS, songs: ids.length, builtAt, base, ids });
writeFileSync(join(OUT, 'meta.json'), meta);
console.log(`歌词索引：${ids.length} 首、${post.size} 个词、分片 ${LYRIC_SEARCH_SHARDS} 个（共 ${(bytes / 1048576).toFixed(1)}MB，最大一片 ${(maxShard / 1024).toFixed(0)}KB），meta ${(meta.length / 1024).toFixed(0)}KB → ${OUT}`);
