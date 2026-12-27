// 快歌 / 慢歌（D-221）：没有实测速度，按评鉴给的「聚会环节」标签粗分（看歌词用途，不是听节奏，会有分错的）。
// 标签在 trial/results-local/tags-v1-*（DeepSeek，标准 rubric_v2.py 的 service_positions，按合适程度排序）。
// 开场 / 赞美 / 差遣 算快，敬拜 / 认罪 / 祷告 / 圣餐 / 回应 / 委身 / 奉献 算慢；排得越前权重越大（1、1/2、1/3…），两边一样就不分。
import { songRev } from './revisions-data';
import fs from 'node:fs';
import path from 'node:path';

export type Tempo = 'f' | 's';

/** 场景（D-241）：先列节期 / 圣礼（tags.occasions），再列聚会环节（tags.service_positions）。g = 分组：o 节期与圣礼，p 聚会环节 */
export const SCENES: Record<string, { zh: string; en: string; g: 'o' | 'p' }> = {
  communion: { zh: '圣餐', en: 'Communion', g: 'o' },
  baptism: { zh: '洗礼', en: 'Baptism', g: 'o' },
  christmas: { zh: '圣诞', en: 'Christmas', g: 'o' },
  good_friday: { zh: '受难节', en: 'Good Friday', g: 'o' },
  easter: { zh: '复活节', en: 'Easter', g: 'o' },
  pentecost: { zh: '五旬节', en: 'Pentecost', g: 'o' },
  new_year: { zh: '新年', en: 'New Year', g: 'o' },
  thanksgiving_day: { zh: '感恩节', en: 'Thanksgiving Day', g: 'o' },
  wedding: { zh: '婚礼', en: 'Wedding', g: 'o' },
  memorial: { zh: '追思', en: 'Memorial', g: 'o' },
  opening: { zh: '开场宣召', en: 'Call to Worship', g: 'p' },
  praise: { zh: '赞美', en: 'Praise', g: 'p' },
  worship: { zh: '敬拜', en: 'Worship', g: 'p' },
  confession: { zh: '认罪', en: 'Confession', g: 'p' },
  prayer: { zh: '祷告', en: 'Prayer', g: 'p' },
  response: { zh: '回应', en: 'Response', g: 'p' },
  commitment: { zh: '委身', en: 'Commitment', g: 'p' },
  offering: { zh: '奉献', en: 'Offering', g: 'p' },
  sending: { zh: '差遣祝福', en: 'Sending', g: 'p' },
};
const FAST = new Set(['opening', 'praise', 'sending']);
const SLOW = new Set(['worship', 'confession', 'prayer', 'communion', 'response', 'commitment', 'offering']);

const ROOT = path.resolve(process.cwd(), '..');
const TAGS = new Map<string, Tempo>();
const SCENE = new Map<string, string[]>();
const THEME = new Map<string, string[]>();
// 一首歌的标签（tags.service_positions / occasions / themes）→ 快慢 / 场景 / 主题三张表
function ingest(key: string, tg: { service_positions?: string[]; occasions?: string[]; themes?: string[] }) {
  const sp: string[] = tg.service_positions ?? [];
  let fast = 0, slow = 0;
  sp.forEach((p, i) => { if (FAST.has(p)) fast += 1 / (i + 1); else if (SLOW.has(p)) slow += 1 / (i + 1); });
  if (fast !== slow) TAGS.set(key, fast > slow ? 'f' : 's');
  // 场景（D-241）：场合（圣餐 / 圣诞…）全收；聚会环节只收排在前 3 个的（越靠后越牵强）
  const occ: string[] = tg.occasions ?? [];
  if (tg.themes?.length) THEME.set(key, tg.themes);
  const sc = [...new Set([...occ, ...sp.slice(0, 3)])].filter((k) => k in SCENES);
  if (sc.length) SCENE.set(key, sc);
}
for (const sub of ['tags-v1-deepseek-deepseek-v4-flash@off', 'tags-v1-deepseek-deepseek-v4-flash@low']) {
  const dir = path.join(ROOT, 'trial/results-local', sub);
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    try { ingest(f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).tags ?? {}); } catch { /* 写到一半的跳过 */ }
  }
}
// 2026-12 Claude 订阅给没有标签的歌补的（data/song-tags-claude.json，harvest/sub_tags.py build 生成）：只补空缺，不盖上面 DeepSeek 已有的
const CLAUDE_TAGS = path.join(ROOT, 'data/song-tags-claude.json');
if (fs.existsSync(CLAUDE_TAGS)) {
  const have = new Set([...TAGS.keys(), ...SCENE.keys(), ...THEME.keys()]);
  for (const [id, tg] of Object.entries(JSON.parse(fs.readFileSync(CLAUDE_TAGS, 'utf8')).tags as Record<string, { service_positions?: string[]; occasions?: string[]; themes?: string[] }>)) {
    // 键同 DeepSeek 标签文件：爱赞美数字号加 z、试跑 t03 去 t
    const key = /^\d+$/.test(id) ? 'z' + id : /^t\d+$/.test(id) ? id.slice(1) : id;
    if (!have.has(key)) ingest(key, tg);
  }
}

/** 歌曲 id → 快 / 慢（标签文件的键：试跑 t03 → 03，爱赞美 16 → z16，频道新歌 yt-… 原样；audio 是音源用的爱赞美编号，O-38） */
export function tempoOf(id: string, audio?: string | null): Tempo | undefined {
  const r = songRev(id, 'tempo'); if (r === 'f' || r === 's') return r;   // 直接改过（D-303 / D-310）
  return TAGS.get(id) ?? TAGS.get('z' + id) ?? (id.startsWith('t') ? TAGS.get(id.slice(1)) : undefined) ?? (audio ? TAGS.get('z' + audio) : undefined);
}

/** 歌曲 id → 场景键（D-241），键同 tempoOf */
export function scenesOf(id: string, audio?: string | null): string[] | undefined {
  const r = songRev(id, 'scene'); if (Array.isArray(r)) return r.length ? r : undefined;
  return SCENE.get(id) ?? SCENE.get('z' + id) ?? (id.startsWith('t') ? SCENE.get(id.slice(1)) : undefined) ?? (audio ? SCENE.get('z' + audio) : undefined);
}

// D-242：爱赞美原标签 → 主题 / 场景 / 快慢（data/topic-map.json）。评鉴标签在前，爱赞美映射补进来；快慢评鉴分不出才用标签的
const TOPIC_MAP: Record<string, string[]> = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/topic-map.json'), 'utf8')).map;
const key = <T>(m: Map<string, T>, id: string, audio?: string | null) =>
  m.get(id) ?? m.get('z' + id) ?? (id.startsWith('t') ? m.get(id.slice(1)) : undefined) ?? (audio ? m.get('z' + audio) : undefined);

export type SongTags = { tempo?: Tempo; scenes?: string[]; themes?: string[] };
/** 一首歌的快慢 / 场景 / 主题（D-239 / D-241 / D-242）；topics = 爱赞美原标签 */
export function tagsOf(id: string, audio: string | null | undefined, topics: string[]): SongTags {
  const mapped = topics.flatMap((t) => TOPIC_MAP[t] ?? []);
  const scenes = [...new Set([...(key(SCENE, id, audio) ?? []), ...mapped.filter((c) => c[0] === '@').map((c) => c.slice(1))])];
  const themes = [...new Set([...(key(THEME, id, audio) ?? []), ...mapped.filter((c) => c[0] !== '@' && c[0] !== '~')])];
  const f = mapped.includes('~f'), sl = mapped.includes('~s');
  let tempo = key(TAGS, id, audio) ?? (f !== sl ? (f ? 'f' : 's') : undefined);
  // 维基式修改（D-303）：直接改过的快慢 / 场景 / 主题以修订为准
  const rt = songRev(id, 'tempo'), rs = songRev(id, 'scene'), rh = songRev(id, 'theme');
  if (rt === 'f' || rt === 's') tempo = rt;
  if (Array.isArray(rs)) scenes.splice(0, scenes.length, ...rs);
  if (Array.isArray(rh)) themes.splice(0, themes.length, ...rh);
  return { ...(tempo ? { tempo } : {}), ...(scenes.length ? { scenes } : {}), ...(themes.length ? { themes } : {}) };
}
