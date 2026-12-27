// 合并掉的旧歌曲编号 → 现在的编号（O-83）：歌曲页旧网址跳转（functions/song）、歌单里存的旧编号（store.ts songIndex）用
import { songAlias } from '../lib/songs';

export function GET() {
  return new Response(JSON.stringify(Object.fromEntries(songAlias)), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
