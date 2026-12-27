// 推荐货架：口味聚类、种子选取、货架组装（从 core.js 原样拆出）。
import { loadStarterPools, loadSongDetailsFromShards } from './loaders.js';

export function isoWeekKey(ms = Date.now()) {
  const d = new Date(ms);
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

// ── Multi-Cluster Taste Profiling (Spotify Sub-Taste Clustering) ────────────
export function computeTasteClusters(profile, songEntries, starterPools, preferLang = 'zh') {
  const clusterScores = new Map();
  const clusterSeeds = new Map();
  const clusterArtists = new Map();
  const clusterThemes = new Map();

  const addSignal = (sid, entry, strength) => {
    const card = entry?.c;
    if (!card || !card.cl) return;
    const cl = card.cl;
    clusterScores.set(cl, (clusterScores.get(cl) || 0) + strength);
    if (!clusterSeeds.has(cl)) clusterSeeds.set(cl, []);
    const seeds = clusterSeeds.get(cl);
    if (seeds.length < 8 && !seeds.includes(sid)) seeds.push(sid);
    if (card.a) {
      if (!clusterArtists.has(cl)) clusterArtists.set(cl, new Map());
      const am = clusterArtists.get(cl);
      am.set(card.a, (am.get(card.a) || 0) + strength);
    }
    for (const tm of card.tm || []) {
      if (!clusterThemes.has(cl)) clusterThemes.set(cl, new Map());
      const tmMap = clusterThemes.get(cl);
      tmMap.set(tm, (tmMap.get(tm) || 0) + strength);
    }
  };

  // 1. Score from recent listening stream (time-decayed)
  (profile.recent || []).forEach((r, idx) => {
    const entry = songEntries.get(r.id);
    if (entry) addSignal(r.id, entry, Math.max(0.4, 1.6 - idx * 0.08));
  });

  // 2. Score from stats: [plays, completes, repeats, earlySkips, skips, saved, inPlaylist, lastAt]
  for (const [sid, st] of Object.entries(profile.stats || {})) {
    const entry = songEntries.get(sid);
    if (!entry || !Array.isArray(st)) continue;
    const net =
      (st[1] || 0) * 1.2 +
      (st[2] || 0) * 2.4 +
      (st[5] || 0) * 2.8 +
      (st[6] || 0) * 2.2 +
      (st[0] || 0) * 0.4 -
      (st[3] || 0) * 2.0 -
      (st[4] || 0) * 0.6;
    if (net > 0.2) addSignal(sid, entry, Math.min(net, 8.0));
  }

  const allMeta = starterPools?.clusters || {};
  const themeNamesZh = starterPools?.themes?.zh || {};
  const themeNamesEn = starterPools?.themes?.en || {};

  const rankedClusters = [...clusterScores.entries()]
    .filter(([cid]) => allMeta[cid])
    .sort((a, b) => b[1] - a[1]);

  // Fill up to 3 clusters using starter archetypes matching user's language preference
  const defaultOrder =
    preferLang === 'en'
      ? ['en_modern_anthem', 'en_hymn_getty', 'en_psalm_acoustic', 'zh_modern_praise']
      : ['zh_modern_praise', 'zh_scripture_psalm', 'zh_quiet_devotion', 'zh_hymn_classic'];

  for (const cid of defaultOrder) {
    if (rankedClusters.length >= 3) break;
    if (allMeta[cid] && !rankedClusters.some(([x]) => x === cid)) {
      rankedClusters.push([cid, 0.5]);
    }
  }

  const totalScore = rankedClusters.reduce((acc, [, sc]) => acc + Math.max(sc, 0.1), 0) || 1;

  return rankedClusters.slice(0, 3).map(([cid, sc], idx) => {
    const meta = allMeta[cid] || { id: cid, zh: cid, en: cid, descZh: '', descEn: '', color: '#5b46a8', lang: preferLang };
    const topArtists = [...(clusterArtists.get(cid)?.entries() || [])]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([a]) => a);
    const topThemes = [...(clusterThemes.get(cid)?.entries() || [])]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([tm]) => ({ code: tm, zh: themeNamesZh[tm] || tm, en: themeNamesEn[tm] || tm }));

    const subZh = topArtists.length
      ? `${topArtists.join('、')}${topThemes.length ? ` · ${topThemes.map((x) => x.zh).join(' / ')}` : ''}`
      : meta.descZh;
    const subEn = topArtists.length
      ? `${topArtists.join(', ')}${topThemes.length ? ` · ${topThemes.map((x) => x.en).join(' / ')}` : ''}`
      : meta.descEn;

    return {
      id: cid,
      mixIndex: idx + 1,
      lang: meta.lang || preferLang,
      titleZh: `每日混音 ${idx + 1} · ${meta.zh}`,
      titleEn: `Daily Mix ${idx + 1} · ${meta.en}`,
      shortZh: meta.zh,
      shortEn: meta.en,
      subtitleZh: subZh,
      subtitleEn: subEn,
      color: meta.color || '#5b46a8',
      weight: Math.round((Math.max(sc, 0.1) / totalScore) * 100) / 100,
      topArtists,
      topThemes,
      seedIds: clusterSeeds.get(cid) || [],
    };
  });
}

// ── Positive Seed Selection & Heard Set ─────────────────────────────────────
export function selectPositiveSeeds(profile, limit = 10) {
  const scored = new Map();
  // Recent tracks get immediate recency boost
  (profile.recent || []).forEach((r, idx) => {
    const st = profile.stats?.[r.id];
    if (st && (st[3] || 0) > (st[1] || 0) + 1) return; // skipped more than completed
    scored.set(r.id, (scored.get(r.id) || 0) + Math.max(1.0, 3.2 - idx * 0.18));
  });
  for (const [sid, st] of Object.entries(profile.stats || {})) {
    if (!Array.isArray(st)) continue;
    const val =
      (st[5] || 0) * 4.0 + // saved
      (st[2] || 0) * 3.5 + // repeats
      (st[6] || 0) * 3.0 + // inPlaylist
      (st[1] || 0) * 1.6 + // completes
      (st[0] || 0) * 0.5 - // starts
      (st[3] || 0) * 3.5 - // earlySkips
      (st[4] || 0) * 1.0;  // normal skips
    if (val > 0.5) {
      scored.set(sid, (scored.get(sid) || 0) + val);
    }
  }
  return [...scored.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([sid, sc]) => ({ id: sid, score: sc }));
}

export function getHeardSet(profile) {
  const heard = new Set();
  for (const r of profile.recent || []) if (r?.id) heard.add(r.id);
  for (const [sid, st] of Object.entries(profile.stats || {})) {
    if (Array.isArray(st) && ((st[0] || 0) > 0 || (st[1] || 0) > 0 || (st[5] || 0) > 0)) {
      heard.add(sid);
    }
  }
  return heard;
}

export function getExcludedSet(profile, blockedArtists = new Set()) {
  const ex = new Set();
  for (const [sid, st] of Object.entries(profile.stats || {})) {
    if (Array.isArray(st) && (st[3] || 0) >= 2 && (st[1] || 0) === 0) {
      ex.add(sid);
    }
  }
  return { excludedSongs: ex, blockedArtists };
}

// ── 4-Layer Hybrid Shelf & Queue Assembly ───────────────────────────────────
export async function buildRecommendationShelves(profile, env, options = {}) {
  const preferLang = options.lang === 'en' ? 'en' : 'zh';
  const localHour = Number.isFinite(Number(options.hour)) ? Number(options.hour) : new Date().getHours();
  const dayOfWeek = Number.isFinite(Number(options.day)) ? Number(options.day) : new Date().getDay();
  const setlistIds = Array.isArray(options.setlist) ? options.setlist.filter(Boolean).slice(-8) : [];
  const blockedArtists = new Set(Array.isArray(options.blockedArtists) ? options.blockedArtists : []);
  const skippedSongs = new Set(Array.isArray(options.skippedSongs) ? options.skippedSongs : []);

  const starterPools = await loadStarterPools(env);
  if (!starterPools) {
    return { clusters: [], shelves: [], setlistFlow: [] };
  }

  const seeds = selectPositiveSeeds(profile, 8);
  const recentIds = (profile.recent || []).map((r) => r.id).slice(0, 12);
  const lookupIds = [...new Set([...seeds.map((s) => s.id), ...recentIds, ...setlistIds])].slice(0, 18);
  const songEntries = await loadSongDetailsFromShards(lookupIds, env);

  // Also query live Collaborative Filtering co-occurrence edges from D1 for top seeds + setlist tail
  const cfEdgesBySrc = new Map();
  const seqEdgesBySrc = new Map();
  const cfQueryIds = [...new Set([...seeds.slice(0, 5).map((s) => s.id), ...setlistIds.slice(-3)])];
  if (env?.DB && cfQueryIds.length > 0) {
    try {
      const placeholders = cfQueryIds.map(() => '?').join(',');
      const { results } = await env.DB.prepare(
        `SELECT src_id, dst_id, co_weight, seq_weight FROM reco_cooccur WHERE src_id IN (${placeholders}) ORDER BY co_weight DESC LIMIT 45`,
      )
        .bind(...cfQueryIds)
        .all();
      for (const row of results || []) {
        if (!cfEdgesBySrc.has(row.src_id)) cfEdgesBySrc.set(row.src_id, []);
        cfEdgesBySrc.get(row.src_id).push(row);
        if (row.seq_weight > 0) {
          if (!seqEdgesBySrc.has(row.src_id)) seqEdgesBySrc.set(row.src_id, []);
          seqEdgesBySrc.get(row.src_id).push(row);
        }
      }
    } catch {
      // Non-fatal if D1 table is empty or warming up
    }
  }

  // Load shard details for CF neighbor targets so we have their titles/artists/theology scores
  const extraCfTargets = [];
  for (const list of cfEdgesBySrc.values()) {
    for (const r of list) {
      if (!songEntries.has(r.dst_id) && extraCfTargets.length < 24) extraCfTargets.push(r.dst_id);
    }
  }
  for (const entry of songEntries.values()) {
    for (const [nid] of entry.s || []) {
      if (!songEntries.has(nid) && extraCfTargets.length < 48) extraCfTargets.push(nid);
    }
    for (const [nid] of entry.n || []) {
      if (!songEntries.has(nid) && extraCfTargets.length < 56) extraCfTargets.push(nid);
    }
  }
  if (extraCfTargets.length > 0) {
    const moreMap = await loadSongDetailsFromShards(extraCfTargets, env);
    for (const [k, v] of moreMap.entries()) songEntries.set(k, v);
  }

  // Compute user's 3 sub-taste clusters
  const clusters = computeTasteClusters(profile, songEntries, starterPools, preferLang);
  profile.clusters = clusters;

  const heard = getHeardSet(profile);
  const { excludedSongs } = getExcludedSet(profile, blockedArtists);
  for (const s of skippedSongs) excludedSongs.add(s);

  const isAllowed = (card, minTheo = 7.0) => {
    if (!card || !card.id) return false;
    if (excludedSongs.has(card.id)) return false;
    if (card.a && blockedArtists.has(card.a)) return false;
    if (typeof card.th === 'number' && card.th < minTheo) return false;
    return true;
  };

  // ── 1. Build Daily Mix 1..3 (65% Familiar + 35% Unplayed Discovery per Cluster) ──
  const dailyMixes = clusters.map((cl) => {
    const poolSongs = starterPools.clusters?.[cl.id]?.songs || [];
    const familiar = [];
    const discovery = [];
    const seenIds = new Set();
    const artistCount = new Map();

    const tryPush = (targetArr, card, wz, we, maxArtist = 2) => {
      if (!isAllowed(card, 7.0) || seenIds.has(card.id)) return false;
      const ac = artistCount.get(card.a) || 0;
      if (ac >= maxArtist) return false;
      seenIds.add(card.id);
      artistCount.set(card.a, ac + 1);
      targetArr.push({
        ...card,
        wz: wz || card.wz || cl.shortZh,
        we: we || card.we || cl.shortEn,
      });
      return true;
    };

    // First pull user's own heard/liked songs in this cluster (Familiarity anchor)
    for (const sid of cl.seedIds || []) {
      const entry = songEntries.get(sid);
      if (entry?.c) tryPush(familiar, entry.c, '你常听的本簇代表作', 'A favorite in this mix');
      // And pull neighbors of this seed for the discovery portion!
      for (const [nid, , wz, we] of entry?.s || []) {
        const nEntry = songEntries.get(nid);
        if (nEntry?.c && !heard.has(nid) && (nEntry.c.cl === cl.id || nEntry.c.l === cl.lang)) {
          tryPush(discovery, nEntry.c, wz, we);
        }
      }
    }

    // Fill remaining familiar & discovery slots from the cluster's high-theology pool
    for (const card of poolSongs) {
      if (heard.has(card.id) && familiar.length < 9) {
        tryPush(familiar, card, '你听过的同风格高分诗歌', 'Familiar song in this style');
      } else if (!heard.has(card.id) && discovery.length < 9) {
        tryPush(discovery, card, `为你精选 · ${cl.shortZh}`, `Picked for your ${cl.shortEn} mix`);
      } else if (familiar.length + discovery.length < 15) {
        tryPush(familiar, card, cl.shortZh, cl.shortEn);
      }
    }

    // Interleave familiar (65%) and discovery (35%) smoothly
    const mixTracks = [];
    let fi = 0;
    let di = 0;
    while (mixTracks.length < 15 && (fi < familiar.length || di < discovery.length)) {
      if (fi < familiar.length) mixTracks.push(familiar[fi++]);
      if (fi < familiar.length && mixTracks.length < 15) mixTracks.push(familiar[fi++]);
      if (di < discovery.length && mixTracks.length < 15) mixTracks.push(discovery[di++]);
    }

    return {
      ...cl,
      tracks: mixTracks,
    };
  });

  // ── 2. Build Discover Weekly (100% Unplayed, CF + Scripture/Theology Embedding, Theo >= 7.6) ──
  const currentWeek = isoWeekKey();
  let discoverWeeklyTracks = [];
  if (
    !options.forceRefresh &&
    profile.weekly &&
    profile.weekly.weekKey === currentWeek &&
    Array.isArray(profile.weekly.songs) &&
    profile.weekly.songs.length >= 8
  ) {
    discoverWeeklyTracks = profile.weekly.songs.filter((c) => isAllowed(c, 7.5) && !heard.has(c.id));
  }

  if (discoverWeeklyTracks.length < 8) {
    const dwCandidates = [];
    const dwSeen = new Set();
    const dwArtist = new Map();

    const addDw = (card, score, wz, we) => {
      if (!isAllowed(card, 7.6) || heard.has(card.id) || dwSeen.has(card.id)) return;
      dwSeen.add(card.id);
      dwCandidates.push({ card: { ...card, wz, we }, score });
    };

    // A) Collaborative Filtering Co-occurrence neighbors from D1 (`Song2Vec`)
    for (const seed of seeds.slice(0, 6)) {
      const seedCard = songEntries.get(seed.id)?.c;
      const seedTitle = seedCard?.t || '你喜欢的诗歌';
      for (const edge of cfEdgesBySrc.get(seed.id) || []) {
        const dstCard = songEntries.get(edge.dst_id)?.c;
        if (dstCard) {
          addDw(
            dstCard,
            seed.score * 1.4 + edge.co_weight * 1.6 + (dstCard.th - 7.5) * 0.8,
            `同好歌单常与《${seedTitle}》同排`,
            `Often paired with “${seedCard?.te || seedTitle}” in playlists`,
          );
        }
      }
      // B) Scripture / Theology / Theme Content Neighbors from R2 shard
      for (const [nid, simSc, wz, we] of songEntries.get(seed.id)?.s || []) {
        const dstCard = songEntries.get(nid)?.c;
        if (dstCard) {
          addDw(
            dstCard,
            seed.score * 1.1 + simSc * 1.2 + (dstCard.th - 7.5) * 0.9,
            `${wz}（源自《${seedTitle}》）`,
            `${we} (from “${seedCard?.te || seedTitle}”)`,
          );
        }
      }
    }

    // C) Fill with 20% Exploration (High-Theology Deep Gems >= 8.4 in user's preferred clusters/language)
    const deepPool = starterPools.contexts?.[preferLang]?.deep_gems || [];
    for (const card of deepPool) {
      const refHint = card.rz?.[0] ? ` · ${card.rz[0]}` : '';
      addDw(
        card,
        6.5 + (card.th - 8.0) * 1.2,
        `高神学分宝藏探索（★ ${card.th}${refHint}）`,
        `High-theology hidden gem (★ ${card.th})`,
      );
    }
    for (const cl of clusters) {
      for (const card of starterPools.clusters?.[cl.id]?.songs || []) {
        addDw(card, 5.5 + (card.th - 7.5), `契合你的「${cl.shortZh}」口味`, `Matches your ${cl.shortEn} taste`);
      }
    }

    dwCandidates.sort((a, b) => b.score - a.score);
    discoverWeeklyTracks = [];
    for (const item of dwCandidates) {
      const ac = dwArtist.get(item.card.a) || 0;
      if (ac >= 2) continue;
      dwArtist.set(item.card.a, ac + 1);
      discoverWeeklyTracks.push(item.card);
      if (discoverWeeklyTracks.length >= 20) break;
    }

    profile.weekly = {
      weekKey: currentWeek,
      generatedAt: Date.now(),
      songs: discoverWeeklyTracks,
    };
  }

  // ── 3. Build "Because You Listened To 《X》" (Seeded Item-to-Item Shelf) ────
  let seededShelf = null;
  const topSeed = seeds.find((s) => songEntries.get(s.id)?.c && (songEntries.get(s.id)?.s?.length || cfEdgesBySrc.has(s.id)));
  if (topSeed) {
    const seedEntry = songEntries.get(topSeed.id);
    const seedCard = seedEntry.c;
    const items = [];
    const seen = new Set([topSeed.id]);
    const acMap = new Map();

    // Merge CF edges + Content neighbors
    for (const edge of cfEdgesBySrc.get(topSeed.id) || []) {
      const c = songEntries.get(edge.dst_id)?.c;
      if (c && isAllowed(c, 7.0) && !seen.has(c.id)) {
        seen.add(c.id);
        acMap.set(c.a, (acMap.get(c.a) || 0) + 1);
        items.push({ ...c, wz: '全站敬拜歌单高频共现', we: 'Frequently co-occurs in worship playlists' });
      }
    }
    for (const [nid, , wz, we] of seedEntry.s || []) {
      const c = songEntries.get(nid)?.c;
      if (c && isAllowed(c, 7.0) && !seen.has(c.id) && (acMap.get(c.a) || 0) < 2) {
        seen.add(c.id);
        acMap.set(c.a, (acMap.get(c.a) || 0) + 1);
        items.push({ ...c, wz, we });
      }
      if (items.length >= 10) break;
    }

    if (items.length >= 4) {
      seededShelf = {
        id: 'because_you_played',
        kind: 'tracks',
        seedSong: { id: seedCard.id, t: seedCard.t, te: seedCard.te || '', a: seedCard.a },
        titleZh: `因为你常听《${seedCard.t}》`,
        titleEn: `Because you listened to “${seedCard.te || seedCard.t}”`,
        subtitleZh: `结合全站歌单共现与圣经经文/神学母题召回`,
        subtitleEn: `Retrieved via playlist co-occurrence & Scripture/theological similarity`,
        tracks: items,
      };
    }
  }

  // ── 4. Build "On Repeat / 常听重温" (or High-Theology Deep Cuts if new user) ─
  const repeatCandidates = [];
  for (const [sid, st] of Object.entries(profile.stats || {})) {
    if (!Array.isArray(st)) continue;
    const entry = songEntries.get(sid);
    if (!entry?.c || !isAllowed(entry.c, 7.0)) continue;
    const repScore = (st[2] || 0) * 3 + (st[1] || 0) * 1.5 + (st[5] || 0) * 2.5 + (st[0] || 0) * 0.6 - (st[3] || 0) * 3;
    if (repScore >= 1.5) {
      repeatCandidates.push({
        card: {
          ...entry.c,
          wz: st[2] > 0 ? `单曲重播 ${st[2] + 1} 次` : st[5] ? '已收藏常听' : '近期完播常听',
          we: st[2] > 0 ? `Replayed ${st[2] + 1}×` : st[5] ? 'Saved favorite' : 'Frequently completed',
        },
        score: repScore,
      });
    }
  }
  repeatCandidates.sort((a, b) => b.score - a.score);
  const onRepeatTracks = repeatCandidates.slice(0, 10).map((x) => x.card);

  // ── 5. Time-of-Day & Worship Context Shelf ─────────────────────────────────
  const isMorning = localHour >= 5 && localHour < 11;
  const isEvening = localHour >= 20 || localHour < 5;
  const isWeekendPrep = dayOfWeek === 5 || dayOfWeek === 6 || dayOfWeek === 0;
  const ctxPools = starterPools.contexts?.[preferLang] || starterPools.contexts?.zh || {};

  let timeShelf;
  if (isMorning) {
    timeShelf = {
      id: 'time_context',
      kind: 'tracks',
      badgeZh: '晨更灵修',
      badgeEn: 'MORNING DEVOTION',
      titleZh: '清晨灵修 · 以经文与赞美开启一天',
      titleEn: 'Morning Devotion · Start the day with Scripture & praise',
      subtitleZh: '按你当前时段精选的经文诗歌与安静敬拜（神学分 ≥ 8.0）',
      subtitleEn: 'Scripture-rooted worship selected for your morning devotion',
      tracks: (ctxPools.morning || []).filter((c) => isAllowed(c, 7.5)).slice(0, 10),
    };
  } else if (isEvening) {
    timeShelf = {
      id: 'time_context',
      kind: 'tracks',
      badgeZh: '夜晚安息',
      badgeEn: 'EVENING REST',
      titleZh: '夜晚安息 · 十架恩典与安静交托',
      titleEn: 'Evening Rest · Cross, grace & quiet trust',
      subtitleZh: '适合夜深省察、卸下重担的高分慢歌',
      subtitleEn: 'Reflective slow songs of comfort and rest in Christ',
      tracks: (ctxPools.evening || []).filter((c) => isAllowed(c, 7.5)).slice(0, 10),
    };
  } else if (isWeekendPrep) {
    timeShelf = {
      id: 'time_context',
      kind: 'tracks',
      badgeZh: '主日敬拜预备',
      badgeEn: 'SUNDAY WORSHIP PREP',
      titleZh: '主日敬拜精选 · 适合会众同心颂赞',
      titleEn: 'Sunday Worship Picks · Songs for congregational praise',
      subtitleZh: '涵盖宣召、赞美、敬拜与回应的高神学分主日诗歌',
      subtitleEn: 'High-theology congregational songs for opening, praise, and response',
      tracks: (ctxPools.sunday || []).filter((c) => isAllowed(c, 7.8)).slice(0, 10),
    };
  } else {
    timeShelf = {
      id: 'time_context',
      kind: 'tracks',
      badgeZh: '经文深挖',
      badgeEn: 'SCRIPTURE DEEP CUTS',
      titleZh: '经文宝藏 · 高神学分长尾佳作',
      titleEn: 'Scripture Treasures · High-theology deep cuts',
      subtitleZh: '突破热门大团马太效应，挖掘紧扣圣经的独立宝藏诗歌',
      subtitleEn: 'Beyond the mainstream charts: Scripture-faithful gems rated ★ 8.4+',
      tracks: (ctxPools.deep_gems || []).filter((c) => isAllowed(c, 8.0)).slice(0, 10),
    };
  }

  // Assemble and BaRT-rank the track shelves
  const trackShelves = [];
  if (seededShelf) trackShelves.push(seededShelf);
  if (onRepeatTracks.length >= 3) {
    trackShelves.push({
      id: 'on_repeat',
      kind: 'tracks',
      badgeZh: '跨端常听',
      badgeEn: 'ON REPEAT',
      titleZh: '常听重温 · 你最近反复聆听的诗歌',
      titleEn: 'On Repeat · Songs you keep coming back to',
      subtitleZh: '根据你在各设备的完播、单曲循环与收藏实时汇总',
      subtitleEn: 'Synced from your completions, repeats, and saves across devices',
      tracks: onRepeatTracks,
    });
  }
  if (timeShelf && timeShelf.tracks.length > 0) {
    trackShelves.push(timeShelf);
  }

  // BaRT empirical bandit score for ordering track shelves
  const shelfScore = (shelfId, defaultRank) => {
    const st = profile.shelfStats?.[shelfId];
    if (!Array.isArray(st) || !st[0]) return 1.0 - defaultRank * 0.05;
    const impressions = Math.max(st[0], 1);
    const plays = st[1] || 0;
    return (plays + 1.5) / (impressions + 4.0);
  };
  trackShelves.sort((a, b) => shelfScore(b.id, trackShelves.indexOf(b)) - shelfScore(a.id, trackShelves.indexOf(a)));

  // ── 6. Sequential Worship Flow (`setlist_flow`) for Worship Leaders ────────
  const setlistFlow = [];
  if (setlistIds.length > 0) {
    const inSet = new Set(setlistIds);
    const tailId = setlistIds[setlistIds.length - 1];
    const tailEntry = songEntries.get(tailId);
    const tailTitle = tailEntry?.c?.t || '';
    const flowSeen = new Set(setlistIds);

    // 1) D1 sequential edges `seq_weight` (songs worship leaders actually placed right after tailId)
    for (const edge of seqEdgesBySrc.get(tailId) || []) {
      const c = songEntries.get(edge.dst_id)?.c;
      if (c && isAllowed(c, 7.0) && !flowSeen.has(c.id)) {
        flowSeen.add(c.id);
        setlistFlow.push({
          ...c,
          wz: `领诗人常排在《${tailTitle}》之后`,
          we: `Often placed after “${tailEntry?.c?.te || tailTitle}” in setlists`,
        });
      }
    }
    // 2) R2 Worship Scene Flow transitions (`n` array: opening -> praise -> worship -> response -> sending)
    for (const [nid, , wz, we] of tailEntry?.n || []) {
      const c = songEntries.get(nid)?.c;
      if (c && isAllowed(c, 7.0) && !flowSeen.has(c.id)) {
        flowSeen.add(c.id);
        setlistFlow.push({ ...c, wz, we });
      }
      if (setlistFlow.length >= 6) break;
    }
    // 3) Fallback to earlier setlist songs' flow neighbors if needed
    for (const sid of setlistIds.slice(0, -1).reverse()) {
      if (setlistFlow.length >= 6) break;
      const ent = songEntries.get(sid);
      for (const [nid, , wz, we] of ent?.n || ent?.s || []) {
        const c = songEntries.get(nid)?.c;
        if (c && isAllowed(c, 7.0) && !flowSeen.has(c.id) && !inSet.has(c.id)) {
          flowSeen.add(c.id);
          setlistFlow.push({ ...c, wz, we });
        }
        if (setlistFlow.length >= 6) break;
      }
    }
  }

  return {
    weekKey: currentWeek,
    dailyMixes,
    discoverWeekly: {
      id: 'discover_weekly',
      weekKey: currentWeek,
      titleZh: '每周新发现 · Discover Weekly',
      titleEn: 'Discover Weekly · Fresh Worship Finds',
      subtitleZh: '100% 你未听过的高神学分诗歌 · 融合全站歌单共现与经文向量近邻',
      subtitleEn: '100% unplayed songs rated ★ 7.6+ · Powered by playlist co-occurrence & Scripture similarity',
      tracks: discoverWeeklyTracks,
    },
    shelves: trackShelves,
    setlistFlow,
  };
}
