// TovCore Cloud Recommendation & User Profile Engine v2 (Pure Cloudflare Worker + D1 + R2 + Vectorize + Workers AI)
// Pure Cloudflare Workers + D1 + R2 + Vectorize + Workers AI. Designed strictly within Cloudflare Free Plan limits ($0/month):
// - 1-row-per-actor D1 profile snapshot (`reco_profiles`)
// - Incremental Song2Vec co-occurrence & sequential worship flow (`reco_cooccur`)
// - 64 FNV-1a R2 similarity shards (`reco/sim-v2/00.json`..`3f.json`) + `reco/starter-pools-v2.json` (<1.5ms CPU per request)
// - WebCrypto local ES256 JWT verification (<0.2ms, zero external network calls) + HMAC anonymous capability tokens

import { emptyProfile, parseProfile, mergeTwoProfiles } from './core/profile.js';
import { loadSimBucket } from './core/loaders.js';
import { buildRecommendationShelves } from './core/shelves.js';
export { emptyProfile, mergeTwoProfiles } from './core/profile.js';
export { fnv1aBucket } from './core/loaders.js';
export { computeTasteClusters, buildRecommendationShelves } from './core/shelves.js';
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TovCore-Actor',
};

// ES256 Public JWK(s) injected via env.AUTH_ES256_PUBLIC_JWK (+ optional AUTH_ES256_PREV_PUBLIC_JWK)
// Verified 100% locally via WebCrypto with strict iss/aud/exp/alg checks (0 network calls).
const DEFAULT_JWT_ISSUER = 'https://tovcore.com';
const DEFAULT_JWT_AUDIENCE = 'tovcore';
const FALLBACK_HMAC_SEED = 'tovcore-reco-v2-cloudflare-edge-hmac-20261120';
const cachedEcdsaKeys = new Map();
const cachedHmacKeys = new Map();

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function b64urlDecodeBytes(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlEncodeBytes(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getEcdsaVerifyKeys(env) {
  const raws = [env?.AUTH_ES256_PUBLIC_JWK, env?.AUTH_ES256_PREV_PUBLIC_JWK].filter((s) => typeof s === 'string' && s.trim());
  const keys = [];
  for (const raw of raws) {
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.kty !== 'EC' || parsed.crv !== 'P-256' || !parsed.x || !parsed.y) continue;
      const { d: _d, key_ops: _ops, ...pub } = parsed;
      const cacheId = `${pub.x}:${pub.y}`;
      let kp = cachedEcdsaKeys.get(cacheId);
      if (!kp) {
        kp = crypto.subtle.importKey(
          'jwk',
          { ...pub, ext: true, key_ops: ['verify'] },
          { name: 'ECDSA', namedCurve: 'P-256' },
          false,
          ['verify'],
        );
        cachedEcdsaKeys.set(cacheId, kp);
      }
      keys.push(await kp);
    } catch {}
  }
  return keys;
}

async function getHmacKey(env) {
  const secret = String(env?.ACTOR_HMAC_SECRET || FALLBACK_HMAC_SEED);
  let kp = cachedHmacKeys.get(secret);
  if (!kp) {
    kp = crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify'],
    );
    cachedHmacKeys.set(secret, kp);
  }
  return kp;
}

export async function signAnonToken(rawId, env) {
  const clean = String(rawId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || crypto.randomUUID().replace(/-/g, '');
  const actorId = `anon:${clean}`;
  const key = await getHmacKey(env);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(actorId));
  return `${actorId}.${b64urlEncodeBytes(new Uint8Array(sig).slice(0, 18))}`;
}

export async function verifyAnonToken(token, env) {
  if (!token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 5) return null;
  const actorId = token.slice(0, dot);
  if (!/^anon:[a-zA-Z0-9_-]{8,48}$/.test(actorId)) return null;
  const expected = await signAnonToken(actorId.slice(5), env);
  return expected === token ? actorId : null;
}

export async function verifyAccountJwt(authHeader, env) {
  const m = /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(String(authHeader || '').trim());
  if (!m) return null;
  const jwt = m[1];
  const parts = jwt.split('.');
  try {
    const header = JSON.parse(new TextDecoder().decode(b64urlDecodeBytes(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecodeBytes(parts[1])));
    if (header.alg !== 'ES256') return null;
    const expectedIss = env?.JWT_ISSUER || DEFAULT_JWT_ISSUER;
    const expectedAud = env?.JWT_AUDIENCE || DEFAULT_JWT_AUDIENCE;
    if (payload.iss !== expectedIss || payload.aud !== expectedAud) return null;
    if (!payload || typeof payload.sub !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(payload.sub)) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp < nowSec - 30) return null;
    const keys = await getEcdsaVerifyKeys(env);
    if (!keys.length) return null;
    const sig = b64urlDecodeBytes(parts[2]);
    const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    for (const key of keys) {
      const valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, signingInput);
      if (valid) return `acct:${payload.sub}`;
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveActors(request, env) {
  const accountActor = await verifyAccountJwt(request.headers.get('authorization'), env);
  const anonHeader = request.headers.get('x-tovcore-actor') || new URL(request.url).searchParams.get('actor') || '';
  const anonActor = await verifyAnonToken(anonHeader, env);
  return {
    primary: accountActor || anonActor || null,
    kind: accountActor ? 'account' : anonActor ? 'anon' : null,
    accountActor,
    anonActor,
  };
}


// ── Event & Signal Ingestion into Profile + D1 Co-occurrence ─────────────────
export async function applySyncPayload(profile, payload, env) {
  const now = Date.now();
  const seen = new Set(profile.seenEvents || []);
  const cooccurBatch = new Map(); // "src|dst" -> [coDelta, seqDelta]
  const qualityBatch = new Map(); // songId -> [starts, completes, repeats, earlySkips, playlistAdds]

  const addCooccur = (src, dst, coD, seqD) => {
    if (!src || !dst || src === dst || src.length > 64 || dst.length > 64) return;
    const k = `${src}|${dst}`;
    const cur = cooccurBatch.get(k) || [0, 0];
    cooccurBatch.set(k, [cur[0] + coD, cur[1] + seqD]);
  };

  const addQuality = (sid, idx, delta = 1) => {
    if (!sid || typeof sid !== 'string' || sid.length > 64) return;
    const cur = qualityBatch.get(sid) || [0, 0, 0, 0, 0];
    cur[idx] += delta;
    qualityBatch.set(sid, cur);
  };

  const ensureStat = (sid) => {
    if (!profile.stats[sid]) {
      profile.stats[sid] = [0, 0, 0, 0, 0, 0, 0, now];
    }
    return profile.stats[sid];
  };

  // 1. Handle explicit history clear timestamps
  if (typeof payload.clearRecentAt === 'number' && payload.clearRecentAt > (profile.clearRecentAt || 0)) {
    profile.clearRecentAt = payload.clearRecentAt;
    profile.recent = profile.recent.filter((r) => (r.at || 0) > profile.clearRecentAt);
  }
  if (typeof payload.clearSearchesAt === 'number' && payload.clearSearchesAt > (profile.clearSearchesAt || 0)) {
    profile.clearSearchesAt = payload.clearSearchesAt;
    profile.searches = [];
  }

  // 2. Merge recent played tracks (>3s confirmed playback)
  if (Array.isArray(payload.recent)) {
    const byId = new Map();
    for (const item of [...payload.recent, ...(profile.recent || [])]) {
      if (!item || typeof item.id !== 'string' || !item.id || !item.t || !item.a) continue;
      const at = Number(item.at) || now;
      if (at <= (profile.clearRecentAt || 0)) continue;
      const prev = byId.get(item.id);
      if (!prev || at > prev.at) {
        byId.set(item.id, {
          id: item.id.slice(0, 64),
          t: String(item.t).slice(0, 200),
          a: String(item.a).slice(0, 200),
          at,
        });
      }
      const st = ensureStat(item.id);
      if (st[0] === 0) st[0] = 1;
      st[7] = Math.max(st[7] || 0, at);
    }
    profile.recent = [...byId.values()].sort((a, b) => b.at - a.at).slice(0, 24);
  }

  // 3. Merge recent searches
  if (Array.isArray(payload.searches) && now > (profile.clearSearchesAt || 0)) {
    const sSet = new Set();
    const outS = [];
    for (const q of [...payload.searches, ...(profile.searches || [])]) {
      const s = String(q || '').trim().slice(0, 80);
      if (!s) continue;
      const k = s.toLowerCase();
      if (!sSet.has(k)) {
        sSet.add(k);
        outS.push(s);
      }
      if (outS.length >= 8) break;
    }
    profile.searches = outS;
  }

  // 4. Process discrete playback & feedback events idempotently
  let lastCompletedSong = null;
  if (Array.isArray(payload.events)) {
    for (const ev of payload.events.slice(0, 80)) {
      if (!ev || typeof ev !== 'object') continue;
      const eid = String(ev.id || '');
      if (eid && seen.has(eid)) continue;
      if (eid) {
        seen.add(eid);
        profile.seenEvents.push(eid);
      }
      const typ = String(ev.type || '');
      const sid = String(ev.songId || '').slice(0, 64);
      const shelfId = String(ev.shelfId || '').slice(0, 40);

      if (shelfId) {
        const cur = profile.shelfStats[shelfId] || [0, 0];
        if (typ === 'SHELF_IMPRESSION') cur[0] += 1;
        else if (typ === 'SHELF_PLAY') cur[1] += 1;
        profile.shelfStats[shelfId] = cur;
      }

      if (!sid) continue;
      const st = ensureStat(sid);
      st[7] = Math.max(st[7] || 0, Number(ev.at) || now);

      switch (typ) {
        case 'PLAY_START':
        case 'SEARCH_PLAY':
          st[0] += 1;
          addQuality(sid, 0, 1);
          break;
        case 'PLAY_COMPLETE':
        case 'COMPLETE':
          st[0] = Math.max(st[0], 1);
          st[1] += 1;
          addQuality(sid, 1, 1);
          if (lastCompletedSong && lastCompletedSong !== sid) {
            addCooccur(lastCompletedSong, sid, 1.0, 1.2);
          }
          lastCompletedSong = sid;
          break;
        case 'REPLAY':
          st[2] += 1;
          addQuality(sid, 2, 1);
          break;
        case 'EARLY_SKIP':
          st[3] += 1;
          addQuality(sid, 3, 1);
          break;
        case 'SKIP':
        case 'USER_SKIP':
          st[4] += 1;
          break;
        case 'FAVORITE':
          st[5] = 1;
          break;
        case 'UNFAVORITE':
          st[5] = 0;
          break;
        case 'ADD_TO_PLAYLIST':
          st[6] = 1;
          addQuality(sid, 4, 1);
          break;
      }
    }
  }

  // 5. Sync saved marks & playlists co-occurrence (Song2Vec & Sequential Worship Flow)
  if (Array.isArray(payload.saved)) {
    for (const sid of payload.saved.slice(0, 200)) {
      if (typeof sid === 'string' && sid) {
        const st = ensureStat(sid);
        st[5] = 1;
      }
    }
  }

  if (Array.isArray(payload.playlists)) {
    for (const pl of payload.playlists.slice(0, 10)) {
      const songs = Array.isArray(pl?.songs) ? pl.songs.filter((x) => typeof x === 'string' && x).slice(0, 40) : [];
      for (let i = 0; i < songs.length; i++) {
        const a = songs[i];
        const st = ensureStat(a);
        st[6] = 1;
        // Immediate next song in playlist = directed worship flow transition (A -> B)
        if (i + 1 < songs.length) {
          addCooccur(a, songs[i + 1], 0.6, 0.9);
          addCooccur(songs[i + 1], a, 0.5, 0.0);
        }
        // Window-3 playlist co-occurrence = Song2Vec item-item affinity
        if (i + 2 < songs.length) {
          addCooccur(a, songs[i + 2], 0.35, 0.25);
          addCooccur(songs[i + 2], a, 0.35, 0.0);
        }
      }
    }
  }

  // Trim profile.stats to max 500 songs (keeping highest engagement / most recent) so D1 row stays compact (<20KB)
  const statEntries = Object.entries(profile.stats);
  if (statEntries.length > 500) {
    statEntries.sort(([, a], [, b]) => (b[5] * 10 + b[2] * 5 + b[1] * 2 + (b[7] || 0) / 1e12) - (a[5] * 10 + a[2] * 5 + a[1] * 2 + (a[7] || 0) / 1e12));
    profile.stats = Object.fromEntries(statEntries.slice(0, 500));
  }
  profile.seenEvents = profile.seenEvents.slice(-120);
  profile.updatedAt = now;

  // Flush incremental co-occurrence & quality edges to D1 (capped at 12 edges per sync to conserve Free Plan writes!)
  if (env?.DB && (cooccurBatch.size > 0 || qualityBatch.size > 0)) {
    const stmts = [];
    for (const [k, [coD, seqD]] of [...cooccurBatch.entries()].slice(0, 10)) {
      const [src, dst] = k.split('|');
      stmts.push(
        env.DB.prepare(
          `INSERT INTO reco_cooccur (src_id, dst_id, co_weight, seq_weight, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (src_id, dst_id) DO UPDATE SET
             co_weight = MIN(reco_cooccur.co_weight + excluded.co_weight, 500.0),
             seq_weight = MIN(reco_cooccur.seq_weight + excluded.seq_weight, 500.0),
             updated_at = excluded.updated_at`,
        ).bind(src, dst, Math.round(coD * 100) / 100, Math.round(seqD * 100) / 100, now),
      );
    }
    for (const [sid, q] of [...qualityBatch.entries()].slice(0, 6)) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO reco_song_quality (song_id, starts, completes, repeats, early_skips, playlist_adds, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (song_id) DO UPDATE SET
             starts = reco_song_quality.starts + excluded.starts,
             completes = reco_song_quality.completes + excluded.completes,
             repeats = reco_song_quality.repeats + excluded.repeats,
             early_skips = reco_song_quality.early_skips + excluded.early_skips,
             playlist_adds = reco_song_quality.playlist_adds + excluded.playlist_adds,
             updated_at = excluded.updated_at`,
        ).bind(sid, q[0], q[1], q[2], q[3], q[4], now),
      );
    }
    if (stmts.length > 0) {
      try {
        await env.DB.batch(stmts);
      } catch {
        // Non-fatal
      }
    }
  }

  return profile;
}

// ── D1 Profile Persistence ───────────────────────────────────────────────────
async function loadAndMergeActorProfile(actors, env) {
  if (!env?.DB || !actors.primary) return emptyProfile();
  if (actors.accountActor && actors.anonActor) {
    const { results } = await env.DB.prepare(
      `SELECT actor_id, profile_json FROM reco_profiles WHERE actor_id IN (?, ?)`,
    )
      .bind(actors.accountActor, actors.anonActor)
      .all();
    const acctRow = (results || []).find((r) => r.actor_id === actors.accountActor);
    const anonRow = (results || []).find((r) => r.actor_id === actors.anonActor);
    if (anonRow) {
      const merged = mergeTwoProfiles(acctRow?.profile_json, anonRow.profile_json);
      const now = Date.now();
      const day = new Date(now).toISOString().slice(0, 10);
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO reco_profiles (actor_id, kind, profile_json, updated_at, last_active_day)
           VALUES (?, 'account', ?, ?, ?)
           ON CONFLICT (actor_id) DO UPDATE SET
             profile_json = excluded.profile_json,
             updated_at = excluded.updated_at,
             last_active_day = excluded.last_active_day`,
        ).bind(actors.accountActor, JSON.stringify(merged), now, day),
        env.DB.prepare(`DELETE FROM reco_profiles WHERE actor_id = ?`).bind(actors.anonActor),
      ]);
      return merged;
    }
    return parseProfile(acctRow?.profile_json);
  }

  const row = await env.DB.prepare(`SELECT profile_json FROM reco_profiles WHERE actor_id = ?`)
    .bind(actors.primary)
    .first();
  return parseProfile(row?.profile_json);
}

async function saveActorProfile(actorId, kind, profile, env) {
  if (!env?.DB || !actorId) return;
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  profile.updatedAt = now;
  await env.DB.prepare(
    `INSERT INTO reco_profiles (actor_id, kind, profile_json, updated_at, last_active_day)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (actor_id) DO UPDATE SET
       profile_json = excluded.profile_json,
       updated_at = excluded.updated_at,
       last_active_day = excluded.last_active_day`,
  )
    .bind(actorId, kind || 'anon', JSON.stringify(profile), now, day)
    .run();
}

// ── Cloud Cron Trigger: Incremental Vectorize Indexing & Maintenance ─────────
// 2026-12 花积分盘点：向量索引 SONG_VEC 只有写入、全站没有任何地方查询它（推荐货架用的是 R2 里的相似度分片），
// 而且每次都重新嵌入同一批 16 首（只在 64 个分片的开头打转），白白消耗 Workers AI 额度。先关掉；
// 以后真要用向量检索，先把「查询」做出来、游标改成真正遍历全部歌，再把这个开关打开。
const VECTORIZE_INDEXING = false;
export async function handleScheduledCron(env) {
  const now = Date.now();
  const summary = { at: new Date(now).toISOString(), vectorized: 0, prunedAnon: 0 };
  if (!env?.DB) return summary;

  // 1. Prune abandoned anonymous profiles older than 180 days (keeps D1 storage tiny forever)
  try {
    const cutoff = now - 180 * 86400 * 1000;
    const res = await env.DB.prepare(
      `DELETE FROM reco_profiles WHERE kind = 'anon' AND updated_at < ?`,
    )
      .bind(cutoff)
      .run();
    summary.prunedAnon = res?.meta?.changes || 0;
  } catch {}

  // 2. Incremental cloud vectorization using Workers AI (@cf/baai/bge-m3 -> 96-dim Matryoshka) + Vectorize
  if (VECTORIZE_INDEXING && env?.AI && env?.SONG_VEC && env?.MEDIA) {
    try {
      const metaRow = await env.DB.prepare(`SELECT value FROM reco_meta WHERE key = 'vec_bucket_cursor'`).first();
      const bucketIdx = (Number(metaRow?.value) || 0) % 64;
      const bucketHex = bucketIdx.toString(16).padStart(2, '0');
      const shard = await loadSimBucket(bucketHex, env);
      const entries = Object.values(shard || {}).slice(0, 16); // 16 songs per cron run stays well inside 10,000 free neurons/day

      if (entries.length > 0) {
        const texts = entries.map((e) => {
          const c = e.c || {};
          return `${c.t || ''} ${c.te || ''} ${c.a || ''} ${(c.tm || []).join(' ')} ${(c.rz || []).join(' ')}`.trim();
        });
        const aiResp = await env.AI.run('@cf/baai/bge-m3', { text: texts });
        const rawVecs = aiResp?.data || [];
        const vectors = [];
        for (let i = 0; i < entries.length && i < rawVecs.length; i++) {
          const c = entries[i].c;
          const full = rawVecs[i];
          if (!c?.id || !Array.isArray(full) || full.length < 96) continue;
          // Matryoshka 96-dim slice + L2 normalization
          const slice = full.slice(0, 96);
          let norm = 0;
          for (let j = 0; j < 96; j++) norm += slice[j] * slice[j];
          norm = Math.sqrt(norm) || 1;
          const values = slice.map((v) => Math.round((v / norm) * 10000) / 10000);
          vectors.push({
            id: c.id,
            values,
            metadata: { l: c.l || 'zh', cl: c.cl || '', th: c.th || 7.0, a: (c.a || '').slice(0, 40) },
          });
        }
        if (vectors.length > 0) {
          await env.SONG_VEC.upsert(vectors);
          summary.vectorized = vectors.length;
        }
      }

      await env.DB.prepare(
        `INSERT INTO reco_meta (key, value, updated_at) VALUES ('vec_bucket_cursor', ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
        .bind(String((bucketIdx + 1) % 64), now)
        .run();
    } catch {
      // Non-fatal in local test or if AI quota is busy
    }
  }

  return summary;
}

// ── Main HTTP Router ─────────────────────────────────────────────────────────
export async function handleRecoRequest(request, env, ctx) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/reco\/?/, '/').replace(/\/+$/, '') || '/';

  // 1. Health & status
  if (request.method === 'GET' && (path === '/' || path === '/health')) {
    return json({
      ok: true,
      service: 'tovcore-reco-v2',
      engine: 'cloudflare-worker-d1-r2-vectorize',
      cost: '$0-free-tier',
    });
  }

  // 2. Issue or verify signed anonymous actor token
  if (request.method === 'POST' && path === '/actor') {
    let body = {};
    try { body = await request.json(); } catch {}
    const existing = await verifyAnonToken(body?.token || request.headers.get('x-tovcore-actor'), env);
    if (existing) {
      return json({ ok: true, actorId: existing, token: body?.token || request.headers.get('x-tovcore-actor') });
    }
    const token = await signAnonToken(body?.deviceId || crypto.randomUUID().replace(/-/g, ''), env);
    const actorId = token.slice(0, token.indexOf('.'));
    return json({ ok: true, actorId, token });
  }

  // 3. Account deletion purge (GDPR / App Store compliance)
  if (request.method === 'POST' && path === '/purge') {
    const accountActor = await verifyAccountJwt(request.headers.get('authorization'), env);
    if (!accountActor) return json({ error: 'login required' }, 401);
    const anonActor = await verifyAnonToken(request.headers.get('x-tovcore-actor') || '', env);
    // 没有数据库就清不了：必须报错，不能回成功（删号流程靠这个返回码判断有没有清掉）
    if (!env?.DB) return json({ error: 'db_unavailable' }, 503);
    await env.DB.prepare(`DELETE FROM reco_profiles WHERE actor_id = ?`).bind(accountActor).run();
    if (anonActor) {
      await env.DB.prepare(`DELETE FROM reco_profiles WHERE actor_id = ?`).bind(anonActor).run();
    }
    return json({ ok: true, purged: accountActor });
  }

  // 4. Batched Cloud Profile Sync + Shelf Refresh (`POST /api/reco/sync`)
  if (request.method === 'POST' && path === '/sync') {
    let payload = {};
    try { payload = await request.json(); } catch { return json({ error: 'invalid json' }, 400); }

    let actors = await resolveActors(request, env);
    let issuedToken = null;
    if (!actors.primary) {
      issuedToken = await signAnonToken(payload?.deviceId || crypto.randomUUID().replace(/-/g, ''), env);
      const anonId = issuedToken.slice(0, issuedToken.indexOf('.'));
      actors = { primary: anonId, kind: 'anon', accountActor: null, anonActor: anonId };
    }

    const profile = await loadAndMergeActorProfile(actors, env);
    await applySyncPayload(profile, payload, env);

    const recoResult = await buildRecommendationShelves(profile, env, {
      lang: payload.lang || url.searchParams.get('lang') || 'zh',
      hour: payload.hour ?? url.searchParams.get('hour'),
      day: payload.day ?? url.searchParams.get('day'),
      setlist: payload.setlist,
      blockedArtists: payload.blockedArtists,
      skippedSongs: payload.skippedSongs,
      forceRefresh: Boolean(payload.forceRefresh),
    });

    await saveActorProfile(actors.primary, actors.kind, profile, env);

    return json({
      ok: true,
      actorId: actors.primary,
      kind: actors.kind,
      ...(issuedToken ? { actorToken: issuedToken } : {}),
      profile: {
        recent: profile.recent,
        clearRecentAt: profile.clearRecentAt,
        searches: profile.searches,
        clearSearchesAt: profile.clearSearchesAt,
        clusters: profile.clusters,
        updatedAt: profile.updatedAt,
      },
      ...recoResult,
    });
  }

  // 5. Fast GET shelves & setlist flow (`GET /api/reco/shelves`)
  if (request.method === 'GET' && (path === '/shelves' || path === '/setlist-flow')) {
    const actors = await resolveActors(request, env);
    const profile = actors.primary ? await loadAndMergeActorProfile(actors, env) : emptyProfile();
    const setlistParam = (url.searchParams.get('setlist') || '').split(',').map((s) => s.trim()).filter(Boolean);
    const blockedParam = (url.searchParams.get('blocked') || '').split(',').map((s) => s.trim()).filter(Boolean);
    const skippedParam = (url.searchParams.get('skipped') || '').split(',').map((s) => s.trim()).filter(Boolean);

    const recoResult = await buildRecommendationShelves(profile, env, {
      lang: url.searchParams.get('lang') || 'zh',
      hour: url.searchParams.get('hour'),
      day: url.searchParams.get('day'),
      setlist: setlistParam,
      blockedArtists: blockedParam,
      skippedSongs: skippedParam,
      forceRefresh: url.searchParams.get('refresh') === '1',
    });

    return json({
      ok: true,
      actorId: actors.primary || 'guest',
      kind: actors.kind || 'guest',
      profile: {
        recent: profile.recent,
        clearRecentAt: profile.clearRecentAt,
        searches: profile.searches,
        clearSearchesAt: profile.clearSearchesAt,
        clusters: profile.clusters,
        updatedAt: profile.updatedAt,
      },
      ...recoResult,
    });
  }

  return json({ error: 'not found', path }, 404);
}
