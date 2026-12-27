// 歌词本 /sing 和投屏 /show 共用（D-182 / D-184）：读公开歌单 + 每首用户发布的歌词（rpc tovcore_song_lyrics 已按净支持数排好，取第一份）。
import { t } from './i18n';
import { getPlaylist, songIndex } from './store';
import { getPublic, isCode, type PublicPlaylist } from './public';
export { redirectOldCode } from './public';
import { songLyrics } from './staticlyrics';
import { esc } from './lyrics';
import { pptCurrent, pptSlides } from './ppt';
import { isOriginalId, originalCode, isYtExtId, isUrlExtId, type ExtTrackMap } from '../lib/ext-tracks';
import { getOriginal } from './originals';
import { GROUP_LIVE_API_BASE, type GroupSessionPublicResponse } from '../lib/group-sync-client';

export type SingSong = { id: string; title: string; artist: string; body: string | null };
export type Slide = { song: number; html: string; text: string; title?: boolean };

// 线上 /p/<短码>（D-188）、/show/<短码>（D-208）、/ppt/<短码>（D-331），_redirects 改写到 /sing/、/show/；?c=<短码> 照旧能开，本机 dev 不读 _redirects 就用这个
export const codeFromUrl = () => (/^\/(p|show|ppt)\/[a-z0-9]{6}/i.test(location.pathname) ? location.pathname.split('/')[2] : new URLSearchParams(location.search).get('c'))?.toLowerCase() ?? '';


/** 读歌单和歌词；短码不对 / 不存在返回原因 */
export async function loadSing(code: string): Promise<{ pl: PublicPlaylist; songs: SingSong[] } | { error: [string, string] }> {
  if (!isCode(code)) return { error: ['链接不对：找不到这个歌单。', 'Bad link: playlist not found.'] };
  let pl;
  try { pl = await getPublic(code); } catch { return { error: ['读取失败，请检查网络后刷新。', 'Could not load. Check your connection and refresh.'] }; }
  if (!pl) return { error: ['找不到这张歌单，可能已取消公开', 'Playlist not found — it may have been unpublished'] };
  return { pl, songs: await songsOf(pl.songs, '', pl.plan?.ext) };
}

/** 没登录也能投屏（D-293）：读这个浏览器里的歌单（/show/?l=<本机歌单 id>） */
export async function loadLocal(id: string): Promise<{ pl: { name: string }; songs: SingSong[] } | { error: [string, string] }> {
  const p = getPlaylist(id);
  if (!p) return { error: ['这个浏览器里没有这个歌单：请在建歌单的那台电脑 / 浏览器上打开。', 'This playlist isn’t in this browser. Open it on the device where you made it.'] };
  if (!p.songs.length) return { error: ['这个歌单还没有歌。', 'This playlist has no songs yet.'] };
  return { pl: { name: p.name }, songs: await songsOf(p.songs, '', p.plan?.ext) };
}

/** 单首投屏（D-341）：歌曲页「投屏」按钮 /show/?s=<歌曲编号>&lang=<PPT 版语言>，不用先建歌单；不能手机遥控 */
export async function loadSongs(ids: string[], lang = ''): Promise<{ pl: { name: string }; songs: SingSong[] } | { error: [string, string] }> {
  const songs = await songsOf(ids, lang);
  return { pl: { name: songs.map((x) => x.title).join(' · ') }, songs };
}

/** 小组歌单幻灯片投屏（/show/?g=<小组码>）：直接读取小组分享歌单的歌曲与歌词 */
export async function loadGroup(code: string): Promise<{ pl: { name: string }; songs: SingSong[] } | { error: [string, string] }> {
  const clean = code.trim();
  if (!clean) return { error: ['链接不对：找不到这个小组歌单。', 'Bad link: group playlist not found.'] };
  let res: GroupSessionPublicResponse;
  try {
    const resp = await fetch(`${GROUP_LIVE_API_BASE}/api/group-session/${encodeURIComponent(clean)}`);
    if (!resp.ok) return { error: ['找不到这个小组歌单，可能已过期。', 'Group playlist not found or expired.'] };
    res = (await resp.json()) as GroupSessionPublicResponse;
  } catch {
    return { error: ['读取失败，请检查网络后刷新。', 'Could not load. Check your connection and refresh.'] };
  }
  const items = res.songs?.items ?? [];
  if (!items.length) return { error: ['这个歌单还没有歌。', 'This playlist has no songs yet.'] };
  const ext: ExtTrackMap = {};
  for (const it of items) {
    if (isYtExtId(it.id) || isUrlExtId(it.id) || isOriginalId(it.id) || it.lyr) {
      ext[it.id] = {
        t: it.title,
        a: it.artist || undefined,
        lyr: it.lyr || undefined,
        u: it.audioUrl || undefined,
      };
    }
  }
  const songs = await songsOf(items.map((x) => x.id), '', ext);
  return { pl: { name: res.title || t('小组歌单', 'Group Playlist') }, songs };
}

async function songsOf(ids: string[], lang = '', ext?: ExtTrackMap): Promise<SingSong[]> {
  const idx = await songIndex();
  return Promise.all(ids.map(async (id): Promise<SingSong> => {
    const meta = ext?.[id];
    if (isOriginalId(id)) {
      const o = await getOriginal(originalCode(id)).catch(() => null);
      return {
        id,
        title: o?.title || meta?.t || id,
        artist: o?.credits || meta?.a || '',
        body: meta?.lyr?.trim() || o?.lyrics?.trim() || null,
      };
    }
    if (isYtExtId(id) || isUrlExtId(id)) {
      return {
        id,
        title: meta?.t || id,
        artist: meta?.a || '',
        body: meta?.lyr?.trim() || null,
      };
    }
    const r = idx.get(id);
    let body: string | null = null;
    try { // 先用 PPT 版（D-190，原词那种语言 = 支持最多的用户歌词那种），没有再用支持最多的用户歌词
      const [{ data }, ppt] = await Promise.all([songLyrics(id), pptCurrent(id).catch(() => [])]);
      const top = (data ?? []).find((x: { status: string }) => x.status !== 'hidden') as { body: string; lang: string } | undefined;
      body = (ppt.find((p) => p.lang === (lang || top?.lang)) ?? ppt[0])?.body ?? top?.body ?? null;
    } catch { /* 网络失败：当没有歌词 */ }
    return { id, title: r?.[1] ?? t('（这首歌已不在目录里）', '(No longer in the catalog)'), artist: r?.[3] ?? '', body };
  }));
}

/** 投屏分屏：每首先一屏歌名，再一段一屏，超过 6 行的平均切开（D-194） */
export function slidesOf(songs: SingSong[]): Slide[] {
  const out: Slide[] = [];
  songs.forEach((s, i) => {
    out.push({ song: i, title: true, html: `<div class="st-title">${esc(s.title)}</div>${s.artist ? `<div class="st-by">${esc(s.artist)}</div>` : ''}`, text: s.title });
    for (const z of s.body ? pptSlides(s.body) : []) { // 每屏最多 6 行（D-190 / D-194）
      if (z.lines.length) out.push({ song: i, html: `<p${z.ch ? ' class="ch"' : ''}>${z.lines.map(esc).join('<br>')}</p>`, text: z.lines.join('\n') }); // 副歌 class=ch（D-193）
    }
  });
  return out;
}
