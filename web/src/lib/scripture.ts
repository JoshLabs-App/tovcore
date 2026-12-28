// 经文原文（D-35）：中文和合本（简体）+ 英文 World English Bible，两本都是公版。
// 数据拷自 01AskBible data/bible/uploads/，放在 data/bible/，只在构建时读，按页面用到的引用取出嵌进 HTML。
import fs from 'node:fs';
import path from 'node:path';
import { bookCode, parseChineseRef } from './bible.ts';

type Bible = Record<string, Record<string, Record<string, string>>>;
const DIR = path.resolve(process.cwd(), '../data/bible');
// Public repo ships without the CUV new-punctuation text; passage() then
// returns null for zh and pages fall back to showing the reference only.
const load = (f: string): Bible => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')).books; }
  catch { return {}; }
};
const CUV = load('cuv-simp.json');
const WEB = load('web-en.json');

// 我们的书卷代码 → 数据里的 USFM 代码
const USFM: Record<string, string> = { joe: 'JOL', nah: 'NAM' };
const usfm = (code: string) => USFM[bookCode(code)] ?? bookCode(code).toUpperCase();

export interface Passage { ref: string; zh: [string, string][]; en: [string, string][] }
const MAX_VERSES = 20;
const MERGED_MARKER_RE = /^[\s]*(?:[并並併][于於]上[节節][。.]?|[（(][见見]上[节節][）)][。.]?)[\s]*$/;

/** 「启示录 4:8-11」「诗篇 23:1」「以赛亚书 6:1-3, 8」→ 原文；认不出就返回 null（页面照常显示引用文字） */
export function passage(ref: string): Passage | null {
  const code = parseChineseRef(ref);
  if (!code) return null;
  const m = ref.match(/(\d+):([\d\s,，\-–—]+)$/);
  if (!m) return null;
  const chap = m[1];
  const verses: number[] = [];
  for (const part of m[2].split(/[,，]/)) {
    const [a, b] = part.split(/[-–—]/).map((x) => parseInt(x, 10));
    if (!a) continue;
    for (let v = a; v <= (b && b >= a ? b : a) && verses.length < MAX_VERSES; v++) verses.push(v);
  }
  const u = usfm(code);
  const ch = CUV[u]?.[chap];
  if (!ch) return null;
  const zh: [string, string][] = [];
  const emitted = new Set<number>();
  const enVerseNums = new Set<number>(verses);
  for (const v of verses) {
    let primary = v;
    let txt = (ch[String(primary)] ?? '').trim();
    if (!txt) continue;
    while (primary > 1 && MERGED_MARKER_RE.test(txt)) {
      primary -= 1;
      txt = (ch[String(primary)] ?? '').trim();
    }
    if (!txt || MERGED_MARKER_RE.test(txt) || emitted.has(primary)) continue;
    emitted.add(primary);
    let end = primary;
    while (MERGED_MARKER_RE.test((ch[String(end + 1)] ?? '').trim())) {
      end += 1;
    }
    for (let ev = primary; ev <= end; ev++) enVerseNums.add(ev);
    zh.push([end > primary ? `${primary}-${end}` : String(primary), txt]);
  }
  if (!zh.length) return null;
  const en = [...enVerseNums]
    .sort((a, b) => a - b)
    .map((v) => [String(v), WEB[u]?.[chap]?.[String(v)] ?? ''] as [string, string])
    .filter(([, t]) => t);
  return { ref, zh, en };
}

/** 一页里所有引用一次解析好，给页面嵌 JSON */
export function passages(refs: string[]): Record<string, Passage> {
  const out: Record<string, Passage> = {};
  for (const r of new Set(refs)) {
    const p = passage(r);
    if (p) out[r] = p;
  }
  return out;
}
