// 用户歌词共用（D-47 / D-64）：语言列表、按歌本排版（空行分段，段名单独标出）、两栏对照。
// 语言代码和数据库 tovcore_lyrics.lang 的 check 一致（迁移 20261007130000）。

export const LANGS: [code: string, zh: string, en: string][] = [
  ['zh-Hans', '简体中文', 'Simplified Chinese'],
  ['zh-Hant', '繁體中文', 'Traditional Chinese'],
  ['en', 'English', 'English'],
  ['ko', '한국어', 'Korean'],
  ['ja', '日本語', 'Japanese'],
  ['es', 'Español', 'Spanish'],
  ['id', 'Bahasa Indonesia', 'Indonesian'],
  ['other', '其他', 'Other'],
];
export const langOrder = (code: string) => { const i = LANGS.findIndex((l) => l[0] === code); return i < 0 ? 99 : i; };
// 语言按钮一律用该语言自己的写法（한국어、日本語…），只有「其他」跟界面语言
export const langName = (code: string): [string, string] => {
  const l = LANGS.find((x) => x[0] === code);
  return !l ? [code, code] : code === 'other' ? [l[1], l[2]] : [l[1], l[1]];
};

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// 段名：「副歌」「Chorus 2」「【桥段】」「Verse 1:」这类单独一行的
export const LABEL = /^\s*[\[【(（]?\s*((?:前|预)?副歌|主歌|导歌|桥段|间奏|前奏|尾奏|尾声|结尾|重复|(?:pre-?)?chorus|verse|bridge|refrain|intro|outro|tag|interlude|ending|coda|후렴|절|サビ)\s*[0-9一二三四五六ⅠⅡⅢⅣ]*\s*[\]】)）]?\s*[:：]?\s*$/i;

export type Stanza = { label?: string; lines: string[]; ch?: boolean };

// 一段超过 6 行就平均切开（D-194）：7=4+3、8=4+4、9=5+4、10=5+5、11=6+5、12=6+6，13 行起切三块，前面的多一行
export const MAX_LINES = 6;
export function splitEven<T>(lines: T[]): T[][] {
  const k = Math.ceil(lines.length / MAX_LINES);
  if (k <= 1) return [lines];
  const base = Math.floor(lines.length / k), extra = lines.length % k;
  const out: T[][] = [];
  for (let i = 0, at = 0; i < k; i++) { const n = base + (i < extra ? 1 : 0); out.push(lines.slice(at, at + n)); at += n; }
  return out;
}

export function stanzas(body: string): Stanza[] {
  const out: Stanza[] = [];
  let pending: string | undefined; // 段名自己占一段时，挂到下一段上
  for (const block of body.replace(/\r\n/g, '\n').split(/\n\s*\n/)) {
    const lines = block.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
    if (!lines.length) continue;
    let label = pending;
    pending = undefined;
    if (LABEL.test(lines[0])) {
      const l = lines.shift()!.trim().replace(/^[\[【(（]\s*|\s*[\]】)）]?\s*[:：]?$/g, '');
      if (!lines.length) { pending = l; continue; }
      label = l;
    }
    const ch = isChorus(label);
    splitEven(lines).forEach((part, i) => out.push({ label: i ? undefined : label, lines: part, ch })); // 切开的后几块不重复段名，副歌颜色跟着
  }
  if (pending) out.push({ label: pending, lines: [] });
  return out;
}

// 副歌整段用主题紫（D-180，和 App 一致；前副歌 / pre-chorus 不算）
export const isChorus = (l: string | null | undefined) => !!l && /副歌|chorus|refrain|후렴|サビ/i.test(l) && !/^(前|预|pre)/i.test(l);
export const stanzaHtml = (s: Stanza) =>
  `<div class="sz${s.ch ?? isChorus(s.label) ? ' sz--ch' : ''}">${s.label ? `<div class="sz-l">${esc(s.label)}</div>` : ''}${s.lines.length ? `<p>${s.lines.map(esc).join('<br>')}</p>` : ''}</div>`;

export const sheetHtml = (body: string) => stanzas(body).map(stanzaHtml).join('');

// 两栏对照：两边段数一样就逐段并排（同一段在同一高度开始）；不一样就两栏各自从顶上排，不硬对
export function compareHtml(a: string, b: string, headA: string, headB: string) {
  const sa = stanzas(a), sb = stanzas(b);
  const head = `<div class="cmp-h">${headA}</div><div class="cmp-h">${headB}</div>`;
  if (sa.length === sb.length)
    return `<div class="cmp">${head}${sa.map((s, i) => `<div data-nohant>${stanzaHtml(s)}</div><div data-nohant>${stanzaHtml(sb[i])}</div>`).join('')}</div>`;
  return `<div class="cmp">${head}<div data-nohant>${sa.map(stanzaHtml).join('')}</div><div data-nohant>${sb.map(stanzaHtml).join('')}</div></div>`;
}
