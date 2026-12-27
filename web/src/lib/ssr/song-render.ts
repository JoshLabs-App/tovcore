// 歌曲页正文（D-132）：本机 dev / 构建时由 pages/song/[id].astro 调，线上由 functions/song/[[path]].ts 调，同一份代码。
// 只拼字符串，要的东西都在 SongView 里（构建时 ssr/song-view.ts 算好，线上从 /ssr-data/song/<分片>.bin 读）。
// 版面改这里；样式在 pages/song/[id].astro 的 <style is:global>（正文不经 Astro 渲染，没有 data-astro-cid，样式不能用组件作用域）。
// 弹窗 / 列表的脚本仍在各组件里（Objections / UserLyrics / SongRelated / VerseDialog / LyricsEditor），外壳页面引入它们。
import { esc, attr, T, TX, TH, ia, stars, cover, type Head } from './html';
import { CHECK_LABEL } from '../rubric';
import { motionClass } from '../tier';
import { correctionsBox } from './list-render';
import { tagVoteCard } from './tag-vote';

const RICH_CODES = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10'];

export interface Ref { r: string; en: string } // 中文引用 + 英文写法（认不出为空）
export interface Hit { code: string; line: string; why: string; whyEn: string }
export interface Item { key: 'biblical' | 'focus' | 'clarity'; score: number; reason: string; reasonEn: string; hits: Hit[] }
export interface EvalView {
  theology: number; summary: string; summaryEn: string;
  sub: { B: number; F: number; C: number; R: number; U?: number; U_codes?: string[] };
  items: Item[]; rich: Hit[];
  qa: [string, string][]; // 焦点四问的回答 [中文, 英文]
  refs: Ref[]; depth: string; depthEn: string; rv: string;
}
export interface SongLink { id: string; title: string; artist: string; artistEn: string }
export interface RelView extends SongLink { score: number | null; sl: 'zh' | 'en'; whyZh: string; whyEn: string }
export interface SongView {
  id: string; title: string; altTitle: string; artist: string; artistEn: string; artistUrl: string;
  langTag: [string, string] | null; lang: string;
  head: Head; // title / titleEn / description / path / jsonld
  e: EvalView | null;
  rank: number; pctl: { pct: number; topic: string; topicEn: string } | null;
  listen: string; // 爱赞美歌页地址（有音源才有）
  yt: { id: string; channel: string; user?: true } | null; // user = 用户添加并进目录的（D-174）
  track: string; // data-track 的 JSON（能播才有）
  mergedFrom?: string[]; // 合并进来的旧编号：用户链接（D-172）一起读
  lyricRows: { lang: string; label: string; title: string; urls: [string, string][] }[];
  info: [string, string, string][];
  albumLinks?: { name: string; url: string; series?: { zh: string; en: string; url: string } }[]; // 「专辑」每张链到专辑页（D-420，只有一首的专辑 url 空），属于系列的带 series
  tagVote?: { id: string; artist: string; style: string; src: string }; // 风格 / 声音投票（D-306）
  tagInfo?: [string, string, string, string][]; // 年代 / 风格（D-294 / D-297）：[标签, 英文标签, 值, 英文值]
  eraHelp?: boolean; // 没有年代：放「帮忙标年代」（D-294）
  canPlay: boolean; // 「不再听 / 多听」只对能放的歌
  topics: { t: string; en: string; url: string }[]; notices: { t: string; en: string }[];
  scripture: Ref[]; books: { zh: string; en: string; url: string }[];
  bibleText?: { refs: Ref[]; cov: number }; // 经文诗歌（D-214）
  tempoRev?: boolean; // 快慢有人直接改过（D-303 / D-310）：投票不再盖它
  /** 修改歌曲资料表单（D-303）的现值：选项型给代码；albumSongs = 第一张专辑里同一音乐人的歌（整张专辑一起改） */
  edit?: { title: string; artist: string; albums: string[]; lyricist: string; composer: string; year: string; lang: string; tempo: string; era: string;
    style: string[]; scripture: string[]; theme: string[]; scene: string[]; albumSongs: string[] };
  tempo?: 'f' | 's'; // 快歌 / 慢歌自动分的结果（D-221，只有 ≥8.5 的歌）；投票纠正由 scripts/tempo.ts 在浏览器里盖上（D-222）
  pairZh: { work: string; writers: string; items: SongLink[] } | null; // 中文歌 → 英文原歌
  pairEn: SongLink[] | null; // 英文歌 → 中文版
  versions: SongLink[];
  performers: { id: string; artist: string; artistEn: string; artistUrl: string; albums: string[]; track: string }[]; // 别的音乐人唱的同一首（D-151 / D-356）
  related: RelView[];
  verses: Record<string, unknown>; // VerseDialog 的经文原文
}

const ITEM_TEXT = {
  biblical: ['合乎圣经', 'Biblical Accuracy', '真不真：陈述是否与圣经一致', 'Is it true? Do its claims agree with Scripture?'],
  focus: ['神学焦点', 'Theological Focus', '向着谁：注意力、盼望和敬拜最终指向谁', 'Toward whom? Where attention, hope and worship finally point'],
  clarity: ['神学表达清晰度', 'Theological Clarity', '说得清不清楚：神是谁、人是谁、关系是否明确', 'Is it clear who God is, who we are, and how we relate?'],
} as const;
const QUESTIONS: [string, string][] = [
  ['这首歌的最终对象是谁？', 'Who is the song finally addressed to?'],
  ['「我」是在向神回应，还是围绕自己展开？', 'Is the “I” responding to God, or centered on itself?'],
  ['盼望、依据、拯救的来源在哪里？', 'Where do hope, grounding and salvation come from?'],
  ['删掉「神」的词，还剩下什么？', 'Remove the words about God: what is left?'],
];
const map = <X,>(xs: X[], f: (x: X, i: number) => string) => xs.map(f).join('');
// 「专辑」：每张一行、链到专辑页，属于系列的下面一行「系列：xx ›」（D-420，同安卓 AlbumInfo）
const albumDd = (xs: NonNullable<SongView['albumLinks']>) => xs.map((x) => `<span class="alb">${x.url ? `<a href="${attr(x.url)}">${esc(`《${x.name}》`)}</a>` : esc(`《${x.name}》`)}</span>${
  x.series ? `<a class="alb-s small" href="${attr(x.series.url)}">${T(`系列：${x.series.zh} ›`, `Series: ${x.series.en} ›`)}</a>` : ''}`).join('');

const hitLi = (h: Hit, cls: 'plus' | 'minus') =>
  `<li><span class="code ${cls}">${esc(h.code)}</span> <b>${T(CHECK_LABEL[h.code]?.[0] ?? h.code, CHECK_LABEL[h.code]?.[1] ?? h.code)}</b> 「${esc(h.line)}」<span class="muted">${TX(h.why, h.whyEn)}</span></li>`;

function actions(track: string) {
  const t = attr(track);
  return `<div class="lacts"><button type="button" class="btn btn--primary" data-play data-track="${t}"><i class="i-play" aria-hidden="true"></i> ${T('播放', 'Play')}</button><button type="button" class="btn btn--ghost" data-qnext data-track="${t}">${T('下一首播放', 'Play next')}</button><button type="button" class="btn btn--ghost" data-qadd data-track="${t}">${T('加入队列', 'Add to queue')}</button></div>`;
}

// 标准 v3.3（D-344）：总分 = 底分 7.0 ＋ 内容单元 × 0.4（封顶 6.5 单元 = 2.6）− 扣分 (30 − B − F − C) × 0.27（trial/rubric_v3.py）
const V3_RICH_MAX = 2.6;
const isV3 = (e: EvalView) => parseFloat(e.rv) >= 3;
const richV3 = (e: EvalView) => Math.round(Math.min(6.5, e.sub.U ?? 0) * 0.4 * 10) / 10;
const lossV3 = (e: EvalView) => Math.round((30 - e.sub.B - e.sub.F - e.sub.C) * 0.27 * 10) / 10;
// 内容单元（v3.3 草案）：高档替代低档；按方面合并成「属性 2 单元」这样
const UNITS: Record<string, [number, string, string]> = {
  R1: [1, '属性', 'Attributes'], R2: [2, '属性', 'Attributes'], R3: [1, '作为', 'Works'], R4: [2, '作为', 'Works'], R5: [1.5, '福音', 'Gospel'],
  R6: [0.5, '经文', 'Scripture'], R7: [1, '经文', 'Scripture'], R8: [1, '张力', 'Tension'], R9: [1, '基督', 'Christ'], R10: [1, '三一', 'Trinity'],
};
function unitsList(e: EvalView) {
  const by = new Map<string, [string, number]>();
  for (const c of e.sub.U_codes ?? []) { const u = UNITS[c]; if (!u) continue; const o = by.get(u[1]); by.set(u[1], [u[2], (o?.[1] ?? 0) + u[0]]); }
  return [...by].map(([zh, [en, n]]) => T(`${zh} ${n} 单元`, `${en} ${n}`)).join(T('、', ', '));
}

// 四项神学分各排几颗星（D-252，同 iOS）：前三项满分 10，丰富度满分 2，都折成 5 星
function parts(e: EvalView) {
  if (e.rv === 'lite-3') return '';
  const row = (zh: string, en: string, v: number, full: number) =>
    `<div class="part"><span>${T(zh, en)}</span><span class="stars stars--theology stars--sm"><span class="track" aria-hidden="true">★★★★★<span class="fill" style="width:${Math.max(0, Math.min(1, v / full)) * 100}%">★★★★★</span></span><span class="num">${v.toFixed(1)}${full === 10 ? '' : `<span class="small muted"> / ${full}</span>`}</span></span></div>`;
  const v3 = isV3(e);
  const r = v3 ? richV3(e) : e.sub.R;
  return `<div class="parts">${row('合乎圣经', 'Biblical Accuracy', e.sub.B, 10)}${row('神学焦点', 'Theological Focus', e.sub.F, 10)}${row('表达清晰度', 'Clarity', e.sub.C, 10)}${row('丰富度', 'Richness', r, v3 ? V3_RICH_MAX : 2)}</div>`;
}

function evaluation(v: SongView, e: EvalView) {
  if (e.rv === 'lite-3') return `<section class="sub"><h3>${T('简单评分', 'Simple rating')}</h3><p>${TX(e.summary, e.summaryEn, true)}</p><p class="small muted">${T('仅根据歌词文本作粗略判断：小模型回答 10 个是／否问题，再由程序算分；已有完整评鉴时优先采用完整评鉴。', 'A rough lyric-based rating: a small model answers ten yes/no questions and a formula calculates the score. Full reviews take priority.')}</p></section>`;

  const items = map(e.items, (it) => {
    const [name, nameEn, desc, descEn] = ITEM_TEXT[it.key];
    return `<section class="sub"><div class="sub-head"><div><h3>${T(name, nameEn)}</h3><div class="small muted">${T(desc, descEn)}</div></div><span class="subscore">${it.score.toFixed(1)}<span class="small muted"> / 10</span></span></div><div class="reason">${TX(it.reason, it.reasonEn, true)}</div>${
      it.hits.length > 0 ? `<ul class="hits">${map(it.hits, (h) => hitLi(h, 'minus'))}</ul>` : ''
    }<div class="obj"><button type="button" class="linkbtn" data-object="${it.key}">${T(`对「${name}」这一项不同意`, `I disagree with “${nameEn}”`)}</button></div>${
      it.key === 'focus' ? `<dl class="qa">${map(QUESTIONS, ([q, qEn], i) => `<dt>${T(q, qEn)}</dt><dd>${TX(e.qa[i]?.[0] ?? '', e.qa[i]?.[1] ?? '', true)}</dd>`)}</dl>` : ''
    }</section>`;
  });
  // D-228：把「什么是神学丰富度」和十条加分项都摆出来，命中的引歌词，没命中的列灰色
  const hitCodes = new Set(e.rich.map((h) => h.code));
  const missed = RICH_CODES.filter((c) => !hitCodes.has(c));
  const v3 = isV3(e);
  const rich = v3 ? `<section class="sub"><div class="sub-head"><div><h3>${T('神学丰富度', 'Theological Richness')}</h3><div class="small muted">${T(
    '歌词讲到的独立神学内容按「内容单元」算：神的属性、作为、福音、经文、信仰张力、基督、三一，每个单元 +0.4，最多 6.5 单元（+2.6）。高一档的（如三种以上属性）替代低一档，不叠加；每条都要引歌词原句。内容简单的歌不扣分，只是这里加得少。',
    'Distinct theological content is counted in units: God’s attributes, his works, the gospel, Scripture, tension of faith, Christ, the Trinity. Each unit adds 0.4, up to 6.5 units (+2.6). A higher level replaces the lower one; every hit must quote the lyric. Simple songs lose nothing — they just gain less here.',
  )}</div></div><span class="subscore">+${richV3(e).toFixed(1)}<span class="small muted"> / ${V3_RICH_MAX}</span></span></div>${
    e.sub.U_codes?.length ? `<p class="small">${unitsList(e)}</p><ul class="hits">${map(e.rich.filter((h) => e.sub.U_codes!.includes(h.code)), (h) => hitLi(h, 'plus'))}</ul>` : `<p class="small muted">${T('没有算分的内容单元。', 'No content units counted.')}</p>`
  }</section>` : `<section class="sub"><div class="sub-head"><div><h3>${T('神学丰富度', 'Theological Richness')}</h3><div class="small muted">${T(
    '歌词有没有讲清神是谁、做了什么、福音、经文和信仰里的深度。下面十条，命中一条加一点，命中七条拿满 2 分；每条都要引歌词原句。内容简单的歌不扣分，只是这里加得少。',
    'Does the lyric say clearly who God is and what he has done, trace the gospel, echo Scripture, or hold the depth of faith? Each of the ten checkpoints below adds a little; seven earns the full 2 points. Every hit must quote the lyric. Simple songs lose nothing — they just gain less here.',
  )}</div></div><span class="subscore">+${e.sub.R.toFixed(1)}<span class="small muted"> / 2</span></span></div>${
    e.rich.length > 0 ? `<ul class="hits">${map(e.rich, (h) => hitLi(h, 'plus'))}</ul>` : `<p class="small muted">${T('十条都没有命中。', 'None of the ten checkpoints met.')}</p>`
  }${missed.length > 0 ? `<p class="small muted rich-miss">${T('没命中：', 'Not met: ')}${missed.map((c) => T(CHECK_LABEL[c][0], CHECK_LABEL[c][1])).join(T('、', ', '))}</p>` : ''}</section>`;
  const refs = e.refs.length > 0
    ? `<div class="refs"><span class="small muted">${T('经文', 'Scripture')}</span><ul class="tags">${map(e.refs, (r) => `<li class="tag tag--theology" data-ref="${attr(r.r)}">${T(r.r, r.en)}</li>`)}</ul></div>` : '';
  const foot = v3 ? TH(
    '<span class="small muted">标准 v3.3：总分 = 底分 7.0 ＋ 丰富度（内容单元 × 0.4，满 2.6）− 扣分（三小项各自离 10 分差多少，合计 × 0.27）；合乎圣经 ≤ 4.0 时总分最高 4.0。<a href="/standard">完整标准</a></span>',
    '<span class="small muted">Standard v3.3: score = base 7.0 + richness (0.4 per content unit, up to 2.6) − deductions (how far the three parts fall short of 10, combined × 0.27); if Biblical Accuracy is 4.0 or lower, the score is capped at 4.0. <a href="/standard">Full standard</a></span>',
    true,
  ) : TH(
    '<span class="small muted">总分 = 内容正确（三小项平均 × 0.8，满 8 分）＋ 丰富度（满 2 分），满分 10，星 = 分 ÷ 2；合乎圣经 ≤ 4.0 时总分最高 4.0；最高分 9.6，不给满分。<a href="/standard">完整标准</a></span>',
    '<span class="small muted">Score = correctness (average of the three parts × 0.8, up to 8) + richness (up to 2), out of 10; stars = score ÷ 2. If Biblical Accuracy is 4.0 or lower, the score is capped at 4.0. The highest score is 9.6 — no perfect 10. <a href="/standard">Full standard</a></span>',
    true,
  );
  const s = e.sub;
  if (v3) {
    const r = richV3(e), l = lossV3(e);
    return `<details class="why"><summary><span class="why-h">${T('评分明细', 'Score breakdown')}</span><span class="why-sum small muted">${T(
      `底分 7.0 ＋ 丰富度 ${r.toFixed(1)} − 扣分 ${l.toFixed(1)} ＝ ${e.theology.toFixed(1)}`,
      `Base 7.0 + Richness ${r.toFixed(1)} − Deductions ${l.toFixed(1)} = ${e.theology.toFixed(1)}`,
    )}</span></summary><div class="sub-list">${items}${rich}${refs}${foot}</div></details>`;
  }
  // D-228：摘要直接写成两段相加，用户看得出总分怎么来的（和 trial/rubric_v2.py total_of 同一算法）
  const correct = Math.round((s.B + s.F + s.C) / 3 * 0.8 * 10) / 10;
  const capped = Math.round((correct + s.R) * 10) / 10 > e.theology;
  return `<details class="why"><summary><span class="why-h">${T('评分明细', 'Score breakdown')}</span><span class="why-sum small muted">${T(
    `内容正确 ${correct.toFixed(1)} / 8 ＋ 丰富度 ${s.R.toFixed(1)} / 2 ＝ ${e.theology.toFixed(1)}${capped ? '（封顶）' : ''}`,
    `Correctness ${correct.toFixed(1)} / 8 + Richness ${s.R.toFixed(1)} / 2 = ${e.theology.toFixed(1)}${capped ? ' (capped)' : ''}`,
  )}</span></summary><div class="sub-list">${items}${rich}${refs}${foot}</div></details>`;
}

// 「我不同意」+ 异议列表：同安卓放在歌词后面、页面左栏最后（D-302）
function disagree(v: SongView, e: EvalView) {
  return `<div class="obj"><button type="button" class="btn objbtn" data-object="overall">${T('我不同意', 'I disagree')}</button></div>${objections(v.id, e.rv)}`;
}

// 公开异议（原 components/Objections.astro 的版面；脚本、样式还在那个组件里）
function objections(songId: string, rv: string) {
  const opt = (v: string, zh: string, en: string) => `<option value="${v}" data-i18n="text" data-zh="${zh}" data-en="${en}">${zh}</option>`;
  return `<section class="objs" id="objs" data-song="${attr(songId)}" data-rv="${attr(rv)}" aria-labelledby="objs-h"><h3 id="objs-h">${T('不同意这个评鉴？', 'Disagree with this review?')}<span id="objs-n"></span></h3><p class="small muted" id="objs-empty">${T('还没有人对这首歌的评鉴提出异议。觉得哪里评得不对，点「我不同意」写下理由和经文，大家可以支持或不支持。', 'No one has objected to this review yet. If you think something is wrong, tap “I disagree” and give your reasons and Scripture; others can support it or not.')}</p><ul id="objs-list"></ul><p class="small muted rule" id="objs-rule" hidden>${T('异议不逐条裁决，大家自己看。评分标准修订时会参考支持多的异议，然后所有歌按新标准重评，不单独改某一首。', 'Objections aren’t ruled on one by one — read them and judge for yourself. When the rating standard is revised, well-supported objections are taken into account and every song is re-rated under the new standard; we don’t adjust individual songs.')} <a href="/standard">${T('评分标准', 'Rating standard')}</a></p></section>`
    + `<dialog id="obj-dlg" aria-labelledby="obj-h"><form class="sheet" id="obj-form"><div class="ph"><h2 id="obj-h">${T('我不同意', 'I disagree')}</h2><button type="button" class="x" id="obj-x"${ia('aria-label', '关闭', 'Close')}>✕</button></div><label class="small" for="obj-target">${T('针对哪一项', 'Which part')}</label><select id="obj-target">${
      opt('overall', '神学性总评', 'Overall theology rating') + opt('biblical', '合乎圣经', 'Biblical Accuracy') + opt('focus', '神学焦点', 'Theological Focus') + opt('clarity', '神学表达清晰度', 'Theological Clarity')
    }</select><label class="small" for="obj-reason">${T('理由（10–2000 字）', 'Reason (10–2000 characters)')}</label><textarea id="obj-reason" rows="6" maxlength="2000" required${ia('placeholder', '哪里评得不对？请具体说明，最好引用歌词短句。', 'What is wrong? Please be specific, ideally quoting a short line from the lyrics.')}></textarea><label class="small" for="obj-scripture">${T('经文依据（选填）', 'Scripture (optional)')}</label><input id="obj-scripture" type="text" maxlength="200"${ia('placeholder', '例如：罗马书 3:23', 'e.g. Romans 3:23')}><p class="small muted">${T('会公开显示，大家可以投支持 / 不支持。', 'This is public; others can agree or disagree.')}</p><p class="small err" id="obj-err" role="alert" hidden></p><button type="submit" class="btn btn--primary wide" id="obj-send">${T('提交', 'Submit')}</button></form></dialog>`;
}

// 用户发布的歌词（原 components/UserLyrics.astro 的版面）
function userLyrics(id: string, title: string, artist = '') {
  const ed = `data-lyrics-edit="${attr(id)}" data-title="${attr(title)}" data-artist="${attr(artist)}"`;
  return `<section class="ulyr" id="ulyr" data-song="${attr(id)}" aria-labelledby="ulyr-h"><div class="uh"><h2 id="ulyr-h">${T('歌词', 'Lyrics')}<span id="ulyr-n"></span></h2><button type="button" class="btn" id="ulyr-post" ${ed}>${T('发布我的歌词', 'Post my lyrics')}</button></div><div class="ucard" id="ulyr-empty"><p class="uc-t">${T('这首歌还没有歌词', 'No lyrics for this song yet')}</p><p class="small muted">${T('会唱、或在外网找到了，贴上来大家都能看到。原词、翻译、改编都可以，什么语言都行。', 'Know it by heart, or found it online? Post it so everyone can see. Original, translation or adaptation — any language.')}</p><button type="button" class="btn btn--primary" ${ed}>${T('发布歌词', 'Post lyrics')}</button></div><div class="ucard uback" id="ulyr-back" hidden><span>${T('找到歌词了？贴到这里发布，下一个人就不用再找。', 'Found the lyrics? Post them here so the next person doesn’t have to search.')}</span><button type="button" class="btn btn--primary" ${ed}>${T('发布歌词', 'Post lyrics')}</button><button type="button" class="linkbtn" id="ulyr-back-x">${T('不用了', 'Dismiss')}</button></div><div class="ltabs" id="ulyr-tabs" role="tablist" hidden></div><div id="ulyr-view"></div><details id="ulyr-more" hidden><summary class="small"></summary><div id="ulyr-rest"></div></details><p class="small muted legal" id="ulyr-legal" hidden>${T('歌词由用户发布，内容责任在发布者。版权方要求下架请写信 hello@tovcore.com。', 'Lyrics are posted by users, who are responsible for them. Copyright holders can request removal at hello@tovcore.com.')}</p></section>`;
}

// 歌词 PPT 版（D-190，components/PptLyrics.astro 画内容）：每首每种语言一份，大家一起改，留版本
function pptLyrics(id: string, title: string) {
  const d = `data-song="${attr(id)}" data-title="${attr(title)}"`;
  return `<section class="ppt" id="ppt" ${d} aria-labelledby="ppt-h"><div class="uh"><h2 id="ppt-h">${T('PPT 版歌词', 'Slides (PPT) lyrics')}</h2><div class="ppt-acts"><a class="btn btn--primary" id="ppt-show" href="/show/?s=${id}" hidden>${T('投屏', 'Present')}</a><button type="button" class="btn" data-ppt-edit ${d}>${T('修改', 'Edit')}</button><button type="button" class="btn" data-ppt-hist ${d} hidden>${T('历史版本', 'History')}</button><button type="button" class="btn" id="ppt-dl" hidden>${T('下载 PPT', 'Download PPT')}</button></div></div><p class="small muted" id="ppt-meta">${T('投屏用：一屏一段，每屏最多 6 行。大家都能改，每次修改都留下版本，可以恢复。', 'For projection: one verse per slide, at most 6 lines. Anyone can edit; every edit is kept and can be restored.')}</p><div class="ltabs" id="ppt-tabs" role="tablist" hidden></div><div class="pgrid" id="ppt-view"></div><div class="ucard" id="ppt-empty" hidden><p class="uc-t">${T('还没有 PPT 版', 'No slides version yet')}</p><p class="small muted" id="ppt-empty-t"></p><button type="button" class="btn btn--primary" data-ppt-edit ${d}>${T('做 PPT 版', 'Make slides version')}</button></div></section>`;
}

// 相关诗歌 + 收录这首歌的歌单 + 多听这首歌的人（原 components/SongRelated.astro 的版面）
function related(v: SongView) {
  const list = v.related.length > 0
    ? `<section class="card" aria-labelledby="rel-h"><h2 id="rel-h">${T('相关诗歌', 'Related songs')}</h2><ul class="rel-list slf">${map(v.related, (x) =>
      `<li data-sl="${x.sl}"><a class="rel-item" href="/song/${attr(x.id)}">${cover(x.title, x.score, 'sm', 'flex:none;width:44px;height:44px;border-radius:8px')}<span class="rel-txt"><span class="rel-t">${esc(x.title)}</span><span class="small muted rel-sub">${x.artist ? T(x.artist, x.artistEn || x.artist) : ''}</span><span class="small rel-why">${T(x.whyZh, x.whyEn)}</span></span></a></li>`)}</ul></section>` : '';
  return `<div class="rel" data-song-rel="${attr(v.id)}">${list}<section class="card" data-rel-pl hidden aria-labelledby="relpl-h"><h2 id="relpl-h">${T('收录这首歌的歌单', 'Playlists with this song')}</h2><ul class="soc"></ul></section><section class="card" data-rel-ppl hidden aria-labelledby="relppl-h"><h2 id="relppl-h">${T('收藏这首歌的人', 'People who saved this')}</h2><ul class="soc"></ul></section></div>`;
}

// 点赞用紫色线条拇指（D-148，同 App），点过变实心；其他几个仍是字符图标
const THUMB = '<svg class="thumb" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="M7 10v11H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3z"/><path d="M7 10l4.2-7.4A2 2 0 0 1 15 4v5h4.6a2 2 0 0 1 2 2.3l-1.4 8A2 2 0 0 1 18.2 21H7"/></svg>';
const MARKS = [
  { key: 'saved', icon: '♡', on: '♥', label: '收藏', en: 'Save' },
  { key: 'liked', icon: '', on: '', label: '点赞', en: 'Like' },
];
const PLAY_MARKS = [ // 不再听（D-94）：只对能放的歌；多听 D-323 并进收藏
  { key: 'skip', icon: '⊘', on: '⊘', label: '不再推荐这首', en: 'Don’t recommend' },
];

/** 歌曲页：body = <article> + 经文原文 JSON（放进外壳的第一个占位），body2 = 手机底部「选入歌单」（第二个占位） */
// 资料更正（D-281）弹窗里「现在显示的」：歌名、音乐人、专辑 / 作词 / 作曲、经文、快慢、视频
function songCur(v: SongView): Record<string, string> {
  const info = Object.fromEntries(v.info.map(([k, , val]) => [k, val]));
  return Object.fromEntries(Object.entries({
    title: v.title, artist: v.artist, album: info['专辑'], lyricist: info['作词'], composer: info['作曲'],
    scripture: v.scripture.map((r) => r.r).join('；'), tempo: v.tempo === 'f' ? '偏快' : v.tempo === 's' ? '偏慢' : '',
    audio: v.yt ? `https://www.youtube.com/watch?v=${v.yt.id}` : '', year: info['年份'] }).filter(([, x]) => x)) as Record<string, string>;
}
export function renderSong(v: SongView): { head: Head; body: string; body2: string } {
  const e = v.e, id = attr(v.id);
  const crumb = `<p class="crumb small"><a href="/">${T('首页', 'Home')}</a> / ${v.artist ? `<a href="${attr(v.artistUrl)}">${T(v.artist, v.artistEn)}</a>` : T('歌曲', 'Song')}</p>`;
  const alt = (v.artist ? T(v.artist, v.artistEn) : '') + (v.artist && v.altTitle ? ' · ' : '') + esc(v.altTitle) + (v.langTag ? ` · ${T(v.langTag[0], v.langTag[1])}` : '');
  const header = `<header class="head has-cover">${cover(v.title, e?.theology, 'lg', 'flex:none;width:112px;height:112px;border-radius:10px;--tcv-fs:1.15rem', motionClass(v.title, v.artist || ''))}<div><h1>${esc(v.title)}<a class="ask-ai" data-ask-ai="song" data-name="${attr(v.title)}" data-artist="${attr(v.artist || '')}" href="#" target="_blank" rel="noopener" hidden>✦</a></h1><p class="alt muted">${alt}</p>${streamLinks(v.title, v.artist, v.yt?.id)}</div></header>`;

  const listen = v.listen
    ? `<section class="card listen" aria-labelledby="l-h"><h2 id="l-h">${T('诗歌试听', 'Listen')}</h2>${actions(v.track)}<p class="src small muted">${T('音源收录自：', 'Audio from: ')}<a href="${attr(v.listen)}" target="_blank" rel="noopener">${T('爱赞美（izanm.org）', 'Zanmei (izanm.org)')}</a></p></section>`
    : v.yt // 合并后的英文歌（D-128）有爱赞美音源就只给上面那块，免得两块试听
      ? `<section class="card listen" aria-labelledby="l-h"><h2 id="l-h">${T('诗歌试听', 'Listen')}</h2><button type="button" class="yt" data-play data-track="${attr(v.track)}"${ia('aria-label', `播放「${v.title}」`, `Play “${v.title}”`)}><img src="https://i.ytimg.com/vi/${attr(v.yt.id)}/hqdefault.jpg" alt="" width="480" height="360" loading="lazy" decoding="async"><span class="yt-play"><i class="i-play" aria-hidden="true"></i></span></button>${actions(v.track)}<p class="src small muted">${T('音源收录自：', 'Source: ')}<a href="https://www.youtube.com/watch?v=${attr(v.yt.id)}" target="_blank" rel="noopener${v.yt.user ? ' nofollow ugc' : ''}">YouTube</a> ${v.yt.user ? T(`· ${v.yt.channel} 添加的链接`, `· link added by ${v.yt.channel}`) : `· ${esc(v.yt.channel)} ${T('官方频道', '(official channel)')}`}</p></section>`
      : '';

  // 用户添加的链接（D-172）：服务器只出外框和「添加」按钮，链接由 components/SongLinks.astro 在浏览器里读 Cloudflare D1 画进 #ul-list。
  // 没有任何音源的歌：整块当「试听」区，大按钮请大家补；有音源的：只留一行小字「＋ 添加其他链接」。
  const has = !!(v.listen || v.yt);
  const ulinks = `<section class="card ulinks${has ? ' has' : ''}" id="ul" data-song="${id}" data-ids="${attr([v.id, ...(v.mergedFrom ?? [])].join(','))}" data-title="${attr(v.title)}" data-artist="${attr(v.artist)}" data-has="${has ? 1 : 0}"${has ? '' : ' aria-labelledby="ul-h"'}>${
    has ? '' : `<h2 id="ul-h">${T('诗歌试听', 'Listen')}</h2><p class="small muted ul-none">${T('我们还没找到这首歌的音源。在 YouTube 或别的网站找到了？贴上链接，大家都能听。', 'We haven’t found audio for this song yet. Found it on YouTube or elsewhere? Paste the link so everyone can listen.')}</p>`
  }<ul class="ul-list" id="ul-list"></ul><p class="ul-foot"><button type="button" class="${has ? 'linkbtn' : 'btn btn--primary'}" data-ul-add>${has ? T('＋ 添加其他链接（YouTube 等）', '+ Add another link (YouTube etc.)') : T('＋ 添加链接', '+ Add a link')}</button></p></section>`;

  const rankline = v.rank > 0 || v.pctl
    ? `<p class="rankline small">${v.rank > 0 && v.rank <= 100 ? `<a class="rank" href="/top">${T(`评分排行 No.${v.rank}`, `No.${v.rank} Top rated`)}</a>` : ''}${
      v.pctl ? `<span class="muted">${T(v.pctl.topic ? `神学性高于 ${v.pctl.pct}% 的「${v.pctl.topic}」诗歌` : `神学性高于 ${v.pctl.pct}% 的诗歌`, v.pctl.topic ? `Higher theology rating than ${v.pctl.pct}% of “${v.pctl.topicEn || v.pctl.topic}” songs` : `Higher theology rating than ${v.pctl.pct}% of songs`)}</span>` : ''}</p>` : '';
  const theo = `<div class="theo"><div class="r-row"><div><div class="r-name">${T('神学性', 'Theology')}</div></div>${stars(e?.theology ?? null, 'theology', 'lg')}</div>${rankline}${
    e ? `<div class="verdict">${TX(e.summary, e.summaryEn, true, 'English review coming soon — the scores still apply.')}</div>` : `<div class="small muted pending">${T('还没有评鉴', 'Not reviewed yet')}</div>`
  }${e ? parts(e) + evaluation(v, e) : ''}</div>`;

  const lyrics = `<div class="${v.lyricRows.length > 1 ? 'lyrics both' : 'lyrics'}"><div class="ly-head"><h2>${T('搜歌词', 'Find lyrics')}</h2><span class="small muted">${T('点一下到外网搜；找到了可以贴回下面发布', 'Search the web, then post what you find below.')}</span></div><div class="ly-rows">${map(v.lyricRows, (r) =>
    `<div class="ly-row lang-${r.lang}"><span class="ly-lang"><b>${esc(r.label)}</b> <span class="small muted">${esc(r.title)}</span></span><span class="ly-btns">${map(r.urls, ([name, url]) => `<a class="btn" href="${attr(url)}" target="_blank" rel="noopener noreferrer">${name === '百度' ? T('百度', 'Baidu') : esc(name)} ↗</a>`)}</span></div>`)}</div>${
    v.lyricRows.length > 1 ? `<button type="button" class="linkbtn ly-all" data-both-btn aria-pressed="false"><span class="off">${T('也显示英文（双语）', 'Show Chinese too (both)')}</span><span class="on">${T('只显示中文', 'English only')}</span></button>` : ''}</div>`;

  const marks = map(v.canPlay ? [...MARKS, ...PLAY_MARKS] : MARKS, (m) =>
    `<button type="button" class="mbtn" data-mark="${m.key}" data-id="${id}" data-icon="${m.icon}" data-on="${m.on}" aria-pressed="false"><span class="mi" aria-hidden="true">${m.key === 'liked' ? THUMB : m.icon}</span> <span class="ml">${T(m.label, m.en)}</span></button>`);
  const addLbl = `<span aria-hidden="true">＋</span> <span class="add-lbl">${T('选入歌单', 'Add to playlist')}</span>`;
  const react = `<div class="react"><button type="button" class="btn btn--primary addmain" data-add="${id}">${addLbl}</button><div class="marks">${marks}<button type="button" class="mbtn" data-share data-share-title="${attr(v.title)}"><span class="mi" aria-hidden="true">↗</span> <span class="ml">${T('分享', 'Share')}</span></button></div><p class="small muted note">${T('没登录时歌单和收藏存在这个浏览器里；登录后存进账号。', 'Without signing in, playlists and saved songs stay in this browser. Sign in to keep them in your account.')}</p></div>`;

  const songLi = (x: SongLink, sub: string, en = false) => `<li><a href="/song/${attr(x.id)}"${en ? ' lang="en"' : ''}>${esc(x.title)}</a> <span class="small muted">${sub}</span></li>`;
  const side = [
    `<section class="card"><h2>${T('资料', 'Details')}</h2><dl class="info">${map(v.info, ([k, kEn, val]) => `<dt>${T(k, kEn)}</dt><dd data-k="${attr(k)}">${k === '专辑' && v.albumLinks?.length ? albumDd(v.albumLinks) : val === '未查到' ? T('未查到', 'Unknown') : esc(val)}</dd>`)}${map(v.tagInfo ?? [], ([k, kEn, val, valEn]) => `<dt>${T(k, kEn)}</dt><dd>${T(val, valEn)}</dd>`)}</dl>${
      v.eraHelp ? `<p><button type="button" class="linkbtn" data-ed-open>${T('帮忙标年代', 'Help add the year')}</button></p>` : ''}${
      // 维基式修改（D-303）：直接改 + 修改历史（components/EditSong.astro）；不能直接改的（音源、视频等）还走资料更正
      `<p class="ed-line"><button type="button" class="linkbtn" data-ed-open>${T('发现不对？我来改 ›', 'Something wrong? Fix it ›')}</button></p><details class="ed-hist" id="ed-hist" data-song="${id}"><summary class="small">${T('修改历史', 'Edit history')}</summary><div class="ed-list small"></div></details>`
      + `<script type="application/json" id="ed-data">${JSON.stringify(v.edit ?? {}).replace(/</g, '\\u003c')}</script>`}${
      correctionsBox('song', v.id, songCur(v), 'other', ['其它问题（音源、视频等）？', 'Other issue (audio, video…)?'])}</section>`,
    v.topics.length > 0 || v.notices.length > 0 || e?.depth
      ? `<section class="card"><h2>${T('主题与场景', 'Topics & occasions')}</h2><ul class="tags">${e?.depth ? `<li class="tag">${T(`神学深度：${e.depth}`, `Depth: ${e.depthEn || e.depth}`)}</li>` : ''}${
        map(v.topics, (t) => `<li><a class="tag tag--theology" href="${attr(t.url)}">${T(t.t, t.en)}</a></li>`)}${map(v.notices, (t) => `<li class="tag tag--content">${T(t.t, t.en)}</li>`)}</ul><p class="small muted tag-note">${T('标签只描述歌里写了什么，不加分也不扣分。', 'Tags only describe what the song says. They don’t raise or lower the rating.')}</p></section>` : '',
    // 节奏：快歌 / 慢歌，听的人投票纠正（D-222，照 iOS TempoVote.swift）；状态和我的票由 scripts/tempo.ts 填
    `<section class="card tempo" data-tempo-song="${attr(v.id)}" data-auto="${v.tempo ?? ''}"${v.tempoRev ? ' data-rev="1"' : ''}><h2>${T('节奏', 'Tempo')} <span class="small muted tempo-st"></span></h2><div class="srcf"><button type="button" data-tempo-vote="s" aria-pressed="false">${T('偏慢歌', 'Slow')}</button><button type="button" data-tempo-vote="f" aria-pressed="false">${T('偏快歌', 'Upbeat')}</button></div><p class="small muted tempo-tip">${T('听了觉得不对就点一下，票多的算数', 'Sounds wrong? Tap to vote — the majority wins')}</p></section>`,
    // 风格 / 声音：听的人投票纠正（D-306）
    v.tagVote ? tagVoteCard({ kind: 'song', target: v.tagVote.id, artist: v.tagVote.artist, style: v.tagVote.style, src: v.tagVote.src }) : '',
    v.bibleText
      ? `<section class="card"><h2>${T('经文诗歌', 'Scripture Song')}</h2><p class="small muted">${T('歌词基本照圣经原文唱', 'Lyrics sung almost word for word from Scripture')}</p><p>${T('出处：', 'From: ')}${map(v.bibleText.refs, (r, i) => `${i > 0 ? '、' : ''}<b>${T(r.r, r.en)}</b>`)}<span class="small muted"> · ${T(`约 ${Math.round(v.bibleText.cov * 100)}% 出自经文`, `about ${Math.round(v.bibleText.cov * 100)}% Scripture text`)}</span></p><p class="small"><a href="/scripture-songs">${T('更多经文诗歌 →', 'More scripture songs →')}</a></p></section>` : '',
    v.scripture.length > 0
      ? `<section class="card"><h2>${T('相关经文', 'Related Scripture')} <span class="small muted hint-ref">${T('点一下看原文', 'Tap to read')}</span></h2><ul class="tags">${map(v.scripture, (r) => `<li class="tag" data-ref="${attr(r.r)}">${T(r.r, r.en)}</li>`)}</ul><p class="small muted tag-note">${map(v.books, (b, i) => `${i > 0 ? ' · ' : ''}<a href="${attr(b.url)}">${T(b.zh, b.en)}</a>`)}</p></section>` : '',
    v.pairZh
      ? `<section class="card pair"><h2>${T('英文原版', 'English original')}</h2><p class="pair-work"><b lang="en">${esc(v.pairZh.work)}</b>${v.pairZh.writers ? `<span class="small muted"> · ${esc(v.pairZh.writers)}</span>` : ''}</p>${
        v.pairZh.items.length > 0 ? `<ul class="vers">${map(v.pairZh.items, (x) => songLi(x, T(`${x.artist} 演唱`, `by ${x.artist}`), true))}</ul>` : ''}</section>` : '',
    v.pairEn
      ? `<section class="card pair"><h2>${T('中文版', 'Chinese Versions')}</h2>${v.pairEn.length > 0
        ? `<ul class="vers">${map(v.pairEn, (x) => songLi(x, T(x.artist, x.artistEn || x.artist)))}</ul>`
        : `<p class="small muted">${((q) => TH(`还没找到这首歌的中文版。知道有中文版的话，<a href="/submit?q=${q}">告诉我们</a>。`, `No Chinese version found yet. If you know of one, <a href="/submit?q=${q}">let us know</a>.`))(attr(encodeURIComponent(v.title + ' 中文版')))}</p>`}</section>` : '',
    // 演唱版本（D-151 / D-356）：▶ 放那个版本，♡ 选「我喜欢的版本」（每首一个）；默认 = 自己选的 > 大家选得最多的 > 主条，
    // 排序、人数、「默认」标记和上面「播放」键换成默认版本都在 scripts/versions.ts 里做
    v.performers.length > 0
      ? `<section class="card" data-versions="${attr(v.id)}"><h2>${T('演唱版本', 'Performances')}</h2><ul class="vers">${map([{ id: v.id, artist: v.artist, artistEn: v.artistEn, artistUrl: v.artistUrl, albums: [] as string[], track: v.track }, ...v.performers], (p, i) =>
        `<li data-ver="${attr(p.id)}" data-artist="${attr(p.artist)}" data-i="${i}">${p.track ? `<button type="button" class="linkbtn" data-play data-track="${attr(p.track)}"${ia('aria-label', `播放 ${p.artist} 的版本`, `Play ${p.artistEn || p.artist}’s version`)}><i class="i-play" aria-hidden="true"></i></button> ` : ''}<a href="${attr(p.artistUrl)}">${T(p.artist, p.artistEn || p.artist)}</a>${p.albums.length ? ` <span class="small muted">${esc(p.albums.join(' / '))}</span>` : ''} <span class="vdef small" hidden></span><button type="button" class="linkbtn vlike" data-vlike aria-pressed="false"${ia('aria-label', '喜欢这个版本', 'Pick this version')}>♡<span class="vn"></span></button></li>`)}</ul><p class="small muted vtip">${T('点 ♡ 选你喜欢的版本，以后默认放它；没选的按大家选得最多的', 'Tap ♡ to pick your favorite — it plays by default. Otherwise the most-picked one plays')}</p></section>` : '',
    v.versions.length > 0
      ? `<section class="card"><h2>${T('其他版本', 'Other Versions')}</h2><ul class="vers">${map(v.versions, (x) => songLi(x, T(x.artist, x.artistEn)))}</ul></section>` : '',
  ].join('');

  const badge = e ? `<p class="badge small">${T(`唱到神学评鉴 · 由评鉴模型按公开标准 v${e.rv} 评出`, `TovCore theology review · rated by our review model against public standard v${e.rv}`)} ·<a href="/standard">${T('查看评分标准', 'See the standard')}</a></p>` : '';

  const body = `<article class="wrap" data-page="song">${crumb}${header}${listen}${ulinks}${react}<div class="grid"><section class="card ratings" aria-labelledby="r-h"><h2 id="r-h">${T('评级', 'Ratings')}</h2>${theo}${lyrics}${userLyrics(v.id, v.title, v.artist)}${pptLyrics(v.id, v.title)}${e ? disagree(v, e) : ''}</section><aside class="side">${side}</aside></div>${related(v)}${badge}</article>`
    + `<script type="application/json" id="verses">${JSON.stringify(v.verses).replace(/</g, '\\u003c')}</script>`;
  const body2 = `<div class="dock"><button type="button" class="btn btn--primary" data-add="${id}">${addLbl}</button></div>`;
  return { head: v.head, body, body2 };
}

/** 面向 AI / Agent 的低 Token Markdown 档案（通过 Accept: text/markdown 或 /song/<id>.md 返回） */
export function renderSongMarkdown(v: SongView): string {
  const e = v.e;
  const lines: string[] = [
    `# ${v.title}${v.altTitle ? ` (${v.altTitle})` : ''}`,
    '',
    `- **ID**: \`${v.id}\``,
    `- **Canonical URL**: https://tovcore.com/song/${encodeURIComponent(v.id)}/`,
    ...(v.artist ? [`- **音乐人 / Artist**: ${v.artist}${v.artistEn && v.artistEn !== v.artist ? ` (${v.artistEn})` : ''}`] : []),
    `- **语种 / Language**: ${v.lang}`,
    ...(v.tempo ? [`- **节奏 / Tempo**: ${v.tempo === 'f' ? '偏快 (Fast)' : '偏慢 (Slow)'}`] : []),
    ...(v.topics.length ? [`- **主题 / Themes**: ${v.topics.map((t) => t.t).join('、')}`] : []),
    ...(v.notices.length ? [`- **内容提示 / Notices**: ${v.notices.map((n) => n.t).join('、')}`] : []),
    ...(v.scripture.length ? [`- **关联经文 / Scripture**: ${v.scripture.map((r) => r.r).join('；')}`] : []),
    ...(v.listen ? [`- **试听音源**: ${v.listen}`] : []),
    ...(v.yt ? [`- **YouTube**: https://www.youtube.com/watch?v=${v.yt.id} (${v.yt.channel})`] : []),
    '',
  ];
  if (e) {
    lines.push(`## 神学评鉴 (${e.theology.toFixed(1)} / 10.0 · ${e.rv})`, '');
    lines.push(`- **合乎圣经 (B)**: ${e.sub.B.toFixed(1)} / 10`);
    lines.push(`- **神学焦点 (F)**: ${e.sub.F.toFixed(1)} / 10`);
    lines.push(`- **表达清晰度 (C)**: ${e.sub.C.toFixed(1)} / 10`);
    lines.push(`- **神学丰富度 (R)**: ${(isV3(e) ? richV3(e) : e.sub.R).toFixed(1)} / ${isV3(e) ? V3_RICH_MAX : 2}`);
    lines.push('', `### 总评`, '', e.summary, '');
    if (e.summaryEn) lines.push(`> ${e.summaryEn}`, '');
    for (const it of e.items) {
      const [name] = ITEM_TEXT[it.key];
      lines.push(`### ${name} (${it.score.toFixed(1)}/10)`, '', it.reason, '');
      for (const h of it.hits) {
        lines.push(`- [${h.code}] 「${h.line}」 — ${h.why}`);
      }
      if (it.hits.length) lines.push('');
    }
    if (e.refs.length) {
      lines.push(`### 评鉴引用经文`, '', e.refs.map((r) => `- ${r.r}${r.en ? ` (${r.en})` : ''}`).join('\n'), '');
    }
  } else {
    lines.push('## 神学评鉴', '', '暂无完整评鉴。', '');
  }
  lines.push('---', 'Source: TovCore (https://tovcore.com) · Remote MCP: https://tovcore.com/api/mcp');
  return lines.join('\n');
}

// 去 YouTube / Spotify / Apple Music 听整首（D-140、D-152）：只放 logo，灰色小图标、悬停才显品牌色；
// 有 YouTube 官方视频直接链到视频，否则三家都链搜索页（歌名 + 歌手）；图标来自 Simple Icons（CC0）
const YOUTUBE = 'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z';
const SPOTIFY = 'M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z';
const APPLE_MUSIC = 'M23.994 6.124a9.23 9.23 0 00-.24-2.19c-.317-1.31-1.062-2.31-2.18-3.043a5.022 5.022 0 00-1.877-.726 10.496 10.496 0 00-1.564-.15c-.04-.003-.083-.01-.124-.013H5.986c-.152.01-.303.017-.455.026-.747.043-1.49.123-2.193.4-1.336.53-2.3 1.452-2.865 2.78-.192.448-.292.925-.363 1.408-.056.392-.088.785-.1 1.18 0 .032-.007.062-.01.093v12.223c.01.14.017.283.027.424.05.815.154 1.624.497 2.373.65 1.42 1.738 2.353 3.234 2.801.42.127.856.187 1.293.228.555.053 1.11.06 1.667.06h11.03a12.5 12.5 0 001.57-.1c.822-.106 1.596-.35 2.295-.81a5.046 5.046 0 001.88-2.207c.186-.42.293-.87.37-1.324.113-.675.138-1.358.137-2.04-.002-3.8 0-7.595-.003-11.393zm-6.423 3.99v5.712c0 .417-.058.827-.244 1.206-.29.59-.76.962-1.388 1.14-.35.1-.706.157-1.07.173-.95.045-1.773-.6-1.943-1.536a1.88 1.88 0 011.038-2.022c.323-.16.67-.25 1.018-.324.378-.082.758-.153 1.134-.24.274-.063.457-.23.51-.516a.904.904 0 00.02-.193c0-1.815 0-3.63-.002-5.443a.725.725 0 00-.026-.185c-.04-.15-.15-.243-.304-.234-.16.01-.318.035-.475.066-.76.15-1.52.303-2.28.456l-2.325.47-1.374.278c-.016.003-.032.01-.048.013-.277.077-.377.203-.39.49-.002.042 0 .086 0 .13-.002 2.602 0 5.204-.003 7.805 0 .42-.047.836-.215 1.227-.278.64-.77 1.04-1.434 1.233-.35.1-.71.16-1.075.172-.96.036-1.755-.6-1.92-1.544-.14-.812.23-1.685 1.154-2.075.357-.15.73-.232 1.108-.31.287-.06.575-.116.86-.177.383-.083.583-.323.6-.714v-.15c0-2.96 0-5.922.002-8.882 0-.123.013-.25.042-.37.07-.285.273-.448.546-.518.255-.066.515-.112.774-.165.733-.15 1.466-.296 2.2-.444l2.27-.46c.67-.134 1.34-.27 2.01-.403.22-.043.442-.088.663-.106.31-.025.523.17.554.482.008.073.012.148.012.223.002 1.91.002 3.822 0 5.732z';
function streamLinks(title: string, artist: string, ytId?: string): string {
  const q = encodeURIComponent([title, artist].filter(Boolean).join(' '));
  const a = (cls: string, href: string, name: string, d: string) =>
    `<a class="${cls}" href="${attr(href)}" target="_blank" rel="noopener" title="${name}"${ia('aria-label', `在 ${name} 听`, `Listen on ${name}`)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg></a>`;
  const yt = ytId ? `https://www.youtube.com/watch?v=${ytId}` : `https://www.youtube.com/results?search_query=${q}`;
  return `<p class="stream">${a('ytb', yt, 'YouTube', YOUTUBE)}${a('sp', `https://open.spotify.com/search/${q}`, 'Spotify', SPOTIFY)}${a('am', `https://music.apple.com/search?term=${q}`, 'Apple Music', APPLE_MUSIC)}</p>`;
}
