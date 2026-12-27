/**
 * TovCore Recommendation Core Rules (Reused directly from `web/src/lib/reco-rules.ts` & `recommendation/SPEC.md` D-279)
 * Pure deterministic taste math:
 *   - Theological score (>= 7.0) gates admission only; personal taste never distorts theological score.
 *   - Long-term (14-day half-life) + Session (30-min) weights in [-1, 1] via bounded `nudge`.
 *   - Deterministic `explain()` + 10-second `UNDO`.
 */

export const RULES_VERSION = 2;
export const ADMIN_PICK_BOOST = 2;
export const SKIP_FLOOR = 0.1;
export const TASTE_EXP = 1.5;
/** Explicit "少推这位歌手" independent damping multiplier (~12% frequency, excluded from explore) */
export const LESS_ARTIST_MULT = 0.12;
/** Independent negative-artist damping exponent so positive lang/theme weights never dilute disliked artists */
export const ARTIST_NEG_EXP = 2.2;
export const PERSONAL_MIN = 0.15;
export const BOOST_MIN = 0.05;
export const SECOND_MIN = 0.15;
export const SECOND_RATIO = 0.6;
export const DOWNWEIGHT_MAX = 2;
export const UNDO_SECONDS = 10;

export type WeightMap = Record<string, number>;

export const nudge = (w: number, d: number): number =>
  d === 0 ? w : Math.min(1, Math.max(-1, w + d * (1 - w * Math.sign(d))));

export const EXPLICIT: Record<string, number> = {
  more_song: 4,
  more_artist: 2,
  followed_more: 2,
  liked_artist: 1.5,
};

const EXPLICIT_REASON: Record<string, string> = {
  more_song: 'EXPLICIT_MORE_SONG',
  more_artist: 'EXPLICIT_MORE_ARTIST',
  followed_more: 'FOLLOWED_MORE',
  liked_artist: 'LIKED_ARTIST',
};

export function contributions(features: string[], weights: WeightMap): Map<string, number> {
  const hit = [...new Set(features)].filter((k) => (weights[k] ?? 0) !== 0);
  return new Map(hit.map((k) => [k, (TASTE_EXP * (weights[k] ?? 0)) / hit.length]));
}

export function merged(long: WeightMap, session: WeightMap): WeightMap {
  const out: WeightMap = {};
  for (const k of new Set([...Object.keys(long), ...Object.keys(session)])) {
    out[k] = Math.min(1, Math.max(-1, (long[k] ?? 0) + (session[k] ?? 0)));
  }
  return out;
}

/**
 * Computes taste multiplier with independent negative-artist damping:
 *  1. If `lessArtists` contains any of the song's `artist:` features, apply `LESS_ARTIST_MULT` (0.12).
 *  2. Negative `artist:*` weights are multiplied independently (`exp(2.2 * w)`) instead of being
 *     averaged with positive `lang:*` / `theme:*` weights, preventing dilution!
 */
export function tasteMultiplier(
  features: string[],
  weights: WeightMap,
  lessArtists?: ReadonlySet<string>,
): number {
  const unique = [...new Set(features)];
  let artistDamping = 1;
  const generalHits: number[] = [];

  for (const k of unique) {
    const w = weights[k] ?? 0;
    if (k.startsWith('artist:')) {
      const artistName = k.slice(7);
      if (lessArtists?.has(artistName)) {
        artistDamping *= LESS_ARTIST_MULT;
      }
      if (w < 0) {
        artistDamping *= Math.exp(ARTIST_NEG_EXP * w);
        continue;
      }
    }
    if (w !== 0) generalHits.push(w);
  }

  const baseMult =
    generalHits.length === 0
      ? 1
      : Math.exp(TASTE_EXP * (generalHits.reduce((sum, v) => sum + v, 0) / generalHits.length));
  return baseMult * artistDamping;
}

/** True when an artist should be kept out of 15% / Discover Weekly unheard exploration slots */
export function isArtistSuppressedFromExplore(
  artist: string,
  weights: WeightMap,
  lessArtists?: ReadonlySet<string>,
): boolean {
  if (!artist) return false;
  if (lessArtists?.has(artist)) return true;
  return (weights[`artist:${artist}`] ?? 0) <= -0.15;
}

export function boostTarget(features: string[], weights: WeightMap): string | null {
  let best: string | null = null;
  let bv = -Infinity;
  for (const [k, c] of contributions(features, weights)) {
    if (c >= BOOST_MIN && c > bv) {
      best = k;
      bv = c;
    }
  }
  return best;
}

export interface FeedbackResult {
  event: boolean;
  long: WeightMap;
  session: WeightMap;
  error?: string;
  target?: string;
  undoSnapshot?: { key: string; old: number; atMs: number };
}

export interface UndoToken {
  key: string;
  old: number;
  ageSeconds: number;
}

export function feedback(
  long: WeightMap,
  session: WeightMap,
  features: string[],
  action:
    | 'DOWNWEIGHT_FEATURE'
    | 'BOOST_FEATURE'
    | 'NOT_NOW'
    | 'FAVORITE'
    | 'HIDE_SONG'
    | 'EARLY_SKIP'
    | 'COMPLETE'
    | 'UNDO',
  chosen: string[] = [],
  undo?: UndoToken,
): FeedbackResult {
  const l = { ...long };
  const s = { ...session };
  const none: FeedbackResult = { event: false, long, session };

  switch (action) {
    case 'DOWNWEIGHT_FEATURE': {
      const targets = chosen.length ? chosen.slice(0, DOWNWEIGHT_MAX) : features.slice(0, 1);
      if (!targets.length) return none;
      const firstKey = targets[0]!;
      const oldVal = l[firstKey] ?? 0;
      for (const k of targets) {
        l[k] = nudge(l[k] ?? 0, -0.25);
        s[k] = nudge(s[k] ?? 0, -0.25);
      }
      return {
        event: true,
        long: l,
        session: s,
        target: firstKey,
        undoSnapshot: { key: firstKey, old: oldVal, atMs: Date.now() },
      };
    }
    case 'BOOST_FEATURE': {
      const k = boostTarget(features, merged(long, session)) ?? features[0] ?? null;
      if (!k) return { ...none, error: 'unavailable' };
      const oldVal = l[k] ?? 0;
      l[k] = nudge(oldVal, 0.2);
      return {
        event: true,
        long: l,
        session: s,
        target: k,
        undoSnapshot: { key: k, old: oldVal, atMs: Date.now() },
      };
    }
    case 'NOT_NOW':
      for (const k of new Set(features)) s[k] = nudge(s[k] ?? 0, -0.3);
      return { event: true, long: l, session: s };
    case 'FAVORITE':
      for (const k of new Set(features)) {
        l[k] = nudge(l[k] ?? 0, 0.3);
        s[k] = nudge(s[k] ?? 0, 0.2);
      }
      return { event: true, long: l, session: s };
    case 'HIDE_SONG': {
      const artistKey = features.find((k) => k.startsWith('artist:')) ?? null;
      const oldVal = artistKey ? (l[artistKey] ?? 0) : 0;
      if (artistKey) {
        l[artistKey] = nudge(oldVal, -0.28);
        s[artistKey] = nudge(s[artistKey] ?? 0, -0.35);
      }
      return {
        event: true,
        long: l,
        session: s,
        target: artistKey ?? undefined,
        ...(artistKey ? { undoSnapshot: { key: artistKey, old: oldVal, atMs: Date.now() } } : {}),
      };
    }
    case 'EARLY_SKIP':
      for (const k of new Set(features)) {
        s[k] = nudge(s[k] ?? 0, -0.18);
        if (k.startsWith('artist:')) {
          l[k] = nudge(l[k] ?? 0, -0.16);
        }
      }
      return { event: true, long: l, session: s };
    case 'COMPLETE':
      for (const k of new Set(features)) {
        s[k] = nudge(s[k] ?? 0, 0.08);
        if (k.startsWith('artist:')) {
          l[k] = nudge(l[k] ?? 0, 0.06);
        }
      }
      return { event: true, long: l, session: s };
    case 'UNDO':
      if (!undo || undo.ageSeconds > UNDO_SECONDS) return { ...none, error: 'expired' };
      l[undo.key] = undo.old;
      delete s[undo.key];
      return { event: true, long: l, session: s, target: undo.key };
    default:
      return none;
  }
}

export interface ReasonItem {
  reason: string;
  key: string | null;
  value: number;
}

export interface Explanation {
  reason: string;
  key: string | null;
  top: number;
  second: ReasonItem | null;
}

const tasteReason = (key: string) =>
  key.startsWith('artist:')
    ? 'TASTE_ARTIST'
    : key.startsWith('lang:')
      ? 'TASTE_LANG'
      : key.startsWith('style:')
        ? 'TASTE_STYLE'
        : 'TASTE_THEME';

export function explain(
  features: string[],
  weights: WeightMap,
  explicit: string,
  explore: boolean,
  lane: string,
): Explanation {
  const cands: ReasonItem[] = [];
  const m = EXPLICIT[explicit];
  if (m) {
    cands.push({
      reason: EXPLICIT_REASON[explicit] ?? 'GENERIC',
      key: explicit === 'more_song' ? null : (features.find((f) => f.startsWith('artist:')) ?? null),
      value: Math.log(m),
    });
  }
  for (const [k, c] of contributions(features, weights)) {
    if (c > 0) cands.push({ reason: tasteReason(k), key: k, value: c });
  }
  const sorted = cands
    .map((c, i) => ({ c, i }))
    .sort((a, b) => b.c.value - a.c.value || a.i - b.i)
    .map((x) => x.c);
  const top = sorted[0]?.value ?? 0;
  if (top >= PERSONAL_MIN && sorted[0]) {
    const first = sorted[0];
    const sec = sorted[1];
    const second =
      sec && sec.value >= SECOND_MIN && sec.value >= SECOND_RATIO * first.value ? sec : null;
    return { reason: first.reason, key: first.key, top, second };
  }
  return { reason: explore ? 'EXPLORE' : lane ? 'LANE' : 'GENERIC', key: null, top: 0, second: null };
}
