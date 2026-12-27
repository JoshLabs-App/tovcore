// R2 产物加载（起步池 / 相似度分桶 / 歌曲详情），带模块内缓存（从 core.js 原样拆出）。

let cachedStarterPools = null;
let cachedStarterAt = 0;
const cachedBuckets = new Map(); // bucketHex -> { at, data }

export function fnv1aBucket(songId) {
  const s = String(songId || '');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h & 63).toString(16).padStart(2, '0');
}


// ── R2 Artifact Loader (Edge-Cached + Module-Cached, <0.5ms CPU) ────────────
export async function loadStarterPools(env) {
  const now = Date.now();
  if (cachedStarterPools && now - cachedStarterAt < 10 * 60 * 1000) {
    return cachedStarterPools;
  }
  if (env?.MEDIA) {
    const obj = await env.MEDIA.get('reco/starter-pools-v2.json');
    if (obj) {
      cachedStarterPools = await obj.json();
      cachedStarterAt = now;
      return cachedStarterPools;
    }
  }
  return null;
}

export async function loadSimBucket(bucketHex, env) {
  const now = Date.now();
  const hit = cachedBuckets.get(bucketHex);
  if (hit && now - hit.at < 10 * 60 * 1000) {
    return hit.data;
  }
  if (env?.MEDIA) {
    const obj = await env.MEDIA.get(`reco/sim-v2/${bucketHex}.json`);
    if (obj) {
      const data = await obj.json();
      if (cachedBuckets.size > 32) {
        const firstKey = cachedBuckets.keys().next().value;
        cachedBuckets.delete(firstKey);
      }
      cachedBuckets.set(bucketHex, { at: now, data });
      return data;
    }
  }
  return {};
}

export async function loadSongDetailsFromShards(songIds, env) {
  const byBucket = new Map();
  for (const sid of songIds) {
    if (!sid || typeof sid !== 'string') continue;
    const b = fnv1aBucket(sid);
    if (!byBucket.has(b)) byBucket.set(b, []);
    byBucket.get(b).push(sid);
  }
  const bucketKeys = [...byBucket.keys()].slice(0, 8);
  const bucketMaps = await Promise.all(bucketKeys.map((b) => loadSimBucket(b, env)));
  const out = new Map();
  bucketKeys.forEach((b, idx) => {
    const bMap = bucketMaps[idx] || {};
    for (const sid of byBucket.get(b) || []) {
      if (bMap[sid]) out.set(sid, bMap[sid]);
    }
  });
  return out;
}
