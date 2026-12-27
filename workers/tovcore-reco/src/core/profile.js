// 用户画像：空画像、解析、权重微调、两份画像合并（从 core.js 原样拆出）。

export function emptyProfile() {
  return {
    v: 2,
    recent: [],          // [{ id, t, a, at }] max 24
    clearRecentAt: 0,
    searches: [],        // string[] max 8
    clearSearchesAt: 0,
    stats: {},           // songId -> [plays, completes, repeats, earlySkips, skips, saved(0|1), inPlaylist(0|1), lastAt]
    weights: {},         // "theme:grace" | "artist:赞美之泉" | "book:诗篇 23" | "cluster:zh_modern_praise" -> weight (-1..1)
    clusters: [],        // Computed Top 2-3 taste clusters
    weekly: null,        // { weekKey, generatedAt, songs: [...] }
    shelfStats: {},      // shelfId -> [impressions, plays]
    seenEvents: [],      // ring buffer of last 120 eventIds
    updatedAt: 0,
  };
}

export function parseProfile(rawJson) {
  const base = emptyProfile();
  if (!rawJson) return base;
  try {
    const o = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    if (!o || typeof o !== 'object') return base;
    if (Array.isArray(o.recent)) base.recent = o.recent.slice(0, 24);
    if (typeof o.clearRecentAt === 'number') base.clearRecentAt = o.clearRecentAt;
    if (Array.isArray(o.searches)) base.searches = o.searches.slice(0, 8);
    if (typeof o.clearSearchesAt === 'number') base.clearSearchesAt = o.clearSearchesAt;
    if (o.stats && typeof o.stats === 'object') base.stats = o.stats;
    if (o.weights && typeof o.weights === 'object') base.weights = o.weights;
    if (Array.isArray(o.clusters)) base.clusters = o.clusters;
    if (o.weekly && typeof o.weekly === 'object') base.weekly = o.weekly;
    if (o.shelfStats && typeof o.shelfStats === 'object') base.shelfStats = o.shelfStats;
    if (Array.isArray(o.seenEvents)) base.seenEvents = o.seenEvents.slice(-120);
    if (typeof o.updatedAt === 'number') base.updatedAt = o.updatedAt;
    return base;
  } catch {
    return base;
  }
}

export function nudgeWeight(cur, delta) {
  const w = Number.isFinite(cur) ? cur : 0;
  const next = w + delta * (1 - w * (delta >= 0 ? 1 : -1));
  return Math.round(Math.max(-1, Math.min(1, next)) * 1000) / 1000;
}

export function mergeTwoProfiles(target, source) {
  const out = parseProfile(target);
  const src = parseProfile(source);
  out.clearRecentAt = Math.max(out.clearRecentAt || 0, src.clearRecentAt || 0);
  out.clearSearchesAt = Math.max(out.clearSearchesAt || 0, src.clearSearchesAt || 0);

  // Merge recent tracks (respecting clearRecentAt)
  const byId = new Map();
  for (const item of [...out.recent, ...src.recent]) {
    if (!item || typeof item.id !== 'string' || !item.id || !item.t || !item.a) continue;
    const at = Number(item.at) || 0;
    if (at <= out.clearRecentAt) continue;
    const prev = byId.get(item.id);
    if (!prev || at > prev.at) {
      byId.set(item.id, { id: item.id.slice(0, 64), t: String(item.t).slice(0, 200), a: String(item.a).slice(0, 200), at });
    }
  }
  out.recent = [...byId.values()].sort((a, b) => b.at - a.at).slice(0, 24);

  // Merge recent searches
  if ((src.updatedAt || 0) >= (out.clearSearchesAt || 0)) {
    const sSet = new Set();
    const mergedSearches = [];
    for (const q of [...out.searches, ...src.searches]) {
      const s = String(q || '').trim().slice(0, 80);
      if (!s) continue;
      const k = s.toLowerCase();
      if (!sSet.has(k)) {
        sSet.add(k);
        mergedSearches.push(s);
      }
      if (mergedSearches.length >= 8) break;
    }
    out.searches = mergedSearches;
  }

  // Merge per-song stats: [plays, completes, repeats, earlySkips, skips, saved, inPlaylist, lastAt]
  for (const [sid, arr] of Object.entries(src.stats || {})) {
    if (!Array.isArray(arr)) continue;
    const cur = out.stats[sid];
    if (!cur) {
      out.stats[sid] = arr.slice(0, 8);
    } else {
      out.stats[sid] = [
        Math.max(cur[0] || 0, arr[0] || 0),
        Math.max(cur[1] || 0, arr[1] || 0),
        Math.max(cur[2] || 0, arr[2] || 0),
        Math.max(cur[3] || 0, arr[3] || 0),
        Math.max(cur[4] || 0, arr[4] || 0),
        Math.max(cur[5] || 0, arr[5] || 0),
        Math.max(cur[6] || 0, arr[6] || 0),
        Math.max(cur[7] || 0, arr[7] || 0),
      ];
    }
  }

  // Merge feature weights
  for (const [fk, w] of Object.entries(src.weights || {})) {
    if (typeof w !== 'number') continue;
    out.weights[fk] = fk in out.weights ? Math.round(((out.weights[fk] + w) / 2) * 1000) / 1000 : w;
  }

  // Merge shelf stats
  for (const [sk, pair] of Object.entries(src.shelfStats || {})) {
    if (!Array.isArray(pair)) continue;
    const cur = out.shelfStats[sk] || [0, 0];
    out.shelfStats[sk] = [cur[0] + (pair[0] || 0), cur[1] + (pair[1] || 0)];
  }

  out.seenEvents = [...new Set([...out.seenEvents, ...src.seenEvents])].slice(-120);
  out.updatedAt = Math.max(out.updatedAt || 0, src.updatedAt || 0, Date.now());
  return out;
}
