// 模糊搜索（D-401，三端一样：安卓 Chinese.fold / Catalog.search，iOS Catalog.search）：
// 不分大小写、不管空格标点，你/妳/祢 他/祂 算一个字；繁体靠索引里那份繁体歌名对上。
const VARIANT: Record<string, string> = { 妳: '你', 祢: '你', 袮: '你', 禰: '你', 祂: '他' };

export const fold = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/[妳祢袮禰祂]/g, (c) => VARIANT[c]);

/** 查询拆成词，每个词 fold 过 */
export const words = (q: string) => q.trim().split(/\s+/).map(fold).filter(Boolean);

/** 跳字命中：查询的字按顺序都在，中间可以夹别的字，总跨度不超过查询长度的 2 倍；中文 2 字起、英文 4 字母起 */
export function loose(hay: string, k: string): boolean {
  if (k.length < (/[㐀-鿿]/.test(k) ? 2 : 4)) return false;
  for (let i = hay.indexOf(k[0]); i >= 0; i = hay.indexOf(k[0], i + 1)) {
    let n = 1;
    for (let j = i + 1, end = Math.min(hay.length, i + k.length * 2); j < end && n < k.length; j++) if (hay[j] === k[n]) n++;
    if (n === k.length) return true;
  }
  return false;
}

/** 打分：4 歌名开头 / 3 歌名含 / 2 别的字段含、或几个词各自都有 / 1 歌名跳字命中（「奇恩典」→ 奇异恩典）/ 0 没中。
 *  titles、rest 要先 fold 过（rest 里也放上歌名） */
export function score(titles: string[], rest: string, ws: string[]): number {
  const k = ws.join('');
  if (!k) return 0;
  if (titles.some((t) => t.startsWith(k))) return 4;
  if (titles.some((t) => t.includes(k))) return 3;
  if (rest.includes(k) || (ws.length > 1 && ws.every((w) => rest.includes(w)))) return 2;
  return titles.some((t) => loose(t, k)) ? 1 : 0;
}

/** 搜索索引的每一行 fold 一次存起来，不用每敲一个字都重算 4 万首 */
const memo = new WeakMap<object, { titles: string[]; rest: string }>();
export function folded(row: object, title: string, trad: string, ...more: string[]) {
  let f = memo.get(row);
  if (!f) {
    const titles = [fold(title), fold(trad)];
    f = { titles, rest: [...titles, ...more.map(fold)].join(' ') };
    memo.set(row, f);
  }
  return f;
}
