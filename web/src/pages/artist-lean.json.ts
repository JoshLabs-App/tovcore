// 播放时的光谱色（D-376 补 11）：音乐人 → [光谱 cha / mid / con, 有出处 1 / 0, 位置 0–100]，只列有位置的（有出处标签或图谱编辑判断）。
// 读的一方：scripts/lean.ts（播放条、电台正在放）；没出处的再用用户票盖。
import profiles from '../../../data/artist-profiles.json';
import { byArtist, artistProfileName } from '../lib/songs';
import { artistLean } from '../lib/artist-lean';

export function GET() {
  const PROF = (profiles as unknown as { artists: Record<string, { tradition?: { zh: string; en: string }; same?: string }> }).artists;
  const out: Record<string, [string, number, number]> = {};
  for (const a of byArtist.keys()) {
    if (!a) continue;
    let p = PROF[a] ?? PROF[artistProfileName.get(a) ?? '']; if (p?.same) p = PROF[p.same];
    const l = artistLean(a, p?.tradition);
    if (l) out[a] = [l.band, l.how === 'src' ? 1 : 0, l.score];
  }
  return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
