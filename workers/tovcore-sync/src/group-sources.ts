/**
 * 小组诗歌播放源（D-544，2026-12-27 JOSHUA：「我还有另一个功能的需求，就是这样的小组诗歌，
 * 但是是选的是YOUTUBE的视频的，或者爱赞美的音频链接的」）。
 * 版权边界：链接只播放不转存——YouTube 走官方嵌入（IFrame API），爱赞美音频直链
 * 浏览器直接播放，服务端不下载、不缓存、不代理音频文件；页面链接只解析出直链。
 */
export interface GroupSongSource {
  kind: 'youtube' | 'audio' | 'both' | 'none';
  youtubeId?: string;
  youtubeUrl?: string;
  audioUrl?: string;
  /** 爱赞美页面链接（解析成功时 audioUrl 为直链；失败时只留 pageUrl 并给 warning） */
  pageUrl?: string;
  warning?: string;
}

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
export const ZANMEI_MP3_RE = /^https:\/\/play\.(?:izanm\.org|j53\.net)\/song\/p\/(\d+)\.mp3$/i;

export function parseYouTubeId(raw: string): string | null {
  const s = String(raw || '').trim();
  if (YT_ID_RE.test(s)) return s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  if (host === 'youtu.be') {
    const id = u.pathname.split('/').filter(Boolean)[0] || '';
    return YT_ID_RE.test(id) ? id : null;
  }
  if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
    const v = u.searchParams.get('v') || '';
    if (YT_ID_RE.test(v)) return v;
    const parts = u.pathname.split('/').filter(Boolean);
    if (['shorts', 'embed', 'live', 'v'].includes(parts[0] || '') && YT_ID_RE.test(parts[1] || '')) {
      return parts[1]!;
    }
  }
  return null;
}

export function isZanmeiPageUrl(raw: string): boolean {
  try {
    const u = new URL(String(raw || '').trim());
    const host = u.hostname.replace(/^www\./, '');
    return (
      u.protocol === 'https:' &&
      (host === 'izanm.org' || host.endsWith('.izanm.org') || host === 'j53.net' || host.endsWith('.j53.net') || host === 'zanmei.ai' || host.endsWith('.zanmei.ai')) &&
      !ZANMEI_MP3_RE.test(u.href)
    );
  } catch {
    return false;
  }
}

/** 同步解析：YouTube 链接 / 爱赞美直链 / 通用 https mp3 直链。页面链接需 resolveGroupSource。 */
export function parseGroupSource(input: {
  youtubeUrl?: unknown;
  audioUrl?: unknown;
  url?: unknown;
}): GroupSongSource {
  const ytRaw = String(input.youtubeUrl || '').trim();
  const audioRaw = String(input.audioUrl || '').trim();
  const anyRaw = String(input.url || '').trim();
  let youtubeId: string | undefined;
  let audioUrl: string | undefined;
  let pageUrl: string | undefined;
  const warnings: string[] = [];

  const takeAny = (s: string) => {
    if (!s) return;
    const id = parseYouTubeId(s);
    if (id) {
      youtubeId = id;
      return;
    }
    if (ZANMEI_MP3_RE.test(s) || /^https:\/\/[^\s]+\.(mp3|m4a)(\?[^\s]*)?$/i.test(s)) {
      audioUrl = s;
      return;
    }
    if (isZanmeiPageUrl(s)) {
      pageUrl = s;
      return;
    }
    warnings.push(`无法识别的播放链接：${s.slice(0, 80)}（请贴 YouTube 视频链接，或爱赞美音频直链 play.izanm.org/song/p/数字.mp3）`);
  };

  if (ytRaw) {
    const id = parseYouTubeId(ytRaw);
    if (id) youtubeId = id;
    else warnings.push(`YouTube 链接无法识别：${ytRaw.slice(0, 80)}`);
  }
  if (audioRaw) takeAny(audioRaw);
  if (anyRaw) takeAny(anyRaw);

  const kind = youtubeId && (audioUrl || pageUrl) ? 'both' : youtubeId ? 'youtube' : audioUrl || pageUrl ? 'audio' : 'none';
  return {
    kind,
    ...(youtubeId ? { youtubeId, youtubeUrl: `https://www.youtube.com/watch?v=${youtubeId}` } : {}),
    ...(audioUrl ? { audioUrl } : {}),
    ...(pageUrl ? { pageUrl } : {}),
    ...(warnings.length ? { warning: warnings.join('；') } : {}),
  };
}

/** 从爱赞美页面 HTML 里找音频直链（只认 play.izanm.org / play.j53.net 的 /song/p/数字.mp3） */
export function extractZanmeiMp3(html: string): string | null {
  const m = /https:\/\/play\.(?:izanm\.org|j53\.net)\/song\/p\/\d+\.mp3/i.exec(String(html || ''));
  if (m) return m[0];
  const rel = /\/song\/p\/(\d+)\.mp3/i.exec(String(html || ''));
  return rel ? `https://play.izanm.org/song/p/${rel[1]}.mp3` : null;
}

/**
 * 异步解析：爱赞美页面链接 → 抓页面找直链（只抓 izanm/j53 域名，防 SSRF；
 * 只读 HTML 不下载音频）。解析不到明说，并保留 pageUrl 让用户手填直链。
 */
export async function resolveGroupSource(
  src: GroupSongSource,
  fetchFn: typeof fetch = fetch,
): Promise<GroupSongSource> {
  if (!src.pageUrl || src.audioUrl) return src;
  if (!isZanmeiPageUrl(src.pageUrl)) return src;
  // 爱赞美歌曲页 /song/<数字>.html 的数字就是音频 id（实测 zanmei.ai/song/902.html
  // → play.izanm.org/song/p/902.mp3）；页面 HTML 里没有 mp3（JS 播放器），按 id 直构。
  const idm = /\/song\/(\d+)(?:\.html)?(?:[/?#]|$)/.exec(new URL(src.pageUrl).pathname + '/');
  if (idm) return { ...src, audioUrl: `https://play.izanm.org/song/p/${idm[1]}.mp3`, kind: src.youtubeId ? 'both' : 'audio' };
  try {
    const res = await fetchFn(src.pageUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TovCore/1.0; +https://tovcore.com/group-worship/)' },
      redirect: 'follow',
    });
    if (res.ok) {
      const html = (await res.text()).slice(0, 512 * 1024);
      const mp3 = extractZanmeiMp3(html);
      if (mp3) {
        return { ...src, audioUrl: mp3, kind: src.youtubeId ? 'both' : 'audio' };
      }
    }
  } catch {
    // 落到下面的明说分支
  }
  return {
    ...src,
    warning: [src.warning, '爱赞美页面链接没解析出音频直链：请打开该页复制音频直链（play.izanm.org/song/p/数字.mp3）手填到 audioUrl']
      .filter(Boolean)
      .join('；'),
  };
}

export interface GroupDeckSong {
  songId: string;
  title: string;
  artist?: string;
  source: GroupSongSource;
  firstSlide: number;
  slideCount: number;
  /** 每首重复：数字=额外重复次数（2=共播 3 遍），'loop'=单曲无限循环 */
  repeat?: number | 'loop';
}

/** 看视频模式播放选项（D-544 追加，2026-12-27 JOSHUA「小组没有现场弹唱的，就是只看视频的，而且可以选重复」） */
export interface PlaybackOptions {
  mode: 'lyrics' | 'video'; // lyrics=歌词主屏小窗视频；video=视频主画面+歌词下三分之一
  repeat: 'off' | 'one' | 'all'; // 整单重复：关/单曲循环/整单循环
  shuffle: boolean;
}
export function parseRepeat(v: unknown): number | 'loop' | undefined {
  if (v === true || v === 'loop' || v === 'one' || v === '单曲循环') return 'loop';
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.min(20, Math.floor(n)) : undefined;
}
export function parsePlayback(args: Record<string, unknown>): PlaybackOptions | undefined {
  const modeRaw = String(args.mode || args.playbackMode || '').trim().toLowerCase();
  const mode = ['video', 'watch', '看视频', '视频'].includes(modeRaw) ? 'video' : modeRaw ? 'lyrics' : undefined;
  const repRaw = args.repeat;
  const repeat = repRaw === 'one' || repRaw === '单曲循环' ? 'one'
    : repRaw === 'all' || repRaw === true || repRaw === '整单循环' || repRaw === 'loop' ? 'all'
    : repRaw != null && repRaw !== '' && repRaw !== false ? 'off' : undefined;
  const shuffle = args.shuffle === true ? true : args.shuffle === false ? false : undefined;
  if (!mode && !repeat && shuffle === undefined) return undefined;
  return { mode: mode || 'lyrics', repeat: repeat || 'off', shuffle: !!shuffle };
}

export interface SongEntry {
  id: string;
  title?: string;
  artist?: string;
  source: GroupSongSource;
  linkOnly: boolean;
  repeat?: number | 'loop';
}

/**
 * 小组诗歌入参（D-544）：三种写法都认——
 * 1) songs: [{id, youtubeUrl?, audioUrl?}]（库内歌 + 每首播放源）
 * 2) songIds: [...] + sources: [{songId|id, youtubeUrl, audioUrl}] 或 sources: {songId: {youtubeUrl}}
 * 3) songs: [{title, youtubeUrl|audioUrl}]（只粘链接、无库内歌：只有歌名屏+播放，无歌词）
 * audioUrl 可贴爱赞美直链（play.izanm.org/play.j53.net 的 /song/p/数字.mp3）或爱赞美页面链接（服务端解析直链）。
 */
export function parseSongEntries(args: Record<string, unknown>): SongEntry[] {
  const srcById = new Map<string, Record<string, unknown>>();
  const srcAligned: Array<Record<string, unknown> | undefined> = [];
  const rawSources = args.sources;
  if (Array.isArray(rawSources)) {
    rawSources.forEach((x, i) => {
      if (!x || typeof x !== 'object') return;
      const o = x as Record<string, unknown>;
      const sid = String(o.songId || o.id || '').trim();
      if (sid) srcById.set(sid, o);
      else srcAligned[i] = o;
    });
  } else if (rawSources && typeof rawSources === 'object') {
    for (const [k, v] of Object.entries(rawSources as Record<string, unknown>)) {
      if (v && typeof v === 'object') srcById.set(k, v as Record<string, unknown>);
      else if (typeof v === 'string') srcById.set(k, { url: v });
    }
  }
  const raw: unknown[] = Array.isArray(args.songs)
    ? args.songs
    : Array.isArray(args.songIds)
      ? args.songIds
      : [];
  const entries: SongEntry[] = [];
  const seen = new Set<string>();
  raw.forEach((x, i) => {
    const o: Record<string, unknown> =
      typeof x === 'string' ? { id: x } : x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    let id = String(o.id || o.songId || '').trim();
    const extra = (id && srcById.get(id)) || srcAligned[i] || {};
    const source = parseGroupSource({
      youtubeUrl: o.youtubeUrl ?? extra.youtubeUrl,
      audioUrl: o.audioUrl ?? extra.audioUrl,
      url: o.url ?? extra.url,
    });
    const linkOnly = !id;
    if (linkOnly) {
      if (source.kind === 'none') return;
      id = `link-${entries.length + 1}`;
    }
    if (seen.has(id)) return;
    seen.add(id);
    entries.push({
      id,
      title: typeof o.title === 'string' ? o.title.trim().slice(0, 80) || undefined : undefined,
      artist: typeof o.artist === 'string' ? o.artist.trim().slice(0, 80) || undefined : undefined,
      source,
      linkOnly,
      repeat: parseRepeat(o.repeat ?? extra.repeat),
    });
  });
  return entries;
}

