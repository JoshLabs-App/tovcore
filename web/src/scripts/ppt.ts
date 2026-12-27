// 歌词 PPT 版（D-190 / D-194）：一屏 = 一段（空行分段），每屏最多 6 行。
// 超过 6 行的段平均切成几屏（7=4+3、8=4+4…，lyrics.ts splitEven）：显示 / 投屏时 stanzas() 自动切；
// 复制种子歌词和保存时 evenBreak 把切点写成空行，存下来的文本和看到的一样。打字时不插空行，免得边打边跳。
// 段名（副歌 / Verse 1…）单独一行时不算行数，也不上屏。
import { stanzas, esc, LABEL, MAX_LINES, splitEven, type Stanza } from './lyrics';
import { getClient } from './auth';

export { MAX_LINES };

/** 超过 6 行的段在平均切开的地方插空行（段名行留在第一块前面） */
export function evenBreak(text: string): string {
  return text.replace(/\r\n/g, '\n').split(/\n[ \t]*\n/).map((block) => {
    const lines = block.split('\n');
    const head = lines.length && LABEL.test(lines[0]) ? [lines.shift()!] : [];
    const body = lines.filter((l) => l.trim());
    if (body.length <= MAX_LINES) return block;
    return [...head, splitEven(body).map((p) => p.join('\n')).join('\n\n')].join('\n');
  }).join('\n\n');
}

/** 分屏：每段一屏，超过 6 行的已在 stanzas() 里平均切好（段名跟第一屏，ch = 副歌） */
export const pptSlides = (body: string): Stanza[] => stanzas(body).filter((s) => s.lines.length);

/** 编辑框旁的提示：每屏几行 */
export const slideCounts = (body: string) => pptSlides(body).map((s) => s.lines.length);

/** 小卡片预览（黑底白字，16:9） */
export const slidesPreviewHtml = (body: string) =>
  pptSlides(body).map((s, i) =>
    `<div class="pslide${s.ch ? ' ch' : ''}"><span class="pn">${i + 1}</span>${s.lines.map(esc).join('<br>')}</div>`).join('');

export type PptCur = { id: number; lang: string; body: string; summary: string | null; author_name: string; created_at: string; revs: number; editors: number };

export async function pptCurrent(songId: string): Promise<PptCur[]> {
  const sb = await getClient();
  const { data, error } = await sb.rpc('tovcore_ppt_current', { p_song_id: songId });
  if (error) throw error;
  return (data ?? []) as PptCur[];
}

/** 导出 .pptx（16:9，黑底白字）；每首先一页歌名，再一屏一页 */
export async function downloadPptx(songs: { title: string; artist?: string; body: string | null }[], fileName: string) {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const p = new PptxGenJS();
  p.layout = 'LAYOUT_WIDE'; // 13.33 x 7.5 in
  const bg = { color: '000000' };
  const font = 'Microsoft YaHei';
  for (const s of songs) {
    const t = p.addSlide(); t.background = bg;
    t.addText(s.title, { x: 0.5, y: 2.6, w: 12.33, h: 1.4, align: 'center', fontFace: font, fontSize: 48, bold: true, color: 'FFFFFF' });
    if (s.artist) t.addText(s.artist, { x: 0.5, y: 4.1, w: 12.33, h: 0.7, align: 'center', fontFace: font, fontSize: 22, color: 'BBBBBB' });
    for (const z of s.body ? pptSlides(s.body) : []) {
      const sl = p.addSlide(); sl.background = bg;
      const size = z.lines.length <= 4 ? 40 : 36;
      sl.addText(z.lines.join('\n'), { x: 0.5, y: 0.4, w: 12.33, h: 6.7, align: 'center', valign: 'middle', fontFace: font, fontSize: size, color: 'FFFFFF', lineSpacingMultiple: 1.3, fit: 'shrink' });
    }
  }
  await p.writeFile({ fileName: fileName.replace(/[\\/:*?"<>|]/g, ' ').trim() + '.pptx' });
}
