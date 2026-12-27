// 音乐人页自动概况 + 代表歌曲（D-280）：全部从目录算，不编内容。网站音乐人页和 /app/catalog.json（给 iOS / 安卓）用同一份，三端一致。
import { type Song, langGroup } from './songs';
import { hasAudio, audioId } from './audio';
import { tagsOf } from './tempo';
import { byRatingCmp } from './verses';

export interface ArtistStats {
  zh: number; en: number; // 中文 / 英文首数（韩日算中文这一组，同 langGroup）
  rated: number; // 已有神学评鉴的首数
  avg: number | null; // 已评歌的神学平均分（10 分制一位小数）；没评过的为 null
  themes: string[]; // 最常唱的主题 code（最多 3 个，至少 2 首才算），名字见 taxonomy.themes
}

export function artistStats(list: Song[]): ArtistStats {
  const rated = list.filter((s) => s.evaluation);
  const avg = rated.length ? Math.round((rated.reduce((t, s) => t + s.evaluation!.theology, 0) / rated.length) * 10) / 10 : null;
  const n = new Map<string, number>();
  for (const s of list) for (const c of tagsOf(s.id, audioId(s.id), s.topics ?? []).themes ?? []) n.set(c, (n.get(c) ?? 0) + 1);
  const themes = [...n].filter(([, k]) => k >= 2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([c]) => c);
  return { zh: list.filter((s) => langGroup(s) === 'zh').length, en: list.filter((s) => langGroup(s) === 'en').length, rated: rated.length, avg, themes };
}

/** 代表歌曲：编辑在 artist-profiles.json 写了 signature 就用它（目录里找得到的），否则取能播的里评分最高的 5 首（同名只留一首） */
export function artistTop(list: Song[], signature?: string[]): string[] {
  if (signature?.length) {
    const ids = new Set(list.map((s) => s.id));
    const sig = signature.filter((id) => ids.has(id));
    if (sig.length) return sig.slice(0, 5);
  }
  const seen = new Set<string>(), out: string[] = [];
  for (const s of [...list].filter((s) => s.evaluation && hasAudio(s.id)).sort(byRatingCmp)) {
    const t = s.title.replace(/\s+/g, '').toLowerCase();
    if (seen.has(t)) continue;
    seen.add(t); out.push(s.id);
    if (out.length === 5) break;
  }
  return out;
}
