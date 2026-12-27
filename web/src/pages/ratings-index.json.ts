// 全屏播放页的神学评级标签：「编号 → 神学性总分」（只收有音源、已评鉴的歌）。播放队列存在本机，分数不放进队列里，免得评鉴更新后显示旧分。
import { songs } from '../lib/songs';
import { hasAudio } from '../lib/audio';

export function GET() {
  const out: Record<string, number> = {};
  for (const s of songs) if (s.evaluation && hasAudio(s.id)) out[s.id] = s.evaluation.theology;
  return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
