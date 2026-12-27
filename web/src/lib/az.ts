// 音乐人 A–Z（D-405）：中文名取拼音首字母，和英文名混排；构建时算好
// 拼音首字母用 ICU 拼音排序的分界字判断（每个字母拼音最靠前的字）
const zh = new Intl.Collator('zh-u-co-pinyin');
const BOUNDS: [string, string][] = [
  ['A', '阿'], ['B', '八'], ['C', '嚓'], ['D', '哒'], ['E', '妸'], ['F', '发'], ['G', '旮'], ['H', '哈'], ['J', '讥'], ['K', '咔'],
  ['L', '垃'], ['M', '妈'], ['N', '拏'], ['O', '噢'], ['P', '妑'], ['Q', '七'], ['R', '呥'], ['S', '仨'], ['T', '它'], ['W', '屲'],
  ['X', '夕'], ['Y', '丫'], ['Z', '帀'],
];
const isHan = (c: string) => /\p{Script=Han}/u.test(c);

export function azLetter(name: string): string {
  const c = [...name.trim()].find((x) => /[\p{L}\p{N}]/u.test(x)) ?? '';
  if (/[a-z]/i.test(c)) return c.toUpperCase();
  if (!isHan(c)) return '#';
  let l = '#';
  for (const [k, b] of BOUNDS) if (zh.compare(c, b) >= 0) l = k; else break;
  return l;
}

/** 按字母分组，字母内按名字排（英文不分大小写，汉字按拼音）；「#」放最后 */
export function azGroups<T>(list: T[], name: (x: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const x of list) { const l = azLetter(name(x)); (m.get(l) ?? m.set(l, []).get(l)!).push(x); }
  return [...m].sort(([a], [b]) => (a === '#' ? 1 : b === '#' ? -1 : a.localeCompare(b)))
    .map(([l, xs]) => [l, xs.sort((a, b) => zh.compare(name(a).toLowerCase(), name(b).toLowerCase()))]);
}
