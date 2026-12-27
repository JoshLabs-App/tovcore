/**
 * TovCore V2 — Physically Isolated Per-Account Local Database + Idempotent Outbox + Taste Profile
 */
import type {
  ArtistPrefKind,
  PlaylistPlanV2,
  PlaylistRecordV2,
  ReactionKind,
  SyncOpPayloadMap,
  SyncOpType,
  SyncOpV2,
  UserSnapshotV2,
} from '../../shared/protocol.ts';
import type { WeightMap } from '../../shared/reco-rules.ts';

export const MAX_PLAYLIST_CAPACITY = 500;
export const MAX_RECENT_SONGS = 24;
export const MAX_RECENT_SEARCHES = 8;

export interface LocalAccountState {
  scopeId: string;
  serverSeq: number;
  reactions: Record<ReactionKind, Set<string>>;
  artistPrefs: Record<ArtistPrefKind, Set<string>>;
  playlists: Map<string, PlaylistRecordV2>;
  outbox: SyncOpV2[];
  recentSongIds: string[];
  recentSearches: string[];
  recoLong: WeightMap;
  recoSession: WeightMap;
  sessionUpdatedAt: number;
}

function randomUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface PersistedEnvelope {
  serverSeq: number;
  reactions: Record<ReactionKind, string[]>;
  artistPrefs?: Record<ArtistPrefKind, string[]>;
  playlists: Record<string, PlaylistRecordV2>;
  outbox: SyncOpV2[];
  recentSongIds: string[];
  recentSearches?: string[];
  recoLong?: WeightMap;
}

export class IsolatedAccountStore {
  private currentScope = 'guest';
  private dbHandle: IDBDatabase | null = null;
  private memoryFallback = new Map<string, PersistedEnvelope>();

  public state: LocalAccountState = this.emptyState('guest');

  private emptyState(scopeId: string): LocalAccountState {
    return {
      scopeId,
      serverSeq: 0,
      reactions: {
        favorite: new Set(),
        like: new Set(),
        more: new Set(),
        skip: new Set(),
      },
      artistPrefs: {
        less: new Set(),
        block: new Set(),
      },
      playlists: new Map(),
      outbox: [],
      recentSongIds: [],
      recentSearches: [],
      recoLong: {},
      recoSession: {},
      sessionUpdatedAt: Date.now(),
    };
  }

  private dbNameFor(scopeId: string): string {
    const safe = scopeId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return `tov_v2_db_${safe}`;
  }

  async mountScope(scopeId: string): Promise<LocalAccountState> {
    if (this.dbHandle) {
      try {
        this.dbHandle.close();
      } catch {}
      this.dbHandle = null;
    }
    this.currentScope = scopeId;
    this.state = this.emptyState(scopeId);

    const db = await this.openIdb(this.dbNameFor(scopeId));
    this.dbHandle = db;
    const saved = await this.readEnvelope(scopeId, db);
    if (saved) {
      this.hydrateFromEnvelope(scopeId, saved);
    }
    return this.state;
  }

  async destroyScope(scopeId: string): Promise<void> {
    if (this.currentScope === scopeId && this.dbHandle) {
      try {
        this.dbHandle.close();
      } catch {}
      this.dbHandle = null;
    }
    this.memoryFallback.delete(scopeId);
    if (typeof indexedDB !== 'undefined') {
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase(this.dbNameFor(scopeId));
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    }
    if (this.currentScope === scopeId) {
      await this.mountScope('guest');
    }
  }

  private hydrateFromEnvelope(scopeId: string, env: PersistedEnvelope): void {
    if (scopeId !== this.currentScope) return;
    const blockSet = new Set(env.artistPrefs?.block || []);
    const lessSet = new Set((env.artistPrefs?.less || []).filter((a) => !blockSet.has(a)));
    this.state = {
      scopeId,
      serverSeq: env.serverSeq || 0,
      reactions: {
        favorite: new Set(env.reactions?.favorite || []),
        like: new Set(env.reactions?.like || []),
        more: new Set(env.reactions?.more || []),
        skip: new Set(env.reactions?.skip || []),
      },
      artistPrefs: {
        less: lessSet,
        block: blockSet,
      },
      playlists: new Map(Object.entries(env.playlists || {})),
      outbox: Array.isArray(env.outbox) ? [...env.outbox] : [],
      recentSongIds: Array.isArray(env.recentSongIds) ? env.recentSongIds.slice(0, MAX_RECENT_SONGS) : [],
      recentSearches: Array.isArray(env.recentSearches) ? env.recentSearches.slice(0, MAX_RECENT_SEARCHES) : [],
      recoLong: env.recoLong ? { ...env.recoLong } : {},
      recoSession: {},
      sessionUpdatedAt: Date.now(),
    };
  }

  private serializeEnvelope(): PersistedEnvelope {
    const playlistsObj: Record<string, PlaylistRecordV2> = {};
    for (const [k, v] of this.state.playlists.entries()) {
      playlistsObj[k] = v;
    }
    return {
      serverSeq: this.state.serverSeq,
      reactions: {
        favorite: [...this.state.reactions.favorite],
        like: [...this.state.reactions.like],
        more: [...this.state.reactions.more],
        skip: [...this.state.reactions.skip],
      },
      artistPrefs: {
        less: [...this.state.artistPrefs.less],
        block: [...this.state.artistPrefs.block],
      },
      playlists: playlistsObj,
      outbox: this.state.outbox,
      recentSongIds: this.state.recentSongIds,
      recentSearches: this.state.recentSearches,
      recoLong: this.state.recoLong,
    };
  }

  async persist(): Promise<void> {
    const boundScope = this.currentScope;
    const boundDb = this.dbHandle;
    const snapshot = this.serializeEnvelope();
    this.memoryFallback.set(boundScope, snapshot);

    if (!boundDb || boundScope !== this.currentScope) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = boundDb.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(snapshot, 'envelope');
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  private openIdb(name: string): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 1200);
      try {
        const req = indexedDB.open(name, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('kv')) {
            db.createObjectStore('kv');
          }
        };
        req.onsuccess = () => {
          clearTimeout(timer);
          resolve(req.result);
        };
        req.onerror = () => {
          clearTimeout(timer);
          resolve(null);
        };
        req.onblocked = () => {
          clearTimeout(timer);
          resolve(null);
        };
      } catch {
        clearTimeout(timer);
        resolve(null);
      }
    });
  }

  private readEnvelope(scopeId: string, db: IDBDatabase | null): Promise<PersistedEnvelope | null> {
    if (!db) return Promise.resolve(this.memoryFallback.get(scopeId) ?? null);
    return new Promise((resolve) => {
      try {
        const tx = db.transaction('kv', 'readonly');
        const req = tx.objectStore('kv').get('envelope');
        req.onsuccess = () =>
          resolve((req.result as PersistedEnvelope | undefined) ?? this.memoryFallback.get(scopeId) ?? null);
        req.onerror = () => resolve(this.memoryFallback.get(scopeId) ?? null);
      } catch {
        resolve(this.memoryFallback.get(scopeId) ?? null);
      }
    });
  }

  // ==========================================================================
  // Spotify History, Search History & Taste Weight Persistence
  // ==========================================================================
  async recordRecentPlay(songId: string): Promise<void> {
    this.state.recentSongIds = [
      songId,
      ...this.state.recentSongIds.filter((id) => id !== songId),
    ].slice(0, MAX_RECENT_SONGS);
    await this.persist();
  }

  async clearRecentPlays(): Promise<void> {
    this.state.recentSongIds = [];
    await this.persist();
  }

  async recordRecentSearch(q: string): Promise<void> {
    const trimmed = q.trim();
    if (!trimmed) return;
    this.state.recentSearches = [
      trimmed,
      ...this.state.recentSearches.filter((x) => x.toLowerCase() !== trimmed.toLowerCase()),
    ].slice(0, MAX_RECENT_SEARCHES);
    await this.persist();
  }

  async clearRecentSearches(): Promise<void> {
    this.state.recentSearches = [];
    await this.persist();
  }

  async updateRecoWeights(long: WeightMap, session: WeightMap): Promise<void> {
    const now = Date.now();
    // SPEC §2: 30 minutes of inactivity starts a fresh session
    if (now - this.state.sessionUpdatedAt > 30 * 60 * 1000) {
      this.state.recoSession = {};
    } else {
      this.state.recoSession = session;
    }
    this.state.recoLong = long;
    this.state.sessionUpdatedAt = now;
    await this.persist();
  }

  // ==========================================================================
  // Optimistic Local Mutations + Idempotent Outbox Recording
  // ==========================================================================
  async setReaction(songId: string, kind: ReactionKind, active: boolean): Promise<boolean> {
    const set = this.state.reactions[kind];
    if (active) {
      set.add(songId);
      if (kind === 'more') this.state.reactions.skip.delete(songId);
      if (kind === 'skip') this.state.reactions.more.delete(songId);
    } else {
      set.delete(songId);
    }

    this.enqueue('reaction.set', { songId, kind, active });
    await this.persist();
    return active;
  }

  async toggleReaction(songId: string, kind: ReactionKind): Promise<boolean> {
    const nextActive = !this.state.reactions[kind].has(songId);
    return this.setReaction(songId, kind, nextActive);
  }

  async setArtistPref(artist: string, kind: ArtistPrefKind | 'none'): Promise<ArtistPrefKind | 'none'> {
    const clean = artist.trim();
    if (!clean) return 'none';

    const wasLess = this.state.artistPrefs.less.has(clean);
    const wasBlock = this.state.artistPrefs.block.has(clean);

    this.state.artistPrefs.less.delete(clean);
    this.state.artistPrefs.block.delete(clean);

    if (kind === 'less') {
      this.state.artistPrefs.less.add(clean);
      this.enqueue('artist.pref', { artist: clean, kind: 'less', active: true });
    } else if (kind === 'block') {
      this.state.artistPrefs.block.add(clean);
      this.enqueue('artist.pref', { artist: clean, kind: 'block', active: true });
    } else {
      if (wasLess) this.enqueue('artist.pref', { artist: clean, kind: 'less', active: false });
      if (wasBlock) this.enqueue('artist.pref', { artist: clean, kind: 'block', active: false });
    }

    await this.persist();
    return kind;
  }

  getArtistPref(artist: string): ArtistPrefKind | 'none' {
    if (!artist) return 'none';
    if (this.state.artistPrefs.block.has(artist)) return 'block';
    if (this.state.artistPrefs.less.has(artist)) return 'less';
    return 'none';
  }

  async createOrUpdatePlaylist(
    name: string,
    songIds: string[],
    playlistId?: string,
    plan?: PlaylistPlanV2,
  ): Promise<{ ok: boolean; playlist?: PlaylistRecordV2; omittedCount: number }> {
    const cleanName = name.trim().slice(0, 80) || '我的敬拜歌单';
    const uniqueIds = [...new Set(songIds)];
    const omittedCount = Math.max(0, uniqueIds.length - MAX_PLAYLIST_CAPACITY);
    const cappedIds = uniqueIds.slice(0, MAX_PLAYLIST_CAPACITY);
    const id = playlistId || `pl_${randomUuid().slice(0, 12)}`;
    const existing = this.state.playlists.get(id);
    const nextPlan = plan !== undefined ? plan : existing?.plan;

    const record: PlaylistRecordV2 = {
      playlistId: id,
      name: cleanName,
      songIds: cappedIds,
      isPublic: existing?.isPublic ?? false,
      publicCode: existing?.publicCode ?? null,
      deleted: false,
      updatedSeq: this.state.serverSeq,
      updatedAt: Date.now(),
      ...(nextPlan ? { plan: nextPlan } : {}),
    };
    this.state.playlists.set(id, record);
    this.enqueue('playlist.upsert', {
      playlistId: id,
      name: record.name,
      songIds: record.songIds,
      isPublic: record.isPublic,
      ...(nextPlan ? { plan: nextPlan } : {}),
    });
    await this.persist();
    return { ok: true, playlist: record, omittedCount };
  }

  async addSongToPlaylist(
    playlistId: string,
    songId: string,
    planPatch?: Partial<Pick<PlaylistPlanV2, 'videos' | 'ext'>>,
  ): Promise<{ ok: boolean; reason?: string }> {
    const pl = this.state.playlists.get(playlistId);
    if (!pl || pl.deleted) return { ok: false, reason: 'NOT_FOUND' };
    if (pl.songIds.includes(songId) && !planPatch) return { ok: true };
    if (!pl.songIds.includes(songId) && pl.songIds.length >= MAX_PLAYLIST_CAPACITY) {
      return { ok: false, reason: `歌单已满 ${MAX_PLAYLIST_CAPACITY} 首上限` };
    }
    let nextPlan = pl.plan;
    if (planPatch && (planPatch.videos || planPatch.ext)) {
      nextPlan = {
        ...(pl.plan ?? {}),
        ...(planPatch.videos ? { videos: { ...(pl.plan?.videos ?? {}), ...planPatch.videos } } : {}),
        ...(planPatch.ext ? { ext: { ...(pl.plan?.ext ?? {}), ...planPatch.ext } } : {}),
      };
    }
    const nextIds = pl.songIds.includes(songId) ? pl.songIds : [...pl.songIds, songId];
    await this.createOrUpdatePlaylist(pl.name, nextIds, pl.playlistId, nextPlan);
    return { ok: true };
  }

  async deletePlaylist(playlistId: string): Promise<void> {
    const existing = this.state.playlists.get(playlistId);
    if (!existing) return;
    this.state.playlists.set(playlistId, { ...existing, songIds: [], deleted: true, updatedAt: Date.now() });
    this.enqueue('playlist.delete', { playlistId });
    await this.persist();
  }

  async acknowledgeOutbox(appliedOpIds: ReadonlySet<string>): Promise<void> {
    if (!appliedOpIds.size) return;
    this.state.outbox = this.state.outbox.filter((op) => !appliedOpIds.has(op.opId));
    await this.persist();
  }

  private enqueue<K extends SyncOpType>(type: K, payload: SyncOpPayloadMap[K]): void {
    if (this.currentScope === 'guest') return;
    this.state.outbox.push({
      opId: `op_${randomUuid()}`,
      type,
      payload,
      clientCreatedAt: Date.now(),
    });
  }

  async applyServerSnapshot(expectedScope: string, snapshot: UserSnapshotV2): Promise<void> {
    if (this.currentScope !== expectedScope) return;
    this.state.serverSeq = snapshot.serverSeq;
    this.state.reactions = {
      favorite: new Set(snapshot.reactions.favorite || []),
      like: new Set(snapshot.reactions.like || []),
      more: new Set(snapshot.reactions.more || []),
      skip: new Set(snapshot.reactions.skip || []),
    };
    const snapBlocks = new Set(snapshot.artistPrefs?.block || []);
    this.state.artistPrefs = {
      block: snapBlocks,
      less: new Set((snapshot.artistPrefs?.less || []).filter((a) => !snapBlocks.has(a))),
    };
    this.state.playlists = new Map(Object.entries(snapshot.playlists || {}));

    for (const pending of this.state.outbox) {
      if (pending.type === 'reaction.set') {
        const p = pending.payload as SyncOpPayloadMap['reaction.set'];
        if (p.active) this.state.reactions[p.kind].add(p.songId);
        else this.state.reactions[p.kind].delete(p.songId);
      } else if (pending.type === 'artist.pref') {
        const p = pending.payload as SyncOpPayloadMap['artist.pref'];
        if (p.active) {
          this.state.artistPrefs.less.delete(p.artist);
          this.state.artistPrefs.block.delete(p.artist);
          this.state.artistPrefs[p.kind].add(p.artist);
        } else {
          this.state.artistPrefs[p.kind].delete(p.artist);
        }
      } else if (pending.type === 'playlist.upsert') {
        const p = pending.payload as SyncOpPayloadMap['playlist.upsert'];
        const prev = this.state.playlists.get(p.playlistId);
        this.state.playlists.set(p.playlistId, {
          playlistId: p.playlistId,
          name: p.name,
          songIds: p.songIds,
          isPublic: Boolean(p.isPublic),
          publicCode: prev?.publicCode ?? null,
          deleted: false,
          updatedSeq: this.state.serverSeq,
          updatedAt: pending.clientCreatedAt,
          ...(p.plan ? { plan: p.plan } : prev?.plan ? { plan: prev.plan } : {}),
        });
      } else if (pending.type === 'playlist.delete') {
        const p = pending.payload as SyncOpPayloadMap['playlist.delete'];
        const ex = this.state.playlists.get(p.playlistId);
        if (ex) this.state.playlists.set(p.playlistId, { ...ex, deleted: true, songIds: [] });
      }
    }
    await this.persist();
  }

}
