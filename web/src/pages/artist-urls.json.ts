// 音乐人名 → 音乐人页网址（播放页点歌手名跳过去用，JOSHUA 2026-10-08）：播放队列里只存名字，网址规则在服务端（lib/songs.ts artistUrl）
import { byArtist, artistRenamed, artistUrl } from '../lib/songs';

export function GET() {
  const m: Record<string, string> = {};
  for (const name of [...byArtist.keys(), ...artistRenamed.keys()]) m[name] = artistUrl(name) + '/';
  return new Response(JSON.stringify(m), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
