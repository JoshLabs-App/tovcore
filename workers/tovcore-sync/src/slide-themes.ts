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
 * 速度规则（2026-12-27 JOSHUA）：「太快太闪的要放慢」——背景是氛围不是表演，快歌也只是
 * 有活力的大范围流动，不闪不跳。绘制时间按档缩放（快 0.45 / 中 0.62 / 慢 0.82，见
 * slide-projector.ts paceFactor），亮度脉冲幅度压低，speed 值同步下调。
 * 编号规则（2026-12-27 JOSHUA）：「全部效果做编号，我可以直接给你编号，告诉你情况」——
 * 固定编号顺序=展示页排列，一经发布不重排，新效果往后加号，
 * 编号↔参数名↔中英名一一对应，用户报编号即可定位；effect 参数认 E07/e07/7。
 * 追加十（2026-12-27 JOSHUA）：「E05这类可以多一些 E15这类不要，太晃了」
 * 「E18也是非常好的，可以多」「整体，还在太太碎，太小了，如果用大一点的元素，可能会更好」——
 * E15 几何隧道撤下（编号保留标已撤，指定时映射 E07 几何多边形）；极光家族扩 E20–E24、
 * 彩绘笔触家族扩 E25–E29；全库元素放大、数量减少，主体元素占屏 40–80%，细线加粗或删。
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
  | 'aurora-emerald'
  | 'aurora-violet'
  | 'aurora-dawn'
  | 'aurora-deepsea'
  | 'aurora-falls'
  | 'watercolor'
  | 'impasto'
  | 'ink-wash'
  | 'sunset-painted'
  | 'ocean-painted'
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
  stardust: { id: 'stardust', zh: '星尘深空', desc: '深蓝紫星云大色块缓移 + 星尘闪烁 + 偶发流星光轨', pace: 'slow', dark: true, base: '04081F', glow: '1D4E89', glow2: '6D3BD1', accent: '37B6FF', fg: 'FFFFFF', sub: 'B9CBE8', credit: '7E93B8', particles: 150, speed: 0.85 },
  beams: { id: 'beams', zh: '光束扫射', desc: '暖金多道宽光束从上方大角度缓摆 + 底部晨光', pace: 'fast', dark: true, base: '170C02', glow: '8A5A12', glow2: 'F2B33D', accent: 'FFE3A3', fg: 'FFFFFF', sub: 'EBD9B4', credit: 'B39A6B', particles: 0, speed: 0.85 },
  water: { id: 'water', zh: '水波荡漾', desc: '墨绿青多层波纹横向流动起伏 + 水面高光线', pace: 'slow', dark: true, base: '02140F', glow: '0E5A46', glow2: '19B38A', accent: '5EEAD4', fg: 'FFFFFF', sub: 'B7DCCB', credit: '7FA895', particles: 0, speed: 0.64 },
  embers: { id: 'embers', zh: '余烬上升', desc: '暗红橙底部大火光呼吸 + 少量大火星上升', pace: 'medium', dark: true, base: '180302', glow: '7A1608', glow2: 'E4571D', accent: 'FDBA4C', fg: 'FFFFFF', sub: 'E8C4C4', credit: 'B08585', particles: 36, speed: 0.9 },
  aurora: { id: 'aurora', zh: '极光光带', desc: '紫绿青极光光幕在上方波浪垂落 + 光丝竖纹流动', pace: 'slow', dark: true, base: '0A0620', glow: '4C1D95', glow2: '0EA47A', accent: '38BDF8', fg: 'FFFFFF', sub: 'CFC4F5', credit: '9588C4', particles: 0, speed: 0.68 },
  neon: { id: 'neon', zh: '霓虹抽象', desc: '电蓝品红紫大色块流动变形 + 粗光带缓行（青年/大会场）', pace: 'fast', dark: true, base: '07031F', glow: '2563EB', glow2: 'D946EF', accent: '22D3EE', fg: 'FFFFFF', sub: 'D8CFF5', credit: '9A8FC4', particles: 0, speed: 1 },
  geometric: { id: 'geometric', zh: '几何多边形', desc: '金蓝大三角形/六边形/菱形旋转漂移、缩放呼吸', pace: 'fast', dark: true, base: '081226', glow: '1D4ED8', glow2: 'F59E0B', accent: 'FDE68A', fg: 'FFFFFF', sub: 'C7D6F5', credit: '8CA3CC', particles: 0, speed: 0.9 },
  'stained-glass': { id: 'stained-glass', zh: '彩绘玻璃光', desc: '红金青紫菱形玻璃窗格大面积明暗波浪流转', pace: 'medium', dark: true, base: '12081F', glow: '9333EA', glow2: 'D97706', accent: '0D9488', fg: 'FFFFFF', sub: 'E5D9F5', credit: 'A894C4', particles: 0, speed: 0.64 },
  'bokeh': { id: 'bokeh', zh: '大光斑', desc: '超大柔焦光圆缓慢漂移呼吸（大光斑，不是小点）', pace: 'slow', dark: true, base: '140A24', glow: '7C3AED', glow2: 'EC4899', accent: 'FBBF24', fg: 'FFFFFF', sub: 'E9D5FF', credit: 'A78BCA', particles: 0, speed: 0.68 },
  'ink-flow': { id: 'ink-flow', zh: '墨流', desc: '深靛青墨云大团翻涌扩散，边缘如墨入水', pace: 'slow', dark: true, base: '05070A', glow: '1E3A5F', glow2: '0F766E', accent: 'A5B4FC', fg: 'FFFFFF', sub: 'C7D2FE', credit: '7C8DB0', particles: 0, speed: 0.64 },
  'waterfall': { id: 'waterfall', zh: '瀑布光', desc: '大光幕自上倾泻下落，底部漫起光雾', pace: 'medium', dark: true, base: '031525', glow: '0369A1', glow2: '38BDF8', accent: 'E0F2FE', fg: 'FFFFFF', sub: 'BAE6FD', credit: '7FB3D5', particles: 0, speed: 0.85 },
  'cross-light': { id: 'cross-light', zh: '十字光', desc: '大十字光晕居中 + 放射光，克制庄严', pace: 'slow', dark: true, base: '120E04', glow: '92400E', glow2: 'F59E0B', accent: 'FEF3C7', fg: 'FFFFFF', sub: 'FDE68A', credit: 'B39A6B', particles: 0, speed: 0.6 },
  'candle': { id: 'candle', zh: '烛光', desc: '底部一团烛光暖晕摇曳呼吸，亲密安静', pace: 'slow', dark: true, base: '1A0F02', glow: 'B45309', glow2: 'F59E0B', accent: 'FFF7ED', fg: 'FFFFFF', sub: 'FDE8C8', credit: 'C4A06B', particles: 0, speed: 0.68 },
  'dawn-clouds': { id: 'dawn-clouds', zh: '云海晨光', desc: '大云层横移 + 地平线晨光漫开', pace: 'slow', dark: true, base: '1B1035', glow: '4338CA', glow2: 'F472B6', accent: 'FDBA74', fg: 'FFFFFF', sub: 'E9D5FF', credit: 'A79BC4', particles: 0, speed: 0.72 },
  'tunnel': { id: 'tunnel', zh: '几何隧道', desc: '大几何框层层缓推进穿行', pace: 'fast', dark: true, base: '050014', glow: '6D28D9', glow2: '06B6D4', accent: 'F0ABFC', fg: 'FFFFFF', sub: 'DDD6FE', credit: '9B8FD4', particles: 0, speed: 1 },
  'prism': { id: 'prism', zh: '棱镜光', desc: '白光入射大三角棱镜，七色光谱带扇出缓扫整页', pace: 'fast', dark: true, base: '0B1026', glow: '2563EB', glow2: 'DB2777', accent: 'FACC15', fg: 'FFFFFF', sub: 'DBEAFE', credit: '93A5CC', particles: 0, speed: 0.85 },
  'golden-wave': { id: 'golden-wave', zh: '金波', desc: '金色大波浪带起伏横流，整页流金', pace: 'medium', dark: true, base: '1A1202', glow: '92400E', glow2: 'D97706', accent: 'FDE68A', fg: 'FFFFFF', sub: 'FEF3C7', credit: 'BFA06B', particles: 0, speed: 0.82 },
  'painted': { id: 'painted', zh: '彩绘笔触', desc: '大笔触色块涂抹流动，如画布上作画', pace: 'medium', dark: true, base: '101828', glow: 'E11D48', glow2: '0D9488', accent: '8B5CF6', fg: 'FFFFFF', sub: 'E2E8F0', credit: '94A3B8', particles: 0, speed: 0.78 },
  'pure-black': { id: 'pure-black', zh: '纯黑极简', desc: '纯黑，经文/标题/结尾最安静', pace: 'slow', dark: true, base: '000000', glow: '111111', glow2: '1C1C1C', accent: '333333', fg: 'FFFFFF', sub: 'BBBBBB', credit: '888888', particles: 0, speed: 0.42 },
  'aurora-emerald': { id: 'aurora-emerald', zh: '翠绿极光', desc: '翠绿极光大光幕波浪垂落，北极夜空', pace: 'slow', dark: true, base: '02120B', glow: '065F46', glow2: '10B981', accent: 'A7F3D0', fg: 'FFFFFF', sub: 'D1FAE5', credit: '5FA88A', particles: 0, speed: 0.62 },
  'aurora-violet': { id: 'aurora-violet', zh: '紫罗兰极光', desc: '紫罗兰极光大光幕垂落，梦幻敬畏', pace: 'slow', dark: true, base: '150826', glow: '6D28D9', glow2: 'A855F7', accent: 'F0ABFC', fg: 'FFFFFF', sub: 'E9D5FF', credit: 'A78BCA', particles: 0, speed: 0.64 },
  'aurora-dawn': { id: 'aurora-dawn', zh: '晨曦极光', desc: '粉金晨曦极光大光幕，盼望破晓', pace: 'slow', dark: true, base: '1F0E1E', glow: '9D174D', glow2: 'F472B6', accent: 'FCD34D', fg: 'FFFFFF', sub: 'FCE7F3', credit: 'C48AA5', particles: 0, speed: 0.6 },
  'aurora-deepsea': { id: 'aurora-deepsea', zh: '深海极光', desc: '青蓝深海极光大光幕，深邃安静', pace: 'slow', dark: true, base: '02101F', glow: '0C4A6E', glow2: '0891B2', accent: '67E8F9', fg: 'FFFFFF', sub: 'CFFAFE', credit: '6FA8BC', particles: 0, speed: 0.62 },
  'aurora-falls': { id: 'aurora-falls', zh: '极光瀑布', desc: '极光光幕垂落更长如瀑，整页倾泻', pace: 'slow', dark: true, base: '06121A', glow: '134E4A', glow2: '2DD4BF', accent: 'C4B5FD', fg: 'FFFFFF', sub: 'CCFBF1', credit: '6FA89C', particles: 0, speed: 0.66 },
  'watercolor': { id: 'watercolor', zh: '水彩晕染', desc: '水彩大色块晕染扩散，柔和流动', pace: 'slow', dark: true, base: '14102A', glow: 'DB2777', glow2: '38BDF8', accent: 'FDE68A', fg: 'FFFFFF', sub: 'FCE7F3', credit: '9B8FC4', particles: 0, speed: 0.6 },
  'impasto': { id: 'impasto', zh: '油画厚涂', desc: '油画厚涂大笔触，浓烈金红', pace: 'medium', dark: true, base: '1C1005', glow: 'B45309', glow2: 'DC2626', accent: 'FACC15', fg: 'FFFFFF', sub: 'FEF3C7', credit: 'BFA06B', particles: 0, speed: 0.72 },
  'ink-wash': { id: 'ink-wash', zh: '泼墨山水', desc: '泼墨大笔触山水，黑白青灰', pace: 'slow', dark: true, base: '0B0F0C', glow: '374151', glow2: '0F766E', accent: 'D6D3D1', fg: 'FFFFFF', sub: 'E7E5E4', credit: '8A948E', particles: 0, speed: 0.58 },
  'sunset-painted': { id: 'sunset-painted', zh: '晚霞笔触', desc: '晚霞橙粉大笔触横抹整页', pace: 'medium', dark: true, base: '200A12', glow: 'EA580C', glow2: 'DB2777', accent: 'FDBA74', fg: 'FFFFFF', sub: 'FFE4E6', credit: 'C48A7A', particles: 0, speed: 0.74 },
  'ocean-painted': { id: 'ocean-painted', zh: '海洋笔触', desc: '海洋蓝绿大笔触波浪涂抹', pace: 'medium', dark: true, base: '041A24', glow: '0369A1', glow2: '14B8A6', accent: 'A5F3FC', fg: 'FFFFFF', sub: 'CFFAFE', credit: '6FA8BC', particles: 0, speed: 0.74 },
  light: { id: 'light', zh: '纯白', desc: '纯白底深字（旧 light 兼容）', pace: 'slow', dark: false, base: 'FFFFFF', glow: 'E8EDF5', glow2: 'D5DEEE', accent: 'B9C8E2', fg: '1A1A1A', sub: '666666', credit: '999999', particles: 0, speed: 0 },
};

/** 效果库清单（18 种大动态 + 纯黑极简；第二批 10 种参考 CMG/Motion Worship 模板分类原创程序生成）：manifest / 工具描述 / /mcp/ 页面共用一份 */
/** 效果库固定顺序（=展示页排列=编号顺序）：E01 起，一经发布不重排，新效果往后加号 */
export const SLIDE_EFFECT_ORDER: SlideEffectId[] = [
  'stardust', 'beams', 'water', 'embers', 'aurora', 'neon', 'geometric', 'stained-glass',
  'bokeh', 'ink-flow', 'waterfall', 'cross-light', 'candle', 'dawn-clouds', 'tunnel', 'prism',
  'golden-wave', 'painted', 'pure-black',
  'aurora-emerald', 'aurora-violet', 'aurora-dawn', 'aurora-deepsea', 'aurora-falls',
  'watercolor', 'impasto', 'ink-wash', 'sunset-painted', 'ocean-painted',
];
/** 已撤效果（编号保留不重排）：指定时映射到最接近的在用效果，auto 永不选、展示页不展示 */
export const RETIRED_EFFECTS: Partial<Record<SlideEffectId, SlideEffectId>> = {
  tunnel: 'geometric', // E15 几何隧道「太晃了」2026-12-27 撤下 → E07 几何多边形
};
/** 编号：E01–E29（用户报编号定位效果；E15 已撤保留编号；纯白 light 是旧兼容项，不编号） */
export function effectNo(id: string | undefined): string | null {
  const i = SLIDE_EFFECT_ORDER.indexOf(canonicalThemeId(id));
  return i >= 0 ? `E${String(i + 1).padStart(2, '0')}` : null;
}
/** 编号解析：E07 / e07 / 7 / 07 / 数字 7 都认；超范围返回 null */
export function effectIdByNo(input: unknown): SlideEffectId | null {
  const raw = typeof input === 'number' ? String(input) : typeof input === 'string' ? input.trim() : '';
  const m = /^[eE]?0*(\d{1,2})$/.exec(raw);
  if (!m) return null;
  return SLIDE_EFFECT_ORDER[Number(m[1]) - 1] ?? null;
}

export const SLIDE_EFFECTS: Array<{ no: string; id: SlideEffectId; zh: string; pace: SlidePace; desc: string; retired?: boolean; retiredTo?: SlideEffectId }> =
  SLIDE_EFFECT_ORDER.map((id, i) => {
    const t = SLIDE_THEMES[id];
    const retiredTo = RETIRED_EFFECTS[id];
    return { no: `E${String(i + 1).padStart(2, '0')}`, id: t.id, zh: t.zh, pace: t.pace, desc: retiredTo ? `${t.desc}（已撤，指定时自动改用 ${retiredTo}）` : t.desc, ...(retiredTo ? { retired: true, retiredTo } : {}) };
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
  'aurora-emerald': 'aurora-emerald', '翠绿极光': 'aurora-emerald',
  'aurora-violet': 'aurora-violet', '紫罗兰极光': 'aurora-violet',
  'aurora-dawn': 'aurora-dawn', '晨曦极光': 'aurora-dawn',
  'aurora-deepsea': 'aurora-deepsea', '深海极光': 'aurora-deepsea',
  'aurora-falls': 'aurora-falls', '极光瀑布': 'aurora-falls',
  watercolor: 'watercolor', '水彩晕染': 'watercolor', '水彩': 'watercolor',
  impasto: 'impasto', '油画厚涂': 'impasto', '油画': 'impasto', '厚涂': 'impasto',
  'ink-wash': 'ink-wash', '泼墨山水': 'ink-wash', '泼墨': 'ink-wash', '山水': 'ink-wash',
  'sunset-painted': 'sunset-painted', '晚霞笔触': 'sunset-painted', '晚霞': 'sunset-painted',
  'ocean-painted': 'ocean-painted', '海洋笔触': 'ocean-painted', '海洋': 'ocean-painted',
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
  const byNo = effectIdByNo(input); // 编号 E07/e07/7（大小写不敏感）
  if (byNo) return RETIRED_EFFECTS[byNo] ?? byNo; // 已撤编号（如 E15）映射到最接近的在用效果
  if (typeof input !== 'string' || !input.trim()) return 'auto';
  const hit = ALIASES[input.trim().toLowerCase()] ?? ALIASES[input.trim()] ?? 'auto';
  return hit !== 'auto' ? (RETIRED_EFFECTS[hit] ?? hit) : hit;
}
/** 指定参数是否命中已撤效果（供结果注明映射，如 E15→E07） */
export function retiredEffectOf(input: unknown): { from: SlideEffectId; to: SlideEffectId } | null {
  const byNo = effectIdByNo(input);
  const hit = byNo ?? (typeof input === 'string' ? (ALIASES[input.trim().toLowerCase()] ?? ALIASES[input.trim()]) : undefined);
  if (hit && hit !== 'auto' && RETIRED_EFFECTS[hit]) return { from: hit, to: RETIRED_EFFECTS[hit]! };
  return null;
}
export const resolveEffectArg = resolveThemeArg;

/** 任意存量 theme 值（旧 id/中文/未知）归一到效果库 id；未知回退星尘深空 */
export function canonicalThemeId(id: string | undefined): SlideEffectId {
  if (!id) return 'stardust';
  const byNo = effectIdByNo(id);
  if (byNo) return RETIRED_EFFECTS[byNo] ?? byNo;
  const hit = ALIASES[String(id).trim().toLowerCase()] ?? ALIASES[String(id).trim()];
  return hit && hit !== 'auto' ? (RETIRED_EFFECTS[hit] ?? hit) : 'stardust';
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
  stardust: ['stardust', 'aurora-emerald', 'aurora', 'water', 'aurora-violet', 'bokeh', 'ink-flow', 'aurora-deepsea', 'dawn-clouds', 'ink-wash', 'geometric', 'beams', 'neon', 'stained-glass', 'embers', 'candle'],
  beams: ['beams', 'geometric', 'neon', 'prism', 'embers', 'golden-wave', 'stained-glass', 'stardust', 'aurora', 'water', 'painted'],
  water: ['water', 'aurora-deepsea', 'aurora', 'stardust', 'ocean-painted', 'waterfall', 'ink-flow', 'aurora-emerald', 'bokeh', 'stained-glass', 'geometric', 'beams', 'embers', 'neon', 'dawn-clouds'],
  embers: ['embers', 'beams', 'stained-glass', 'cross-light', 'candle', 'golden-wave', 'neon', 'geometric', 'stardust', 'water', 'aurora', 'painted'],
  aurora: ['aurora', 'aurora-violet', 'stardust', 'aurora-emerald', 'water', 'aurora-dawn', 'dawn-clouds', 'aurora-falls', 'bokeh', 'ink-flow', 'neon', 'stained-glass', 'geometric', 'beams', 'embers', 'waterfall'],
  neon: ['neon', 'geometric', 'prism', 'beams', 'aurora', 'stained-glass', 'embers', 'stardust', 'water', 'painted', 'golden-wave'],
  geometric: ['geometric', 'neon', 'beams', 'prism', 'stained-glass', 'impasto', 'painted', 'ocean-painted', 'aurora', 'stardust', 'embers', 'water', 'golden-wave'],
  'stained-glass': ['stained-glass', 'watercolor', 'aurora', 'geometric', 'impasto', 'painted', 'embers', 'beams', 'water', 'neon', 'stardust', 'bokeh', 'cross-light', 'golden-wave'],
  bokeh: ['bokeh', 'aurora-dawn', 'dawn-clouds', 'watercolor', 'aurora', 'ink-flow', 'stardust', 'water', 'candle', 'stained-glass', 'geometric', 'beams'],
  'ink-flow': ['ink-flow', 'stardust', 'water', 'aurora', 'bokeh', 'dawn-clouds', 'stained-glass', 'geometric', 'embers', 'candle'],
  waterfall: ['waterfall', 'water', 'golden-wave', 'aurora', 'geometric', 'painted', 'beams', 'neon', 'stardust', 'embers'],
  'cross-light': ['cross-light', 'embers', 'candle', 'stained-glass', 'beams', 'stardust', 'water', 'aurora', 'golden-wave', 'ink-flow'],
  candle: ['candle', 'cross-light', 'embers', 'bokeh', 'dawn-clouds', 'stardust', 'water', 'stained-glass', 'beams', 'aurora'],
  'dawn-clouds': ['dawn-clouds', 'aurora', 'bokeh', 'stardust', 'water', 'beams', 'candle', 'geometric', 'ink-flow', 'golden-wave'],
  prism: ['prism', 'neon', 'beams', 'geometric', 'golden-wave', 'stained-glass', 'aurora', 'painted', 'embers'],
  'golden-wave': ['golden-wave', 'waterfall', 'beams', 'painted', 'geometric', 'stained-glass', 'embers', 'neon', 'aurora', 'water'],
  painted: ['painted', 'watercolor', 'impasto', 'sunset-painted', 'ocean-painted', 'ink-wash', 'stained-glass', 'geometric', 'golden-wave', 'waterfall', 'neon', 'aurora', 'beams', 'bokeh', 'embers'],
  'aurora-emerald': ['aurora-emerald', 'aurora', 'aurora-deepsea', 'water', 'aurora-falls', 'stardust', 'aurora-violet', 'bokeh', 'ink-flow', 'dawn-clouds'],
  'aurora-violet': ['aurora-violet', 'aurora', 'aurora-dawn', 'bokeh', 'aurora-emerald', 'stardust', 'dawn-clouds', 'water', 'ink-flow', 'aurora-falls'],
  'aurora-dawn': ['aurora-dawn', 'dawn-clouds', 'aurora-violet', 'bokeh', 'aurora', 'candle', 'stardust', 'water', 'aurora-emerald', 'sunset-painted'],
  'aurora-deepsea': ['aurora-deepsea', 'water', 'aurora-emerald', 'ink-flow', 'aurora-falls', 'stardust', 'aurora', 'ocean-painted', 'bokeh', 'waterfall'],
  'aurora-falls': ['aurora-falls', 'waterfall', 'aurora-emerald', 'aurora', 'water', 'aurora-deepsea', 'stardust', 'geometric', 'bokeh', 'aurora-violet'],
  watercolor: ['watercolor', 'painted', 'bokeh', 'aurora-dawn', 'sunset-painted', 'ocean-painted', 'stained-glass', 'aurora', 'dawn-clouds', 'ink-wash'],
  impasto: ['impasto', 'painted', 'embers', 'sunset-painted', 'golden-wave', 'stained-glass', 'geometric', 'beams', 'watercolor', 'cross-light'],
  'ink-wash': ['ink-wash', 'ink-flow', 'watercolor', 'stardust', 'water', 'aurora-deepsea', 'bokeh', 'painted', 'dawn-clouds', 'candle'],
  'sunset-painted': ['sunset-painted', 'painted', 'aurora-dawn', 'impasto', 'dawn-clouds', 'golden-wave', 'watercolor', 'embers', 'beams', 'bokeh'],
  'ocean-painted': ['ocean-painted', 'water', 'painted', 'waterfall', 'aurora-deepsea', 'watercolor', 'geometric', 'golden-wave', 'aurora', 'ink-wash'],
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
