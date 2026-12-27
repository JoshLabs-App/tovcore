// 神学倾向光谱的颜色和位置（D-376 补 4 / 补 8）：浏览器脚本也用，不引别的模块。
// 数据 0 = 偏保守、100 = 偏灵恩；显示左右镜像（左灵恩、右保守，补 5）。
const STOPS: [number, number, number][] = [[15, 76, 92], [46, 125, 138], [183, 201, 154], [244, 178, 102], [229, 118, 51]]; // 同 --spectrum-*
/** 轨道上这个位置的颜色（标记描边用） */
export const spectrumColor = (score: number): string => {
  const x = Math.max(0, Math.min(100, score)) / 25, i = Math.min(3, Math.floor(x)), t = x - i;
  const [a, b] = [STOPS[i], STOPS[i + 1]];
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * t)).join(' ')})`;
};
/** 用户投票只有三档，画在各段的中点 */
export const BAND_SCORE: Record<string, number> = { con: 10, mid: 50, cha: 85 };
/** 没有出处 / 编辑判断的音乐人（D-376 补 14，同 iOS Spectrum.crowd / 安卓 Spectrum.crowd）：默认中间 50，用户票加权挪；
 *  t =（灵恩 − 保守）÷（总票 + 4），|t| ≤ 0.2 还在中间里偏，过了才换段——1 票只偏一点，净多 2 票换段，两边对称 */
export const crowdLean = (cha: number, con: number): { band: 'cha' | 'mid' | 'con'; score: number } => {
  const t = (cha - con) / (cha + con + 4);
  if (t > 0.2) return { band: 'cha', score: Math.round(61 + ((t - 0.2) / 0.8) * 39) };
  if (t < -0.2) return { band: 'con', score: Math.round(25 - ((-t - 0.2) / 0.8) * 25) };
  return { band: 'mid', score: Math.round(t >= 0 ? 50 + (t / 0.2) * 10 : 50 + (t / 0.2) * 24) };
};

export type Band = 'con' | 'mid' | 'cha' | 'none';
type ZhEn = { zh: string; en: string };
// 传统标签 → 光谱位置（1 最保守，4 最灵恩）；从上往下第一个匹配的算。不在表里的传统放「暂未标注」。
const LEAN: [RegExp, number][] = [
  [/高派/, NaN], [/家庭教会|地方召会|合一修会/, NaN],
  [/强烈灵恩|超自然/, 3.9], [/五旬节/, 3.6], [/新灵恩/, 3.0], [/灵恩派|灵恩取向/, 3.4], [/华人灵恩/, 3.1], // 复兴运动不算（出处没写灵恩，D-376 补 5）
  [/改革宗|长老会/, 1.0], [/悉尼教区/, 1.2], [/浸信会/, 1.9], // 浸信会算中间（D-376 补 5）
  [/耶稣运动/, 2.3], [/^圣公会$/, 2.5], [/非宗派福音派/, 2.2], [/福音派/, 2.0],
];
export const leanOf = (tradition?: ZhEn): number | null => {
  const t = tradition?.zh; if (!t) return null;
  const hit = LEAN.find(([re]) => re.test(t));
  return hit && !Number.isNaN(hit[1]) ? hit[1] : null;
};
export const bandOf = (lean: number | null): Band => (lean == null ? 'none' : lean < 1.75 ? 'con' : lean < 2.75 ? 'mid' : 'cha');
/** lean（1–3.9）换算成 0–100 */
export const scoreOf = (lean: number | null): number | null => (lean == null ? null : Math.round(((lean - 1) / 2.9) * 100));

