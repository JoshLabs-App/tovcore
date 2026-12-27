/** CorpusEngine 第 1 层：状态字段、歌曲查找 / 物化 / 查询、详情与歌词分片（从 corpus.ts 原样拆出） */
import { fnv1aShard, normalizeSearchText } from '../../../shared/hash.ts';
import {
  readBucketFromPackBlob,
  type PackDirectory,
} from '../../../shared/pack.ts';
import {
  SongFlags,
  type DetailShardFileV2,
  type PlaylistExtEntryV2,
  type HotIndexV2,
  type SongExtraMetaV2,
  type SongRowTuple,
  type TheologicalEvalV2,
  type VerseEntryV2,
} from '../../../shared/protocol.ts';
import type { CommunitySongRowV2 } from '../cloud-sync.ts';
import {
  tasteMultiplier,
} from '../../../shared/reco-rules.ts';
import type { SongView, StaticLyricShardEntry } from './types.ts';
import { ERA_CODES } from './types.ts';

export class CorpusBase {
  public index: HotIndexV2 | null = null;
  public loadElapsedMs = 0;
  public searchBuildMs = 0;
  public platform: 'web' | 'macos' | 'ios' | 'android' = 'web';

  public offlinePackReady = false;
  public offlinePackBytes = 0;
  public offlinePackSavedAt = '';
  protected offlinePackBlob: Blob | null = null;
  protected offlinePackDir: PackDirectory | null = null;
  protected offlineVersesCache: DetailShardFileV2['verses'] | null = null;

  protected byId = new Map<string, number>();
  protected byYoutubeId = new Map<string, string>();
  protected communityById = new Map<string, SongView>();
  protected communityList: SongView[] = [];
  protected communitySearchKeys: string[] = [];
  protected artistByName = new Map<string, number>();
  protected channelToArtistIdx = new Int32Array(0);
  protected searchKeys: string[] = [];
  protected searchKeysBuiltCount = 0;
  protected normArtistKeys: string[] = [];
  private idleSearchTimer: ReturnType<typeof setTimeout> | null = null;
  protected lastSearchCache: { filterSig: string; normQ: string; indices: number[] } | null = null;
  protected detailShardCache = new Map<number, Promise<DetailShardFileV2>>();
  protected deltaSongDetails = new Map<string, { eval?: TheologicalEvalV2; meta?: SongExtraMetaV2 }>();
  protected deltaVerses = new Map<string, VerseEntryV2>();
  protected failedLyricShards = new WeakSet<object>();
  protected lyricsShardCache = new Map<number, Promise<Record<string, StaticLyricShardEntry>>>();
  public cachedShardCount = 0;
  protected readonly corpusBaseUrl: string;
  protected readonly lyricsBaseUrl: string;

  constructor(
    corpusBaseUrl = '/corpus',
    lyricsBaseUrl = 'https://dl.tovcore.com/lyrics/v1',
  ) {
    this.corpusBaseUrl = corpusBaseUrl;
    this.lyricsBaseUrl = lyricsBaseUrl;
  }

  get iosYoutubeOnly(): boolean {
    return this.platform === 'ios';
  }

  findArtistIdxByName(artist: string): number {
    return this.artistByName.get(artist) ?? -1;
  }

  displayArtistName(canonicalArtist: string, lang: 'zh' | 'en'): string {
    const idx = this.artistByName.get(canonicalArtist);
    if (idx === undefined || !this.index) return canonicalArtist;
    if (lang === 'en' && this.index.dicts.artistsEn[idx]) {
      return this.index.dicts.artistsEn[idx]!;
    }
    return this.index.dicts.artists[idx] || canonicalArtist;
  }

  /** Returns canonical channel-owner artist if different from song's primary artist (D-361) */
  channelArtistOf(song: SongView): string {
    if (!this.index || !song.youtubeChannel) return '';
    const r = this.index.rows[song.rowIdx];
    const cIdx = r ? r[8] : -1;
    if (cIdx < 0 || cIdx >= this.channelToArtistIdx.length) return '';
    const aIdx = this.channelToArtistIdx[cIdx]!;
    if (aIdx < 0 || aIdx === song.artistIdx) return '';
    return this.index.dicts.artists[aIdx] || '';
  }

  isSongBlocked(song: SongView, blockedArtists?: ReadonlySet<string>): boolean {
    if (!blockedArtists || blockedArtists.size === 0) return false;
    if (song.artist && blockedArtists.has(song.artist)) return true;
    const chArtist = this.channelArtistOf(song);
    return Boolean(chArtist && blockedArtists.has(chArtist));
  }

  protected isRowArtistBlocked(r: SongRowTuple, blockedArtists?: ReadonlySet<string>): boolean {
    if (!blockedArtists || blockedArtists.size === 0 || !this.index) return false;
    const primary = this.index.dicts.artists[r[3]] || '';
    if (primary && blockedArtists.has(primary)) return true;
    const cIdx = r[8];
    if (cIdx >= 0 && cIdx < this.channelToArtistIdx.length) {
      const chAIdx = this.channelToArtistIdx[cIdx]!;
      if (chAIdx >= 0) {
        const chArtist = this.index.dicts.artists[chAIdx] || '';
        if (chArtist && blockedArtists.has(chArtist)) return true;
      }
    }
    return false;
  }

  // ==========================================================================
  // Feature Extraction for `reco-rules.ts` (`SPEC.md` §2)
  // ==========================================================================
  featuresOf(song: SongView): string[] {
    const out: string[] = [];
    if (song.artist) out.push(`artist:${song.artist}`);
    out.push(`lang:${song.lang === 'en' ? 'en' : 'zh'}`);
    if (song.styleCode) out.push(`style:${song.styleCode}`);
    const themesDict = this.index?.dicts.themes || [];
    for (const tIdx of song.themeIdxs) {
      const th = themesDict[tIdx];
      if (th) out.push(`theme:${th.code}`);
    }
    return out;
  }

  featureLabel(key: string | null, lang: 'zh' | 'en'): string {
    if (!key) return '';
    if (key.startsWith('artist:')) return key.slice(7);
    if (key.startsWith('lang:')) {
      const isEn = key.slice(5) === 'en';
      return lang === 'en' ? (isEn ? 'English' : 'Chinese') : isEn ? '英文' : '华语';
    }
    if (key.startsWith('style:')) {
      const code = key.slice(6);
      const st = this.index?.dicts.styles?.find((x) => x.code === code);
      return st ? (lang === 'en' ? st.en : st.zh) : code;
    }
    if (key.startsWith('theme:')) {
      const code = key.slice(6);
      const th = this.index?.dicts.themes.find((x) => x.code === code);
      return th ? (lang === 'en' ? th.en : th.zh) : code;
    }
    return key;
  }

  // ==========================================================================
  // One-Click Offline Dictionary Pack (`TOVPACK2` Blob in IndexedDB)
  // ==========================================================================
  resolveId(rawId: string): string {
    if (!this.index) return rawId;
    return this.index.aliases[rawId] ?? rawId;
  }

  findSongIdByYoutubeId(vid: string): string | null {
    return this.byYoutubeId.get(vid) ?? null;
  }

  setCommunitySongs(rows: readonly CommunitySongRowV2[]): void {
    this.communityById.clear();
    this.communityList = [];
    this.communitySearchKeys = [];
    // iOS App Store compliance (5.2.3 & 1.2): keep iOS strictly on curated catalog + official YouTube embeds
    if (this.iosYoutubeOnly) return;
    for (const r of rows) {
      if (r.status !== 'active' || Number(r.report_count ?? 0) >= 3) continue;
      if (r.canonical_song_id && this.byId.has(r.canonical_song_id)) continue;
      const ytId = r.yt_id || (r.song_id.startsWith('yt:') ? r.song_id.slice(3) : '');
      const extUrl = r.audio_url || undefined;
      const sv: SongView = {
        rowIdx: -1,
        id: r.song_id,
        title: r.title,
        titleEn: '',
        artist: r.artist || '外部收录',
        artistEn: r.artist || 'External',
        artistIdx: -1,
        score: null,
        lang: r.lang === 'en' ? 'en' : 'zh',
        tempo: '',
        styleCode: '',
        focusCode: '',
        eraCode: '',
        hasEval: false,
        isBethel: false,
        isBibleText: false,
        audioId: '',
        youtubeId: ytId,
        youtubeChannel: r.artist || '',
        playable: Boolean(ytId || extUrl),
        themeIdxs: [],
        bookIdxs: [],
        externalAudioUrl: extUrl,
        isCommunity: true,
        communityKind: r.kind,
        lyricsText: r.lyrics || undefined,
      };
      this.communityById.set(r.song_id, sv);
      this.communityList.push(sv);
      this.communitySearchKeys.push(normalizeSearchText(`${sv.title}${sv.artist}`));
    }
  }

  getCommunitySongs(opts?: { lang?: 'all' | 'zh' | 'en'; limit?: number }): SongView[] {
    const lang = opts?.lang ?? 'all';
    const lim = opts?.limit ?? 60;
    const out: SongView[] = [];
    for (const s of this.communityList) {
      if (lang === 'en' && s.lang !== 'en') continue;
      if (lang === 'zh' && s.lang === 'en') continue;
      out.push(s);
      if (out.length >= lim) break;
    }
    return out;
  }

  materializeExtEntry(songId: string, entry: PlaylistExtEntryV2): SongView {
    const ytId = entry.v || (songId.startsWith('yt:') ? songId.slice(3) : '');
    const extUrl = this.iosYoutubeOnly ? undefined : entry.u || undefined;
    return {
      rowIdx: -1,
      id: songId,
      title: entry.t || songId,
      titleEn: '',
      artist: entry.a || '外部曲目',
      artistEn: entry.a || 'External',
      artistIdx: -1,
      score: null,
      lang: /[一-鿿]/.test(`${entry.t}${entry.a || ''}`) ? 'zh' : 'en',
      tempo: '',
      styleCode: '',
      focusCode: '',
      eraCode: '',
      hasEval: false,
      isBethel: false,
      isBibleText: false,
      audioId: '',
      youtubeId: ytId,
      youtubeChannel: entry.a || '',
      playable: Boolean(ytId || extUrl),
      themeIdxs: [],
      bookIdxs: [],
      externalAudioUrl: extUrl,
      isCommunity: true,
      communityKind: entry.k === 'upload' ? 'upload' : entry.k === 'audio' ? 'audio_url' : 'youtube',
      lyricsText: entry.lyr || (entry as { l?: string }).l || undefined,
    };
  }

  getSongById(rawId: string, extMap?: Record<string, PlaylistExtEntryV2>): SongView | null {
    if (this.index) {
      const canonical = this.resolveId(rawId);
      const idx = this.byId.get(canonical);
      if (idx !== undefined) return this.materializeRow(idx);
    }
    const cs = this.communityById.get(rawId);
    if (cs) return cs;
    const extEntry = extMap?.[rawId];
    if (extEntry) return this.materializeExtEntry(rawId, extEntry);
    if (rawId.startsWith('yt:') && rawId.length === 14) {
      return this.materializeExtEntry(rawId, { t: rawId, v: rawId.slice(3), k: 'yt' });
    }
    return null;
  }

  materializeRow(rowIdx: number): SongView {
    const idx = this.index!;
    const r: SongRowTuple = idx.rows[rowIdx]!;
    const flags = r[5];
    const langBits = flags & SongFlags.LANG_MASK;
    const lang = langBits === 1 ? 'en' : langBits === 2 ? 'ko' : langBits === 3 ? 'ja' : 'zh';
    const tempo = flags & SongFlags.TEMPO_FAST ? 'f' : flags & SongFlags.TEMPO_SLOW ? 's' : '';
    const isBethel = Boolean(flags & SongFlags.IS_BETHEL);
    const blocked = isBethel && !idx.bethelPlay;
    const audioId = blocked || this.iosYoutubeOnly ? '' : r[6];
    const youtubeId = blocked ? '' : r[7];

    const styleVal = (flags >>> SongFlags.STYLE_SHIFT) & SongFlags.STYLE_MASK;
    const styleCode = styleVal > 0 ? idx.dicts.styles?.[styleVal - 1]?.code || '' : '';
    const focusVal = (flags >>> SongFlags.FOCUS_SHIFT) & SongFlags.FOCUS_MASK;
    const focusCode = focusVal > 0 ? idx.dicts.focus?.[focusVal - 1]?.code || '' : '';
    const eraVal = (flags >>> SongFlags.ERA_SHIFT) & SongFlags.ERA_MASK;
    const eraCode = ERA_CODES[eraVal] || '';

    return {
      rowIdx,
      id: r[0],
      title: r[1],
      titleEn: r[2],
      artist: idx.dicts.artists[r[3]] || '',
      artistEn: idx.dicts.artistsEn[r[3]] || '',
      artistIdx: r[3],
      score: r[4] >= 0 ? r[4] / 10 : null,
      lang,
      tempo,
      styleCode,
      focusCode,
      eraCode,
      hasEval: Boolean(flags & SongFlags.HAS_EVAL),
      isBethel,
      isBibleText: Boolean(flags & SongFlags.BIBLE_TEXT),
      audioId,
      youtubeId,
      youtubeChannel: r[8] >= 0 ? idx.dicts.channels[r[8]] || '' : '',
      playable: Boolean(audioId || youtubeId),
      themeIdxs: r[9],
      bookIdxs: r[10],
      ...(idx.added?.[r[0]] ? { added: idx.added[r[0]] } : {}),
    };
  }

  protected ensureNormArtistKeys(): string[] {
    if (!this.index) return [];
    const artists = this.index.dicts.artists;
    const artistsEn = this.index.dicts.artistsEn;
    if (this.normArtistKeys.length < artists.length) {
      for (let a = this.normArtistKeys.length; a < artists.length; a++) {
        this.normArtistKeys[a] = normalizeSearchText(`${artists[a] || ''}${artistsEn[a] || ''}`);
      }
    }
    return this.normArtistKeys;
  }

  ensureSearchKeys(): void {
    if (!this.index) return;
    const rows = this.index.rows;
    if (this.searchKeysBuiltCount >= rows.length) return;
    const t0 = performance.now();
    const artistKeys = this.ensureNormArtistKeys();
    if (this.searchKeys.length < rows.length) {
      this.searchKeys.length = rows.length;
    }
    for (let i = this.searchKeysBuiltCount; i < rows.length; i++) {
      const r = rows[i]!;
      this.searchKeys[i] = normalizeSearchText(r[11] ? `${r[1]}${r[2]}${r[11]}` : `${r[1]}${r[2]}`) + (artistKeys[r[3]] || '');
    }
    this.searchKeysBuiltCount = rows.length;
    this.searchBuildMs += Math.round(performance.now() - t0);
  }

  scheduleIdleSearchKeysBuild(): void {
    if (!this.index) return;
    if (this.searchKeysBuiltCount >= this.index.rows.length || this.idleSearchTimer !== null) return;
    const step = () => {
      this.idleSearchTimer = null;
      if (!this.index) return;
      const rows = this.index.rows;
      if (this.searchKeysBuiltCount >= rows.length) return;
      const t0 = performance.now();
      const artistKeys = this.ensureNormArtistKeys();
      if (this.searchKeys.length < rows.length) {
        this.searchKeys.length = rows.length;
      }
      const end = Math.min(rows.length, this.searchKeysBuiltCount + 4000);
      for (let i = this.searchKeysBuiltCount; i < end; i++) {
        const r = rows[i]!;
        this.searchKeys[i] = normalizeSearchText(r[11] ? `${r[1]}${r[2]}${r[11]}` : `${r[1]}${r[2]}`) + (artistKeys[r[3]] || '');
      }
      this.searchKeysBuiltCount = end;
      this.searchBuildMs += Math.round(performance.now() - t0);
      if (end < rows.length) {
        this.scheduleIdleSearchKeysBuild();
      }
    };
    if (typeof requestIdleCallback === 'function') {
      this.idleSearchTimer = setTimeout(() => {
        requestIdleCallback(() => step(), { timeout: 120 });
      }, 0);
    } else {
      this.idleSearchTimer = setTimeout(step, 16);
    }
  }

  protected takeStratifiedSample(matchedIndices: number[], limit: number): number[] {
    if (!this.index || matchedIndices.length <= limit) return matchedIndices;
    const rows = this.index.rows;
    const highTier: number[] = [];
    const broadTier: number[] = [];
    for (const idx of matchedIndices) {
      if (rows[idx]![4] >= 86) highTier.push(idx);
      else broadTier.push(idx);
    }
    const takeStride = (arr: number[], count: number): number[] => {
      if (count <= 0 || arr.length === 0) return [];
      if (arr.length <= count) return [...arr];
      const out: number[] = [];
      const step = arr.length / count;
      const offset = Math.random() * step;
      for (let k = 0; k < count; k++) {
        out.push(arr[Math.min(arr.length - 1, Math.floor(offset + k * step))]!);
      }
      return out;
    };
    const highQuota = Math.min(highTier.length, Math.round(limit * 0.4));
    const pickedHigh = takeStride(highTier, highQuota);
    const pickedBroad = takeStride(broadTier, limit - pickedHigh.length);
    const chosen = [...pickedHigh, ...pickedBroad];
    if (chosen.length < limit && highTier.length > pickedHigh.length) {
      const used = new Set(chosen);
      const extra = takeStride(
        highTier.filter((x) => !used.has(x)),
        limit - chosen.length,
      );
      chosen.push(...extra);
    }
    return chosen;
  }

  querySongs(opts: {
    q?: string;
    lang?: 'all' | 'zh' | 'en';
    tempo?: 'all' | 'f' | 's';
    minScore?: number;
    playableOnly?: boolean;
    bibleTextOnly?: boolean;
    artistIdx?: number | null;
    themeIdx?: number | null;
    bookIdx?: number | null;
    skipIds?: Set<string>;
    blockedArtists?: ReadonlySet<string>;
    /** 只要这些歌号（按调性找歌用） */
    onlyIds?: ReadonlySet<string>;
    limit?: number;
    samplePool?: boolean;
  }): { items: SongView[]; totalMatched: number; elapsedMs: number } {
    const t0 = performance.now();
    if (!this.index) return { items: [], totalMatched: 0, elapsedMs: 0 };

    const normQ = opts.q ? normalizeSearchText(opts.q) : '';
    if (normQ) this.ensureSearchKeys();
    const minScoreDeci = opts.minScore != null && opts.minScore > 0 ? Math.round(opts.minScore * 10) : -1;
    const limit = opts.limit ?? 80;
    const rows = this.index.rows;
    const bethelPlay = this.index.bethelPlay;
    const ytOnly = this.iosYoutubeOnly;

    const canUsePrefixCache =
      Boolean(normQ) &&
      !opts.skipIds?.size &&
      !opts.onlyIds &&
      !opts.blockedArtists?.size;
    const filterSig = canUsePrefixCache
      ? `${opts.lang ?? 'all'}|${opts.tempo ?? 'all'}|${minScoreDeci}|${opts.playableOnly ? 1 : 0}|${opts.bibleTextOnly ? 1 : 0}|${opts.artistIdx ?? ''}|${opts.themeIdx ?? ''}|${opts.bookIdx ?? ''}|${ytOnly ? 1 : 0}|${bethelPlay ? 1 : 0}|${rows.length}`
      : '';
    const candidateIndices =
      canUsePrefixCache &&
      this.lastSearchCache &&
      this.lastSearchCache.filterSig === filterSig &&
      normQ.startsWith(this.lastSearchCache.normQ)
        ? this.lastSearchCache.indices
        : null;

    const matchedIndices: number[] = [];
    let totalMatched = 0;

    if (candidateIndices) {
      for (let k = 0; k < candidateIndices.length; k++) {
        const i = candidateIndices[k]!;
        if (!this.searchKeys[i]!.includes(normQ)) continue;
        totalMatched++;
        matchedIndices.push(i);
      }
    } else {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i]!;
        const flags = r[5];

        if (opts.skipIds?.has(r[0])) continue;
        if (opts.onlyIds && !opts.onlyIds.has(r[0])) continue;
        if (this.isRowArtistBlocked(r, opts.blockedArtists)) continue;
        if (opts.bibleTextOnly && !(flags & SongFlags.BIBLE_TEXT)) continue;

        if (opts.playableOnly) {
          if ((flags & SongFlags.IS_BETHEL) && !bethelPlay) continue;
          const canPlay = ytOnly ? Boolean(r[7]) : Boolean(r[6] || r[7]);
          if (!canPlay) continue;
        }

        if (minScoreDeci >= 0 && r[4] < minScoreDeci) continue;

        if (opts.lang && opts.lang !== 'all') {
          const langBits = flags & SongFlags.LANG_MASK;
          if (opts.lang === 'en' && langBits !== SongFlags.LANG_EN) continue;
          if (opts.lang === 'zh' && langBits === SongFlags.LANG_EN) continue;
        }

        if (opts.tempo === 'f' && !(flags & SongFlags.TEMPO_FAST)) continue;
        if (opts.tempo === 's' && !(flags & SongFlags.TEMPO_SLOW)) continue;

        if (opts.artistIdx != null && r[3] !== opts.artistIdx) continue;
        if (opts.themeIdx != null && !r[9].includes(opts.themeIdx)) continue;
        if (opts.bookIdx != null && !r[10].includes(opts.bookIdx)) continue;

        if (normQ && !this.searchKeys[i]!.includes(normQ)) continue;

        totalMatched++;
        matchedIndices.push(i);
      }
    }

    if (canUsePrefixCache) {
      this.lastSearchCache = { filterSig, normQ, indices: matchedIndices };
    }

    let chosenIndices: number[];
    if (
      opts.samplePool &&
      !normQ &&
      opts.artistIdx == null &&
      opts.themeIdx == null &&
      opts.bookIdx == null &&
      matchedIndices.length > limit
    ) {
      chosenIndices = this.takeStratifiedSample(matchedIndices, limit);
    } else {
      matchedIndices.sort((a, b) => {
        const ra = rows[a]!;
        const rb = rows[b]!;
        if (normQ) {
          const aStarts = this.searchKeys[a]!.startsWith(normQ) ? 1 : 0;
          const bStarts = this.searchKeys[b]!.startsWith(normQ) ? 1 : 0;
          if (aStarts !== bStarts) return bStarts - aStarts;
        }
        const playA = (ytOnly ? ra[7] : ra[6] || ra[7]) ? 1 : 0;
        const playB = (ytOnly ? rb[7] : rb[6] || rb[7]) ? 1 : 0;
        if (playA !== playB) return playB - playA;
        return rb[4] - ra[4];
      });
      chosenIndices = matchedIndices.slice(0, limit);
    }

    const items = chosenIndices.map((idx) => this.materializeRow(idx));
    if (normQ && !opts.onlyIds && minScoreDeci < 0 && opts.artistIdx == null && opts.themeIdx == null && opts.bookIdx == null && !opts.bibleTextOnly) {
      const seen = new Set(items.map((x) => x.id));
      for (let i = 0; i < this.communityList.length; i++) {
        const cs = this.communityList[i]!;
        if (seen.has(cs.id) || opts.skipIds?.has(cs.id)) continue;
        if (opts.lang && opts.lang !== 'all') {
          if (opts.lang === 'en' && cs.lang !== 'en') continue;
          if (opts.lang === 'zh' && cs.lang === 'en') continue;
        }
        if (opts.playableOnly && !cs.playable) continue;
        if (!this.communitySearchKeys[i]!.includes(normQ)) continue;
        totalMatched++;
        if (items.length < limit) items.push(cs);
      }
    }
    return {
      items,
      totalMatched,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  /**
   * Spotify-Style "Go to Song Radio" (`开启单曲相似电台`)
   * Scans all 42,832 songs in < 2ms, enforcing TovCore theological admission (>= 7.0 + non-Bethel),
   * scoring multi-feature similarity (shared themes, style, focus, tempo, language, era) * tasteMultiplier,
   * and enforcing artist diversity (<= 3 songs per artist) so the station feels genuinely curated.
   */
  private buildDeltaShardFallback(canonical: string, bucket: number, inlineDelta: { eval?: TheologicalEvalV2; meta?: SongExtraMetaV2 }): DetailShardFileV2 {
    const verses: Record<string, VerseEntryV2> = {};
    for (const ref of [...(inlineDelta.meta?.scripture || []), ...(inlineDelta.eval?.scriptureRefs || [])]) {
      const v = this.deltaVerses.get(ref);
      if (v) verses[ref] = v;
    }
    return { shard: bucket, songs: { [canonical]: inlineDelta }, verses };
  }

  async loadSongDetailShard(songId: string): Promise<DetailShardFileV2> {
    const canonical = this.resolveId(songId);
    const bucket = fnv1aShard(canonical);
    const inlineDelta = this.deltaSongDetails.get(canonical);
    const rowIdx = this.byId.get(canonical);
    const rowHasEval = rowIdx !== undefined && this.index ? Boolean(this.index.rows[rowIdx]![5] & SongFlags.HAS_EVAL) : false;
    if (inlineDelta && (!rowHasEval || Boolean(inlineDelta.eval))) {
      return this.buildDeltaShardFallback(canonical, bucket, inlineDelta);
    }

    let offlineDoc: DetailShardFileV2 | null = null;
    if (this.offlinePackReady && this.offlinePackBlob && this.offlinePackDir) {
      try {
        offlineDoc = await readBucketFromPackBlob(this.offlinePackBlob, this.offlinePackDir, bucket);
      } catch {
        offlineDoc = null; // 离线包读不出这一片（残缺 / 与曲库不是同一批）：当没有，走在线分片
      }
    }
    // 离线包里有这首歌就直接用；包比曲库旧、后来新增的歌不在包里时，不能返回空详情，要接着走在线分片（真断网才退回包里的结果）
    if (offlineDoc && this.offlinePackBlob && this.offlinePackDir && offlineDoc.songs?.[canonical]) {
      const shardDoc = offlineDoc;
      const songData = shardDoc.songs[canonical];
      if (songData && this.offlinePackDir.bucketCount > 1024) {
        const neededRefs = new Set([
          ...(songData.meta?.scripture || []),
          ...(songData.eval?.scriptureRefs || []),
        ]);
        if (neededRefs.size > 0) {
          if (!this.offlineVersesCache) {
            this.offlineVersesCache = (await readBucketFromPackBlob(
              this.offlinePackBlob,
              this.offlinePackDir,
              1024,
            )) as unknown as DetailShardFileV2['verses'];
          }
          for (const ref of neededRefs) {
            if (this.offlineVersesCache[ref]) {
              shardDoc.verses[ref] = this.offlineVersesCache[ref]!;
            }
          }
        }
      }
      return shardDoc;
    }

    let p = this.detailShardCache.get(bucket);
    if (!p) {
      p = fetch(`${this.corpusBaseUrl}/shards/${bucket}.json`).then(async (res) => {
        if (!res.ok) throw new Error(`加载评鉴分片 #${bucket} 失败 (${res.status})`);
        this.cachedShardCount = this.detailShardCache.size;
        return (await res.json()) as DetailShardFileV2;
      });
      p.catch(() => this.detailShardCache.delete(bucket));
      this.detailShardCache.set(bucket, p);
      if (this.detailShardCache.size > 48) {
        const oldest = this.detailShardCache.keys().next().value;
        if (oldest !== undefined) this.detailShardCache.delete(oldest);
      }
      this.cachedShardCount = this.detailShardCache.size;
    }
    let shardDoc: DetailShardFileV2;
    try {
      shardDoc = await p;
    } catch (err) {
      if (offlineDoc) return offlineDoc; // 断网且离线包里没有这首：给包里的结果，别抛错
      throw err;
    }
    const songData = shardDoc.songs?.[canonical];
    if (songData) {
      const neededRefs = [
        ...(songData.meta?.bibleText?.refs || []),
        ...(songData.meta?.scripture || []),
        ...(songData.eval?.scriptureRefs || []),
      ].filter(Boolean);
      if (neededRefs.length > 0 && neededRefs.some((r) => !shardDoc.verses?.[r])) {
        if (!this.offlineVersesCache) {
          try {
            const vRes = await fetch(`${this.corpusBaseUrl}/shards/1024.json`);
            if (vRes.ok) {
              this.offlineVersesCache = (await vRes.json()) as DetailShardFileV2['verses'];
            }
          } catch {}
        }
        if (this.offlineVersesCache) {
          shardDoc.verses = shardDoc.verses || {};
          for (const ref of neededRefs) {
            if (this.offlineVersesCache[ref]) {
              shardDoc.verses[ref] = this.offlineVersesCache[ref]!;
            }
          }
        }
      }
    }
    return shardDoc;
  }

  /** 取 lyrics/v1/ 下的 JSON（歌词检索索引用）；失败抛错。原生壳取不到时会回 {}，由调用方当失败处理。 */
  async lyricsFetchJson(path: string, timeoutMs = 10000): Promise<unknown> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.lyricsBaseUrl}/${path}`, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`lyrics HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async loadStaticLyrics(songId: string, timeoutMs = 3500): Promise<StaticLyricShardEntry> {
    const canonical = this.resolveId(songId);
    const bucket = fnv1aShard(canonical);
    let p = this.lyricsShardCache.get(bucket);
    if (!p) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      p = fetch(`${this.lyricsBaseUrl}/s/${bucket}.json`, { signal: ctrl.signal })
        .then(async (res) => {
          clearTimeout(timer);
          if (res.status === 404) return {};
          if (!res.ok) throw new Error(`lyrics HTTP ${res.status}`);
          return (await res.json()) as Record<string, StaticLyricShardEntry>;
        })
        .catch(() => {
          clearTimeout(timer);
          this.lyricsShardCache.delete(bucket);
          // 标记「网络没取到」（超时 / 断网 / 服务器错），和 404「这首本来就没歌词」区分开，调用方才知道要不要重试
          const failed: Record<string, StaticLyricShardEntry> = {};
          this.failedLyricShards.add(failed);
          return failed;
        });
      this.lyricsShardCache.set(bucket, p);
      if (this.lyricsShardCache.size > 32) {
        const oldest = this.lyricsShardCache.keys().next().value;
        if (oldest !== undefined) this.lyricsShardCache.delete(oldest);
      }
    }
    const map = await p;
    if (this.failedLyricShards.has(map)) return { fetchFailed: true };
    return map[canonical] ?? {};
  }
}
