// 自制歌曲封面出图（D-68 / O-39）：每首歌按 genCover() 渲染成 512px webp，传到 R2 tovcore-media 的 song-covers/，
// data/song-covers.json 记「歌曲编号 → 图片地址」，网站和 App 的 coverOf() 读它。
// 文件名是 SVG 内容的哈希：规格不变就跳过，改了规格重跑只传变了的。
//
// 用法（先 `npm run dev`，脚本从本机读歌曲目录 /app/catalog.json）：
//   npx tsx scripts/build-song-covers.mts            全部
//   npx tsx scripts/build-song-covers.mts --dry 3    只在 /tmp 出 3 张看看，不上传
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { genCover } from '../src/lib/genCover.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const MANIFEST = path.join(ROOT, 'data/song-covers.json');
const BASE = process.env.TOVCORE_DEV ?? 'http://localhost:4321';
const ACCOUNT = 'YOUR_CLOUDFLARE_ACCOUNT_ID';
const BUCKET = 'tovcore-media';
const PUBLIC = 'https://dl.tovcore.com';
const dryIdx = process.argv.indexOf('--dry');
const dry = dryIdx > 0 ? Number(process.argv[dryIdx + 1] ?? 3) : 0;

const token = fs.readFileSync(path.join(os.homedir(), '.config/cloudflare/token'), 'utf8').trim();
const manifest: Record<string, string> = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : {};
const save = () => fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 1) + '\n');

const catalog = await (await fetch(`${BASE}/app/catalog.json`)).json();
let list: { id: string; title: string; artist: string }[] = catalog.songs;
if (dry) list = list.slice(0, dry);

const uploaded = new Map<string, Promise<void>>(); // 同一张图（同名同音乐人）只传一次
let done = 0, skipped = 0, sent = 0;

async function one(s: { id: string; title: string; artist: string }) {
  // 只放歌名不放音乐人：同一张图要在 48px 列表到播放器大图都用，小图上音乐人那行看不清
  const svg = genCover(s.title, s.artist, 'title');
  const key = crypto.createHash('sha1').update(svg).digest('hex').slice(0, 16);
  const url = `${PUBLIC}/song-covers/${key}.webp`;
  if (!dry && manifest[s.id] === url) { skipped++; return; }
  if (!uploaded.has(key)) {
    uploaded.set(key, (async () => {
      const webp = await sharp(Buffer.from(svg)).resize(512, 512).webp({ quality: 82 }).toBuffer();
      if (dry) { fs.writeFileSync(path.join(os.tmpdir(), `${s.id}.webp`), webp); console.log(path.join(os.tmpdir(), `${s.id}.webp`)); return; }
      for (let tries = 0; ; tries++) {
        const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/buckets/${BUCKET}/objects/song-covers/${key}.webp`, {
          method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/webp' }, body: webp,
        });
        if (r.ok) break;
        // 429 = Cloudflare 接口限流（约 5 分钟 1200 次），等一分钟再来；别的错误重试 3 次
        if (r.status !== 429 && tries >= 3 || tries >= 12) throw new Error(`上传失败 ${s.id} ${r.status} ${await r.text()}`);
        await new Promise((ok) => setTimeout(ok, r.status === 429 ? 60000 : 2000 * (tries + 1)));
      }
      sent++;
    })());
  }
  await uploaded.get(key);
  if (!dry) manifest[s.id] = url;
}

const queue = [...list];
await Promise.all(Array.from({ length: 4 }, async () => {
  while (queue.length) {
    await one(queue.shift()!);
    if (++done % 100 === 0) { if (!dry) save(); console.log(`${done}/${list.length}（上传 ${sent}，跳过 ${skipped}）`); }
  }
}));
// 目录里已经没有的歌，从对照表里删掉
if (!dry) {
  const ids = new Set(list.map((s) => s.id));
  for (const id of Object.keys(manifest)) if (!ids.has(id)) delete manifest[id];
  save();
}
console.log(`完成 ${done}/${list.length}（上传 ${sent}，跳过 ${skipped}）`);
