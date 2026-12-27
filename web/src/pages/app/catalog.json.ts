// 原生 App 用的歌曲目录（D-69）：全部歌曲的资料 + 分类表，构建时生成。字段说明见 docs/APP-API.md。
// 不含歌词（D-22）。评鉴全文在 /app/evaluations.json，经文原文在 /app/verses.json。
import { songs, songAlias, byTopic, byArtist, byBook, topicSlug, artistSlug, TEACHING } from '../../lib/songs';
import { CHANNEL_ARTISTS, labelOf, artistKind } from '../../lib/channel-artist';
import { topicEn, artistEn, bookEn } from '../../lib/i18n';
import { bookName } from '../../lib/bible';
import { coverOf } from '../../lib/covers';
import { youtubeOf, youtubeById, videoYear, videoForm, videoPublished } from '../../lib/youtube';
import { audioId } from '../../lib/audio';
import { bethelOf } from '../../lib/bethel';
import { play as bethelPlay } from '../../../../data/bethel-switch.json';
import { tagsOf, SCENES } from '../../lib/tempo';
import { stylesOf, STYLES } from '../../lib/style';
import { focusOf, FOCUS } from '../../lib/focus';
import taxonomy from '../../../../data/taxonomy.json';
import seriesData from '../../../../data/series.json';
const GROUP_EN: Record<string, string> = { '救恩与福音': 'Salvation & Gospel', '神是谁 / 神的作为': 'Who God Is & What God Does', '基督 / 圣灵': 'Christ & the Spirit', '基督徒生命': 'Christian Life' };
import { popularArtists } from '../../lib/popular';
import { artistInfoOf } from '../../lib/ssr/list-view';
import { ERA_LIVE } from '../../lib/era';

// 音乐人资料（D-162）：有就带 profile，没有就不带这个键（目录小一点）
function profileOf(name: string) {
  const a = artistInfoOf(name);
  // 自动概况 + 代表歌曲（D-280）：每个音乐人都带。stats = { zh, en, rated, avg, themes }，top = 歌曲 id
  const auto = { ...(a.bethel ? { bethel: a.bethel } : {}), ...(a.stats ? { stats: a.stats } : {}), ...(a.top?.length ? { top: a.top } : {}), ...(ERA_LIVE && a.era ? { era: a.era } : {}), ...(a.avatar ? { avatar: a.avatar } : {}), ...(a.hero ? { hero: a.hero } : {}) }; // era：按 founded 算（D-294）
  if (!a.church && !a.tradition && !a.style && !a.intro && !a.warnings.length && !a.founded && !a.origin && !a.links) return auto;
  return { ...auto, profile: {
    ...(a.church ? { church: a.church } : {}), ...(a.tradition ? { tradition: a.tradition } : {}), ...(a.style ? { style: a.style } : {}),
    ...(a.intro ? { intro: a.intro, intro_sources: a.introSources ?? [] } : {}),
    ...(a.founded ? { founded: a.founded, ...(a.born ? { born: true } : {}) } : {}), ...(a.origin ? { origin: a.origin } : {}), ...(a.links ? { links: a.links } : {}),
    warnings: a.warnings.map((w) => ({ person: w.person, role: w.role ?? null, level: w.level, year: w.year ?? null, outcome: w.outcome ?? null, summary: w.summary, sources: w.sources })),
  } };
}

// 省掉空值（O-135，2026-10-08）：目录 22MB 让安卓启动内存爆掉，""、[]、false、null 都不写，缺的字段 App 按空值处理。
// 例外：编号是纯数字的歌，空 audio_id 照写——0.3.21 及更早的安卓缺 audio_id 时会拿编号当音源
function slim<T extends Record<string, unknown>>(o: T, id: string) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === '' || v === false || v == null || (Array.isArray(v) && !v.length)) {
      if (k === 'audio_id' && /^\d+$/.test(id)) out[k] = '';
      continue;
    }
    out[k] = v;
  }
  return out;
}

export const VERSION = 1;


export function GET() {
  const out = {
    version: VERSION,
    bethel_play: bethelPlay, // 伯特利体系的歌放不放（D-428 开关，data/bethel-switch.json）：false = App 连用户链接、歌单视频也不放
    generated_at: new Date().toISOString(),
    songs: songs.map((s) => slim({
      id: s.id,
      title: s.title,
      alt_title: s.altTitle,
      artist: s.artist,
      albums: s.albums,
      publisher: s.publisher,
      lyricist: s.lyricist,
      composer: s.composer,
      year: s.year,
      ...(youtubeOf(s) && videoPublished(youtubeOf(s)!.id) ? { source_published: videoPublished(youtubeOf(s)!.id) } : {}),
      is_translation: s.isTranslation,
      original_title: s.originalTitle,
      translator: s.translator,
      lang: s.lang,
      era: ERA_LIVE ? s.era : undefined, // 年代五段（D-294）：hymn / classic / 2000s / 2010s / recent，查不到没有
      work: s.work,
      topics: s.topics,
      books: s.books,
      scripture: s.scripture,
      // 标准 v2.0（D-98 / D-108）：score = 10 分制一位小数。旧的 theology 星（score ÷ 2）2026-10-08 起不再给（O-135，现役 App 都读 score）
      score: s.evaluation ? s.evaluation.theology : null,
      // 评鉴时间（ISO，D-215）：App 首页「最新高分」按它排；没评或旧结果没有就空串
      evaluated_at: s.evaluation?.evaluatedAt ?? '',
      title_en: s.evaluation?.en?.title_en ?? '',
      cover: coverOf(s)?.url ?? '',
      youtube: youtubeOf(s)?.id ?? '', // 英文歌官方 YouTube 视频 id（D-62）；没有 mp3 的英文歌，安卓播放器放它（D-125）
      youtube_channel: youtubeOf(s)?.channel ?? '', // 视频所在的官方频道名，播放器视频框上显示（D-125）
      ...(youtubeOf(s) && videoYear(youtubeOf(s)!.id) ? { youtube_year: videoYear(youtubeOf(s)!.id) } : {}), // 视频上传年（D-436）：歌曲页标「YYYY 年视频」、电台「视频」筛选
      ...(youtubeOf(s) && videoForm(youtubeOf(s)!.id).length ? { video_form: videoForm(youtubeOf(s)!.id) } : {}), // 按标题认出的视频类型（D-455）：歌谱 / 歌词专区用
      ...(youtubeOf(s)?.user ? { youtube_user: true } : {}), // 用户添加的（D-174）：youtube_channel 是添加人，App 标「用户添加的链接」
      // 发行方（D-399）：视频在唱片公司频道上（TRIBL 等），屏蔽发行方挡这些歌；feat = 视频里 feat 的歌手（「艺人」标签，屏蔽艺人也挡）
      label: labelOf(s),
      feat: s.feat ?? [],
      // 能不能播（爱赞美有音频的中文歌）。audio_id = 音源用的爱赞美编号（评鉴过的 t01… 和编号不同，O-38）；空 = 放不了。
      // 旧的 audio 布尔 2026-10-08 起不再给（O-135）
      audio_id: audioId(s.id),
      bethel: bethelOf(s.id)?.zh, // 伯特利体系（D-428）：和伯特利的关系（中文），App 显示「伯特利体系」+ 这句；放不放看顶层 bethel_play
      bethel_en: bethelOf(s.id)?.en,
      // 别的音乐人唱的同一首（D-151）：audio_id 空 = 那个版本放不了
      // 经文诗歌（D-214）：歌词基本照和合本原文唱；cov = 出自经文的比例，refs = 主要出处「诗篇 23」。不是就不带这个键
      ...(s.bibleText ? { bible_text: s.bibleText } : {}),
      // tempo 快慢（D-221，D-239 起不限分数）：f 快 / s 慢，按歌词用途粗分，分不出再看爱赞美速度标签；
      // scenes 场景（D-241）、themes 主题（D-242，40 个受控主题的 code）：评鉴标签 + 爱赞美标签映射（data/topic-map.json）。没有就不带键
      ...tagsOf(s.id, audioId(s.id), s.topics ?? []),
      // styles 音乐风格（D-297 / D-319 可多个，第一个是主要的）：hymn / modern_worship / ccm / scripture_song / children / choral，本机模型打底，没有就不带键；
      // style = 第一个，给 D-319 之前的旧 App 版本
      ...(stylesOf(s.id).length ? { styles: stylesOf(s.id), style: stylesOf(s.id)[0] } : {}),
      // focus 歌词焦点（D-429）：god 仰望神 / dialog 向神倾诉 / self 我的心路，本机模型标，没有就不带键
      ...(focusOf(s.id) ? { focus: focusOf(s.id) } : {}),
      // D-356 起每个版本带 id（版本编号，投票用）和它自己的 YouTube 视频；默认放哪个版本见 docs/APP-API.md「演唱版本」
      // added 收录日期（D-357「最新收录」）：只有官方频道收的歌有；added_v = 这次是新并进来的演唱版本，值是那个版本的音乐人
      ...(s.added ? { added: s.added, ...(s.addedVer ? { added_v: s.addedVer } : {}) } : {}),
      ...(s.performers?.length ? { performers: s.performers.map((p) => ({ id: p.id, artist: p.artist, audio_id: audioId(p.id), ...(youtubeById(p.id) ? { youtube: youtubeById(p.id)!.id, youtube_channel: youtubeById(p.id)!.channel } : {}) })) } : {}),
    }, s.id)),
    topics: [...byTopic].map(([name, n]) => ({ name, en: topicEn(name), slug: topicSlug.get(name) ?? '', count: Array.isArray(n) ? n.length : n })),
    artists: [...byArtist].map(([name, n]) => ({ name, en: artistEn(name), slug: artistSlug.get(name) ?? '', count: Array.isArray(n) ? n.length : n, ...(artistKind(name) ? { kind: artistKind(name) } : {}), ...profileOf(name) })), // kind：label 发行方 / band 乐队 / person 艺人，分不出不带（D-399）
    // 热门音乐人（D-156）：分阶，name / en 是对外显示名，artists 按顺序，name 对 artists[].name
    popular: popularArtists.length ? [{ name: '热门', en: 'Popular', artists: popularArtists.map((a) => a.name) }] : [],  // 对外只一组（两阶合并）
    // 场景（D-241）：key / name / en / g（o 节期与圣礼，p 聚会环节），按显示顺序；首数 App 自己数
    // 主题（D-242）：40 个受控主题，code / name / en / group（分组名，按显示顺序）；首数 App 自己数
    themes: taxonomy.themes.map((t) => ({ code: t.code, name: t.zh, en: t.en, group: t.group, group_en: GROUP_EN[t.group] ?? t.group })),
    scenes: Object.entries(SCENES).map(([key, v]) => ({ key, name: v.zh, en: v.en, g: v.g })),
    // 音乐风格（D-297）：code / name / en，按显示顺序
    styles: STYLES.map((x) => ({ code: x.code, name: x.zh, en: x.en })),
    focus: FOCUS.map((x) => ({ code: x.code, name: x.zh, en: x.en })),
    // 系列（O-229）：同名多卷专辑归成一个系列，harvest/series.py 生成。groups 按显示顺序（hymnal 诗歌本 / kids 儿童诗歌 / albums 专辑系列）；
    // series[].albums 按卷序，App 按歌的 albums 自己找歌、自己数首数
    series_groups: seriesData.groups,
    series: seriesData.series.map((x) => ({ id: x.id, name: x.name, ...('en' in x && x.en ? { en: x.en } : {}), group: x.group, albums: x.albums })),
    // 「教学」专栏（D-427）：教学视频，不在 songs 里；App 列出来点了用 YouTube 放 / 打开
    teaching: TEACHING,
    books: [...byBook].map(([code, n]) => ({ code, name: bookName(code), en: bookEn(code), count: Array.isArray(n) ? n.length : n })),
    // 合并掉的旧编号 → 现在的编号（O-83）：收藏 / 歌单里存的旧编号照样能找到歌
    aliases: Object.fromEntries(songAlias),
    // 官方频道名 → 音乐人（D-361）：屏蔽音乐人也挡 TA 频道发的视频
    channel_artists: CHANNEL_ARTISTS,
  };
  return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
