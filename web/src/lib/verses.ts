// 经文金句（D-56）：诗歌出处里的经文，按「被几首歌引用」排，首页轮播 + /verses 整页。
// 出处来自爱赞美的「相关经文」和评鉴里的经文引用（songs.ts 的 scripture），原文用 scripture.ts 的和合本 / WEB。
import { songs, type Song } from './songs';
import { passage, type Passage } from './scripture';
import { parseChineseRef } from './bible';

export interface Golden { ref: string; p: Passage; songs: Song[] }

const MAX_ZH = 90; // 金句要短：太长的段落不上展示区

const bySong = new Map<string, Song[]>();
for (const s of songs) for (const r of s.scripture) (bySong.get(r) ?? bySong.set(r, []).get(r)!).push(s);

/** 至少 2 首歌引用、1–2 节、和合本不超过 90 字的经文，引用多的在前。 */
export const goldenVerses: Golden[] = [...bySong]
  .filter(([, list]) => list.length >= 2)
  .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
  .flatMap(([ref, list]) => {
    const p = passage(ref);
    if (!p || p.zh.length > 2 || p.zh.reduce((n, [, t]) => n + t.length, 0) > MAX_ZH) return [];
    // 评鉴过的、评分高的歌排前面
    return [{ ref, p, songs: [...list].sort(byRatingCmp) }];
  });

/** 排序：神学性评分高的在前，没评的在后；同分按编号。 */
export function byRatingCmp(a: Song, b: Song) {
  return (b.evaluation?.theology ?? -1) - (a.evaluation?.theology ?? -1) || a.id.localeCompare(b.id, 'en', { numeric: true });
}
export const byRating = (list: Song[]) => [...list].sort(byRatingCmp);
// 诗篇第 1 节前的「（大卫的诗。）」是标题，不算经文
export const verseText = (pairs: [string, string][]) => pairs.map(([, t]) => t.replace(/^[（(][^）)]*[）)]\s*/, '')).join(' ');

// 每节经文一页（D-82）：短网址 /v/<书卷>-<章>-<节>[-<到节>]，如「约翰福音 3:16」→ /v/jhn-3-16
export const verseSlug = (ref: string): string | null => {
  const code = parseChineseRef(ref);
  const m = ref.match(/(\d+):(\d+)(?:\s*[-–—]\s*(\d+))?$/);
  return code && m ? [code, m[1], m[2], m[3]].filter(Boolean).join('-') : null;
};
export const verseUrl = (ref: string) => { const s = verseSlug(ref); return s ? `/v/${s}` : null; };
/** 有原文的每个引用 → 引用它的歌（评分高的在前）；写法不同但同一段的并成一页 */
export function verseSongs(): { ref: string; slug: string; p: Passage; songs: Song[] }[] {
  const out = new Map<string, { ref: string; slug: string; p: Passage; songs: Song[] }>();
  for (const [ref, list] of bySong) {
    const slug = verseSlug(ref), p = slug ? passage(ref) : null;
    if (!slug || !p) continue;
    const o = out.get(slug);
    if (o) o.songs = [...new Set([...o.songs, ...list])];
    else out.set(slug, { ref, slug, p, songs: list });
  }
  return [...out.values()].map((v) => ({ ...v, songs: [...v.songs].sort(byRatingCmp) }));
}
