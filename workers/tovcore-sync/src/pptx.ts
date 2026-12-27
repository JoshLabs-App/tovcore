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
 * 效果库静态代表画面（D-543 追加四）：投屏大动态在 PPTX 里用原生渐变/形状模拟同形态——
 * 星尘=星云椭圆+四角星、光束=斜光束矩形、水波=波浪带、余烬=底部火光+火星点、
 * 极光=上方光幕带、霓虹=品红电蓝大色块+光轨、几何=大三角/六边形/菱形、彩绘玻璃=菱形窗格。
 * 形状数克制（≤16/页），文件不膨胀；最后压中央暗带保歌词可读。
 */
function effectShapes(th: ReturnType<typeof themeOf>): string[] {
  const fx = th.id;
  const S: string[] = [];
  let id = 10;
  const add = (geom: string, x: number, y: number, cx: number, cy: number, color: string, alpha: number, rot = 0, line?: string) =>
    S.push(fxShape(id++, fx, geom, x, y, cx, cy, color, alpha, rot, line));
  if (fx === 'pure-black' || fx === 'light') return S;
  if (fx === 'stardust') {
    add('ellipse', -2743200, -3657600, 9144000, 6400800, th.glow, 58);
    add('ellipse', EMU_W - 6400800, -2743200, 9144000, 6400800, th.glow2, 46);
    add('ellipse', 2743200, EMU_H - 3657600, 7315200, 4572000, th.accent, 26);
    for (const [x, y, r] of [[914400, 731520, 365760], [10058400, 914400, 457200], [10972800, 4572000, 365760], [1371600, 5029200, 274320], [6400800, 548640, 274320]] as const)
      add('star4', x, y, r, r, 'FFFFFF', 85);
  } else if (fx === 'beams') {
    add('ellipse', 1828800, EMU_H - 2743200, EMU_W - 3657600, 4572000, th.glow2, 42);
    for (const [x, rot, c] of [[457200, 24, th.accent], [2743200, 14, th.glow2], [5029200, 4, th.accent], [7315200, -8, th.glow2], [9601200, -20, th.accent]] as const)
      add('rect', x, -1828800, 1371600, EMU_H + 3657600, c, 34, rot);
  } else if (fx === 'water') {
    add('ellipse', -2743200, -3657600, 8229600, 5486400, th.glow, 50);
    for (let k = 0; k < 5; k++)
      add('wave', -914400, 2286000 + k * 914400, EMU_W + 1828800, 1371600, k % 2 ? th.glow2 : th.glow, 30 + k * 8);
    add('wave', -914400, 3657600, EMU_W + 1828800, 914400, th.accent, 22);
  } else if (fx === 'embers') {
    add('ellipse', -1828800, EMU_H - 3657600, 9144000, 5486400, th.glow2, 52);
    add('ellipse', EMU_W - 7315200, EMU_H - 3200400, 9144000, 5486400, th.glow, 58);
    add('ellipse', 3657600, EMU_H - 2286000, 4572000, 3200400, th.accent, 34);
    for (const [x, y, r] of [[1371600, 4114800, 182880], [2743200, 2743200, 137160], [4572000, 3657600, 228600], [6400800, 2286000, 137160], [8229600, 3200400, 182880], [10058400, 4114800, 137160], [9144000, 1371600, 91440], [3657600, 1371600, 91440]] as const)
      add('ellipse', x, y, r, r, th.accent, 90);
  } else if (fx === 'aurora') {
    add('ellipse', -2743200, -4572000, 10972800, 6400800, th.glow, 55);
    for (const [x, c, a] of [[0, th.glow2, 38], [2743200, th.accent, 30], [5486400, th.glow2, 42], [8229600, th.glow, 48]] as const)
      add('rect', x, -914400, 3657600, 4114800, c, a, 8);
    add('ellipse', EMU_W - 6400800, -3657600, 8229600, 5486400, th.accent, 26);
    for (const [x, y] of [[914400, 4572000], [10058400, 5029200], [6400800, 5486400]] as const)
      add('star4', x, y, 274320, 274320, 'FFFFFF', 80);
  } else if (fx === 'neon') {
    add('ellipse', -2743200, -2743200, 9144000, 7315200, th.glow, 62);
    add('ellipse', EMU_W - 6400800, -1828800, 9144000, 7315200, th.glow2, 55);
    add('ellipse', 2743200, EMU_H - 3657600, 7315200, 5486400, th.accent, 40);
    for (const [y, c] of [[1371600, th.accent], [2743200, th.glow2], [4114800, th.glow]] as const)
      add('rect', 914400, y, 10058400, 91440, c, 80, -9);
  } else if (fx === 'geometric') {
    add('ellipse', -2743200, -3657600, 8229600, 5486400, th.glow, 42);
    add('triangle', 457200, 457200, 3200400, 2743200, th.glow2, 30, 12, th.glow2);
    add('hexagon', EMU_W - 4114800, 365760, 3657600, 3200400, th.glow, 34, 0, th.accent);
    add('diamond', EMU_W - 3657600, EMU_H - 3657600, 3200400, 3200400, th.accent, 26, 0, th.glow2);
    add('diamond', 365760, EMU_H - 3200400, 2743200, 2743200, th.glow, 34, 0, th.glow2);
    add('hexagon', 5029200, 182880, 2286000, 1828800, th.glow2, 28, 0, th.accent);
    add('triangle', 5486400, EMU_H - 2286000, 2743200, 2286000, th.glow2, 26, 180, th.accent);
  } else if (fx === 'stained-glass') {
    const cols = [th.glow, th.glow2, th.accent, 'B91C1C', '0D9488', 'D97706', '2563EB', '9333EA'];
    let n = 0;
    for (let gy = 0; gy < 3; gy++)
      for (let gx = 0; gx < 5; gx++)
        add('diamond', gx * 2438400 - 457200 + (gy % 2 ? 1219200 : 0), gy * 2286000 - 457200, 2743200, 2743200, cols[n++ % cols.length]!, 34 + ((gx + gy) % 3) * 16);
  }
  // 中央暗带：静态画面再大，歌词仍可读
  add('ellipse', 1371600, 731520, EMU_W - 2743200, EMU_H - 1463040, th.base, 52);
  return S;
}

function slideXml(slide: PptxSlide, deckTheme: string): string {
  const th = themeOf(slide.theme || deckTheme);
  const fg = th.fg;
  const sub = th.sub;
  const shapes: string[] = effectShapes(th);
  if (slide.kind === 'title') {
    const paras = [para(slide.title || '', 48, fg, true, 18)];
    if (slide.subtitle) paras.push(para(slide.subtitle, 22, sub));
    shapes.push(textBox(2, 'Title', 457200, 2286000, EMU_W - 914400, 2286000, paras.join('')));
  } else {
    const lines = slide.lines || [];
    const size = lines.length <= 4 ? 40 : 36;
    const paras = lines.map((l) => para(l, size, fg)).join('');
    shapes.push(textBox(2, 'Lyrics', 457200, 365760, EMU_W - 914400, EMU_H - 731520, paras));
    if (slide.subtitle) {
      shapes.push(textBox(3, 'Ref', 457200, EMU_H - 640080, EMU_W - 914400, 457200, para(slide.subtitle, 18, sub)));
    }
  }
  if (slide.footer) {
    const credit = th.credit;
    shapes.push(textBox(4, 'Credits', 457200, EMU_H - 411480, EMU_W - 914400, 365760, para(slide.footer, 11, credit)));
  }
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<p:sld ${NS}><p:cSld><p:bg><p:bgPr><a:gradFill rotWithShape="1"><a:gsLst>` +
    `<a:gs pos="0"><a:srgbClr val="${th.glow}"/></a:gs><a:gs pos="45000"><a:srgbClr val="${th.base}"/></a:gs>` +
    `<a:gs pos="100000"><a:srgbClr val="${th.base}"/></a:gs></a:gsLst>` +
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
