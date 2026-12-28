// 服务端 PPTX 生成（D-543）：手写最小 OOXML + stored zip，不引 pptxgenjs。
// 原因：pptxgenjs 面向浏览器/Node，Workers 运行时要靠 nodejs_compat 且包体大；
// 投影片只需要黑底/白底大字文本框，OOXML 结构固定，手写可控、可测（解包验 slide XML）。
// 版式对齐 web/src/scripts/ppt.ts downloadPptx：16:9、每首先歌名页、一屏一页、微软雅黑。

import { themeOf } from './slide-themes.ts';

export interface PptxSlide {
  kind: 'title' | 'lyrics' | 'scripture' | 'text';
  title?: string;
  subtitle?: string;
  lines?: string[];
  chorus?: boolean;
  /** 版权/词曲译署名：底部小字，不占一页（2026-12-27 JOSHUA 反馈） */
  footer?: string;
  /** 背景效果 id（slide-themes.ts 效果库），一首歌一个效果；旧主题 id 读取时归一化 */
  theme?: string;
}

export interface PptxOptions {
  theme?: string;
  deckTitle?: string;
}

const EMU_W = 12192000; // 13.33in
const EMU_H = 6858000; // 7.5in

export function xmlEscape(s: string): string {
  return String(s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── zip（stored，无压缩；文本 XML 体积小，压缩收益不值得引入 deflate 依赖）──
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = (CRC_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipStore(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  // 固定时间戳（2026-01-01）保证同一 deck 生成字节一致，便于缓存与测试
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, 0x0800, true); // UTF-8 filename flag
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), nameBytes, f.data);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, dosTime, true);
    cen.setUint16(14, dosDate, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, f.data.length, true);
    cen.setUint32(24, f.data.length, true);
    cen.setUint16(28, nameBytes.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
    offset += 30 + nameBytes.length + f.data.length;
  }
  const centralSize = central.reduce((a, c) => a + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + 22);
  let at = 0;
  for (const c of [...chunks, ...central, new Uint8Array(end.buffer)]) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

// ── OOXML 部件 ──
const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

function textBox(id: number, name: string, x: number, y: number, cx: number, cy: number, paras: string): string {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
    `<p:txBody><a:bodyPr wrap="square" anchor="ctr"><a:normAutofit fontScale="90000"/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`
  );
}

function para(text: string, sizePt: number, color: string, bold = false, spaceAfterPt = 0): string {
  const sz = Math.round(sizePt * 100);
  const spc = spaceAfterPt ? `<a:spcAft><a:spcPts val="${Math.round(spaceAfterPt * 100)}"/></a:spcAft>` : '';
  return (
    `<a:p><a:pPr algn="ctr"><a:lnSpc><a:spcPct val="130000"/></a:lnSpc>${spc}</a:pPr>` +
    `<a:r><a:rPr lang="zh-CN" sz="${sz}"${bold ? ' b="1"' : ''} dirty="0">` +
    `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>` +
    `<a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Microsoft YaHei"/>` +
    `</a:rPr><a:t>${xmlEscape(text)}</a:t></a:r></a:p>`
  );
}


// ── PPT 字号（2026-12-27 JOSHUA「好像还是太小，但是也要防长句撑爆屏幕」
//    +「太长，就自动断行或者缩小它？」）：短句大字；长句先在标点/语义处断行，
//    断行后仍超宽/超高再逐级缩小（下限 24pt），不撑爆不裁切。 ──
function lineUnits(s: string): number {
  let u = 0;
  for (const ch of s) u += ch.charCodeAt(0) > 0x2e7f ? 1 : ch === ' ' ? 0.32 : 0.55;
  return u;
}
function breakAtPpt(s: string): number {
  const mid = s.length / 2;
  let best = -1, bestScore = 1e9;
  for (let k = 2; k < s.length - 1; k++) {
    const c = s[k - 1];
    let pen: number | null = null;
    if ('，。；：、,.!?！？;:)）」』'.includes(c)) pen = 0;
    else if (c === ' ') pen = 1;
    else if ('的了是在和与之'.includes(c)) pen = 3;
    if (pen === null) continue;
    const score = Math.abs(k - mid) * 2 + pen * 4;
    if (score < bestScore) { bestScore = score; best = k; }
  }
  return best;
}
function wrapPptLine(s: string, maxUnits: number, out: string[]): void {
  if (lineUnits(s) <= maxUnits || s.length <= 4) { out.push(s); return; }
  let k = breakAtPpt(s);
  if (k < 0) {
    k = Math.max(2, Math.floor(s.length / 2));
    while (k > 2 && lineUnits(s.slice(0, k)) > maxUnits) k--;
  }
  wrapPptLine(s.slice(0, k).trimEnd(), maxUnits, out);
  wrapPptLine(s.slice(k).trimStart(), maxUnits, out);
}
/** 按中间 75% 盒宽（10in=720pt，左右各留 12.5%）与约 78% 盒高（≈421pt）拟合：断行优先，仍超再缩字。 */
export function fitPptText(lines: string[], basePt: number): { lines: string[]; sizePt: number } {
  let size = basePt;
  let wrapped = lines;
  for (let it = 0; it < 10; it++) {
    const maxUnits = 720 / size;
    wrapped = [];
    for (const l of lines) wrapPptLine(l, maxUnits, wrapped);
    const widest = Math.max(1, ...wrapped.map(lineUnits));
    const byW = 720 / widest;
    const byH = 421 / (wrapped.length * 1.3);
    const next = Math.min(size, byW, byH);
    if (next >= size - 0.5 || size <= 24) break;
    size = Math.max(24, next);
  }
  return { lines: wrapped, sizePt: Math.round(size * 2) / 2 };
}

function fxShape(
  id: number, fx: string, geom: string, x: number, y: number, cx: number, cy: number,
  color: string, alphaPct: number, rotDeg = 0, lineColor?: string,
): string {
  const rot = rotDeg ? ` rot="${Math.round(rotDeg * 60000)}"` : '';
  const line = lineColor
    ? `<a:ln w="28575"><a:solidFill><a:srgbClr val="${lineColor}"><a:alpha val="80000"/></a:srgbClr></a:solidFill></a:ln>`
    : '<a:ln><a:noFill/></a:ln>';
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Fx-${fx}-${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm${rot}><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="${geom}"><a:avLst/></a:prstGeom>` +
    `<a:solidFill><a:srgbClr val="${color}"><a:alpha val="${alphaPct * 1000}"/></a:srgbClr></a:solidFill>` +
    `${line}</p:spPr></p:sp>`
  );
}

/**
 * 效果库静态代表画面（D-543 追加五）：大气大范围构图，不做细碎拼贴。
 * JOSHUA 原话：「PPT效果太碎，太小，应该是比较大气，大范围的，而不是细小的东西」
 * 每页 = 整页大渐变色场（slideXml 背景）+ 2-3 个超大柔和光团/大色块（占页面大半）
 * + 至多一条大光带；无小星点/小火星/细光轨/小窗格。8 种靠主色场 + 大构图方向区分：
 * 星尘=深蓝紫大色场+斜光带、光束=暖金大光带斜切、水波=墨绿青大波浪色带、
 * 余烬=暗红橙底部大火光、极光=紫绿大光幕色带、霓虹=电蓝品红大色块对撞、
 * 几何=金蓝大三角/六边形占半页、彩绘玻璃=红金青大菱形窗格；第二批：大光斑=超大光圆、墨流=墨云大团、瀑布光=大光幕、十字光=十字光柱、烛光=底部暖晕大烛焰、云海=地平线晨光大云团、隧道=大框嵌套、棱镜=大三角+彩虹光带、金波=金色大波浪带、彩绘笔触=大笔触色块。最后压中央暗带保歌词可读。
 */
function effectShapes(th: ReturnType<typeof themeOf>): string[] {
  const fx = th.id;
  const S: string[] = [];
  let id = 10;
  const add = (geom: string, x: number, y: number, cx: number, cy: number, color: string, alpha: number, rot = 0, line?: string) =>
    S.push(fxShape(id++, fx, geom, x, y, cx, cy, color, alpha, rot, line));
  if (fx === 'pure-black' || fx === 'light') return S;
  if (fx === 'stardust') {
    // 深蓝紫大色场：两团超大星云光团铺满整页 + 一条斜切大光带
    add('ellipse', -3657600, -4572000, 12801600, 9144000, th.glow, 58);
    add('ellipse', 4572000, -914400, 10972800, 8229600, th.glow2, 44);
    add('rect', -1828800, 2743200, 16459200, 1828800, th.accent, 16, -14);
  } else if (fx === 'beams') {
    // 暖金大光带斜切整页 + 底部晨光大光团
    add('ellipse', -1828800, EMU_H - 4572000, EMU_W + 3657600, 6400800, th.glow2, 46);
    add('ellipse', 2743200, -5486400, 9144000, 6400800, th.glow, 52);
    add('rect', 3657600, -2743200, 3657600, EMU_H + 5486400, th.accent, 30, 18);
  } else if (fx === 'water') {
    // 墨绿青大波浪色带：两层巨浪铺满下半页 + 上方大光团
    add('ellipse', -2743200, -5486400, 12801600, 8229600, th.glow, 52);
    add('wave', -1828800, 2286000, EMU_W + 3657600, 4572000, th.glow2, 34);
    add('wave', -1828800, 4114800, EMU_W + 3657600, 3657600, th.accent, 22);
  } else if (fx === 'embers') {
    // 暗红橙底部大火光：三团超大火光光团从底部漫上来
    add('ellipse', -3657600, EMU_H - 5486400, 12801600, 8229600, th.glow2, 54);
    add('ellipse', 4572000, EMU_H - 4572000, 10972800, 7315200, th.glow, 58);
    add('ellipse', 1828800, EMU_H - 3200400, 8229600, 5486400, th.accent, 30);
  } else if (fx.startsWith('aurora')) {
    // 紫绿大光幕色带：两幅超大光幕从上方垂落大半页
    add('ellipse', -2743200, -5486400, 12801600, 8229600, th.glow, 56);
    add('rect', -914400, -1828800, 6400800, 6400800, th.glow2, 34, 8);
    add('rect', 5486400, -1828800, 6400800, 6400800, th.accent, 26, 8);
  } else if (fx === 'neon') {
    // 电蓝品红大色块对撞：左右两团超大色块 + 底部青色大光团
    add('ellipse', -4572000, -3657600, 12801600, 9144000, th.glow, 62);
    add('ellipse', 4572000, -2743200, 12801600, 9144000, th.glow2, 54);
    add('ellipse', 1828800, EMU_H - 3657600, 8229600, 6400800, th.accent, 34);
  } else if (fx === 'geometric') {
    // 金蓝大几何占半页：大三角 + 大六边形 + 大菱形，三个形铺满整页
    add('triangle', -914400, -457200, 8229600, 7772400, th.glow2, 30, 0, th.glow2);
    add('hexagon', 5486400, -1828800, 8229600, 8229600, th.glow, 36, 0, th.accent);
    add('diamond', 3657600, 3200400, 5486400, 5486400, th.accent, 20, 0, th.glow2);
  } else if (fx === 'stained-glass') {
    // 红金青大菱形窗格：三个超大菱形并排铺满整页，不再小格拼贴
    add('diamond', -2743200, -2286000, 9144000, 11430000, 'B91C1C', 42);
    add('diamond', 2743200, -2286000, 7315200, 11430000, 'D97706', 38);
    add('diamond', 7315200, -2286000, 9144000, 11430000, '0D9488', 42);
  } else if (fx === 'bokeh') {
    // 大光斑：三个超大柔焦光圆铺满整页
    add('ellipse', -2743200, -3657600, 10972800, 9144000, th.glow, 52);
    add('ellipse', 4572000, -1828800, 10972800, 9144000, th.glow2, 44);
    add('ellipse', 1828800, EMU_H - 3657600, 8229600, 6400800, th.accent, 30);
  } else if (fx === 'ink-flow') {
    // 墨流：三团超大墨云色块翻涌铺满
    add('ellipse', -3657600, -2743200, 12801600, 8229600, th.glow, 60);
    add('ellipse', 3657600, 914400, 10972800, 8229600, th.glow2, 46);
    add('ellipse', 914400, EMU_H - 4572000, 9144000, 6400800, th.accent, 20);
  } else if (fx === 'waterfall') {
    // 瀑布光：三幅大光幕自上倾泻整页高
    add('rect', -914400, -914400, 4572000, EMU_H + 1828800, th.glow, 52);
    add('rect', 3657600, -914400, 4572000, EMU_H + 1828800, th.glow2, 42);
    add('rect', 8229600, -914400, 4572000, EMU_H + 1828800, th.accent, 26);
  } else if (fx === 'cross-light') {
    // 十字光：竖光柱 + 横光柱 + 中心大光晕
    add('ellipse', 1828800, -2743200, 8229600, 10972800, th.glow2, 36);
    add('rect', 5486400, -914400, 1219200, EMU_H + 1828800, th.accent, 62);
    add('rect', 2743200, 2286000, 6705600, 1097280, th.accent, 56);
  } else if (fx === 'candle') {
    // 烛光：底部大暖晕 + 中央大烛焰
    add('ellipse', -1828800, EMU_H - 5486400, EMU_W + 3657600, 8229600, th.glow, 54);
    add('ellipse', 2743200, EMU_H - 4572000, 6705600, 6400800, th.glow2, 50);
    add('ellipse', 5486400, EMU_H - 3657600, 1219200, 3657600, th.accent, 72);
  } else if (fx === 'dawn-clouds') {
    // 云海晨光：地平线大晨光 + 两层大云团
    add('ellipse', -2743200, EMU_H - 4572000, EMU_W + 5486400, 7315200, th.accent, 44);
    add('ellipse', -3657600, -3657600, 12801600, 7315200, th.glow, 56);
    add('ellipse', 3657600, -1828800, 10972800, 6400800, th.glow2, 42);
  } else if (fx === 'prism') {
    // 棱镜光（追加八细节修正）：入射白光带接到三角左面，七色光谱带从右面出射，
    // 三角压在接点上无断口；七色用一条七段渐变大带（红橙黄绿青蓝紫），形状数不膨胀
    add('rect', 0, 3200400, 5029200, 502920, th.accent, 72); // 入射白光：左缘→左面并延入三角内作内部光路，接上七色带
    const stops = ['EF4444', 'F97316', 'FACC15', '22C55E', '06B6D4', '3B82F6', '8B5CF6']
      .map((c, k) => `<a:gs pos="${Math.round((k / 6) * 100000)}"><a:srgbClr val="${c}"><a:alpha val="62000"/></a:srgbClr></a:gs>`)
      .join('');
    S.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="${id++}" name="Fx-prism-spectrum"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
        `<p:spPr><a:xfrm rot="${12 * 60000}"><a:off x="3931920" y="2926080"/><a:ext cx="8686800" cy="2011680"/></a:xfrm>` +
        `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
        `<a:gradFill rotWithShape="1"><a:gsLst>${stops}</a:gsLst><a:lin ang="${90 * 60000}" scaled="1"/></a:gradFill>` +
        `<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`,
    ); // 七色带左端压进三角右面内，出射无断口
    add('triangle', 914400, 1371600, 4572000, 4114800, th.glow, 34, 0, th.accent);
  } else if (fx === 'golden-wave') {
    // 金波：三层金色大波浪带铺满下半页
    add('wave', -1828800, 1371600, EMU_W + 3657600, 4572000, th.glow, 48);
    add('wave', -1828800, 3200400, EMU_W + 3657600, 4114800, th.glow2, 40);
    add('wave', -1828800, 5029200, EMU_W + 3657600, 3200400, th.accent, 30);
  } else if (['painted', 'watercolor', 'impasto', 'ink-wash', 'sunset-painted', 'ocean-painted'].includes(fx)) {
    // 彩绘笔触：三道超大笔触色块斜抹整页
    add('roundRect', -1828800, 457200, EMU_W + 3657600, 1828800, th.glow, 46, -6);
    add('roundRect', -1828800, 2743200, EMU_W + 3657600, 1828800, th.glow2, 42, 4);
    add('roundRect', -1828800, 5029200, EMU_W + 3657600, 1828800, th.accent, 40, -4);
  }
  // 中央暗带：径向渐变压暗（中心深、边缘透明，无硬边椭圆），大色场再大气歌词仍可读
  S.push(
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Fx-${fx}-shade"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr><a:xfrm><a:off x="-1828800" y="-914400"/><a:ext cx="${EMU_W + 3657600}" cy="${EMU_H + 1828800}"/></a:xfrm>` +
      `<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>` +
      `<a:gradFill rotWithShape="1"><a:gsLst>` +
      `<a:gs pos="0"><a:srgbClr val="${th.base}"><a:alpha val="72000"/></a:srgbClr></a:gs>` +
      `<a:gs pos="62000"><a:srgbClr val="${th.base}"><a:alpha val="38000"/></a:srgbClr></a:gs>` +
      `<a:gs pos="100000"><a:srgbClr val="${th.base}"><a:alpha val="0"/></a:srgbClr></a:gs>` +
      `</a:gsLst><a:path path="circle"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path></a:gradFill>` +
      `<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`,
  );
  return S;
}

function slideXml(slide: PptxSlide, deckTheme: string): string {
  const th = themeOf(slide.theme || deckTheme);
  const fg = th.fg;
  const sub = th.sub;
  const shapes: string[] = effectShapes(th);
  if (slide.kind === 'title') {
    const t = fitPptText([slide.title || ''], 54);
    const paras = t.lines.map((l) => para(l, t.sizePt, fg, true, 18));
    if (slide.subtitle) paras.push(para(slide.subtitle, 24, sub));
    shapes.push(textBox(2, 'Title', 1524000, 2286000, 9144000, 2286000, paras.join(''))); // 中间 75% 宽
  } else {
    const lines = slide.lines || [];
    const base = lines.length <= 2 ? 48 : lines.length <= 4 ? 44 : lines.length <= 6 ? 38 : 33;
    const fit = fitPptText(lines, base);
    const paras = fit.lines.map((l) => para(l, fit.sizePt, fg)).join('');
    shapes.push(textBox(2, 'Lyrics', 1524000, 754380, 9144000, 5349240, paras)); // 中间 75% 宽 × 约 78% 高
    if (slide.subtitle) {
      shapes.push(textBox(3, 'Ref', 1524000, EMU_H - 640080, 9144000, 457200, para(slide.subtitle, 18, sub)));
    }
  }
  if (slide.footer) {
    const credit = th.credit;
    shapes.push(textBox(4, 'Credits', 457200, EMU_H - 411480, EMU_W - 914400, 365760, para(slide.footer, 11, credit)));
  }
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<p:sld ${NS}><p:cSld><p:bg><p:bgPr><a:gradFill rotWithShape="1"><a:gsLst>` +
    `<a:gs pos="0"><a:srgbClr val="${th.glow}"/></a:gs><a:gs pos="55000"><a:srgbClr val="${th.base}"/></a:gs>` +
    `<a:gs pos="100000"><a:srgbClr val="${th.glow2}"/></a:gs></a:gsLst>` +
    `<a:lin ang="5400000" scaled="1"/></a:gradFill><a:effectLst/></p:bgPr></p:bg>` +
    `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
    shapes.join('') +
    `</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`
  );
}

const THEME_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="TovCore">` +
  `<a:themeElements><a:clrScheme name="TovCore">` +
  `<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>` +
  `<a:dk2><a:srgbClr val="1F3864"/></a:dk2><a:lt2><a:srgbClr val="D9E2F3"/></a:lt2>` +
  `<a:accent1><a:srgbClr val="7C5CBF"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2>` +
  `<a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4>` +
  `<a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6>` +
  `<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>` +
  `<a:fontScheme name="TovCore"><a:majorFont><a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Microsoft YaHei"/></a:majorFont>` +
  `<a:minorFont><a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Microsoft YaHei"/></a:minorFont></a:fontScheme>` +
  `<a:fmtScheme name="TovCore"><a:fillStyleLst>` +
  `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>` +
  `<a:lnStyleLst>` +
  `<a:ln w="9525" cap="flat"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>` +
  `<a:ln w="9525" cap="flat"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>` +
  `<a:ln w="9525" cap="flat"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>` +
  `<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>` +
  `<a:bgFillStyleLst>` +
  `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>` +
  `</a:fmtScheme></a:themeElements></a:theme>`;

const MASTER_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<p:sldMaster ${NS}><p:cSld><p:spTree>` +
  `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
  `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
  `</p:spTree></p:cSld>` +
  `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
  `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>` +
  `<p:txStyles><p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4800"/></a:lvl1pPr></p:titleStyle>` +
  `<p:bodyStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4000"/></a:lvl1pPr></p:bodyStyle>` +
  `<p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;

const LAYOUT_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>` +
  `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
  `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
  `</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

function relsXml(rels: Array<{ id: string; type: string; target: string }>): string {
  const body = rels
    .map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${r.target}"/>`)
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`;
}

const REL = {
  officeDoc: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
  slide: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide',
  slideMaster: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster',
  slideLayout: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout',
  theme: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme',
};

export function buildPptx(slides: PptxSlide[], opts: PptxOptions = {}): Uint8Array {
  if (!slides.length) throw new Error('buildPptx: no slides');
  const deckTheme = opts.theme || 'stardust';
  const enc = new TextEncoder();
  const files: Array<{ name: string; data: Uint8Array }> = [];
  const add = (name: string, text: string) => files.push({ name, data: enc.encode(text) });

  const slideOverrides = slides
    .map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`)
    .join('');
  add(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>` +
      `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>` +
      `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>` +
      `<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>` +
      `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
      slideOverrides +
      `</Types>`,
  );
  add('_rels/.rels', relsXml([{ id: 'rId1', type: REL.officeDoc, target: 'ppt/presentation.xml' }]));
  const now = '2026-01-01T00:00:00Z';
  add(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
      `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
      `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ` +
      `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
      `<dc:title>${xmlEscape(opts.deckTitle || 'TovCore Worship Slides')}</dc:title>` +
      `<dc:creator>TovCore</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>` +
      `<dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`,
  );

  const sldIdLst = slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('');
  add(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
      `<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
      `<p:sldIdLst>${sldIdLst}</p:sldIdLst>` +
      `<p:sldSz cx="${EMU_W}" cy="${EMU_H}" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  );
  add(
    'ppt/_rels/presentation.xml.rels',
    relsXml([
      { id: 'rId1', type: REL.slideMaster, target: 'slideMasters/slideMaster1.xml' },
      ...slides.map((_, i) => ({ id: `rId${i + 2}`, type: REL.slide, target: `slides/slide${i + 1}.xml` })),
    ]),
  );
  add('ppt/slideMasters/slideMaster1.xml', MASTER_XML);
  add(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    relsXml([
      { id: 'rId1', type: REL.slideLayout, target: '../slideLayouts/slideLayout1.xml' },
      { id: 'rId2', type: REL.theme, target: '../theme/theme1.xml' },
    ]),
  );
  add('ppt/slideLayouts/slideLayout1.xml', LAYOUT_XML);
  add(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    relsXml([{ id: 'rId1', type: REL.slideMaster, target: '../slideMasters/slideMaster1.xml' }]),
  );
  add('ppt/theme/theme1.xml', THEME_XML);
  slides.forEach((s, i) => {
    add(`ppt/slides/slide${i + 1}.xml`, slideXml(s, deckTheme));
    add(
      `ppt/slides/_rels/slide${i + 1}.xml.rels`,
      relsXml([{ id: 'rId1', type: REL.slideLayout, target: '../slideLayouts/slideLayout1.xml' }]),
    );
  });
  return zipStore(files);
}
