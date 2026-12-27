// 选歌模板歌单（D-53；D-144 起界面不再分位置，slots 只为旧数据保留）：歌单可带主题句、讲道经文，每首歌放在「呼召 / 主题 / 敬拜 / 差遣」某个位置。
// 没放位置的歌显示在「还没安排」里。位置只存歌 id → 位置代码，顺序仍以 songs 为准（按位置分组后保持原顺序）。
import { t } from './i18n';
import { cleanExtMap, PLAN_TOTAL_MAX_BYTES, utf8ByteLen, type ExtTrack, type ExtTrackMap } from '../lib/ext-tracks';

export type { ExtTrack, ExtTrackMap };
export type Slot = 'c' | 't' | 'w' | 's';
export interface Plan {
  theme: string;
  text: string;
  slots: Record<string, Slot>;
  videos?: Record<string, string>; // videos：歌 id → 这张歌单要放的 YouTube 视频（D-315）
  ext?: ExtTrackMap; // ext：库外 YouTube（yt:<vid>）、外部音频直链/自传音频（u:<id>）、原创缓存（o-<code>）元数据
  kind?: 'set'; // kind：用户手动「改成选歌单」（O-195）
}
export const SLOTS: { key: Slot; zh: string; en: string; hintZh: string; hintEn: string }[] = [
  { key: 'c', zh: '呼召 / 赞美', en: 'Call / Praise', hintZh: '1–2 首，快：宣告神是谁', hintEn: '1–2, fast: declare who God is' },
  { key: 't', zh: '回应主题', en: 'Theme', hintZh: '1–2 首，中：歌词直接唱本周主题', hintEn: '1–2, mid: lyrics sing this week’s theme' },
  { key: 'w', zh: '敬拜 / 委身', en: 'Worship / Commitment', hintZh: '1 首，慢：从神做了什么转到我怎么回应', hintEn: '1, slow: from what God did to how we respond' },
  { key: 's', zh: '差遣（可选）', en: 'Sending (optional)', hintZh: '1 首：带着主题出去', hintEn: '1: carry the theme out' },
];
export const isSlot = (x: unknown): x is Slot => x === 'c' || x === 't' || x === 'w' || x === 's';
const rank = (plan: Plan, id: string) => { const s = plan.slots[id]; return s ? SLOTS.findIndex((x) => x.key === s) : SLOTS.length; };

/** 按位置分组后的顺序（同组内保持原顺序） */
export const planOrder = (songs: string[], plan: Plan) =>
  songs.map((id, i) => [id, i] as const).sort((a, b) => rank(plan, a[0]) - rank(plan, b[0]) || a[1] - b[1]).map((x) => x[0]);

/** 分组：[{ slot 或 null（还没安排）, ids }]，四个位置都列出（空的也列），「还没安排」有歌才列 */
export function planGroups(songs: string[], plan: Plan) {
  const g = SLOTS.map((s) => ({ slot: s.key as Slot | null, ids: songs.filter((id) => plan.slots[id] === s.key) }));
  const rest = songs.filter((id) => !isSlot(plan.slots[id]));
  if (rest.length) g.push({ slot: null, ids: rest });
  return g;
}
export const slotName = (s: Slot | null) => { const x = SLOTS.find((y) => y.key === s); return x ? t(x.zh, x.en) : t('还没安排', 'Not placed yet'); };

/** 读进来的 plan 清洗一遍（网址、数据库、旧数据都可能不全） */
export function cleanPlan(x: any): Plan | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const slots: Record<string, Slot> = {};
  for (const [k, v] of Object.entries(x.slots ?? {})) if (isSlot(v)) slots[k] = v;
  // videos（D-315）、ext、kind（O-195）也要留着，否则网页同步一次就把 App/导入存的冲掉
  const videos: Record<string, string> = {};
  for (const [k, v] of Object.entries(x.videos ?? {})) if (typeof v === 'string' && v) videos[k] = v;
  const base: Plan = {
    theme: String(x.theme ?? '').slice(0, 100),
    text: String(x.text ?? '').slice(0, 100),
    slots,
    ...(Object.keys(videos).length ? { videos } : {}),
    ...(x.kind === 'set' ? { kind: 'set' as const } : {}),
  };
  const baseBytes = utf8ByteLen(JSON.stringify(base));
  const extBudget = Math.max(0, PLAN_TOTAL_MAX_BYTES - baseBytes - 16);
  const ext = extBudget > 0 ? cleanExtMap(x.ext, extBudget) : undefined;
  if (ext) base.ext = ext;
  return base;
}

/** 分享网址参数：t=主题 v=经文 p=位置代码 yv=歌id:vid（可选，免登录保留指定视频） */
export const planParams = (songs: string[], plan: Plan) => {
  const yv = plan.videos
    ? songs
        .map((id) => (plan.videos?.[id] ? `${encodeURIComponent(id)}:${encodeURIComponent(plan.videos[id])}` : ''))
        .filter(Boolean)
        .join(',')
    : '';
  return `&t=${encodeURIComponent(plan.theme)}&v=${encodeURIComponent(plan.text)}&p=${songs.map((id) => plan.slots[id] ?? '-').join('')}${yv ? `&yv=${encodeURIComponent(yv)}` : ''}`;
};
export function planFromParams(q: URLSearchParams, songs: string[]): Plan | undefined {
  if (!q.has('p') && !q.has('t') && !q.has('yv')) return undefined;
  const p = q.get('p') || '';
  const slots: Record<string, Slot> = {};
  songs.forEach((id, i) => { const c = p[i]; if (isSlot(c)) slots[id] = c; });
  const videos: Record<string, string> = {};
  const rawYv = q.get('yv') || '';
  if (rawYv) {
    for (const pair of rawYv.split(',')) {
      const idx = pair.lastIndexOf(':');
      if (idx <= 0) continue;
      try {
        const k = decodeURIComponent(pair.slice(0, idx));
        const v = decodeURIComponent(pair.slice(idx + 1));
        if (k && /^[A-Za-z0-9_-]{11}$/.test(v)) videos[k] = v;
      } catch {}
    }
  }
  return cleanPlan({ theme: q.get('t') || '', text: q.get('v') || '', slots, ...(Object.keys(videos).length ? { videos } : {}) });
}

/** 复制为文字（D-144 起不分位置）：名字、主题、经文，再按顺序列歌 */
export function planText(name: string, songs: string[], plan: Plan, title: (id: string) => string, url: string) {
  const head = [name];
  if (plan.theme) head.push(t(`主题：${plan.theme}`, `Theme: ${plan.theme}`));
  if (plan.text) head.push(t(`经文：${plan.text}`, `Scripture: ${plan.text}`));
  return [...head, '', ...songs.map((id, i) => `${i + 1}. ${title(id)}`), '', url].join('\n');
}
