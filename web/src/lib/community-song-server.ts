// 社区实时动态曲库（/api/community-song 与 /song/yt:<vid> | /song/u:<id> 动态详情页）服务端核心纯逻辑：
// 零 Cloudflare 全局强绑定，可由 Pages Function 与 node --test 单元测试共同执行，验证所有安全与防刷防线。

import {
  audioMagicMatches,
  cleanImportedMetadata,
  EXT_ARTIST_MAX_CHARS,
  EXT_LYR_MAX_CHARS,
  EXT_TITLE_MAX_CHARS,
  extractYoutubeVid,
  isCommunitySongId,
  makeUrlTrackId,
  matchesBethelKeywords,
  parsePublicHttpsUrl,
} from './ext-tracks.ts';
import { attr, cover, esc, T, type Head } from './ssr/html.ts';

export const COMMUNITY_PUBLIC_MEDIA_BASE = 'https://dl.tovcore.com/';
const YT_VID_RE = /^[A-Za-z0-9_-]{11}$/;
const COMMUNITY_AUDIO_PATH_RE = /^community-audio\/([0-9a-f-]{36})\/([a-z0-9]{12})\.(mp3|m4a)$/;
const MAX_REDIRECTS = 3;
const OEMBED_TIMEOUT_MS = 3000;
const AUDIO_PROBE_TIMEOUT_MS = 4000;

export interface CommunitySongRow {
  song_id: string;
  kind: 'youtube' | 'audio_url' | 'upload';
  yt_id: string | null;
  audio_url: string | null;
  audio_path: string | null;
  title: string;
  artist: string;
  lang: 'zh' | 'en' | 'other';
  lyrics: string | null;
  canonical_song_id: string | null;
  author_name: string;
  report_count: number;
  status: 'active' | 'hidden' | 'withdrawn' | 'removed' | 'promoted';
  created_at: string;
  updated_at?: string;
}

export interface UpsertCommunityInput {
  song_id: string;
  kind: 'youtube' | 'audio_url' | 'upload';
  yt_id: string | null;
  audio_url: string | null;
  audio_path: string | null;
  title: string;
  artist: string;
  lang: 'zh' | 'en' | 'other';
  lyrics: string | null;
  user_id: string | null;
  author_name: string | null;
  ip_hash: string | null;
}

export interface UpsertCommunityDbResult {
  ok: boolean;
  existed?: boolean;
  song_id?: string;
  canonical_song_id?: string | null;
  status?: string;
  reason?: string;
}

export interface WithdrawCommunityDbResult {
  ok: boolean;
  song_id?: string;
  audio_path?: string | null;
  reason?: string;
}

export interface ReportCommunityDbResult {
  ok: boolean;
  song_id?: string;
  report_count?: number;
  status?: string;
  reason?: string;
}

export interface CommunitySongServerDeps {
  bethelArtists: readonly string[];
  bethelPlay: boolean;
  isBethelVid?: (vid: string) => boolean;
  fetchFn: typeof fetch;
  resolveUserId: (authHeader: string) => Promise<string | null>;
  hashIp: (ip: string) => Promise<string>;
  dbUpsert: (row: UpsertCommunityInput) => Promise<UpsertCommunityDbResult>;
  dbWithdraw: (songId: string, userId: string | null, ipHash: string | null) => Promise<WithdrawCommunityDbResult>;
  dbReport: (songId: string, reporterKey: string, userId: string | null, reason: string | null) => Promise<ReportCommunityDbResult>;
  dbMarkEmbedBlocked: (songId: string) => Promise<{ ok: boolean }>;
  r2Delete?: (path: string) => Promise<void>;
}

export interface HandlerResponse {
  status: number;
  body: Record<string, unknown>;
}

function guessLang(title: string, artist: string): 'zh' | 'en' | 'other' {
  const s = `${title} ${artist}`;
  if (/[\u4e00-\u9fff]/.test(s)) return 'zh';
  if (/[A-Za-z]/.test(s)) return 'en';
  return 'other';
}

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** 服务端探测外部音频直链：手动跟踪重定向并逐跳校验公网 HTTPS 防 SSRF，再按 Range 前 16 字节核验音频魔数 */
export async function probePublicAudioUrl(
  rawUrl: string,
  fetchFn: typeof fetch,
): Promise<{ ok: true; finalUrl: string } | { ok: false; reason: string }> {
  let current = parsePublicHttpsUrl(rawUrl);
  if (!current) return { ok: false, reason: 'unsafe_url' };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res: Response;
    try {
      res = await fetchWithTimeout(
        fetchFn,
        current.href,
        {
          method: 'GET',
          headers: { Range: 'bytes=0-15', 'User-Agent': 'TovCoreAudioProbe/1.0' },
          redirect: 'manual',
        },
        AUDIO_PROBE_TIMEOUT_MS,
      );
    } catch {
      return { ok: false, reason: 'audio_unreachable' };
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc || hop === MAX_REDIRECTS) return { ok: false, reason: 'audio_redirect_rejected' };
      let resolved: string;
      try {
        resolved = new URL(loc, current.href).href;
      } catch {
        return { ok: false, reason: 'unsafe_redirect' };
      }
      const next = parsePublicHttpsUrl(resolved);
      if (!next) return { ok: false, reason: 'ssrf_blocked' };
      current = next;
      continue;
    }

    if (res.status !== 200 && res.status !== 206) {
      return { ok: false, reason: 'audio_unreachable' };
    }

    try {
      const buf = new Uint8Array(await res.arrayBuffer());
      const head = buf.subarray(0, 16);
      if (!audioMagicMatches(head)) {
        return { ok: false, reason: 'invalid_audio_magic' };
      }
      return { ok: true, finalUrl: current.href };
    } catch {
      return { ok: false, reason: 'audio_read_failed' };
    }
  }
  return { ok: false, reason: 'audio_unreachable' };
}

export async function handleCommunitySongPost(
  payload: Record<string, unknown>,
  meta: { authHeader: string; clientIp: string },
  deps: CommunitySongServerDeps,
): Promise<HandlerResponse> {
  const action = typeof payload.action === 'string' ? payload.action : 'upsert';
  const uid = meta.authHeader ? await deps.resolveUserId(meta.authHeader) : null;
  const ipHash = meta.clientIp ? await deps.hashIp(meta.clientIp) : null;

  // 1. 举报下架（登录用户按 uid 去重，未登录按 ip_hash 去重；满 3 次自动隐藏）
  if (action === 'report') {
    const songId = typeof payload.songId === 'string' ? payload.songId.trim() : '';
    const reason = typeof payload.reason === 'string' ? payload.reason.trim().slice(0, 200) : null;
    if (!isCommunitySongId(songId)) return { status: 400, body: { ok: false, reason: 'invalid_song_id' } };
    const reporterKey = uid ? `u:${uid}` : ipHash ? `ip:${ipHash}` : '';
    if (!reporterKey) return { status: 400, body: { ok: false, reason: 'reporter_required' } };
    const r = await deps.dbReport(songId, reporterKey, uid, reason);
    return { status: r.ok ? 200 : 404, body: r as unknown as Record<string, unknown> };
  }

  // 2. YouTube 播放器 101/150 禁嵌上报：服务端二次核验 oEmbed 确认后自动撤下，防恶意误报
  if (action === 'embed_error') {
    const songId = typeof payload.songId === 'string' ? payload.songId.trim() : '';
    if (!songId.startsWith('yt:') || !YT_VID_RE.test(songId.slice(3))) {
      return { status: 400, body: { ok: false, reason: 'invalid_song_id' } };
    }
    const vid = songId.slice(3);
    try {
      const oe = await fetchWithTimeout(
        deps.fetchFn,
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${vid}`)}&format=json`,
        { method: 'GET' },
        OEMBED_TIMEOUT_MS,
      );
      if (oe.status === 401 || oe.status === 403 || oe.status === 404) {
        await deps.dbMarkEmbedBlocked(songId);
        return { status: 200, body: { ok: true, hidden: true, songId } };
      }
      // 某些视频 oEmbed 仍返回 200 但播放端禁止站外嵌入：记录一次系统级举报，满 3 次自动折叠
      const reporterKey = uid ? `emb-u:${uid}` : ipHash ? `emb-ip:${ipHash}` : 'emb-anon';
      const rep = await deps.dbReport(songId, reporterKey, uid, 'youtube_embed_error_101_150');
      return { status: 200, body: { ...rep, reported: true } };
    } catch {
      return { status: 200, body: { ok: false, reason: 'verify_failed' } };
    }
  }

  // 3. 自动入公共曲库（YouTube / 外部音频直链 / 勾选公开的自传音频）
  const kind = payload.kind;
  if (kind !== 'youtube' && kind !== 'audio_url' && kind !== 'upload') {
    return { status: 400, body: { ok: false, reason: 'invalid_kind' } };
  }

  const userTitle = typeof payload.title === 'string' ? payload.title.trim().slice(0, EXT_TITLE_MAX_CHARS) : '';
  const userArtist = typeof payload.artist === 'string' ? payload.artist.trim().slice(0, EXT_ARTIST_MAX_CHARS) : '';
  const userLyrics = typeof payload.lyrics === 'string' && payload.lyrics.trim()
    ? payload.lyrics.trim().slice(0, EXT_LYR_MAX_CHARS)
    : null;
  const rawLang = payload.lang;
  const authorName = typeof payload.authorName === 'string' ? payload.authorName.trim().slice(0, 60) : null;

  // --- Branch A: YouTube ---
  if (kind === 'youtube') {
    const rawVid = typeof payload.vid === 'string' ? payload.vid.trim() : '';
    const rawUrl = typeof payload.url === 'string' ? payload.url.trim() : '';
    const vid = YT_VID_RE.test(rawVid) ? rawVid : (extractYoutubeVid(rawUrl) ?? '');
    if (!vid || !YT_VID_RE.test(vid)) {
      return { status: 400, body: { ok: false, reason: 'invalid_youtube_id' } };
    }

    // 先查已知 Bethel 视频表及用户提交文案
    if (!deps.bethelPlay && deps.isBethelVid?.(vid)) {
      return { status: 403, body: { ok: false, reason: 'bethel_blocked' } };
    }
    if (matchesBethelKeywords([userTitle, userArtist, rawUrl], deps.bethelArtists, deps.bethelPlay)) {
      return { status: 403, body: { ok: false, reason: 'bethel_blocked' } };
    }

    // 服务端亲自拉取官方 YouTube oEmbed（3 秒超时），防改名绕过与禁嵌/死链污染
    let oeTitle = '';
    let oeAuthor = '';
    try {
      const oeRes = await fetchWithTimeout(
        deps.fetchFn,
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${vid}`)}&format=json`,
        { method: 'GET' },
        OEMBED_TIMEOUT_MS,
      );
      if (oeRes.status === 401 || oeRes.status === 403) {
        return { status: 200, body: { ok: false, privateOnly: true, reason: 'embed_disabled' } };
      }
      if (oeRes.status === 404) {
        return { status: 200, body: { ok: false, privateOnly: true, reason: 'not_found' } };
      }
      if (!oeRes.ok) {
        return { status: 200, body: { ok: false, privateOnly: true, reason: 'oembed_unavailable' } };
      }
      const oe = (await oeRes.json()) as { title?: string; author_name?: string };
      oeTitle = typeof oe.title === 'string' ? oe.title.trim() : '';
      oeAuthor = typeof oe.author_name === 'string' ? oe.author_name.trim() : '';
      if (!oeTitle) {
        return { status: 200, body: { ok: false, privateOnly: true, reason: 'oembed_empty' } };
      }
    } catch {
      // oEmbed 超时或失败：仅允许用户个人歌单保留，绝不写入全站「最新收录」
      return { status: 200, body: { ok: false, privateOnly: true, reason: 'oembed_timeout' } };
    }

    // 双份 Bethel 核验：官方 oEmbed 标题/频道 + 用户手填标题/歌手必须同时通过！
    if (matchesBethelKeywords([oeTitle, oeAuthor, userTitle, userArtist], deps.bethelArtists, deps.bethelPlay)) {
      return { status: 403, body: { ok: false, reason: 'bethel_blocked' } };
    }

    const cleanedOfficial = cleanImportedMetadata(oeTitle, oeAuthor);
    const cleanedUser = userTitle ? cleanImportedMetadata(userTitle, userArtist || cleanedOfficial.artist) : cleanedOfficial;
    const finalTitle = cleanedUser.title || cleanedOfficial.title;
    const finalArtist = cleanedUser.artist || cleanedOfficial.artist;

    // 脏标题/整场长敬拜视频防污染：不推入公共「最新收录」，仅存个人歌单
    if (cleanedOfficial.dirty && cleanedUser.dirty) {
      return {
        status: 200,
        body: {
          ok: false,
          privateOnly: true,
          reason: cleanedUser.dirtyReason || 'dirty_title',
          cleanedTitle: finalTitle,
          cleanedArtist: finalArtist,
        },
      };
    }

    const lang: 'zh' | 'en' | 'other' =
      rawLang === 'zh' || rawLang === 'en' || rawLang === 'other' ? rawLang : guessLang(finalTitle, finalArtist);

    const dbRes = await deps.dbUpsert({
      song_id: `yt:${vid}`,
      kind: 'youtube',
      yt_id: vid,
      audio_url: null,
      audio_path: null,
      title: finalTitle,
      artist: finalArtist,
      lang,
      lyrics: userLyrics,
      user_id: uid,
      author_name: authorName,
      ip_hash: ipHash,
    });

    if (!dbRes.ok) {
      const code = dbRes.reason === 'taken_down' ? 410 : dbRes.reason === 'bethel_blocked' ? 403 : dbRes.reason === 'rate_limited' || dbRes.reason === 'daily_cap' ? 429 : 400;
      return { status: code, body: { ...dbRes } };
    }
    return {
      status: 200,
      body: {
        ...dbRes,
        title: finalTitle,
        artist: finalArtist,
        lang,
      },
    };
  }

  // --- Branch B: External HTTPS Audio URL ---
  if (kind === 'audio_url') {
    const rawUrl = typeof payload.url === 'string' ? payload.url.trim() : '';
    const parsed = parsePublicHttpsUrl(rawUrl);
    if (!parsed) {
      return { status: 400, body: { ok: false, privateOnly: true, reason: 'unsafe_url' } };
    }
    if (matchesBethelKeywords([userTitle, userArtist, parsed.href], deps.bethelArtists, deps.bethelPlay)) {
      return { status: 403, body: { ok: false, reason: 'bethel_blocked' } };
    }

    const probed = await probePublicAudioUrl(parsed.href, deps.fetchFn);
    if (!probed.ok) {
      const status = probed.reason === 'ssrf_blocked' || probed.reason === 'unsafe_url' ? 400 : 200;
      return { status, body: { ok: false, privateOnly: true, reason: probed.reason } };
    }

    const fallbackName = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '外部音频').replace(/\.(mp3|m4a|aac|ogg|wav)$/i, '');
    const cleaned = cleanImportedMetadata(userTitle || fallbackName, userArtist);
    if (cleaned.dirty) {
      return { status: 200, body: { ok: false, privateOnly: true, reason: cleaned.dirtyReason || 'dirty_title' } };
    }
    if (matchesBethelKeywords([cleaned.title, cleaned.artist, probed.finalUrl], deps.bethelArtists, deps.bethelPlay)) {
      return { status: 403, body: { ok: false, reason: 'bethel_blocked' } };
    }

    const songId = makeUrlTrackId(probed.finalUrl);
    const lang: 'zh' | 'en' | 'other' =
      rawLang === 'zh' || rawLang === 'en' || rawLang === 'other' ? rawLang : guessLang(cleaned.title, cleaned.artist);

    const dbRes = await deps.dbUpsert({
      song_id: songId,
      kind: 'audio_url',
      yt_id: null,
      audio_url: probed.finalUrl,
      audio_path: null,
      title: cleaned.title,
      artist: cleaned.artist,
      lang,
      lyrics: userLyrics,
      user_id: uid,
      author_name: authorName,
      ip_hash: ipHash,
    });

    if (!dbRes.ok) {
      const code = dbRes.reason === 'taken_down' ? 410 : dbRes.reason === 'bethel_blocked' ? 403 : dbRes.reason === 'rate_limited' || dbRes.reason === 'daily_cap' ? 429 : 400;
      return { status: code, body: { ...dbRes } };
    }
    return { status: 200, body: { ...dbRes, title: cleaned.title, artist: cleaned.artist, lang, audioUrl: probed.finalUrl } };
  }

  // --- Branch C: Authenticated Public Community Audio Upload (community-audio/<uid>/<12>.mp3|m4a) ---
  if (!uid) {
    return { status: 401, body: { ok: false, reason: 'login_required' } };
  }
  const audioPath = typeof payload.audioPath === 'string' ? payload.audioPath.trim() : '';
  const m = COMMUNITY_AUDIO_PATH_RE.exec(audioPath);
  if (!m || m[1] !== uid) {
    return { status: 403, body: { ok: false, reason: 'invalid_audio_path' } };
  }
  const audioUrl = `${COMMUNITY_PUBLIC_MEDIA_BASE}${audioPath}`;
  const cleaned = cleanImportedMetadata(userTitle || '自传诗歌', userArtist);
  if (matchesBethelKeywords([cleaned.title, cleaned.artist], deps.bethelArtists, deps.bethelPlay)) {
    return { status: 403, body: { ok: false, reason: 'bethel_blocked' } };
  }

  const songId = `u:${m[2]}`;
  const lang: 'zh' | 'en' | 'other' =
    rawLang === 'zh' || rawLang === 'en' || rawLang === 'other' ? rawLang : guessLang(cleaned.title, cleaned.artist);

  const dbRes = await deps.dbUpsert({
    song_id: songId,
    kind: 'upload',
    yt_id: null,
    audio_url: audioUrl,
    audio_path: audioPath,
    title: cleaned.title,
    artist: cleaned.artist,
    lang,
    lyrics: userLyrics,
    user_id: uid,
    author_name: authorName,
    ip_hash: ipHash,
  });

  if (!dbRes.ok) {
    const code = dbRes.reason === 'taken_down' ? 410 : dbRes.reason === 'upload_rate_limited' ? 429 : 400;
    return { status: code, body: { ...dbRes } };
  }
  return { status: 200, body: { ...dbRes, title: cleaned.title, artist: cleaned.artist, lang, audioUrl } };
}

export async function handleCommunitySongDelete(
  songId: string,
  meta: { authHeader: string; clientIp: string },
  deps: CommunitySongServerDeps,
): Promise<HandlerResponse> {
  const id = songId.trim();
  if (!isCommunitySongId(id)) {
    return { status: 400, body: { ok: false, reason: 'invalid_song_id' } };
  }
  const uid = meta.authHeader ? await deps.resolveUserId(meta.authHeader) : null;
  const ipHash = meta.clientIp ? await deps.hashIp(meta.clientIp) : null;
  const res = await deps.dbWithdraw(id, uid, ipHash);
  if (!res.ok) {
    return { status: res.reason === 'not_found' ? 404 : 403, body: { ...res } };
  }
  const isSafeCommunityAudioKey =
    typeof res.audio_path === 'string' &&
    /^community-audio\/[0-9a-f-]{36}\/[a-z0-9]{12}\.(mp3|m4a)$/.test(res.audio_path);
  let deletedMedia = false;
  if (isSafeCommunityAudioKey && deps.r2Delete) {
    await deps.r2Delete(res.audio_path!).catch(() => {});
    deletedMedia = true;
  }
  return { status: 200, body: { ok: true, song_id: id, deletedMedia } };
}

/** 渲染动态社区歌曲详情页（/song/yt:<vid>/ 与 /song/u:<id>/），填入 /song/__shell__/ 外壳 */
export function renderCommunitySongPage(row: CommunitySongRow): { head: Head; body: string; body2: string } {
  const path = `/song/${encodeURIComponent(row.song_id)}/`;
  const artist = row.artist || '';
  const sourceLabelZh = row.kind === 'youtube' ? 'YouTube 外链' : row.kind === 'upload' ? '用户上传音频' : '外部音频';
  const sourceLabelEn = row.kind === 'youtube' ? 'YouTube link' : row.kind === 'upload' ? 'Uploaded audio' : 'External audio';
  const trackObj: Record<string, unknown> = {
    id: row.song_id,
    t: row.title,
    a: artist,
    ...(row.yt_id ? { v: row.yt_id } : {}),
    ...(row.audio_url ? { u: row.audio_url } : {}),
    ...(row.lyrics ? { lyr: row.lyrics } : {}),
  };
  const trackStr = JSON.stringify(trackObj);
  const addedDay = (row.created_at || '').slice(0, 10);

  const head: Head = {
    title: `${row.title}${artist ? ` · ${artist}` : ''} · 最新收录`,
    titleEn: `${row.title}${artist ? ` · ${artist}` : ''} · New`,
    description: `${row.title}${artist ? `（${artist}）` : ''} — 新加入唱到曲库（待评鉴），可在线播放、加入选歌单或投屏到电视。`,
    path,
    jsonld: [
      {
        '@context': 'https://schema.org',
        '@type': 'MusicRecording',
        name: row.title,
        ...(artist ? { byArtist: { '@type': 'MusicGroup', name: artist } } : {}),
        url: `https://tovcore.com${path}`,
      },
    ],
  };

  const ytEmbedHtml = row.yt_id
    ? `<section class="card cs-card">
        <div class="cs-yt-wrap">
          <iframe src="https://www.youtube-nocookie.com/embed/${attr(row.yt_id)}?rel=0&playsinline=1" title="${attr(row.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen loading="lazy"></iframe>
        </div>
        <p class="small muted cs-src-row"><a href="https://www.youtube.com/watch?v=${attr(row.yt_id)}" target="_blank" rel="noopener">${T('在 YouTube 打开原视频 ↗', 'Open original video on YouTube ↗')}</a></p>
      </section>`
    : '';

  const lyricsHtml = row.lyrics
    ? `<section class="card cs-card">
        <h2 class="cs-h2">${T('歌词', 'Lyrics')}</h2>
        <pre class="cs-lyrics">${esc(row.lyrics)}</pre>
      </section>`
    : '';

  const body = `
    <div data-page="song" data-community-song="${attr(row.song_id)}" class="wrap cs-page">
      <p class="small muted cs-crumb"><a href="/browse?tab=new">${T('← 返回「最新收录」', '← Back to New')}</a></p>
      <header class="cs-head card">
        <div class="cs-cover">${cover(row.title, null, 'lg')}</div>
        <div class="cs-meta">
          <div class="cs-badges">
            <span class="cs-pill">${T('新加入 · 待评鉴', 'New · Unreviewed')}</span>
            <span class="cs-src-pill">${T(sourceLabelZh, sourceLabelEn)}</span>
          </div>
          <h1 class="title-font cs-title">${esc(row.title)}</h1>
          ${artist ? `<p class="cs-artist">${esc(artist)}</p>` : ''}
          <p class="small muted cs-by">${T(`由 ${row.author_name || '弟兄姊妹'} 收录${addedDay ? ` · ${addedDay}` : ''}`, `Added by ${row.author_name || 'a member'}${addedDay ? ` · ${addedDay}` : ''}`)}</p>
          <div class="cs-acts">
            <button type="button" class="btn btn--primary" data-play data-track="${attr(trackStr)}"><i class="i-play" aria-hidden="true"></i> ${T('立即播放', 'Play now')}</button>
            <button type="button" class="btn" data-cs-add="${attr(row.song_id)}" data-track="${attr(trackStr)}">＋ ${T('加入选歌单', 'Add to setlist')}</button>
            <button type="button" class="btn" data-cs-cast="${attr(row.song_id)}" data-track="${attr(trackStr)}">${T('电视播放', 'Play on TV')}</button>
            <button type="button" class="btn btn--ghost" data-cs-report="${attr(row.song_id)}">${T('投诉 / 举报下架', 'Report / Takedown')}</button>
          </div>
        </div>
      </header>
      ${ytEmbedHtml}
      ${lyricsHtml}
      <section class="card cs-card cs-notice">
        <p class="small muted">${T(
          '本曲目由用户新加入唱到「最新收录」，尚未完成神学评鉴，暂不进入推荐电台。内容与版权责任由上传/提交者自行承担；如涉及侵权或内容不当，可点击上方「投诉 / 举报下架」，满 3 次举报自动下架。',
          'This song was newly added by a member and has not been theologically reviewed yet. Responsibility for rights and content rests with the uploader; 3 reports automatically take it down.',
        )}</p>
      </section>
      <style>
        .cs-page { max-width: 780px; }
        .cs-crumb { margin: 4px 0 12px; }
        .cs-head { display: flex; gap: 20px; align-items: flex-start; flex-wrap: wrap; padding: 20px; }
        .cs-meta { flex: 1; min-width: 240px; }
        .cs-badges { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
        .cs-pill { display: inline-flex; align-items: center; font-size: .78rem; padding: 2px 9px; border-radius: 999px; background: var(--surface-soft, rgba(128,128,128,.14)); color: var(--text-secondary); border: 1px solid var(--border); }
        .cs-src-pill { display: inline-flex; align-items: center; font-size: .78rem; padding: 2px 9px; border-radius: 999px; color: var(--text-secondary); opacity: .85; }
        .cs-title { margin: 0 0 6px; font-size: 1.6rem; line-height: 1.25; }
        .cs-artist { margin: 0 0 6px; color: var(--text-secondary); font-size: 1.02rem; }
        .cs-by { margin: 0 0 14px; }
        .cs-acts { display: flex; gap: 8px; flex-wrap: wrap; }
        .cs-card { margin-top: 14px; padding: 16px 20px; }
        .cs-h2 { margin: 0 0 10px; font-size: 1.05rem; }
        .cs-yt-wrap { position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; border-radius: 10px; background: #000; }
        .cs-yt-wrap iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
        .cs-src-row { margin: 10px 0 0; }
        .cs-lyrics { white-space: pre-wrap; font-family: inherit; line-height: 1.8; margin: 0; }
        .cs-notice p { margin: 0; line-height: 1.65; }
      </style>
    </div>
  `;

  return { head, body, body2: '' };
}
