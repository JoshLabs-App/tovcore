/**
 * TovCore V2 — Single Authoritative Protocol & Data Contract
 * Shared across Compiler, Edge Gateway Worker, Offline UI Bundle, and Native Media Micro-Kernels.
 */

// ============================================================================
// 1. Bitmask Flags for Columnar Hot Index
// ============================================================================
export const SongFlags = {
  LANG_MASK: 0b11,
  LANG_ZH: 0,
  LANG_EN: 1,
  LANG_KO: 2,
  LANG_JA: 3,
  TEMPO_FAST: 1 << 2,   // 4
  TEMPO_SLOW: 1 << 3,   // 8
  HAS_EVAL: 1 << 4,     // 16
  IS_BETHEL: 1 << 5,    // 32 (D-428: blocked from playback when bethelPlay === false)
  BIBLE_TEXT: 1 << 6,   // 64 (D-214: verbatim scripture song)
  YT_USER: 1 << 7,      // 128
  // Upper bitfields packed into same uint32 (0 extra bytes in hot-index):
  // bits 8..10 : primary style index (0 = none, 1..6 = styles[idx-1])
  // bits 11..12: lyric focus index (0 = none, 1 = god, 2 = dialog, 3 = self)
  // bits 13..15: era index (0 = none, 1 = hymn, 2 = classic, 3 = 2000s, 4 = 2010s, 5 = recent)
  STYLE_SHIFT: 8,
  STYLE_MASK: 0b111,
  FOCUS_SHIFT: 11,
  FOCUS_MASK: 0b11,
  ERA_SHIFT: 13,
  ERA_MASK: 0b111,
} as const;

/**
 * Columnar Song Row Tuple (12 compact primitives instead of 35 verbose JSON keys):
 * [0] id          : string ("t01", "20105", "en-3c3cd582", "yt-...")
 * [1] title       : string
 * [2] titleEn     : string ("" if none)
 * [3] artistIdx   : number (index into dicts.artists)
 * [4] scoreDeci   : number (e.g. 90 = 9.0, -1 = unrated)
 * [5] flags       : number (SongFlags bitmask)
 * [6] audioId     : string ("" if no MP3)
 * [7] youtubeId   : string ("" if no YouTube)
 * [8] channelIdx  : number (-1 if none, else index into dicts.channels)
 * [9] themeIdxs   : number[] (indices into dicts.themes)
 * [10] bookIdxs   : number[] (indices into dicts.books)
 * [11] altSearch  : string ("" unless alt_title/original_title adds extra search terms)
 */
export type SongRowTuple = [
  string,
  string,
  string,
  number,
  number,
  number,
  string,
  string,
  number,
  number[],
  number[],
  string,
];

export interface ThemeDictEntry {
  code: string;
  zh: string;
  en: string;
  group: string;
  groupEn: string;
}

export interface SceneDictEntry {
  key: string;
  zh: string;
  en: string;
  g: string;
}

export interface BookDictEntry {
  code: string;
  zh: string;
  en: string;
  count: number;
}

export interface HotIndexV2 {
  schemaVersion: 2;
  generatedAt: string;
  bethelPlay: boolean;
  dicts: {
    artists: string[];
    artistsEn: string[];
    channels: string[];
    themes: ThemeDictEntry[];
    scenes: SceneDictEntry[];
    books: BookDictEntry[];
    styles: Array<{ code: string; zh: string; en: string }>;
    focus: Array<{ code: string; zh: string; en: string }>;
  };
  popularArtistIdxs: number[];
  channelToArtistIdx?: number[];
  aliases: Record<string, string>;
  added?: Record<string, string>;
  rows: SongRowTuple[];
}

export interface CatalogDeltaV2 {
  schemaVersion: 2;
  generatedAt: string;
  since: string;
  dicts: {
    artists: string[];
    artistsEn: string[];
    channels: string[];
  };
  aliases?: Record<string, string>;
  added: Record<string, string>;
  rows: SongRowTuple[];
  details?: Record<string, { eval?: TheologicalEvalV2; meta?: SongExtraMetaV2 }>;
  verses?: Record<string, VerseEntryV2>;
}

// ============================================================================
// 2. Cold Detail Shards (1,024 Hash Buckets on R2/CDN)
// ============================================================================
export interface EvalHitV2 {
  code: string;
  line?: string;
  why: string;
}

export interface TheologicalEvalV2 {
  score: number;
  rubricVersion: string;
  sub?: {
    B: number;
    F: number;
    C: number;
    R?: number;
    U?: number;
    U_codes?: string[];
  };
  summary: string;
  biblicalReason?: string;
  focusReason?: string;
  clarityReason?: string;
  focusQuestions?: Record<string, string>;
  hits?: EvalHitV2[];
  scriptureRefs?: string[];
  contentTags?: string[];
  en?: {
    title_en?: string;
    summary?: string;
    biblical_reason?: string;
    focus_reason?: string;
    clarity_reason?: string;
    focus_questions?: Record<string, string>;
    hits?: Array<{ code: string; why: string }>;
  } | null;
}

export interface PerformerV2 {
  id: string;
  artist: string;
  audio_id?: string;
  youtube?: string;
  youtube_channel?: string;
}

export interface SongExtraMetaV2 {
  altTitle?: string;
  lyricist?: string;
  composer?: string;
  translator?: string;
  year?: string;
  publisher?: string;
  albums?: string[];
  scripture?: string[];
  scenes?: string[];
  era?: string;
  bethel?: string;
  bethelEn?: string;
  bibleText?: { cov: number; refs: string[] };
  performers?: PerformerV2[];
}

export interface VerseEntryV2 {
  ref: string;
  slug: string | null;
  zh: Array<[string, string]>;
  en: Array<[string, string]>;
}

export interface DetailShardFileV2 {
  shard: number;
  songs: Record<
    string,
    {
      eval?: TheologicalEvalV2;
      meta?: SongExtraMetaV2;
    }
  >;
  verses: Record<string, VerseEntryV2>;
}

export interface TovManifestV2 {
  schemaVersion: 2;
  generatedAt: string;
  bundle: {
    version: string;
    entry: string;
    sha256: string;
    bytes: number;
  };
  hotIndex: {
    url: string;
    sha256: string;
    bytes: number;
    gzipBytes: number;
    songCount: number;
    evalCount: number;
  };
  detailShards: {
    prefix: string;
    shardCount: number;
    totalBytes: number;
  };
  lyricsBase: string;
}

// ============================================================================
// 3. Unified Single Edge Gateway Protocol (Server-Authoritative Seq + Outbox)
// ============================================================================
export type ReactionKind = 'favorite' | 'like' | 'more' | 'skip';
export type ArtistPrefKind = 'less' | 'block';

export type SyncOpPayloadMap = {
  'reaction.set': {
    songId: string;
    kind: ReactionKind;
    active: boolean;
  };
  'artist.pref': {
    artist: string;
    kind: ArtistPrefKind;
    active: boolean;
  };
  'playlist.upsert': {
    playlistId: string;
    name: string;
    songIds: string[];
    isPublic?: boolean;
    plan?: PlaylistPlanV2;
  };
  'playlist.delete': {
    playlistId: string;
  };
};

export type SyncOpType = keyof SyncOpPayloadMap;

export interface SyncOpV2<K extends SyncOpType = SyncOpType> {
  opId: string;
  type: K;
  payload: SyncOpPayloadMap[K];
  clientCreatedAt: number;
}

export interface PlaylistExtEntryV2 {
  t: string;
  a?: string;
  u?: string;
  v?: string;
  lyr?: string;
  k?: 'yt' | 'audio' | 'upload';
}

export interface PlaylistPlanV2 {
  theme?: string;
  text?: string;
  slots?: Record<string, string>;
  kind?: string;
  videos?: Record<string, string>;
  ext?: Record<string, PlaylistExtEntryV2>;
  [k: string]: unknown;
}

export interface PlaylistRecordV2 {
  playlistId: string;
  name: string;
  songIds: string[];
  isPublic: boolean;
  publicCode: string | null;
  deleted: boolean;
  updatedSeq: number;
  updatedAt?: number;
  plan?: PlaylistPlanV2;
}

export interface UserSnapshotV2 {
  userId: string;
  email: string;
  displayName: string;
  serverSeq: number;
  reactions: Record<ReactionKind, string[]>;
  artistPrefs?: Record<ArtistPrefKind, string[]>;
  playlists: Record<string, PlaylistRecordV2>;
}

export interface PushSyncRequestV2 {
  ops: SyncOpV2[];
  sinceSeq: number;
}

export interface PushSyncResponseV2 {
  ok: true;
  appliedOpIds: string[];
  rejectedOps: Array<{ opId: string; reason: string }>;
  serverSeq: number;
  snapshot?: UserSnapshotV2;
}

export interface CommitOriginalRequestV2 {
  requestId: string;
  title: string;
  credits: string;
  lang: 'zh' | 'en';
  lyrics: string;
  chords?: string;
  note?: string;
  declared: boolean;
  stagedUploadIds: string[];
}

export interface CommitOriginalResponseV2 {
  ok: true;
  code: string;
  requestId: string;
  idempotentReplay: boolean;
  attachedKeys: string[];
}

// ============================================================================
// 4. Native Media Micro-Kernel Bridge (12 Pure Typed Actions, JoshBox Style)
// ============================================================================
export interface HostMetricsSnapshot {
  platform: 'macos' | 'ios' | 'android' | 'web';
  shellVersion: string;
  nativeAudio: boolean;
  physFootprintMB: number;
  cpuPercent: number;
  cachedAudioCount: number;
  cachedAudioBytes: number;
}

export interface NativePlaybackState {
  songId: string;
  title: string;
  artist: string;
  sourceKind: 'mp3' | 'youtube' | 'none';
  playing: boolean;
  positionSec: number;
  durationSec: number;
  usingCachedFile: boolean;
  error: string | null;
  ended?: boolean;
}

export interface PackUpdateResult {
  type: 'update';
  channel: 'pack' | 'native';
  status: 'applied' | 'latest' | 'error';
  bundleId: string;
  version?: string;
  downloadedFiles?: number;
  reusedFiles?: number;
  hostUpgradeNeeded?: boolean;
  readyToSwap?: boolean;
  track?: string;
  packChannel?: 'stable' | 'preview';
  manual?: boolean;
  message?: string;
}

export type TovHostRequestMap = {
  'host.info': Record<string, never>;
  'host.theme': {
    theme: 'dark' | 'light';
    backgroundHex?: string;
  };
  'host.ytConfig': {
    embedHost?: string;
    refererOrigin?: string;
    iframeApiUrl?: string;
    controllerScript?: string;
    playerVars?: Record<string, string | number>;
  };
  'host.setDataMirrors': {
    origins: string[];
  };
  'host.sheet': {
    open: boolean;
    interceptBack?: boolean;
    topHex?: string;
    bottomHex?: string;
    ytRect?: { x: number; y: number; w: number; h: number } | null;
    ytUnderWebView?: boolean;
    immersiveFullscreen?: boolean;
    blurLevel?: number;
    orientation?: 'landscape' | 'portrait' | 'unspecified';
  };
  'pack.checkUpdate': {
    manual?: boolean;
  };
  'pack.bootHealthy': {
    bundleId?: string;
  };
  'pack.bootFailed': {
    reason: string;
    bundleId?: string;
  };
  'pack.commitPending': Record<string, never>;
  'pack.setChannel': {
    channel: 'stable' | 'preview';
  };
  'pack.setBases': {
    bases: string[];
  };
  'app.checkUpdate': {
    manual?: boolean;
  };
  'player.load': {
    songId: string;
    title: string;
    artist: string;
    sourceKind: 'mp3' | 'youtube';
    audioUrl?: string;
    fallbackAudioUrl?: string;
    youtubeId?: string;
    allowAudioFallback?: boolean;
    allowVideoFallback?: boolean;
    autoplay: boolean;
  };
  'player.preloadNext': {
    audioUrl?: string;
  };
  'player.control': {
    cmd: 'play' | 'pause' | 'toggle' | 'seek' | 'stop';
    positionSec?: number;
  };
  'player.state': Record<string, never>;
  'audioCache.pin': {
    songId: string;
    audioUrl: string;
    fallbackUrl?: string;
  };
  'audioCache.remove': {
    songId: string;
  };
  'audioCache.list': Record<string, never>;
  'keychain.get': {
    accountKey: string;
  };
  'keychain.set': {
    accountKey: string;
    token: string | null;
  };
  'bundle.checkUpdate': {
    manifestUrl: string;
  };
  'system.metrics': Record<string, never>;
  'system.share': {
    title: string;
    url: string;
    text?: string;
    imageDataUrl?: string;
    fileDataBase64?: string;
    fileName?: string;
    mimeType?: string;
  };
  'system.openExternal': {
    url: string;
  };
  'system.copyText': {
    text: string;
  };
  'system.keepAwake': {
    enabled: boolean;
  };
  'system.haptic': {
    style?: 'light' | 'medium' | 'heavy' | 'selection';
  };
};

export type TovHostAction = keyof TovHostRequestMap;
