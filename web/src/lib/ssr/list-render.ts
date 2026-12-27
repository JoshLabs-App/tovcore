// 歌曲列表（原 components/SongList.astro 的版面，D-132 起那个组件也调这里）+ 经文页 /v/<slug>/ 的正文。
// 构建时和线上 Function 共用，只拼字符串；要的数据见 SongRow / VerseView（ssr/list-view.ts 算）。
import { esc, attr, T, ia, type Head } from './html';
import { theoPill } from '../icons';
import { tierOf, TIERS } from '../tier';
import type { ArtistStats } from '../artist-stats';
import { ERAS, ERA_LIVE, type Era } from '../era';
import { STYLES } from '../style-names';
import taxonomy from '../../../../data/taxonomy.json';
import { tagVoteCard } from './tag-vote';
import type { ArtistLean } from '../artist-lean';

const SHUFFLE = '<svg class="ico" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="m15 15 6 6"/><path d="M4 4l5 5"/></svg>'; // = lib/icons.ts 的 ICON_SHUFFLE

/** 列表里的一首歌（src 音源：a 爱赞美 mp3、能后台听，y 只有 YouTube，空 = 放不了，D-173）：t 歌名、a 音乐人、ae 音乐人英文名、al 第一张专辑、tag 韩语 / 日语标签、sc 神学分、tr 能播时的 data-track */
export interface SongRow { id: string; t: string; a: string; ae: string; al: string; sl: 'zh' | 'en'; tag: [string, string] | null; sc: number | null; tr: string; src?: 'a' | 'y' | ''; tp?: 'f' | 's'; er?: string; st?: string }

// 语言过滤说明（同 components/LangNote.astro，显示规则在 global.css）
export const LANG_NOTE = `<p class="slf-only small muted">${T('这里只有英文歌。', 'Only English songs here.')}</p><p class="slf-hid small muted">${T('英文歌没有显示 · ', 'English songs are hidden ·')}<button type="button" class="slbtn" data-both-btn>${T('也显示英文歌', 'Show English songs too')}</button></p>`;

// 音源过滤（D-173）：全部（选歌）/ 能播放 / 能后台听（只留爱赞美 mp3；YouTube 切后台 / 锁屏就停）。
// 状态在 html[data-srcf]（Base.astro 读 localStorage tovcore-srcf），CSS 藏行；全部播放只收看得见的行（player.ts 已按 display 过滤）。
export const SRC_FILTER = `<div class="srcf small" role="group"${ia('aria-label', '按音源过滤', 'Filter by audio source')}><span class="muted">${T('显示', 'Show')}</span>`
  + `<button type="button" data-srcf-btn="" aria-pressed="true">${T('全部', 'All')}</button>`
  + `<button type="button" data-srcf-btn="play" aria-pressed="false">${T('能播放', 'Playable')}</button>`
  + `<button type="button" data-srcf-btn="bg" aria-pressed="false"${ia('title', '锁屏、切到别的 App 也能接着放（不含 YouTube）', 'Keeps playing when locked or in another app (no YouTube)')}>${T('能后台听', 'Background OK')}</button></div>`
  + `<p class="srcf-empty small muted">${T('这张列表里没有符合的歌 · ', 'No songs match here · ')}<button type="button" class="slbtn" data-srcf-btn="">${T('显示全部', 'Show all')}</button></p>`;

// 快歌 / 慢歌（D-221，D-239 起每个列表都有、不限分数）：点了在 .slw 上写 data-tpf，CSS 藏别的行；全部播放只收看得见的行
const tempoBar = (rows: SongRow[]) => {
  const nf = rows.filter((r) => r.tp === 'f').length, ns = rows.filter((r) => r.tp === 's').length;
  if (!nf && !ns) return '';
  return `<div class="srcf tpf small" role="group"${ia('aria-label', '按快慢过滤', 'Filter by tempo')}>`
    + `<button type="button" data-tpf-btn="" aria-pressed="true">${T('全部', 'All')}</button>`
    + `<button type="button" data-tpf-btn="s" aria-pressed="false">${T(`偏慢 ${ns}`, `Slow ${ns}`)}</button>`
    + `<button type="button" data-tpf-btn="f" aria-pressed="false">${T(`偏快 ${nf}`, `Fast ${nf}`)}</button></div>`;
};

// 「筛选」（D-297）：年代 + 风格，只列这张列表里有歌的、带首数。点了在 .slw 上写 data-eraf / data-stf，CSS 藏别的行（global.css）；
// 有条件时出一颗胶囊「2010 年代 · 现代敬拜 ✕」点了清掉。处理点击在 layouts/Base.astro
const filterBar = (rows: SongRow[]) => {
  // 风格一首可以有多个（D-319，st 空格分隔）：含这个就算
  const group = (k: 'eraf' | 'stf', head: [string, string], opts: { code: string; zh: string; en: string }[], of: (r: SongRow) => string | undefined) => {
    const n = (c: string) => rows.filter((r) => (of(r) ?? '').split(' ').includes(c)).length;
    const on = opts.filter((x) => n(x.code));
    return on.length ? `<p class="lf-h small muted">${T(head[0], head[1])}</p><div class="srcf small" role="group">`
      + `<button type="button" data-lf-btn="${k}" data-v="" aria-pressed="true">${T('全部', 'All')}</button>`
      + on.map((x) => `<button type="button" data-lf-btn="${k}" data-v="${x.code}" aria-pressed="false" data-zh="${attr(x.zh)}" data-en="${attr(x.en)}">${T(`${x.zh} ${n(x.code)}`, `${x.en} ${n(x.code)}`)}</button>`).join('') + '</div>' : '';
  };
  const body = group('eraf', ['年代', 'Era'], ERAS.map((x) => ({ code: x.key, zh: x.zh, en: x.en })), (r) => r.er) + group('stf', ['风格', 'Style'], STYLES, (r) => r.st);
  return body ? `<details class="lf"><summary class="btn btn--ghost sm">${T('筛选', 'Filter')}</summary><div class="lf-p">${body}</div></details>`
    + `<button type="button" class="lf-clear btn sm" data-lf-clear hidden></button>` : '';
};

// 四档评分格子（D-230）：只在音乐人页。点一格在 .slw 上写 data-tierf，CSS 藏别的档；再点取消
const tierBar = (rows: SongRow[]) => {
  const n = (k: string) => rows.filter((r) => tierOf(r.sc) === k).length;
  if (!TIERS.some((x) => n(x.k))) return '';
  return `<div class="tierf" role="group"${ia('aria-label', '按评分档过滤', 'Filter by rating tier')}>` + TIERS.map((x) => {
    const c = n(x.k);
    return `<button type="button" class="tc-${x.k}" data-tierf-btn="${x.k}" aria-pressed="false"${c ? '' : ' disabled'}><b>${c}</b><span class="small">${T(x.zh, x.en)}</span></button>`;
  }).join('') + '</div>';
};

// tiers：四档格子（D-230），只在一页放得下的音乐人页（分页的话这一页的数不是全部）
// 大音乐人（分页）的四档格子做成链接，点进 /artist/<slug>/<档>/；当前档再点回全部
const tierLinks = (n: NonNullable<ListView['tierNav']>) => `<nav class="tierf"${ia('aria-label', '按评分档看', 'Browse by rating tier')}>` + TIERS.map((x) => {
  const c = n.counts[x.k] ?? 0, on = n.cur === x.k;
  const inner = `<b>${c}</b><span class="small">${T(x.zh, x.en)}</span>`;
  return c ? `<a class="tc-${x.k}" href="/artist/${attr(n.slug)}/${on ? '' : x.k + '/'}"${on ? ' aria-current="page"' : ''}>${inner}</a>` : `<span class="off tc-${x.k}">${inner}</span>`;
}).join('') + '</nav>';

// 只有 YouTube 音源的行在歌名后面标个 YouTube（切后台会停，D-231）；放在歌名里，不单占一行
const YTB = `<span class="ytb" title="YouTube"${ia('aria-label', 'YouTube 音源', 'YouTube audio')}><svg width="16" height="12" viewBox="0 0 16 12" aria-hidden="true"><rect width="16" height="12" rx="3" fill="currentColor"/><path d="M6.4 3.4v5.2L10.6 6z" fill="#fff"/></svg></span>`;

export function songList(rows: SongRow[], showArtist = true, playAll = true, tempo = false, tiers = false): string {
  // 音乐模式（D-63）：有音源的歌每行能播放、加入队列；整张列表能全部播放 / 随机播放（不显示数字：列表按界面语言藏掉一部分，D-120）
  const nPlayable = rows.filter((r) => r.tr).length;
  const pa = playAll && nPlayable > 1
    ? `<div class="pa"><button type="button" class="btn btn--primary sm" data-play-all><i class="i-play" aria-hidden="true"></i> ${T('全部播放', 'Play all')}</button><button type="button" class="btn btn--ghost sm" data-shuffle-all>${SHUFFLE} ${T('随机播放', 'Shuffle')}</button></div>` : '';
  let li = '';
  for (const s of rows) {
    const tr = s.tr ? attr(s.tr) : '';
    li += `<li class="li" data-ar="${attr(s.a)}" data-sl="${s.sl}" data-src="${s.src ?? (s.tr ? 'a' : '')}" data-tier="${tierOf(s.sc)}"${s.tp ? ` data-tp="${s.tp}"` : ''}${s.er ? ` data-er="${s.er}"` : ''}${s.st ? ` data-st="${attr(s.st)}"` : ''}${(s.sc ?? 0) >= 8.5 ? ' data-hi' : ''}>${tr ? `<button type="button" class="pbtn" data-play data-track="${tr}"${ia('aria-label', `播放「${s.t}」`, `Play “${s.t}”`)}><i class="i-play" aria-hidden="true"></i></button>` : '<span class="pbtn none" aria-hidden="true"></span>'}`
      + `<a class="row" href="/song/${attr(s.id)}"><span class="main"><span class="t title-font">${esc(s.t)}${(s.src ?? (s.tr ? 'a' : '')) === 'y' ? YTB : ''}</span>${s.tag ? `<span class="lt">${T(s.tag[0], s.tag[1])}</span>` : ''}<span class="sub small muted">${
        showArtist && s.a ? T(s.a, s.ae) : ''}${showArtist && s.a && s.al ? ' · ' : ''}${s.al ? esc(`《${s.al}》`) : ''}</span></span><span class="theo">${theoPill(s.sc)}</span></a>`
      + (tr ? `<button type="button" class="qbtn" data-qadd data-track="${tr}"${ia('aria-label', `把「${s.t}」加入播放队列`, `Add “${s.t}” to the queue`)}>≡</button>` : '')
      + `<button type="button" class="addbtn" data-add="${attr(s.id)}"${ia('aria-label', `把「${s.t}」选入歌单`, `Add “${s.t}” to a playlist`)}></button></li>`;
  }
  // 顺序同安卓 Browse：四档 → 快慢 → 全部播放 → 语言提示 → 筛选 / 音源（D-302）
  return `<div class="sl slw" data-tracks>${tiers ? tierBar(rows) : ''}${tempo ? tempoBar(rows) : ''}${pa}${LANG_NOTE}${filterBar(rows)}${SRC_FILTER}<ul class="songs slf">${li}</ul></div>`;
}

/** 经文页（原 pages/v/[slug].astro 的正文） */
export interface VerseView {
  head: Head;
  ref: string; en: string; book: { zh: string; en: string; url: string } | null;
  zh: [string, string][]; enText: [string, string][]; songs: SongRow[];
}
export function renderVerse(v: VerseView): { head: Head; body: string; body2: string } {
  const n = v.songs.length;
  const verses = (p: [string, string][]) => p.map(([k, t]) => `<sup>${esc(k)}</sup>${esc(t)} `).join('');
  const body = `<div class="wrap" data-page="verse"><p class="crumb small"><a href="/">${T('首页', 'Home')}</a> / <a href="/verses">${T('经文', 'Scripture')}</a>${
    v.book ? ` / <a href="${attr(v.book.url)}">${T(v.book.zh, v.book.en)}</a>` : ''}</p><h1>${T(v.ref, v.en)}</h1><blockquote class="card title-font"><p lang="zh-Hans">${verses(v.zh)}</p>${
    v.enText.length > 0 ? `<p lang="en" class="en">${verses(v.enText)}</p>` : ''}<p class="small muted src">${T('和合本（公版）· World English Bible（公版）', 'Chinese Union Version · World English Bible (both public domain)')}</p></blockquote><p><button type="button" class="btn" data-share data-share-title="${attr(v.ref)}">${T('分享这节经文', 'Share this verse')}</button></p><h2>${T(`引用这节经文的诗歌（${n}）`, `Songs on this verse (${n})`)}</h2>${songList(v.songs, true, true, true)}</div>`;
  return { head: v.head, body, body2: '' };
}
export { renderVerseMarkdown } from './verse-markdown';

// ---- 主题 / 音乐人 / 书卷（原 components/ListPage.astro 的正文）----
// 大列表分页（D-132）：每页每种语言最多 LIST_PAGE 首（中文、英文各自分页，界面按语言藏另一种也不会整页空，D-120），
// 免得《诗篇》那种一万首的页面现做超过免费版 10ms CPU（也免得一页 17MB）。不超过的照旧一页（和以前一样）。
export const LIST_PAGE = 300;
export interface ListView {
  head: Head;
  kind: string; kindEn: string; name: string; nameEn: string; n: number; nEval: number; showArtist: boolean;
  page: number; pages: number; base: string; // base：第 1 页的网址（不带结尾斜杠），第 p 页是 base/p/
  rows: SongRow[];
  artist?: ArtistInfo; // 只在音乐人页（D-162）
  artistKind?: string; // 音乐人类别（D-399）：label 发行方 / band 乐队 / person 艺人；分不出不带
  tierNav?: { slug: string; counts: Record<string, number>; cur: string }; // 大音乐人的四档链接（D-229 / O-130）；cur = '' 是全部
  coll?: CollInfo; // 只在专辑 / 系列页（D-420）
}
type Bi2 = { zh: string; en: string };
/** 专辑 / 系列页头（D-420）：score = 已评歌平均分（封面配色）；专辑带 artists、series（第几卷），系列带 group、vols（各卷，url 空 = 只有一首、没有专辑页） */
export interface CollInfo { score: number | null; artists?: (Bi2 & { url: string })[]; series?: Bi2 & { url: string; vol: number; vols: number }; group?: Bi2; vols?: { name: string; url: string; n: number }[] }

// 专辑 / 系列页：自制封面（同歌曲页 .tcv，按平均分档上色，左上角写「专辑」/「系列」）+ 所属系列 / 音乐人一行；系列页第 1 页列各卷
function collHead(v: ListView): string {
  const c = v.coll!;
  const cv = `<span class="tcv tcv-lg tc-${tierOf(c.score)} coll-cv" aria-hidden="true"><span class="tcv-score">${T(v.kind, v.kindEn)}</span><span class="tcv-t">${esc(v.name.replace(/\s*[（(][^）)]*[）)]\s*$/, '') || v.name)}</span></span>`;
  const line = [
    c.series ? `${T('系列：', 'Series: ')}<a href="${attr(c.series.url)}">${T(c.series.zh, c.series.en)}</a>${c.series.vols > 1 ? ` <span class="muted">${T(`第 ${c.series.vol} / ${c.series.vols} 卷`, `vol. ${c.series.vol} of ${c.series.vols}`)}</span>` : ''}` : '',
    c.artists?.length ? c.artists.map((a) => `<a href="${attr(a.url)}">${T(a.zh, a.en)}</a>`).join('、') : '',
    c.group ? T(c.group.zh, c.group.en) : '',
  ].filter(Boolean).map((x) => `<p class="coll-l small">${x}</p>`).join('');
  return `<div class="coll-h">${cv}<div class="coll-m">${line}</div></div>`;
}
function collVols(v: ListView): string {
  const vols = v.coll?.vols;
  if (!vols?.length || v.page > 1) return '';
  return `<ul class="coll-vols"><li class="all"><a href="#all"><span>${T(`全部 ${v.n} 首`, `All ${v.n} songs`)}</span><span class="muted">›</span></a></li>${vols.map((x) =>
    `<li>${x.url ? `<a href="${attr(x.url)}">` : '<span class="na">'}<span>${esc(x.name)}</span><span class="small muted">${x.n}</span>${x.url ? '</a>' : '</span>'}</li>`).join('')}</ul><h2 id="all" class="coll-all">${T(`全部 ${v.n} 首`, `All ${v.n} songs`)}</h2>`;
}

// ---- 音乐人介绍 + 警示（D-162）----
// 已核实的来自 data/artist-profiles.json（构建时塞进 view）；用户提交的由 components/ArtistWarnings.astro 在浏览器里读 Cloudflare D1，填进 #aw-user。
// 警示暂不上线（JOSHUA 2026-10-08「暂时先不要上线，拿掉」，D-169）：关掉后音乐人页不出警示区块和「提交警示」，
// /app/catalog.json 也不带警示（list-view.ts artistInfoOf 读这个开关）。数据留在 data/artist-profiles.json，重新上线改 true。
export const SHOW_WARNINGS = false;
type Bi = { zh: string; en: string };
export type WarnLevel = 'convicted' | 'admitted' | 'alleged' | 'restored';
export interface ArtistWarning { person: string; role?: Bi; level: WarnLevel; year?: number; outcome?: Bi; summary: Bi; sources: string[] }
export interface ArtistInfo { church?: Bi; tradition?: Bi; style?: Bi; intro?: Bi; introSources?: string[]; warnings: ArtistWarning[];
  // D-280：成立 / 出生年份（born = 个人，显示「生」）、地区、官网 / 官方频道、自动概况、代表歌曲 id
  founded?: number; born?: boolean; origin?: Bi; links?: { site?: string; youtube?: string }; stats?: ArtistStats; top?: string[]; topRows?: SongRow[]; era?: Era;
  /** 多数风格（D-306 ④），投票卡的起步值 */ mstyle?: string;
  /** 神学光谱位置和颜色（D-376 补 10）：音乐人的标签色 */ lean?: ArtistLean;
  /** 伯特利体系（D-428）：和伯特利的关系 */ bethel?: Bi;
  /** 黑白银盐艺术照（avatar 列表/图谱圆像，hero 音乐人页 2B 暗房渐隐头图） */ avatar?: string; hero?: string }
// 资料更正（D-281）：容器 + 「资料有误？」；列表和弹窗由 components/Corrections.astro 在浏览器里读写 Cloudflare D1（tovcore_corrections）。
// cur = 每一项现在的值（弹窗里显示「现在显示的」），field = 默认选哪一项
export function correctionsBox(kind: 'artist' | 'song', target: string, cur: Record<string, string>, field: string, label: [string, string]): string {
  return `<section class="cx" id="cx" data-kind="${kind}" data-target="${attr(target)}" data-cur="${attr(JSON.stringify(cur))}"><details class="cx-box" hidden><summary><span>${T('资料更正', 'Corrections')}<span class="cx-n"></span></span><span class="small muted">${T('点开查看', 'Tap to view')}</span></summary><p class="small muted">${T('用户提出的更正，核对出处后才会改资料。', 'Corrections suggested by users; we check the sources before changing anything.')}</p><ul class="cx-list"></ul></details><p class="cx-foot small"><button type="button" class="linkbtn" data-cx-open="${field}">${T(label[0], label[1])}</button></p></section>`;
}

// 音乐人页名字下面一行：背后体系 / 神学传统 / 音乐特色（D-162），没有的那栏不出
function artistTags(a?: ArtistInfo): string {
  if (!a) return '';
  // 成立 / 出生年份 · 地区（D-280），在三个小标签上面
  const era = ERA_LIVE ? ERAS.find((e) => e.key === a.era) : undefined;
  const facts = [a.founded ? (a.born ? T(`${a.founded} 年生`, `Born ${a.founded}`) : T(`${a.founded} 年成立`, `Founded ${a.founded}`)) : '', a.origin ? T(a.origin.zh, a.origin.en) : '',
    era ? T(`年代：${era.zh}`, `Era: ${era.en}`) : ''].filter(Boolean);
  const factsLine = facts.length ? `<p class="a-facts small muted">${facts.join(' · ')}</p>` : '';
  const tags = ([[a.bethel, '伯特利体系', 'Bethel network'], [a.church, '体系', 'Church'], [a.tradition, '传统', 'Tradition'], [a.style, '风格', 'Style']] as [Bi | undefined, string, string][])
    .filter(([b]) => b).map(([b, k, kEn]) => `<span><b>${T(k, kEn)}</b>${T(b!.zh, b!.en)}</span>`);
  // 光谱色当这个音乐人的标签色（D-376 补 10）：第一个小标签写位置，几个标签都用这个颜色描边
  const LN: Record<string, [string, string]> = { cha: ['偏灵恩', 'Charismatic'], mid: ['中间', 'Middle'], con: ['偏保守', 'Conservative'] };
  if (a.lean) tags.unshift(`<a class="a-lean" href="/groups/#band-${a.lean.band}"><i aria-hidden="true"></i><b>${T('光谱', 'Spectrum')}</b>${T(LN[a.lean.band][0], LN[a.lean.band][1])}${a.lean.how === 'judge' ? `<small>${T('编辑判断', 'Editorial judgment')}</small>` : a.lean.how === 'preset' ? `<small>${T('默认', 'default')}</small>` : ''}</a>`);
  return factsLine + (tags.length ? `<p class="a-trad"${a.lean ? ` style="--lean:${a.lean.color}"` : ''}>${tags.join('')}</p>` : '');
}
export const WARN_LEVEL: Record<WarnLevel, [string, string]> = {
  convicted: ['已定罪', 'Convicted'], admitted: ['已承认', 'Admitted'], alleged: ['被指控 · 调查中', 'Alleged'], restored: ['已悔改 · 恢复', 'Restored'],
};
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\d?\./, ''); } catch { return u; } };
const srcLinks = (urls: string[]) => urls.map((u) => `<a href="${attr(u)}" target="_blank" rel="noopener nofollow">${esc(host(u))}</a>`).join(' · ');
function warnItem(w: ArtistWarning): string {
  const lv = WARN_LEVEL[w.level];
  return `<li class="aw-i aw-${w.level}"><div class="aw-h"><span class="aw-lv">${T(lv[0], lv[1])}</span>${w.outcome ? `<span class="aw-out">${T(w.outcome.zh, w.outcome.en)}</span>` : ''}<b>${esc(w.person)}</b>${
    w.role ? `<span class="small muted">${T(w.role.zh, w.role.en)}</span>` : ''}${w.year ? `<span class="small muted">${w.year}</span>` : ''}<span class="aw-ok small">${T('已核实', 'Verified')}</span></div><p>${T(w.summary.zh, w.summary.en)}</p><p class="small muted">${T('来源：', 'Sources: ')}${srcLinks(w.sources)}</p></li>`;
}
// 自动概况一行（D-280，同 iOS / 安卓）：「收录 143 首（中文 141 · 英文 2）· 已评 127 首，神学平均 8.9 分 · 常唱：…」
const THEME_NAME = new Map(taxonomy.themes.map((t) => [t.code, t]));
const artistCur = (a: ArtistInfo): Record<string, string> => Object.fromEntries(Object.entries({
  intro: a.intro?.zh, founded: a.founded ? String(a.founded) : '', origin: a.origin?.zh, site: a.links?.site, youtube: a.links?.youtube,
  church: a.church?.zh, tradition: a.tradition?.zh, style: a.style?.zh }).filter(([, v]) => v)) as Record<string, string>;
function artistSummary(a: ArtistInfo, n: number): string {
  const st = a.stats;
  if (!st || !n) return '';
  const both = st.zh > 0 && st.en > 0;
  const parts = [T(`收录 ${n} 首${both ? `（中文 ${st.zh} · 英文 ${st.en}）` : ''}`, `${n} songs${both ? ` (${st.zh} Chinese · ${st.en} English)` : ''}`)];
  if (st.rated && st.avg != null) parts.push(T(`已评 ${st.rated} 首，神学平均 ${st.avg.toFixed(1)} 分`, `${st.rated} rated, theology avg ${st.avg.toFixed(1)}`));
  const th = st.themes.map((c) => THEME_NAME.get(c)).filter((t) => !!t);
  if (th.length) parts.push(T(`常唱：${th.map((t) => t!.zh).join('、')}`, `Often about: ${th.map((t) => t!.en).join(', ')}`));
  return `<p class="a-sum small muted">${parts.join(' · ')}</p>`;
}
function artistLinks(a: ArtistInfo): string {
  const l = a.links;
  if (!l?.site && !l?.youtube) return '';
  return `<p class="a-links small">${l.site ? `<a href="${attr(l.site)}" target="_blank" rel="noopener">${T('官网', 'Website')} ↗</a>` : ''}${l.youtube ? `<a href="${attr(l.youtube)}" target="_blank" rel="noopener">${T('YouTube 频道', 'YouTube channel')} ↗</a>` : ''}</p>`;
}
// 代表歌曲（D-280）：点一首从这里开始放这几首（data-tracks 范围只有这几行）
function artistTop(rows: SongRow[]): string {
  if (!rows.length) return '';
  const li = rows.map((s) => {
    const tr = s.tr ? attr(s.tr) : '';
    return `<li class="li" data-src="${s.src ?? (s.tr ? 'a' : '')}">${tr ? `<button type="button" class="pbtn" data-play data-track="${tr}"${ia('aria-label', `播放「${s.t}」`, `Play “${s.t}”`)}><i class="i-play" aria-hidden="true"></i></button>` : '<span class="pbtn none" aria-hidden="true"></span>'}`
      + `<a class="row" href="/song/${attr(s.id)}"><span class="main"><span class="t title-font">${esc(s.t)}${(s.src ?? '') === 'y' ? YTB : ''}</span></span><span class="theo">${theoPill(s.sc)}</span></a></li>`;
  }).join('');
  return `<section class="a-top" data-tracks><h2 class="a-top-h">${T('代表歌曲', 'Signature songs')}</h2><ul class="songs">${li}</ul></section>`;
}
export function artistInfo(name: string, a: ArtistInfo | undefined, n = 0): string {
  const intro = (a?.intro
    ? `<div class="a-intro"><h3>${T('简介', 'About')}</h3><p>${T(a.intro.zh, a.intro.en)}</p></div>` : '')
    + (a ? correctionsBox('artist', name, artistCur(a), 'intro', a.intro ? ['资料有误？', 'Something wrong?'] : ['帮我们补充介绍', 'Help us add an introduction'])
      + artistSummary(a, n) + artistLinks(a) + artistTop(a.topRows ?? []) : '');
  const ws = a?.warnings ?? [];
  // 警示默认收起、语气放轻（JOSHUA 2026-10-08）：有记录才出一个折叠条「相关记录（N）」，点开才看；
  // 没有记录的团体不出任何警示区块，只在最底下一行小字「提交警示」。
  const warn = `<section class="aw" id="aw" data-artist="${attr(name)}"><details class="aw-box"${ws.length ? '' : ' hidden'}><summary><span class="aw-sum">${T('相关记录', 'Notes on leaders')}<span class="aw-n">${ws.length ? `（${ws.length}）` : ''}</span></span><span class="aw-tip small muted">${T('点开查看', 'Tap to view')}</span></summary>`
    + `<p class="small muted aw-what">${T('这个乐团的主领人或核心成员如有犯罪、或经本人 / 所属教会公开承认的重大过失，我们会附来源披露。不影响歌曲本身的神学评分。', 'If a leader or core member of this group has a criminal conviction or a serious failing publicly admitted by them or their church, we disclose it with sources. It does not change the songs’ theology scores.')}</p>`
    + (ws.length ? `<ul class="aw-list">${ws.map(warnItem).join('')}</ul>` : '')
    + `<ul class="aw-list" id="aw-user"></ul></details><p class="aw-foot small muted"><button type="button" class="linkbtn" data-aw-add>${T('知道相关问题？提交警示', 'Know of a concern? Submit a note')}</button></p></section>`;
  return SHOW_WARNINGS ? intro + warn : intro;
}
// 类别一行（D-399，同安卓 SongsScreen）：发行方说明这页列的是它发行的歌
const kindLine = (k?: string) => k === 'label' ? `<p class="small muted artist-kind">${T('发行方 · 唱片公司，下面是它发行的歌（含它频道上别的乐队、艺人的歌）', 'Label · songs it releases, including other artists on its channel')}</p>`
  : k === 'band' ? `<p class="small muted artist-kind">${T('乐队 / 团体', 'Band / group')}</p>` : k === 'person' ? `<p class="small muted artist-kind">${T('艺人', 'Artist')}</p>` : '';
const pager = (prev: string | null, next: string | null, page: number, pages: number) =>
  `<nav class="pager"${ia('aria-label', '翻页', 'Pages')}>${prev ? `<a class="btn" href="${attr(prev)}">${T('← 上一页', '← Previous')}</a>` : '<span></span>'}<span class="small muted">${page} / ${pages}</span>${next ? `<a class="btn" href="${attr(next)}">${T('下一页 →', 'Next →')}</a>` : '<span></span>'}</nav>`;
export function renderList(v: ListView): { head: Head; body: string; body2: string } {
  const { kind, kindEn, n, nEval } = v;
  const paged = v.pages > 1 ? [` · 第 ${v.page} / ${v.pages} 页`, ` · page ${v.page} of ${v.pages}`] : ['', ''];
  const askBtn = v.artist ? `<a class="ask-ai" data-ask-ai="${v.artistKind === 'label' ? 'label' : 'artist'}" data-name="${attr(v.name)}" href="#" target="_blank" rel="noopener" hidden>✦</a>` : '';
  const subLine = T(`${kind} · ${n} 首${nEval > 0 ? ` · 已评鉴 ${nEval} 首` : ''}${paged[0]}`, `${kindEn} · ${n} ${n === 1 ? 'song' : 'songs'}${nEval > 0 ? ` · ${nEval} reviewed` : ''}${paged[1]}`);
  const headBlock = v.artist?.hero
    ? `<div class="a-hero"><img class="a-hero-img" src="${attr(v.artist.hero)}" alt="" width="640" height="640" decoding="async" fetchpriority="high" /><div class="a-hero-fade" aria-hidden="true"></div><div class="a-hero-txt"><h1>${T(v.name, v.nameEn)}${askBtn}</h1><p class="a-hero-sub">${subLine}</p></div></div>${artistTags(v.artist)}`
    : `<h1>${T(v.name, v.nameEn)}${askBtn}</h1>${v.coll ? collHead(v) : ''}${artistTags(v.artist)}<p class="muted">${subLine}</p>`;
  const body = `<div class="wrap" data-page="list"><p class="crumb small"><a href="/">${T('首页', 'Home')}</a> / <a href="/browse">${T('分类', 'Browse')}</a> / ${T(kind, kindEn)}</p>${headBlock}${v.artist && v.page === 1 && !v.tierNav?.cur ? artistInfo(v.name, v.artist, n) + tagVoteCard({ kind: 'artist', target: v.name, style: v.artist.mstyle, src: v.artist.mstyle ? 'artist' : '', lean: v.artist.lean }) : ''}${v.artist ? `${kindLine(v.artistKind)}<div class="artist-tools" data-artist="${attr(v.name)}"${v.artistKind ? ` data-kind="${attr(v.artistKind)}"` : ''}></div>` : ''}${v.tierNav ? tierLinks(v.tierNav) : ''}${v.coll ? collVols(v) : ''}${songList(v.rows, v.showArtist, true, true, !!v.artist && v.pages === 1 && !v.tierNav)}${
    v.pages > 1 ? pager(v.page > 1 ? (v.page === 2 ? v.base : `${v.base}/${v.page - 1}`) : null, v.page < v.pages ? `${v.base}/${v.page + 1}` : null, v.page, v.pages) : ''}</div>`;
  return { head: v.head, body, body2: '' };
}

// ---- 全部歌曲 /songs/、/songs/en/（原 components/AllSongs.astro 的正文；搜索框 SearchBox 在外壳里，夹在 body 和 body2 中间）----
export interface AllView { head: Head; lang: 'zh' | 'en'; total: number; page: number; last: number; nOther: number; prev: string | null; next: string | null; rows: SongRow[] }
export function renderAll(v: AllView): { head: Head; body: string; body2: string } {
  const zh = v.lang === 'zh';
  const titleZh = zh ? '全部中文歌' : '全部英文歌', titleEn = zh ? 'All Chinese Songs' : 'All English Songs';
  const body = `<div class="wrap" data-page="songs"><h1>${T(titleZh, titleEn)}</h1><p class="tabs small">${
    zh ? `<b>${T('中文歌', 'Chinese')}</b>` : `<a href="/songs/">${T(`中文歌（${v.nOther}）`, `Chinese (${v.nOther})`)}</a>`}${
    zh ? `<a href="/songs/en/">${T(`英文歌（${v.nOther}）`, `English (${v.nOther})`)}</a>` : `<b>${T('英文歌', 'English')}</b>`}</p><p class="muted">${T(
    `共 ${v.total} 首 · 第 ${v.page} / ${v.last} 页`, `${v.total} songs · page ${v.page} of ${v.last}`)} · <a href="/top">${T('按评分排行', 'Top rated')}</a> · <a href="/submit">${T('找不到想要的歌？告诉我们', 'Can’t find a song? Tell us')}</a></p><div class="sb">`;
  const body2 = `</div>${songList(v.rows, true, true, true)}${pager(v.prev, v.next, v.page, v.last)}</div>`;
  return { head: v.head, body, body2 };
}
