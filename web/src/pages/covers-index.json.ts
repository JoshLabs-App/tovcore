// 音乐模式（D-63）：歌单页只有歌曲编号，播放器要画封面时读这份「编号 → 封面分级」（D-91，只收评过、有音源的歌；没有的就是未评）。
import { songs } from '../lib/songs';
import { tierOf, type Tier } from '../lib/tier';
import { hasAudio } from '../lib/audio';

export function GET() {
  const out: Record<string, Tier> = {};
  for (const s of songs) {
    if (!hasAudio(s.id) || !s.evaluation) continue;
    out[s.id] = tierOf(s.evaluation.theology);
  }
  return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
