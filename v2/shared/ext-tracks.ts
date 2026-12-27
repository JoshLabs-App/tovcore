// 外部歌曲 / 自备音频底座（YouTube 外部视频 yt:<vid>、外部音频直链/自传音频 u:<id>、原创诗歌 o-<code>）：
// 纯 TypeScript、零浏览器依赖，Astro 前端与 node --test 单元测试共用同一套解析、安全校验、Bethel 拦截与播放队列构造逻辑。

export type ExtTrackKind = 'yt' | 'audio' | 'upload' | 'orig';

export interface ExtTrack {
  t: string;
  a?: string;
  u?: string;
  v?: string;
  lyr?: string;
  k?: ExtTrackKind;
}

export type ExtTrackMap = Record<string, ExtTrack>;

// Cloudflare D1 tovcore_playlists_plan_check 硬约束 pg_column_size(plan) <= 20000；预留 JSONB 二进制与 slots/videos 开销
export const PLAN_TOTAL_MAX_BYTES = 16_000;
export const EXT_TOTAL_MAX_BYTES = 14_000;
export const EXT_TITLE_MAX_CHARS = 120;
export const EXT_ARTIST_MAX_CHARS = 120;
export const EXT_URL_MAX_CHARS = 1000;
export const EXT_LYR_MAX_CHARS = 3000;

const YT_VID_RE = /^[A-Za-z0-9_-]{11}$/;
const YT_EXT_RE = /^yt:([A-Za-z0-9_-]{11})$/;
const URL_EXT_RE = /^u:[A-Za-z0-9_-]{4,24}$/;
const ORIG_ID_RE = /^o-([a-z0-9]{6})$/;
const AUDIO_PATH_RE = /\.(mp3|m4a|aac|ogg|wav)$/i;
const UNSAFE_PROTO_RE = /\b(?:javascript|data|blob|file|vbscript):[^\s<>'"\u3000-\u303f\uff00-\uffef]*/gi;
const HTTP_URL_RE = /https?:\/\/[^\s<>'"\u3000-\u303f\uff00-\uffef]+/gi;
const YT_HOST_PREFIX_RE = /^https?:\/\/(?:(?:www|m|music)\.)?(?:youtu\.be|youtube(?:-nocookie)?\.com)\//i;

export const isYtExtId = (id: string): boolean => YT_EXT_RE.test(id);
export const ytExtVid = (id: string): string => YT_EXT_RE.exec(id)?.[1] ?? '';
export const isUrlExtId = (id: string): boolean => URL_EXT_RE.test(id);
export const isOriginalId = (id: string): boolean => ORIG_ID_RE.test(id);
export const originalCode = (id: string): string => ORIG_ID_RE.exec(id)?.[1] ?? '';
export const isCustomTrackId = (id: string): boolean => isYtExtId(id) || isUrlExtId(id) || isOriginalId(id);

const COMMUNITY_SONG_ID_RE = /^(?:yt:[A-Za-z0-9_-]{11}|u:[a-z0-9]{10,16})$/;
export const isCommunitySongId = (id: string): boolean => COMMUNITY_SONG_ID_RE.test(id);

const UPLOADED_MEDIA_RE = /^https:\/\/(?:dl\.tovcore\.com|tovcore-media\.joshlabs\.app)\/((?:user-audio|originals)\/[0-9a-f-]{36}\/[a-z0-9]{12}\.(?:mp3|m4a))$/i;
const COMMUNITY_AUDIO_RE = /^https:\/\/(?:dl\.tovcore\.com|tovcore-media\.joshlabs\.app)\/(community-audio\/[0-9a-f-]{36}\/[a-z0-9]{12}\.(?:mp3|m4a))$/i;

export const isUploadedMediaUrl = (url?: string): boolean =>
  !!url && /^https:\/\/(?:dl\.tovcore\.com|tovcore-media\.joshlabs\.app)\/(?:user-audio|originals)\//i.test(url);

export const isCommunityAudioUrl = (url?: string): boolean =>
  !!url && /^https:\/\/(?:dl\.tovcore\.com|tovcore-media\.joshlabs\.app)\/community-audio\//i.test(url);

export const extractUploadedMediaPath = (url?: string): string | null =>
  url ? (UPLOADED_MEDIA_RE.exec(url.trim())?.[1] ?? null) : null;

export const extractCommunityAudioPath = (url?: string): string | null =>
  url ? (COMMUNITY_AUDIO_RE.exec(url.trim())?.[1] ?? null) : null;

/** 仅判定私用自传音频（user-audio/ 或非公共目录的 upload），严禁把公开的 community-audio/ 标为 localOnly 或误删 */
export const isPrivateUploadedExtEntry = (id: string, entry?: Pick<ExtTrack, 'k' | 'u'> | null): boolean => {
  if (!isUrlExtId(id)) return false;
  if (isCommunityAudioUrl(entry?.u)) return false;
  return entry?.k === 'upload' || isUploadedMediaUrl(entry?.u);
};

export const hasPrivateUploadedAudio = (plan?: { ext?: ExtTrackMap } | null): boolean => {
  const ext = plan?.ext;
  if (!ext || typeof ext !== 'object') return false;
  return Object.entries(ext).some(([id, entry]) => isPrivateUploadedExtEntry(id, entry));
};

function stripTrailingPunctuation(raw: string): string {
  let s = raw.trim();
  while (s.length > 0) {
    const last = s[s.length - 1] ?? '';
    if ('.,;:!?\'"、，。；：！？）】》」』]'.includes(last)) {
      s = s.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (s.match(/\(/g) ?? []).length;
      const closes = (s.match(/\)/g) ?? []).length;
      if (closes > opens) {
        s = s.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return s;
}

export function parseSafeHttpUrl(raw: string): URL | null {
  if (typeof raw !== 'string') return null;
  const trimmed = stripTrailingPunctuation(raw);
  if (!trimmed || trimmed.length > EXT_URL_MAX_CHARS) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname || /\s/.test(u.hostname)) return null;
    return u;
  } catch {
    return null;
  }
}

export const isSafeHttpUrl = (raw: string): boolean => parseSafeHttpUrl(raw) !== null;
export const isInsecureHttpUrl = (raw: string): boolean => parseSafeHttpUrl(raw)?.protocol === 'http:';
export const isDirectAudioUrl = (raw: string): boolean => {
  const u = parseSafeHttpUrl(raw);
  return !!u && AUDIO_PATH_RE.test(u.pathname);
};

function isPrivateOrLocalHost(rawHost: string): boolean {
  const h = rawHost.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.home.arpa')) {
    return true;
  }
  // Reject bare numeric / hex / octal IPv4 tricks (e.g. 2130706433, 0x7f000001, 0177.0.0.1)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(h)) return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const parts = ipv4.slice(1).map((x) => {
      if (x.length > 1 && x.startsWith('0')) return -1;
      const n = Number(x);
      return Number.isInteger(n) && n >= 0 && n <= 255 ? n : -1;
    });
    if (parts.some((n) => n < 0)) return true;
    const a = parts[0] ?? -1, b = parts[1] ?? -1;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  // IPv6 literals: block loopback (::1), unspecified (::), link-local (fe80..febf), ULA (fc/fd), IPv4-mapped (::ffff:)
  if (h.includes(':')) {
    if (h === '::' || h === '::1' || /^0*(?::0*)*:0*1$/.test(h) || /^0*(?::0*)*$/.test(h)) return true;
    if (/^(?:fe[89ab]|fc|fd)/i.test(h)) return true;
    if (h.includes('::ffff:')) return true;
  }
  if (!h.includes('.')) return true;
  return false;
}

/** 严格公网 HTTPS 校验（防 http 混用、伪协议与 SSRF 内网/回环地址） */
export function parsePublicHttpsUrl(raw: string): URL | null {
  const u = parseSafeHttpUrl(raw);
  if (!u || u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (isPrivateOrLocalHost(u.hostname)) return null;
  return u;
}

/** 校验音频文件头魔数（MP3 / M4A-MP4 / OGG / WAV / FLAC） */
export function audioMagicMatches(b: Uint8Array): boolean {
  if (!b || b.length < 4) return false;
  const s = (o: number, str: string) => b.length >= o + str.length && [...str].every((c, i) => b[o + i] === c.charCodeAt(0));
  if (s(0, 'ID3') || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0)) return true; // MP3 / ADTS AAC
  if (b.length >= 8 && s(4, 'ftyp')) return true; // M4A / MP4
  if (s(0, 'OggS')) return true; // OGG
  if (b.length >= 12 && s(0, 'RIFF') && s(8, 'WAVE')) return true; // WAV
  if (s(0, 'fLaC')) return true; // FLAC
  return false;
}

/** 剥离文件名前导曲目编号（如 "03. " / "01 - " / "12_" / "05、"） */
export function stripLeadingTrackNumber(raw: string): string {
  return raw
    .trim()
    .replace(/^\s*(?:\d{1,3}|[①-⑳])\s*(?:[.)、．\-_\s]+)\s*/, '')
    .replace(/[_+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const NOISE_BRACKET_RE = /[\[【(（](?:[^\]】)）]{0,40}?(?:official\s*(?:music\s*)?(?:video|mv|audio|lyric(?:s)?\s*video)|lyric(?:s)?\s*video|lyrics?|mv|m\/v|live|4k|8k|hd|uhd|1080p|hq|audio|visualizer|官方(?:版|mv|歌词版|高清)?|歌词版|动态歌词|纯享版|完整版|高清版?|高音质|现场版|敬拜现场|伴奏版?|原版)[^\]】)）]{0,20}?)[\]】)）]/gi;
const NOISE_TAIL_RE = /(?:\s+[-|｜]\s*|\s+)(?:official\s*(?:music\s*)?(?:video|mv|audio|lyric(?:s)?\s*video)|lyric(?:s)?\s*video|4k\s*(?:hd)?|1080p|hd|uhd|official\s*mv|官方mv|官方版|歌词版|完整版)\s*$/gi;
const DIRTY_SET_RE = /(?:完整聚会|整场敬拜|主日崇拜|主日敬拜|连播合集|诗歌合集|敬拜赞美合集|敬拜合集|串烧合集|full\s+service|sunday\s+service|non[-\s]?stop|worship\s+set|\b[1-9]\s*(?:hour|hr)s?\b|小时连播|全程录像|直播回放)/i;

export interface CleanedImportMeta {
  title: string;
  artist: string;
  dirty: boolean;
  dirtyReason?: 'long_unstructured' | 'full_set';
}

/** 自动清洗 YouTube/外链歌名与歌手（去噪点、去前导序号、拆 "歌名 - 歌手"）并判定是否属于会污染「最新收录」的脏/整场长标题 */
export function cleanImportedMetadata(rawTitle: string, rawArtist = ''): CleanedImportMeta {
  const baseRaw = (rawTitle || '').trim();
  let artist = (rawArtist || '')
    .trim()
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\s*(?:Official|官方频道|官方)$/i, '')
    .trim();

  let title = stripLeadingTrackNumber(baseRaw);
  title = title.replace(NOISE_BRACKET_RE, ' ').replace(NOISE_TAIL_RE, '').replace(/\s+/g, ' ').trim();
  // 去掉首尾孤立分隔符
  title = title.replace(/^[\s\-|｜·•—–:：]+|[\s\-|｜·•—–:：]+$/g, '').trim();

  // 处理 "歌名 | 频道" 或 "歌名｜频道"
  const pipeParts = title.split(/\s*[|｜]\s*/).map((x) => x.trim()).filter(Boolean);
  if (pipeParts.length >= 2) {
    const p0 = pipeParts[0] ?? '', p1 = pipeParts[1] ?? '';
    title = p0;
    if (!artist && p1.length <= 40 && !/official|channel|youtube|tv/i.test(p1)) {
      artist = p1;
    }
  }

  // 处理 "歌名 - 歌手" 或 "歌手 - 歌名"（无歌手时自动拆出）
  const dashParts = title.split(/\s+[-—–]\s+/).map((x) => x.trim()).filter(Boolean);
  if (dashParts.length === 2) {
    const d0 = dashParts[0] ?? '', d1 = dashParts[1] ?? '';
    if (!artist) {
      title = d0;
      artist = d1;
    } else if (d1.toLowerCase() === artist.toLowerCase()) {
      title = d0;
    } else if (d0.toLowerCase() === artist.toLowerCase()) {
      title = d1;
    }
  }

  // 处理 《歌名》 包裹
  const bookMatch = /^《([^《》]{1,60})》/.exec(title);
  const bm1 = bookMatch?.[1];
  if (bm1 && title.length > bm1.length + 6) {
    title = bm1.trim();
  }

  if (!title) title = stripLeadingTrackNumber(baseRaw) || baseRaw;
  title = title.slice(0, EXT_TITLE_MAX_CHARS).trim();
  artist = artist.slice(0, EXT_ARTIST_MAX_CHARS).trim();

  let dirty = false;
  let dirtyReason: CleanedImportMeta['dirtyReason'];
  if (DIRTY_SET_RE.test(baseRaw) || DIRTY_SET_RE.test(title)) {
    dirty = true;
    dirtyReason = 'full_set';
  } else if (title.length > 40) {
    dirty = true;
    dirtyReason = 'long_unstructured';
  }
  return { title, artist, dirty, ...(dirtyReason ? { dirtyReason } : {}) };
}

/** 从音频 URL 文件名生成默认歌名（去扩展名、解码 URL 编码） */
export function defaultTitleFromAudioUrl(raw: string): string {
  const u = parseSafeHttpUrl(raw);
  if (!u) return '外部音频';
  const seg = u.pathname.split('/').filter(Boolean).pop() ?? '';
  let decoded = seg;
  try {
    decoded = decodeURIComponent(seg);
  } catch {
    // 非法百分号编码时保留原段名
  }
  const stem = decoded.replace(AUDIO_PATH_RE, '').replace(/[_+]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (stem || u.hostname).slice(0, EXT_TITLE_MAX_CHARS);
}

/** 根据规范化 URL 生成稳定的短 ID（u:<10位>），同一链接重复粘贴自动去重 */
export function makeUrlTrackId(rawUrl: string): string {
  const norm = (parseSafeHttpUrl(rawUrl)?.href ?? rawUrl.trim());
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < norm.length; i++) {
    const c = norm.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  const part1 = h1.toString(36).padStart(6, '0').slice(0, 6);
  const part2 = h2.toString(36).padStart(4, '0').slice(0, 4);
  return `u:${part1}${part2}`;
}

export function extractYoutubeVid(raw: string): string | null {
  const u = parseSafeHttpUrl(raw);
  if (!u) return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  let cand = '';
  if (host === 'youtu.be') {
    cand = u.pathname.split('/').filter(Boolean)[0] ?? '';
  } else if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com'
  ) {
    const v = u.searchParams.get('v');
    if (v) {
      cand = v;
    } else {
      const segs = u.pathname.split('/').filter(Boolean);
      if (segs.length >= 2 && (segs[0] === 'shorts' || segs[0] === 'embed' || segs[0] === 'live' || segs[0] === 'v')) {
        cand = segs[1] ?? '';
      }
    }
  } else {
    return null;
  }
  return YT_VID_RE.test(cand) ? cand : null;
}

export function isYoutubePlaylistOnlyUrl(raw: string): boolean {
  const u = parseSafeHttpUrl(raw);
  if (!u) return false;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 'youtube.com' && host !== 'm.youtube.com' && host !== 'music.youtube.com') return false;
  if (extractYoutubeVid(raw)) return false;
  return u.pathname.startsWith('/playlist') && !!u.searchParams.get('list');
}

export type ParsedImportItem =
  | { kind: 'yt'; id: string; vid: string; url: string }
  | { kind: 'audio'; id: string; url: string; title: string; insecureHttp: boolean };

export interface GenericUrlCandidate {
  id: string;
  url: string;
  title: string;
  insecureHttp: boolean;
}

export interface RejectedImportItem {
  raw: string;
  reason: 'unsafe_protocol';
}

export interface ImportParseResult {
  items: ParsedImportItem[];
  genericUrls: GenericUrlCandidate[];
  playlistLinks: string[];
  invalidYoutubeLinks: string[];
  rejected: RejectedImportItem[];
  duplicates: number;
}

/** 从粘贴文本（单条链接或整段微信聊天混排）提取 YouTube 单曲 + 外部音频直链，并拦截危险协议 */
export function parseImportInput(text: string): ImportParseResult {
  const items: ParsedImportItem[] = [];
  const genericUrls: GenericUrlCandidate[] = [];
  const playlistLinks: string[] = [];
  const invalidYoutubeLinks: string[] = [];
  const rejected: RejectedImportItem[] = [];
  let duplicates = 0;

  if (!text || typeof text !== 'string') {
    return { items, genericUrls, playlistLinks, invalidYoutubeLinks, rejected, duplicates };
  }

  const seenRejected = new Set<string>();
  const scanText = text.replace(UNSAFE_PROTO_RE, (full) => {
    const raw = stripTrailingPunctuation(full);
    if (raw && !seenRejected.has(raw)) {
      seenRejected.add(raw);
      rejected.push({ raw, reason: 'unsafe_protocol' });
    }
    return ' ';
  });

  const seenYt = new Set<string>();
  const seenUrl = new Set<string>();
  const seenPlaylist = new Set<string>();
  const seenInvalidYt = new Set<string>();
  const seenGeneric = new Set<string>();

  for (const m of scanText.matchAll(HTTP_URL_RE)) {
    let raw = stripTrailingPunctuation(m[0]);
    // 微信群文本常见「https://youtu.be/xxxx慢歌」或「...song.mp3慢歌」紧贴中文无空格，剥离尾部汉字
    if (YT_HOST_PREFIX_RE.test(raw)) {
      raw = stripTrailingPunctuation(raw.replace(/[\u3400-\u9fff\uf900-\ufaff].*$/, ''));
    } else {
      raw = stripTrailingPunctuation(raw.replace(/(\.(?:mp3|m4a|aac|ogg|wav))[\u3400-\u9fff\uf900-\ufaff]+$/i, '$1'));
    }
    const parsed = parseSafeHttpUrl(raw);
    if (!parsed) continue;
    const href = parsed.href;

    const vid = extractYoutubeVid(href);
    if (vid) {
      if (seenYt.has(vid)) {
        duplicates++;
      } else {
        seenYt.add(vid);
        items.push({ kind: 'yt', id: `yt:${vid}`, vid, url: `https://www.youtube.com/watch?v=${vid}` });
      }
      continue;
    }

    if (isYoutubePlaylistOnlyUrl(href)) {
      if (!seenPlaylist.has(href)) {
        seenPlaylist.add(href);
        playlistLinks.push(href);
      }
      continue;
    }

    if (AUDIO_PATH_RE.test(parsed.pathname)) {
      if (seenUrl.has(href)) {
        duplicates++;
      } else {
        seenUrl.add(href);
        items.push({
          kind: 'audio',
          id: makeUrlTrackId(href),
          url: href,
          title: defaultTitleFromAudioUrl(href),
          insecureHttp: parsed.protocol === 'http:',
        });
      }
      continue;
    }

    // 非 YouTube 且无音频后缀的普通 http(s) 网址：作为行内「作为音频链接添加」候选
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const isYtDomain = host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com';
    if (isYtDomain) {
      if (!seenInvalidYt.has(href)) {
        seenInvalidYt.add(href);
        invalidYoutubeLinks.push(href);
      }
      continue;
    }
    if (!seenGeneric.has(href)) {
      seenGeneric.add(href);
      genericUrls.push({
        id: makeUrlTrackId(href),
        url: href,
        title: defaultTitleFromAudioUrl(href),
        insecureHttp: parsed.protocol === 'http:',
      });
    }
  }

  return { items, genericUrls, playlistLinks, invalidYoutubeLinks, rejected, duplicates };
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function decodeLoose(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Bethel 关键字黑名单校验（同时尊重 data/bethel-switch.json 的 play 开关） */
export function matchesBethelKeywords(
  fields: readonly (string | undefined | null)[],
  bethelArtists: readonly string[],
  bethelPlay: boolean,
): boolean {
  if (bethelPlay) return false;
  const haystacks: string[] = [];
  for (const f of fields) {
    if (!f || !f.trim()) continue;
    haystacks.push(f);
    const dec = decodeLoose(f);
    if (dec !== f) haystacks.push(dec);
  }
  if (!haystacks.length) return false;
  const combined = haystacks.join(' \n ');
  const combinedNorm = combined.replace(/[_-]+/g, ' ');

  if (/\bbethel\b/i.test(combinedNorm) || combined.includes('伯特利')) return true;

  for (const artist of bethelArtists) {
    const clean = artist.trim();
    if (!clean) continue;
    if (/^[A-Za-z0-9 &'.,-]+$/.test(clean)) {
      const re = new RegExp(`\\b${escapeRe(clean)}\\b`, 'i');
      if (re.test(combinedNorm)) return true;
    } else if (combined.toLowerCase().includes(clean.toLowerCase())) {
      return true;
    }
  }
  return false;
}

const VALID_KINDS = new Set<ExtTrackKind>(['yt', 'audio', 'upload', 'orig']);

export function utf8ByteLen(s: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
    else n += 3;
  }
  return n;
}
const byteLen = utf8ByteLen;

/** 清洗并校验 plan.ext，确保协议安全且总体积不超过安全上限 */
export function cleanExtMap(raw: unknown, maxBytes = EXT_TOTAL_MAX_BYTES): ExtTrackMap | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: ExtTrackMap = {};
  for (const [id, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!isCustomTrackId(id) || !val || typeof val !== 'object' || Array.isArray(val)) continue;
    const o = val as Record<string, unknown>;
    const rawU = typeof o.u === 'string' ? o.u.trim() : '';
    const parsedU = rawU ? parseSafeHttpUrl(rawU) : null;
    if (isUrlExtId(id) && !parsedU) continue; // u:<id> 必须有安全 http(s) 音频地址
    if (rawU && !parsedU) continue; // 明确拒绝非法协议

    const rawV = typeof o.v === 'string' ? o.v.trim() : '';
    const v = rawV && YT_VID_RE.test(rawV) ? rawV : isYtExtId(id) ? ytExtVid(id) : '';

    const rawT = typeof o.t === 'string' ? o.t.trim() : '';
    const t = (rawT || (parsedU ? defaultTitleFromAudioUrl(parsedU.href) : id)).slice(0, EXT_TITLE_MAX_CHARS);
    const a = typeof o.a === 'string' && o.a.trim() ? o.a.trim().slice(0, EXT_ARTIST_MAX_CHARS) : undefined;
    const lyr = typeof o.lyr === 'string' && o.lyr.trim() ? o.lyr.trim().slice(0, EXT_LYR_MAX_CHARS) : undefined;
    const k = typeof o.k === 'string' && VALID_KINDS.has(o.k as ExtTrackKind) ? (o.k as ExtTrackKind) : undefined;

    out[id] = {
      t,
      ...(a ? { a } : {}),
      ...(parsedU ? { u: parsedU.href } : {}),
      ...(v ? { v } : {}),
      ...(lyr ? { lyr } : {}),
      ...(k ? { k } : {}),
    };
  }

  const keys = Object.keys(out);
  if (!keys.length) return undefined;

  // 若序列化体积超出安全上限，优先截断/移除最长歌词，再按尾项裁剪
  if (byteLen(JSON.stringify(out)) > maxBytes) {
    const withLyr = keys.filter((k) => out[k]?.lyr).sort((a, b) => (out[b]?.lyr?.length ?? 0) - (out[a]?.lyr?.length ?? 0));
    for (const k of withLyr) {
      const entry = out[k];
      if (entry) delete entry.lyr;
      if (byteLen(JSON.stringify(out)) <= maxBytes) break;
    }
  }
  while (Object.keys(out).length > 0 && byteLen(JSON.stringify(out)) > maxBytes) {
    const ks = Object.keys(out);
    const lastKey = ks[ks.length - 1];
    if (lastKey) delete out[lastKey];
  }
  return Object.keys(out).length ? out : undefined;
}

export interface ResolvedTrack {
  id: string;
  t: string;
  a: string;
  g?: string;
  u?: string;
  v?: string;
  lyr?: string;
}

export interface ResolveTracksDeps {
  vids?: Record<string, string>;
  ext?: ExtTrackMap;
  catalog: Map<string, readonly [string, string, string, string, ...unknown[]]>;
  covers?: Record<string, string>;
  originals?: Map<string, { title: string; credits: string; url: string; lyrics?: string }>;
  community?: Map<string, { title: string; artist: string; ytId?: string; audioUrl?: string; lyrics?: string; canonicalSongId?: string }>;
  isBethelId: (id: string) => boolean;
  isBethelVid: (vid: string) => boolean;
  isBethelText: (...fields: (string | undefined)[]) => boolean;
  isPlayable: (id: string) => boolean;
}

/** 统一把混合歌单 IDs（库内歌曲 + yt:<vid> + u:<id> + o-<code>）解析为可播 Track 队列 */
export function resolveTracksFromIds(ids: readonly string[], deps: ResolveTracksDeps): ResolvedTrack[] {
  const vids = deps.vids ?? {};
  const ext = deps.ext ?? {};
  const covers = deps.covers ?? {};
  const out: ResolvedTrack[] = [];

  for (const rawId of ids) {
    if (!rawId) continue;

    // 1. 外部 YouTube 视频 yt:<vid>
    if (isYtExtId(rawId)) {
      const vid = ytExtVid(rawId);
      const meta = ext[rawId];
      const comm = deps.community?.get(rawId);
      if (!vid || deps.isBethelVid(vid)) continue;
      const title = meta?.t || comm?.title || `YouTube (${vid})`;
      const artist = meta?.a || comm?.artist || '';
      const lyr = meta?.lyr || comm?.lyrics;
      if (deps.isBethelText(title, artist)) continue;
      out.push({
        id: rawId,
        t: title,
        a: artist,
        v: vid,
        ...(lyr ? { lyr } : {}),
      });
      continue;
    }

    // 2. 外部音频直链 / 用户自传音频 / 社区公共音频 u:<id>
    if (isUrlExtId(rawId)) {
      const meta = ext[rawId];
      const comm = deps.community?.get(rawId);
      const rawUrl = meta?.u || comm?.audioUrl || '';
      if (!rawUrl) continue;
      const parsed = parseSafeHttpUrl(rawUrl);
      if (!parsed) continue;
      const title = meta?.t || comm?.title || defaultTitleFromAudioUrl(parsed.href);
      const artist = meta?.a || comm?.artist || '';
      const lyr = meta?.lyr || comm?.lyrics;
      if (deps.isBethelText(title, artist, parsed.href)) continue;
      out.push({
        id: rawId,
        t: title,
        a: artist,
        u: parsed.href,
        ...(lyr ? { lyr } : {}),
      });
      continue;
    }

    // 3. 原创诗歌 o-<code>
    if (isOriginalId(rawId)) {
      const code = originalCode(rawId);
      const meta = ext[rawId];
      const fetched = deps.originals?.get(code);
      const rawUrl = meta?.u || fetched?.url || '';
      const parsed = parseSafeHttpUrl(rawUrl);
      if (!parsed) continue;
      const title = meta?.t || fetched?.title || rawId;
      const artist = meta?.a || fetched?.credits || '';
      const lyr = meta?.lyr || fetched?.lyrics;
      out.push({
        id: rawId,
        t: title,
        a: artist,
        u: parsed.href,
        ...(lyr ? { lyr } : {}),
      });
      continue;
    }

    // 4. 曲库内歌曲（支持旧编号别名与歌单指定视频 vids[id]）
    const id = vids[rawId] ? rawId : (deps.catalog.get(rawId)?.[0] ?? rawId);
    const pinnedVid = vids[id] || vids[rawId];
    if (deps.isBethelId(id)) continue;
    if (pinnedVid && deps.isBethelVid(pinnedVid)) continue;
    if (!pinnedVid && !deps.isPlayable(id)) continue;
    const row = deps.catalog.get(id);
    out.push({
      id,
      t: row?.[1] ?? id,
      a: row?.[3] ?? '',
      ...(covers[id] ? { g: covers[id] } : {}),
      ...(pinnedVid ? { v: pinnedVid } : {}),
    });
  }

  return out;
}
