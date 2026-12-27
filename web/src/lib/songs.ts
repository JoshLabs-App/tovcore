// 歌曲目录：几路数据合在一起，页面只依赖这里导出的类型。
// 1. trial/results/*.json —— AI 神学评鉴过的歌（id 前缀 t，如 t01）。
// 2. .cache/zanmei/songs.jsonl —— 本机抓下来的歌曲资料（harvest/zanmei.py，D-24）。
//    只在构建时读，**歌词字段不进页面**（D-22）。文件不在就当没有。
// 3. .cache/artists —— MusicBrainz 英文歌（en-…，D-50）。
// 4. data/channel-songs.json —— 官方频道 2020 后的新歌（yt-<视频 id>，D-138），用 YouTube 播。
// 以后换数据库 / API，只改这个文件。
import { applyAdminEdits, type AdminEdit } from './admin-edits';
import fs from 'node:fs';
import path from 'node:path';
import * as OpenCC from 'opencc-js';
import { bookCode, bookName, bookOrder, parseChineseRef } from './bible';
import { topicEn, artistEn } from './i18n';
import { matchingTranslation, type EvalEn, type EvalTranslation, type FocusQuestions } from './evaluation-translation';
import { readScoreReleases } from './score-releases';
import { readScoreSwitch } from './score-switch';
import { preferEvaluation } from './evaluation-selection';

export type { EvalEn, FocusQuestions } from './evaluation-translation';

/** 命中的检查点（标准 v2.0，D-98）：代号见 docs/THEOLOGY-RUBRIC.md，B/F/C 开头是扣分，R 开头是丰富度加分 */
export interface EvalHit { code: string; line: string; why: string }

export interface Evaluation {
  theology: number; // 神学性总分，10 分制一位小数（标准 v2.0）；星 = 分 ÷ 2
  sub: { B: number; F: number; C: number; R: number; U?: number; U_codes?: string[] }; // 三小项各 1–10，丰富度 R 0–2（D-228）；v3.3 另有内容单元 U / U_codes（D-344）
  biblicalReason: string;
  focusReason: string;
  clarityReason: string;
  focusQuestions: FocusQuestions;
  hits: EvalHit[];
  scriptureRefs: string[];
  contentTags: string[];
  depth: string;
  summary: string;
  rubricVersion: string;
  evaluatedAt: string; // 评鉴时间（ISO，meta.evaluated_at；旧 qwen 结果没有就空），首页「最新评鉴」排序用（D-215）
  en: EvalEn | null; // 英文原文或与当前评分相符的英译；没有英文文字时为 null
}

/** 歌曲语言（D-124 / D-129）。界面只有中文 / 英文，过滤时韩文、日文跟中文一组（langGroup） */
export type Lang = 'zh' | 'en' | 'yue' | 'ko' | 'ja';
/** 按界面语言过滤用的分组（D-120）：英文一组，其余（中文、粤语、韩文、日文，都来自中文平台）一组 */
export const langGroup = (s: { lang: Lang }): 'zh' | 'en' => (s.lang === 'en' ? 'en' : 'zh');
/** 韩文 / 日文歌的小标签，中文 / 英文歌没有 */
export const LANG_TAG: Partial<Record<Lang, [string, string]>> = { yue: ['粤语', 'Cantonese'], ko: ['韩语', 'Korean'], ja: ['日语', 'Japanese'] };

export interface Song {
  id: string;
  title: string; // 主标题（括号前）
  altTitle: string; // 括号里的另一种写法 / 原名
  artist: string; // 音乐人 / 团队（短名，分类用）
  albums: string[];
  publisher: string; // 出处全文（评鉴过的歌才有）
  lyricist: string;
  composer: string;
  year: string;
  isTranslation: boolean;
  originalTitle: string;
  translator: string;
  topics: string[]; // 主题（分类用，取标签「/」前一段）
  books: string[]; // 相关经文书卷代码，按圣经顺序
  scripture: string[]; // 相关经文（中文，如「路加福音 15:11」）
  evaluation: Evaluation | null; // null = 神学性未评
  lang: Lang; // 中文 / 英文 / 韩文 / 日文（英文歌来自 .cache/artists，D-50；爱赞美的按歌词判断，D-124 / D-129）
  era?: Era; // 年代五段（D-294）：按核对过的首发 / 写成年份，查不到没有
  work: string; // 英中对照（D-50）：这首歌对应的英文原歌名，没有就空；同一 work 的中英文歌互相链接
  mergedFrom?: string[]; // 合并进来的旧编号（O-83：MusicBrainz 的 en-…），旧歌页跳到这首
  performers?: { id: string; artist: string; albums: string[] }[]; // 别的音乐人唱的同一首（D-151 跨音乐人去重），id 是原爱赞美编号（放它的音频）；D-356 起也有 yt-<视频 id>（频道翻唱，放 YouTube）
  added?: string; // 收录日期 YYYY-MM-DD（D-357「最新收录」，只有官方频道收的歌有，harvest/song_added.py）
  addedVer?: string; // 收录日期来自新并进来的演唱版本（D-356）：那个版本的音乐人
  feat?: string[]; // 视频里 feat 的歌手（D-399「艺人」标签；屏蔽艺人也挡 feat 了 TA 的歌），只有官方频道收的歌有
  bibleText?: BibleText; // 经文诗歌（D-214）：歌词基本照和合本原文唱，cov = 歌词出自经文的比例，refs = 主要出处「诗篇 23」
}

export interface BibleText { cov: number; refs: string[] }

const ROOT = path.resolve(process.cwd(), '..');
const t2s = OpenCC.Converter({ from: 'tw', to: 'cn' });
const s2t = OpenCC.Converter({ from: 'cn', to: 'tw' });
export const toSimp = (s: string) => t2s(s);
export const toTrad = (s: string) => s2t(s);

function splitTitle(raw: string): [string, string] {
  // 「一万个理由（10,000 Reasons / Bless the Lord）中文版；…」→ ["一万个理由", "10,000 Reasons / Bless the Lord"]
  const paren = raw.match(/^([^（(]+)[（(]([^）)]+)[）)]/);
  if (paren) return [paren[1].trim(), paren[2].trim()];
  const slash = raw.split(' / ');
  if (slash.length > 1) return [slash[0].trim(), slash.slice(1).join(' / ').trim()];
  return [raw.trim(), ''];
}

const uniq = <T,>(xs: T[]) => [...new Set(xs)];
const sortBooks = (codes: string[]) => uniq(codes).sort((a, b) => bookOrder(a) - bookOrder(b));
const isEn = (t: string) => /[A-Za-z]{2,}/.test(t) && !/[\u3400-\u9fff]/.test(t);
const readJson = (rel: string, fallback: any) => {
  const f = path.join(ROOT, rel);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : fallback;
};

// ---- 英中对照（D-42 / D-50）----
// data/pairs/en-zh.json：英文原歌（作品）和它的别名；data/pairs/matched.json：配对脚本 harvest/pair_en_zh.py
// 用歌名 + 歌词特征词核对过的中文版（爱赞美编号）。英文歌名去括号、标点后对得上就是同一首作品。
export const workKey = (t: string) => t.toLowerCase().replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
type Work = { en: string; aliases: string[]; writers: string };
const WORKS: Work[] = readJson('data/pairs/en-zh.json', { works: [] }).works;
const WORK_BY_KEY = new Map<string, Work>();
for (const w of WORKS) for (const t of [w.en, ...w.aliases]) WORK_BY_KEY.set(workKey(t), w);
/** 英文原歌名 → 统一成配对表里的写法（不在表里就用它自己） */
const workOf = (en: string) => (en ? WORK_BY_KEY.get(workKey(en))?.en ?? en : '');
export const workWriters = (work: string) => WORK_BY_KEY.get(workKey(work))?.writers ?? '';
const ZH_WORK = new Map<number, string>();
for (const [en, ids] of Object.entries(readJson('data/pairs/matched.json', {}) as Record<string, number[]>))
  for (const i of ids) ZH_WORK.set(i, en);

// ---- 1. 评鉴过的 10 首 ----
// 出处原文很长，分类用的短名手工对一下
const TRIAL_ARTIST: Record<string, string> = {
  '01': '传统圣诗', '02': '传统圣诗', '03': '赞美之泉', '04': '赞美之泉', '05': '约书亚乐团',
  '06': '小羊诗歌', '07': '我心旋律', '08': '新店行道会', '09': '赞美之泉', '10': '小羊诗歌',
};

// 歌曲资料、内容标签照旧读 trial/results（v1 试跑）；神学分和理由读标准 v2.0 的评鉴结果（D-98 / O-63）
const trialFiles = import.meta.glob('../../../trial/results/[0-9]*.json', { eager: true, import: 'default' });
// 全部评鉴结果一起读：01–10 是试跑歌，z<爱赞美编号> 是全量夜跑评的（O-68，trial/night_eval.py）。用 fs 读，几万个文件不进打包
function readDir<T>(rel: string): Map<string, T> {
  const dir = path.join(ROOT, rel);
  const m = new Map<string, T>();
  if (!fs.existsSync(dir)) return m;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    try { m.set(f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch { /* 写到一半的跳过 */ }
  }
  return m;
}
// 先读本机 qwen 的 v2.0 结果，再用 DeepSeek 全量评鉴（标准 v2.2，D-155 / D-181）盖上去；
// 已有英文译稿（data/i18n/eval-en-v2，按 qwen 版理由翻的）的那几首保留 qwen 版，免得中英理由对不上
const legacyEnFiles = readDir<EvalEn>('data/i18n/eval-en-v2');
const v2Files = readDir<any>('trial/results-local/v2t-qwen3.8-27b');
for (const [id, d] of readDir<any>('trial/results-local/v2f-deepseek-deepseek-v4-flash@low'))
  if (typeof d?.total === 'number' && !(legacyEnFiles.has(id) && v2Files.has(id))) v2Files.set(id, d);
// 二次复核（D-230）：在第一次结果上补扣分 / C5、删核对过不成立的重扣分，盖在第一次上面
for (const dir of ['review-D230-deepseek-deepseek-v4-flash@low', 'review-D230-sample', 'review-D230-sample100', 'review-D230-heavy'])
  for (const [id, d] of readDir<any>(`trial/results-local/${dir}`))
    if (typeof d?.total === 'number' && !(legacyEnFiles.has(id) && v2Files.has(id))) v2Files.set(id, d);

// 标准 v3.3（D-344 / D-346）：已重评的盖在最上面，其余评过的歌正在全部重评
const V33_DIR = 'trial/results-local/v33-deepseek-deepseek-v4-flash@low';
for (const [id, d] of readDir<any>(V33_DIR))
  if (typeof d?.total === 'number') v2Files.set(id, { ...d, v33: true });
// 本机 gemma4:26b 按同一标准 v3.3 重评（D-367，JOSHUA 2026-10-14「gemma 盖在最上面」）：评过的都用它，没评到的照旧
for (const [id, d] of readDir<any>('trial/results-local/lbn-gemma4-26b'))
  if (typeof d?.total === 'number') v2Files.set(id, { ...d, v33: true });
// 统一标准重评（O-293 选项 B，JOSHUA 2026-12-23）：gemma 旧分约 9,400 首按 v3.3 用 Claude 订阅快速版重评，盖在 gemma 上面（旧分原样留在 lbn-gemma4-26b/，备份见 data/score-backups/）
// 评分开关（data/score-switch.json，见 score-switch.ts / docs/SCORE-SWITCH.md）
const SW = readScoreSwitch(ROOT);
for (const [id, d] of readDir<any>('trial/results-local/v33r-claude-sonnet'))
  if (typeof d?.total === 'number' && !SW.keepOldScore(id)) v2Files.set(id, { ...d, v33: true });
for (const o of SW.overlays)
  for (const [id, d] of readDir<any>(`trial/results-local/${o.dir}`))
    if (typeof d?.total === 'number' && !o.skip(id)) v2Files.set(id, { ...d, v33: true, fresh: SW.preferFresh && o.i18n === 'v33u' });
// Claude 订阅按 v3.3 评原来只有简单评分 / 没评分的歌（JOSHUA 2026-10-31「小模型跑的不太准」，trial/claude_eval.py）；
// 只补完整评鉴没覆盖到的，快速版只有检查点 + 一句话，没有三项理由
for (const [id, d] of readDir<any>('trial/results-local/v33-claude-sonnet'))
  if (typeof d?.total === 'number' && !v2Files.has(id)) v2Files.set(id, { ...d, v33: true });

// JOSHUA 2026-11-17：复核通过的 Codex 批次转正式，清单绑定评分和译文的精确字节。
for (const [id, d] of readScoreReleases(ROOT)) {
  v2Files.set(id, d);
  v2Files.set(d.releaseCatalogId, d);
}

// 英文歌的评鉴直接用英文写（D-366，meta.output_language = 'en'）：英文那份当 en；中文那份读本机模型翻的
// data/i18n/eval-zh/<id>.json（同 EvalEn 结构，trial/translate_eval_zh.py 生成），还没翻的中文界面先显示英文原文
const evalZhFiles = readDir<EvalTranslation>('data/i18n/eval-zh');
const evalEnFiles = readDir<EvalTranslation>('data/i18n/eval-en');
// 评分开关对应的评语译文（译文按评语内容的哈希绑定，换了分就要换译文）：v33s 的译文单放一份，退回旧分的 560 首用重评前的旧译文
for (const [dirName, files] of [['eval-zh', evalZhFiles], ['eval-en', evalEnFiles]] as const) {
  for (const o of SW.overlays)
    for (const [id, t] of readDir<EvalTranslation>(`data/i18n/${dirName}-${o.i18n}`)) if (!o.skip(id)) files.set(id, t);
  if (SW.rollbackIds.size) {
    const oldFiles = readDir<EvalTranslation>(`data/i18n/${dirName}-gemma-old`);
    for (const id of SW.rollbackIds) {
      const t = oldFiles.get(id);
      if (t) files.set(id, t); else files.delete(id);
    }
  }
}

const liteScores = readJson('data/lite-scores.json', {});

const reviewedEvaluations = new WeakSet<Evaluation>();
const isReviewedEvaluation = (evaluation: Evaluation) => reviewedEvaluations.has(evaluation);
const freshEvaluations = new WeakSet<Evaluation>(); // prefer_v33u_in_group：同组里新标准重评的那条优先于没重评的

function evaluationV2(id: string, v1: any): Evaluation | null {
  const d = v2Files.get(id);
  if (!d) {
    const lite = liteScores[id];
    if (!lite || SW.hideLite(id)) return null; // hide_lite_nolyrics：没歌词、分是按歌名猜的，走「未评」
    return {
      theology: lite.total, sub: { B: 0, F: 0, C: 0, R: 0 },
      biblicalReason: '', focusReason: '', clarityReason: '', focusQuestions: {} as FocusQuestions,
      hits: [], scriptureRefs: [], contentTags: v1.content_tags || [], depth: '',
      summary: '简单评分（仅根据歌词文本）：' + lite.summary,
      rubricVersion: 'lite-3', evaluatedAt: '', en: null,
    };
  }
  const e = d.evaluation;
  const translationId = d.releaseCatalogId ? d.id : id;
  const enOut = d.meta?.output_language === 'en';
  const own: EvalEn | null = enOut
    ? { summary: e.summary || '', biblical_reason: e.biblical_reason || '', focus_reason: e.focus_reason || '',
        clarity_reason: e.clarity_reason || '', focus_questions: e.focus_questions,
        hits: (e.hits || []).map((h: any) => ({ code: h.code, why: h.why })) }
    : null;
  const zh = enOut ? matchingTranslation(evalZhFiles.get(translationId), e) : null;
  const en = own ?? matchingTranslation(evalEnFiles.get(translationId), e)
    ?? (d.v33 || d.meta?.pipeline_version ? null : legacyEnFiles.get(id) ?? null);
  const result: Evaluation = {
    theology: d.total,
    sub: d.sub,
    biblicalReason: (zh ?? e).biblical_reason || '',
    focusReason: (zh ?? e).focus_reason || '',
    clarityReason: (zh ?? e).clarity_reason || '',
    focusQuestions: zh?.focus_questions ?? e.focus_questions,
    hits: zh ? (e.hits || []).map((h: any, i: number) => ({ ...h, why: zh.hits[i].why || h.why })) : e.hits || [],
    scriptureRefs: uniq(e.scripture_refs || []),
    contentTags: v1.content_tags || [],
    depth: d.depth || v1.theology_depth || '',
    summary: (zh ?? e).summary || '',
    rubricVersion: d.v33 ? '3.3' : d.meta?.rubric_version || '2.0',
    evaluatedAt: d.meta?.evaluated_at || '',
    en,
  };
  if (d.releaseCatalogId) reviewedEvaluations.add(result);
  if (d.fresh) freshEvaluations.add(result);
  return result;
}

const trialSongs: Song[] = Object.values(trialFiles).map((d: any) => {
  const [title, altTitle] = splitTitle(d.song.title);
  const v1 = d.evaluation;
  const evaluation = evaluationV2(d.id, v1);
  const refs: string[] = evaluation?.scriptureRefs ?? [];
  return {
    id: 't' + d.id,
    title: toSimp(title),
    altTitle,
    artist: TRIAL_ARTIST[d.id] || '',
    albums: [],
    publisher: d.song.publisher_or_ministry || '',
    lyricist: d.song.lyricist || '',
    composer: d.song.composer || '',
    year: d.song.year || '',
    isTranslation: !!d.song.is_translation,
    lang: 'zh',
    work: workOf(d.song.original_title || (isEn(altTitle.split(' / ')[0]) ? altTitle.split(' / ')[0] : '')),
    originalTitle: d.song.original_title || '',
    translator: d.song.translator || '',
    topics: v1.content_tags || [],
    books: sortBooks(refs.map(parseChineseRef).filter(Boolean) as string[]),
    scripture: uniq(refs),
    evaluation,
  };
});

// ---- 2. 抓下来的目录 ----
// 目录清洗（D-38）：
// - 歌名去掉网站附加的「 - 系列名」后缀和前缀编号（「1669圣地之旅」→「圣地之旅」）；「A+B+C」组曲保留原名不拆。
// - 伴奏 / 演奏 / Music 版（歌名带这类标记，或歌词为空）不单独成条：去掉标记后和同音乐人同名的主条并在一起。
//   只有伴奏、没有任何带歌词版本的组直接不收；歌词为空但没标记的（可能只是源站缺歌词）照常收。
//   判断只看歌词是否为空，歌词本身不进产物。
const INSTRUMENTAL = /伴奏|演奏|纯音乐|默祷音乐|音乐|序曲|^序$|\b(music|instrumental|melody|inst|mr)\b/i; // 括号里的标记
const INSTRUMENTAL_BARE = /伴奏|演奏|纯音乐|^序曲/; // 不在括号里时从严，免得误伤「…的音乐」这类歌名
const INSTRUMENTAL_TRAIL = /\s*(?:伴奏版?|纯音乐|卡拉\s*OK|无人声|instrumental|backing\s*track)\s*$/i;
const MARKER_PAREN = /\s*[（(]([^（）()]*)[）)]\s*/g;

function cleanTitle(raw: string) {
  let t = raw.trim().replace(/\s+-\s+[^-]+$/, ''); // 「歌名 - 为主赢得城市1」
  t = t.replace(/^\d{1,4}\s*[.、．]\s*/, '').replace(/^\d{2,}(?=[\u4e00-\u9fff])/, '');
  return t.trim();
}
/** 去掉伴奏类括号标记或裸伴奏后缀后的歌名，和是否带标记 */
export function baseTitle(t: string): [string, boolean] {
  let marked = false;
  let base = t.replace(MARKER_PAREN, (m, inner) => (INSTRUMENTAL.test(inner) ? ((marked = true), '') : m)).trim();
  const stripped = base.replace(INSTRUMENTAL_TRAIL, '').trim();
  if (stripped && stripped !== base) {
    marked = true;
    base = stripped;
  } else if (!marked && INSTRUMENTAL_BARE.test(base)) {
    marked = true; // 「序曲_我亲爱的耶稣」「纯音乐赞美04」
  }
  return [base || t, marked];
}

// 爱赞美没歌词的页面放的是这句占位，不算歌词
const PLACEHOLDER = /协助平台为这首歌曲添加歌词，?将使更多家人受益/g;
// 爱赞美把有声书 / 圣经朗读也挂成「歌」，音乐人一栏写这两个名字，不是诗歌，不收
const NOT_SONGS = new Set(['有声读物', '有声圣经']);

// 音乐人别名（D-157）：data/artist-aliases.json 规范名 → 别名，三路来源的 artist 进来先归成规范名，再分类、算网址。
// 不分大小写、繁体先转简体；只差大小写的（不在表里）建好歌单后再按歌多的那个写法归一（见下面 songs 之后）。
const ARTIST_ALIAS = new Map<string, string>();
for (const [canon, alts] of Object.entries(readJson('data/artist-aliases.json', { aliases: {} }).aliases as Record<string, string[]>))
  for (const a of [canon, ...alts]) ARTIST_ALIAS.set(toSimp(a).toLowerCase(), canon);
/** 被归掉的原写法 → 规范名（旧音乐人页网址跳转用） */
export const artistRenamed = new Map<string, string>();
export function canonArtist(raw: string) {
  const a = toSimp((raw || '').trim());
  const c = ARTIST_ALIAS.get(a.toLowerCase()) ?? a;
  if (c !== a) artistRenamed.set(a, c);
  return c;
}

// 经文诗歌（D-214）：web/scripts/scripture-songs.mjs 比对歌词和和合本生成；同组几条取覆盖率最高的
const BIBLE_TEXT: Record<string, BibleText> = readJson('data/scripture-songs.json', { songs: {} }).songs;
const bibleTextOf = (ids: (number | string)[]) => {
  const best = ids.map((i) => BIBLE_TEXT[String(i)]).filter(Boolean).sort((a, b) => b.cov - a.cov)[0];
  return best ? { bibleText: best } : {};
};
const TRIAL_ZANMEI = new Set<number>(
  Object.values(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/trial-zanmei.json'), 'utf8')) as Record<string, any>)
    .map((v) => v?.zanmei).filter((x): x is number => typeof x === 'number'),
);

// 爱赞美的歌语言（D-124）：爱赞美里约三分之一是英文歌，按歌词判断——歌词里没有汉字 = 英文歌；
// 中英夹杂的看歌名（歌名有汉字算中文）；没歌词的只看歌名。韩文 / 日文歌单独标 ko / ja（D-129）：
// 韩文字母多过汉字和拉丁字母的算韩文，带假名的算日文（日文歌词也有汉字，靠假名区分）
const HAN = /[\u4e00-\u9fff]/g, LATIN = /[A-Za-z]/g, HANGUL = /[\uac00-\ud7af]/g, KANA = /[\u3040-\u30ff]/g;
const YUE = /[嘅咗唔冇佢喺啲嚟嘢哋]/g;
function langOf(title: string, lyrics: string, raw = title): Lang {
  const n = (s: string, re: RegExp) => (s.match(re) || []).length;
  const text = lyrics || title;
  const ko = n(text, HANGUL), ja = n(text, KANA), han = n(text, HAN), lat = n(text, LATIN);
  if (ko > han && ko * 3 > lat) return 'ko';
  if (ja >= Math.max(3, Math.min(10, text.length / 20))) return 'ja';
  const titleZh = n(title, HAN) > 0 || n(title, LATIN) === 0;
  // 粤语（D-359）：歌名标了粤语（「国、粤语」双语版不算），或歌词里粤语专用字够多
  if (!/国|國/.test(raw) && /[（(\[_【]\s*[粤粵]|[粤粵][语語]版/.test(raw)) return 'yue';
  if (!/客家|闽南|閩南|台语|台語/.test(raw) && n(text, YUE) >= 4 && new Set(text.match(YUE)).size >= 2) return 'yue';
  if (!lyrics) return titleZh ? 'zh' : 'en';
  if (han === 0 && lat > 3 * (ko + ja)) return 'en'; // 韩文歌里夹的拼音 / 英文不算
  return titleZh ? 'zh' : 'en';
}

const ADDED = readJson('data/song-added.json', {}) as Record<string, string>;
const NO_AUDIO_SET = new Set((readJson('data/no-audio.json', []) as number[]).map(String));
const ZY_VID_SET = new Set(Object.keys((readJson('data/zanmei-youtube-web.json', { v: {} }) as { v?: Record<string, unknown> }).v ?? {}));
const NON_CHRISTIAN_SET = new Set(Object.keys((readJson('data/non-christian-songs.json', { songs: {} }) as { songs?: Record<string, unknown> }).songs ?? {}));

function readHarvest(aliasOut: Map<string, string>): Song[] {
  const file = path.join(ROOT, '.cache/zanmei/songs.jsonl');
  if (!fs.existsSync(file)) return [];
  type Rec = { id: number; title: string; marked: boolean; hasLyrics: boolean; lang: Lang; r: any };
  const groups = new Map<string, Rec[]>();
  // O-237：同名同音乐人但歌词完全不同的，harvest/split_same_title.py 列出的各自成一首
  const split = new Map<number, number>();
  (readJson('data/song-split.json', { clusters: [] }).clusters as number[][]).forEach((c, i) => c.forEach((id) => split.set(id, i)));
  const rawOk: any[] = [];
  const albRawLyrics = new Map<string, boolean[]>();
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let r: any;
    try { r = JSON.parse(line); } catch { continue; }
    if (r.status !== 200 || !r.title) continue;
    const rid = Number(r.id);
    if (rid > 54790 && NON_CHRISTIAN_SET.has(String(rid))) continue;
    rawOk.push(r);
    if (rid > 54790) {
      const alb = toSimp(String(r.album || '').trim());
      if (alb) {
        const ak = `${canonArtist(r.artist)}\u0000${alb}`;
        (albRawLyrics.get(ak) ?? albRawLyrics.set(ak, []).get(ak)!).push(Boolean(String(r.lyrics || '').trim()));
      }
    }
  }
  // 54791+ 整张专辑 >=5 首且原始歌词 100% 为空（无待补词框的纯音乐专辑，如《我的至爱，我的生命》）整辑拦截
  const pureInstAlbums = new Set([...albRawLyrics.entries()].filter(([, fs]) => fs.length >= 5 && !fs.some(Boolean)).map(([k]) => k));
  for (const r of rawOk) {
    const [title, marked] = baseTitle(toSimp(cleanTitle(r.title)));
    const artist = canonArtist(r.artist);
    if (NOT_SONGS.has(artist)) continue;
    const lyrics = (r.lyrics || '').replace(PLACEHOLDER, '').trim();
    const rec = { id: Number(r.id), title, marked, hasLyrics: !!lyrics, lang: langOf(title, lyrics, r.title), r };
    // 同一音乐人同名的歌 = 同一首收在不同专辑里 / 伴奏版，合并
    const key = `${title}\u0000${artist}\u0000${split.get(rec.id) ?? ''}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(rec);
  }
  const out: Song[] = [];
  for (const recs of groups.values()) {
    const minId = Math.min(...recs.map((x) => x.id));
    let chosenNum: number;
    if (minId <= 54790) {
      if (recs.every((x) => x.marked && !x.hasLyrics)) continue; // 只有伴奏
      chosenNum = minId;
    } else {
      const isPureInst = (x: Rec) =>
        x.marked
        || pureInstAlbums.has(`${canonArtist(x.r.artist)}\u0000${toSimp(String(x.r.album || '').trim())}`)
        || (!x.hasLyrics && /纯音乐|钢琴曲|器乐/.test(`${x.r.album || ''} ${x.r.title || ''}`));
      if (recs.every(isPureInst)) continue; // 54791+ 纯伴奏 / 零歌词纯音乐专辑整组跳过
      const playableVocal = recs.filter((x) => !isPureInst(x) && (!NO_AUDIO_SET.has(String(x.id)) || ZY_VID_SET.has(String(x.id))));
      if (!playableVocal.length) continue; // 54791+ 无音频且无官方视频死链整组跳过
      chosenNum = Math.min(...playableVocal.map((x) => x.id));
    }
    const chosenId = String(chosenNum);
    for (const x of recs) {
      if (x.id !== chosenNum) aliasOut.set(String(x.id), chosenId);
    }
    const tags = recs.flatMap((x) => (x.r.tags || []).map((t: string) => toSimp(t.split('/')[0].trim())).filter(Boolean));
    const bible: string[] = recs.flatMap((x) => x.r.bible || []);
    out.push({
      ...(ADDED[chosenId] ? { added: ADDED[chosenId] } : {}),
      id: chosenId,
      title: recs[0].title,
      altTitle: '',
      artist: canonArtist(recs[0].r.artist),
      albums: uniq(recs.map((x) => x.r.album).filter(Boolean)),
      publisher: '',
      lyricist: '',
      composer: '',
      year: '',
      isTranslation: false,
      originalTitle: '',
      translator: '',
      topics: uniq(tags),
      books: sortBooks(bible.map((b) => bookCode(b.split(' ')[0]))),
      scripture: uniq(bible.map(fmtRef)),
      // 夜跑评鉴存的是 z<组里某一条的编号>，哪条都认（night_eval.py 挑有歌词的那条）；
      // 和试跑 t0x 是同一首的组（O-38 data/trial-zanmei.json）不挂分，免得排行里一首出现两次
      evaluation: recs.some((x) => TRIAL_ZANMEI.has(x.id)) ? null
        : (() => {
          const noRelease = recs.some((x) => SW.overrideRelease.has('z' + x.id)); // v33u_over_release：名单里的歌，这一组不让已发布批次盖过新评
          const rated = recs.map((x) => evaluationV2('z' + x.id, { content_tags: uniq(tags) })).filter((e) => !(noRelease && e && isReviewedEvaluation(e)));
          return rated.reduce<Evaluation | null>((selected, candidate) =>
            preferEvaluation(selected, candidate, isReviewedEvaluation, true, (e) => freshEvaluations.has(e)), null);
        })(),
      lang: (recs.find((x) => x.hasLyrics) ?? recs[0]).lang, // 有歌词的那条说了算
      work: recs.map((x) => ZH_WORK.get(x.id)).find(Boolean) ?? '',
      ...bibleTextOf(recs.map((x) => x.id)),
    });
  }
  return out;
}

// ---- 3. 英文歌（D-50）：harvest/musicbrainz.py 按音乐人收的 .cache/artists/<slug>.jsonl，不含歌词 ----
function readEnglish(): Song[] {
  const dir = path.join(ROOT, '.cache/artists');
  if (!fs.existsSync(dir)) return [];
  const out: Song[] = [];
  const seen = new Set<string>();
  const join = (xs?: string[]) => (xs || []).join(' / ');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl')).sort()) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      let r: any;
      try { r = JSON.parse(line); } catch { continue; }
      if (!r?.title || !r.mb_recording) continue;
      if (r.is_cover) continue; // 翻唱的圣诞歌 / 老圣诗不挂在演唱者名下，以后按原作者另收（D-49）
      const id = 'en-' + String(r.mb_recording).slice(0, 8); // 稳定，不会和爱赞美的纯数字编号撞
      if (seen.has(id)) continue;
      seen.add(id);
      const split = r.lyricists?.length || r.composers?.length;
      out.push({
        id,
        title: r.title.trim(),
        altTitle: '',
        artist: canonArtist(r.artist),
        albums: r.albums?.length ? r.albums : r.album ? [r.album] : [],
        publisher: '',
        lyricist: split ? join(r.lyricists) : join(r.writers),
        composer: split ? join(r.composers) : join(r.writers),
        year: r.year || '',
        isTranslation: false,
        originalTitle: '',
        translator: '',
        topics: [],
        books: [],
        scripture: [],
        evaluation: evaluationV2(id, {}),
        lang: 'en',
        work: workOf(r.title.trim()),
      });
    }
  }
  return out;
}

// ---- 4. 官方频道 2020 后的新歌（D-138）：harvest/channels.py 收的 data/channel-songs.json，已扣掉和 1–3 重复的 ----
// 加上赞美之泉儿童敬拜赞美（harvest/sop_kids.py → data/sop-kids-songs.json，D-326 补 7）：同一套字段，多一个 album
// 收录日期（D-357）：harvest/song_added.py 记的，只有官方频道收的歌有
/** D-427 官方频道清理名单（harvest/channel_cleanup.py）：kind = spanish / not_song / teaching */
const CLEANUP = readJson('data/channel-cleanup.json', { songs: {} }).songs as Record<string, { kind: string; title: string; artist: string; youtube: string }>;
/** 「教学」专栏（D-427）：教弹 / 教唱 / 带敬拜的教学视频，不当歌（不评分、不进电台），按音乐人排 */
export const TEACHING = Object.entries(CLEANUP)
  .filter(([, v]) => v.kind === 'teaching' && v.youtube)
  .map(([id, v]) => ({ id, title: v.title, artist: v.artist, youtube: v.youtube }))
  .sort((a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));
function readChannel(): (Song & { mergeInto?: string })[] {
  const fixes = readJson('data/channel-song-fixes.json', { fixes: {} }).fixes as Record<string, any>; // O-216：标题拆错的人工更正
  const nonChristian = readJson('data/non-christian-songs.json', { songs: {} }).songs as Record<string, unknown>; // O-217：没有信仰内容的世俗歌不收
  // D-427：西语版、不是歌的拿掉；教学视频也不当歌，另进「教学」专栏（TEACHING）
  const cleanup = CLEANUP;
  const rows: any[] = [...readJson('data/channel-songs.json', { songs: [] }).songs, ...readJson('data/sop-kids-songs.json', { songs: [] }).songs]
    .filter((r) => !nonChristian[r.id] && !cleanup[r.id]).map((r) => ({ ...r, ...fixes[r.id] }));
  // feat 歌手（D-399）：去掉厂牌名（TRIBL / TRIBL Music）和登记的音乐人自己（「Maverick City」是 Maverick City Music 的简写）
  const featOf = (r: any) => {
    const a = canonArtist(r.artist).toLowerCase();
    const out = (r.singers ?? []).map((x: string) => canonArtist(x)).filter((x: string) => {
      const k = x.toLowerCase();
      return k && k !== a && !a.startsWith(k + ' ') && !/^tribl( music)?$/.test(k) && !/^maranatha!? music$/.test(k);
    });
    return [...new Set<string>(out)];
  };
  return rows.map((r) => ({
    ...(featOf(r).length ? { feat: featOf(r) } : {}),
    ...(r.merge_into ? { mergeInto: String(r.merge_into) } : {}), // D-356：翻唱，并进这一条当演唱版本
    ...(ADDED[r.id] ? { added: ADDED[r.id] } : {}),
    id: r.id, // yt-<视频 id>，和爱赞美纯数字、en-… 都不撞
    title: r.title,
    altTitle: r.title_en || '', // 中文歌的英文名
    artist: canonArtist(r.artist),
    albums: r.album ? [r.album] : [],
    publisher: '',
    lyricist: r.writers || '', // 视频简介里的词曲署名，没分词 / 曲
    composer: r.writers || '',
    year: r.year || '',
    isTranslation: false,
    originalTitle: '',
    translator: '',
    topics: [],
    books: [],
    scripture: [],
    evaluation: evaluationV2(r.id, {}), // 频道新歌也在全量评鉴里（D-156），结果按 yt-<视频 id> 存
    lang: r.lang === 'zh' ? 'zh' : 'en',
    // 英中对照：英文歌按自己的歌名；中文歌的英文名只有在配对表里才挂（撞名的英文歌太多，不能见名就配）
    work: r.lang === 'en' ? workOf(r.title) : WORK_BY_KEY.get(workKey(r.title_en || ''))?.en ?? '',
  }));
}

function fmtRef(ref: string) {
  // "luk 15:11" → "路加福音 15:11"
  const [code, rest] = ref.split(' ');
  return `${bookName(code)} ${rest ?? ''}`.trim();
}

/** 旧编号 → 合并后的编号（歌页跳转、歌单里的旧编号、App 的 aliases 都用它） */
export const songAlias = new Map<string, string>();
let harvested = readHarvest(songAlias).sort((a, b) => Number(a.id) - Number(b.id));
// D-151 跨音乐人去重：harvest/dedup.py 出的 data/song-merge.json（歌名相同 + 歌词相似），同一首歌只留主条，
// 别的音乐人唱的版本记进 performers（歌曲页「演唱版本」、那位音乐人的页面仍列这首），旧编号进 songAlias 跳到主条
{
  const byId = new Map(harvested.map((s) => [s.id, s]));
  const gone = new Set<string>();
  for (const g of readJson('data/song-merge.json', { groups: [] }).groups as { main: string; members: string[] }[]) {
    const main = byId.get(g.main);
    if (!main || gone.has(main.id)) continue;
    for (const id of g.members) {
      const m = byId.get(id);
      if (!m || m === main || gone.has(id) || m.lang !== main.lang) continue;
      gone.add(id);
      (main.performers ??= []).push({ id: m.id, artist: m.artist, albums: m.albums });
      main.topics = uniq([...main.topics, ...m.topics]);
      main.books = sortBooks([...main.books, ...m.books]);
      main.scripture = uniq([...main.scripture, ...m.scripture]);
      main.evaluation = preferEvaluation(main.evaluation, m.evaluation, isReviewedEvaluation, false);
      if (m.bibleText && (!main.bibleText || m.bibleText.cov > main.bibleText.cov)) main.bibleText = m.bibleText;
      main.work ||= m.work;
      (main.mergedFrom ??= []).push(m.id);
      songAlias.set(m.id, main.id);
    }
  }
  harvested = harvested.filter((s) => !gone.has(s.id));
}
// 试跑 t0x 和爱赞美里同音乐人同歌名的那条是同一首（data/trial-zanmei.json 的 same）：只留 t0x，旧编号跳过来，
// 视频看旧编号（youtubeOf 认 mergedFrom）。JOSHUA 2026-10-10「重复的展示出来有两首」（赞美之泉「耶和华祝福满满」两条）
{
  const same = new Map<string, string>();
  for (const [k, v] of Object.entries(readJson('data/trial-zanmei.json', {}) as Record<string, any>)) if (v?.same) same.set(String(v.same), 't' + k.slice(1));
  const byId = new Map(trialSongs.map((t) => [t.id, t]));
  harvested = harvested.filter((s) => {
    const t = byId.get(same.get(s.id) ?? '');
    if (!t || t.artist !== s.artist) return true;
    (t.mergedFrom ??= []).push(s.id, ...(s.mergedFrom ?? []));
    if (!t.albums.length) t.albums = s.albums;
    songAlias.set(s.id, t.id);
    return false;
  });
}
// 有神学分的歌：试跑 10 首 + 夜跑评好的爱赞美歌
export const evaluatedSongs = [...trialSongs.sort((a, b) => a.id.localeCompare(b.id)), ...harvested.filter((s) => s.evaluation)];
// O-83：爱赞美的英文歌和 MusicBrainz 英文歌同音乐人、同歌名（去掉括号）= 同一首，合并成一条：
// 保留爱赞美编号（能播、有歌词），补上 MusicBrainz 的年份 / 词曲作者 / 专辑；旧 en-… 编号记进 mergedFrom / songAlias
const dupKey = (s: Song) => `${s.artist.toLowerCase()}\u0000${s.title.toLowerCase().replace(/\s*[(（][^)）]*[)）]/g, '').trim()}`;
const zanmeiEn = new Map<string, Song>();
for (const s of harvested) if (s.lang === 'en' && !zanmeiEn.has(dupKey(s))) zanmeiEn.set(dupKey(s), s);
const english = readEnglish().filter((m) => {
  const z = zanmeiEn.get(dupKey(m));
  if (!z) return true;
  z.year ||= m.year;
  z.lyricist ||= m.lyricist;
  z.composer ||= m.composer;
  z.albums = uniq([...z.albums, ...m.albums]);
  z.work ||= m.work;
  (z.mergedFrom ??= []).push(m.id);
  songAlias.set(m.id, z.id);
  return false;
}).sort((a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));
const known = new Set([...harvested, ...english].map((x) => x.id));
// O-110：官方频道清单里消失的 yt- 编号（爱赞美后来也收了同一首）→ 跳到那一条，收藏 / 歌单里的旧编号还能打开
for (const [from, to] of Object.entries(readJson('data/channel-aliases.json', { aliases: {} }).aliases as Record<string, string>)) {
  const target = songAlias.get(to) ?? to;
  if (known.has(target)) songAlias.set(from, target);
}
// D-356：Getty / Shane & Shane 频道的翻唱（channels.py 标了 merge_into）并进已有那首，当一个演唱版本（放它自己的 YouTube 视频）
const mainById = new Map([...trialSongs, ...harvested, ...english].map((x) => [x.id, x]));
const channel = readChannel().filter((x) => {
  if (known.has(x.id)) return false;
  const main = x.mergeInto ? mainById.get(songAlias.get(x.mergeInto) ?? x.mergeInto) : undefined;
  if (!main || main.lang !== x.lang) return true;
  (main.performers ??= []).push({ id: x.id, artist: x.artist, albums: x.albums });
  songAlias.set(x.id, main.id);
  const d = ADDED[x.id];
  if (d && (!main.added || d > main.added)) { main.added = d; main.addedVer = x.artist; } // 「最新收录」里算这首新增了一个版本（D-357）
  return false;
})
  .sort((a, b) => a.lang.localeCompare(b.lang) || a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));
// harvested 里评过分的已经在 evaluatedSongs 里，别再放一遍（同一编号两次会让 App 列表闪退）
export const songs: Song[] = [...evaluatedSongs, ...harvested.filter((s) => !s.evaluation), ...english, ...channel];
// 管理员下架的歌（D-283）：harvest/song_hidden.py 部署前从库里拉到 data/song-hidden.json，网站和 /app/catalog.json 都去掉
export const songHidden = new Set(Object.keys(readJson('data/song-hidden.json', { hidden: {} }).hidden as Record<string, string>));
for (let i = songs.length - 1; i >= 0; i--) if (songHidden.has(songs[i].id)) songs.splice(i, 1);
// 伯特利体系的歌整首不收录（D-462，data/bethel-switch.json 的 include = false）：名单 data/bethel.json，合并进别家的演唱版本也去掉
const BETHEL = readJson('data/bethel-switch.json', {}).include === false ? new Set(Object.keys(readJson('data/bethel.json', { songs: {} }).songs)) : new Set<string>();
// D-467：Bethel Music 频道发的 / 视频标题带 Bethel Music 的，不靠名单直接挡（新抓的歌不重跑 bethel.py 也进不来）
if (BETHEL.size) for (const r of readJson('data/channel-songs.json', { songs: [] }).songs as any[])
  if (r.channel === 'Bethel Music' || /bethel music/i.test(r.video_title || '')) BETHEL.add(r.id);
const BETHEL_ARTISTS = BETHEL.size ? new Set(Object.keys(readJson('data/bethel.json', { artists: {} }).artists)) : new Set<string>();
for (let i = songs.length - 1; i >= 0; i--) {
  const s = songs[i];
  if (BETHEL.has(s.id) || BETHEL_ARTISTS.has(s.artist)) { songs.splice(i, 1); continue; }
  if (s.performers) s.performers = s.performers.filter((x) => !BETHEL.has(x.id) && !BETHEL_ARTISTS.has(x.artist));
}

// 同义主题合并（D-212）：data/topic-aliases.json 规范名 → 并进来的名字；歌的主题标签归成规范名，被并掉的名字记进 topicRenamed（旧主题页跳转用）
export const topicRenamed = new Map<string, string>();
for (const [canon, alts] of Object.entries(readJson('data/topic-aliases.json', { aliases: {} }).aliases as Record<string, string[]>))
  for (const a of alts) topicRenamed.set(a, canon);
for (const s of songs) if (s.topics.some((t) => topicRenamed.has(t))) s.topics = uniq(s.topics.map((t) => topicRenamed.get(t) ?? t));
// 只差大小写的同一音乐人（别名表里没写的）：归成歌多的那个写法（D-157）
{
  const names = new Map<string, Map<string, number>>();
  for (const s of songs) if (s.artist) { const m = names.get(s.artist.toLowerCase()) ?? names.set(s.artist.toLowerCase(), new Map()).get(s.artist.toLowerCase())!; m.set(s.artist, (m.get(s.artist) ?? 0) + 1); }
  const to = new Map<string, string>();
  for (const m of names.values()) if (m.size > 1) {
    const best = [...m].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0][0];
    for (const n of m.keys()) if (n !== best) to.set(n, best);
  }
  for (const s of songs) {
    const c = to.get(s.artist); if (c) { artistRenamed.set(s.artist, c); s.artist = c; }
    for (const p of s.performers ?? []) p.artist = to.get(p.artist) ?? p.artist;
  }
}

// 维基式资料修改（D-303）：用户 / 管理员改的歌名、音乐人、专辑、作词、作曲、年份、语言、经文、年代，构建时盖在目录上（网站和 /app/catalog.json 都用这份）。
// 数据 data/revisions.json（harvest/revisions.py 部署前拉，只算账号满 3 天、放宽过或管理员写的，D-309）；快慢 / 主题 / 场景 / 风格见 tempo.ts、style.ts。
// 原 D-281 的 data/song-fixes.json（人工采纳）已停用，一直是空的。
export { ERAS, eraOf, type Era } from './era';
import { eraOf, type Era } from './era';
import { applySongRevisions, adminEditsOf } from './revisions';
import { HAS_REVISIONS, REVISIONS, SONG_REVS } from './revisions-data';
let yearFixed = new Set<string>(); // 用户改过的年份（D-303），算年代时优先用
{
  const r = applySongRevisions(SONG_REVS, songs);
  yearFixed = r.year;
  for (const s of songs) if (r.scripture.has(s.id)) s.books = sortBooks(uniq(s.scripture.map(parseChineseRef).filter(Boolean) as string[]));
}

// 歌曲年代（D-294）：data/song-years.json（harvest/song_years.py 按 MusicBrainz 首发年核对后写，手工更正 src=manual）；
// 用户改过的年份（D-303 修订）最优先，直接改了年代就用年代；评鉴过的歌（t…）的 year 来自出版资料（写成 / 首版年），也算。YouTube 上传年份（yt-…）和别的 year 不算。
{
  const ys = readJson('data/song-years.json', { years: {} }).years as Record<string, { year: number }>;
  for (const s of songs) {
    const y = yearFixed.has(s.id) ? parseInt(s.year) : ys[s.id]?.year ?? ys[songAlias.get(s.id) ?? '']?.year ?? (/^t\d/.test(s.id) ? parseInt(s.year) : undefined);
    const e = eraOf(y);
    if (e) s.era = e;
    const er = SONG_REVS.get(s.id)?.get('era');   // 直接改了年代（D-303）就以它为准
    if (typeof er === 'string') s.era = er as Era;
  }
}

// 管理员改动（D-299）：改歌名 / 专辑名 / 音乐人名、整张专辑 / 整个音乐人下架。harvest/admin_edits.py 部署前从库里拉到 data/admin-edits.json。
// 改了名的音乐人记进 artistRenamed（旧页面跳新名）；资料（artist-profiles）还按旧名存，list-view 用 artistProfileName 找回去。
export const artistProfileName = new Map<string, string>();
{
  // D-303 起改名 / 下架记在修订里；没拉过修订（本机）才退回旧的 admin-edits.json
  const edits = HAS_REVISIONS ? adminEditsOf(REVISIONS) : readJson('data/admin-edits.json', { edits: [] }).edits as AdminEdit[];
  const { songs: kept, renamed } = applyAdminEdits(edits, songs);
  if (kept.length !== songs.length) { const k = new Set(kept); for (let i = songs.length - 1; i >= 0; i--) if (!k.has(songs[i])) songs.splice(i, 1); }
  for (const [old, now] of renamed) { artistRenamed.set(old, now); artistProfileName.set(now, old); }
}

export const getSong = (id: string) => songs.find((s) => s.id === id);

// 不放原网站 / 官方链接，给用户自己搜（D-37）；只搜歌词，中文、英文分开（D-39）
const SEARCH = { google: 'https://www.google.com/search?q=', baidu: 'https://www.baidu.com/s?wd=' };
export type Engine = keyof typeof SEARCH;
const searchUrl = (q: string, engine: Engine) => SEARCH[engine] + encodeURIComponent(q.replace(/\s+/g, ' ').trim());
const HAS_CJK = /[\u3400-\u9fff]/;
const isEnglish = (t: string) => /[A-Za-z]{2,}/.test(t) && !HAS_CJK.test(t);
/** 中文歌名（没有中文名的英文歌返回空） */
export const zhTitle = (s: Song) => (HAS_CJK.test(s.title) ? s.title : '');
/** 英文歌名：歌名本身是英文，或括号里 / 原名是英文；没有就返回空 */
export const enTitle = (s: Song) =>
  [s.title, s.originalTitle, ...s.altTitle.split(' / ')].map((x) => x.trim()).find(isEnglish) ?? '';
export const zhLyricsUrl = (s: Song, engine: Engine) => searchUrl(`${zhTitle(s)} ${s.artist} 歌词`, engine);
export const enLyricsUrl = (s: Song, engine: Engine) =>
  searchUrl(`"${enTitle(s)}" ${isEnglish(s.artist) ? s.artist : ''} lyrics`, engine);

// ---- 分类 ----
function countBy(keys: (s: Song) => string[]) {
  const m = new Map<string, Song[]>();
  for (const s of songs) for (const k of uniq(keys(s))) if (k) (m.get(k) ?? m.set(k, []).get(k)!).push(s);
  return m;
}
export const byTopic = countBy((s) => s.topics);
export const byArtist = countBy((s) => [s.artist, ...(s.performers ?? []).map((p) => p.artist)]); // 合并进来的演唱版本也算那位音乐人的歌（D-151）
export const byBook = countBy((s) => s.books);

const byWork = countBy((s) => (s.work && workKey(s.work) ? [workKey(s.work)] : []));
/** 英中对照：同一首英文原歌的另一种语言版本（中文歌 → 英文原歌的演唱版；英文歌 → 中文版） */
export const pairedSongs = (s: Song) => (s.work && workKey(s.work) ? (byWork.get(workKey(s.work)) ?? []).filter((x) => x.lang !== s.lang) : []);

/** 同名不同版本（D-457：每家唱的都是自己一条，歌名一样——不分大小写、标点，去括号——的互相列出来，三端同一规则） */
const titleKey = (t: string) => t.replace(/\s*[(\[（【][^)\]）】]*[)\]）】]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/[妳祢袮禰]/g, '你').replace(/祂/g, '他');
const byTitle = countBy((s) => [titleKey(s.title)]);
export function otherVersions(s: Song) {
  return (byTitle.get(titleKey(s.title)) ?? []).filter((x) => x.id !== s.id)
    .sort((a, b) => Number(a.lang !== s.lang) - Number(b.lang !== s.lang) || a.artist.localeCompare(b.artist));
}

// 网址不带中文（D-54）：有英文名用英文名（/topic/grace、/artist/phil-wickham），没有就用名字算出的 6 位短码
const hash6 = (x: string) => { let h = 2166136261; for (const c of x) h = Math.imul(h ^ c.codePointAt(0)!, 16777619) >>> 0; return h.toString(36).padStart(6, '0').slice(-6); };
const asciiSlug = (x: string) => x.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
function slugMap(names: Iterable<string>, en: (zh: string) => string) {
  const m = new Map<string, string>(), used = new Set<string>();
  for (const n of [...names].sort()) {
    let s = asciiSlug(en(n));
    if (s && used.has(s)) { let i = 2; while (used.has(`${s}-${i}`)) i++; s = `${s}-${i}`; } // 英文名撞了加 -2（D-210）
    if (!s) s = hash6(n);
    while (used.has(s)) s = hash6(s + n);
    used.add(s); m.set(n, s);
  }
  return m;
}
export const topicSlug = slugMap(byTopic.keys(), topicEn);
export const artistSlug = slugMap(byArtist.keys(), artistEn);
export const topicUrl = (t: string) => `/topic/${topicSlug.get(t) ?? topicSlug.get(topicRenamed.get(t) ?? '') ?? hash6(t)}`;
export const artistUrl = (a: string) => `/artist/${artistSlug.get(a) ?? artistSlug.get(artistRenamed.get(a) ?? '') ?? hash6(a)}`;
// 专辑页 /album/<短码>/（D-67 → D-420 在 SSR 结构上重做）：同安卓，专辑按名字归（不分音乐人）；纯英文名用名字（/album/way-maker），中文用 6 位短码。
// 只有一首歌的专辑不出页（同安卓：一首的不能点），albumUrl 返回 ''
export const ALBUM_MIN = 2;
export const byAlbum = countBy((s) => s.albums);
export const albumSlug = slugMap([...byAlbum].filter(([, l]) => l.length >= ALBUM_MIN).map(([a]) => a), (a) => (/^[\x20-\x7e]+$/.test(a) ? a : ''));
export const albumUrl = (a: string) => { const s = albumSlug.get(a); return s ? `/album/${s}` : ''; };
// 系列（D-418，harvest/series.py → data/series.json）：/series/<id>/；albums 按卷序
import seriesData from '../../../data/series.json';
export interface Series { id: string; name: string; en?: string; group: string; albums: string[] }
export const SERIES_GROUPS = seriesData.groups;
export const SERIES = seriesData.series as Series[];
export const seriesOfAlbum = new Map<string, Series>();
for (const x of SERIES) for (const a of x.albums) if (!seriesOfAlbum.has(a)) seriesOfAlbum.set(a, x);
/** 系列里的歌：按卷序、卷内按收录顺序，去重 */
export const seriesSongs = (x: Series) => [...new Set(x.albums.flatMap((a) => byAlbum.get(a) ?? []))];
export const seriesUrl = (x: Series) => `/series/${x.id}`;
/** 合并掉的旧音乐人页网址 → 规范名的网址段（D-157）：旧写法当时可能拿到的两种网址（英文名 / 6 位短码），没被现有音乐人占用的都跳 */
export const artistSlugAlias = new Map<string, string>();
/** 旧分类页网址 → 现在的（D-210）：data/slug-history.json 记着每个名字用过的网址段（原来没英文名时是 6 位短码），换了的 301 过去 */
export const topicSlugAlias = new Map<string, string>();
{
  const hist = readJson('data/slug-history.json', {}) as { topic?: Record<string, string[]>; artist?: Record<string, string[]> };
  for (const [h, cur, out] of [[hist.topic, topicSlug, topicSlugAlias], [hist.artist, artistSlug, artistSlugAlias]] as const) {
    const taken = new Set(cur.values());
    for (const [name, olds] of Object.entries(h ?? {})) {
      const to = cur.get(name) ?? cur.get((cur === topicSlug ? topicRenamed : artistRenamed).get(name) ?? '');
      if (to) for (const o of olds) if (o !== to && !taken.has(o) && !out.has(o)) out.set(o, to);
    }
  }
}
{
  const taken = new Set(artistSlug.values());
  for (const [old, canon] of artistRenamed) {
    const to = artistSlug.get(canon);
    if (!to) continue;
    for (const s of [asciiSlug(artistEn(old)), hash6(old)]) if (s && !taken.has(s) && !artistSlugAlias.has(s)) artistSlugAlias.set(s, to);
  }
}
export const bookUrl = (c: string) => `/book/${c}`;
