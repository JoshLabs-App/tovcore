// PPT 版分段（D-329）：一段一张卡（段类型 + 歌词），「演唱顺序」引用卡片，副歌只写一次、可重复。
// 存储格式不变：按演唱顺序展开成完整文字，段名单独一行、段与段空一行（lyrics.ts stanzas() 照旧能读，投屏 / 导出 / App 不用改）。
// 打开编辑器时 parsePpt 把「段名 + 内容都相同」的重复段收回成一张卡。
// 不在保存时 evenBreak：一块 = 一段，超过 6 行的显示时 stanzas() 自动平均切（D-194），否则切开的后半块没段名，读回来会变成另一段。
// 同一套逻辑：安卓 data/PptSections.kt，测试用例两边一致（tests/sections.test.ts、PptSectionsTest.kt）。

export type SecType = 'verse' | 'prechorus' | 'chorus' | 'bridge' | 'interlude' | 'ending' | 'none';
export type Section = { key: string; type: SecType; lines: string[] };
export type Ppt = { sections: Section[]; order: string[] };

export const SEC_TYPES: [SecType, string, string][] = [
  ['verse', '主歌', 'Verse'],
  ['prechorus', '前副歌', 'Pre-Chorus'],
  ['chorus', '副歌', 'Chorus'],
  ['bridge', '桥段', 'Bridge'],
  ['interlude', '间奏', 'Interlude'],
  ['ending', '尾声', 'Ending'],
  ['none', '不标', 'None'],
];

// 段名行（同 lyrics.ts LABEL，这里单独留一份：本文件不依赖浏览器，node --test 直接跑）
const LABEL = /^\s*[\[【(（]?\s*((?:前|预)?副歌|主歌|导歌|桥段|间奏|前奏|尾奏|尾声|结尾|重复|(?:pre-?)?chorus|verse|bridge|refrain|intro|outro|tag|interlude|ending|coda|후렴|절|サビ)\s*([0-9一二三四五六ⅠⅡⅢⅣ]*)\s*[\]】)）]?\s*[:：]?\s*$/i;

export function typeOf(word: string): SecType {
  const w = word.toLowerCase();
  if (/^(前|预)副歌$|^pre-?chorus$/.test(w)) return 'prechorus';
  if (/副歌|chorus|refrain|후렴|サビ/.test(w)) return 'chorus';
  if (/主歌|导歌|verse|절/.test(w)) return 'verse';
  if (/桥段|bridge/.test(w)) return 'bridge';
  if (/尾声|结尾|尾奏|ending|outro|coda|tag/.test(w)) return 'ending';
  if (/间奏|前奏|interlude|intro/.test(w)) return 'interlude';
  return 'none';
}

/** 段名行 → [类型, 原文去括号]；不是段名行返回 null */
export function parseLabel(line: string): [SecType, string] | null {
  const m = LABEL.exec(line);
  if (!m) return null;
  return [typeOf(m[1]), line.trim().replace(/^[\[【(（]\s*|\s*[\]】)）]?\s*[:：]?$/g, '').trim()];
}

const norm = (lines: string[]) => lines.map((l) => l.trim()).join('\n');
const blocksOf = (body: string) => body.replace(/\r\n/g, '\n').split(/\n[ \t]*\n/)
  .map((b) => b.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim()))
  .filter((b) => b.length);

type Occ = { type: SecType; label: string; lines: string[] };

function occurrences(body: string): Occ[] {
  const out: Occ[] = [];
  let pending: [SecType, string] | null = null;
  for (const b of blocksOf(body)) {
    const lab = parseLabel(b[0]);
    if (lab && b.length === 1) { // 段名自己占一块：后面跟内容就是那段的；后面又是段名或到头了，就是「重复前面那段」
      if (pending) out.push({ type: pending[0], label: pending[1], lines: [] });
      pending = lab;
      continue;
    }
    if (lab) {
      if (pending) out.push({ type: pending[0], label: pending[1], lines: [] });
      out.push({ type: lab[0], label: lab[1], lines: b.slice(1) });
    } else if (pending) {
      out.push({ type: pending[0], label: pending[1], lines: b });
    } else {
      out.push({ type: 'none', label: '', lines: b });
    }
    pending = null;
  }
  if (pending) out.push({ type: pending[0], label: pending[1], lines: [] });
  return out;
}

let seq = 0;
export const newKey = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`;

function build(occ: Occ[]): Ppt {
  const sections: Section[] = [], order: string[] = [];
  const byContent = new Map<string, Section>(), byLabel = new Map<string, Section>();
  for (const o of occ) {
    if (!o.lines.length) { // 只有段名：引用前面同名那段
      const s = byLabel.get(o.label.toLowerCase());
      if (s) order.push(s.key);
      continue;
    }
    const k = `${o.type}\n${norm(o.lines)}`;
    let s = byContent.get(k);
    if (!s) {
      s = { key: newKey(), type: o.type, lines: o.lines.map((l) => l.trim()) };
      sections.push(s); byContent.set(k, s);
    }
    if (o.label && !byLabel.has(o.label.toLowerCase())) byLabel.set(o.label.toLowerCase(), s);
    order.push(s.key);
  }
  return { sections, order };
}

/** 存好的 PPT 版文字 → 卡片 + 演唱顺序 */
export const parsePpt = (body: string): Ppt => build(occurrences(body));

// 采集歌词开头常有「词曲：某某」「作词：」这种署名行，不当主歌
const CREDIT = /^\s*(词曲|作词|作曲|词|曲|编曲|lyrics|music|words|written by)\s*(\/\s*\S+\s*)?[:：]/i;

/** 第一次「从歌词生成」：认出已写的段名；一个段名都没有时，全文重复出现的段标副歌，其余按顺序是主歌 */
export function seedPpt(lyrics: string): Ppt {
  const occ = occurrences(lyrics);
  if (occ.some((o) => o.type !== 'none')) return build(occ);
  const count = new Map<string, number>();
  for (const o of occ) count.set(norm(o.lines), (count.get(norm(o.lines)) ?? 0) + 1);
  const multi = occ.length > 1;
  return build(occ.map((o) => ({ ...o, type: CREDIT.test(o.lines[0]) && o.lines.length <= 3 ? 'none'
    : !multi ? 'verse' : (count.get(norm(o.lines))! > 1 ? 'chorus' : 'verse') })));
}

/** 每张卡的段名：同类型不止一张时编号（主歌 1 / 主歌 2；只有一段副歌就叫「副歌」）；none 没段名 */
export function labels(p: Ppt, lang: string): Map<string, string> {
  const zh = lang.startsWith('zh');
  const total = new Map<SecType, number>(), seen = new Map<SecType, number>(), out = new Map<string, string>();
  for (const s of p.sections) total.set(s.type, (total.get(s.type) ?? 0) + 1);
  for (const s of p.sections) {
    if (s.type === 'none') { out.set(s.key, ''); continue; }
    const n = (seen.get(s.type) ?? 0) + 1; seen.set(s.type, n);
    const t = SEC_TYPES.find((x) => x[0] === s.type)!;
    const name = zh ? t[1] : t[2];
    out.set(s.key, total.get(s.type)! > 1 ? `${name} ${n}` : name);
  }
  return out;
}

/** 卡片 + 演唱顺序 → 存的文字（按顺序展开；没进演唱顺序的卡不存） */
export function serializePpt(p: Ppt, lang: string): string {
  const lab = labels(p, lang);
  const by = new Map(p.sections.map((s) => [s.key, s]));
  return p.order.map((k) => by.get(k)).filter((s): s is Section => !!s && s.lines.some((l) => l.trim()))
    .map((s) => [lab.get(s.key), ...s.lines.map((l) => l.trim()).filter(Boolean)].filter(Boolean).join('\n'))
    .join('\n\n');
}

/** 一段超过 6 行，投屏会平均切成几屏（同 lyrics.ts splitEven）：返回每屏行数 */
export function screensOf(n: number): number[] {
  const k = Math.ceil(n / 6);
  if (k <= 1) return [n];
  const base = Math.floor(n / k), extra = n % k;
  return Array.from({ length: k }, (_, i) => base + (i < extra ? 1 : 0));
}
