// 经文诗歌（D-214）：找出「基本照圣经原文唱」的歌。
// 歌词（爱赞美 songs.jsonl）和和合本逐字比对：歌词里能在同一节经文找到的连续 N 字片段算「出自经文」，
// 覆盖率 = 出自经文的字 ÷ 歌词总字数（重复的副歌只算一次）。结果写 data/scripture-songs.json，构建时 songs.ts 读。
// 用法：cd web && node scripts/scripture-songs.mjs [--min 0.5] [--sample]
import fs from 'node:fs';
import path from 'node:path';
import * as OpenCC from 'opencc-js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const args = process.argv.slice(2);
const MIN = Number(args[args.indexOf('--min') + 1]) || 0.5; // 覆盖率门槛
const N = 6; // 连续几个字算对上
const t2s = OpenCC.Converter({ from: 'tw', to: 'cn' });

// 歌词常见的写法和和合本不同：祢 / 袮 → 你，祂 / 牠 → 他，上帝 → 神
const norm = (s) => t2s(s).replace(/[祢袮妳]/g, '你').replace(/[祂牠她它]/g, '他').replace(/上帝/g, '神').replace(/[^一-鿿]/g, '');

// 书卷 USFM → 中文名，从 lib/bible.ts 的 BOOKS 读（joe / nah 在数据里是 JOL / NAM，同 lib/scripture.ts）
const BOOK_ZH = {};
for (const [, c, n] of fs.readFileSync(path.join(import.meta.dirname, '../src/lib/bible.ts'), 'utf8').matchAll(/\['(\w+)', '([^']+)', '[旧新]约'\]/g))
  BOOK_ZH[{ joe: 'JOL', nah: 'NAM' }[c] ?? c.toUpperCase()] = n;

const bible = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/bible/cuv-simp.json'), 'utf8')).books;
const gram = new Map(); // 6 字片段 → 出现过的「书 章」（最多记 8 处，再多就是套话，不拿来定出处）
for (const [b, chaps] of Object.entries(bible))
  for (const [c, verses] of Object.entries(chaps))
    for (const t of Object.values(verses)) {
      const s = norm(t.replace(/（[^）]*）/g, ''));
      for (let i = 0; i + N <= s.length; i++) { const g = s.slice(i, i + N); const at = `${b} ${c}`; const l = gram.get(g); if (!l) gram.set(g, [at]); else if (l.length <= 8 && !l.includes(at)) l.push(at); }
    }

const out = {};
const hist = new Array(11).fill(0);
for (const line of fs.readFileSync(path.join(ROOT, '.cache/zanmei/songs.jsonl'), 'utf8').split('\n')) {
  if (!line.trim()) continue;
  let r; try { r = JSON.parse(line); } catch { continue; }
  if (r.status !== 200 || !r.lyrics) continue;
  // 去掉「词曲：…」这类署名行、重复行
  const lines = [...new Set(r.lyrics.split('\n').filter((l) => !/[：:]/.test(l) || l.length > 20).map(norm).filter((l) => l.length >= 2))];
  const text = lines.join('|');
  const total = lines.reduce((a, l) => a + l.length, 0);
  if (total < 20) continue; // 太短的认不准
  const hit = new Uint8Array(text.length);
  const where = new Map();
  for (let i = 0; i + N <= text.length; i++) {
    const g = text.slice(i, i + N);
    if (g.includes('|')) continue;
    const refs = gram.get(g);
    if (!refs) continue;
    hit.fill(1, i, i + N);
    if (refs.length <= 8) for (const ref of refs) where.set(ref, (where.get(ref) ?? 0) + 1);
  }
  let cov = 0; for (let i = 0; i < text.length; i++) if (hit[i] && text[i] !== '|') cov++;
  const ratio = cov / total;
  hist[Math.floor(ratio * 10)]++;
  if (ratio < MIN) continue;
  // 主要出处：命中最多的几章（命中 ≥ 总命中的 20%）
  const tops = [...where.entries()].sort((a, b) => b[1] - a[1]);
  const refs = tops.filter(([, n]) => n >= (tops[0]?.[1] ?? 0) * 0.5).slice(0, 3).map(([k]) => { const [b, c] = k.split(' '); return `${BOOK_ZH[b] ?? b} ${c}`; });
  out[r.id] = { cov: Math.round(ratio * 100) / 100, refs };
  if (args.includes('--sample') && Math.random() < 0.02) console.log(r.id, r.title, r.artist, out[r.id]);
}
console.error('覆盖率分布（0–10%…100%）：', hist.join(' '), '  入选', Object.keys(out).length);
fs.writeFileSync(path.join(ROOT, 'data/scripture-songs.json'), JSON.stringify({ note: '经文诗歌（D-214）：web/scripts/scripture-songs.mjs 生成，键是爱赞美编号', min: MIN, songs: out }) + '\n');
