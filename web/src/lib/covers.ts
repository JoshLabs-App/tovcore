// 歌曲封面（D-68）：全部用自制封面，原专辑封面（data/covers.json，D-55）不再显示，只存档。
// 封面由 scripts/build-song-covers.mts 按 lib/genCover.ts 渲染成 webp 传到 R2，data/song-covers.json 记「歌曲编号 → 地址」。
// 新收的歌还没出图时返回 null（页面显示占位）；部署前跑一次那个脚本就补上。
import fs from 'node:fs';
import path from 'node:path';
import type { Song } from './songs';

const file = path.resolve(process.cwd(), '..', 'data/song-covers.json');
const COVERS: Record<string, string> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};

/** 这首歌的封面：{ url, album }（album 是第一张专辑名，只作图片说明用），还没出图就 null。 */
// 2026-10-07 停用（O-54，JOSHUA「不需要图片」）：封面改代码现画、按评分分级上色，R2 上的封面图删掉；新封面做好前一律返回 null（页面显示占位）。
const DISABLED = true;
export function coverOf(s: Song): { url: string; album: string } | null {
  if (DISABLED) return null;
  const url = COVERS[s.id];
  return url ? { url, album: s.albums[0] ?? '' } : null;
}
