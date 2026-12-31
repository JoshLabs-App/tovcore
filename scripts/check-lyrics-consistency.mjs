#!/usr/bin/env node
// 歌词双源对账（2026-12-31，源起 18348 误报「没歌词」）：
// 判断一首歌有没有歌词，必须同时查两源，任一源有就算有——
//   源 A：D1 歌词库（POST tovcore.com/api/db/rpc/tovcore_song_lyrics_v2）
//   源 B：R2 静态歌词包（dl.tovcore.com/lyrics/v1/s/<FNV 分片>.json，含时间轴 t）
// 另附 PPT 版（tovcore_ppt_current）单列：它空不等于没歌词，投影片会从歌词种子生成。
//
// 用法：
//   node scripts/check-lyrics-consistency.mjs 18348 10195   # 指定歌号
//   node scripts/check-lyrics-consistency.mjs --sample 20   # 从静态包随机抽 20 首对账
// 退出码：有歌两源皆空（真没歌词）时 1，其余 0。本脚本只读线上公开接口，不写任何数据。
const RPC = 'https://tovcore.com/api/db/rpc/';
const LYRICS_BASE = 'https://dl.tovcore.com/lyrics/v1/';

export function shard(songId) {
  let h = 0x811c9dc5;
  for (let i = 0; i < songId.length; i++) h = Math.imul(h ^ songId.charCodeAt(i), 0x01000193) >>> 0;
  return h % 1024;
}

async function rpc(fn, songId) {
  const r = await fetch(RPC + fn, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ args: { p_song_id: songId } }),
  });
  const j = await r.json().catch(() => ({}));
  if (j.error) throw new Error(`${fn}: ${j.error.message || r.status}`);
  return j.data ?? [];
}

const shardCache = new Map();
async function staticOf(songId) {
  const n = shard(songId);
  if (!shardCache.has(n)) {
    const r = await fetch(`${LYRICS_BASE}s/${n}.json`);
    shardCache.set(n, r.ok ? await r.json() : {});
  }
  return shardCache.get(n)[songId] ?? {};
}

export async function checkSong(songId) {
  const [db, st, ppt] = await Promise.all([
    rpc('tovcore_song_lyrics_v2', songId),
    staticOf(songId),
    rpc('tovcore_ppt_current', songId).catch(() => []),
  ]);
  const a = db.length, b = (st.l ?? []).length, t = (st.t ?? []).length;
  return { songId, db: a, static: b, timed: t, ppt: ppt.length, hasLyrics: a > 0 || b > 0 };
}

const args = process.argv.slice(2);
let ids = args.filter((a) => !a.startsWith('--'));
if (args.includes('--sample')) {
  const n = Number(args[args.indexOf('--sample') + 1]) || 20;
  const all = [];
  for (let s = 0; s < 1024; s += 64) {
    const r = await fetch(`${LYRICS_BASE}s/${s}.json`);
    if (r.ok) all.push(...Object.keys(await r.json()));
  }
  ids = [...new Set(all)].sort(() => 0.5 - Math.random()).slice(0, n);
}
if (!ids.length) { console.error('用法：check-lyrics-consistency.mjs <歌号...> | --sample N'); process.exit(2); }

let missing = 0, disagree = 0;
for (const id of ids) {
  const r = await checkSong(id);
  if (!r.hasLyrics) missing++;
  if ((r.db > 0) !== (r.static > 0)) disagree++;
  console.log(`${id}\tD1歌词库 ${r.db}\t静态包 ${r.static}（时间轴 ${r.timed}）\tPPT版 ${r.ppt}\t=> ${r.hasLyrics ? '有歌词' : '真没歌词'}`);
}
console.log(`共 ${ids.length} 首：真没歌词 ${missing} 首；两源不一致 ${disagree} 首（不一致≠没歌词，任一源有即算有）`);
process.exit(missing ? 1 : 0);
