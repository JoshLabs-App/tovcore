/**
 * TovCore V2 — Columnar Corpus + Spotify Daily Mixes + 1ms Song Radio + TOVPACK2 Offline Pack
 *
 * Combines Spotify's effortless discovery (Daily Mixes, Discover Weekly, Go to Song Radio)
 * with TovCore's non-negotiable theological floor (>= 7.0 admission, D-428 Bethel block, D-119 iOS guard)
 * and deterministic `reco-rules.ts` taste engine.
 */
import {
  SongFlags,
} from '../../shared/protocol.ts';
import {
  EXPLICIT,
  isArtistSuppressedFromExplore,
  tasteMultiplier,
  type WeightMap,
} from '../../shared/reco-rules.ts';
import { CorpusIndexLoader } from './corpus/index-loader.ts';
import type { SongView, WorshipMixCard, FeedRadioPrefs, FeedPoolCounts } from './corpus/types.ts';

export type { SongView, WorshipMixCard, FeedRadioPrefs, FeedPoolCounts, StaticLyricShardEntry } from './corpus/types.ts';

export class CorpusEngine extends CorpusIndexLoader {
  buildSongRadio(
    seed: SongView,
    weights: WeightMap,
    skipIds: Set<string>,
    size = 30,
    artistFilter?: {
      blockedArtists?: ReadonlySet<string>;
      lessArtists?: ReadonlySet<string>;
      omitSeed?: boolean;
    },
  ): SongView[] {
    if (!this.index) return artistFilter?.omitSeed ? [] : [seed];
    const rows = this.index.rows;
    const bethelPlay = this.index.bethelPlay;
    const ytOnly = this.iosYoutubeOnly;
    const blocked = artistFilter?.blockedArtists;
    const less = artistFilter?.lessArtists;

    const seedThemes = new Set(seed.themeIdxs);
    const seedBooks = new Set(seed.bookIdxs);
    const seedLangBit =
      seed.lang === 'en'
        ? SongFlags.LANG_EN
        : seed.lang === 'ko'
          ? SongFlags.LANG_KO
          : seed.lang === 'ja'
            ? SongFlags.LANG_JA
            : SongFlags.LANG_ZH;

    const candidates: Array<{ rowIdx: number; sim: number }> = [];
    const fallbackPool: Array<{ rowIdx: number; sim: number }> = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      if (r[0] === seed.id || skipIds.has(r[0])) continue;
      if (this.isRowArtistBlocked(r, blocked)) continue;
      const flags = r[5];
      if ((flags & SongFlags.IS_BETHEL) && !bethelPlay) continue;
      const canPlay = ytOnly ? Boolean(r[7]) : Boolean(r[6] || r[7]);
      if (!canPlay) continue;
      // SPEC §1.2: Theological floor >= 7.0 gates admission into recommendation!
      if (r[4] < 70) continue;

      let sim = 0;
      if ((flags & SongFlags.LANG_MASK) === seedLangBit) sim += 2.2;
      if (r[3] === seed.artistIdx) sim += 1.6;

      for (const th of r[9]) {
        if (seedThemes.has(th)) sim += 2.8;
      }
      for (const bk of r[10]) {
        if (seedBooks.has(bk)) sim += 1.5;
      }

      const stVal = (flags >>> SongFlags.STYLE_SHIFT) & SongFlags.STYLE_MASK;
      const stCode = stVal > 0 ? this.index.dicts.styles?.[stVal - 1]?.code || '' : '';
      if (seed.styleCode && stCode === seed.styleCode) sim += 2.0;

      const fcVal = (flags >>> SongFlags.FOCUS_SHIFT) & SongFlags.FOCUS_MASK;
      const fcCode = fcVal > 0 ? this.index.dicts.focus?.[fcVal - 1]?.code || '' : '';
      if (seed.focusCode && fcCode === seed.focusCode) sim += 1.2;

      const tempo = flags & SongFlags.TEMPO_FAST ? 'f' : flags & SongFlags.TEMPO_SLOW ? 's' : '';
      if (seed.tempo && tempo === seed.tempo) sim += 1.3;

      // Add subtle theological quality tie-breaker so sparse-tag seeds still build a rich 30-song station
      sim += (r[4] - 70) * 0.04;

      if (sim >= 2.2) {
        candidates.push({ rowIdx: i, sim });
      } else if (sim >= 0.8 && fallbackPool.length < 180) {
        fallbackPool.push({ rowIdx: i, sim });
      }
    }

    if (candidates.length < size * 2) {
      candidates.push(...fallbackPool);
    }

    candidates.sort((a, b) => b.sim - a.sim);

    // Pre-cap per-artist admissions (max 5/artist) so prolific artists never monopolize the 250-candidate window
    const diverseCandidates: Array<{ rowIdx: number; sim: number }> = [];
    const preArtistCounts = new Map<number, number>();
    for (const c of candidates) {
      const aIdx = rows[c.rowIdx]![3];
      const cnt = preArtistCounts.get(aIdx) || 0;
      if (cnt >= 5) continue;
      preArtistCounts.set(aIdx, cnt + 1);
      diverseCandidates.push(c);
      if (diverseCandidates.length >= 250) break;
    }

    // Apply `reco-rules.ts` tasteMultiplier on top 250 diverse candidates + enforce artist diversity (max 3/artist, max 1 if downweighted)
    const topPool = diverseCandidates.map((c) => {
      const sv = this.materializeRow(c.rowIdx);
      const chArtist = this.channelArtistOf(sv);
      const feats = chArtist ? [...this.featuresOf(sv), `artist:${chArtist}`] : this.featuresOf(sv);
      const mult = tasteMultiplier(feats, weights, less);
      const jitter = 0.92 + Math.random() * 0.16;
      return { sv, finalScore: c.sim * mult * jitter };
    });
    topPool.sort((a, b) => b.finalScore - a.finalScore);

    const includeSeed = !artistFilter?.omitSeed && !this.isSongBlocked(seed, blocked);
    const out: SongView[] = includeSeed ? [seed] : [];
    const artistCounts = new Map<number, number>(includeSeed ? [[seed.artistIdx, 1]] : []);
    for (const item of topPool) {
      if (out.length >= size) break;
      const cnt = artistCounts.get(item.sv.artistIdx) || 0;
      const isDownweighted =
        Boolean(less?.has(item.sv.artist)) || (weights[`artist:${item.sv.artist}`] ?? 0) < -0.15;
      if (cnt >= (isDownweighted ? 1 : 3)) continue;
      artistCounts.set(item.sv.artistIdx, cnt + 1);
      out.push(item.sv);
    }
    return out;
  }

  /**
   * Weighted Taste Sampling over a Theological-Gated Pool (`SPEC.md` §1-§3)
   */
  private sampleTastePool(
    pool: SongView[],
    weights: WeightMap,
    moreIds: Set<string>,
    likedArtists: Set<string>,
    size: number,
    isExplore = false,
    lessArtists?: ReadonlySet<string>,
    extra?: {
      recentIds?: ReadonlySet<string>;
      suppressArtistIdxs?: ReadonlySet<number>;
    },
  ): SongView[] {
    // Leak #2 Guard: Unheard Exploration slots never surface downweighted / repeatedly skipped artists!
    const sourcePool = isExplore
      ? pool.filter((s) => {
          if (isArtistSuppressedFromExplore(s.artist, weights, lessArtists)) return false;
          const ch = this.channelArtistOf(s);
          return !ch || !isArtistSuppressedFromExplore(ch, weights, lessArtists);
        })
      : pool;

    const scored = sourcePool.map((s) => {
      const chArtist = this.channelArtistOf(s);
      const feats = chArtist ? [...this.featuresOf(s), `artist:${chArtist}`] : this.featuresOf(s);
      const m = tasteMultiplier(feats, weights, lessArtists);
      const isSuppressedArtist = Boolean(extra?.suppressArtistIdxs?.has(s.artistIdx));
      const isLess =
        isSuppressedArtist ||
        Boolean(lessArtists?.has(s.artist)) ||
        Boolean(chArtist && lessArtists?.has(chArtist));
      const explicitBoost = moreIds.has(s.id)
        ? EXPLICIT.more_song!
        : !isLess && (weights[`artist:${s.artist}`] ?? 0) >= 0 && likedArtists.has(s.artist)
          ? EXPLICIT.liked_artist!
          : 1;
      const recentDamp = !moreIds.has(s.id) && extra?.recentIds?.has(s.id) ? 0.25 : 1;
      const suppressDamp = isSuppressedArtist ? 0.18 : 1;
      const jitter = 0.72 + Math.random() * 0.56;
      return {
        s: isExplore ? { ...s, explorePick: true } : s,
        w: m * explicitBoost * recentDamp * suppressDamp * jitter,
        isLess,
      };
    });
    scored.sort((a, b) => b.w - a.w);

    const out: SongView[] = [];
    const artistCount = new Map<number, number>();
    for (const item of scored) {
      if (out.length >= size) break;
      const c = artistCount.get(item.s.artistIdx) || 0;
      const negCap = item.isLess || (weights[`artist:${item.s.artist}`] ?? 0) < -0.15 ? 1 : 3;
      if (c >= negCap) continue;
      artistCount.set(item.s.artistIdx, c + 1);
      out.push(item.s);
    }
    return out;
  }

  /**
   * Spotify-Style "Made For You" Daily Worship Mixes
   */
  buildDailyMixes(opts: {
    weights: WeightMap;
    favIds: Set<string>;
    moreIds: Set<string>;
    skipIds: Set<string>;
    blockedArtists?: ReadonlySet<string>;
    lessArtists?: ReadonlySet<string>;
    recentIds: string[];
  }): WorshipMixCard[] {
    // Only explicit favorites / More-Like-This boost artist affinity (never auto-boost recentIds into an echo chamber!)
    const likedArtists = new Set<string>();
    for (const id of [...opts.favIds, ...opts.moreIds]) {
      const s = this.getSongById(id);
      if (s?.artist && !opts.blockedArtists?.has(s.artist) && !opts.lessArtists?.has(s.artist)) {
        likedArtists.add(s.artist);
      }
    }
    const recentSet = new Set(opts.recentIds.slice(0, 60));
    const heardSet = new Set([...opts.favIds, ...opts.recentIds, ...opts.skipIds]);

    const zhIdx: number[] = [];
    const enIdx: number[] = [];
    const bibleIdx: number[] = [];
    const fastIdx: number[] = [];
    const slowIdx: number[] = [];
    const exploreIdx: number[] = [];

    if (this.index) {
      const rows = this.index.rows;
      const bethelPlay = this.index.bethelPlay;
      const ytOnly = this.iosYoutubeOnly;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i]!;
        const flags = r[5];
        if ((flags & SongFlags.IS_BETHEL) && !bethelPlay) continue;
        const canPlay = ytOnly ? Boolean(r[7]) : Boolean(r[6] || r[7]);
        if (!canPlay) continue;

        const sid = r[0];
        const score = r[4];
        const skipBase = opts.skipIds.has(sid);
        if (skipBase && heardSet.has(sid)) continue;
        if (this.isRowArtistBlocked(r, opts.blockedArtists)) continue;

        if (!skipBase) {
          const langBits = flags & SongFlags.LANG_MASK;
          if (score >= 78 && langBits !== SongFlags.LANG_EN) zhIdx.push(i);
          if (score >= 78 && langBits === SongFlags.LANG_EN) enIdx.push(i);
          if (score >= 72 && (flags & SongFlags.BIBLE_TEXT)) bibleIdx.push(i);
          if (score >= 75 && (flags & SongFlags.TEMPO_FAST)) fastIdx.push(i);
          if (score >= 78 && (flags & SongFlags.TEMPO_SLOW)) slowIdx.push(i);
        }
        if (score >= 82 && !heardSet.has(sid)) {
          exploreIdx.push(i);
        }
      }
    }

    const materializeSample = (indices: number[], cap: number) =>
      this.takeStratifiedSample(indices, cap).map((idx) => this.materializeRow(idx));

    const zhPool = materializeSample(zhIdx, 280);
    const enPool = materializeSample(enIdx, 280);
    const biblePool = materializeSample(bibleIdx, 220);
    const fastPool = materializeSample(fastIdx, 220);
    const slowPool = materializeSample(slowIdx, 240);
    const explorePool = materializeSample(exploreIdx, 300);

    const mixes: WorshipMixCard[] = [
      {
        id: 'mix_zh_deep',
        badge: 'DAILY MIX 01',
        titleZh: '华语深邃敬拜',
        titleEn: 'Chinese Deep Worship',
        subtitleZh: '神学 ≥ 7.8 · 按你的收听口味实时加权',
        subtitleEn: 'Score ≥ 7.8 · Personalized by your taste',
        lane: '',
        songs: this.sampleTastePool(zhPool, opts.weights, opts.moreIds, likedArtists, 25, false, opts.lessArtists, { recentIds: recentSet }),
      },
      {
        id: 'mix_en_gospel',
        badge: 'DAILY MIX 02',
        titleZh: '现代英文纯正圣诗',
        titleEn: 'Modern English Hymns',
        subtitleZh: 'CityAlight · Getty · 当代福音敬拜',
        subtitleEn: 'CityAlight · Getty · Gospel-centered',
        lane: '',
        songs: this.sampleTastePool(enPool, opts.weights, opts.moreIds, likedArtists, 25, false, opts.lessArtists, { recentIds: recentSet }),
      },
      {
        id: 'mix_scripture',
        badge: 'DAILY MIX 03',
        titleZh: '逐字经文诗歌',
        titleEn: 'Verbatim Scripture Songs',
        subtitleZh: '直接传唱诗篇与先知书原文（D-214）',
        subtitleEn: 'Psalms & Scripture sung word-for-word',
        lane: '',
        songs: this.sampleTastePool(biblePool, opts.weights, opts.moreIds, likedArtists, 25, false, opts.lessArtists, { recentIds: recentSet }),
      },
      {
        id: 'mix_upbeat',
        badge: 'DAILY MIX 04',
        titleZh: '主日开场欢庆颂赞',
        titleEn: 'Sunday Upbeat Praise',
        subtitleZh: '快歌路线 · 适合堂会开场与团契欢唱',
        subtitleEn: 'Upbeat praise for congregational opening',
        lane: 'f',
        songs: this.sampleTastePool(fastPool, opts.weights, opts.moreIds, likedArtists, 25, false, opts.lessArtists, { recentIds: recentSet }),
      },
      {
        id: 'mix_contemplative',
        badge: 'DAILY MIX 05',
        titleZh: '安静默想与内室祷告',
        titleEn: 'Quiet Prayer & Contemplation',
        subtitleZh: '慢歌路线 · 仰望神的属性与十架恩典',
        subtitleEn: 'Slow contemplative songs fixed on God',
        lane: 's',
        songs: this.sampleTastePool(slowPool, opts.weights, opts.moreIds, likedArtists, 25, false, opts.lessArtists, { recentIds: recentSet }),
      },
      {
        id: 'mix_discover',
        badge: 'DISCOVER WEEKLY',
        titleZh: '高分未听宝藏探索',
        titleEn: 'High-Score Unheard Gems',
        subtitleZh: '神学 ≥ 8.2 · 过滤已听记录，每周发现新歌',
        subtitleEn: 'Score ≥ 8.2 · Fresh gems outside your history',
        lane: '',
        isExplore: true,
        songs: this.sampleTastePool(explorePool, opts.weights, opts.moreIds, likedArtists, 25, true, opts.lessArtists),
      },
    ];

    return mixes.filter((m) => m.songs.length > 0);
  }

  buildRadioQueue(opts: {
    lang: 'all' | 'zh' | 'en';
    tempo: 'all' | 'f' | 's';
    minScore: number;
    moreIds: Set<string>;
    skipIds: Set<string>;
    blockedArtists?: ReadonlySet<string>;
    lessArtists?: ReadonlySet<string>;
    weights?: WeightMap;
    size?: number;
  }): SongView[] {
    const pool = this.querySongs({
      lang: opts.lang,
      tempo: opts.tempo,
      minScore: opts.minScore,
      playableOnly: true,
      skipIds: opts.skipIds,
      blockedArtists: opts.blockedArtists,
      limit: 400,
    }).items;
    return this.sampleTastePool(pool, opts.weights || {}, opts.moreIds, new Set(), opts.size ?? 25, false, opts.lessArtists);
  }

  /**
   * V1 `ImmersiveRadio` / `RadioDefine` Live Pool Counter & Custom Stream Queue Builder (< 2ms over 42,832 rows!)
   */
  inspectAndSampleFeed(opts: {
    prefs: FeedRadioPrefs;
    favIds: Set<string>;
    playlistSongIds: Set<string>;
    moreIds: Set<string>;
    skipIds: Set<string>;
    excludeIds?: ReadonlySet<string>;
    suppressArtistIdxs?: ReadonlySet<number>;
    blockedArtists?: ReadonlySet<string>;
    lessArtists?: ReadonlySet<string>;
    weights: WeightMap;
    sampleSize?: number;
  }): { counts: FeedPoolCounts; queue: SongView[] } {
    const counts: FeedPoolCounts = {
      matched: 0,
      video: 0,
      audio: 0,
      slow: 0,
      fast: 0,
      zh: 0,
      en: 0,
      ko: 0,
      ja: 0,
      theo7: 0,
      theo8: 0,
      theo9: 0,
      theoAny: 0,
    };
    if (!this.index) return { counts, queue: [] };

    const { prefs } = opts;
    const rows = this.index.rows;
    const focusDict = this.index.dicts.focus || [];
    const bethelPlay = this.index.bethelPlay;
    const ytOnly = this.iosYoutubeOnly;
    const minScoreDeci = prefs.minTheo > 0 ? Math.round(prefs.minTheo * 10) : -1;
    const mergedBlocked =
      opts.blockedArtists && opts.blockedArtists.size > 0
        ? prefs.blockedArtists.size > 0
          ? new Set([...prefs.blockedArtists, ...opts.blockedArtists])
          : opts.blockedArtists
        : prefs.blockedArtists;

    const allMatchedRowIdxs: number[] = [];
    const unseenRowIdxs: number[] = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      const id = r[0];
      const flags = r[5];

      if (opts.skipIds.has(id)) continue;
      if ((flags & SongFlags.IS_BETHEL) && !bethelPlay) continue;
      if (this.isRowArtistBlocked(r, mergedBlocked)) continue;

      if (prefs.station === 'saved' && !opts.favIds.has(id)) continue;
      if (prefs.station === 'playlists' && !opts.playlistSongIds.has(id)) continue;
      if (prefs.station === 'mine' && prefs.skipSaved && opts.favIds.has(id)) continue;

      const hasAudio = !ytOnly && Boolean(r[6]);
      const hasVideo = Boolean(r[7]);
      if (!hasAudio && !hasVideo) continue;

      const srcOk = (prefs.allowAudio && hasAudio) || (prefs.allowVideo && hasVideo);
      const langBits = flags & SongFlags.LANG_MASK;
      const langCode: 'zh' | 'en' | 'ko' | 'ja' =
        langBits === SongFlags.LANG_EN
          ? 'en'
          : langBits === SongFlags.LANG_KO
            ? 'ko'
            : langBits === SongFlags.LANG_JA
              ? 'ja'
              : 'zh';
      const langOk = prefs.langs.size === 0 || prefs.langs.has(langCode);

      const isFast = Boolean(flags & SongFlags.TEMPO_FAST);
      const isSlow = Boolean(flags & SongFlags.TEMPO_SLOW);
      // Both slow & fast selected = balanced (includes untagged tempo songs too, matching V1 D-370 / O-273!)
      const tempoOk =
        (prefs.slow && prefs.fast) ||
        (prefs.slow && isSlow) ||
        (prefs.fast && isFast);

      // D-465: In V1 Radio, minTheo >= 7 allows rated >= 7.0 (or unrated when minTheo === 0)
      const theoOk = minScoreDeci <= 0 || r[4] >= minScoreDeci;

      if (langOk && tempoOk && theoOk) {
        if (hasVideo) counts.video++;
        if (hasAudio) counts.audio++;
      }
      if (srcOk && tempoOk && theoOk) {
        if (langCode === 'zh') counts.zh++;
        else if (langCode === 'en') counts.en++;
        else if (langCode === 'ko') counts.ko++;
        else counts.ja++;
      }
      if (srcOk && langOk && theoOk) {
        if (isSlow) counts.slow++;
        if (isFast) counts.fast++;
      }
      if (srcOk && langOk && tempoOk) {
        counts.theoAny++;
        if (r[4] >= 70) counts.theo7++;
        if (r[4] >= 80) counts.theo8++;
        if (r[4] >= 90) counts.theo9++;
      }

      if (!srcOk || !langOk || !tempoOk || !theoOk) continue;

      if (prefs.focus.size > 0) {
        const fcVal = (flags >>> SongFlags.FOCUS_SHIFT) & SongFlags.FOCUS_MASK;
        const fcCode = fcVal > 0 ? focusDict[fcVal - 1]?.code || '' : '';
        if (!fcCode || !prefs.focus.has(fcCode)) {
          // Soft/hard filter: skip if focus is explicitly selected and doesn't match
          continue;
        }
      }

      counts.matched++;
      allMatchedRowIdxs.push(i);
      if (!opts.excludeIds?.has(id)) {
        unseenRowIdxs.push(i);
      }
    }

    const wantSize = opts.sampleSize ?? 32;
    if (wantSize <= 0 || allMatchedRowIdxs.length === 0) {
      return { counts, queue: [] };
    }

    const candidateRowIdxs =
      unseenRowIdxs.length >= Math.min(6, wantSize) || unseenRowIdxs.length === allMatchedRowIdxs.length
        ? unseenRowIdxs
        : [...unseenRowIdxs, ...allMatchedRowIdxs.filter((idx) => opts.excludeIds?.has(rows[idx]![0]))];

    // Reservoir / stride sample up to 360 rows if pool is huge, then run full tasteMultiplier + artist diversity
    let sampledIdxs = candidateRowIdxs;
    if (candidateRowIdxs.length > 360) {
      sampledIdxs = [];
      const step = candidateRowIdxs.length / 360;
      const offset = Math.random() * step;
      for (let k = 0; k < 360; k++) {
        const pick = candidateRowIdxs[Math.min(candidateRowIdxs.length - 1, Math.floor(offset + k * step))]!;
        sampledIdxs.push(pick);
      }
    }

    const likedArtists = new Set<string>();
    for (const fid of [...opts.favIds, ...opts.moreIds].slice(0, 24)) {
      const sv = this.getSongById(fid);
      if (sv?.artist && !mergedBlocked.has(sv.artist) && !opts.lessArtists?.has(sv.artist)) {
        likedArtists.add(sv.artist);
      }
    }

    const poolViews = sampledIdxs.map((idx) => this.materializeRow(idx));
    const queue = this.sampleTastePool(
      poolViews,
      opts.weights,
      opts.moreIds,
      likedArtists,
      wantSize,
      false,
      opts.lessArtists,
      { suppressArtistIdxs: opts.suppressArtistIdxs },
    );
    return { counts, queue };
  }

}
