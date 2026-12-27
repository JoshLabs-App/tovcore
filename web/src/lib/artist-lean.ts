// 音乐人的神学光谱位置（D-376 补 9 / 补 10）：有出处的传统标签优先，没有就用图谱的编辑判断。
// 音乐人页标签色、投票卡、电台「偏保守 / 偏灵恩」都用这一份（用户投票是运行时另算的，不在这里）。
import atlas from '../../../data/group-atlas.json';
import { leanOf, bandOf, scoreOf, BAND_SCORE, spectrumColor } from './spectrum';

export interface ArtistLean { band: 'cha' | 'mid' | 'con'; score: number; how: 'src' | 'judge' | 'preset'; color: string }
/** 没有位置时默认中间（补 14）：只给音乐人页显示用；artist-lean.json / groups.json 仍只列有位置的，客户端自己补默认 */
export const PRESET_LEAN: ArtistLean = { band: 'mid', score: 50, how: 'preset', color: spectrumColor(50) };
const JUDGED = new Map((atlas as unknown as { groups: { name: string; lean?: { band: 'cha' | 'mid' | 'con' } }[] }).groups.filter((g) => g.lean).map((g) => [g.name, g.lean!.band]));

export function artistLean(name: string, tradition?: { zh: string; en: string }): ArtistLean | undefined {
  const l = leanOf(tradition);
  if (l != null) { const score = scoreOf(l)!; return { band: bandOf(l) as ArtistLean['band'], score, how: /编辑判断/.test(tradition?.zh ?? '') ? 'judge' : 'src', color: spectrumColor(score) }; }
  const j = JUDGED.get(name);
  return j ? { band: j, score: BAND_SCORE[j], how: 'judge', color: spectrumColor(BAND_SCORE[j]) } : undefined;
}
