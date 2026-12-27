// 封面分级色（D-91 / O-54）：封面不用图片，代码现画；颜色按神学评分分级，浅底但五档拉得开（O-96 调深）。网站、安卓（ui/Design.kt）、iOS 用同一套色值。
// 样式类 .tcv / .tc-a… 在 styles/global.css；样张 /lab/tiers。服务端（.astro）和浏览器端（播放器、歌单拼图）都用这个文件。
export type Tier = 'a' | 'b' | 'c' | 'd' | 'u';
/** 神学分（10 分制，标准 v2.0）→ 等级：典范 ≥9.5 / 优良 ≥8.5 / 简明 ≥7.0 / 斟酌 / 未评（null 或 0，搜索索引里未评记 0）。
 *  就是 v1 星级门槛 4.75 / 4.25 / 3.5 × 2，对应标准里「9.5 以上内容丰富 / 8–9 没问题较简单 / 6–7 有简化」（D-108） */
export const tierOf = (v?: number | null): Tier => (!v ? 'u' : v >= 9.5 ? 'a' : v >= 8.5 ? 'b' : v >= 7 ? 'c' : 'd');
/** 每级的 [底色浅, 底色深]，歌单拼图等只要颜色的地方用 */
export const TIER_BG: Record<Tier, [string, string]> = {
  a: ['#DCCFF8', '#BBA6EF'], b: ['#D6E5F8', '#A9C8EE'], c: ['#D3EBE2', '#A5D2C1'], d: ['#F5E6CC', '#E2C595'], u: ['#F3F4F7', '#E3E6EC'],
};
/** 四档显示文字、门槛和排行页地址（D-215：/top/ 最高档，/top/b|c|d/ 其余三档）。首页统计、排行页共用。
 *  界面不写档名，zh / en 就是分数段，靠分级色区分（D-246） */
export const TIERS: { k: Exclude<Tier, 'u'>; zh: string; en: string; range: string }[] = [
  { k: 'a', zh: '9.5+', en: '9.5+', range: '9.5–10' },
  { k: 'b', zh: '9.4–8.5', en: '9.4–8.5', range: '8.5–9.4' },
  { k: 'c', zh: '8.4–7', en: '8.4–7', range: '7.0–8.4' },
  { k: 'd', zh: '7 以下', en: 'Below 7', range: '6.9 ↓' },
];
export const tierUrl = (k: Tier) => (k === 'a' ? '/top/' : `/top/${k}/`);
export const TIER_CLASSES = ['tc-a', 'tc-b', 'tc-c', 'tc-d', 'tc-u'];
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** 封面上只放主标题：去掉结尾括号里的副标题 */
export const coverTitle = (t: string) => t.replace(/\s*[（(][^）)]*[）)]\s*$/, '') || t;
/** 封面里面的字：small = 小图只放歌名第一个字；否则放歌名 */
export const coverInner = (title: string, small: boolean) => `<span class="tcv-t">${esc(small ? [...coverTitle(title)][0] ?? '' : coverTitle(title))}</span>`;
/** 给已有元素套上封面（播放器、音乐页「正在播放」用） */
export function paintCover(el: HTMLElement, title: string, tier: Tier | undefined, small: boolean) {
  el.classList.remove(...TIER_CLASSES);
  el.classList.add('tcv', `tc-${tier ?? 'u'}`, small ? 'tcv-sm' : 'tcv-lg');
  el.classList.remove(small ? 'tcv-lg' : 'tcv-sm');
  el.style.backgroundImage = '';
  el.innerHTML = coverInner(title, small);
}

/** 大封面动态（D-243）：按歌名 + 歌手固定挑一种，FNV-1a 哈希和 iOS / 安卓一样，三端同一首歌同一种。样式在 global.css 的 .tcv-m-* */
const MOTIONS = ['breathe', 'sheen', 'flow', 'cross', 'blob', 'line', 'tilt', 'hue', 'aurora', 'grain', 'mesh'] as const;
export function motionClass(title: string, artist: string): string {
  // 64 位拆成高低两个 32 位算，不用 BigInt：老电视浏览器（Chromium 63）没有 BigInt，写了整段脚本都解析不了
  // 乘 FNV 质数 0x100000001b3 = 2^40 + 0x1b3：低位 × 0x1b3 的进位和 lo << 40 都落进高位
  let hi = 0xcbf29ce4, lo = 0x84222325;
  for (const b of new TextEncoder().encode(`${title}|${artist}`)) {
    lo = (lo ^ b) >>> 0;
    const t = lo * 0x1b3;
    hi = (hi * 0x1b3 + Math.floor(t / 0x100000000) + (lo % 0x1000000) * 0x100) % 0x100000000;
    lo = t % 0x100000000;
  }
  const n = MOTIONS.length;
  return `tcv-m tcv-m-${MOTIONS[((hi % n) * (0x100000000 % n) + lo) % n]}`;
}
