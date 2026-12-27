// D-117 新用户自动起名：「修饰词+名词/人名」「地名+名词/人名」「人名的+名词」按 6:3:1 抽，人名约占两成，不带数字。
// 词表三端共用：改 nickname-words.json 后复制到 android/app/src/main/assets/ 和 ios/TovCore/Resources/，安卓 Nickname.kt、iOS Nickname.swift 同一套规则。
import words from './nickname-words.json';

type W = { zh: string; en: string; joke: boolean };
const parse = (xs: string[]): W[] => xs.map((x) => {
  const [zh, en] = x.split('|');
  return { zh, en: en.replace(/\*$/, ''), joke: en.endsWith('*') };
});
const mods = parse(words.mods), places = parse(words.places), nouns = parse(words.nouns), people = parse(words.people);
const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

export interface Nickname { zh: string; en: string }

function once(): Nickname {
  const r = Math.random();
  if (r < 0.6) {
    const n = Math.random() < 0.9 ? pick(nouns) : pick(people);
    const isPerson = people.includes(n);
    let m = pick(mods);
    // 自嘲词不配人名；「弹竖琴的竖琴」这种自己重复的不要
    while ((isPerson && m.joke) || m.zh.includes(n.zh)) m = pick(mods);
    return { zh: m.zh + n.zh, en: `${m.en} ${n.en}` };
  }
  if (r < 0.9) {
    const p = pick(places), n = Math.random() < 0.9 ? pick(nouns) : pick(people);
    return { zh: p.zh + n.zh, en: `${p.en} ${n.en}` };
  }
  const who = pick(people), n = pick(nouns);
  return { zh: `${who.zh}的${n.zh}`, en: `${who.en}’s ${n.en}` };
}

/** 随机一个名字；taken 查一批候选里哪些已有人用（数据库 tovcore_names_taken），尽量避开，避不开就允许重名 */
export async function randomNickname(lang: 'zh' | 'en', taken?: (names: string[]) => Promise<string[]>): Promise<string> {
  const c = [...new Set(Array.from({ length: 8 }, () => once()[lang]))];
  const used = new Set(taken ? await taken(c).catch(() => []) : []);
  return c.find((n) => !used.has(n)) ?? c[0];
}

/** 一组 n 个互不相同的名字，不查重（选名字框先立刻显示，再按查重结果替换，D-121） */
export function nicknameBatch(lang: 'zh' | 'en', n: number, avoid: string[] = []): string[] {
  const out = new Set<string>();
  for (let i = 0; out.size < n && i < n * 20; i++) { const x = once()[lang]; if (!avoid.includes(x)) out.add(x); }
  return [...out];
}
