// TovCore Cover System：自制封面（O-39 / D-68）。不一张张画，按规格从「歌名 + 音乐人」算出来。
// 同一首歌永远同一张（播放器也不随机）；改规格 = 改这个文件，全站封面一起换。原专辑封面一律不用（只存档）。
//
// 规格（JOSHUA 2026-10-07 定「方案二」）：同色系柔和渐变 + 左下大字，别的什么都不放。
//   v1 几何线 + 光晕、v3 色场 / 大形体 / 五种构图都试过，JOSHUA：「造型不时尚，太花，又乱」，已作废。
//   颜色   6 组品牌深浅色（深蓝 / 紫 / 蓝紫），自下往上由深到浅，不跨色相；按音乐人挑，同一音乐人只在两组之间变
//   文字   左下：歌名苹方 / Inter 粗体（字大，最多中文 2 行、英文 3 行），下面一行音乐人小字
//   颗粒   3.5% 噪点，去掉「电脑渐变」感
//   尺寸   mode：full（≥160px，歌名 + 音乐人）/ title（96–159px，只歌名）/ art（<96px，不放字）
//   歌单   playlistCover：前 4 首歌的封面（不带字）拼 2×2 + 深色渐变 + 歌单名 + 「作者 · N 首 · TOVCORE」

export type CoverMode = 'full' | 'title' | 'art';
const GRADS: [string, string][] = [['#0B1E38', '#376DAA'], ['#24164A', '#8A69F2'], ['#122D52', '#6C4BD4'], ['#1B1530', '#5436B5'], ['#0F2A4A', '#5F8FC8'], ['#2A1F3D', '#A88BFF']];

function hash(s: string): number {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  return h >>> 0;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const CJK = /[㐀-鿿]/;

/** 主标题 / 副标题：括号里的、Vol.N、「第 N 集」挪到副标题，主标题只留核心名字。 */
function splitTitle(t: string): [string, string] {
  const m = t.match(/^(.+?)\s*[（(]([^）)]+)[）)]\s*$/);
  if (m) return [m[1].trim(), m[2].trim()];
  const v = t.match(/^(.+?)\s*(vol\.?\s*\d+|volume\s*\d+|第[一二三四五六七八九十\d]+[集辑輯])$/i);
  if (v) return [v[1].trim(), v[2].trim()];
  return [t.trim(), ''];
}

const units = (s: string) => [...s].reduce((n, c) => n + (CJK.test(c) ? 1 : c === ' ' ? 0.3 : /[A-Z]/.test(c) ? 0.68 : 0.56), 0);

/** 断行：每行最多 maxUnits 个字宽。中文均分（4 字 2+2、5 字 3+2），行首不放收尾标点。 */
function wrap(title: string, maxUnits: number, maxLines: number): string[] {
  const lines: string[] = [];
  if (CJK.test(title)) {
    // 汉字一个一个算，连着的字母数字（10/12、Vol）算一块不拆开；按总宽均分成几行
    const toks = title.match(/[\u3400-\u9fff，。、！？：）」』]|[^\u3400-\u9fff\s]+|\s+/g) ?? [];
    const total = units(title);
    const target = total / Math.ceil(total / Math.max(1, maxUnits));
    let cur = '';
    for (const t of toks) {
      if (cur.trim() && units(cur + t) > target + 0.01 && !/^[，。、！？：）」』]/.test(t)) { lines.push(cur.trim()); cur = t.trim() ? t : ''; }
      else cur += t;
    }
    if (cur.trim()) lines.push(cur.trim());
    for (let i = 1; i < lines.length; i++) {
      const p = lines[i].match(/^[）)」』，。、！？：]+/);
      if (p) { lines[i - 1] += p[0]; lines[i] = lines[i].slice(p[0].length); }
    }
  } else {
    let cur = '';
    for (const w of title.split(/\s+/)) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && units(next) > maxUnits) { lines.push(cur); cur = w; } else cur = next;
    }
    if (cur) lines.push(cur);
  }
  const out = lines.filter(Boolean);
  if (out.length > maxLines) { out.length = maxLines; out[maxLines - 1] = out[maxLines - 1].replace(/.$/, '…'); }
  return out;
}

/** 从大到小试字号，所有行都放得进 width。 */
function fit(title: string, width: number, maxSize: number, minSize: number, maxLines: number) {
  for (let size = maxSize; size >= minSize; size -= 4) {
    const lines = wrap(title, width / size, maxLines);
    if (!lines.some((l) => l.endsWith('…')) && lines.every((l) => units(l) * size <= width)) return { size, lines };
  }
  return { size: minSize, lines: wrap(title, width / minSize, maxLines) };
}


/** 这首歌封面的两个渐变色 [深, 浅]。浏览器端歌单拼图也用它（scripts/plcover.ts），不用下载图片。 */
export function coverColors(title: string, artist: string): [string, string] {
  return GRADS[(hash(artist) + (hash(`${artist}|${title}`) % 2)) % GRADS.length];
}

/** 歌曲封面 SVG。 */
export function genCover(title: string, artist: string, mode: CoverMode = 'full'): string {
  const h = hash(`${artist}|${title}`);
  const id = `s${h.toString(36)}`;
  const [main] = splitTitle(title);
  const cjk = CJK.test(main);
  const font = cjk ? `'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', sans-serif` : `'Inter', 'Helvetica Neue', -apple-system, sans-serif`;
  const [a, b] = coverColors(title, artist);
  let text = '';
  if (mode !== 'art') {
    const { size, lines } = fit(main, 860, cjk ? 180 : 160, cjk ? 96 : 84, cjk ? 2 : 3);
    const lh = size * (cjk ? 1.1 : 1.0);
    const y0 = (mode === 'full' ? 860 : 910) - (lines.length - 1) * lh;
    text = `<text font-family="${font}" font-weight="700" font-size="${size}" fill="#FFFFFF" letter-spacing="${(-0.015 * size).toFixed(1)}">${lines.map((l, i) => `<tspan x="80" y="${(y0 + i * lh).toFixed(0)}">${esc(l)}</tspan>`).join('')}</text>`;
    if (mode === 'full') text += `<text x="82" y="930" font-family="'Inter', -apple-system, 'PingFang SC', sans-serif" font-weight="500" font-size="30" fill="rgba(255,255,255,.7)">${esc(artist)}</text>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" role="img" aria-label="${esc(title)}"><defs><linearGradient id="${id}g" x1="0" y1="1" x2="0.6" y2="0"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient><filter id="${id}n"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${h % 997}"/><feColorMatrix type="saturate" values="0"/></filter></defs><rect width="1000" height="1000" fill="url(#${id}g)"/><rect width="1000" height="1000" filter="url(#${id}n)" opacity="0.035"/>${text}</svg>`;
}

/** 歌单封面：前 4 首歌的封面（不带字）拼 2×2，底部压一层深色渐变 + 歌单名 + 「N 首 · TovCore」。不够 4 首用歌单名补。 */
export function playlistCover(name: string, author: string, list: { title: string; artist: string }[], total = list.length): string {
  const four = [...list.slice(0, 4)];
  while (four.length < 4) four.push({ title: `${name}#${four.length}`, artist: author });
  const tiles = four.map((s, i) => genCover(s.title, s.artist, 'art')
    .replace(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 1000 1000"[^>]*>/, `<svg x="${(i % 2) * 500}" y="${Math.floor(i / 2) * 500}" width="500" height="500" viewBox="0 0 1000 1000">`)).join('');
  const id = `p${hash(name + author).toString(36)}`;
  const cjk = CJK.test(name);
  const { size, lines } = fit(name, 860, cjk ? 120 : 112, cjk ? 64 : 56, 2);
  const lh = size * (cjk ? 1.05 : 0.95);
  const y0 = 880 - (lines.length - 1) * lh;
  const font = cjk ? `'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', sans-serif` : `'Inter', 'Helvetica Neue', -apple-system, sans-serif`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" role="img" aria-label="${esc(name)}">
<defs><linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0.35" stop-color="#0B1020" stop-opacity="0"/><stop offset="1" stop-color="#0B1020" stop-opacity="0.82"/></linearGradient></defs>
${tiles}
<rect width="1000" height="1000" fill="url(#${id}g)"/>
<text font-family="${font}" font-weight="700" font-size="${size}" fill="#F7F9FF" letter-spacing="${(-0.02 * size).toFixed(1)}">${lines.map((l, i) => `<tspan x="64" y="${(y0 + i * lh).toFixed(0)}">${esc(l)}</tspan>`).join('')}</text>
<text x="66" y="950" font-family="'Inter', -apple-system, 'PingFang SC', sans-serif" font-weight="500" font-size="26" fill="#C5D3F0" letter-spacing="3">${esc(author)} · ${total} 首 · TOVCORE</text>
</svg>`;
}
