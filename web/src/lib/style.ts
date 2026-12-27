// 音乐风格（D-297）：本机模型打底（harvest/song_style.py → data/song-styles.json），没有就不带。
// D-319 起一首可以有多个风格（1–3 个，第一个是主要的）：文件值是数组；旧格式单个字符串也照收，统一成数组。
// 年代（D-294）见 lib/era.ts。
import fs from 'node:fs';
import path from 'node:path';
export { STYLES, SOUNDS } from './style-names';
import { songs } from './songs';
import { songRev } from './revisions-data';

const file = path.resolve(process.cwd(), '../data/song-styles.json');
const raw: Record<string, string | string[]> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).styles : {};
const map: Record<string, string[]> = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, (Array.isArray(v) ? v : [v]).filter(Boolean)]));
/** 风格开关（D-297）：2026-10-10 全库标完、JOSHUA「跑完就打开开关上线」，已打开 */
export const STYLE_LIVE = true;
// 儿童专辑（O-229）：LRC 头部「系列：儿童诗歌」认出的整张儿童专辑 + 赞美之泉儿童（data/series.json，harvest/series.py）。
// 这些专辑里的歌一定带「儿童诗歌」：只在儿童专辑里的放第一个，也收在别的专辑里的（老圣诗进了儿童诗集）放最后。
const seriesFile = path.resolve(process.cwd(), '../data/series.json');
const seriesData: { kids_albums?: string[]; series?: { group: string; albums: string[] }[] } = fs.existsSync(seriesFile) ? JSON.parse(fs.readFileSync(seriesFile, 'utf8')) : {};
const KIDS_ALBUMS = new Set([...(seriesData.kids_albums ?? []), ...(seriesData.series ?? []).filter((x) => x.group === 'kids').flatMap((x) => x.albums)]);
let kids: Map<string, boolean> | null = null;
function kidsOf(id: string): boolean | undefined {
  if (!kids) {
    kids = new Map();
    for (const s of songs) {
      const k = s.albums.filter((a) => KIDS_ALBUMS.has(a)).length;
      if (k) kids.set(s.id, k === s.albums.length);
    }
  }
  return kids.get(id);
}
/** 全部风格（第一个是主要的）：AI 打的 + 儿童专辑的「儿童诗歌」，没有是空数组 */
export const stylesOf = (id: string): string[] => {
  if (!STYLE_LIVE) return [];
  const ai = map[id] ?? [], k = kidsOf(id);
  if (k === undefined || ai[0] === 'children') return ai;
  const rest = ai.filter((x) => x !== 'children');
  return k ? ['children', ...rest].slice(0, 3) : [...rest.slice(0, 2), 'children'];
};
/** AI 打的主要风格 */
export const styleOf = (id: string): string | undefined => stylesOf(id)[0];

// 按音乐人带风格（D-306 ④）：有 AI 风格的歌里某一种占 ≥70%（至少 3 首）就是这个音乐人的多数风格，给没标风格的歌打底。
// D-319 起只看每首的第一个（主要风格）。catalog.json 的 styles 仍只放 AI 打的（App 自己算多数），网站的列表 / 歌曲页 / 推荐池用 songStyles。
let majority: Map<string, string> | null = null;
export function artistStyleOf(artist: string): string | undefined {
  if (!STYLE_LIVE) return undefined;
  if (!majority) {
    const n = new Map<string, Map<string, number>>();
    for (const s of songs) {
      const st = stylesOf(s.id)[0];
      if (!st || !s.artist) continue;
      const m = n.get(s.artist) ?? new Map<string, number>(); m.set(st, (m.get(st) ?? 0) + 1); n.set(s.artist, m);
    }
    majority = new Map();
    for (const [a, m] of n) {
      const total = [...m.values()].reduce((x, y) => x + y, 0), [top, c] = [...m].sort((x, y) => y[1] - x[1])[0];
      if (total >= 3 && c >= 0.7 * total) majority.set(a, top);
    }
  }
  return majority.get(artist);
}
/** 这首歌的全部风格（构建时，第一个是主要的）：直接改过的（D-303 / D-310）> AI 打的 > 音乐人多数风格；用户票在浏览器里再盖（scripts/tagvote.ts） */
export const songStyles = (s: { id: string; artist: string }): string[] => {
  const r = songRev(s.id, 'style');
  if (typeof r === 'string') return [r];
  if (Array.isArray(r)) return r.filter((x): x is string => typeof x === 'string' && !!x);
  const a = stylesOf(s.id);
  if (a.length) return a;
  const m = artistStyleOf(s.artist);
  return m ? [m] : [];
};
/** 这首歌的主要风格 */
export const songStyle = (s: { id: string; artist: string }): string | undefined => songStyles(s)[0];
