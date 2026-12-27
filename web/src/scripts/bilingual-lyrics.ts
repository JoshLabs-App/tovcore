/** Keep stored records editable independently; combine only known line-aligned translations. */
export type LyricText = { body?: string; lang?: string; kind?: string; note?: string | null; status?: string };
export function displayLyrics(rows: readonly LyricText[], selected?: LyricText): string {
  if (!selected?.body) return '';
  const visible = rows.filter(r => r.status !== 'hidden');
  const originals = visible.filter(r => r.kind === 'original' && r.lang === 'en');
  const translations = visible.filter(r => r.kind === 'translation' && r.lang?.startsWith('zh') && r.note === '中文参考译文，保留英文原词。');
  const en = originals.includes(selected) ? selected : originals.length === 1 ? originals[0] : undefined;
  const zh = translations.includes(selected) ? selected : translations[0];
  if (!en?.body || !zh?.body || (selected !== en && selected !== zh)) return selected.body;
  const a = en.body.trim().split('\n'), b = zh.body.trim().split('\n');
  // Never invent alignment for malformed or independently edited versions.
  if (a.length !== b.length || a.some((s, i) => !s.trim() !== !b[i].trim())) return `${en.body.trim()}\n\n${zh.body.trim()}`;
  return a.flatMap((s, i) => s.trim() ? [s.trim(), b[i].trim()] : ['']).join('\n');
}

/** Keep each English/Chinese pair together when the radio or TV advances. */
export function bilingualChunks(body: string): string[][] | null {
  const lines = body.split('\n').map(s => s.trim()).filter(Boolean);
  if (!lines.length || lines.length % 2) return null;
  const out: string[][] = [];
  for (let i = 0; i < lines.length; i += 2) {
    if (/[\u3400-\u9fff]/.test(lines[i]) || !/[\u3400-\u9fff]/.test(lines[i + 1])) return null;
    out.push(lines.slice(i, i + 2));
  }
  return out;
}
