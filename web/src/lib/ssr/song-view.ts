// 歌曲页要用的东西（D-132），构建时从歌曲目录算好：本机 dev 直接交给 song-render.ts，
// 构建时写进 /ssr-data/song/<分片>.bin，线上 Function 读出来再交给同一个 song-render.ts。
// 原来写在 pages/song/[id].astro 前半段的那些计算都搬到这里。
import { tagsOf, SCENES } from '../tempo';
import taxonomy from '../../../../data/taxonomy.json';
const THEME_NAME = new Map(taxonomy.themes.map((t) => [t.code, t]));
import { songs, zhTitle, enTitle, zhLyricsUrl, enLyricsUrl, otherVersions, pairedSongs, LANG_TAG, workWriters, topicUrl, artistUrl, bookUrl, langGroup, albumUrl, seriesOfAlbum, seriesUrl, type Song } from '../songs';
import { bookName } from '../bible';
import { audioId } from '../audio';
import { bethelOf } from '../bethel';
import { youtubeOf, youtubeById } from '../youtube';
import { topicEn, artistEn, bookEn, refEn } from '../i18n';
import { rankOf, percentileOf, relatedSongs } from '../related';
import { passages } from '../scripture';
import { verseUrl } from '../verses';
import { trackJson } from './html';
import { ERAS, ERA_LIVE } from '../era';
import { styleOf, songStyles, STYLES } from '../style';
import type { SongView, SongLink, Hit, Item } from './song-render';
import { songRev } from '../revisions-data';

// 整张专辑一起改（D-303）：音乐人 + 专辑名 → 歌曲 id，第一次用时建
// 专辑属于哪个系列（D-420）
const seriesOf = (a: string) => { const x = seriesOfAlbum.get(a); return x ? { series: { zh: x.name, en: x.en || x.name, url: seriesUrl(x) + '/' } } : {}; };
let albumIndex: Map<string, string[]> | null = null;
const albumSongs = (artist: string, album: string | undefined) => {
  if (!album) return [];
  if (!albumIndex) { albumIndex = new Map(); for (const x of songs) for (const b of x.albums) { const k = x.artist + '\u0001' + b; (albumIndex.get(k) ?? albumIndex.set(k, []).get(k)!).push(x.id); } }
  return albumIndex.get(artist + '\u0001' + album) ?? [];
};

// 内容提示类标签（淡金）；其余主题类标签算神学 / 经文（淡紫）
const NOTICE_TAGS = new Set(['宣告式语言', '亲密关系语言', '物质祝福', '翻译作品']);
const SITE = 'https://tovcore.com/';
const link = (x: Song): SongLink => ({ id: x.id, title: x.title, artist: x.artist, artistEn: artistEn(x.artist) });

export function songView(s: Song): SongView {
  const e = s.evaluation, en_ = e?.en;
  const notices = [...s.topics.filter((t) => NOTICE_TAGS.has(t)), ...(s.isTranslation ? ['翻译作品'] : [])];
  const topics = s.topics.filter((t) => !NOTICE_TAGS.has(t));
  // 评鉴明细（标准 v2.0，D-98）：三小项各 10 分起扣，丰富度 0–2 加分（D-228）；每项列出命中的检查点和原句
  const hitsOf = (letter: string): Hit[] => (e?.hits ?? []).map((h, i) => ({ code: h.code, line: h.line, why: h.why, whyEn: en_?.hits?.[i]?.why ?? '' })).filter((h) => h.code.startsWith(letter));
  const fq = e?.focusQuestions, fqEn = en_?.focus_questions;
  const items: Item[] = e ? [
    { key: 'biblical', score: e.sub.B, reason: e.biblicalReason, reasonEn: en_?.biblical_reason ?? '', hits: hitsOf('B') },
    { key: 'focus', score: e.sub.F, reason: e.focusReason, reasonEn: en_?.focus_reason ?? '', hits: hitsOf('F') },
    { key: 'clarity', score: e.sub.C, reason: e.clarityReason, reasonEn: en_?.clarity_reason ?? '', hits: hitsOf('C') },
  ] : [];
  const pctl = percentileOf(s);
  // 诗歌试听（D-59）：爱赞美来的中文歌，音源引用对方地址，不复制；英文歌放官方频道 YouTube 视频（D-62），都进底部播放器（D-125）
  const zmId = audioId(s.id);
  const yt = youtubeOf(s);
  const paired = pairedSongs(s);
  // 搜歌词（D-39 / D-43）：中文、英文各一行
  const en = enTitle(s);
  const zh = zhTitle(s) || (en ? '' : s.title);
  const lyricRows = [
    ...(zh ? [{ lang: 'zh', label: '中文歌词', title: zh, urls: [['Google', zhLyricsUrl(s, 'google')], ['百度', zhLyricsUrl(s, 'baidu')]] as [string, string][] }] : []),
    ...(en ? [{ lang: 'en', label: 'English lyrics', title: en, urls: [['Google', enLyricsUrl(s, 'google')], ['百度', enLyricsUrl(s, 'baidu')]] as [string, string][] }] : []),
  ];
  const allRefs = [...s.scripture, ...(e?.scriptureRefs ?? [])];
  const info = [
    ['作词', 'Lyrics', s.lyricist],
    ['作曲', 'Music', s.composer],
    ['年份', 'Year', s.year],
    ...(s.isTranslation ? [['原名', 'Original', s.originalTitle], ['译者', 'Translator', s.translator || '未查到']] : []),
    // 字段顺序同安卓 SongScreen（D-302）
    ['专辑', 'Album', s.albums.map((a) => `《${a}》`).join(' ')],
    ['出处', 'Source', s.publisher],
  ].filter(([, , v]) => v) as [string, string, string][];
  // 年代（D-294）/ 风格（D-297）：中英各一份，开关没开不显示
  const era = ERA_LIVE ? ERAS.find((x) => x.key === s.era) : undefined, sts = songStyles(s).map((c) => STYLES.find((x) => x.code === c)).filter((x) => !!x);  // D-319 列全部
  const bt = bethelOf(s.id); // 伯特利体系（D-428）
  const tagInfo = [...(bt ? [['伯特利体系', 'Bethel network', bt.zh, bt.en]] : []), ...(era ? [['年代', 'Era', era.zh, era.en]] : []), ...(sts.length ? [['风格', 'Style', sts.map((x) => x.zh).join('、'), sts.map((x) => x.en).join(', ')]] : [])] as [string, string, string, string][];

  // SEO & GEO（D-78 + AI 结构化收录）：作品 + 完整神学评鉴（含 0-10 Rating、经文引用与维度明细）+ 面包屑
  const songUrl = `${SITE}song/${s.id}/`;
  const artistHref = s.artist ? new URL(artistUrl(s.artist) + '/', SITE).href : '';
  const allScriptureRefs = [...new Set([...s.scripture, ...(e?.scriptureRefs ?? [])])].slice(0, 12);
  const jsonld: object[] = [
    {
      '@context': 'https://schema.org', '@type': 'MusicComposition', name: s.title, ...(en ? { alternateName: en } : {}), url: songUrl,
      inLanguage: s.lang === 'zh' ? 'zh-Hans' : s.lang,
      ...(s.lyricist ? { lyricist: { '@type': 'Person', name: s.lyricist } } : {}),
      ...(s.composer ? { composer: { '@type': 'Person', name: s.composer } } : {}),
      ...(/^\d{4}$/.test(s.year) ? { dateCreated: s.year } : {}),
      ...(s.artist ? { recordedAs: { '@type': 'MusicRecording', name: s.title, byArtist: { '@type': 'MusicGroup', name: s.artist, url: artistHref } } } : {}),
      ...(s.topics.length ? { keywords: s.topics.join(', ') } : {}),
      ...(allScriptureRefs.length ? { citation: allScriptureRefs } : {}),
      ...(e ? {
        review: {
          '@type': 'Review',
          name: `${s.title} 神学评鉴`,
          reviewBody: e.summary,
          reviewRating: {
            '@type': 'Rating',
            ratingValue: Number(e.theology.toFixed(1)),
            bestRating: 10,
            worstRating: 0,
          },
          author: { '@type': 'Organization', name: '唱到 - 基督教诗歌', url: SITE },
        },
      } : {}),
    },
    {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: '唱到 - 基督教诗歌', item: SITE },
        ...(s.artist ? [{ '@type': 'ListItem', position: 2, name: s.artist, item: artistHref }] : []),
        { '@type': 'ListItem', position: s.artist ? 3 : 2, name: s.title, item: songUrl },
      ],
    },
  ];

  const ref = (r: string) => ({ r, en: refEn(r) });
  return {
    id: s.id, ...(s.mergedFrom?.length ? { mergedFrom: s.mergedFrom } : {}), title: s.title, altTitle: s.altTitle, artist: s.artist, artistEn: artistEn(s.artist), artistUrl: s.artist ? artistUrl(s.artist) : '',
    langTag: LANG_TAG[s.lang] ?? null, lang: s.lang,
    head: {
      title: s.title,
      titleEn: en_?.title_en || en || s.title,
      description: e ? `${s.title}：${e.summary}` : `${s.title}${s.artist ? '（' + s.artist + '）' : ''}：资料、主题与相关经文。神学评鉴：未评。`,
      path: `/song/${s.id}/`,
      jsonld,
    },
    e: e ? {
      theology: e.theology, summary: e.summary, summaryEn: en_?.summary ?? '', sub: e.sub, items, rich: hitsOf('R'),
      qa: fq ? [
        [fq.q1_final_object, fqEn?.q1_final_object ?? ''], [fq.q2_role_of_I, fqEn?.q2_role_of_I ?? ''],
        [fq.q3_source_of_hope, fqEn?.q3_source_of_hope ?? ''], [fq.q4_remove_god_test, fqEn?.q4_remove_god_test ?? ''],
      ] : [],
      refs: e.scriptureRefs.map(ref), depth: e.depth, depthEn: e.depth ? topicEn(e.depth) : '', rv: e.rubricVersion,
    } : null,
    rank: rankOf(s), // 排行名次 + 同类百分位（D-105）
    pctl: pctl ? { ...pctl, topicEn: pctl.topic ? topicEn(pctl.topic) : '' } : null,
    listen: zmId ? `https://www.zanmei.ai/song/${zmId}.html` : '',
    yt: yt ? { id: yt.id, channel: yt.channel, ...(yt.user ? { user: true as const } : {}) } : null,
    track: zmId || yt ? trackJson(s.id, s.title, s.artist, e?.theology) : '',
    // 风格 / 声音投票卡（D-306）：起步值 = AI 风格（ai）或音乐人多数（artist），用户票在浏览器里盖
    tagVote: { id: s.id, artist: s.artist, style: songStyles(s).join(','), src: songRev(s.id, 'style') !== undefined ? 'rev' : styleOf(s.id) ? 'ai' : songStyles(s).length ? 'artist' : '' },
    lyricRows, info, tagInfo,
    ...(s.albums.some((a) => albumUrl(a) || seriesOfAlbum.has(a)) ? { albumLinks: s.albums.map((a) => ({ name: a, url: albumUrl(a) ? albumUrl(a) + '/' : '', ...seriesOf(a) })) } : {}), eraHelp: ERA_LIVE && !s.era, canPlay: !!zmId,
    // 主题 / 场景（D-242 / D-241）：有受控标签就列它们，没有才列爱赞美原标签
    topics: (() => {
      const tg = tagsOf(s.id, audioId(s.id), s.topics);
      const mine = [...(tg.themes ?? []).flatMap((c) => { const t = THEME_NAME.get(c); return t ? [{ t: t.zh, en: t.en, url: `/theme/${c}/` }] : []; }),
        ...(tg.scenes ?? []).flatMap((k) => SCENES[k] ? [{ t: SCENES[k].zh, en: SCENES[k].en, url: `/scene/${k}/` }] : [])];
      return mine.length ? mine : topics.map((t) => ({ t, en: topicEn(t), url: topicUrl(t) }));
    })(),
    notices: notices.map((t) => ({ t, en: topicEn(t) })),
    scripture: s.scripture.slice(0, 12).map(ref),
    ...(s.bibleText ? { bibleText: { refs: s.bibleText.refs.map(ref), cov: s.bibleText.cov } } : {}),
    // 快歌 / 慢歌（D-221 / D-222）：自动分的结果只给 ≥8.5 的歌，投票纠正在浏览器里读
    ...(tagsOf(s.id, audioId(s.id), s.topics).tempo ? { tempo: tagsOf(s.id, audioId(s.id), s.topics).tempo } : {}),  // 不限分数（D-239）
    ...(songRev(s.id, 'tempo') !== undefined ? { tempoRev: true } : {}),
    edit: (() => {
      const tg = tagsOf(s.id, audioId(s.id), s.topics), st = songStyles(s);
      return { title: s.title, artist: s.artist, albums: s.albums, lyricist: s.lyricist, composer: s.composer, year: s.year, lang: s.lang, tempo: tg.tempo ?? '',
        era: s.era ?? '', style: st, scripture: s.scripture, theme: tg.themes ?? [], scene: tg.scenes ?? [],
        albumSongs: albumSongs(s.artist, s.albums[0]) };
    })(),
    books: s.books.map((c) => ({ zh: bookName(c), en: bookEn(c), url: bookUrl(c) })),
    // 英中对照（D-42 / D-50）：中文歌 → 英文原歌；英文歌 → 已知中文版（网站不翻译歌词）
    pairZh: s.lang === 'zh' && s.work ? { work: s.work, writers: workWriters(s.work), items: paired.slice(0, 12).map(link) } : null,
    pairEn: s.lang === 'en' ? paired.slice(0, 12).map(link) : null,
    versions: otherVersions(s).map(link),
    // 演唱版本（D-151）：跨音乐人合并进来的，各放各的爱赞美音频
    // D-356：每个版本带 id（投票按它记）；频道翻唱（yt-<视频 id>）放 YouTube
    performers: (s.performers ?? []).map((p) => ({
      id: p.id, artist: p.artist, artistEn: artistEn(p.artist), artistUrl: artistUrl(p.artist), albums: p.albums.slice(0, 3),
      track: audioId(p.id) || youtubeById(p.id) ? trackJson(p.id, s.title, p.artist, e?.theology) : '',
    })),
    related: relatedSongs(s, 8).map(({ song: x, why: w }) => ({
      ...link(x), score: x.evaluation?.theology ?? null, sl: langGroup(x),
      whyZh: w.kind === 'scripture' ? `同一章经文 · ${w.label}` : w.kind === 'artist' ? '同一音乐人' : `同主题 · ${w.label}`,
      whyEn: w.kind === 'scripture' ? `Same chapter · ${refEn(w.label) || w.label}` : w.kind === 'artist' ? 'Same artist' : `Same topic · ${topicEn(w.label) || w.label}`,
    })),
    // 点经文弹出原文（D-35）：原文嵌进页面，不另外请求
    verses: Object.fromEntries(Object.entries(passages(allRefs)).map(([k, p]) => [k, { ...p, refEn: refEn(p.ref) || p.ref, url: verseUrl(p.ref) }])),
  };
}
