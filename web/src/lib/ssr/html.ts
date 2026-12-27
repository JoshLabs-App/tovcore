// 打开时才生成的页面（D-132）用的 HTML 小工具：构建时（.astro）和线上 Pages Function（functions/）共用，
// 所以这里不能 import node:fs、astro:* 或大数据表——要用的字都在构建时算好、放进数据文件（ssr/*-view.ts）。
// 输出和 Astro 渲染的一样（压缩后的 HTML，转义规则照 astro/runtime/server 的 escapeHTML / toAttributeString），
// 这样同一首歌本机 dev 和线上看到的是同一份。

/** 文字里的转义（同 Astro 的 escapeHTML） */
export const esc = (v: unknown) => String(v ?? '').replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[c]!);
/** 属性值里的转义（同 Astro 的 toAttributeString：只转 & 和 "） */
export const attr = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** 双语文字（同 components/T.astro）：en 有且不同才输出两份，CSS 按界面语言只显示一种 */
export function T(zh: string, en?: string | null, block = false): string {
  if (en && en !== zh) {
    const tag = block ? 'div' : 'span';
    return `<${tag} class="i-zh" lang="zh-Hans">${esc(zh)}</${tag}><${tag} class="i-en" lang="en">${esc(en)}</${tag}>`;
  }
  return esc(zh);
}
/** 评鉴文字（D-365）：没有英文版时英文界面不露中文，显示 enMissing（默认空），免得英文用户看到一段中文 */
export function TX(zh: string, en: string | null | undefined, block = false, enMissing = ''): string {
  const tag = block ? 'div' : 'span';
  const e = en || enMissing;
  return `<${tag} class="i-zh" lang="zh-Hans">${esc(zh)}</${tag}>` + (e ? `<${tag} class="i-en" lang="en">${esc(e)}</${tag}>` : '');
}
/** 双语 HTML（同 T.astro 的 slot 写法）：两段都是现成的 HTML，不转义 */
export function TH(zhHtml: string, enHtml: string, block = false): string {
  const tag = block ? 'div' : 'span';
  return `<${tag} class="i-zh" lang="zh-Hans">${zhHtml}</${tag}><${tag} class="i-en" lang="en">${enHtml}</${tag}>`;
}
/** 双语属性（同 lib/i18n.ts 的 ia） */
export const ia = (name: string, zh: string, en: string) => ` ${name}="${attr(zh)}" data-i18n="${name}" data-zh="${attr(zh)}" data-en="${attr(en)}"`;

/** 星级（同 components/Stars.astro） */
export function stars(value: number | null | undefined, kind: 'theology' | 'user' = 'user', size: 'sm' | 'md' | 'lg' = 'md'): string {
  const max = kind === 'theology' ? 10 : 5;
  const pct = value == null ? 0 : Math.max(0, Math.min(max, value)) / max * 100;
  const num = value == null
    ? `<span class="num empty">${T('未评', 'Not rated')}</span>`
    : `<span class="num">${value.toFixed(1)}<span class="sr">${T(`（满分 ${max}）`, ` (out of ${max})`)}</span></span>`;
  return `<span class="stars stars--${kind} stars--${size}"><span class="track" aria-hidden="true">★★★★★<span class="fill" style="width:${pct}%">★★★★★</span></span>${num}</span>`;
}

// 封面分级（同 lib/tier.ts，复制一份免得把浏览器端的 paintCover 打进 Function）
export const tierOf = (v?: number | null) => (!v ? 'u' : v >= 9.5 ? 'a' : v >= 8.5 ? 'b' : v >= 7 ? 'c' : 'd');
const coverTitle = (t: string) => t.replace(/\s*[（(][^）)]*[）)]\s*$/, '') || t;
/** 歌曲封面（同 components/Cover.astro） */
export function cover(title: string, score: number | null | undefined, size: 'sm' | 'lg', style?: string, cls = ''): string {
  const t = coverTitle(title);
  const sc = size === 'lg' ? `<span class="tcv-score">${score ? score.toFixed(1) : T('未评', 'Not rated')}</span>` : '';
  return `<span class="tcv tcv-${size} tc-${tierOf(score)} ${cls}" aria-hidden="true"${style ? ` style="${attr(style)}"` : ''}>${sc}<span class="tcv-t">${esc(size === 'sm' ? [...t][0] : t)}</span></span>`;
}

/** 底部播放器的曲目（data-track）：{id, t, a, g} */
export const trackJson = (id: string, title: string, artist: string, score?: number | null) =>
  JSON.stringify({ id, t: title, a: artist, ...(score != null ? { g: tierOf(score) } : {}) });

/** 往外壳（构建时用占位生成的一页）里填这一页的标题、说明、网址、结构化数据、正文。占位见 lib/ssr/shell.ts */
export const SHELL = {
  title: 'T', titleEn: 'E', desc: 'D', ld: 'L', body: '<!--B-->', body2: '<!--C-->',
};
export interface Head { title: string; titleEn: string; description: string; path: string; jsonld: object[] }
export function fillShell(shell: string, shellPath: string, head: Head, body: string, body2 = ''): string {
  const ld = head.jsonld.map((d) => `<script type="application/ld+json">${JSON.stringify(d)}</script>`).join('');
  // <title> 里的文字按文字转义，其余（data-zh、og:title、description…）都在属性里，按属性转义——和 Astro 一样
  return shell
    .replace(/(<title[^>]*>)([^<]*)(<\/title>)/, (_, a, t, b) => a + t.split(SHELL.title).join(esc(head.title)) + b)
    .split(`<script type="application/ld+json">"${SHELL.ld}"</script>`).join(ld)
    .split(SHELL.title).join(attr(head.title))
    .split(SHELL.titleEn).join(attr(head.titleEn))
    .split(SHELL.desc).join(attr(head.description))
    .split(shellPath).join(head.path)
    .replace(SHELL.body, () => body)
    .replace(SHELL.body2, () => body2);
}
