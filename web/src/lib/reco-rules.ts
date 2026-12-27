// 电台「变聪明」第二期（D-279 / D-302）三端共用规则的网站实现：纯逻辑，不碰库和界面。
// 规则只有一份：仓库根 recommendation/SPEC.md，数字在 rules-v1.json，用例 test-vectors/*.json（web/tests/reco-vectors.test.ts 跑）。
// 照安卓 data/RecoRules.kt 逐条抄；改规则先改 JSON 和 SPEC，再改三端。

export const RULES_VERSION = 2;
export const SOURCE_BONUS = 0.2, SOURCE_FULL_DAYS = 30, SOURCE_END_DAYS = 90;
/** 管理员推荐的音乐人在所有人的电台里的倍数（JOSHUA 2026-10-22，三端同值） */
export const ADMIN_PICK_BOOST = 2;
export const SKIP_FLOOR = 0.1;
export const TASTE_EXP = 1.5;
export const PERSONAL_MIN = 0.15;
export const BOOST_MIN = 0.05;
export const SECOND_MIN = 0.15;
export const SECOND_RATIO = 0.6;
export const DOWNWEIGHT_MAX = 2;
export const UNDO_SECONDS = 10;

type W = Record<string, number>;
const nudge = (w: number, d: number) => (d === 0 ? w : Math.min(1, Math.max(-1, w + d * (1 - w * Math.sign(d)))));

/** 显式倍数（SPEC §4：解释里的贡献 = ln(倍数)） */
export const EXPLICIT: Record<string, number> = { more_song: 4, more_artist: 2, followed_more: 2, liked_artist: 1.5 };
const EXPLICIT_REASON: Record<string, string> = { more_song: 'EXPLICIT_MORE_SONG', more_artist: 'EXPLICIT_MORE_ARTIST', followed_more: 'FOLLOWED_MORE', liked_artist: 'LIKED_ARTIST' };

// ── §3 反馈 ──────────────────────────────────────────────

/** c_i = 1.5 × w_i ÷ n，n = 命中且权重非 0 的特征数（同 Engine.tasteMatch）；保持特征顺序 */
export function contributions(features: string[], weights: W): Map<string, number> {
  const hit = [...new Set(features)].filter((k) => (weights[k] ?? 0) !== 0);
  return new Map(hit.map((k) => [k, (TASTE_EXP * weights[k]) / hit.length]));
}

/** 合并长期 + 会话权重 */
export function merged(long: W, session: W): W {
  const out: W = {};
  for (const k of new Set([...Object.keys(long), ...Object.keys(session)])) out[k] = (long[k] ?? 0) + (session[k] ?? 0);
  return out;
}

/** 「多推荐这类」改哪个特征：贡献最大、且 ≥ 0.05 的那个；没有就不提供这个按钮 */
export function boostTarget(features: string[], weights: W): string | null {
  let best: string | null = null, bv = -Infinity;
  for (const [k, c] of contributions(features, weights)) if (c >= BOOST_MIN && c > bv) { best = k; bv = c; }
  return best;
}

export interface Feedback { event: boolean; long: W; session: W; error?: string; target?: string; excludedSongs?: string[]; blockedArtists?: string[] }
export interface Undo { key: string; old: number; ageSeconds: number }

/** 一个反馈动作改哪些权重（SPEC §3）。long / session 是当前值（长期已按半衰折算）。
 *  action：DOWNWEIGHT_FEATURE（chosen 最多 2 个，空 = 关掉不算）/ BOOST_FEATURE / NOT_NOW / EXCLUDE_SONG / UNDO */
export function feedback(long: W, session: W, features: string[], action: string, chosen: string[] = [], song = '', undo?: Undo): Feedback {
  const l = { ...long }, s = { ...session };
  const none: Feedback = { event: false, long, session };
  switch (action) {
    case 'DOWNWEIGHT_FEATURE':
      if (!chosen.length) return none;
      if (chosen.length > DOWNWEIGHT_MAX) return { ...none, error: 'too_many' };
      for (const k of chosen) l[k] = nudge(l[k] ?? 0, -0.2);
      return { event: true, long: l, session: s };
    case 'BOOST_FEATURE': {
      const k = boostTarget(features, merged(long, session));
      if (!k) return { ...none, error: 'unavailable' };
      l[k] = nudge(l[k] ?? 0, 0.2);
      return { event: true, long: l, session: s, target: k };
    }
    case 'NOT_NOW':
      for (const k of new Set(features)) s[k] = nudge(s[k] ?? 0, -0.3);
      return { event: true, long: l, session: s };
    case 'EXCLUDE_SONG':
      return { event: true, long: l, session: s, excludedSongs: [song], blockedArtists: [] };
    case 'UNDO':
      if (!undo) return none;
      if (undo.ageSeconds > UNDO_SECONDS) return { ...none, error: 'expired' };
      l[undo.key] = undo.old;
      return { event: true, long: l, session: s };
    default:
      return none;
  }
}

// ── §4 「为什么放这首」 ──────────────────────────────────

export interface Reason { reason: string; key: string | null; value: number }
export interface Explanation { reason: string; key: string | null; top: number; second: Reason | null }

const tasteReason = (key: string) => (key.startsWith('artist:') ? 'TASTE_ARTIST' : key.startsWith('lang:') ? 'TASTE_LANG'
  : key.startsWith('style:') ? 'TASTE_STYLE' : key.startsWith('sound:') ? 'TASTE_SOUND' : 'TASTE_THEME'); // 风格 / 声音 D-306

/** explicit：none / more_song / more_artist / followed_more / liked_artist；explore = 探索位抽到的；lane = 当前路线（"" = 没有） */
export function explain(features: string[], weights: W, explicit: string, explore: boolean, lane: string): Explanation {
  const cands: Reason[] = [];
  const m = EXPLICIT[explicit];
  if (m) cands.push({ reason: EXPLICIT_REASON[explicit], key: explicit === 'more_song' ? null : features.find((f) => f.startsWith('artist:')) ?? null, value: Math.log(m) });
  for (const [k, c] of contributions(features, weights)) if (c > 0) cands.push({ reason: tasteReason(k), key: k, value: c });
  const sorted = cands.map((c, i) => ({ c, i })).sort((a, b) => b.c.value - a.c.value || a.i - b.i).map((x) => x.c); // 稳定排序，同分保持原顺序
  const top = sorted[0]?.value ?? 0;
  if (top >= PERSONAL_MIN) {
    const first = sorted[0], sec = sorted[1];
    const second = sec && sec.value >= SECOND_MIN && sec.value >= SECOND_RATIO * first.value ? sec : null;
    return { reason: first.reason, key: first.key, top, second };
  }
  return { reason: explore ? 'EXPLORE' : lane ? 'LANE' : 'GENERIC', key: null, top, second: null };
}

/** 显式倍数的来源，和 Engine.explicit 同一套先后 */
export function explicitKind(s: { id: string; artist: string }, e: { isMore: (id: string) => boolean; isMoreArtist: (a: string) => boolean; followedMore: (id: string) => boolean; likedArtists: Set<string> }) {
  if (e.isMore(s.id)) return 'more_song';
  if (e.isMoreArtist(s.artist)) return 'more_artist';
  if (e.followedMore(s.id)) return 'followed_more';
  if (s.artist && e.likedArtists.has(s.artist)) return 'liked_artist';
  return 'none';
}

// ── §5 三档 ──────────────────────────────────────────────

/** 证据分（SPEC §5）；同一首歌、同一场里同一种行为只算一次 */
export const EVIDENCE: Record<string, number> = {
  FAVORITE: 1, REPLAY: 0.8, ADD_TO_PLAYLIST: 1, BOOST_FEATURE: 1.5, COMPLETE: 0.1, EARLY_SKIP: -0.5, SKIP: -0.2, DOWNWEIGHT_FEATURE: -1.5,
};
export const STRONG = new Set(['FAVORITE', 'REPLAY', 'ADD_TO_PLAYLIST', 'BOOST_FEATURE', 'DOWNWEIGHT_FEATURE']);
export const OBSERVE_MIN_ABS = 0.15;
export const FORMED_MIN_ABS = 0.35;
const FORMED_MIN_EVENTS = 3, FORMED_MIN_DAYS = 3, FORMED_MIN_SESSIONS = 3, FORMED_MIN_STRONG = 1;
export const WINDOW_DAYS = 28;
const DEMOTE_BELOW_ABS = 0.2, DEMOTE_QUIET_DAYS = 14, REVERSE_RATIO = 1.5, REVERSE_MIN_DAYS = 3, REVERSE_MIN_SESSIONS = 3;

/** 一个特征一天的证据汇总（同服务器 reco_evidence 一行）；pos / neg 是分数绝对值 */
export interface EvidenceDay { age: number; pos: number; posN: number; posStrong: number; posSessions: number; neg: number; negN: number; negStrong: number; negSessions: number }
export interface Tier { tier: 'OBSERVE' | 'FORMED' | 'CONFIRMED'; direction: 'more' | 'less' }

export function tier(weight: number, current: string, pinned: boolean, days: EvidenceDay[]): Tier {
  const dir = weight < 0 ? 'less' : 'more';
  if (pinned) return { tier: 'CONFIRMED', direction: dir };
  const win = days.filter((d) => d.age <= WINDOW_DAYS);
  const side = (pos: boolean) => {
    const ds = win.filter((d) => (pos ? d.posN : d.negN) > 0);
    const sum = (f: (d: EvidenceDay) => number) => ds.reduce((a, d) => a + f(d), 0);
    return { score: sum((d) => (pos ? d.pos : d.neg)), n: sum((d) => (pos ? d.posN : d.negN)), days: ds.length,
      sessions: sum((d) => (pos ? d.posSessions : d.negSessions)), strong: sum((d) => (pos ? d.posStrong : d.negStrong)),
      lastAge: ds.length ? Math.min(...ds.map((d) => d.age)) : null };
  };
  const same = side(dir === 'more'), opp = side(dir !== 'more');
  if (opp.score > 0 && opp.score >= REVERSE_RATIO * same.score && opp.days >= REVERSE_MIN_DAYS && opp.sessions >= REVERSE_MIN_SESSIONS) return { tier: 'OBSERVE', direction: dir };
  if (Math.abs(weight) >= FORMED_MIN_ABS && same.n >= FORMED_MIN_EVENTS && same.days >= FORMED_MIN_DAYS && same.sessions >= FORMED_MIN_SESSIONS && same.strong >= FORMED_MIN_STRONG)
    return { tier: 'FORMED', direction: dir };
  if (current === 'FORMED') {
    const quiet = same.lastAge == null || same.lastAge >= DEMOTE_QUIET_DAYS;
    return { tier: Math.abs(weight) < DEMOTE_BELOW_ABS && quiet ? 'OBSERVE' : 'FORMED', direction: dir };
  }
  return { tier: 'OBSERVE', direction: dir };
}
