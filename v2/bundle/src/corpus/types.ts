/** CorpusEngine 公共类型与常量（从 corpus.ts 原样拆出） */
export interface SongView {
  rowIdx: number;
  id: string;
  title: string;
  titleEn: string;
  artist: string;
  artistEn: string;
  artistIdx: number;
  score: number | null;
  lang: 'zh' | 'en' | 'ko' | 'ja';
  tempo: 'f' | 's' | '';
  styleCode: string;
  focusCode: string;
  eraCode: string;
  hasEval: boolean;
  isBethel: boolean;
  isBibleText: boolean;
  audioId: string;
  youtubeId: string;
  youtubeChannel: string;
  playable: boolean;
  themeIdxs: number[];
  bookIdxs: number[];
  explorePick?: boolean;
  externalAudioUrl?: string;
  isCommunity?: boolean;
  communityKind?: 'youtube' | 'audio_url' | 'upload';
  lyricsText?: string;
  added?: string;
}

export interface WorshipMixCard {
  id: string;
  badge: string;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
  lane: string;
  isExplore?: boolean;
  songs: SongView[];
}

export interface FeedRadioPrefs {
  station: 'mine' | 'saved' | 'playlists';
  skipSaved: boolean;
  slow: boolean;
  fast: boolean;
  allowVideo: boolean;
  allowAudio: boolean;
  langs: Set<'zh' | 'en' | 'ko' | 'ja'>;
  focus: Set<string>;
  minTheo: number;
  blockedArtists: Set<string>;
}

export interface FeedPoolCounts {
  matched: number;
  video: number;
  audio: number;
  slow: number;
  fast: number;
  zh: number;
  en: number;
  ko: number;
  ja: number;
  theo7: number;
  theo8: number;
  theo9: number;
  theoAny: number;
}

export interface StaticLyricShardEntry {
  /** 网络没取到（不是「没有歌词」）；调用方可稍后重试 */
  fetchFailed?: boolean;
  l?: Array<{ id: number; kind: string; lang: string; body: string; note: string | null }>;
  t?: Array<{
    lang: string;
    lrc: string;
    trans: string | null;
    zanmei_id?: string | null;
    youtube?: string | null;
  }>;
}


export const OFFLINE_IDB_NAME = 'tov_v2_offline_dictionary';
export const DELTA_STORAGE_KEY = 'tov_v2_catalog_delta_v1';
export const ERA_CODES = ['', 'hymn', 'classic', '2000s', '2010s', 'recent'];
