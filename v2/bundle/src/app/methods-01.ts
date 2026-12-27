/** app.ts 拆分：TovCoreSpotifyV2 方法第 1 组（纯搬移，经 app.ts 挂到原型上）。 */
import { resumeEmailLogin } from './email-login.ts';
import { coverColors, genCoverSvg, playlistCoverSvg, svgDataUri } from '../../../shared/covers.ts';
import type { HostMetricsSnapshot } from '../../../shared/protocol.ts';
import { feedback, merged, type WeightMap } from '../../../shared/reco-rules.ts';
import { hostBridge } from '../bridge.ts';
import { type SongView } from '../corpus.ts';
import { isYtExtId } from '../../../../web/src/lib/ext-tracks.ts';
import { fetchCommunitySongsV2, parseStoredSession } from '../cloud-sync.ts';
import { fetchMcpInboxProposals, fetchMcpTokens, installTovCoreAgentBridge, parseImportSetlistFromUrl } from '../mcp-inbox.ts';
import { type CenterRoute, parseLrc } from './helpers.ts';
import { bindDeepLinks } from './deep-link.ts';
import { installCatalogDeltaRefresh } from './catalog-delta-refresh.ts';
import { installProjectorKeys } from './projector-keys.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';
export class AppMethods01 {
  restoreFeedPrefs(this: TovCoreSpotifyV2): void {
    try {
      const raw = localStorage.getItem('tov_v2_feed_prefs');
      if (!raw) return;
      const p = JSON.parse(raw) as {
        station?: 'mine' | 'saved' | 'playlists';
        skipSaved?: boolean;
        slow?: boolean;
        fast?: boolean;
        allowVideo?: boolean;
        allowAudio?: boolean;
        langs?: Array<'zh' | 'en' | 'ko' | 'ja'>;
        focus?: string[];
        minTheo?: number;
        blockedArtists?: string[];
        fullVideoFill?: boolean;
        fullLyricLevel?: number;
        fullLyricPos?: 0 | 1 | 2;
        fullLyricBlur?: 0 | 1 | 2 | 3;
        fullVerseOn?: boolean;
      };
      if (p.station) this.feedPrefs.station = p.station;
      if (typeof p.skipSaved === 'boolean') this.feedPrefs.skipSaved = p.skipSaved;
      if (typeof p.slow === 'boolean') this.feedPrefs.slow = p.slow;
      if (typeof p.fast === 'boolean') this.feedPrefs.fast = p.fast;
      if (typeof p.allowVideo === 'boolean') this.feedPrefs.allowVideo = p.allowVideo;
      if (typeof p.allowAudio === 'boolean') this.feedPrefs.allowAudio = p.allowAudio;
      if (this.feedPrefs.allowVideo && !this.feedPrefs.allowAudio) this.preferYoutube = true;
      else if (this.feedPrefs.allowAudio && !this.feedPrefs.allowVideo) this.preferYoutube = false;
      if (Array.isArray(p.langs) && p.langs.length > 0) this.feedPrefs.langs = new Set(p.langs);
      if (Array.isArray(p.focus)) this.feedPrefs.focus = new Set(p.focus);
      if (typeof p.minTheo === 'number') this.feedPrefs.minTheo = p.minTheo;
      if (Array.isArray(p.blockedArtists)) this.feedPrefs.blockedArtists = new Set(p.blockedArtists);
      if (typeof p.fullVideoFill === 'boolean') this.fullVideoFill = p.fullVideoFill;
      if (typeof p.fullLyricLevel === 'number') this.fullLyricLevel = Math.max(0, Math.min(4, p.fullLyricLevel));
      if (p.fullLyricPos === 0 || p.fullLyricPos === 1 || p.fullLyricPos === 2) this.fullLyricPos = p.fullLyricPos;
      if (p.fullLyricBlur === 0 || p.fullLyricBlur === 1 || p.fullLyricBlur === 2 || p.fullLyricBlur === 3) {
        this.fullLyricBlur = p.fullLyricBlur;
      }
      if (typeof p.fullVerseOn === 'boolean') this.fullVerseOn = p.fullVerseOn;
    } catch {}
  }

  saveFeedPrefs(this: TovCoreSpotifyV2): void {
    try {
      localStorage.setItem(
        'tov_v2_feed_prefs',
        JSON.stringify({
          station: this.feedPrefs.station,
          skipSaved: this.feedPrefs.skipSaved,
          slow: this.feedPrefs.slow,
          fast: this.feedPrefs.fast,
          allowVideo: this.feedPrefs.allowVideo,
          allowAudio: this.feedPrefs.allowAudio,
          langs: [...this.feedPrefs.langs],
          focus: [...this.feedPrefs.focus],
          minTheo: this.feedPrefs.minTheo,
          blockedArtists: [...this.feedPrefs.blockedArtists],
          fullVideoFill: this.fullVideoFill,
          fullLyricLevel: this.fullLyricLevel,
          fullLyricPos: this.fullLyricPos,
          fullLyricBlur: this.fullLyricBlur,
          fullVerseOn: this.fullVerseOn,
        }),
      );
    } catch {}
  }

  isPhysicalMobileLandscape(this: TovCoreSpotifyV2): boolean {
    if (typeof window === 'undefined') return false;
    return window.innerWidth > window.innerHeight && window.innerHeight <= 560;
  }

  isFeedLandscapeFullscreen(this: TovCoreSpotifyV2): boolean {
    return this.feedOpen && (this.feedLandscapeLock || this.isPhysicalMobileLandscape());
  }

  hasAnyFeedSubtitles(this: TovCoreSpotifyV2): boolean {
    return this.parsedLrc.length > 0 || this.getFeedStaticCouplets().length > 0;
  }

  /** V1 Music.kt:465: 模糊层是给歌词垫的；没有歌词或字幕关闭时自动不模糊 */
  getEffectiveLandscapeBlur(this: TovCoreSpotifyV2): 0 | 1 | 2 | 3 {
    if (!this.isFeedLandscapeFullscreen()) return 0;
    if (this.fullLyricLevel <= 0 || !this.hasAnyFeedSubtitles()) return 0;
    return this.fullLyricBlur;
  }

  t(this: TovCoreSpotifyV2, zh: string, en: string): string {
    return this.uiLang === 'en' ? en : zh;
  }

  songTitle(this: TovCoreSpotifyV2, s: SongView): string {
    return this.uiLang === 'en' && s.titleEn ? s.titleEn : s.title;
  }

  songArtist(this: TovCoreSpotifyV2, s: SongView): string {
    return this.uiLang === 'en' && s.artistEn ? s.artistEn : s.artist;
  }

  avatarInitial(this: TovCoreSpotifyV2): string {
    if (this.authEmail) return (this.authEmail[0] || 'J').toUpperCase();
    return 'J';
  }

  applyDocumentPrefs(this: TovCoreSpotifyV2): void {
    document.documentElement.setAttribute('data-theme', 'dark');
    document.documentElement.setAttribute('lang', this.uiLang === 'en' ? 'en' : 'zh-CN');
    if (typeof document !== 'undefined') {
      document.title = this.uiLang === 'en' ? 'TovCore' : '唱到 - 基督教诗歌';
    }
    void hostBridge.invoke('host.theme', { theme: 'dark' }).catch(() => {});
  }

  isMobileViewport(this: TovCoreSpotifyV2): boolean {
    if (typeof window === 'undefined') return false;
    return window.innerWidth < 1024;
  }

  setMobileSheet(this: TovCoreSpotifyV2, open: boolean): void {
    this.mobileSheetOpen = open;
    if (!open) this.mobileQueueOpen = false;
    this.syncNativeSheetBridge();
  }

  preparePlaylistFeedPlayback(this: TovCoreSpotifyV2, songs: SongView[]): void {
    if (songs.some((s) => Boolean(s.youtubeId) || isYtExtId(s.id))) {
      this.preferYoutube = true;
    }
    this.feedVideoAspect = 0;
  }

  setFeedOpen(this: TovCoreSpotifyV2, open: boolean, orientCmd?: 'landscape' | 'portrait' | 'unspecified'): void {
    this.feedOpen = open;
    if (!open) {
      this.feedDrawerOpen = false;
      this.feedReviewOpen = false;
      this.feedPlaylistPickerOpen = false;
      this.playlistPickerSongId = null;
      this.feedStopMenuOpen = false;
      this.feedSleepMenuOpen = false;
      this.feedQueueOpen = false;
      this.feedLandscapeLock = false;
      this.feedLandStyleOpen = false;
      this.feedLandSide = 0;
    } else {
      this.mobileSheetOpen = false;
    }
    if (!open && this.corpus.iosYoutubeOnly && (this.playback.playing || this.playback.sourceKind === 'youtube')) {
      this.playback = {
        ...this.playback,
        sourceKind: 'none',
        playing: false,
        positionSec: 0,
        durationSec: 0,
      };
      void hostBridge.invoke('player.control', { cmd: 'stop' }).catch(() => {});
    }
    this.syncNativeSheetBridge(undefined, orientCmd);
  }

  syncNativeSheetBridge(this: TovCoreSpotifyV2, 
    ytRectOverride?: { x: number; y: number; w: number; h: number } | null,
    orientCmd?: 'landscape' | 'portrait' | 'unspecified',
  ): void {
    const cur = this.nowPlaying;
    const [a, b] = cur ? coverColors(cur.title, cur.artist) : ['#181424', '#382468'];
    const anyOverlayOnTop =
      this.feedDrawerOpen ||
      this.feedReviewOpen ||
      this.feedPlaylistPickerOpen ||
      Boolean(this.playlistPickerSongId) ||
      this.feedStopMenuOpen ||
      this.feedSleepMenuOpen ||
      this.feedQueueOpen ||
      this.importModalOpen ||
      this.tvCastModalOpen ||
      this.groupLive.modalOpen ||
      Boolean(this.stopChoiceSongId) ||
      Boolean(this.actionSheetSongId);

    const isVid =
      this.playback.sourceKind === 'youtube' ||
      Boolean(this.corpus.iosYoutubeOnly && cur?.youtubeId) ||
      Boolean(this.contextIsRadio && cur && !this.feedPrefs.allowAudio && this.feedPrefs.allowVideo && cur.youtubeId);

    if (typeof document !== 'undefined') {
      document.body.classList.toggle(
        'native-yt-feed',
        this.feedOpen && isVid && this.hasNativeYoutubeHost(),
      );
    }

    if (this.feedOpen) {
      const isLand = this.isFeedLandscapeFullscreen();
      let rect = ytRectOverride;
      if (rect === undefined) {
        const vBox = document.getElementById('im-feed-video-slot');
        if (vBox) {
          const r = vBox.getBoundingClientRect();
          rect = {
            x: Math.round(r.left),
            y: Math.round(r.top),
            w: Math.max(204, Math.round(r.width)),
            h: Math.max(204, Math.round(r.height)),
          };
        } else if (isLand) {
          rect = {
            x: 0,
            y: 0,
            w: Math.max(204, window.innerWidth),
            h: Math.max(204, window.innerHeight),
          };
        } else {
          const w = Math.max(204, window.innerWidth);
          const h = Math.max(204, Math.round((w * 9) / 16));
          rect = {
            x: 0,
            y: Math.max(64, Math.round((window.innerHeight - h - 64) / 2)),
            w,
            h,
          };
        }
      }
      const feedTopHex = isVid || isLand ? '#000000' : '#0B1020';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', feedTopHex);
      void hostBridge
        .invoke('host.sheet', {
          open: true,
          interceptBack: true,
          topHex: feedTopHex,
          bottomHex: feedTopHex,
          ytRect: rect,
          ytUnderWebView: true,
          immersiveFullscreen: isLand,
          blurLevel: this.getEffectiveLandscapeBlur(),
          orientation: orientCmd,
        })
        .catch(() => {});
      return;
    }

    let ytRect = ytRectOverride;
    if (ytRect === undefined && this.mobileSheetOpen) {
      const box = document.getElementById('sp-np-cover-slot');
      if (box) {
        const r = box.getBoundingClientRect();
        ytRect = {
          x: Math.round(r.left),
          y: anyOverlayOnTop ? -500 : Math.round(r.top),
          w: Math.round(r.width),
          h: Math.round(r.height),
        };
      }
    }
    const sheetTopHex = this.mobileSheetOpen ? b : '#121212';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', sheetTopHex);
    void hostBridge
      .invoke('host.sheet', {
        open: this.mobileSheetOpen,
        interceptBack: this.mobileSheetOpen || anyOverlayOnTop,
        topHex: sheetTopHex,
        bottomHex: this.mobileSheetOpen ? '#121212' : '#000000',
        ytRect: this.mobileSheetOpen
          ? ytRect ?? {
              x: 24,
              y: 64,
              w: Math.max(204, window.innerWidth - 48),
              h: Math.max(204, window.innerWidth - 48),
            }
          : null,
        ytUnderWebView: false,
        immersiveFullscreen: false,
        blurLevel: 0,
        orientation: orientCmd,
      })
      .catch(() => {});
    const _unused = a;
    void _unused;
  }

  hasNativeYoutubeHost(this: TovCoreSpotifyV2): boolean {
    return (
      this.corpus.platform === 'android' ||
      this.corpus.platform === 'ios' ||
      this.corpus.platform === 'macos'
    );
  }

  async refreshCommunitySongs(this: TovCoreSpotifyV2): Promise<void> {
    try {
      const rows = await fetchCommunitySongsV2(120);
      this.corpus.setCommunitySongs(rows);
      this.render();
    } catch {
      // Offline / transient network error
    }
  }

  navigateTo(this: TovCoreSpotifyV2, next: CenterRoute): void {
    if (this.route !== next && ['home', 'search', 'library', 'curated'].includes(this.route)) {
      this.prevRoute = this.route;
    }
    this.route = next;
  }

  /** Uses V1 D-68 `'title'` mode on small covers so every 46px/54px thumbnail has crisp album typography! */
  coverUri(this: TovCoreSpotifyV2, title: string, artist: string, small = false): string {
    const key = `${small ? 't' : 'f'}:${artist}|${title}`;
    let uri = this.coverCache.get(key);
    if (uri) {
      this.coverCache.delete(key);
      this.coverCache.set(key, uri);
      return uri;
    }
    uri = svgDataUri(genCoverSvg(title, artist, small ? 'title' : 'full'));
    if (this.coverCache.size >= 450) {
      const oldest = this.coverCache.keys().next().value;
      if (oldest !== undefined) this.coverCache.delete(oldest);
    }
    this.coverCache.set(key, uri);
    return uri;
  }

  mixCoverUri(this: TovCoreSpotifyV2, name: string, sub: string, songs: SongView[], artOnly = false): string {
    const key = `mix:${artOnly ? 'a' : 'f'}:${name}:${songs.slice(0, 4).map((s) => s.id).join(',')}`;
    let uri = this.coverCache.get(key);
    if (!uri) {
      uri = svgDataUri(
        playlistCoverSvg(
          name,
          sub,
          songs.slice(0, 4).map((s) => ({ title: s.title, artist: s.artist })),
          artOnly,
        ),
      );
      this.coverCache.set(key, uri);
    }
    return uri;
  }

  currentWeights(this: TovCoreSpotifyV2): WeightMap {
    return merged(this.store.state.recoLong, this.store.state.recoSession);
  }

  refreshParsedLrcForCurrentSource(this: TovCoreSpotifyV2): void {
    const song = this.nowPlaying;
    const rows = this.activeLyrics?.t;
    if (!song || !rows || rows.length === 0) {
      this.parsedLrc = [];
      return;
    }
    const isYt =
      this.playback.sourceKind === 'youtube' ||
      (this.contextIsRadio && !this.feedPrefs.allowAudio && this.feedPrefs.allowVideo && Boolean(song.youtubeId));
    let picked = undefined as (typeof rows)[number] | undefined;
    if (isYt && song.youtubeId) {
      picked =
        rows.find((r) => r.youtube === song.youtubeId && Boolean(r.lrc)) ||
        rows.find((r) => Boolean(r.lrc && r.trans)) ||
        rows.find((r) => Boolean(r.lrc));
    } else {
      picked =
        rows.find((r) => !r.youtube && r.zanmei_id === song.audioId && Boolean(r.lrc)) ||
        rows.find((r) => !r.youtube && Boolean(r.lrc)) ||
        rows.find((r) => Boolean(r.lrc));
    }
    this.parsedLrc = picked?.lrc ? parseLrc(picked.lrc, picked.trans) : [];
  }

  async boot(this: TovCoreSpotifyV2): Promise<void> {
    if (typeof window !== 'undefined') {
      let lastLand = this.isPhysicalMobileLandscape();
      window.addEventListener('resize', () => {
        const nowLand = this.isPhysicalMobileLandscape();
        if (this.feedOpen) {
          if (nowLand !== lastLand) {
            lastLand = nowLand;
            this.feedLandStyleOpen = false;
            this.feedLandSide = 0;
            this.render();
          } else {
            this.syncNativeSheetBridge();
          }
        } else {
          lastLand = nowLand;
        }
      });
    }

    hostBridge.onTransportAction = (act) => {
      if (act === 'next') void this.skipNext(true);
      else if (act === 'prev') void this.skipPrev(this.feedOpen);
      else if (act === 'bg_skip_yt') void this.skipPureYoutubeInBackground();
      else if (act === 'close_sheet') {
        if (this.groupLive.modalOpen) {
          this.groupLive.closeModal();
          return;
        } else if (this.tvCastModalOpen) {
          this.tvCastModalOpen = false;
          this.tvCast.close();
          this.syncNativeSheetBridge();
        } else if (this.importModalOpen) {
          this.importModalOpen = false;
          this.syncNativeSheetBridge();
        } else if (this.stopChoiceSongId) {
          this.stopChoiceSongId = null;
          this.syncNativeSheetBridge();
        } else if (this.playlistPickerSongId) {
          this.playlistPickerSongId = null;
          this.feedPlaylistPickerOpen = false;
          this.syncNativeSheetBridge();
        } else if (this.actionSheetSongId) {
          this.actionSheetSongId = null;
          this.syncNativeSheetBridge();
        } else if (this.feedQueueOpen) {
          this.feedQueueOpen = false;
          this.syncNativeSheetBridge();
        } else if (this.feedLandStyleOpen) this.feedLandStyleOpen = false;
        else if (this.feedLandSide !== 0) this.feedLandSide = 0;
        else if (this.feedDrawerOpen) this.feedDrawerOpen = false;
        else if (this.feedReviewOpen) this.feedReviewOpen = false;
        else if (this.feedPlaylistPickerOpen) this.feedPlaylistPickerOpen = false;
        else if (this.feedStopMenuOpen) this.feedStopMenuOpen = false;
        else if (this.feedSleepMenuOpen) this.feedSleepMenuOpen = false;
        else if (this.feedLandscapeLock) {
          this.feedLandscapeLock = false;
          this.syncNativeSheetBridge(undefined, 'portrait');
        } else if (this.feedOpen) this.setFeedOpen(false, 'unspecified');
        else this.setMobileSheet(false);
        this.render();
      } else if (act === 'open_sheet') {
        if (this.isMobileViewport() && this.nowPlaying && !this.feedOpen) {
          if (!this.contextIsRadio || this.playback.sourceKind === 'youtube') {
            this.feedVideoAspect = 0;
            this.setFeedOpen(true);
          } else {
            this.setMobileSheet(true);
          }
          this.render();
        }
      }
    };

    hostBridge.onPlayerState((st, endedNaturally) => {
      // Discard stale async error/ended/progress events belonging to a previously swiped-away song!
      if (st.songId && this.nowPlaying && st.songId !== this.nowPlaying.id) {
        return;
      }

      const prevPlaying = this.playback.playing;
      const prevSource = this.playback.sourceKind;
      this.playback = st;
      this.groupLive.reportPlayback(st, this.contextIsRadio);

      if (st.playing && st.positionSec >= 1.0) {
        this.consecutivePlayErrors = 0;
        this.lastHandledErrorKey = '';
      }

      if (st.playing && st.positionSec >= 30.0) {
        this.consecutiveRadioSkips = 0;
        this.recentSkippedArtistIdxs = [];
      }

      if (!this.currentHeard3s && st.playing && st.positionSec >= 3.0 && this.nowPlaying) {
        this.currentHeard3s = true;
        this.markSongSeen(this.nowPlaying.id);
        void this.store.recordRecentPlay(this.nowPlaying.id).then(() => {
          if (this.route === 'home' && this.feedTouchId === null) this.render();
        });
      }

      if (st.error) {
        const errKey = `${st.songId}:${st.error}`;
        if (errKey !== this.lastHandledErrorKey) {
          this.lastHandledErrorKey = errKey;
          if (this.errorSkipTimer) {
            clearTimeout(this.errorSkipTimer);
            this.errorSkipTimer = null;
          }
          if (++this.consecutivePlayErrors <= 3) {
            // Silently hop to the next playable song without showing internal toast or counting as user skip
            const seq = this.trackLoadSeq;
            const failedId = this.nowPlaying?.id ?? '';
            this.errorSkipTimer = setTimeout(() => {
              this.errorSkipTimer = null;
              if (this.trackLoadSeq !== seq || !failedId || this.nowPlaying?.id !== failedId) return;
              void this.skipNext(false);
            }, 350);
            return;
          }
          this.toastText = this.t('当前网络或音源暂不可用，请检查网络后重试', 'Audio unavailable. Please check your connection.');
          this.render();
          return;
        }
      }

      if (endedNaturally) {
        // Guard against spurious 0s ended state emitted during player transition right after track load
        if (
          Date.now() - this.lastTrackActivateMs < 800 &&
          st.positionSec < 1.5 &&
          (st.durationSec <= 0 || st.positionSec + 1.5 < st.durationSec)
        ) {
          return;
        }
        if (this.sleepEndOfSong) {
          this.sleepEndOfSong = false;
          this.toastText = this.t('已播完本曲并自动暂停', 'Ended after current song');
          this.render();
          return;
        }
        if (this.nowPlaying && this.contextIsRadio) {
          const fb = feedback(
            this.store.state.recoLong,
            this.store.state.recoSession,
            this.corpus.featuresOf(this.nowPlaying),
            'COMPLETE',
          );
          void this.store.updateRecoWeights(fb.long, fb.session);
        }
        this.consecutiveRadioSkips = 0;
        this.recentSkippedArtistIdxs = [];
        if (this.repeatMode === 'one') {
          void hostBridge.invoke('player.control', { cmd: 'seek', positionSec: 0 });
          void hostBridge.invoke('player.control', { cmd: 'play' });
          return;
        }
        void this.skipNext(false);
        return;
      }

      if (prevSource !== st.sourceKind) {
        this.refreshParsedLrcForCurrentSource();
      }
      if (prevPlaying !== st.playing || prevSource !== st.sourceKind) {
        this.render();
        return;
      }
      this.updateLiveProgressDom();
    });

    let legacyMig:
      | {
          saved?: string[];
          liked?: string[];
          skip?: string[];
          block?: string[];
          playlists?: Array<{ id: string; name: string; songs: string[] }>;
        }
      | undefined;

    const [hostInfo, _sessionOk] = await Promise.all([
      hostBridge
        .invoke('host.info', {})
        .catch(() => null) as Promise<{
          platform?: 'web' | 'macos' | 'ios' | 'android';
          shellVersion?: string; initialDeepLink?: string;
          legacyMigration?: typeof legacyMig;
        } | null>,
      this.restoreSavedSession(),
    ]);

    if (hostInfo) {
      if (hostInfo.platform && this.corpus.platform === 'web') {
        this.corpus.platform = hostInfo.platform;
      }
      if (this.corpus.iosYoutubeOnly) {
        this.preferYoutube = true;
        this.feedPrefs.allowVideo = true;
        this.feedPrefs.allowAudio = false;
      }
      if (hostInfo.shellVersion) {
        this.shellVersion = hostInfo.shellVersion;
      }
      legacyMig = hostInfo.legacyMigration;
      this.applyDocumentPrefs();
    }

    this.seedSessionSeenFromStore();
    if (this.feedPrefs.blockedArtists.size > 0) {
      for (const a of this.feedPrefs.blockedArtists) {
        this.store.state.artistPrefs.block.add(a);
      }
      this.feedPrefs.blockedArtists.clear();
      this.saveFeedPrefs();
      void this.store.persist();
    }
    if (legacyMig) {
      for (const sid of legacyMig.saved || []) this.store.state.reactions.favorite.add(sid);
      for (const sid of legacyMig.liked || []) this.store.state.reactions.like.add(sid);
      for (const sid of legacyMig.skip || []) this.store.state.reactions.skip.add(sid);
      for (const ar of legacyMig.block || []) {
        if (ar) this.store.state.artistPrefs.block.add(ar);
      }
      for (const pl of legacyMig.playlists || []) {
        if (!this.store.state.playlists.has(pl.id)) {
          await this.store.createOrUpdatePlaylist(pl.name, pl.songs, pl.id);
        }
      }
      void this.store.persist();
    }
    await this.corpus.loadHotIndex(undefined, {
      onBackgroundUpdate: () => {
        this.rebuildDailyMixes();
        this.render();
      },
    });
    resumeEmailLogin(this);
    bindDeepLinks(this, hostInfo?.initialDeepLink);
    void this.refreshCommunitySongs();
    installCatalogDeltaRefresh(() => this.refreshCatalogDelta());
    installProjectorKeys(this); // 歌词投屏的键盘翻页
    this.rebuildDailyMixes();
    const firstMix = this.dailyMixes[0];
    if (firstMix && firstMix.songs.length > 0) {
      const recentHead = new Set(this.store.state.recentSongIds.slice(0, 20));
      const freshIdx = firstMix.songs.findIndex((s) => !recentHead.has(s.id));
      await this.startContextPlayback(
        firstMix.songs,
        freshIdx >= 0 ? freshIdx : 0,
        this.t(firstMix.titleZh, firstMix.titleEn),
        true,
        firstMix.lane,
        false,
      );
    }
    if (new URLSearchParams(window.location.search).get('feed') === '1') {
      await this.launchDouyinFeed(true);
    }
    const urlProposal = parseImportSetlistFromUrl(window.location.search);
    if (urlProposal) {
      this.mcpProposals = [urlProposal, ...this.mcpProposals];
      this.route = 'account';
    }
    if (this.authToken && !this.corpus.iosYoutubeOnly) {
      void this.refreshMcpInbox();
    }
    installTovCoreAgentBridge({
      searchSongs: (query, limit = 10) =>
        this.corpus.querySongs({ q: query, limit: Math.max(1, Math.min(30, limit)) }).items.map((s) => ({
          id: s.id,
          title: s.title,
          artist: s.artist,
          score: s.score,
        })),
      playSong: async (songId) => {
        const song = this.corpus.getSongById(songId);
        if (!song) return false;
        await this.startContextPlayback([song], 0, song.title, false, 'agent', true);
        return true;
      },
      listPlaylists: async () =>
        [...this.store.state.playlists.entries()]
          .filter(([, p]) => !p.deleted)
          .map(([id, p]) => ({ id, name: p.name, songIds: p.songIds })),
      stageSetlistProposal: (title, songIds, kind = 'worship_setlist') => {
        this.mcpProposals = [
          {
            proposalId: `agent_${Date.now().toString(36)}`,
            kind,
            title,
            songIds: songIds.slice(0, 30),
            notes: '由浏览器 AI 代理提交，确认后生效',
            source: 'webmcp-agent',
            status: 'pending',
            createdAt: Date.now(),
            fromUrl: true,
          },
          ...this.mcpProposals,
        ];
        this.route = 'account';
        this.render();
      },
      openRoute: (route) => {
        this.route = route;
        this.render();
      },
    });
    this.render();
    hostBridge.confirmDomBootHealthy();
    this.corpus.scheduleIdleSearchKeysBuild();
    void this.refreshMetrics().then(() => {
      if (this.route === 'account') this.render();
    });
  }

  async refreshMcpInbox(this: TovCoreSpotifyV2): Promise<void> {
    if (!this.authToken) return;
    this.mcpInboxLoading = true;
    try {
      const [remote, tokens] = await Promise.all([
        fetchMcpInboxProposals(this.authToken),
        fetchMcpTokens(this.authToken),
      ]);
      const urlOnly = this.mcpProposals.filter((p) => p.fromUrl);
      this.mcpProposals = [...urlOnly, ...remote];
      this.mcpTokens = tokens;
    } finally {
      this.mcpInboxLoading = false;
      this.render();
    }
  }

  async refreshCatalogDelta(this: TovCoreSpotifyV2): Promise<void> {
    const changed = await this.corpus.fetchAndMergeCatalogDelta();
    if (changed > 0) this.render();
  }

  rebuildDailyMixes(this: TovCoreSpotifyV2): void {
    this.dailyMixes = this.corpus.buildDailyMixes({
      weights: this.currentWeights(),
      favIds: this.store.state.reactions.favorite,
      moreIds: this.store.state.reactions.more,
      skipIds: this.store.state.reactions.skip,
      blockedArtists: this.store.state.artistPrefs.block,
      lessArtists: this.store.state.artistPrefs.less,
      recentIds: this.store.state.recentSongIds,
    });
  }

  async restoreSavedSession(this: TovCoreSpotifyV2): Promise<void> {
    try {
      const savedUserId = localStorage.getItem('tov_v2_uid');
      const savedEmail = localStorage.getItem('tov_v2_email');
      if (savedUserId && savedEmail) {
        const kc = (await hostBridge.invoke('keychain.get', { accountKey: savedUserId })) as {
          token?: string | null;
        };
        const parsed = parseStoredSession(kc?.token);
        if (parsed && parsed.userId === savedUserId) {
          this.sessionMgr.setSession(parsed);
          this.authUserId = parsed.userId;
          this.authEmail = parsed.email || savedEmail;
          this.authToken = parsed.accessToken;
          await this.store.mountScope(savedUserId);
          void this.syncWithGateway();
          return;
        }
      }
      // 未登录本机时，探测 iOS 同团队共享钥匙串（YOUR_APPLE_TEAM_ID.me.askbible.shared）在后台静默兑换 TovCore 会话，不阻塞冷启动首屏
      void (async () => {
        try {
          const sharedKc = (await hostBridge.invoke('keychain.get', {
            accountKey: '__shared_passport__',
          })) as { token?: string | null };
          if (sharedKc?.token && !this.authUserId) {
            const sharedObj = JSON.parse(sharedKc.token) as { sessionToken?: string };
            if (sharedObj?.sessionToken && /^[a-f0-9]{64}$/i.test(sharedObj.sessionToken)) {
              const exchanged = await this.sessionMgr.exchangePassportSso({
                passportToken: sharedObj.sessionToken,
                platform: 'tovcore-v2-shared-kc',
              });
              if (exchanged) {
                await this.store.mountScope(exchanged.userId);
                this.rebuildDailyMixes();
                void this.syncWithGateway();
                this.render();
              }
            }
          }
        } catch {}
      })();
    } catch {}
    await this.store.mountScope('guest');
  }

  async refreshMetrics(this: TovCoreSpotifyV2): Promise<void> {
    try {
      this.metrics = (await hostBridge.invoke('system.metrics', {})) as HostMetricsSnapshot;
    } catch {}
  }

  // ==========================================================================
  // Spotify Two-Layer Queue + Weighted Shuffle + Endless Autoplay
  // ==========================================================================
  peekNextTrack(this: TovCoreSpotifyV2): SongView | null {
    if (this.userQueue.length > 0) return this.userQueue[0]!;
    if (this.contextIdx + 1 < this.contextQueue.length) return this.contextQueue[this.contextIdx + 1]!;
    return null;
  }
}
