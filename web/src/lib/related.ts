// 歌曲页「相关诗歌」+ 排行名次 + 同类百分位（D-105，学豆瓣「喜欢这部电影的人也喜欢」「好于 99% 剧情片」）。
// 只按歌本身的资料连：同一章经文 > 同一音乐人 > 同主题（越少见的主题分越高），不按个人喜好推。构建时算，不加接口。
import { songs, evaluatedSongs, type Song } from './songs';
import { byRating } from './verses';

// 内容提示类标签不算主题（同 song/[id].astro 的 NOTICE_TAGS）
const NOTICE = new Set(['宣告式语言', '亲密关系语言', '物质祝福', '翻译作品']);
const MAX_LIST = 3000; // 太泛的分组（几千首都有的主题）不拿来连，连出来等于随机
const BIG = 300; // 超过这么多首的分组：只给已有候选加分，新候选最多补 NEW_FROM_BIG 首（不然每页要排几千首，2.2 万页构建慢 5 分钟）
const NEW_FROM_BIG = 40;
const ORD = new Map(songs.map((x, i) => [x, i])); // 同分按目录顺序，数字比较比 localeCompare 快得多
const chapter = (ref: string) => ref.replace(/[:：].*$/, '').trim(); // 「路加福音 15:11」→「路加福音 15」

const group = (keys: (s: Song) => string[]) => {
  const m = new Map<string, Song[]>();
  for (const s of songs) for (const k of new Set(keys(s))) if (k) (m.get(k) ?? m.set(k, []).get(k)!).push(s);
  return m;
};
let idx: { chap: Map<string, Song[]>; artist: Map<string, Song[]>; topic: Map<string, Song[]> } | null = null;
const index = () =>
  (idx ??= {
    chap: group((s) => s.scripture.map(chapter)),
    artist: group((s) => [s.artist]),
    topic: group((s) => s.topics.filter((t) => !NOTICE.has(t))),
  });

export type Why = { kind: 'scripture' | 'artist' | 'topic'; label: string };
export interface Related { song: Song; why: Why }

/** 相关诗歌，最多 n 首；同名的（其他版本、英中对照）另有栏目，这里不重复 */
export function relatedSongs(s: Song, n = 8): Related[] {
  const { chap, artist, topic } = index();
  const score = new Map<Song, { sc: number; why: Why; best: number }>();
  const add = (list: Song[] | undefined, w: number, why: Why) => {
    if (!list || list.length > MAX_LIST) return;
    let fresh = list.length > BIG ? NEW_FROM_BIG : Infinity;
    for (const x of list) {
      if (x === s || x.title === s.title) continue;
      const cur = score.get(x);
      if (!cur) { if (fresh-- > 0) score.set(x, { sc: w, why, best: w }); }
      else { cur.sc += w; if (w > cur.best) { cur.best = w; cur.why = why; } }
    }
  };
  // 小分组先加（它们的歌都进候选），大分组后加（主要给已有候选加分）
  const jobs: [Song[] | undefined, number, Why][] = [];
  for (const c of new Set(s.scripture.map(chapter))) { const l = chap.get(c); jobs.push([l, l && l.length <= 200 ? 3 : 1.5, { kind: 'scripture', label: c }]); }
  if (s.artist) jobs.push([artist.get(s.artist), 2, { kind: 'artist', label: s.artist }]);
  for (const t of s.topics) {
    if (NOTICE.has(t)) continue;
    const l = topic.get(t);
    jobs.push([l, l ? 3 / Math.log10(10 + l.length) : 0, { kind: 'topic', label: t }]); // 50 首的主题 ≈1.7，2000 首 ≈0.9
  }
  jobs.sort((a, b) => (a[0]?.length ?? 0) - (b[0]?.length ?? 0));
  for (const [l, w, why] of jobs) add(l, w, why);
  const sorted = [...score]
    .map(([x, v]) => ({ x, v: v.sc + (x.lang === s.lang ? 0.3 : 0) + (x.evaluation ? 0.2 : 0), why: v.why }))
    .sort((a, b) => b.v - a.v || ORD.get(a.x)! - ORD.get(b.x)!);
  // 同一个理由（同一章经文 / 同一音乐人 / 同一主题）最多 3 首，让几种关联都露面；不够再补
  const per = new Map<string, number>(), out: typeof sorted = [], rest: typeof sorted = [];
  for (const r of sorted) {
    if (out.length >= n) break;
    const k = r.why.kind + r.why.label, c = per.get(k) ?? 0;
    if (c < 3) { out.push(r); per.set(k, c + 1); } else if (rest.length < n) rest.push(r);
  }
  return [...out, ...rest].slice(0, n).map(({ x, why }) => ({ song: x, why }));
}

const ranked = byRating(evaluatedSongs.filter((s) => s.evaluation));
/** 在「评分最高」排行里第几名，同分并列（没评的返回 0） */
// 构建时 4 万多首歌每首都要查排名：先排好分数，二分查找，结果与逐个过滤完全一致
const ascScores = (list: Song[]) => list.map((x) => x.evaluation!.theology).sort((a, b) => a - b);
const countBelow = (a: number[], v: number) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; } return lo; };
const countAtMost = (a: number[], v: number) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= v) lo = m + 1; else hi = m; } return lo; };
const allScores = ascScores(ranked);
export const rankOf = (s: Song) => (s.evaluation ? 1 + allScores.length - countAtMost(allScores, s.evaluation.theology) : 0);
const MIN_POOL = 20; // 可比的不到 20 首，百分比没意义，不显示

const byTopic = new Map<string, number[]>();
const topicScores = (t: string) => byTopic.get(t) ?? byTopic.set(t, ascScores(ranked.filter((x) => x.topics.includes(t)))).get(t)!;

/** 神学性高于百分之几的同类诗歌：主主题里已评的够 MIN_POOL 首就和同主题比，否则和全部已评的比；还不够返回 null */
export function percentileOf(s: Song): { pct: number; topic: string } | null {
  const v = s.evaluation?.theology;
  if (v == null) return null;
  const main = s.topics.find((t) => !NOTICE.has(t)) ?? '';
  const peers = main ? topicScores(main) : [];
  const [pool, topic] = peers.length >= MIN_POOL ? [peers, main] : [allScores, ''];
  if (pool.length < MIN_POOL) return null;
  const lower = countBelow(pool, v);
  return { pct: Math.floor((lower / (pool.length - 1)) * 100), topic };
}
