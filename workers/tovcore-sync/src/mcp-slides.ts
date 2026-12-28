/**
 * MCP 投影片（D-543）：create_worship_slides —— TovCore 开放中间层的成品出口。
 * AI 排好歌单后调用，拿到 PPTX 下载链接 + 网页投屏链接 + 清单。
 * 歌词只从 TovCore 数据取（PPT 版 tovcore_ppt_revs 优先，缺了用支持最多的歌词种子生成），
 * 绝不接受 AI 传入歌词。deck 存 D1，不可猜 ID，30 天过期，匿名限流更严。
 * 分屏规则与 web/src/scripts/lyrics.ts / sections.ts 同一套（workers 不能引 web，故留一份，
 * 改规则时三处同步：lyrics.ts、sections.ts、本文件）。
 */
import { getCommunitySongsByIdsD1 } from './community-d1.ts';
import { loadHotIndex, toolResult } from './mcp-catalog.ts';
import { formatHotRow } from './mcp-songs.ts';
import { buildPptx, type PptxSlide } from './pptx.ts';
import { SLIDE_EFFECTS, canonicalThemeId, effectNo, nextSongTheme, pickSongTheme, resolveThemeArg, retiredEffectOf, themeOf, type SlideThemeId } from './slide-themes.ts';
import { projectorHtml } from './slide-projector.ts';
import { parsePlayback, parseSongEntries, resolveGroupSource, type GroupDeckSong, type PlaybackOptions } from './group-sources.ts';
import { GOLDEN_VERSES, parsePrePages, separateHome, type PrePagesConfig } from './pre-pages.ts';
import { CORS_HEADERS, jsonResponse, randomHex, type ActiveSessionAuth, type SyncEnv } from './types.ts';

export const SLIDE_DECK_TTL_MS = 30 * 24 * 3600 * 1000;
export const SLIDE_MAX_SONGS = 20;
export const SLIDE_MAX_SLIDES = 240;
export const SLIDE_RATE_ANON_PER_HOUR = 10;
export const SLIDE_RATE_AUTH_PER_HOUR = 60;
const MAX_BODY_CHARS = 20000;
const MAX_DECK_JSON_BYTES = 512 * 1024;
// ── 分屏（同 lyrics.ts D-190/D-194）──
export const MAX_LINES = 6;
const LABEL =
  /^\s*[\[【(（]?\s*((?:前|预)?副歌|主歌|导歌|桥段|间奏|前奏|尾奏|尾声|结尾|重复|(?:pre-?)?chorus|verse|bridge|refrain|intro|outro|tag|interlude|ending|coda|후렴|절|サビ)\s*[0-9一二三四五六ⅠⅡⅢⅣ]*\s*[\]】)）]?\s*[:：]?\s*$/i;
export function splitEven<T>(lines: T[]): T[][] {
  const k = Math.ceil(lines.length / MAX_LINES);
  if (k <= 1) return [lines];
  const base = Math.floor(lines.length / k);
  const extra = lines.length % k;
  const out: T[][] = [];
  for (let i = 0, at = 0; i < k; i++) {
    const n = base + (i < extra ? 1 : 0);
    out.push(lines.slice(at, at + n));
    at += n;
  }
  return out;
}
const isChorus = (l: string | null | undefined) =>
  !!l && /副歌|chorus|refrain|후렴|サビ/i.test(l) && !/^(前|预|pre)/i.test(l);
export interface LyricStanza {
  label?: string;
  lines: string[];
  chorus: boolean;
}
/** 一段一屏、超 6 行平均切、段名不上屏（只留 chorus 标记） */
export function lyricStanzas(body: string): LyricStanza[] {
  const out: LyricStanza[] = [];
  let pending: string | undefined;
  for (const block of String(body || '').replace(/\r\n/g, '\n').split(/\n\s*\n/)) {
    const lines = block.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
    if (!lines.length) continue;
    let label = pending;
    pending = undefined;
    if (lines[0] && LABEL.test(lines[0])) {
      const l = lines.shift()!.trim().replace(/^[\[【(（]\s*|\s*[\]】)）]?\s*[:：]?$/g, '');
      if (!lines.length) {
        pending = l;
        continue;
      }
      label = l;
    }
    const chorus = isChorus(label);
    splitEven(lines).forEach((part, i) => out.push({ label: i ? undefined : label, lines: part, chorus }));
  }
  return out.filter((s) => s.lines.length);
}
// ── 版权/词曲译署名：不占一页，抽成歌名屏底部小字（2026-12-27 JOSHUA：「版权那些，就要很小，不需要专门一页」）──
const CREDIT_LINE =
  /^\s*(词曲|曲词|作词|作曲|词|曲|译词|译|翻译|编曲|主唱|演唱|原唱|制作人?|出品|版权|lyrics|music|words|written by|arranged by|ccli)\s*[^:：]{0,24}[:：]/i;
const COPYRIGHT_LINE =
  /(版权(属|所有|归)|获准使用|public domain|all rights reserved|arrangement copyright|copyright\s*(©|\(c\)|\d{4})|©\s*\d{4})/i;
export function isCreditLine(line: string): boolean {
  const l = String(line || '').trim();
  return CREDIT_LINE.test(l) || COPYRIGHT_LINE.test(l);
}
/** 把歌词段里的署名/版权行抽出来：整段都是署名的段整段抽走，混排的只抽署名行，正文不动 */
export function splitCredits(stanzas: LyricStanza[]): { stanzas: LyricStanza[]; credits: string[] } {
  const credits: string[] = [];
  const kept: LyricStanza[] = [];
  for (const z of stanzas) {
    const lines: string[] = [];
    for (const l of z.lines) {
      if (isCreditLine(l)) {
        if (!credits.includes(l.trim())) credits.push(l.trim());
      } else lines.push(l);
    }
    if (lines.length) kept.push({ ...z, lines });
  }
  return { stanzas: kept, credits };
}

// ── 种子生成（同 sections.ts seedPpt/serializePpt 的简化版：直接展开成文字）──
const CREDIT = /^\s*(词曲|作词|作曲|词|曲|编曲|lyrics|music|words|written by)\s*(\/\s*\S+\s*)?[:：]/i;
const SEC_LABEL = /^\s*[\[【(（]?\s*((?:前|预)?副歌|主歌|导歌|桥段|间奏|前奏|尾奏|尾声|结尾|重复|(?:pre-?)?chorus|verse|bridge|refrain|intro|outro|tag|interlude|ending|coda|후렴|절|サビ)\s*([0-9一二三四五六ⅠⅡⅢⅣ]*)\s*[\]】)）]?\s*[:：]?\s*$/i;

type Occ = { type: string; label: string; lines: string[] };
function typeOf(word: string): string {
  const w = word.toLowerCase();
  if (/^(前|预)副歌$|^pre-?chorus$/.test(w)) return 'prechorus';
  if (/副歌|chorus|refrain|후렴|サビ/.test(w)) return 'chorus';
  if (/主歌|导歌|verse|절/.test(w)) return 'verse';
  if (/桥段|bridge/.test(w)) return 'bridge';
  if (/尾声|结尾|尾奏|ending|outro|coda|tag/.test(w)) return 'ending';
  if (/间奏|前奏|interlude|intro/.test(w)) return 'interlude';
  return 'none';
}
const TYPE_ZH: Record<string, string> = {
  verse: '主歌', prechorus: '前副歌', chorus: '副歌', bridge: '桥段', interlude: '间奏', ending: '尾声', none: '',
};
const TYPE_EN: Record<string, string> = {
  verse: 'Verse', prechorus: 'Pre-Chorus', chorus: 'Chorus', bridge: 'Bridge', interlude: 'Interlude', ending: 'Ending', none: '',
};

/** 原始歌词 → PPT 版文字：认段名；没段名时重复段标副歌、其余主歌；副歌按演唱顺序展开 */
export function seedPptBody(lyrics: string, lang: string): string {
  const blocks = String(lyrics || '')
    .replace(/\r\n/g, '\n')
    .split(/\n[ \t]*\n/)
    .map((b) => b.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim()))
    .filter((b) => b.length);
  const occ: Occ[] = [];
  let pending: [string, string] | null = null;
  for (const b of blocks) {
    const m = b[0] ? SEC_LABEL.exec(b[0]) : null;
    if (m && b.length === 1) {
      if (pending) occ.push({ type: pending[0], label: pending[1], lines: [] });
      pending = [typeOf(m[1] ?? ''), (b[0] ?? '').trim().replace(/^[\[【(（]\s*|\s*[\]】)）]?\s*[:：]?$/g, '').trim()];
      continue;
    }
    if (m) {
      if (pending) occ.push({ type: pending[0], label: pending[1], lines: [] });
      occ.push({ type: typeOf(m[1] ?? ''), label: m[1] ?? '', lines: b.slice(1) });
    } else if (pending) {
      occ.push({ type: pending[0], label: pending[1], lines: b });
    } else {
      occ.push({ type: 'none', label: '', lines: b });
    }
    pending = null;
  }
  if (pending) occ.push({ type: pending[0], label: pending[1], lines: [] });

  let typed = occ;
  if (!occ.some((o) => o.type !== 'none')) {
    const norm = (lines: string[]) => lines.map((l) => l.trim()).join('\n');
    const count = new Map<string, number>();
    for (const o of occ) count.set(norm(o.lines), (count.get(norm(o.lines)) ?? 0) + 1);
    const multi = occ.length > 1;
    typed = occ.map((o) => ({
      ...o,
      type:
        o.lines.length && o.lines[0] && CREDIT.test(o.lines[0]) && o.lines.length <= 3
          ? 'none'
          : !multi
            ? 'verse'
            : (count.get(norm(o.lines)) ?? 0) > 1
              ? 'chorus'
              : 'verse',
    }));
  }
  // 展开：只有段名的块引用前面同名段（演唱顺序重复）；同类型多段编号
  const byLabel = new Map<string, Occ>();
  const expanded: Occ[] = [];
  for (const o of typed) {
    if (!o.lines.length) {
      const ref = byLabel.get(o.label.toLowerCase());
      if (ref) expanded.push(ref);
      continue;
    }
    if (o.label && !byLabel.has(o.label.toLowerCase())) byLabel.set(o.label.toLowerCase(), o);
    expanded.push(o);
  }
  const zh = lang.startsWith('zh');
  const names = zh ? TYPE_ZH : TYPE_EN;
  const seenContent = new Map<string, string>();
  const typeCount = new Map<string, number>();
  for (const o of expanded) {
    const key = `${o.type}\n${o.lines.join('\n')}`;
    if (!seenContent.has(key)) {
      const n = (typeCount.get(o.type) ?? 0) + 1;
      typeCount.set(o.type, n);
      seenContent.set(key, names[o.type] ? `${names[o.type]} ${n}` : '');
    }
  }
  // 只有一段的类型不带编号（同 sections.ts labels）
  const totals = new Map<string, number>();
  for (const key of seenContent.keys()) {
    const t = key.split('\n')[0] ?? '';
    totals.set(t, (totals.get(t) ?? 0) + 1);
  }
  return expanded
    .map((o) => {
      const key = `${o.type}\n${o.lines.join('\n')}`;
      let label = seenContent.get(key) || '';
      if (label && totals.get(o.type) === 1) label = names[o.type] ?? '';
      return [label, ...o.lines.map((l) => l.trim()).filter(Boolean)].filter(Boolean).join('\n');
    })
    .join('\n\n');
}

// ── deck 存储 ──
export interface DeckSlide extends PptxSlide {
  songId?: string;
  prePage?: string; // 聚会前页标记（D-545）：verses/quiet/phone/welcome，PPTX 不含
}
export interface SlideDeck {
  deckId: string;
  groupSongs?: GroupDeckSong[]; playback?: PlaybackOptions; // 小组诗歌+看视频/重复（D-544）
  prePages?: PrePagesConfig; // 聚会前页（D-545）默认金句+安静+关手机
  title: string;
  theme: string;
  slides: DeckSlide[];
  songs: Array<Record<string, unknown>>;
  missing: Array<Record<string, unknown>>;
  createdAt: number;
  expiresAt: number;
}

/**
 * 旧 deck 归一化：署名整屏抽成歌名屏 footer 小字，读取时即生效，不用重新生成。
 * 效果：auto deck（及效果库上线前的旧 deck）相邻歌曲效果+颜色必不同
 * （2026-12-27 JOSHUA：「第一个切换，例如第一首与第二首，就应该换不同的风格吧」
 * +「不同色，效果也应该非常明显的不同，才感觉是在切换歌」→ 效果库大动态）；
 * 旧五主题 id 映射到效果库（deep-blue→星尘深空等）；用户/AI 明确指定 theme/effect
 * 的 deck 尊重指定，整套同效果不强行轮换。
 */
export function normalizeDeckSlides(slides: DeckSlide[], deckTheme?: string): DeckSlide[] {
  const out: DeckSlide[] = [];
  const titleBySong = new Map<string, DeckSlide>();
  let lastTitle: DeckSlide | undefined;
  const attach = (target: DeckSlide | undefined, credits: string[]) => {
    if (!target || !credits.length) return;
    const parts = target.footer ? target.footer.split(' · ') : [];
    for (const c of credits) if (!parts.includes(c)) parts.push(c);
    target.footer = parts.join(' · ').slice(0, 400);
  };
  for (const slide of slides) {
    const copy: DeckSlide = { ...slide, lines: slide.lines ? [...slide.lines] : undefined };
    if (copy.kind === 'title') {
      lastTitle = copy;
      if (copy.songId) titleBySong.set(copy.songId, copy);
      out.push(copy);
      continue;
    }
    if (copy.kind === 'lyrics' && copy.lines?.length) {
      const { stanzas, credits } = splitCredits([{ lines: copy.lines, chorus: !!copy.chorus }]);
      const target = (copy.songId && titleBySong.get(copy.songId)) || lastTitle;
      if (credits.length) attach(target && target !== copy ? target : copy, credits);
      if (!stanzas.length) continue; // 整屏都是署名：不占一页
      copy.lines = stanzas[0]!.lines;
    }
    out.push(copy);
  }
  // 效果归一化：按歌曲分组（songId 相同 = 同一首；无 songId 的歌名屏自成一组）
  const legacy = slides.every((x) => !x.theme);
  const rotate = legacy || !deckTheme || deckTheme === 'auto';
  const prevThemes: SlideThemeId[] = [];
  let groupKey: string | undefined;
  let groupTheme: SlideThemeId | undefined;
  for (const slide of out) {
    const isSong = slide.kind === 'lyrics' || (slide.kind === 'title' && !!slide.songId);
    if (!isSong) {
      slide.theme = slide.theme ? canonicalThemeId(slide.theme) : 'pure-black';
      continue;
    }
    const key = slide.songId || `title:${slide.title || ''}`;
    if (key !== groupKey) {
      groupKey = key;
      const preferred = canonicalThemeId(slide.theme);
      groupTheme = rotate ? nextSongTheme(preferred, prevThemes) : preferred;
      prevThemes.push(groupTheme);
    }
    slide.theme = groupTheme;
  }
  return out;
}

interface DeckRow {
  deck_id: string;
  title: string;
  theme: string;
  deck_json: string;
  creator_key: string;
  user_id: string | null;
  idempotency_key: string | null;
  created_at: number;
  expires_at: number;
}

let decksTableEnsured = false;
export function __resetSlideTablesForTests(): void {
  decksTableEnsured = false;
  staticShardCache.clear();
}

export async function ensureSlideDecksTable(env: SyncEnv): Promise<void> {
  if (decksTableEnsured || !env.DB) return;
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS tovcore_mcp_slide_decks (
        deck_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        theme TEXT NOT NULL DEFAULT 'dark',
        deck_json TEXT NOT NULL,
        creator_key TEXT NOT NULL,
        user_id TEXT,
        idempotency_key TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )`,
    ).run();
    await env.DB.prepare(
      'CREATE INDEX IF NOT EXISTS idx_slide_decks_creator ON tovcore_mcp_slide_decks(creator_key, created_at DESC)',
    ).run();
    await env.DB.prepare(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_slide_decks_idem ON tovcore_mcp_slide_decks(creator_key, idempotency_key) WHERE idempotency_key IS NOT NULL',
    ).run();
    decksTableEnsured = true;
  } catch {
    // Allow mock D1 in unit tests to continue smoothly（同 proposals 表模式）
  }
}

async function loadDeckRow(env: SyncEnv, deckId: string): Promise<DeckRow | null> {
  await ensureSlideDecksTable(env);
  try {
    return await env.DB.prepare('SELECT * FROM tovcore_mcp_slide_decks WHERE deck_id = ?')
      .bind(deckId)
      .first<DeckRow>();
  } catch {
    return null;
  }
}

function deckUrls(deckId: string) {
  const base = `https://tovcore.com/api/mcp/slides/${deckId}`;
  return { projectorUrl: base, pptxUrl: `${base}.pptx`, previewUrl: `${base}.json` };
}

function deckResult(deck: SlideDeck, extra: Record<string, unknown> = {}) {
  return toolResult({
    deckId: deck.deckId,
    title: deck.title,
    theme: deck.theme,
    effect: deck.theme,
    effectLibrary: SLIDE_EFFECTS,
    ...deckUrls(deck.deckId),
    totalSlides: normalizeDeckSlides(deck.slides, deck.theme).filter((x) => !x.prePage).length, // 只算诗歌屏，首页不计
    prePages: deck.prePages ?? null,
    songs: deck.songs,
    missing: deck.missing,
    createdAt: new Date(deck.createdAt).toISOString(),
    expiresAt: new Date(deck.expiresAt).toISOString(),
    ...(deck.groupSongs?.length ? { groupMode: true, groupSongs: deck.groupSongs, ...(deck.playback ? { playback: deck.playback } : {}),
      sourceWarnings: deck.groupSongs.filter((g) => g.source.warning).map((g) => ({ songId: g.songId, title: g.title, warning: g.source.warning })) } : {}),
    nextStep: deck.groupSongs?.length
      ? '小组诗歌模式：把 projectorUrl 在电视/投影打开——先是首页经文页（金句轮换+安静/关手机提醒，prePages 可关），按方向键/空格或点击画面进歌词大字投屏 + 播放控制，诗歌页可一键回首页（播放/暂停、上一首/下一首、进度条、YouTube/爱赞美音频源切换，翻页手动为主、可选按进度粗对齐自动翻）。组长一台设备控制即可。missing 里的歌已跳过，不要自己补写歌词；sourceWarnings 里的链接没解析出直链，请用户手填 audioUrl 直链后重建。'
      : '把 pptxUrl 交给用户下载，或把 projectorUrl 在电视/投影打开投屏（先首页经文页，按方向键/空格或点击画面进诗歌，键盘方向键/点击翻页，可一键回首页）。missing 里的歌没有可用歌词，已跳过，不要自己补写歌词。',
    ...extra,
  });
}

// ── 歌词来源 ──
interface LyricCandidate {
  songId: string;
  lang: string;
  body: string;
  source: 'ppt' | 'seed-from-lyrics';
  authorName?: string;
  net: number;
  createdAt: string;
}

const LANG_PREF: Record<string, string[]> = {
  zh: ['zh-Hans', 'zh-Hant', 'zh'],
  'zh-Hans': ['zh-Hans', 'zh', 'zh-Hant'],
  'zh-Hant': ['zh-Hant', 'zh', 'zh-Hans'],
  en: ['en'],
  ko: ['ko'],
  ja: ['ja'],
};
function langRank(lang: string, pref: string[]): number {
  const i = pref.indexOf(lang);
  return i < 0 ? 50 : i;
}

// 静态歌词分片（D-475：R2 lyrics/v1/s/<shard>.json，同 web staticlyrics.ts shard()）
export function staticLyricsShard(songId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < songId.length; i++) h = Math.imul(h ^ songId.charCodeAt(i), 0x01000193) >>> 0;
  return h % 1024;
}
const staticShardCache = new Map<number, Record<string, { l?: Array<Record<string, unknown>> }>>();
async function staticLyricsOf(env: SyncEnv, songId: string): Promise<Array<Record<string, unknown>>> {
  if (!env.MEDIA) return [];
  const shard = staticLyricsShard(songId);
  let file = staticShardCache.get(shard);
  if (!file) {
    try {
      const obj = await env.MEDIA.get(`lyrics/v1/s/${shard}.json`);
      file = obj ? (JSON.parse(new TextDecoder().decode(await obj.arrayBuffer())) as typeof file) : {};
    } catch {
      file = {};
    }
    if (staticShardCache.size > 40) staticShardCache.clear();
    staticShardCache.set(shard, file ?? {});
  }
  return file?.[songId]?.l ?? [];
}

async function lyricCandidates(env: SyncEnv, songIds: string[]): Promise<Map<string, LyricCandidate[]>> {
  const bySong = new Map<string, LyricCandidate[]>();
  const push = (c: LyricCandidate) => {
    if (!c.body || c.body.length > MAX_BODY_CHARS) return;
    const arr = bySong.get(c.songId) || [];
    arr.push(c);
    bySong.set(c.songId, arr);
  };
  const placeholders = songIds.map(() => '?').join(',');
  try {
    const { results } = await env.DB.prepare(
      `SELECT song_id, lang, body, author_name, created_at FROM tovcore_ppt_revs
        WHERE song_id IN (${placeholders}) ORDER BY id DESC LIMIT 200`,
    )
      .bind(...songIds)
      .all<{ song_id: string; lang: string; body: string; author_name: string; created_at: string }>();
    const seen = new Set<string>();
    for (const r of results || []) {
      const key = `${r.song_id}\n${r.lang}`;
      if (seen.has(key)) continue; // 每种语言只取最新版（同 tovcore_ppt_current）
      seen.add(key);
      push({ songId: r.song_id, lang: r.lang, body: r.body, source: 'ppt', authorName: r.author_name, net: 0, createdAt: r.created_at });
    }
  } catch { /* 表不存在时走种子 */ }
  try {
    const { results } = await env.DB.prepare(
      `SELECT l.song_id, l.lang, l.body, l.author_name, l.created_at,
              COALESCE(SUM(v.stance), 0) AS net
         FROM tovcore_lyrics l
         LEFT JOIN tovcore_lyric_votes v ON v.lyric_id = l.id
        WHERE l.song_id IN (${placeholders}) AND l.status = 'visible'
          AND (SELECT COUNT(*) FROM tovcore_lyric_reports r WHERE r.lyric_id = l.id) < 5
        GROUP BY l.id ORDER BY net DESC, l.created_at ASC LIMIT 200`,
    )
      .bind(...songIds)
      .all<{ song_id: string; lang: string; body: string; author_name: string; created_at: string; net: number }>();
    for (const r of results || []) {
      push({ songId: r.song_id, lang: r.lang, body: r.body, source: 'seed-from-lyrics', authorName: r.author_name, net: Number(r.net) || 0, createdAt: r.created_at });
    }
  } catch { /* 同上 */ }
  for (const songId of songIds) {
    for (const l of await staticLyricsOf(env, songId)) {
      push({
        songId,
        lang: String(l.lang || 'zh-Hans'),
        body: String(l.body || ''),
        source: 'seed-from-lyrics',
        net: 0,
        createdAt: String(l.created_at || ''),
      });
    }
  }
  return bySong;
}

function pickCandidate(cands: LyricCandidate[], pref: string[]): LyricCandidate | null {
  if (!cands.length) return null;
  return [...cands].sort((a, b) => {
    const lr = langRank(a.lang, pref) - langRank(b.lang, pref);
    if (lr) return lr;
    if (a.source !== b.source) return a.source === 'ppt' ? -1 : 1;
    if (b.net !== a.net) return b.net - a.net;
    return a.createdAt < b.createdAt ? -1 : 1;
  })[0] ?? null;
}

// ── 工具主体 ──
export interface SlidesCaller {
  creatorKey: string; // user:<id> 或 ip:<hash> 或 anon:unknown
}

export async function createWorshipSlides(
  env: SyncEnv,
  args: Record<string, unknown>,
  auth: ActiveSessionAuth | null,
  caller: SlidesCaller,
) {
  const songsArg = Array.isArray(args.songs) ? args.songs : [];
  if ('lyrics' in args || 'lyricBody' in args ||
    songsArg.some((x) => x && typeof x === 'object' && ('lyrics' in (x as object) || 'lyricBody' in (x as object)))) {
    return toolResult(
      { error: { code: 'LYRICS_NOT_ACCEPTED', message: '歌词不接受 AI 传入，只从 TovCore PPT 版/歌词数据取。请只传 songIds。' } },
      true,
    );
  }
  const entries = parseSongEntries(args), songIds = entries.filter((e) => !e.linkOnly).map((e) => e.id);
  const scriptureRaw = args.scripture;
  const scripture =
    typeof scriptureRaw === 'string'
      ? { reference: scriptureRaw.trim().slice(0, 80), text: '' }
      : scriptureRaw && typeof scriptureRaw === 'object'
        ? {
            reference: String((scriptureRaw as Record<string, unknown>).reference || '').trim().slice(0, 80),
            text: String((scriptureRaw as Record<string, unknown>).text || '').trim().slice(0, 1000),
          }
        : { reference: '', text: '' };
  if (!entries.length && !scripture.reference && !scripture.text) {
    return toolResult(
      { error: { code: 'INVALID_ARGS', message: 'songIds (1..20) is required (or provide scripture). 先用 plan_worship_setlist 排歌单再传 songIds。' } },
      true,
    );
  }
  if (entries.length > SLIDE_MAX_SONGS) {
    return toolResult(
      { error: { code: 'INVALID_ARGS', message: `歌单最多 ${SLIDE_MAX_SONGS} 首，收到 ${entries.length} 首。` } },
      true,
    );
  }
  const title = String(args.title || '').trim().slice(0, 80) || '主日敬拜投影片';
  const langArg = typeof args.lang === 'string' && LANG_PREF[args.lang] ? args.lang : 'zh';
  const pref: string[] = LANG_PREF[langArg] ?? ['zh-Hans', 'zh-Hant', 'zh'];
  // effect 与 theme 同义（effect 优先）：新效果名/中文名/旧五主题/旧 dark/light 都认；auto=按歌选
  const theme = resolveThemeArg(args.effect ?? args.theme);
  const idem = String(args.idempotency_key || '').trim().slice(0, 80) || null;
  const now = Date.now();

  await ensureSlideDecksTable(env);
  if (idem) {
    try {
      const existing = await env.DB.prepare(
        'SELECT * FROM tovcore_mcp_slide_decks WHERE creator_key = ? AND idempotency_key = ?',
      )
        .bind(caller.creatorKey, idem)
        .first<DeckRow>();
      if (existing && existing.expires_at > now) {
        return deckResult(JSON.parse(existing.deck_json) as SlideDeck, { reused: true, idempotency_key: idem });
      }
      if (existing) {
        await env.DB.prepare('DELETE FROM tovcore_mcp_slide_decks WHERE deck_id = ?').bind(existing.deck_id).run();
      }
    } catch { /* 幂等查询失败不挡创建，唯一索引兜底 */ }
  }
  const rateLimit = auth ? SLIDE_RATE_AUTH_PER_HOUR : SLIDE_RATE_ANON_PER_HOUR;
  try {
    const row = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM tovcore_mcp_slide_decks WHERE creator_key = ? AND created_at > ?',
    )
      .bind(caller.creatorKey, now - 3600 * 1000)
      .first<{ n: number }>();
    if (row && Number(row.n) >= rateLimit) {
      return toolResult(
        {
          error: {
            code: 'RATE_LIMITED',
            message: auth
              ? `每小时最多生成 ${rateLimit} 份投影片，请稍后再试。`
              : `匿名每小时最多生成 ${rateLimit} 份投影片；带 Personal AI Token (tvc_...) 可提高到 ${SLIDE_RATE_AUTH_PER_HOUR} 份。`,
          },
        },
        true,
      );
    }
  } catch { /* 限流查询失败时放行（同 gap 记录的 best-effort 模式），deck 上限仍在 */ }

  // 歌曲元数据：hot index 优先，社区歌兜底
  const meta = new Map<string, { title: string; artist: string; tempo?: string; themes?: string[] }>();
  const hot = await loadHotIndex(env);
  if (hot?.rows && hot.dicts) {
    const want = new Set(songIds);
    for (const row of hot.rows) {
      if (want.has(row[0])) {
        const s = formatHotRow(row, hot.dicts);
        meta.set(row[0], { title: s.title, artist: s.artist, tempo: s.tempo, themes: s.themes });
        if (meta.size >= want.size) break;
      }
    }
  }
  const unknownIds = songIds.filter((id) => !meta.has(id));
  if (unknownIds.length) {
    try {
      for (const c of await getCommunitySongsByIdsD1(env.DB, unknownIds)) {
        meta.set(c.song_id, { title: c.title || c.song_id, artist: c.artist || '' });
      }
    } catch { /* 兜底失败按未收录处理 */ }
  }

  for (const e of entries) if (e.source.pageUrl && !e.source.audioUrl) e.source = await resolveGroupSource(e.source); // 爱赞美页面→直链，只解析不下载
  const candidates = songIds.length ? await lyricCandidates(env, songIds) : new Map();
  const quietTheme: SlideThemeId = theme === 'auto' ? 'pure-black' : theme;
  const prePages = parsePrePages(args); // 聚会前=独立首页（D-545 追加三），不进诗歌屏序；prePages:false 全关直达诗歌
  const slides: DeckSlide[] = [{ kind: 'title', title, subtitle: scripture.reference || undefined, theme: quietTheme }];
  if (scripture.text) {
    const lines = scripture.text.split('\n').map((l) => l.trim()).filter(Boolean);
    for (const part of splitEven<string>(lines.length ? lines : [scripture.text])) {
      slides.push({ kind: 'scripture', lines: part, subtitle: scripture.reference || undefined, theme: quietTheme });
    }
  }
  const songs: Array<Record<string, unknown>> = [];
  const missing: Array<Record<string, unknown>> = [];
  const prevSongThemes: SlideThemeId[] = []; // auto 相邻必换风格；指定 theme 不轮换
  const groupSongs: GroupDeckSong[] = [];
  for (const entry of entries) {
    const songId = entry.id;
    const m = meta.get(songId) || (entry.title ? { title: entry.title, artist: entry.artist || '' } : undefined);
    const cand = entry.linkOnly ? null : pickCandidate(candidates.get(songId) || [], pref);
    if (!cand && entry.source.kind === 'none') {
      missing.push({
        songId,
        title: m?.title,
        reason: m ? 'no_lyrics' : 'not_found',
        message: m ? '这首歌还没有 PPT 版歌词也没有可用歌词，已跳过' : '曲库未收录这个 songId，已跳过',
      });
      continue;
    }
    const body = cand ? (cand.source === 'ppt' ? cand.body : seedPptBody(cand.body, cand.lang)) : '';
    const { stanzas, credits } = cand ? splitCredits(lyricStanzas(body)) : { stanzas: [], credits: [] as string[] };
    if (cand && !stanzas.length && entry.source.kind === 'none') {
      missing.push({ songId, title: m?.title, reason: 'no_lyrics', message: '歌词为空，已跳过' });
      continue;
    }
    const songTitle = m?.title || songId;
    const songTheme: SlideThemeId =
      theme === 'auto'
        ? nextSongTheme(pickSongTheme({ tempo: m?.tempo, themes: m?.themes, title: songTitle }), prevSongThemes)
        : theme;
    prevSongThemes.push(songTheme);
    const firstSlide = slides.length; slides.push({
      kind: 'title',
      title: songTitle,
      subtitle: m?.artist || undefined,
      footer: credits.length ? credits.join(' · ').slice(0, 400) : undefined,
      theme: songTheme,
      songId,
    });
    for (const z of stanzas) slides.push({ kind: 'lyrics', lines: z.lines, chorus: z.chorus, theme: songTheme, songId });
    if (entry.source.kind !== 'none')
      groupSongs.push({ songId, title: songTitle, artist: m?.artist || undefined, source: entry.source, firstSlide, slideCount: stanzas.length + 1, ...(entry.repeat ? { repeat: entry.repeat } : {}) });
    songs.push({
      songId,
      title: songTitle,
      artist: m?.artist || undefined,
      lang: cand?.lang,
      source: cand?.source ?? 'link-only',
      ...(entry.source.kind !== 'none' ? { playSource: entry.source } : {}),
      ...(cand ? {} : { noLyrics: true, message: '无库内歌词：只有歌名屏+播放；要投歌词请配库内歌曲 id' }),
      authorName: cand?.authorName || undefined,
      credits: credits.length ? credits.join(' · ') : undefined,
      theme: songTheme,
      effect: songTheme,
      effectNo: effectNo(songTheme),
      effectZh: themeOf(songTheme).zh,
      pace: themeOf(songTheme).pace,
      slideCount: stanzas.length + 1,
      lyricSlides: stanzas.length,
    });
  }
  const closing = String(args.closingText || '').trim().slice(0, 200);
  if (closing) slides.push({ kind: 'text', lines: closing.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, MAX_LINES), theme: quietTheme });

  if (!songs.length && !scripture.text) {
    return toolResult(
      {
        error: { code: 'NO_SLIDE_CONTENT', message: '没有一首歌有可用歌词，未生成投影片。不要自己补写歌词；可换歌或请用户在 TovCore 补 PPT 版歌词。' },
        missing,
      },
      true,
    );
  }
  if (slides.length > SLIDE_MAX_SLIDES) {
    return toolResult(
      { error: { code: 'DECK_TOO_LARGE', message: `总屏数 ${slides.length} 超过上限 ${SLIDE_MAX_SLIDES}，请减少歌曲。` }, missing },
      true,
    );
  }
  const deck: SlideDeck = {
    deckId: `d_${randomHex(16)}`,
    title,
    theme,
    ...(groupSongs.length ? { groupSongs, ...(parsePlayback(args) ? { playback: parsePlayback(args) } : {}) } : {}),
    prePages,
    slides,
    songs,
    missing,
    createdAt: now,
    expiresAt: now + SLIDE_DECK_TTL_MS,
  };
  const deckJson = JSON.stringify(deck);
  if (new TextEncoder().encode(deckJson).length > MAX_DECK_JSON_BYTES) {
    return toolResult({ error: { code: 'DECK_TOO_LARGE', message: '投影片内容过大，请减少歌曲。' }, missing }, true);
  }
  try {
    await env.DB.prepare(
      `INSERT INTO tovcore_mcp_slide_decks
        (deck_id, title, theme, deck_json, creator_key, user_id, idempotency_key, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(deck.deckId, title, theme, deckJson, caller.creatorKey, auth?.userId ?? null, idem, now, deck.expiresAt)
      .run();
  } catch {
    // 幂等唯一索引撞车：回读已有 deck
    if (idem) {
      const existing = await env.DB.prepare(
        'SELECT * FROM tovcore_mcp_slide_decks WHERE creator_key = ? AND idempotency_key = ?',
      )
        .bind(caller.creatorKey, idem)
        .first<DeckRow>()
        .catch(() => null);
      if (existing && existing.expires_at > now) {
        return deckResult(JSON.parse(existing.deck_json) as SlideDeck, { reused: true, idempotency_key: idem });
      }
    }
    return toolResult({ error: { code: 'DECK_STORE_FAILED', message: '投影片保存失败，请稍后再试。' } }, true);
  }
  const retired = retiredEffectOf(args.effect ?? args.theme);
  return deckResult(deck, {
    ...(retired ? { effectNote: `指定效果 ${retired.from} 已撤下（太晃），已自动改用 ${effectNo(retired.to)} ${themeOf(retired.to).zh}（${retired.to}）` } : {}),
    authenticated: Boolean(auth),
    rateLimitPerHour: rateLimit,
    ...(idem ? { idempotency_key: idem } : {}),
  });
}

// ── 投屏页 / 下载路由：GET /api/mcp/slides/<id>[.pptx|.json]（投屏 HTML 在 slide-projector.ts）──
export async function handleSlidesRoute(request: Request, env: SyncEnv, subPath: string): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ error: 'method_not_allowed' }, 405);
  }
  const m = /^\/([A-Za-z0-9_-]{8,64})(\.pptx|\.json)?$/.exec(subPath);
  if (!m || !m[1]) return jsonResponse({ error: 'not_found' }, 404);
  const row = await loadDeckRow(env, m[1]);
  if (!row) return jsonResponse({ error: 'deck_not_found', message: '投影片不存在或已过期删除。' }, 404);
  if (row.expires_at <= Date.now()) {
    await env.DB.prepare('DELETE FROM tovcore_mcp_slide_decks WHERE deck_id = ?').bind(row.deck_id).run().catch(() => {});
    return jsonResponse({ error: 'deck_expired', message: '投影片已过期（30 天），请重新生成。' }, 410);
  }
  const deck = JSON.parse(row.deck_json) as SlideDeck;
  deck.slides = normalizeDeckSlides(deck.slides, deck.theme);
  const sep = separateHome(deck.slides, deck.prePages); deck.slides = sep.slides; deck.prePages = sep.prePages; // 旧 deck 剥离成首页
  for (const g of deck.groupSongs || []) { // 归一化后重算歌词屏范围
    const idx = deck.slides.findIndex((x) => x.songId === g.songId);
    if (idx >= 0) { g.firstSlide = idx; g.slideCount = deck.slides.filter((x) => x.songId === g.songId).length; }
  }
  for (const song of deck.songs) {
    if (typeof song.songId === 'string') {
      const own = deck.slides.filter((x) => x.songId === song.songId);
      song.slideCount = own.length;
      song.lyricSlides = own.filter((x) => x.kind === 'lyrics').length;
      if (own[0]?.theme) {
        // preview 反映实际分配（含旧 deck 映射+轮换）
        song.theme = own[0].theme;
        song.effect = own[0].theme;
        song.effectNo = effectNo(own[0].theme);
        song.effectZh = themeOf(own[0].theme).zh;
        song.pace = themeOf(own[0].theme).pace;
      }
    }
  }
  if (m[2] === '.json') {
    return jsonResponse({
      deckId: deck.deckId,
      title: deck.title,
      theme: deck.theme,
      effect: deck.theme,
      effectLibrary: SLIDE_EFFECTS,
      totalSlides: deck.slides.length,
      prePages: deck.prePages ?? null,
      ...(deck.groupSongs?.length ? { groupMode: true, groupSongs: deck.groupSongs, ...(deck.playback ? { playback: deck.playback } : {}) } : {}),
      songs: deck.songs,
      missing: deck.missing,
      slides: deck.slides,
      expiresAt: new Date(deck.expiresAt).toISOString(),
      ...deckUrls(deck.deckId),
    });
  }
  if (m[2] === '.pptx') {
    const bytes = buildPptx(deck.slides.filter((x) => !x.prePage), { theme: deck.theme, deckTitle: deck.title }); // 聚会前页只投屏不进 PPTX
    const fileName = `${deck.title.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'TovCore投影片'}.pptx`;
    return new Response(request.method === 'HEAD' ? null : (bytes as BodyInit), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'Content-Disposition': `attachment; filename="tovcore-slides.pptx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'Content-Length': String(bytes.length),
        'Cache-Control': 'private, max-age=3600',
        ...CORS_HEADERS,
      },
    });
  }
  return new Response(request.method === 'HEAD' ? null : projectorHtml(deck), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, max-age=300',
      ...CORS_HEADERS,
    },
  });
}
