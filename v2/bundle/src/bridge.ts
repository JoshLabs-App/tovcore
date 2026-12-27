/**
 * TovCore V2 — Spotify-Grade Dual-Deck Media Bridge (`window.tovHost`)
 */
import type {
  HostMetricsSnapshot,
  NativePlaybackState,
  PackUpdateResult,
  TovHostAction,
  TovHostRequestMap,
} from '../../shared/protocol.ts';
import { BootHealthReporter, handleExtraWebFallback } from './bridge-pack-health.ts';

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        tovHost?: { postMessage(msg: unknown): void };
      };
    };
    TovAndroidHost?: {
      postMessage(jsonStr: string): void;
    };
    __tovHostResolve?: (resp: { id: number; ok: boolean; data?: unknown; error?: string }) => void;
    __tovOnNativePlayerEvent?: (state: NativePlaybackState) => void;
    __tovOnNativeTransport?: (act: 'next' | 'prev' | 'bg_skip_yt' | 'close_sheet' | 'open_sheet') => void;
    __tovOnPackReady?: (info: PackUpdateResult) => void;
    __tovOnDeepLink?: (url: string) => void;
  }
}

type PlayerListener = (state: NativePlaybackState, endedNaturally?: boolean) => void;

export class HostBridgeClient {
  private lastControlPauseAt = 0;
  private reqSeq = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private deckA: HTMLAudioElement | null = null;
  private deckB: HTMLAudioElement | null = null;
  private preloadedUrl = '';
  private preferBackupUntil = 0;
  private lastWarmAt = 0;
  private stallTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<PlayerListener>();
  public onTransportAction:
    | ((act: 'next' | 'prev' | 'bg_skip_yt' | 'close_sheet' | 'open_sheet') => void)
    | null = null;
  public onDeepLink: ((url: string) => void) | null = null;

  private fallbackState: NativePlaybackState = {
    songId: '',
    title: '',
    artist: '',
    sourceKind: 'none',
    playing: false,
    positionSec: 0,
    durationSec: 0,
    usingCachedFile: false,
    error: null,
  };

  constructor() {
    if (typeof window !== 'undefined') {
      window.__tovHostResolve = (resp) => {
        const entry = this.pending.get(resp.id);
        if (!entry) return;
        this.pending.delete(resp.id);
        if (resp.ok) entry.resolve(resp.data);
        else entry.reject(new Error(resp.error || 'HOST_IPC_ERROR'));
      };
      window.__tovOnNativePlayerEvent = (state) => {
        const sameSong = Boolean(state.songId && this.fallbackState.songId === state.songId);
        const ended =
          Boolean(state.ended) ||
          (sameSong &&
            this.fallbackState.playing &&
            !state.playing &&
            state.durationSec > 5 &&
            state.positionSec >= state.durationSec - 0.8);
        this.fallbackState = state;
        this.emitPlayer(state, ended);
      };
      window.__tovOnNativeTransport = (act) => {
        this.onTransportAction?.(act);
      };
      window.__tovOnPackReady = (info) => {
        if (info?.status === 'applied') {
          this.armSilentPackReload(info.bundleId || '');
        }
      };
      window.__tovOnDeepLink = (url) => {
        this.onDeepLink?.(url);
      };
      this.restoreRouteAfterSilentReload();
      this.bindMediaSessionHandlers();
      this.bindWebYoutubeMessageBridge();
      this.bootHealth.bindEarlyFailureGuard();
      if (!this.isNativeShell) {
        setTimeout(() => this.warmAudioOrigin(), 300);
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener(
            'pointerdown',
            (ev) => {
              const t = (ev.target as HTMLElement | null)?.closest?.('[data-act]');
              if (t) this.warmAudioOrigin();
            },
            { passive: true },
          );
        }
      }
    }
  }

  private clearStallTimer(): void {
    if (this.stallTimer) {
      clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
  }

  private warmAudioOrigin(): void {
    const now = Date.now();
    if (now - this.lastWarmAt < 45_000 || typeof fetch === 'undefined') return;
    this.lastWarmAt = now;
    const host = now < this.preferBackupUntil ? 'https://play.j53.net' : 'https://play.izanm.org';
    void fetch(`${host}/favicon.ico`, { mode: 'no-cors', cache: 'no-store' }).catch(() => {});
  }

  private packReloadArmed = false;
  private packIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly bootHealth = new BootHealthReporter(
    () => this.isNativeShell,
    (action, payload) => this.invoke(action, payload),
  );

  public confirmDomBootHealthy(): void {
    this.bootHealth.confirmDomHealthy();
  }

  public reportBootFailed(reason: string): void {
    this.bootHealth.reportFailed(reason);
  }

  private isSafeForSilentReload(): boolean {
    if (this.fallbackState.playing) return false;
    if (typeof document === 'undefined') return false;
    const ae = document.activeElement as HTMLElement | null;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) {
      return false;
    }
    if (document.querySelector('[role="dialog"]:not([hidden]), .modal-open, dialog[open]')) {
      return false;
    }
    return true;
  }

  private performSilentPackReload(): void {
    if (!this.isSafeForSilentReload()) return;
    if (this.isNativeShell) {
      const commit = this.invoke('pack.commitPending', {}).catch(() => null) as Promise<{ swapped?: boolean } | null>;
      const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500));
      void Promise.race([commit, timeout]).then((res) => {
        if (!res?.swapped) {
          this.packReloadArmed = false;
          return;
        }
        try {
          sessionStorage.setItem(
            'tovcore:silent-reload-state',
            JSON.stringify({ hash: window.location.hash || '', scrollY: window.scrollY || 0, ts: Date.now() }),
          );
        } catch {}
        window.location.reload();
      });
      return;
    }
    try {
      sessionStorage.setItem(
        'tovcore:silent-reload-state',
        JSON.stringify({ hash: window.location.hash || '', scrollY: window.scrollY || 0, ts: Date.now() }),
      );
    } catch {}
    window.location.reload();
  }

  private armSilentPackReload(_bundleId: string): void {
    if (this.packReloadArmed || typeof document === 'undefined' || typeof window === 'undefined') return;
    this.packReloadArmed = true;

    const tryOnHidden = () => {
      if (document.hidden) {
        this.performSilentPackReload();
      }
    };
    const scheduleBlurReload = () => {
      if (this.packIdleTimer) clearTimeout(this.packIdleTimer);
      this.packIdleTimer = setTimeout(() => {
        if (this.isNativeShell && document.hidden) return;
        if (typeof document.hasFocus === 'function' && !document.hasFocus()) {
          this.performSilentPackReload();
        }
      }, 15_000);
    };
    const cancelBlurReload = () => {
      if (this.packIdleTimer) {
        clearTimeout(this.packIdleTimer);
        this.packIdleTimer = null;
      }
    };

    if (!this.isNativeShell) {
      document.addEventListener('visibilitychange', tryOnHidden);
    }
    window.addEventListener('blur', scheduleBlurReload);
    window.addEventListener('focus', cancelBlurReload);
  }

  private restoreRouteAfterSilentReload(): void {
    try {
      const raw = sessionStorage.getItem('tovcore:silent-reload-state');
      if (!raw) return;
      sessionStorage.removeItem('tovcore:silent-reload-state');
      const saved = JSON.parse(raw) as { hash?: string; scrollY?: number; ts?: number };
      if (saved.ts && Date.now() - saved.ts > 60_000) return;
      if (saved.hash && window.location.hash !== saved.hash) {
        window.location.hash = saved.hash;
      }
      if (typeof saved.scrollY === 'number' && saved.scrollY > 0) {
        setTimeout(() => window.scrollTo(0, saved.scrollY || 0), 120);
      }
    } catch {}
  }

  private bindMediaSessionHandlers(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('play', () => void this.invoke('player.control', { cmd: 'play' }));
      navigator.mediaSession.setActionHandler('pause', () => void this.invoke('player.control', { cmd: 'pause' }));
      navigator.mediaSession.setActionHandler('nexttrack', () => this.onTransportAction?.('next'));
      navigator.mediaSession.setActionHandler('previoustrack', () => this.onTransportAction?.('prev'));
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') {
          void this.invoke('player.control', { cmd: 'seek', positionSec: details.seekTime });
        }
      });
    } catch {}
  }

  private getWebYtIframes(): HTMLIFrameElement[] {
    if (typeof document === 'undefined') return [];
    if (typeof document.querySelectorAll === 'function') {
      return Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe[src*="youtube-nocookie.com/embed/"]'));
    }
    const single =
      typeof document.querySelector === 'function'
        ? document.querySelector<HTMLIFrameElement>('iframe[src*="youtube-nocookie.com/embed/"]')
        : null;
    return single ? [single] : [];
  }

  private isWebYtIframeVisible(ifr: HTMLIFrameElement): boolean {
    if (typeof ifr.getBoundingClientRect !== 'function') return true;
    const r = ifr.getBoundingClientRect();
    return r.width > 4 && r.height > 4;
  }

  private getActiveWebYtIframe(): HTMLIFrameElement | null {
    const all = this.getWebYtIframes();
    if (all.length === 0) return null;
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      const feedIframes = Array.from(
        document.querySelectorAll<HTMLIFrameElement>(
          '#im-feed-landscape-video-slot iframe[src*="youtube-nocookie.com/embed/"], #im-feed-video-slot iframe[src*="youtube-nocookie.com/embed/"]',
        ),
      );
      const visFeed = feedIframes.find((x) => this.isWebYtIframeVisible(x));
      if (visFeed) return visFeed;
      if (feedIframes.length > 0 && !all.some((x) => this.isWebYtIframeVisible(x))) {
        return feedIframes[feedIframes.length - 1]!;
      }
    }
    for (let i = all.length - 1; i >= 0; i--) {
      if (this.isWebYtIframeVisible(all[i]!)) return all[i]!;
    }
    return all[all.length - 1] ?? null;
  }

  private sendWebYtCommand(func: string, args: unknown[] = []): void {
    const all = this.getWebYtIframes();
    if (all.length === 0) return;
    const cmdPayload = JSON.stringify({ event: 'command', func, args });
    if (func === 'playVideo') {
      const active = this.getActiveWebYtIframe();
      const pausePayload = JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] });
      for (const ifr of all) {
        ifr.contentWindow?.postMessage(ifr === active ? cmdPayload : pausePayload, '*');
      }
      return;
    }
    for (const ifr of all) {
      ifr.contentWindow?.postMessage(cmdPayload, '*');
    }
  }

  private bindWebYoutubeMessageBridge(): void {
    if (typeof window === 'undefined' || this.isNativeShell || typeof window.addEventListener !== 'function') return;
    window.addEventListener('message', (ev) => {
      if (this.fallbackState.sourceKind !== 'youtube' || typeof ev.data !== 'string') return;
      if (typeof ev.origin === 'string' && !ev.origin.includes('youtube')) return;
      const active = this.getActiveWebYtIframe();
      if (!active) return;
      if (active.contentWindow && ev.source !== active.contentWindow) {
        try {
          const bg = JSON.parse(ev.data) as { event?: string; info?: { playerState?: number } };
          if (bg.event === 'infoDelivery' && bg.info?.playerState === 1) {
            (ev.source as { postMessage?: (d: string, o: string) => void } | null)?.postMessage?.(
              JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }),
              '*',
            );
          }
        } catch {}
        return;
      }
      try {
        const msg = JSON.parse(ev.data) as {
          event?: string;
          info?: { currentTime?: number; duration?: number; playerState?: number };
        };
        if (msg.event !== 'infoDelivery' || !msg.info) return;
        let changed = false;
        if (typeof msg.info.currentTime === 'number' && Number.isFinite(msg.info.currentTime)) {
          this.fallbackState.positionSec = Math.max(0, msg.info.currentTime);
          changed = true;
        }
        if (typeof msg.info.duration === 'number' && Number.isFinite(msg.info.duration) && msg.info.duration > 0) {
          this.fallbackState.durationSec = msg.info.duration;
          changed = true;
        }
        let ended = false;
        if (msg.info.playerState === 1 && !this.fallbackState.playing) {
          if (this.lastControlPauseAt > 0 && Date.now() - this.lastControlPauseAt < 2500) {
            active.contentWindow?.postMessage(
              JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }),
              '*',
            );
          } else {
            this.fallbackState.playing = true;
            changed = true;
          }
        } else if (msg.info.playerState === 2) {
          this.lastControlPauseAt = 0;
          if (this.fallbackState.playing) {
            this.fallbackState.playing = false;
            changed = true;
          }
        } else if (msg.info.playerState === 0) {
          this.lastControlPauseAt = 0;
          this.fallbackState.playing = false;
          ended = true;
          changed = true;
        }
        if (changed) this.emitPlayer({ ...this.fallbackState }, ended);
      } catch {}
    });
    const ytListenTimer = setInterval(() => {
      if (this.fallbackState.sourceKind !== 'youtube' || typeof document === 'undefined') return;
      const all = this.getWebYtIframes();
      const active = this.getActiveWebYtIframe();
      const listenMsg = JSON.stringify({ event: 'listening', id: 1, channel: 'widget' });
      const pauseMsg = JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] });
      for (const ifr of all) {
        ifr.contentWindow?.postMessage(listenMsg, '*');
        if (ifr !== active) {
          ifr.contentWindow?.postMessage(pauseMsg, '*');
        } else if (!this.fallbackState.playing && this.lastControlPauseAt > 0 && Date.now() - this.lastControlPauseAt < 4000) {
          ifr.contentWindow?.postMessage(pauseMsg, '*');
        }
      }
    }, 1000);
    (ytListenTimer as unknown as { unref?: () => void })?.unref?.();
  }

  get isNativeShell(): boolean {
    if (typeof window === 'undefined') return false;
    return Boolean(window.webkit?.messageHandlers?.tovHost || window.TovAndroidHost);
  }

  onPlayerState(fn: PlayerListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emitPlayer(state: NativePlaybackState, endedNaturally = false): void {
    for (const fn of this.listeners) fn(state, endedNaturally);
  }

  async invoke<A extends TovHostAction>(action: A, payload: TovHostRequestMap[A]): Promise<unknown> {
    if (this.isNativeShell) {
      const id = this.reqSeq++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`IPC timeout: ${action}`));
        }, 12000);
        this.pending.set(id, {
          resolve: (v) => {
            clearTimeout(timer);
            if (action === 'host.info' && (v as { hasPendingSwap?: boolean } | null)?.hasPendingSwap) {
              this.armSilentPackReload(String((v as { bundleId?: string }).bundleId || ''));
            }
            resolve(v);
          },
          reject: (e) => {
            clearTimeout(timer);
            reject(e);
          },
        });
        const msg = { id, action, payload };
        if (window.webkit?.messageHandlers?.tovHost) {
          window.webkit.messageHandlers.tovHost.postMessage(msg);
        } else if (window.TovAndroidHost) {
          window.TovAndroidHost.postMessage(JSON.stringify(msg));
        }
      });
    }
    return this.handleWebFallback(action, payload);
  }

  private wireAudioEvents(a: HTMLAudioElement): void {
    a.onloadedmetadata = () => {
      if (a !== this.deckA) return;
      this.fallbackState = {
        ...this.fallbackState,
        durationSec: Number.isFinite(a.duration) ? a.duration : 0,
      };
      this.emitPlayer(this.fallbackState);
    };
    a.ontimeupdate = () => {
      if (a !== this.deckA) return;
      this.fallbackState = {
        ...this.fallbackState,
        positionSec: a.currentTime || 0,
        durationSec: Number.isFinite(a.duration) ? a.duration : 0,
      };
      this.emitPlayer(this.fallbackState);
    };
    a.oncanplay = () => {
      if (a !== this.deckA) return;
      this.clearStallTimer();
    };
    a.onplay = () => {
      if (a !== this.deckA) return;
      this.fallbackState = { ...this.fallbackState, playing: true, error: null };
      this.emitPlayer(this.fallbackState);
    };
    a.onplaying = () => {
      if (a !== this.deckA) return;
      this.clearStallTimer();
    };
    a.onpause = () => {
      if (a !== this.deckA) return;
      this.clearStallTimer();
      this.fallbackState = { ...this.fallbackState, playing: false };
      this.emitPlayer(this.fallbackState);
    };
    a.onended = () => {
      if (a !== this.deckA) return;
      this.clearStallTimer();
      this.fallbackState = {
        ...this.fallbackState,
        playing: false,
        positionSec: this.fallbackState.durationSec,
      };
      this.emitPlayer(this.fallbackState, true);
    };
  }

  private ensureDecks(): { active: HTMLAudioElement; standby: HTMLAudioElement } {
    if (!this.deckA) {
      this.deckA = new Audio();
      this.deckA.preload = 'auto';
      this.deckA.setAttribute('x-webkit-airplay', 'allow');
      if ('disableRemotePlayback' in this.deckA) {
        (this.deckA as HTMLAudioElement & { disableRemotePlayback?: boolean }).disableRemotePlayback = false;
      }
      this.wireAudioEvents(this.deckA);
    }
    if (!this.deckB) {
      this.deckB = new Audio();
      this.deckB.preload = 'auto';
      this.deckB.setAttribute('x-webkit-airplay', 'allow');
      if ('disableRemotePlayback' in this.deckB) {
        (this.deckB as HTMLAudioElement & { disableRemotePlayback?: boolean }).disableRemotePlayback = false;
      }
      this.wireAudioEvents(this.deckB);
    }
    return { active: this.deckA, standby: this.deckB };
  }

  public canAirPlayPicker(): boolean {
    if (typeof Audio === 'undefined') return false;
    const sample = (this.deckA || new Audio()) as HTMLAudioElement & {
      webkitShowPlaybackTargetPicker?: () => void;
      remote?: { prompt?: () => Promise<void> };
    };
    return (
      typeof sample.webkitShowPlaybackTargetPicker === 'function' ||
      typeof sample.remote?.prompt === 'function'
    );
  }

  public promptAirPlay(): boolean {
    if (typeof Audio === 'undefined') return false;
    const { active } = this.ensureDecks();
    const a = active as HTMLAudioElement & {
      webkitShowPlaybackTargetPicker?: () => void;
      remote?: { prompt?: () => Promise<void> };
    };
    if (typeof a.webkitShowPlaybackTargetPicker === 'function') {
      try {
        a.webkitShowPlaybackTargetPicker();
        return true;
      } catch {}
    }
    if (typeof a.remote?.prompt === 'function') {
      void a.remote.prompt().catch(() => {});
      return true;
    }
    return false;
  }

  private async handleWebFallback<A extends TovHostAction>(
    action: A,
    payload: TovHostRequestMap[A],
  ): Promise<unknown> {
    switch (action) {
      case 'host.info':
        return { platform: 'web', shellVersion: '2.1.12', nativeAudio: false };

      case 'pack.checkUpdate':
      case 'app.checkUpdate': {
        const manual = Boolean((payload as { manual?: boolean } | undefined)?.manual);
        try {
          const r = await fetch(`/manifest.json?t=${Date.now()}`, { cache: 'no-store' });
          if (r.ok) {
            const m = (await r.json()) as { bundle?: { version?: string; sha256?: string } };
            const ver = m.bundle?.version || '2.1.12';
            const prevSha = sessionStorage.getItem('tov_v2_bundle_sha');
            const nextSha = m.bundle?.sha256 || '';
            if (nextSha) sessionStorage.setItem('tov_v2_bundle_sha', nextSha);
            if (prevSha && nextSha && prevSha !== nextSha) {
              if (manual || !this.fallbackState.playing) {
                setTimeout(() => window.location.reload(), 600);
              }
              return {
                hasUpdate: true,
                currentVersion: '2.1.12',
                latestVersion: ver,
                message: `新版已校验就绪 (${ver})`,
              };
            }
            return {
              hasUpdate: false,
              currentVersion: ver,
              latestVersion: ver,
              message: `当前已是最新版本 (${ver})`,
            };
          }
        } catch {}
        return {
          hasUpdate: false,
          currentVersion: '2.1.12',
          latestVersion: '2.1.12',
          message: '当前已是最新版本 (v2.1.12)',
        };
      }

      case 'player.preloadNext': {
        const p = payload as TovHostRequestMap['player.preloadNext'];
        if (!p.audioUrl || typeof Audio === 'undefined') return { ok: true };
        const targetUrl =
          Date.now() < this.preferBackupUntil
            ? p.audioUrl.replace('https://play.izanm.org/', 'https://play.j53.net/')
            : p.audioUrl;
        const { standby } = this.ensureDecks();
        if (this.preloadedUrl !== targetUrl) {
          this.preloadedUrl = targetUrl;
          standby.src = targetUrl;
          standby.load();
        }
        return { ok: true };
      }

      case 'player.load': {
        const p = payload as TovHostRequestMap['player.load'];
        this.clearStallTimer();
        this.lastControlPauseAt = p.autoplay ? 0 : Date.now();
        this.fallbackState = {
          songId: p.songId,
          title: p.title,
          artist: p.artist,
          sourceKind: p.sourceKind,
          playing: Boolean(p.autoplay),
          positionSec: 0,
          durationSec: 0,
          usingCachedFile: false,
          error: null,
        };
        if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
          try {
            navigator.mediaSession.metadata = new MediaMetadata({
              title: p.title,
              artist: p.artist,
              album: 'TovCore',
            });
          } catch {}
        }
        if (p.sourceKind === 'mp3' && p.audioUrl) {
          const preferBackup = Date.now() < this.preferBackupUntil && Boolean(p.fallbackAudioUrl);
          const primaryUrl = preferBackup ? p.fallbackAudioUrl! : p.audioUrl;
          const backupUrl = preferBackup ? p.audioUrl : p.fallbackAudioUrl;
          const decks = this.ensureDecks();
          // Dual-Deck Instant Swap: if Deck B already pre-buffered this exact URL, swap it in at 0ms!
          if ((this.preloadedUrl === primaryUrl || this.preloadedUrl === p.audioUrl) && this.deckB && this.deckA) {
            this.deckA.pause();
            const prevA = this.deckA;
            this.deckA = this.deckB;
            this.deckB = prevA;
            this.preloadedUrl = '';
            this.deckA.currentTime = 0;
          } else if (decks.active.src !== primaryUrl) {
            decks.active.src = primaryUrl;
          }
          const audio = this.deckA!;
          const loadSongId = p.songId;
          const switchBackup = () => {
            if (this.fallbackState.songId !== loadSongId) return false;
            if (backupUrl && audio.src !== backupUrl) {
              this.preferBackupUntil = preferBackup ? 0 : Date.now() + 10 * 60_000;
              audio.src = backupUrl;
              if (p.autoplay) void audio.play().catch(() => {});
              return true;
            }
            return false;
          };
          audio.onerror = () => {
            this.clearStallTimer();
            if (this.fallbackState.songId !== loadSongId) return;
            if (!switchBackup()) {
              this.fallbackState = { ...this.fallbackState, playing: false, error: '音源不可用' };
              this.emitPlayer(this.fallbackState);
            }
          };
          if (p.autoplay) {
            if (backupUrl) {
              this.stallTimer = setTimeout(() => {
                this.stallTimer = null;
                if (
                  this.fallbackState.songId === loadSongId &&
                  !audio.paused &&
                  audio.readyState < 3 &&
                  audio.currentTime === 0
                ) {
                  switchBackup();
                }
              }, 3200);
            }
            await audio.play().catch(() => {
              this.clearStallTimer();
              this.fallbackState = { ...this.fallbackState, playing: false };
            });
          } else {
            audio.pause();
          }
        } else if (this.deckA) {
          this.deckA.pause();
        }
        this.emitPlayer(this.fallbackState);
        return this.fallbackState;
      }

      case 'player.control': {
        const p = payload as TovHostRequestMap['player.control'];
        if (this.fallbackState.sourceKind === 'mp3' && this.deckA) {
          if (p.cmd === 'play') await this.deckA.play().catch(() => {});
          else if (p.cmd === 'pause') this.deckA.pause();
          else if (p.cmd === 'toggle') {
            if (this.deckA.paused) await this.deckA.play().catch(() => {});
            else this.deckA.pause();
          } else if (p.cmd === 'seek' && typeof p.positionSec === 'number') {
            this.deckA.currentTime = p.positionSec;
            this.fallbackState.positionSec = p.positionSec;
            this.emitPlayer({ ...this.fallbackState });
          } else if (p.cmd === 'stop') {
            this.deckA.pause();
            this.deckA.currentTime = 0;
          }
        } else {
          if (p.cmd === 'toggle') {
            this.fallbackState.playing = !this.fallbackState.playing;
            this.lastControlPauseAt = this.fallbackState.playing ? 0 : Date.now();
            this.sendWebYtCommand(this.fallbackState.playing ? 'playVideo' : 'pauseVideo');
          } else if (p.cmd === 'play') {
            this.fallbackState.playing = true;
            this.lastControlPauseAt = 0;
            this.sendWebYtCommand('playVideo');
          } else if (p.cmd === 'pause' || p.cmd === 'stop') {
            this.fallbackState.playing = false;
            this.lastControlPauseAt = Date.now();
            this.sendWebYtCommand(p.cmd === 'stop' ? 'stopVideo' : 'pauseVideo');
          } else if (p.cmd === 'seek' && typeof p.positionSec === 'number') {
            this.fallbackState.positionSec = Math.max(0, p.positionSec);
            this.sendWebYtCommand('seekTo', [this.fallbackState.positionSec, true]);
          }
          this.emitPlayer({ ...this.fallbackState });
        }
        return this.fallbackState;
      }

      case 'player.state':
        return this.fallbackState;

      case 'keychain.get': {
        const p = payload as TovHostRequestMap['keychain.get'];
        try {
          return { token: localStorage.getItem(`tov_v2_kc_${p.accountKey}`) };
        } catch {
          return { token: null };
        }
      }

      case 'keychain.set': {
        const p = payload as TovHostRequestMap['keychain.set'];
        try {
          if (p.token == null) localStorage.removeItem(`tov_v2_kc_${p.accountKey}`);
          else localStorage.setItem(`tov_v2_kc_${p.accountKey}`, p.token);
        } catch {}
        return { ok: true };
      }

      case 'system.metrics': {
        const perfMem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        const heapMB = perfMem ? perfMem.usedJSHeapSize / (1024 * 1024) : 14.2;
        const snap: HostMetricsSnapshot = {
          platform: 'web',
          shellVersion: '2.0.0-pwa',
          nativeAudio: false,
          physFootprintMB: Number(heapMB.toFixed(1)),
          cpuPercent: 0.4,
          cachedAudioCount: 0,
          cachedAudioBytes: 0,
        };
        return snap;
      }

      case 'system.share': {
        const p = payload as TovHostRequestMap['system.share'];
        if (p.imageDataUrl && p.imageDataUrl.startsWith('data:image/png;base64,')) {
          try {
            const raw = atob(p.imageDataUrl.slice('data:image/png;base64,'.length));
            const bytes = new Uint8Array(raw.length);
            for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
            const file = new File([bytes], 'tovcore-group-poster.png', { type: 'image/png' });
            if (
              typeof navigator !== 'undefined' &&
              typeof navigator.canShare === 'function' &&
              navigator.canShare({ files: [file] })
            ) {
              await navigator.share({ files: [file], title: p.title, text: p.text }).catch(() => {});
              return { ok: true, mode: 'share_file' };
            }
          } catch {}
          if (typeof document !== 'undefined') {
            const a = document.createElement('a');
            a.href = p.imageDataUrl;
            a.download = 'tovcore-group-poster.png';
            document.body.appendChild(a);
            a.click();
            a.remove();
            return { ok: true, mode: 'download' };
          }
        }
        if (typeof navigator !== 'undefined' && navigator.share) {
          await navigator.share({ title: p.title, url: p.url, text: p.text }).catch(() => {});
        } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
          await navigator.clipboard.writeText(p.text || p.url).catch(() => {});
        }
        return { ok: true };
      }

      default:
        return (await handleExtraWebFallback(action, payload)) ?? { ok: true };
    }
  }
}

export const hostBridge = new HostBridgeClient();
