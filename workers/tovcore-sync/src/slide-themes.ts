/**
 * 投影片效果库（D-543 追加四，2026-12-27 JOSHUA 定）。
 * 原话：「不同色，效果也应该非常明显的不同，才感觉是在切换歌，不要太接近的，
 * 目前都是这类，很接近，我们来做一个效果库？」「看一下北美流行的，很多大的动态的，还是会变化大的」
 * 北美大教会（Elevation/Hillsong/Lakewood 整面 LED 墙）+ 主流背景库（CMG/Motion Worship）
 * 热门类目：几何、粒子、Bokeh、抽象、霓虹、光轨、多边形、彩绘玻璃、余烬、活水、深空星云；
 * 速度分 Slow/Medium/Fast 按歌曲速度匹配（CMG TempoMatch）。
 * 故效果库做大动态：大面积色块流动 / 大光束 / 大几何形变 / 光轨穿行，变化一眼可见，
 * 不是只换色、不是小粒子飘。8 种形态互不相同 + 纯黑极简（经文/结尾）+ 纯白（旧 light）。
 * 小点规则（2026-12-27 JOSHUA）：「不需要一直有很多小点的，如果是小点的，就是小点的专门的效果，
 * 而不是每一个效果都放小点上去」——只有星尘深空保留星点（小点专门效果），余烬少量大火星，
 * 其余效果一律无小点，靠大范围光场/光带/波纹/色块本身。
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
  | 'bokeh'
  | 'ink-flow'
  | 'waterfall'
  | 'cross-light'
  | 'candle'
  | 'dawn-clouds'
  | 'tunnel'
  | 'prism'
  | 'golden-wave'
  | 'painted'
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
  beams: { id: 'beams', zh: '光束扫射', desc: '暖金多道宽光束从上方大角度摆动扫射 + 底部晨光', pace: 'fast', dark: true, base: '170C02', glow: '8A5A12', glow2: 'F2B33D', accent: 'FFE3A3', fg: 'FFFFFF', sub: 'EBD9B4', credit: 'B39A6B', particles: 0, speed: 1.7 },
  water: { id: 'water', zh: '水波荡漾', desc: '墨绿青多层波纹横向流动起伏 + 水面高光线', pace: 'slow', dark: true, base: '02140F', glow: '0E5A46', glow2: '19B38A', accent: '5EEAD4', fg: 'FFFFFF', sub: 'B7DCCB', credit: '7FA895', particles: 0, speed: 0.9 },
  embers: { id: 'embers', zh: '余烬上升', desc: '暗红橙底部大火光呼吸 + 少量大火星上升', pace: 'medium', dark: true, base: '180302', glow: '7A1608', glow2: 'E4571D', accent: 'FDBA4C', fg: 'FFFFFF', sub: 'E8C4C4', credit: 'B08585', particles: 36, speed: 1.4 },
  aurora: { id: 'aurora', zh: '极光光带', desc: '紫绿青极光光幕在上方波浪垂落 + 光丝竖纹流动', pace: 'slow', dark: true, base: '0A0620', glow: '4C1D95', glow2: '0EA47A', accent: '38BDF8', fg: 'FFFFFF', sub: 'CFC4F5', credit: '9588C4', particles: 0, speed: 0.95 },
  neon: { id: 'neon', zh: '霓虹抽象', desc: '电蓝品红紫大色块快速流动变形 + 斜向光轨穿行（青年/大会场）', pace: 'fast', dark: true, base: '07031F', glow: '2563EB', glow2: 'D946EF', accent: '22D3EE', fg: 'FFFFFF', sub: 'D8CFF5', credit: '9A8FC4', particles: 0, speed: 2.3 },
  geometric: { id: 'geometric', zh: '几何多边形', desc: '金蓝大三角形/六边形/菱形旋转漂移、缩放呼吸', pace: 'fast', dark: true, base: '081226', glow: '1D4ED8', glow2: 'F59E0B', accent: 'FDE68A', fg: 'FFFFFF', sub: 'C7D6F5', credit: '8CA3CC', particles: 0, speed: 1.9 },
  'stained-glass': { id: 'stained-glass', zh: '彩绘玻璃光', desc: '红金青紫菱形玻璃窗格大面积明暗波浪流转', pace: 'medium', dark: true, base: '12081F', glow: '9333EA', glow2: 'D97706', accent: '0D9488', fg: 'FFFFFF', sub: 'E5D9F5', credit: 'A894C4', particles: 0, speed: 1.15 },
  'bokeh': { id: 'bokeh', zh: '大光斑', desc: '超大柔焦光圆缓慢漂移呼吸（大光斑，不是小点）', pace: 'slow', dark: true, base: '140A24', glow: '7C3AED', glow2: 'EC4899', accent: 'FBBF24', fg: 'FFFFFF', sub: 'E9D5FF', credit: 'A78BCA', particles: 0, speed: 0.8 },
  'ink-flow': { id: 'ink-flow', zh: '墨流', desc: '深靛青墨云大团翻涌扩散，边缘如墨入水', pace: 'slow', dark: true, base: '05070A', glow: '1E3A5F', glow2: '0F766E', accent: 'A5B4FC', fg: 'FFFFFF', sub: 'C7D2FE', credit: '7C8DB0', particles: 0, speed: 0.75 },
  'waterfall': { id: 'waterfall', zh: '瀑布光', desc: '大光幕自上倾泻下落，底部漫起光雾', pace: 'medium', dark: true, base: '031525', glow: '0369A1', glow2: '38BDF8', accent: 'E0F2FE', fg: 'FFFFFF', sub: 'BAE6FD', credit: '7FB3D5', particles: 0, speed: 1.3 },
  'cross-light': { id: 'cross-light', zh: '十字光', desc: '大十字光晕居中 + 放射光，克制庄严', pace: 'slow', dark: true, base: '120E04', glow: '92400E', glow2: 'F59E0B', accent: 'FEF3C7', fg: 'FFFFFF', sub: 'FDE68A', credit: 'B39A6B', particles: 0, speed: 0.7 },
  'candle': { id: 'candle', zh: '烛光', desc: '底部一团烛光暖晕摇曳呼吸，亲密安静', pace: 'slow', dark: true, base: '1A0F02', glow: 'B45309', glow2: 'F59E0B', accent: 'FFF7ED', fg: 'FFFFFF', sub: 'FDE8C8', credit: 'C4A06B', particles: 0, speed: 0.8 },
  'dawn-clouds': { id: 'dawn-clouds', zh: '云海晨光', desc: '大云层横移 + 地平线晨光漫开', pace: 'slow', dark: true, base: '1B1035', glow: '4338CA', glow2: 'F472B6', accent: 'FDBA74', fg: 'FFFFFF', sub: 'E9D5FF', credit: 'A79BC4', particles: 0, speed: 0.85 },
  'tunnel': { id: 'tunnel', zh: '几何隧道', desc: '大几何框层层推进穿行，向前冲的动感', pace: 'fast', dark: true, base: '050014', glow: '6D28D9', glow2: '06B6D4', accent: 'F0ABFC', fg: 'FFFFFF', sub: 'DDD6FE', credit: '9B8FD4', particles: 0, speed: 2.2 },
  'prism': { id: 'prism', zh: '棱镜光', desc: '大三角棱镜折射彩虹大光带扫过整页', pace: 'fast', dark: true, base: '0B1026', glow: '2563EB', glow2: 'DB2777', accent: 'FACC15', fg: 'FFFFFF', sub: 'DBEAFE', credit: '93A5CC', particles: 0, speed: 1.8 },
  'golden-wave': { id: 'golden-wave', zh: '金波', desc: '金色大波浪带起伏横流，整页流金', pace: 'medium', dark: true, base: '1A1202', glow: '92400E', glow2: 'D97706', accent: 'FDE68A', fg: 'FFFFFF', sub: 'FEF3C7', credit: 'BFA06B', particles: 0, speed: 1.25 },
  'painted': { id: 'painted', zh: '彩绘笔触', desc: '大笔触色块涂抹流动，如画布上作画', pace: 'medium', dark: true, base: '101828', glow: 'E11D48', glow2: '0D9488', accent: '8B5CF6', fg: 'FFFFFF', sub: 'E2E8F0', credit: '94A3B8', particles: 0, speed: 1.2 },
  'pure-black': { id: 'pure-black', zh: '纯黑极简', desc: '纯黑，经文/标题/结尾最安静', pace: 'slow', dark: true, base: '000000', glow: '111111', glow2: '1C1C1C', accent: '333333', fg: 'FFFFFF', sub: 'BBBBBB', credit: '888888', particles: 0, speed: 0.5 },
  light: { id: 'light', zh: '纯白', desc: '纯白底深字（旧 light 兼容）', pace: 'slow', dark: false, base: 'FFFFFF', glow: 'E8EDF5', glow2: 'D5DEEE', accent: 'B9C8E2', fg: '1A1A1A', sub: '666666', credit: '999999', particles: 0, speed: 0 },
};

/** 效果库清单（18 种大动态 + 纯黑极简；第二批 10 种参考 CMG/Motion Worship 模板分类原创程序生成）：manifest / 工具描述 / /mcp/ 页面共用一份 */
export const SLIDE_EFFECTS: Array<{ id: SlideEffectId; zh: string; pace: SlidePace; desc: string }> = (
  ['stardust', 'beams', 'water', 'embers', 'aurora', 'neon', 'geometric', 'stained-glass', 'bokeh', 'ink-flow', 'waterfall', 'cross-light', 'candle', 'dawn-clouds', 'tunnel', 'prism', 'golden-wave', 'painted', 'pure-black'] as SlideEffectId[]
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
  bokeh: 'bokeh', '大光斑': 'bokeh', '光斑': 'bokeh',
  'ink-flow': 'ink-flow', ink: 'ink-flow', '墨流': 'ink-flow', '墨': 'ink-flow',
  waterfall: 'waterfall', falls: 'waterfall', '瀑布光': 'waterfall', '瀑布': 'waterfall', '倾泻': 'waterfall',
  'cross-light': 'cross-light', cross: 'cross-light', '十字光': 'cross-light', '十字': 'cross-light', '圣餐': 'cross-light',
  candle: 'candle', candles: 'candle', candlelight: 'candle', '烛光': 'candle', '蜡烛': 'candle',
  'dawn-clouds': 'dawn-clouds', dawn: 'dawn-clouds', clouds: 'dawn-clouds', '云海晨光': 'dawn-clouds', '云海': 'dawn-clouds', '日出': 'dawn-clouds',
  tunnel: 'tunnel', '几何隧道': 'tunnel', '隧道': 'tunnel',
  prism: 'prism', prismatic: 'prism', '棱镜光': 'prism', '棱镜': 'prism', '彩虹': 'prism',
  'golden-wave': 'golden-wave', '金波': 'golden-wave', '流金': 'golden-wave',
  painted: 'painted', paint: 'painted', '彩绘笔触': 'painted', '笔触': 'painted', '彩绘': 'painted',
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
  if (/圣餐|受难日|擘饼/.test(hay)) return 'cross-light';
  if (/祷告|守夜|平安夜|烛光/.test(hay)) return 'candle';
  if (/晨祷|清晨|日出|新的一天|破晓/.test(hay)) return 'dawn-clouds';
  if (/浇灌|倾倒|圣灵充满|泉源|活水江河/.test(hay)) return 'waterfall';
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
 * 18 种效果足够多首多形态多色（第二批参考 CMG/Motion Worship 分类：Bokeh/墨流/瀑布光/十字光/烛光/云海/隧道/棱镜/金波/彩绘）。纯黑/纯白不进 auto 轮换（纯黑留给经文/结尾）。
 */
const THEME_FALLBACKS: Record<string, SlideEffectId[]> = {
  stardust: ['stardust', 'aurora', 'water', 'bokeh', 'ink-flow', 'dawn-clouds', 'geometric', 'beams', 'neon', 'stained-glass', 'embers', 'candle'],
  beams: ['beams', 'geometric', 'neon', 'prism', 'tunnel', 'embers', 'golden-wave', 'stained-glass', 'stardust', 'aurora', 'water', 'painted'],
  water: ['water', 'aurora', 'stardust', 'waterfall', 'ink-flow', 'bokeh', 'stained-glass', 'geometric', 'beams', 'embers', 'neon', 'dawn-clouds'],
  embers: ['embers', 'beams', 'stained-glass', 'cross-light', 'candle', 'golden-wave', 'neon', 'geometric', 'stardust', 'water', 'aurora', 'painted'],
  aurora: ['aurora', 'stardust', 'water', 'dawn-clouds', 'bokeh', 'ink-flow', 'neon', 'stained-glass', 'geometric', 'beams', 'embers', 'waterfall'],
  neon: ['neon', 'geometric', 'tunnel', 'prism', 'beams', 'aurora', 'stained-glass', 'embers', 'stardust', 'water', 'painted', 'golden-wave'],
  geometric: ['geometric', 'neon', 'tunnel', 'beams', 'prism', 'stained-glass', 'painted', 'aurora', 'stardust', 'embers', 'water', 'golden-wave'],
  'stained-glass': ['stained-glass', 'aurora', 'geometric', 'painted', 'embers', 'beams', 'water', 'neon', 'stardust', 'bokeh', 'cross-light', 'golden-wave'],
  bokeh: ['bokeh', 'dawn-clouds', 'aurora', 'ink-flow', 'stardust', 'water', 'candle', 'stained-glass', 'geometric', 'beams'],
  'ink-flow': ['ink-flow', 'stardust', 'water', 'aurora', 'bokeh', 'dawn-clouds', 'stained-glass', 'geometric', 'embers', 'candle'],
  waterfall: ['waterfall', 'water', 'golden-wave', 'aurora', 'geometric', 'painted', 'beams', 'neon', 'stardust', 'embers'],
  'cross-light': ['cross-light', 'embers', 'candle', 'stained-glass', 'beams', 'stardust', 'water', 'aurora', 'golden-wave', 'ink-flow'],
  candle: ['candle', 'cross-light', 'embers', 'bokeh', 'dawn-clouds', 'stardust', 'water', 'stained-glass', 'beams', 'aurora'],
  'dawn-clouds': ['dawn-clouds', 'aurora', 'bokeh', 'stardust', 'water', 'beams', 'candle', 'geometric', 'ink-flow', 'golden-wave'],
  tunnel: ['tunnel', 'neon', 'geometric', 'prism', 'beams', 'aurora', 'stained-glass', 'painted', 'embers', 'stardust'],
  prism: ['prism', 'neon', 'beams', 'geometric', 'tunnel', 'golden-wave', 'stained-glass', 'aurora', 'painted', 'embers'],
  'golden-wave': ['golden-wave', 'waterfall', 'beams', 'painted', 'geometric', 'stained-glass', 'embers', 'neon', 'aurora', 'water'],
  painted: ['painted', 'stained-glass', 'geometric', 'golden-wave', 'waterfall', 'neon', 'aurora', 'beams', 'bokeh', 'embers'],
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
