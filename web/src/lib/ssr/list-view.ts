// 列表 / 经文页要的数据（D-132），构建时算：SongList.astro 直接用，经文页写进 /ssr-data/v/<分片>.bin
import { ERA_LIVE } from '../era';
import { bethelArtist } from '../bethel';
import { songStyles, artistStyleOf } from '../style';
import { type Song, langGroup, LANG_TAG, bookUrl, byTopic, byArtist, byBook, topicSlug, artistSlug, songs as allSongs, artistProfileName,
  byAlbum, albumSlug, albumUrl, ALBUM_MIN, SERIES, SERIES_GROUPS, seriesOfAlbum, seriesSongs, seriesUrl, artistUrl } from '../songs';
import { hasAudio, audioId, youtubeOf } from '../audio';
import { artistEn, refEn, topicEn, bookEn } from '../i18n';
import { parseChineseRef, bookName } from '../bible';
import { verseText, byRating } from '../verses';
import type { Passage } from '../scripture';
import { trackJson } from './html';
import { tagsOf, SCENES } from '../tempo';
import taxonomy from '../../../../data/taxonomy.json';
import { tierOf, TIERS } from '../tier';
import profiles from '../../../../data/artist-profiles.json';
import { artistStats, artistTop } from '../artist-stats';
import { eraOf } from '../era';
import { artistLean, PRESET_LEAN } from '../artist-lean';
import { labelOf, artistKind } from '../channel-artist';
import { artistPortrait } from '../artist-portraits';
import { LIST_PAGE, SHOW_WARNINGS, type ArtistInfo, type SongRow, type VerseView, type ListView, type AllView, type CollInfo } from './list-render';

export const songRow = (s: Song): SongRow => ({
  id: s.id, t: s.title, a: s.artist, ae: artistEn(s.artist), al: s.albums[0] ?? '', sl: langGroup(s), tag: LANG_TAG[s.lang] ?? null,
  sc: s.evaluation?.theology ?? null, tr: hasAudio(s.id) ? trackJson(s.id, s.title, s.artist, s.evaluation?.theology) : '',
  src: audioId(s.id) ? 'a' : youtubeOf(s.id) ? 'y' : '',
  tp: tagsOf(s.id, audioId(s.id), s.topics ?? []).tempo,  // 快慢不限分数（D-239）
  ...(ERA_LIVE && s.era ? { er: s.era } : {}), ...(songStyles(s).length ? { st: songStyles(s).join(' ') } : {}),  // 年代 / 风格筛选（D-297；没 AI 风格的按音乐人多数，D-306；多个空格分隔，D-319）
});

export function verseView(v: { ref: string; slug: string; p: Passage; songs: Song[] }): VerseView {
  const { ref, p, songs } = v;
  const en = refEn(ref) || ref;
  const code = parseChineseRef(ref);
  const zh = verseText(p.zh);
  return {
    head: { title: `${ref} · 引用这节经文的诗歌`, titleEn: `${en} — songs on this verse`, description: `${ref}「${zh.slice(0, 80)}」——引用这节经文的 ${songs.length} 首敬拜诗歌。`, path: `/v/${v.slug}/`, jsonld: [] },
    ref, en, book: code ? { zh: ref.split(' ')[0], en: en.replace(/\s*\d.*$/, ''), url: bookUrl(code) } : null,
    zh: p.zh, enText: p.en, songs: songs.map(songRow),
  };
}

// ---- 主题 / 音乐人 / 书卷 / 全部歌曲 ----

export type ListKind = 'topic' | 'artist' | 'book' | 'theme' | 'scene' | 'album' | 'series';
const KIND: Record<ListKind, [string, string]> = { topic: ['主题', 'Topic'], artist: ['音乐人', 'Artist'], book: ['经文书卷', 'Book of the Bible'], theme: ['主题', 'Topic'], scene: ['场景', 'Occasion'], album: ['专辑', 'Album'], series: ['系列', 'Series'] };

/** 受控主题 40 个（D-242）/ 场景（D-241）各自的歌：评鉴标签 + 爱赞美标签映射（lib/tempo.ts tagsOf） */
export const THEMES = taxonomy.themes.map((t) => ({ code: t.code, zh: t.zh, en: t.en, group: t.group }));
export const SCENE_LIST = Object.entries(SCENES).map(([key, v]) => ({ key, ...v }));
export const byTheme = new Map<string, Song[]>(), byScene = new Map<string, Song[]>();
for (const s of allSongs) {
  const tg = tagsOf(s.id, audioId(s.id), s.topics ?? []);
  for (const c of tg.themes ?? []) (byTheme.get(c) ?? byTheme.set(c, []).get(c)!).push(s);
  for (const c of tg.scenes ?? []) (byScene.get(c) ?? byScene.set(c, []).get(c)!).push(s);
}

// 音乐人介绍 + 已核实警示（D-162）。{ "same": "X" } = 和 X 共用一份（同一教会的几个团共用时用）
type Prof = { church?: ArtistInfo['church']; tradition?: ArtistInfo['tradition']; style?: ArtistInfo['style']; intro?: ArtistInfo['intro']; introSources?: string[]; warnings?: ArtistInfo['warnings']; same?: string;
  founded?: number; born?: boolean; active?: number; origin?: ArtistInfo['origin']; links?: ArtistInfo['links']; signature?: string[] };
const PROF = (profiles as unknown as { artists: Record<string, Prof> }).artists;
export function artistInfoOf(name: string): ArtistInfo {
  let p = PROF[name] ?? PROF[artistProfileName.get(name) ?? ''];
  if (p?.same) p = PROF[p.same];
  const list = byArtist.get(name) ?? [];
  const top = artistTop(list, p?.signature);
  const pt = artistPortrait(name);
  return { church: p?.church, tradition: p?.tradition, style: p?.style, intro: p?.intro, introSources: p?.introSources, warnings: SHOW_WARNINGS ? p?.warnings ?? [] : [],
    founded: p?.founded, born: p?.born, origin: p?.origin, links: p?.links, stats: artistStats(list), top, lean: artistLean(name, p?.tradition) ?? PRESET_LEAN, bethel: bethelArtist(name) ?? undefined,
    ...(pt ? { avatar: pt.avatar, hero: pt.hero } : {}),
    era: p?.born ? eraOf(p.active ?? (p.founded && p.founded < 1880 ? p.founded : undefined)) : eraOf(p?.founded) }; // D-280 / D-294：团体按成立年；个人按出道年 active（1880 前出生的按出生年，结果一样是传统圣诗）
}

// 网站音乐人页的代表歌曲行（D-280）：top 是 id，换成 SongRow 才能渲染、播放
const withTopRows = (a: ArtistInfo, list: Song[]): ArtistInfo => {
  const by = new Map(list.map((s) => [s.id, s]));
  return { ...a, topRows: (a.top ?? []).map((id) => by.get(id)).filter((s): s is Song => !!s).map(songRow) };
};
/** 一张列表的所有页：评分高的在前（D-56），然后没评的；超过 LIST_PAGE 首的中文、英文各自分页 */
function listPages(kind: ListKind, slug: string, name: string, nameEn: string, list: Song[], coll?: CollInfo): ListView[] {
  const [k, kEn] = KIND[kind];
  const evaluated = byRating(list.filter((s) => s.evaluation));
  // 专辑 / 系列按卷序、收录顺序（同安卓 D-418），别的评分高的在前
  const ordered = coll ? list : [...evaluated, ...list.filter((s) => !s.evaluation)];
  const zh = ordered.filter((s) => langGroup(s) === 'zh'), en = ordered.filter((s) => langGroup(s) === 'en');
  const pages = Math.max(1, Math.ceil(zh.length / LIST_PAGE), Math.ceil(en.length / LIST_PAGE));
  const base = `/${kind}/${slug}`;
  return Array.from({ length: pages }, (_, i) => {
    const page = i + 1;
    const rows = pages === 1 ? ordered : [...zh.slice(i * LIST_PAGE, page * LIST_PAGE), ...en.slice(i * LIST_PAGE, page * LIST_PAGE)];
    const p = page > 1 ? ` 第 ${page} 页` : '', pEn = page > 1 ? `, page ${page}` : '';
    return {
      head: { title: `${name}（${k}）${p}`, titleEn: `${nameEn || name} (${kEn})${pEn}`, description: `${k}「${name}」的敬拜诗歌，共 ${list.length} 首。`, path: page > 1 ? `${base}/${page}/` : `${base}/`, jsonld: [] },
      kind: k, kindEn: kEn, name, nameEn, n: list.length, nEval: evaluated.length, showArtist: kind !== 'artist' || artistKind(name) === 'label', // 发行方页的歌是不同乐队 / 艺人的（D-399）
      page, pages, base, rows: rows.map(songRow),
      ...(coll ? { coll } : {}),
      ...(kind === 'artist' ? { artist: { ...withTopRows(artistInfoOf(name), list), mstyle: artistStyleOf(name) }, ...(artistKind(name) ? { artistKind: artistKind(name) } : {}) } : {}),
    };
  });
}
/** 所有分类页（键 = <kind>/<slug>/<页码>） */
export function allListPages(): [string, ListView][] {
  const out: [string, ListView][] = [];
  const add = (kind: ListKind, slug: string, name: string, nameEn: string, list: Song[]) =>
    listPages(kind, slug, name, nameEn, list).forEach((v) => out.push([`${kind}/${slug}/${v.page}`, v]));
  for (const [name, list] of byTopic) add('topic', topicSlug.get(name)!, name, topicEn(name), list);
  // 发行方（D-399）：它的页列登记在它名下的 + 它发行的（视频在它频道上的）全部歌
  const byLabel = new Map<string, Song[]>();
  for (const s of allSongs) { const l = labelOf(s); if (l) byLabel.set(l, [...(byLabel.get(l) ?? []), s]); }
  for (const [name, list0] of byArtist) {
    const slug = artistSlug.get(name)!;
    const list = artistKind(name) === 'label' ? [...new Set([...list0, ...(byLabel.get(name) ?? [])])] : list0;
    add('artist', slug, name, artistEn(name), list);
    // 大音乐人（分页的）另出四档子页 /artist/<slug>/<a|b|c|d>/（D-229 / O-130）：一页放不下，浏览器里没法按档筛
    if (!out.some(([k]) => k === `artist/${slug}/2`)) continue;
    const counts = Object.fromEntries(TIERS.map((t) => [t.k, list.filter((s) => tierOf(s.evaluation?.theology) === t.k).length]));
    const nav = (cur: string) => ({ slug, counts, cur });
    for (const [k, v] of out) if (k.startsWith(`artist/${slug}/`) && !k.slice(`artist/${slug}/`.length).includes('/')) v.tierNav = nav('');
    for (const t of TIERS) {
      if (!counts[t.k]) continue;
      const sub = list.filter((s) => tierOf(s.evaluation?.theology) === t.k);
      listPages('artist', `${slug}/${t.k}`, name, artistEn(name), sub).forEach((v) => {
        v.tierNav = nav(t.k);
        v.head = { ...v.head, title: `${name}（音乐人）· ${t.zh}${v.page > 1 ? ` 第 ${v.page} 页` : ''}`, titleEn: `${artistEn(name) || name} (Artist) · ${t.en}${v.page > 1 ? `, page ${v.page}` : ''}`,
          description: `音乐人「${name}」神学评分「${t.zh}」档的诗歌，共 ${sub.length} 首。` };
        out.push([`artist/${slug}/${t.k}/${v.page}`, v]);
      });
    }
  }
  for (const [code, list] of byBook) add('book', code, bookName(code), bookEn(code), list);
  for (const t of THEMES) if (byTheme.get(t.code)?.length) add('theme', t.code, t.zh, t.en, byTheme.get(t.code)!);
  for (const t of SCENE_LIST) if (byScene.get(t.key)?.length) add('scene', t.key, t.zh, t.en, byScene.get(t.key)!);
  // 专辑 / 系列（D-420，跟安卓 D-418）
  const addColl = (kind: 'album' | 'series', slug: string, name: string, nameEn: string, list: Song[], coll: CollInfo) =>
    listPages(kind, slug, name, nameEn, list, coll).forEach((v) => out.push([`${kind}/${slug}/${v.page}`, v]));
  for (const [name, list] of byAlbum) if (list.length >= ALBUM_MIN) addColl('album', albumSlug.get(name)!, name, name, list, albumColl(name, list));
  for (const x of SERIES) { const list = seriesSongs(x); if (list.length) addColl('series', x.id, x.name, x.en || x.name, list, seriesColl(x.id, list)); }
  return out;
}
// 专辑 / 系列页头（D-420）：封面颜色按已评歌的平均分档；专辑带所属系列、主要音乐人（最多 3 位），系列带各卷
const avgScore = (list: Song[]) => { const r = list.map((s) => s.evaluation?.theology).filter((x): x is number => !!x); return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null; };
function albumColl(name: string, list: Song[]): CollInfo {
  const x = seriesOfAlbum.get(name);
  const n = new Map<string, number>();
  for (const s of list) if (s.artist) n.set(s.artist, (n.get(s.artist) ?? 0) + 1);
  const artists = [...n].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([a]) => ({ zh: a, en: artistEn(a) || a, url: artistUrl(a) + '/' }));
  return { score: avgScore(list), artists, ...(x ? { series: { zh: x.name, en: x.en || x.name, url: seriesUrl(x) + '/', vol: x.albums.indexOf(name) + 1, vols: x.albums.length } } : {}) };
}
function seriesColl(id: string, list: Song[]): CollInfo {
  const x = SERIES.find((y) => y.id === id)!, g = SERIES_GROUPS.find((y) => y.code === x.group);
  return { score: avgScore(list), ...(g ? { group: { zh: g.name, en: g.en } } : {}),
    vols: x.albums.map((a) => ({ name: a, url: albumUrl(a) ? albumUrl(a) + '/' : '', n: byAlbum.get(a)?.length ?? 0 })).filter((v) => v.n) };
}
/** 分类页第 2 页起的网址（站点地图用） */
export const listMorePages = () => allListPages().filter(([, v]) => v.page > 1).map(([, v]) => v.head.path);

// 全部歌曲（中文 /songs/、英文 /songs/en/ 各自分页，D-120；每页 50 首，和 sitemap.ts 一致）
export const ALL_PAGE = 50;
export function allSongsPages(): [string, AllView][] {
  const out: [string, AllView][] = [];
  for (const lang of ['zh', 'en'] as const) {
    const list = allSongs.filter((s) => langGroup(s) === lang), other = allSongs.filter((s) => (lang === 'zh' ? s.lang === 'en' : langGroup(s) === 'zh')).length;
    const last = Math.max(1, Math.ceil(list.length / ALL_PAGE)), root = lang === 'zh' ? '/songs' : '/songs/en';
    const titleZh = lang === 'zh' ? '全部中文歌' : '全部英文歌', titleEn = lang === 'zh' ? 'All Chinese Songs' : 'All English Songs';
    for (let page = 1; page <= last; page++) out.push([`${lang}/${page}`, {
      head: { title: page > 1 ? `${titleZh} 第 ${page} 页` : titleZh, titleEn: page > 1 ? `${titleEn}, page ${page}` : titleEn, description: '', path: page > 1 ? `${root}/${page}/` : `${root}/`, jsonld: [] },
      lang, total: list.length, page, last, nOther: other,
      // 和 Astro paginate 给的一样（不带结尾斜杠）
      prev: page > 1 ? (page === 2 ? root : `${root}/${page - 1}`) : null, next: page < last ? `${root}/${page + 1}` : null,
      rows: list.slice((page - 1) * ALL_PAGE, page * ALL_PAGE).map(songRow),
    }]);
  }
  return out;
}

/** 分类页的 getStaticPaths：正式构建只出外壳（/<kind>/__shell__/），本机 dev / TOVCORE_STATIC=1 每页一个 */
import { SHELL_ONLY } from './build';
export function listPaths(kind: ListKind) {
  if (SHELL_ONLY) return [{ params: { p: '__shell__' }, props: { view: null } }];
  return allListPages().filter(([k]) => k.startsWith(kind + '/')).map(([k, view]) => {
    const [, slug, ...rest] = k.split('/'); // artist/<slug>/<页> 或 artist/<slug>/<档>/<页>（D-229）
    const page = rest.pop()!, path = [slug, ...rest].join('/');
    return { params: { p: page === '1' ? path : `${path}/${page}` }, props: { view } };
  });
}
/** 全部歌曲的 getStaticPaths：正式构建只出一个外壳 /songs/__shell__/（中英文共用） */
export function allSongsPaths(lang: 'zh' | 'en') {
  if (SHELL_ONLY) return lang === 'zh' ? [{ params: { page: '__shell__' }, props: { view: null } }] : [];
  return allSongsPages().filter(([k]) => k.startsWith(lang + '/')).map(([, view]) => ({ params: { page: view.page === 1 ? undefined : String(view.page) }, props: { view } }));
}
