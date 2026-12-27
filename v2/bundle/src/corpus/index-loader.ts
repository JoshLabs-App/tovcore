/** CorpusEngine 第 2 层：热索引加载、增量合并、离线包（从 corpus.ts 原样拆出） */
import { normalizeSearchText } from '../../../shared/hash.ts';
import {
  parsePackHeader,
  TOVPACK_HEADER_FIXED,
} from '../../../shared/pack.ts';
import {
  type CatalogDeltaV2,
  type HotIndexV2,
  type SongRowTuple,
} from '../../../shared/protocol.ts';
import type { SongView } from './types.ts';
import { OFFLINE_IDB_NAME, DELTA_STORAGE_KEY } from './types.ts';
import { CorpusBase } from './base.ts';
import { canUseHotIndexIdb, readCachedHotIndex, writeCachedHotIndex } from './hot-index-cache.ts';

export class CorpusIndexLoader extends CorpusBase {
  async loadHotIndex(
    explicitUrl?: string,
    opts?: { onBackgroundUpdate?: () => void },
  ): Promise<void> {
    const t0 = performance.now();
    const url = explicitUrl || `${this.corpusBaseUrl}/hot-index.json`;
    const useIdb = !explicitUrl && canUseHotIndexIdb();

    if (useIdb) {
      const cached = await readCachedHotIndex(url);
      if (cached) {
        this.attachHotIndex(cached.data);
        this.loadElapsedMs = Math.round(performance.now() - t0);
        void this.restoreOfflinePackFromIdb();
        void (async () => {
          try {
            const headers = cached.etag ? { 'If-None-Match': cached.etag } : undefined;
            const res = await fetch(url, headers ? { headers } : undefined);
            if (res.status === 304 || !res.ok) return;
            const etag = res.headers.get('etag') || '';
            if (etag && cached.etag && etag === cached.etag) return;
            const fresh = (await res.json()) as HotIndexV2;
            if (!fresh || fresh.schemaVersion !== 2 || !Array.isArray(fresh.rows)) return;
            await writeCachedHotIndex(url, { etag, data: fresh });
            this.attachHotIndex(fresh);
            opts?.onBackgroundUpdate?.();
          } catch {}
        })();
        return;
      }
    }

    const res = await fetch(url);
    if (!res.ok) throw new Error(`加载曲库热索引失败 (${res.status})`);
    const etag = res.headers.get('etag') || '';
    const decoded = (await res.json()) as HotIndexV2;
    this.attachHotIndex(decoded);
    this.loadElapsedMs = Math.round(performance.now() - t0);
    if (useIdb) {
      void writeCachedHotIndex(url, { etag, data: decoded });
    }
    void this.restoreOfflinePackFromIdb();
  }

  attachHotIndex(decoded: HotIndexV2): void {
    this.index = decoded;
    this.byId.clear();
    this.byYoutubeId.clear();
    this.artistByName.clear();
    this.deltaSongDetails.clear();
    this.deltaVerses.clear();
    this.lastSearchCache = null;

    const tSearch = performance.now();
    const rows = decoded.rows;
    const artists = decoded.dicts.artists;
    const artistsEn = decoded.dicts.artistsEn;
    const channels = decoded.dicts.channels || [];
    this.searchKeys = new Array<string>(rows.length);
    this.searchKeysBuiltCount = 0;
    this.normArtistKeys = [];

    const hasPrecomputedChannels =
      Array.isArray(decoded.channelToArtistIdx) &&
      decoded.channelToArtistIdx.length === channels.length;

    const normArtists: Array<{ idx: number; norm: string; normEn: string }> = [];
    for (let a = 0; a < artists.length; a++) {
      const name = artists[a] || '';
      const nameEn = artistsEn[a] || '';
      if (name) this.artistByName.set(name, a);
      if (nameEn && !this.artistByName.has(nameEn)) this.artistByName.set(nameEn, a);
      if (!hasPrecomputedChannels) {
        const norm = name.length >= 2 ? normalizeSearchText(name) : '';
        const normEn = nameEn.length >= 3 ? normalizeSearchText(nameEn) : '';
        if (norm.length >= 2 || normEn.length >= 3) {
          normArtists.push({ idx: a, norm, normEn });
        }
      }
    }

    if (hasPrecomputedChannels) {
      this.channelToArtistIdx = Int32Array.from(decoded.channelToArtistIdx!);
    } else {
      this.channelToArtistIdx = new Int32Array(channels.length).fill(-1);
      for (let c = 0; c < channels.length; c++) {
        const chRaw = channels[c] || '';
        if (!chRaw) continue;
        const exactIdx = this.artistByName.get(chRaw);
        if (exactIdx !== undefined) {
          this.channelToArtistIdx[c] = exactIdx;
          continue;
        }
        const chNorm = normalizeSearchText(chRaw);
        let bestIdx = -1;
        let bestLen = 0;
        for (const cand of normArtists) {
          if (cand.norm.length >= 2 && chNorm.includes(cand.norm) && cand.norm.length > bestLen) {
            bestIdx = cand.idx;
            bestLen = cand.norm.length;
          } else if (cand.normEn.length >= 4 && chNorm.includes(cand.normEn) && cand.normEn.length > bestLen) {
            bestIdx = cand.idx;
            bestLen = cand.normEn.length;
          }
        }
        this.channelToArtistIdx[c] = bestIdx;
      }
    }

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      this.byId.set(r[0], i);
      if (r[7] && !this.byYoutubeId.has(r[7])) this.byYoutubeId.set(r[7], r[0]);
    }
    if (!decoded.added) decoded.added = {};
    this.deltaSongDetails.clear();
    try {
      if (typeof localStorage !== 'undefined') {
        const cachedDelta = localStorage.getItem(DELTA_STORAGE_KEY);
        if (cachedDelta) {
          this.mergeCatalogDelta(JSON.parse(cachedDelta) as CatalogDeltaV2);
        }
      }
    } catch {}
    this.searchBuildMs = Math.round(performance.now() - tSearch);
  }

  mergeCatalogDelta(delta: CatalogDeltaV2 | null | undefined): number {
    if (!this.index || !delta || delta.schemaVersion !== 2 || !Array.isArray(delta.rows)) {
      return 0;
    }
    const idx = this.index;
    if (!idx.added) idx.added = {};
    if (delta.added) {
      for (const [sid, day] of Object.entries(delta.added)) {
        if (day) idx.added[sid] = day;
      }
    }
    if (delta.aliases) {
      for (const [k, v] of Object.entries(delta.aliases)) {
        if (v) idx.aliases[k] = v;
      }
    }
    if (delta.details) {
      for (const [sid, det] of Object.entries(delta.details)) {
        if (det) this.deltaSongDetails.set(sid, det);
      }
    }
    if (delta.verses) {
      for (const [ref, v] of Object.entries(delta.verses)) {
        if (v) this.deltaVerses.set(ref, v);
      }
    }

    const dArtists = delta.dicts?.artists || [];
    const dArtistsEn = delta.dicts?.artistsEn || [];
    const dChannels = delta.dicts?.channels || [];
    let channelGrew = false;

    const mapArtist = (daIdx: number): number => {
      const name = dArtists[daIdx] || '未知音乐人';
      const nameEn = dArtistsEn[daIdx] || '';
      let aIdx = this.artistByName.get(name);
      if (aIdx === undefined) {
        aIdx = idx.dicts.artists.length;
        idx.dicts.artists.push(name);
        idx.dicts.artistsEn.push(nameEn);
        this.artistByName.set(name, aIdx);
        if (nameEn && !this.artistByName.has(nameEn)) this.artistByName.set(nameEn, aIdx);
      }
      return aIdx;
    };

    const mapChannel = (dcIdx: number, primaryAIdx: number): number => {
      if (dcIdx < 0) return -1;
      const chName = dChannels[dcIdx] || '';
      if (!chName) return -1;
      let cIdx = idx.dicts.channels.indexOf(chName);
      if (cIdx < 0) {
        cIdx = idx.dicts.channels.length;
        idx.dicts.channels.push(chName);
        const nextMap = new Int32Array(idx.dicts.channels.length);
        nextMap.set(this.channelToArtistIdx);
        nextMap[cIdx] = this.artistByName.get(chName) ?? primaryAIdx;
        this.channelToArtistIdx = nextMap;
        channelGrew = true;
      }
      return cIdx;
    };

    let changedCount = 0;
    for (const dr of delta.rows) {
      const sid = dr[0];
      if (!sid) continue;
      const aIdx = mapArtist(dr[3]);
      const cIdx = mapChannel(dr[8], aIdx);
      const remapped: SongRowTuple = [
        dr[0], dr[1], dr[2], aIdx, dr[4], dr[5], dr[6], dr[7], cIdx, dr[9] || [], dr[10] || [], dr[11] || '',
      ];
      const existingIdx = this.byId.get(sid);
      if (existingIdx === undefined) {
        const newIdx = idx.rows.length;
        idx.rows.push(remapped);
        this.byId.set(sid, newIdx);
        if (remapped[7] && !this.byYoutubeId.has(remapped[7])) {
          this.byYoutubeId.set(remapped[7], sid);
        }
        const artist = idx.dicts.artists[aIdx] || '';
        const artistEn = idx.dicts.artistsEn[aIdx] || '';
        if (this.searchKeysBuiltCount === newIdx) {
          this.searchKeys[newIdx] = normalizeSearchText(`${remapped[1]}${remapped[2]}${artist}${artistEn}${remapped[11]}`);
          this.searchKeysBuiltCount++;
        } else {
          this.searchKeys.length = idx.rows.length;
        }
        changedCount++;
      } else {
        const cur = idx.rows[existingIdx]!;
        if (cur[4] !== remapped[4] || cur[5] !== remapped[5]) {
          idx.rows[existingIdx] = remapped;
          changedCount++;
        }
      }
    }
    if (changedCount > 0) {
      this.lastSearchCache = null;
    }
    void channelGrew;
    return changedCount;
  }

  async fetchAndMergeCatalogDelta(): Promise<number> {
    if (!this.index) return 0;
    const urls = [`${this.corpusBaseUrl}/catalog-delta.json`];
    if (typeof location !== 'undefined' && location.hostname === 'tovcore.com') {
      urls.unshift('https://dl.tovcore.com/corpus/catalog-delta.json');
    }
    for (const url of urls) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 5000);
        const res = await fetch(url, { signal: ctrl.signal, cache: 'no-cache' });
        clearTimeout(timer);
        if (!res.ok) continue;
        const text = await res.text();
        if (!text || text.trim() === '{}') continue;
        const parsed = JSON.parse(text) as CatalogDeltaV2;
        if (parsed?.schemaVersion !== 2 || !Array.isArray(parsed.rows)) continue;
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(DELTA_STORAGE_KEY, text);
          }
        } catch {}
        return this.mergeCatalogDelta(parsed);
      } catch {
        continue;
      }
    }
    return 0;
  }

  getNewlyAddedSongs(opts: {
    ratedOnly?: boolean;
    skipIds?: ReadonlySet<string>;
    blockedArtists?: ReadonlySet<string>;
    limit?: number;
    maxPerArtist?: number;
  } = {}): SongView[] {
    if (!this.index) return [];
    const limit = opts.limit ?? 10;
    const maxPerArtist = opts.maxPerArtist ?? 2;
    const out: SongView[] = [];
    const seen = new Set<string>();

    if (!opts.ratedOnly) {
      const commCap = Math.min(2, limit);
      const seenCommWork = new Set<string>();
      for (const cs of this.getCommunitySongs({ limit: 30 })) {
        if (out.length >= commCap) break;
        if (!cs.playable || opts.skipIds?.has(cs.id) || this.isSongBlocked(cs, opts.blockedArtists)) continue;
        const wk = normalizeSearchText(`${cs.title}::${cs.artist}`);
        if (wk && seenCommWork.has(wk)) continue;
        if (wk) seenCommWork.add(wk);
        out.push(cs);
        seen.add(cs.id);
      }
    }

    const roundRobinArtists = (pool: SongView[]): SongView[] => {
      const buckets = new Map<string, SongView[]>();
      const sorted = [...pool].sort((a, b) => a.artist.localeCompare(b.artist) || b.id.localeCompare(a.id));
      for (const sv of sorted) {
        (buckets.get(sv.artist) ?? buckets.set(sv.artist, []).get(sv.artist)!).push(sv);
      }
      const queues = [...buckets.values()];
      const rr: SongView[] = [];
      for (let round = 0, moved = true; moved; round += 1) {
        moved = false;
        for (const q of queues) {
          if (round < q.length) { rr.push(q[round]!); moved = true; }
        }
      }
      return rr;
    };

    const addedMap = this.index.added || {};
    const byDate = new Map<string, SongView[]>();
    for (const [sid, dateStr] of Object.entries(addedMap)) {
      if (seen.has(sid) || opts.skipIds?.has(sid)) continue;
      const rowIdx = this.byId.get(sid);
      if (rowIdx === undefined) continue;
      const sv = this.materializeRow(rowIdx);
      if (!sv.playable || this.isSongBlocked(sv, opts.blockedArtists)) continue;
      if (opts.ratedOnly && (!sv.hasEval || sv.score == null)) continue;
      (byDate.get(dateStr) ?? byDate.set(dateStr, []).get(dateStr)!).push(sv);
    }

    const artistCounts = new Map<string, number>();
    for (const dateStr of [...byDate.keys()].sort((a, b) => b.localeCompare(a))) {
      if (out.length >= limit) break;
      const dayPool = byDate.get(dateStr)!;
      const zanmeiRR = roundRobinArtists(dayPool.filter((s) => !s.id.startsWith('yt-')));
      const chanRR = roundRobinArtists(dayPool.filter((s) => s.id.startsWith('yt-')));
      const maxLen = Math.max(zanmeiRR.length, chanRR.length);
      for (let i = 0; i < maxLen && out.length < limit; i += 1) {
        for (const cand of [zanmeiRR[i], chanRR[i]]) {
          if (!cand || out.length >= limit || seen.has(cand.id)) continue;
          const ac = artistCounts.get(cand.artist) || 0;
          if (maxPerArtist > 0 && ac >= maxPerArtist) continue;
          artistCounts.set(cand.artist, ac + 1);
          out.push(cand);
          seen.add(cand.id);
        }
      }
    }
    return out;
  }

  async mountPackBlob(blob: Blob, savedAtIso = new Date().toISOString()): Promise<void> {
    const maxHeaderBytes = TOVPACK_HEADER_FIXED + 1028 * 8;
    const headerSlice = new Uint8Array(await blob.slice(0, maxHeaderBytes).arrayBuffer());
    const dir = parsePackHeader(headerSlice);
    this.offlinePackBlob = blob;
    this.offlinePackDir = dir;
    this.offlineVersesCache = null;
    this.offlinePackBytes = blob.size;
    this.offlinePackSavedAt = savedAtIso;
    this.offlinePackReady = true;
  }

  async downloadAndInstallOfflinePack(
    packUrl = `${this.corpusBaseUrl}/tovcore-offline.pack`,
    expectedSha256?: string,
    onProgress?: (loadedBytes: number, totalBytes: number) => void,
  ): Promise<{ bytes: number; sha256: string }> {
    const res = await fetch(packUrl);
    if (!res.ok || !res.body) {
      throw new Error(`下载离线包失败 (HTTP ${res.status})`);
    }
    const total = Number(res.headers.get('content-length') || '0');
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        onProgress?.(received, total);
      }
    }

    const fullBytes = new Uint8Array(received);
    let pos = 0;
    for (const c of chunks) {
      fullBytes.set(c, pos);
      pos += c.byteLength;
    }

    const digest = await crypto.subtle.digest('SHA-256', fullBytes);
    const actualSha = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (expectedSha256 && actualSha.toLowerCase() !== expectedSha256.toLowerCase()) {
      throw new Error('离线包 SHA-256 校验不匹配，已拒绝落盘');
    }

    const blob = new Blob([fullBytes], { type: 'application/octet-stream' });
    const savedAt = new Date().toISOString();
    await this.mountPackBlob(blob, savedAt);
    await this.saveOfflinePackToIdb(blob, actualSha, savedAt);
    return { bytes: fullBytes.byteLength, sha256: actualSha };
  }

  async removeOfflinePack(): Promise<void> {
    this.offlinePackBlob = null;
    this.offlinePackDir = null;
    this.offlineVersesCache = null;
    this.offlinePackReady = false;
    this.offlinePackBytes = 0;
    this.offlinePackSavedAt = '';
    if (typeof indexedDB === 'undefined') return;
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(OFFLINE_IDB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  }

  private async saveOfflinePackToIdb(blob: Blob, sha256: string, savedAt: string): Promise<void> {
    if (typeof indexedDB === 'undefined') return;
    await new Promise<void>((resolve) => {
      try {
        const req = indexedDB.open(OFFLINE_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('pack')) {
            req.result.createObjectStore('pack');
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('pack', 'readwrite');
          tx.objectStore('pack').put({ blob, sha256, savedAt }, 'v2_main');
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => { db.close(); resolve(); };
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  private async restoreOfflinePackFromIdb(): Promise<void> {
    if (typeof indexedDB === 'undefined') return;
    await new Promise<void>((resolve) => {
      try {
        const req = indexedDB.open(OFFLINE_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('pack')) {
            req.result.createObjectStore('pack');
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('pack', 'readonly');
          const getReq = tx.objectStore('pack').get('v2_main');
          getReq.onsuccess = async () => {
            const val = getReq.result as { blob?: Blob; savedAt?: string } | undefined;
            db.close();
            if (val?.blob) {
              try {
                await this.mountPackBlob(val.blob, val.savedAt || '');
              } catch {}
            }
            resolve();
          };
          getReq.onerror = () => { db.close(); resolve(); };
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  // ==========================================================================
  // Query, Spotify Song Radio & Made-For-You Daily Mixes
  // ==========================================================================
}
