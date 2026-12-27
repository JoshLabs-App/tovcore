/**
 * TovCore V2 — 100% Spotify Spatial, Visual & Playback Parity (Sanctuary Purple Palette)
 *
 * Every screen, proportion, gesture, SVG icon, horizontal shelf, white Search bar,
 * gradient tab scrim, immersive Now-Playing sheet, Two-Layer Queue, Endless Autoplay,
 * and 2-Skip Pivot matches Spotify — with TovCore's Purple/Gold brand palette & Theological Core.
 */
import { isTvPin } from '../../../web/src/lib/tv-pin.ts';
import type { ArtistPrefKind, DetailShardFileV2, HostMetricsSnapshot, NativePlaybackState } from '../../shared/protocol.ts';
import { hostBridge } from './bridge.ts';
import { patchToastSlots } from './app/dom-patch.ts';
import { mountForegroundResume } from './app/foreground-resume.ts';
import { CorpusEngine, type FeedRadioPrefs, type SongView, type StaticLyricShardEntry, type WorshipMixCard } from './corpus.ts';
import { IsolatedAccountStore } from './db.ts';
import { CloudSessionManager, serializeSession } from './cloud-sync.ts';
import { GroupLiveHostV2 } from './group-live-ui.ts';
import { TvCastSession, type TvCastDevice, type TvCastState, type TvCastTargetV2 } from './tv-cast.ts';
import { type McpProposalItem, type McpTokenSummary } from './mcp-inbox.ts';
import { type CenterRoute, type RightMode, type UiLang, type HomeChip, type LibChip, type ParsedLrcLine } from './app/helpers.ts';
import { AppMethods01 } from './app/methods-01.ts';
import { AppMethods02 } from './app/methods-02.ts';
import { AppMethods03 } from './app/methods-03.ts';
import { AppMethods04 } from './app/methods-04.ts';
import { AppMethods05 } from './app/methods-05.ts';
import { AppMethods06 } from './app/methods-06.ts';
import { AppMethods07 } from './app/methods-07.ts';
import { AppMethods08 } from './app/methods-08.ts';
import { AppMethods09 } from './app/methods-09.ts';
import { AppMethods10 } from './app/methods-10.ts';
import { AppMethods11 } from './app/methods-11.ts';
import { AppMethods12 } from './app/methods-12.ts';
import { AppMethods13 } from './app/methods-13.ts';
import { AppMethods14, type LyricSearchState, type SongKeyState } from './app/lyric-search-ui.ts';
import type { LyricSearcher } from '../../shared/lyric-search.ts';

class TovCoreSpotifyV2 {
  readonly corpus: CorpusEngine;
  readonly store = new IsolatedAccountStore();
  readonly gatewayBase: string;

  route: CenterRoute = 'home';
  prevRoute: CenterRoute = 'home';
  homeChip: HomeChip = 'all';
  libChip: LibChip = 'playlists';
  rightMode: RightMode = 'review';
  mobileSheetOpen = false;
  mobileQueueOpen = false;
  uiLang: UiLang = 'zh';

  // Spotify Two-Layer Queue + Current Now-Playing Track
  nowPlaying: SongView | null = null;
  userQueue: SongView[] = [];
  contextQueue: SongView[] = [];
  contextIdx = 0;
  contextTitle = '神学严选电台';
  contextIsRadio = true;
  playingPlaylistId: string | null = null;
  contextLane = '';
  playHistoryStack: SongView[] = [];
  maxVisitedContextIdx = 0;
  currentHeard3s = false;
  preferYoutube = false;
  shuffleOn = false;
  repeatMode: 'off' | 'all' | 'one' = 'off';
  unshuffledContextQueue: SongView[] = [];
  consecutiveRadioSkips = 0;
  viewingArtistIdx: number | null = null;
  actionSheetSongId: string | null = null;
  playlistPickerSongId: string | null = null;
  playlistAddSearchOpen = false;
  playlistAddSearchQuery = '';
  stopChoiceSongId: string | null = null;
  createSheetOpen = false;
  feedOpen = false;
  feedDrawerOpen = false;
  feedReviewOpen = false;
  feedPlaylistPickerOpen = false;
  feedStopMenuOpen = false;
  feedSleepMenuOpen = false;
  feedQueueOpen = false;
  feedVideoAspect: 0 | 1 | 2 = 0; // 0 = 16:9, 1 = 1:1, 2 = 9:16 (1:1 V1 ImmersiveRadio.kt:58)
  feedPauseHint = false;
  feedExcerptIdx = 0;
  feedLandscapeLock = false;
  feedLandStyleOpen = false;
  feedLandSide: 0 | 1 | 2 = 0; // 0 = closed, 1 = left 电台设置, 2 = right 音乐人
  fullVideoFill = true; // V1 fullVideoFill: true = 铺满无黑边, false = 原比例 16:9
  fullLyricLevel = 2; // V1 fullLyricLevel: 0 = 关, 1..4 = 4 档字号
  fullLyricPos: 0 | 1 | 2 = 2; // V1 fullLyricPos: 0 = 居上, 1 = 居中, 2 = 居下
  fullLyricBlur: 0 | 1 | 2 | 3 = 0; // V1 fullLyricBlur: 0 = 关, 1 = 弱, 2 = 中, 3 = 强
  fullVerseOn = true;
  stageCustomScripture = '';
  stageVerseActiveKey = '';
  stageVerseFaded = false;
  stageVerseTimer: ReturnType<typeof setTimeout> | null = null;
  feedDblTapStar = false;
  feedDblTapSave = false;
  feedDblTapTimer1: ReturnType<typeof setTimeout> | null = null;
  feedDblTapTimer2: ReturnType<typeof setTimeout> | null = null;
  sleepTimerEndMs: number | null = null;
  sleepEndOfSong = false;
  feedPrefs: FeedRadioPrefs = {
    station: 'mine',
    skipSaved: false,
    slow: true,
    fast: true,
    allowVideo: true,
    allowAudio: true,
    langs: new Set<'zh' | 'en' | 'ko' | 'ja'>(['en', 'zh', 'ko', 'ja']),
    focus: new Set<string>(),
    minTheo: 7,
    blockedArtists: new Set<string>(),
  };
  activeLrcIdx = -1;
  sheetTouchStartY = 0;
  touchStartX = 0;
  miniTouchId: number | null = null;
  feedTouchId: number | null = null;
  feedTouchX = 0;
  feedTouchY = 0;
  feedLastTapMs = 0;
  feedTapTimer: ReturnType<typeof setTimeout> | null = null;
  lastFeedStepMs = 0;
  skipInFlight = false;
  wheelLatched = false;
  wheelLastDir = 0;
  wheelIdleTimer: ReturnType<typeof setTimeout> | null = null;
  trackLoadSeq = 0;
  lastTrackActivateMs = 0;
  errorSkipTimer: ReturnType<typeof setTimeout> | null = null;
  sessionSeenIds = new Set<string>();
  sessionSeenOrder: string[] = [];
  recentSkippedArtistIdxs: number[] = [];

  playback: NativePlaybackState = {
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

  dailyMixes: WorshipMixCard[] = [];
  viewingContextTitle = '';
  viewingContextSub = '';
  viewingContextSongs: SongView[] = [];
  viewingPlaylistId: string | null = null;

  searchQuery = '';
  /** 搜索页「快歌 / 慢歌」筛选（按聚会环节估算） */
  searchTempo: 'all' | 'f' | 's' = 'all';
  /** 搜索页「调性」筛选：'' = 不筛；其余是 G / Bb 这样的调名（估算，见 shared/song-keys.ts） */
  searchKey = '';
  songKeys: SongKeyState = { status: 'idle', table: null };
  /** 歌词片段检索：当前搜索词的结果 / 状态（索引与规则见 shared/lyric-search.ts） */
  lyricSearch: LyricSearchState | null = null;
  lyricSearcher: LyricSearcher | null = null;
  selectedArtistIdx: number | null = null;
  selectedThemeIdx: number | null = null;
  selectedBookIdx: number | null = null;
  libFilterQ = '';
  libSort: 'recent' | 'name' = 'recent';

  activeDetail: DetailShardFileV2['songs'][string] | null = null;
  activeVerses: DetailShardFileV2['verses'] = {};
  activeLyrics: StaticLyricShardEntry | null = null;
  parsedLrc: ParsedLrcLine[] = [];
  detailForSongId = '';
  /** 歌词投屏开着没；歌词页每次重绘时按「当前这首」现算，切歌 / 歌词后到都跟得上 */
  projectorOpen = false;
  projectorSongId = '';
  projectorSlideIdx = 0;

  coverCache = new Map<string, string>();

  toastText = '';
  undoState:
    | { kind: 'taste'; key: string; old: number; atMs: number }
    | {
        kind: 'song-skip';
        songId: string;
        wasSkipped: boolean;
        artistKey?: string;
        oldArtistWeight?: number;
        atMs: number;
      }
    | {
        kind: 'artist-pref';
        artist: string;
        prevPref: ArtistPrefKind | 'none';
        atMs: number;
      }
    | null = null;
  consecutivePlayErrors = 0;
  lastHandledErrorKey = '';

  authEmail: string | null = null;
  authUserId: string | null = null;
  authToken: string | null = null;
  readonly sessionMgr: CloudSessionManager;
  readonly tvCast = new TvCastSession();
  readonly groupLive = new GroupLiveHostV2(
    () => { this.syncNativeSheetBridge(); this.render(); },
    (msg) => { this.toastText = msg; this.render(); },
  );
  tvCastModalOpen = false;
  tvCastTarget: TvCastTargetV2 | null = null;
  tvCastPin = '';
  tvCastStatus = '';
  tvCastDevices: TvCastDevice[] = [];
  tvCastState: TvCastState | null = null;
  importModalOpen = false;
  pwaInstallGuideOpen = false;
  importTargetPlaylistId: string | null = null;
  importNewPlaylistName = '';
  importInputText = '';
  importSubmitMode: 'add' | 'play' | 'tv' = 'play';
  importMetaCache = new Map<string, { title: string; artist: string; loading?: boolean }>();
  importUserTitles = new Map<string, string>();
  importBusy = false;
  importStatus = '';
  importStatusError = false;
  newShelfRatedOnly = false;
  pendingOtpEmail = '';
  linkPick = 0;
  linkGone = false;
  linkOnly = false;
  devCodeHint = '';
  offlineDownloading = false;
  offlineProgressText = '';
  checkingUpdate = false;
  shellVersion = '2.1.13';
  origRequestId = `req_${Date.now().toString(36)}`;
  metrics: HostMetricsSnapshot | null = null;
  mcpProposals: McpProposalItem[] = [];
  mcpInboxLoading = false;

  mcpTokens: McpTokenSummary[] = [];
  latestMcpToken: string | null = null;

  preloadTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const params = new URLSearchParams(window.location.search);
    const isCustomScheme =
      window.location.protocol === 'tov:' ||
      !window.location.origin ||
      window.location.origin === 'null';
    const isAndroidLocal = window.location.host === 'appassets.tovcore.local';
    const defaultOrigin = isCustomScheme ? 'http://127.0.0.1:4329' : window.location.origin;
    this.gatewayBase = params.get('gateway') || defaultOrigin;
    try {
      const savedPin = localStorage.getItem('tovcore:rmpin') || '';
      if (isTvPin(savedPin)) this.tvCastPin = savedPin;
    } catch {}
    this.sessionMgr = new CloudSessionManager({
      onSessionUpdated: async (next) => {
        if (next) {
          this.authUserId = next.userId;
          this.authEmail = next.email;
          this.authToken = next.accessToken;
          try {
            localStorage.setItem('tov_v2_uid', next.userId);
            localStorage.setItem('tov_v2_email', next.email);
          } catch {}
          await hostBridge.invoke('keychain.set', {
            accountKey: next.userId,
            token: serializeSession(next),
          });
          if (next.passportToken) {
            await hostBridge.invoke('keychain.set', {
              accountKey: '__shared_passport__',
              token: JSON.stringify({
                sessionToken: next.passportToken,
                expiresAt: new Date(Date.now() + 365 * 86400_000).toISOString(),
                user: { id: next.userId, email: next.email, name: next.displayName },
                updatedAtMs: Date.now(),
              }),
            });
          }
        }
      },
    });
    const corpusUrl =
      params.get('corpus') ||
      (window.location.protocol === 'tov:' ? 'tov://app/corpus' : `${defaultOrigin}/corpus`);
    const lyricsUrl = isAndroidLocal
      ? 'https://appassets.tovcore.local/lyrics/v1'
      : window.location.protocol === 'tov:'
        ? 'tov://app/lyrics/v1'
        : 'https://dl.tovcore.com/lyrics/v1';
    this.corpus = new CorpusEngine(corpusUrl, lyricsUrl);

    if (params.get('lang') === 'en') this.uiLang = 'en';
    else if (params.get('lang') === 'zh') this.uiLang = 'zh';
    else {
      try {
        const sl = localStorage.getItem('tov_v2_lang');
        if (sl === 'en' || sl === 'zh') this.uiLang = sl;
      } catch {}
    }

    if (params.get('platform') === 'ios') this.corpus.platform = 'ios';
    if (params.get('feed') === '1') this.feedOpen = true;
    const isStandalone =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(display-mode: standalone)').matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true);
    if (params.get('install') === '1' && !isStandalone && !hostBridge.isNativeShell) {
      this.pwaInstallGuideOpen = true;
      try {
        params.delete('install');
        const nextQuery = params.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
        window.history.replaceState(null, '', nextUrl);
      } catch {}
    }
    this.restoreFeedPrefs();
    this.applyDocumentPrefs();

    // V1 TimedLyrics.kt EXCERPT_MS = 6000ms auto-cycle for static 2-line lyric couplets!
    const excerptTimer = setInterval(() => {
      if (this.feedOpen && this.playback.playing && this.parsedLrc.length === 0) {
        this.feedExcerptIdx += 1;
        this.updateFeedExcerptDom();
      }
      if (this.sleepTimerEndMs && Date.now() >= this.sleepTimerEndMs) {
        this.sleepTimerEndMs = null;
        void hostBridge.invoke('player.control', { cmd: 'pause' });
        this.toastText = this.t('定时已到，已为您暂停播放', 'Sleep timer ended · Paused');
        patchToastSlots(this);
      }
    }, 6000);
    (excerptTimer as unknown as { unref?: () => void }).unref?.();

    // iOS 壳回前台无缝续播（JOSHUA 2026-12-15）：平台在 host.info 晚到后才确定，用闭包取实时值
    mountForegroundResume({ bridge: hostBridge, getPlatform: () => this.corpus.platform });
  }
}

// 方法按组拆到 ./app/methods-*.ts（纯搬移）；声明合并保留类型，下方挂回原型。
interface TovCoreSpotifyV2 extends AppMethods01, AppMethods02, AppMethods03, AppMethods04, AppMethods05, AppMethods06, AppMethods07, AppMethods08, AppMethods09, AppMethods10, AppMethods11, AppMethods12, AppMethods13, AppMethods14 {
  boot(): Promise<void>;
  triggerFeedStep(dir: 'next' | 'prev'): boolean;
  handleFeedWheel(deltaY: number): boolean;
  skipNext(byUser: boolean): Promise<void>;
  skipPrev(fromFeedGesture?: boolean): Promise<void>;
  render(): void;
  defaultGroupPlaylistName(): string;
  openImportModal(targetPlaylistId?: string | null, prefillText?: string): void;
  handleSearchQueryOrImport(rawVal: string): boolean;
  prefetchImportOembed(raw: string): Promise<void>;
  renderImportPreviewHtml(raw: string): string;
  submitImportLinks(opts: {
    rawLinks: string;
    playlistChoice?: string;
    playlistName?: string;
    customTitle?: string;
    customArtist?: string;
    mode?: 'add' | 'play' | 'tv';
  }): Promise<{ ok: boolean; added: number; published: number; playlistId?: string }>;
  openGroupSyncFromAction(act: 'open-group-sync-context' | 'open-group-sync-now' | 'open-group-sync-banner', plId?: string): void;
  openTvCastFromAction(act: 'open-tv-cast-context' | 'open-tv-cast-now'): void;
  enterV2TvStageFromCast(): Promise<void>;
}

for (const part of [AppMethods01, AppMethods02, AppMethods03, AppMethods04, AppMethods05, AppMethods06, AppMethods07, AppMethods08, AppMethods09, AppMethods10, AppMethods11, AppMethods12, AppMethods13, AppMethods14]) {
  for (const key of Object.getOwnPropertyNames(part.prototype)) {
    if (key === 'constructor') continue;
    Object.defineProperty(TovCoreSpotifyV2.prototype, key, Object.getOwnPropertyDescriptor(part.prototype, key)!);
  }
}


export { TovCoreSpotifyV2 };

if (typeof document !== 'undefined' && document.getElementById('app')) {
  void new TovCoreSpotifyV2().boot().catch((err) => hostBridge.reportBootFailed(String(err)));
}
