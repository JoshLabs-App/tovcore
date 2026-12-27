import { SEEK_LEAD_SEC, type GroupSongSnapshotItem } from '../lib/group-sync-client.ts';

const LYRICS_SHARD_BASE = 'https://dl.tovcore.com/lyrics/v1/s/';

export interface YtPlayerLike {
  loadVideoById(vid: string, startSeconds?: number): void;
  cueVideoById(vid: string, startSeconds?: number): void;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  getCurrentTime(): number;
  getPlayerState(): number;
}

interface StaticLyricPlainRow {
  kind?: string;
  lang?: string;
  body?: string;
}

interface StaticLyricTimedRow {
  lang?: string;
  lrc?: string;
  trans?: string | null;
  zanmei_id?: number | string | null;
  youtube?: string | null;
}

interface StaticLyricShardEntry {
  l?: StaticLyricPlainRow[];
  t?: StaticLyricTimedRow[];
}

export interface ResolvedTrackLyrics {
  rawText: string;
  transText: string;
  plainTransText: string;
}

function fnvShard1024(songId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < songId.length; i++) {
    h = Math.imul(h ^ songId.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h % 1024;
}

const shardCache = new Map<number, Promise<Record<string, StaticLyricShardEntry>>>();
function fetchLyricsShard(bucket: number): Promise<Record<string, StaticLyricShardEntry>> {
  const existing = shardCache.get(bucket);
  if (existing) return existing;
  const p = fetch(`${LYRICS_SHARD_BASE}${bucket}.json`)
    .then(async (res) => {
      if (!res.ok) return {};
      return (await res.json()) as Record<string, StaticLyricShardEntry>;
    })
    .catch(() => {
      shardCache.delete(bucket);
      return {};
    });
  shardCache.set(bucket, p);
  if (shardCache.size > 32) {
    const oldest = shardCache.keys().next().value;
    if (oldest !== undefined) shardCache.delete(oldest);
  }
  return p;
}

const resolvedLyricCache = new Map<string, ResolvedTrackLyrics>();

export async function fetchTrackBilingualLyrics(
  track: GroupSongSnapshotItem,
  opts?: { sourceKind?: 'youtube' | 'mp3' | 'none'; vid?: string },
): Promise<ResolvedTrackLyrics> {
  if (track.lyr && track.lyr.trim()) {
    return { rawText: track.lyr, transText: '', plainTransText: '' };
  }
  if (track.id.startsWith('u:')) {
    return { rawText: '', transText: '', plainTransText: '' };
  }

  const activeVid = (opts?.vid || track.vid || (track.id.startsWith('yt:') ? track.id.slice(3) : '')).trim();
  const isYt = opts?.sourceKind === 'youtube' || Boolean(activeVid && opts?.sourceKind !== 'mp3');
  const cacheKey = `${track.id}|${isYt ? `yt:${activeVid}` : `mp3:${track.audioId || ''}`}`;
  const cached = resolvedLyricCache.get(cacheKey);
  if (cached) return cached;

  const candidateIds: string[] = [];
  if (!track.id.startsWith('yt:')) candidateIds.push(track.id);
  if (activeVid) {
    const ytCatalogId = `yt-${activeVid}`;
    if (!candidateIds.includes(ytCatalogId)) candidateIds.push(ytCatalogId);
  }

  for (const sid of candidateIds) {
    const shardMap = await fetchLyricsShard(fnvShard1024(sid));
    const hit = shardMap[sid];
    if (!hit) continue;

    const timedRows = (hit.t ?? []).filter((r) => Boolean(r.lrc && r.lrc.trim()));
    let pickedTimed: StaticLyricTimedRow | undefined;
    if (isYt) {
      pickedTimed =
        (activeVid ? timedRows.find((r) => r.youtube === activeVid) : undefined) ||
        timedRows.find((r) => Boolean(r.trans && r.trans.trim())) ||
        timedRows[0];
    } else {
      pickedTimed =
        (track.audioId
          ? timedRows.find((r) => !r.youtube && String(r.zanmei_id ?? '') === String(track.audioId))
          : undefined) ||
        timedRows.find((r) => !r.youtube && Boolean(r.trans && r.trans.trim())) ||
        timedRows.find((r) => !r.youtube) ||
        timedRows[0];
    }

    if (pickedTimed?.lrc) {
      const out: ResolvedTrackLyrics = {
        rawText: pickedTimed.lrc.trim(),
        transText: (pickedTimed.trans || '').trim(),
        plainTransText: '',
      };
      resolvedLyricCache.set(cacheKey, out);
      return out;
    }

    const plainRows = (hit.l ?? []).filter((r) => Boolean(r.body && r.body.trim()));
    if (plainRows.length > 0) {
      const origEntry = plainRows.find((r) => r.kind === 'original') || plainRows[0]!;
      const origBody = (origEntry.body || '').trim();
      const origIsZh = (origEntry.lang || '').startsWith('zh') || /[\u3400-\u9fff]/.test(origBody);
      const transEntry = origIsZh
        ? undefined
        : plainRows.find(
            (r) => r !== origEntry && r.kind === 'translation' && (r.lang || '').startsWith('zh'),
          ) ||
          plainRows.find(
            (r) => r !== origEntry && r.kind === 'translation' && /[\u3400-\u9fff]/.test(r.body || ''),
          );
      const out: ResolvedTrackLyrics = {
        rawText: origBody,
        transText: '',
        plainTransText: (transEntry?.body || '').trim(),
      };
      resolvedLyricCache.set(cacheKey, out);
      return out;
    }
  }

  const empty: ResolvedTrackLyrics = { rawText: '', transText: '', plainTransText: '' };
  resolvedLyricCache.set(cacheKey, empty);
  return empty;
}

export async function fetchTrackLyrics(track: GroupSongSnapshotItem): Promise<string> {
  const res = await fetchTrackBilingualLyrics(track);
  return res.rawText;
}

export function resolveAudioStreamUrls(track: GroupSongSnapshotItem): string[] {
  if (track.audioUrl) return [track.audioUrl];
  const aid = track.audioId || (/^\d+$/.test(track.id) ? track.id : '');
  if (!aid) return [];
  return [`https://play.izanm.org/song/p/${aid}.mp3`, `https://play.j53.net/song/p/${aid}.mp3`];
}

let ytApiPromise: Promise<void> | null = null;
export function loadYoutubeIframeApi(): Promise<void> {
  const w = window as unknown as { YT?: { Player?: unknown }; onYouTubeIframeAPIReady?: () => void };
  if (w.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    document.head.appendChild(s);
    setTimeout(resolve, 6000);
  });
  return ytApiPromise;
}

export class GroupMemberMediaEngine {
  private ytPlayer: YtPlayerLike | null = null;
  private ytReady = false;
  private ytBooting = false;
  private loadedVid = '';
  private pendingInitialSync = false;
  private audioEl: HTMLAudioElement | null = null;
  private loadedAudioTrackId = '';
  private audioFallbackIdx = 0;

  private readonly hooks: {
    isUserUnmuted: () => boolean;
    getTargetPosNow: () => number;
    isHostPlaying: () => boolean;
    onYtPlaying: () => void;
    onAutoplayBlocked: () => void;
    isPracticeMode?: () => boolean;
    onTrackEnded?: () => void;
  };

  constructor(hooks: {
    isUserUnmuted: () => boolean;
    getTargetPosNow: () => number;
    isHostPlaying: () => boolean;
    onYtPlaying: () => void;
    onAutoplayBlocked: () => void;
    isPracticeMode?: () => boolean;
    onTrackEnded?: () => void;
  }) {
    this.hooks = hooks;
  }

  enforceMuteRule(): void {
    if (!this.hooks.isUserUnmuted() && this.ytPlayer && this.ytReady) {
      try {
        this.ytPlayer.mute();
      } catch {}
    }
  }

  isYtReadyFor(vid: string): boolean {
    return Boolean(this.ytReady && this.ytPlayer && this.loadedVid === vid);
  }

  getYtState(): number {
    return this.ytReady && this.ytPlayer ? this.ytPlayer.getPlayerState() : -1;
  }

  getYtCurrentTime(): number {
    return this.ytReady && this.ytPlayer ? this.ytPlayer.getCurrentTime() || 0 : 0;
  }

  getAudioCurrentTime(): number {
    return this.audioEl ? this.audioEl.currentTime || 0 : 0;
  }

  getAudioDuration(): number {
    return this.audioEl && Number.isFinite(this.audioEl.duration) ? this.audioEl.duration : 0;
  }

  isAudioPlaying(): boolean {
    return Boolean(this.audioEl && !this.audioEl.paused);
  }

  seekYt(sec: number): void {
    if (this.ytReady && this.ytPlayer) {
      this.enforceMuteRule();
      this.ytPlayer.seekTo(Math.max(0, sec), true);
    }
  }

  playYt(): void {
    if (this.ytReady && this.ytPlayer) {
      this.enforceMuteRule();
      this.ytPlayer.playVideo();
    }
  }

  pauseYt(): void {
    if (this.ytReady && this.ytPlayer) {
      try {
        this.ytPlayer.pauseVideo();
      } catch {}
    }
  }

  setUnmuted(unmuted: boolean): void {
    if (unmuted) {
      if (this.ytReady && this.ytPlayer) {
        try {
          this.ytPlayer.unMute();
        } catch {}
      }
    } else {
      this.enforceMuteRule();
      this.teardownAudio();
    }
  }

  async ensureYt(vid: string, startSec: number, shouldPlay: boolean, onReadySync: () => void): Promise<void> {
    if (this.ytPlayer) {
      if (!this.ytReady) return;
      this.enforceMuteRule();
      if (this.loadedVid !== vid) {
        this.loadedVid = vid;
        this.pendingInitialSync = true;
        if (shouldPlay) this.ytPlayer.loadVideoById(vid, Math.max(0, startSec));
        else this.ytPlayer.cueVideoById(vid, Math.max(0, startSec));
        this.enforceMuteRule();
      } else {
        const st = this.ytPlayer.getPlayerState();
        if (shouldPlay && st !== 1 && st !== 3) {
          this.ytPlayer.playVideo();
        } else if (!shouldPlay && (st === 1 || st === 3)) {
          this.ytPlayer.pauseVideo();
        }
      }
      return;
    }

    if (this.ytBooting) return;
    this.ytBooting = true;
    this.loadedVid = vid;
    await loadYoutubeIframeApi();
    this.ytBooting = false;

    const w = window as unknown as {
      YT?: { Player?: new (el: string | HTMLElement, opts: Record<string, unknown>) => YtPlayerLike };
    };
    if (!w.YT?.Player || this.ytPlayer) return;

    const freshStart = Math.max(0, Math.floor(this.hooks.getTargetPosNow() || startSec));
    const wantPlayNow = this.hooks.isHostPlaying();
    this.pendingInitialSync = true;
    this.ytPlayer = new w.YT.Player('gm-yt-slot', {
      host: 'https://www.youtube-nocookie.com',
      videoId: this.loadedVid,
      playerVars: {
        autoplay: wantPlayNow ? 1 : 0,
        mute: 1,
        playsinline: 1,
        controls: 0,
        disablekb: 1,
        rel: 0,
        modestbranding: 1,
        fs: 0,
        cc_load_policy: 0,
        iv_load_policy: 3,
        start: freshStart,
        origin: location.origin,
      },
      events: {
        onReady: () => {
          this.ytReady = true;
          this.enforceMuteRule();
          if (this.hooks.isUserUnmuted()) {
            try {
              this.ytPlayer?.unMute();
            } catch {}
          }
          onReadySync();
        },
        onStateChange: (ev: { data: number }) => {
          if (ev.data === 0) {
            this.hooks.onTrackEnded?.();
            return;
          }
          if (ev.data === 1) {
            this.enforceMuteRule();
            if (this.hooks.isPracticeMode?.()) {
              this.pendingInitialSync = false;
              this.hooks.onYtPlaying();
              return;
            }
            const targetNow = this.hooks.getTargetPosNow();
            if (!this.hooks.isHostPlaying()) {
              try {
                this.ytPlayer?.pauseVideo();
                this.ytPlayer?.seekTo(targetNow, true);
              } catch {}
              return;
            }
            const cur = this.getYtCurrentTime();
            if (this.pendingInitialSync || Math.abs(cur - targetNow) > 1.3) {
              this.pendingInitialSync = false;
              try {
                this.ytPlayer?.seekTo(targetNow + SEEK_LEAD_SEC, true);
              } catch {}
            }
            this.hooks.onYtPlaying();
          }
        },
      },
    });
  }

  teardownAudio(): void {
    if (!this.audioEl) return;
    try {
      this.audioEl.pause();
      this.audioEl.removeAttribute('src');
      this.audioEl.load();
    } catch {}
    this.loadedAudioTrackId = '';
  }

  syncOptionalAudio(track: GroupSongSnapshotItem, targetSec: number, shouldPlay: boolean): HTMLAudioElement | null {
    // Iron rule: when muted, NEVER download MP3 stream!
    if (!this.hooks.isUserUnmuted()) {
      this.teardownAudio();
      return null;
    }
    const urls = resolveAudioStreamUrls(track);
    if (!urls.length) return null;
    if (!this.audioEl) {
      this.audioEl = new Audio();
      this.audioEl.preload = 'auto';
      this.audioEl.onended = () => {
        this.hooks.onTrackEnded?.();
      };
      this.audioEl.onerror = () => {
        const nextUrls = resolveAudioStreamUrls(track);
        if (this.audioFallbackIdx + 1 < nextUrls.length && this.audioEl) {
          this.audioFallbackIdx += 1;
          this.audioEl.src = nextUrls[this.audioFallbackIdx]!;
          this.audioEl.currentTime = this.hooks.getTargetPosNow();
          if (this.hooks.isHostPlaying()) {
            this.audioEl.play().catch(() => this.hooks.onAutoplayBlocked());
          }
        }
      };
    }
    if (this.loadedAudioTrackId !== track.id) {
      this.loadedAudioTrackId = track.id;
      this.audioFallbackIdx = 0;
      this.audioEl.src = urls[0]!;
      this.audioEl.currentTime = targetSec;
    }
    if (shouldPlay && this.audioEl.paused) {
      this.audioEl.play().then(() => this.hooks.onYtPlaying()).catch(() => this.hooks.onAutoplayBlocked());
    } else if (!shouldPlay && !this.audioEl.paused) {
      this.audioEl.pause();
    }
    return this.audioEl;
  }

  unlockGesturePlay(posSec: number, isVideoVisible: boolean): void {
    if (isVideoVisible && this.ytReady && this.ytPlayer) {
      this.enforceMuteRule();
      this.pendingInitialSync = false;
      this.ytPlayer.seekTo(posSec, true);
      if (this.hooks.isHostPlaying()) this.ytPlayer.playVideo();
    } else if (this.hooks.isUserUnmuted() && this.audioEl) {
      this.audioEl.currentTime = posSec;
      if (this.hooks.isHostPlaying()) this.audioEl.play().catch(() => {});
    }
  }
}
