/**
 * 投影片效果库（D-543 追加四，2026-12-27 JOSHUA 定）。
 * 原话：「不同色，效果也应该非常明显的不同，才感觉是在切换歌，不要太接近的，
 * 目前都是这类，很接近，我们来做一个效果库？」「看一下北美流行的，很多大的动态的，还是会变化大的」
 * 北美大教会（Elevation/Hillsong/Lakewood 整面 LED 墙）+ 主流背景库（CMG/Motion Worship）
 * 热门类目：几何、粒子、Bokeh、抽象、霓虹、光轨、多边形、彩绘玻璃、余烬、活水、深空星云；
 * 速度分 Slow/Medium/Fast 按歌曲速度匹配（CMG TempoMatch）。
 * 故效果库做大动态：大面积色块流动 / 大光束 / 大几何形变 / 光轨穿行，变化一眼可见，
 * 不是只换色、不是小粒子飘。8 种形态互不相同 + 纯黑极简（经文/结尾）+ 纯白（旧 light）。
 * 底线不变：中央歌词带压暗可读、白字软阴影、无 backdrop-filter、canvas + DPR 上限 1.5、
 * 低性能降级、prefers-reduced-motion 静态（见 slide-projector.ts）。
 * 旧五主题与 dark/light 兼容映射到效果库，不破坏已有调用与旧 deck（读取归一化）。
 */
export type SlideEffectId =
  | 'stardust'
  | 'beams'
  | 'water'
  | 'embers'
  | 'aurora'
  | 'neon'
  | 'geometric'
  | 'stained-glass'
  | 'pure-black'
  | 'light';
/** 旧名保留：theme 参数与 effect 参数同义，值统一为效果 id */
export type SlideThemeId = SlideEffectId;
export type SlidePace = 'slow' | 'medium' | 'fast';

export interface SlideTheme {
  id: SlideEffectId;
  zh: string;
  /** 一句话形态说明（AI 选效果 / manifest / 页面清单共用） */
  desc: string;
  /** 速度档：快歌 Fast 大动态、慢歌 Slow、经文结尾最安静 */
  pace: SlidePace;
  dark: boolean;
  /** 背景底色（中央安静带） */
  base: string;
  glow: string;
  glow2: string;
  /** 第三色：形态描边/高光/光轨用，拉开与相邻效果的色距 */
  accent: string;
  fg: string;
  sub: string;
  credit: string;
  particles: number;
  speed: number;
}

export const SLIDE_THEMES: Record<SlideEffectId, SlideTheme> = {
  stardust: { id: 'stardust', zh: '星尘深空', desc: '深蓝紫星云大色块缓移 + 星尘闪烁 + 偶发流星光轨', pace: 'slow', dark: true, base: '04081F', glow: '1D4E89', glow2: '6D3BD1', accent: '37B6FF', fg: 'FFFFFF', sub: 'B9CBE8', credit: '7E93B8', particles: 150, speed: 1 },
  beams: { id: 'beams', zh: '光束扫射', desc: '暖金多道宽光束从上方大角度摆动扫射 + 底部晨光', pace: 'fast', dark: true, base: '170C02', glow: '8A5A12', glow2: 'F2B33D', accent: 'FFE3A3', fg: 'FFFFFF', sub: 'EBD9B4', credit: 'B39A6B', particles: 60, speed: 1.7 },
  water: { id: 'water', zh: '水波荡漾', desc: '墨绿青多层波纹横向流动起伏 + 水面高光线', pace: 'slow', dark: true, base: '02140F', glow: '0E5A46', glow2: '19B38A', accent: '5EEAD4', fg: 'FFFFFF', sub: 'B7DCCB', credit: '7FA895', particles: 40, speed: 0.9 },
  embers: { id: 'embers', zh: '余烬上升', desc: '暗红橙底部火光呼吸 + 大量火星摇曳上升', pace: 'medium', dark: true, base: '180302', glow: '7A1608', glow2: 'E4571D', accent: 'FDBA4C', fg: 'FFFFFF', sub: 'E8C4C4', credit: 'B08585', particles: 130, speed: 1.4 },
  aurora: { id: 'aurora', zh: '极光光带', desc: '紫绿青极光光幕在上方波浪垂落 + 光丝竖纹流动', pace: 'slow', dark: true, base: '0A0620', glow: '4C1D95', glow2: '0EA47A', accent: '38BDF8', fg: 'FFFFFF', sub: 'CFC4F5', credit: '9588C4', particles: 60, speed: 0.95 },
  neon: { id: 'neon', zh: '霓虹抽象', desc: '电蓝品红紫大色块快速流动变形 + 斜向光轨穿行（青年/大会场）', pace: 'fast', dark: true, base: '07031F', glow: '2563EB', glow2: 'D946EF', accent: '22D3EE', fg: 'FFFFFF', sub: 'D8CFF5', credit: '9A8FC4', particles: 70, speed: 2.3 },
  geometric: { id: 'geometric', zh: '几何多边形', desc: '金蓝大三角形/六边形/菱形旋转漂移、缩放呼吸', pace: 'fast', dark: true, base: '081226', glow: '1D4ED8', glow2: 'F59E0B', accent: 'FDE68A', fg: 'FFFFFF', sub: 'C7D6F5', credit: '8CA3CC', particles: 30, speed: 1.9 },
  'stained-glass': { id: 'stained-glass', zh: '彩绘玻璃光', desc: '红金青紫菱形玻璃窗格大面积明暗波浪流转', pace: 'medium', dark: true, base: '12081F', glow: '9333EA', glow2: 'D97706', accent: '0D9488', fg: 'FFFFFF', sub: 'E5D9F5', credit: 'A894C4', particles: 24, speed: 1.15 },
  'pure-black': { id: 'pure-black', zh: '纯黑极简', desc: '纯黑 + 微光尘，经文/标题/结尾最安静', pace: 'slow', dark: true, base: '000000', glow: '111111', glow2: '1C1C1C', accent: '333333', fg: 'FFFFFF', sub: 'BBBBBB', credit: '888888', particles: 18, speed: 0.5 },
  light: { id: 'light', zh: '纯白', desc: '纯白底深字（旧 light 兼容）', pace: 'slow', dark: false, base: 'FFFFFF', glow: 'E8EDF5', glow2: 'D5DEEE', accent: 'B9C8E2', fg: '1A1A1A', sub: '666666', credit: '999999', particles: 0, speed: 0 },
};

/** 效果库清单（8 种大动态 + 纯黑极简）：manifest / 工具描述 / /mcp/ 页面共用一份 */
export const SLIDE_EFFECTS: Array<{ id: SlideEffectId; zh: string; pace: SlidePace; desc: string }> = (
  ['stardust', 'beams', 'water', 'embers', 'aurora', 'neon', 'geometric', 'stained-glass', 'pure-black'] as SlideEffectId[]
).map((id) => {
  const t = SLIDE_THEMES[id];
  return { id: t.id, zh: t.zh, pace: t.pace, desc: t.desc };
});

const ALIASES: Record<string, SlideEffectId | 'auto'> = {
  auto: 'auto', '自动': 'auto',
  // 新效果库：英文 id / 简称 / 中文名都认
  stardust: 'stardust', stars: 'stardust', nebula: 'stardust', '星尘': 'stardust', '星尘深空': 'stardust', '深空': 'stardust', '星空': 'stardust',
  beams: 'beams', beam: 'beams', rays: 'beams', '光束': 'beams', '光束扫射': 'beams', '晨光': 'beams',
  water: 'water', waves: 'water', wave: 'water', '水波': 'water', '水波荡漾': 'water', '活水': 'water', '静水': 'water',
  embers: 'embers', ember: 'embers', fire: 'embers', '余烬': 'embers', '余烬上升': 'embers', '火星': 'embers', '火焰': 'embers',
  aurora: 'aurora', '极光': 'aurora', '极光光带': 'aurora', '光带': 'aurora',
  neon: 'neon', '霓虹': 'neon', '霓虹抽象': 'neon',
  geometric: 'geometric', geometry: 'geometric', polygons: 'geometric', polygon: 'geometric', '几何': 'geometric', '几何多边形': 'geometric', '多边形': 'geometric',
  'stained-glass': 'stained-glass', stained: 'stained-glass', glass: 'stained-glass', '彩绘玻璃': 'stained-glass', '彩绘玻璃光': 'stained-glass', '玻璃': 'stained-glass',
  'pure-black': 'pure-black', '纯黑': 'pure-black', '纯黑极简': 'pure-black', '极简': 'pure-black',
  // 旧五主题 / 旧参数兼容映射（已有调用与旧 deck 不破坏）
  dark: 'pure-black', black: 'pure-black',
  light: 'light', white: 'light', '纯白': 'light',
  'deep-blue': 'stardust', blue: 'stardust', '深蓝': 'stardust', '深蓝光尘': 'stardust',
  'warm-gold': 'beams', gold: 'beams', '暖金': 'beams', '暖金晨光': 'beams',
  'ink-green': 'water', green: 'water', '墨绿': 'water', '墨绿静水': 'water',
  'dark-red': 'embers', red: 'embers', '暗红': 'embers', '暗红敬拜': 'embers',
};

/** theme/effect 参数解析：新效果名、中文名、旧五主题、旧 dark/light 都认；不指定 = auto */
export function resolveThemeArg(input: unknown): SlideEffectId | 'auto' {
  if (typeof input !== 'string' || !input.trim()) return 'auto';
  return ALIASES[input.trim().toLowerCase()] ?? ALIASES[input.trim()] ?? 'auto';
}
export const resolveEffectArg = resolveThemeArg;

/** 任意存量 theme 值（旧 id/中文/未知）归一到效果库 id；未知回退星尘深空 */
export function canonicalThemeId(id: string | undefined): SlideEffectId {
  if (!id) return 'stardust';
  const hit = ALIASES[String(id).trim().toLowerCase()] ?? ALIASES[String(id).trim()];
  return hit && hit !== 'auto' ? hit : 'stardust';
}

export function themeOf(id: string | undefined): SlideTheme {
  return SLIDE_THEMES[canonicalThemeId(id)];
}

/**
 * auto 选效果（按情绪 + 歌曲速度分档，CMG TempoMatch 式）：
 * 十字架/宝血/受难 → 余烬上升（暗红）；晨光/复活/荣耀/盼望/喜乐 → 光束扫射（暖金）；
 * 平安/安息/活水/医治/等候 → 水波荡漾（墨绿）；快歌 → 霓虹抽象 Fast 大动态；
 * 中速 → 几何多边形；慢歌 → 星尘深空 Slow。经文/标题/结尾由调用方给纯黑极简。
 */
export function pickSongTheme(song: { tempo?: string; themes?: string[]; title?: string }): SlideEffectId {
  const hay = `${(song.themes || []).join(' ')} ${song.title || ''}`;
  if (/十字架|宝血|受难|十架/.test(hay)) return 'embers';
  if (/晨光|复活|荣耀|盼望|喜乐|得胜/.test(hay)) return 'beams';
  if (/平安|安息|活水|医治|等候|静默/.test(hay)) return 'water';
  if (song.tempo === 'fast') return 'neon';
  if (song.tempo === 'medium') return 'geometric';
  return 'stardust';
}

/**
 * auto 相邻歌曲效果+颜色必不同（2026-12-27 JOSHUA：「第一个切换，例如第一首与第二首，
 * 就应该换不同的风格吧」+ 效果库追加：形态也要明显不同）。
 * 首选撞上一首（或上上首）换次选：次选按速度档/情绪相近排，整套轮换明显但不乱跳；
 * 8 种效果足够三首三形态三色。纯黑/纯白不进 auto 轮换（纯黑留给经文/结尾）。
 */
const THEME_FALLBACKS: Record<string, SlideEffectId[]> = {
  stardust: ['stardust', 'aurora', 'water', 'geometric', 'beams', 'neon', 'stained-glass', 'embers'],
  beams: ['beams', 'geometric', 'neon', 'embers', 'stained-glass', 'stardust', 'aurora', 'water'],
  water: ['water', 'aurora', 'stardust', 'stained-glass', 'geometric', 'beams', 'embers', 'neon'],
  embers: ['embers', 'beams', 'stained-glass', 'neon', 'geometric', 'stardust', 'water', 'aurora'],
  aurora: ['aurora', 'stardust', 'water', 'neon', 'stained-glass', 'geometric', 'beams', 'embers'],
  neon: ['neon', 'geometric', 'beams', 'aurora', 'stained-glass', 'embers', 'stardust', 'water'],
  geometric: ['geometric', 'neon', 'beams', 'stained-glass', 'aurora', 'stardust', 'embers', 'water'],
  'stained-glass': ['stained-glass', 'aurora', 'geometric', 'embers', 'beams', 'water', 'neon', 'stardust'],
};

export function nextSongTheme(
  preferred: SlideEffectId,
  prev: SlideEffectId | SlideEffectId[] | undefined,
): SlideEffectId {
  const first = canonicalThemeId(preferred);
  const order = THEME_FALLBACKS[first] ?? THEME_FALLBACKS['stardust']!;
  const recent = (Array.isArray(prev) ? prev : prev ? [prev] : []).slice(-2).map((x) => canonicalThemeId(x));
  // 相邻必不同；能避开上上首也避开（三首三形态），避不开至少保相邻不同
  return order.find((id) => !recent.includes(id)) ?? order.find((id) => id !== recent[recent.length - 1]) ?? order[0]!;
}
