// ImportSongsPanel 客户端脚本的数据模型与纯函数（从 ImportSongsPanel.astro 原样拆出）
import { EXT_ARTIST_MAX_CHARS, EXT_TITLE_MAX_CHARS, type ExtTrackMap } from '../../lib/ext-tracks';
import { isBethelText, isBethelVid } from '../../scripts/audio-client';
import { t, h } from '../../scripts/i18n';
import { PICK_CUR_KEY, createPlaylist, playlists, type Playlist } from '../../scripts/store';
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export interface DraftItem {
  key: string;
  source: 'paste' | 'manual' | 'upload';
  kind: 'catalog' | 'yt' | 'audio' | 'upload';
  id: string;
  vid?: string;
  url?: string;
  title: string;
  artist: string;
  lyr: string;
  score?: number;
  insecureHttp?: boolean;
  blocked?: boolean;
  blockReason?: string;
  audioPath?: string;
  publicUpload?: boolean;
  embedWarn?: boolean;
  loadingMeta?: boolean;
  userEditedTitle?: boolean;
  userEditedArtist?: boolean;
  discard?: () => Promise<void>;
}

export interface SavedSnapshot {
  playlistId: string;
  createdNew: boolean;
  prevSongs: string[];
  prevPlan?: Playlist['plan'];
  prevCurPick?: string | null;
  uploadedUrls: string[];
  discards: Map<string, () => Promise<void>>;
  publishedIds: string[];
}

export type OembedResult = { title: string; author: string; forbidden?: boolean } | null;
const oembedCache = new Map<string, OembedResult>();

export async function fetchYoutubeOembed(vid: string): Promise<OembedResult> {
  if (oembedCache.has(vid)) return oembedCache.get(vid)!;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${vid}`)}&format=json`;
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) {
      const forbidden = res.status === 401 || res.status === 403 || res.status === 404;
      const out = forbidden ? { title: '', author: '', forbidden: true } : null;
      oembedCache.set(vid, out);
      return out;
    }
    const data = await res.json();
    const out = {
      title: typeof data?.title === 'string' ? data.title.trim().slice(0, EXT_TITLE_MAX_CHARS) : '',
      author: typeof data?.author_name === 'string' ? data.author_name.trim().slice(0, EXT_ARTIST_MAX_CHARS) : '',
    };
    oembedCache.set(vid, out);
    return out;
  } catch {
    return null;
  }
}

export function newPickSetlist(songs: string[] = [], videos?: Record<string, string>, ext?: ExtTrackMap): Playlist {
  const base = t('选歌单', 'Setlist');
  const names = new Set(playlists().map((p) => p.name));
  let n = 1;
  while (names.has(n === 1 ? base : `${base} · ${n}`)) n++;
  const plan: Playlist['plan'] = {
    theme: '',
    text: '',
    slots: {},
    kind: 'set',
    ...(videos && Object.keys(videos).length ? { videos } : {}),
    ...(ext ? { ext } : {}),
  };
  const p = createPlaylist(n === 1 ? base : `${base} · ${n}`, songs, plan);
  try { localStorage.setItem(PICK_CUR_KEY, p.id); } catch {}
  return p;
}

export function checkBethel(it: DraftItem) {
  if (it.kind === 'catalog') {
    it.blocked = false;
    it.blockReason = undefined;
    return;
  }
  if (it.vid && isBethelVid(it.vid)) {
    it.blocked = true;
    it.blockReason = t('该视频属于 Bethel 过滤名单，本站不收录也不播放', 'Blocked: Bethel filter applies to this video');
    return;
  }
  if (isBethelText(it.title, it.artist, it.url)) {
    it.blocked = true;
    it.blockReason = t('命中 Bethel 过滤名单（标题/音乐人/链接），本站不收录也不播放', 'Blocked: matches Bethel filter (title/artist/URL)');
    return;
  }
  it.blocked = false;
  it.blockReason = undefined;
}

export function badgeFor(it: DraftItem): string {
  if (it.blocked) return `<span class="imp-badge imp-badge--err">${h('已拦截 · Bethel', 'Blocked · Bethel')}</span>`;
  if (it.kind === 'catalog') {
    const sc = it.score ? ` · ${it.score.toFixed(1)}` : '';
    return `<span class="imp-badge imp-badge--ok">${h(`✓ 曲库已有${sc}`, `✓ In catalog${sc}`)}</span>`;
  }
  if (it.kind === 'yt') return `<span class="imp-badge imp-badge--yt">${h('YouTube 外链 · 未评鉴', 'YouTube · Unreviewed')}</span>`;
  if (it.kind === 'upload') return `<span class="imp-badge imp-badge--up">${it.publicUpload ? h('自传音频 · 同步最新收录', 'Upload · Published to New') : h('自传音频 · 仅本机', 'Upload · Private')}</span>`;
  return `<span class="imp-badge imp-badge--aud">${h('外部音频链接', 'External audio URL')}</span>`;
}
