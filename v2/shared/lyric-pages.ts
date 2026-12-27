/**
 * 歌词分页（投屏 / 导出 PPT 共用，纯函数）：
 *   - 一段（空行分段）一屏，超过 maxLines 的段平均切开（7 行 = 4 + 3，不是 4 + 3 之外再剩一行）；
 *   - 「副歌 / Verse 1」这类单独一行的段名不算歌词，记成这一屏的标题；
 *   - 译文只有和原文逐行对得上时才配对（行数不同就不配，宁可不配也不配错行）；
 *   - 没有歌词时返回空数组，由调用方提示「还没有歌词」，不再拿歌名 / 评语冒充歌词。
 */
export interface LyricPage {
  label?: string;
  zh: string[];
  en: string[];
}

const LABEL =
  /^\s*[\[【(（]?\s*((?:前|预)?副歌|主歌|导歌|桥段|间奏|前奏|尾奏|尾声|结尾|重复|(?:pre-?)?chorus|verse|bridge|refrain|intro|outro|tag|interlude|ending|coda)\s*[0-9一二三四五六]*\s*[\]】)）]?\s*[:：]?\s*$/i;

interface Stanza {
  label?: string;
  lines: string[];
}

function parseStanzas(raw: string): Stanza[] {
  const out: Stanza[] = [];
  let cur: Stanza = { lines: [] };
  const flush = () => {
    if (cur.lines.length) out.push(cur);
    cur = { lines: [] };
  };
  for (const rawLine of raw.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.replace(/\[[0-9:.]+\]/g, '').trim(); // 去掉 LRC 时间戳
    if (!line) {
      flush();
      continue;
    }
    if (LABEL.test(line)) {
      flush();
      cur.label = line.replace(/^[\[【(（\s]+|[\]】)）:：\s]+$/g, '');
      continue;
    }
    cur.lines.push(line);
  }
  flush();
  return out;
}

/** n 行平均切成每屏不超过 max 行：7 → 4+3，9 → 3+3+3 */
export function splitEven<T>(items: T[], max: number): T[][] {
  if (items.length <= max) return [items];
  const pages = Math.ceil(items.length / max);
  const base = Math.floor(items.length / pages);
  const extra = items.length % pages;
  const out: T[][] = [];
  let at = 0;
  for (let i = 0; i < pages; i++) {
    const n = base + (i < extra ? 1 : 0);
    out.push(items.slice(at, at + n));
    at += n;
  }
  return out;
}

/** original 是原文歌词（可带空行分段 / LRC 时间戳），translation 是译文（可空）。 */
export function buildLyricPages(original: string, translation = '', maxLines = 4): LyricPage[] {
  const zhStanzas = parseStanzas(original);
  if (!zhStanzas.length) return [];
  const total = (ss: Stanza[]) => ss.reduce((n, s) => n + s.lines.length, 0);
  const enStanzas = translation ? parseStanzas(translation) : [];
  // 译文逐行对得上才配对：总行数一致即可（译文的分段习惯常和原文不同，按总行数顺序对）
  const flatEn = total(enStanzas) === total(zhStanzas) ? enStanzas.flatMap((s) => s.lines) : [];
  const pages: LyricPage[] = [];
  let at = 0;
  for (const st of zhStanzas) {
    const enOfStanza = flatEn.length ? flatEn.slice(at, at + st.lines.length) : [];
    at += st.lines.length;
    const zhParts = splitEven(st.lines, maxLines);
    let offset = 0;
    zhParts.forEach((zh, i) => {
      const en = enOfStanza.length ? enOfStanza.slice(offset, offset + zh.length) : [];
      offset += zh.length;
      pages.push({ ...(i === 0 && st.label ? { label: st.label } : {}), zh, en });
    });
  }
  return pages;
}

/** 已按行一一对好的原文 / 译文（带时间轴的 LRC 歌词，译文可能个别行为空）：原文空行（间奏）当分段。 */
export function buildLyricPagesFromLines(zh: string[], en: string[] = [], maxLines = 4): LyricPage[] {
  const pages: LyricPage[] = [];
  let cur: { zh: string[]; en: string[]; label?: string } = { zh: [], en: [] };
  const flush = () => {
    if (cur.zh.length) {
      const zhParts = splitEven(cur.zh, maxLines);
      let at = 0;
      zhParts.forEach((part, i) => {
        const enPart = cur.en.slice(at, at + part.length);
        at += part.length;
        pages.push({ ...(i === 0 && cur.label ? { label: cur.label } : {}), zh: part, en: enPart.some(Boolean) ? enPart : [] });
      });
    }
    cur = { zh: [], en: [] };
  };
  zh.forEach((raw, i) => {
    const line = raw.replace(/\[[0-9:.]+\]/g, '').trim();
    if (!line) return flush();
    if (LABEL.test(line)) {
      flush();
      cur.label = line.replace(/^[\[【(（\s]+|[\]】)）:：\s]+$/g, '');
      return;
    }
    cur.zh.push(line);
    cur.en.push((en[i] || '').trim());
  });
  flush();
  return pages;
}
