/** Local listening history. Only confirmed playback is recorded, never a search or a queued song. */
export interface RecentTrack { id: string; t: string; a: string; at: number }
export const HISTORY_LIMIT = 24;

export function recentTracks(value: unknown): RecentTrack[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.filter((v): v is RecentTrack => {
    if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !v.id || v.id.length > 120 ||
      typeof v.t !== 'string' || !v.t || v.t.length > 500 || typeof v.a !== 'string' || v.a.length > 500 ||
      typeof v.at !== 'number' || !Number.isFinite(v.at) || v.at < 0 || seen.has(v.id)) return false;
    seen.add(v.id);
    return true;
  }).slice(0, HISTORY_LIMIT).map(({ id, t, a, at }) => ({ id, t, a, at }));
}

export function withRecentTrack(value: unknown, track: Pick<RecentTrack, 'id' | 't' | 'a'>, at = Date.now()): RecentTrack[] {
  return recentTracks([{ id: track.id, t: track.t, a: track.a, at }, ...recentTracks(value)]);
}
