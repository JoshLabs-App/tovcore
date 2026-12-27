// 歌单封面（D-68 / D-91）：歌单前 4 首歌的分级色拼成 2×2，直接用 CSS 画，不下载图片。样式在 global.css 的 .pl-cover。
import { tierOf, TIER_BG } from '../lib/tier';
import type { Row } from './store';

const EMPTY = TIER_BG.u;

export function mosaic(ids: string[], idx: Map<string, Row>): string {
  const cols = ids.map((id) => idx.get(id)).filter((r): r is Row => !!r).slice(0, 4).map((r) => TIER_BG[tierOf(r[5])]); // r[5] = 神学评分，未评 0
  if (!cols.length) cols.push(EMPTY);
  while (cols.length < 4) cols.push(cols[cols.length % Math.max(1, cols.length - 1)] ?? EMPTY); // 不够 4 首就重复前面的
  return `<span class="pl-cover" aria-hidden="true">${cols.map(([a, b]) => `<i style="background:linear-gradient(160deg,${a},${b})"></i>`).join('')}</span>`;
}
