// mcp.ts 拆出：常量、类型、缓存状态、工具目录（纯搬移）
import { getCommunitySongsByIdsD1, listActiveCommunitySongsD1 } from './community-d1.ts';
import { computePopularPlaysD1, computeVoteTotalsD1 } from './db-gateway.ts';
import { verifyActiveSession } from './jwt.ts';
import {
  __resetPackCacheForTests,
  buildPromptMessages,
  loadSongDetailFromPack,
  MCP_PROMPTS,
  MCP_RESOURCE_TEMPLATES,
  MCP_RESOURCES,
  RUBRIC_MARKDOWN,
  SCENARIOS_MARKDOWN,
  type SongDetailShardPayload,
} from './mcp-pack.ts';
import { __resetMcpTokenTablesForTests, recordAnonymousGap, verifyMcpCallerAuth } from './mcp-tokens.ts';
import { type ActiveSessionAuth, CORS_HEADERS, jsonResponse, type SyncEnv } from './types.ts';

export const MCP_PROTOCOL = '2025-06-18';
export const SERVER_VERSION = '2.3.0';

export const LANG_ZH = 0;
export const LANG_EN = 1;
export const LANG_KO = 2;
export const LANG_JA = 3;
export const FLAG_TEMPO_FAST = 1 << 2;
export const FLAG_TEMPO_SLOW = 1 << 3;
export const FLAG_HAS_EVAL = 1 << 4;
export const FLAG_IS_BETHEL = 1 << 5;

export interface HotIndexCompact {
  generatedAt?: string;
  dicts?: {
    artists?: string[];
    artistsEn?: string[];
    themes?: Array<{ code: string; zh: string; en: string }>;
    books?: Array<{ code: string; zh: string; en: string }>;
  };
  rows?: Array<[string, string, string, number, number, number, string, string, number, number[], number[], string]>;
}

export interface FormattedMcpSong {
  id: string;
  title: string;
  titleEn?: string;
  artist: string;
  artistEn?: string;
  score: number | null;
  lang: 'zh' | 'en' | 'ko' | 'ja';
  tempo: 'fast' | 'slow' | 'medium';
  hasEval: boolean;
  isBethel: boolean;
  hasAudio: boolean;
  youtubeId?: string;
  themes: string[];
  books: string[];
  url: string;
  markdownUrl: string;
}

export interface McpProposalRow {
  proposal_id: string;
  user_id: string;
  idempotency_key: string;
  kind: string;
  title: string;
  song_ids_json: string;
  notes: string;
  source: string;
  status: 'pending' | 'confirmed' | 'rejected';
  created_at: number;
  decided_at: number | null;
}

let cachedHotIndex: { data: HotIndexCompact; loadedAt: number } | null = null;
const HOT_INDEX_TTL_MS = 10 * 60 * 1000;
let inboxTableEnsured = false;

export function __resetMcpCacheForTests(): void {
  cachedHotIndex = null;
  inboxTableEnsured = false;
  __resetPackCacheForTests();
  __resetMcpTokenTablesForTests();
}

export async function ensureMcpProposalsTable(env: SyncEnv): Promise<void> {
  if (inboxTableEnsured || !env.DB) return;
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS tovcore_mcp_proposals (
        proposal_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'worship_setlist',
        title TEXT NOT NULL,
        song_ids_json TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'remote-mcp',
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        decided_at INTEGER
      )`,
    ).run();
    inboxTableEnsured = true;
  } catch {
    // Allow mock D1 in unit tests to continue smoothly
  }
}

export function rpcOk(id: unknown, result: unknown) {
  return { jsonrpc: '2.0', id, result };
}

export function rpcErr(id: unknown, code: number, message: string, data?: unknown) {
  return { jsonrpc: '2.0', id, error: data === undefined ? { code, message } : { code, message, data } };
}

export function toolResult(payload: Record<string, unknown>, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
    isError,
  };
}

export interface McpToolDef {
  name: string;
  tier: 0 | 1;
  domain: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean };
}

export const MCP_TOOLS: McpToolDef[] = [
  {
    name: 'get_system_manifest',
    tier: 0,
    domain: 'meta',
    description:
      'Return TovCore capability domains, theological scoring rules (0-10 & D-428 Bethel guard), 5 core scenarios, and tool index.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'search_songs',
    tier: 0,
    domain: 'catalog',
    description:
      'Search worship songs by keyword, artist, language (zh/en/ko/ja), minimum theological score, tempo, or negative exclusions.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Title, English title, artist, or theme keyword' },
        lang: { type: 'string', enum: ['zh', 'en', 'ko', 'ja'], description: 'Optional language filter' },
        minScore: { type: 'number', description: 'Minimum theological score (0..10), e.g. 8.0' },
        tempo: { type: 'string', enum: ['fast', 'slow'], description: 'Optional tempo filter' },
        includeBethel: { type: 'boolean', description: 'Defaults to false (D-428 guard)' },
        excludeIds: { type: 'array', items: { type: 'string' }, description: 'Song IDs to exclude' },
        excludeKeywords: { type: 'array', items: { type: 'string' }, description: 'Negative constraint keywords/artists to exclude' },
        limit: { type: 'number', description: 'Max results (1..30, default 10)' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'search_by_scripture',
    tier: 0,
    domain: 'catalog',
    description:
      'Find worship songs anchored to a Bible book or scripture theme (e.g. 诗篇, Psalms, 罗马书, Romans, 约翰福音, 十字架).',
    inputSchema: {
      type: 'object',
      properties: {
        scripture: { type: 'string', description: 'Bible book name (Chinese or English) or scripture reference' },
        lang: { type: 'string', enum: ['zh', 'en', 'ko', 'ja'], description: 'Optional language filter' },
        minScore: { type: 'number', description: 'Minimum theological score (default 7.5)' },
        limit: { type: 'number', description: 'Max results (1..30, default 10)' },
      },
      required: ['scripture'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'get_song_detail',
    tier: 0,
    domain: 'catalog',
    description:
      'Get full song profile including R2 TOVPACK2 theological evaluation (summary, B/F/C/R scores, reasons, hits, focus Q&A, scripture refs), metadata, and canonical/Markdown URLs.',
    inputSchema: {
      type: 'object',
      properties: {
        songId: { type: 'string', description: 'Song ID (e.g. t01, 20105, en-3c3cd582)' },
      },
      required: ['songId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'list_popular_songs',
    tier: 0,
    domain: 'insights',
    description: 'List popular worship songs and community vote totals from D1, enriched with title/artist/score.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max items (1..50, default 15)' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'plan_worship_setlist',
    tier: 0,
    domain: 'worship',
    description:
      'Generate a deterministic worship setlist (opening fast -> proclamation -> response slow) honoring theological score, scripture, D-428 rules, and negativeConstraints.',
    inputSchema: {
      type: 'object',
      properties: {
        theme: { type: 'string', description: 'Optional worship theme keyword (e.g. 十字架, 恩典, 复兴)' },
        scripture: { type: 'string', description: 'Optional Bible book/reference (e.g. 诗篇, 罗马书, Psalms)' },
        lang: { type: 'string', enum: ['zh', 'en', 'ko', 'ja'], description: 'Preferred language (default zh)' },
        count: { type: 'number', description: 'Number of songs (2..8, default 4)' },
        minScore: { type: 'number', description: 'Minimum theological score (default 8.0)' },
        tempoPreference: { type: 'string', enum: ['balanced', 'fast', 'slow'], description: 'Overall tempo preference' },
        excludeSongIds: { type: 'array', items: { type: 'string' }, description: 'Song IDs to exclude' },
        negativeConstraints: {
          type: 'array',
          items: { type: 'string' },
          description: 'Hard negative constraints from user corrections (artists, titles, styles, or keywords to avoid)',
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'audit_setlist',
    tier: 0,
    domain: 'worship',
    description:
      'Batch theological & tempo audit for 1-20 candidate songs (IDs or titles). Flags scores below threshold, D-428 Bethel hits, tempo balance, and suggests safer replacements.',
    inputSchema: {
      type: 'object',
      properties: {
        songs: {
          type: 'array',
          items: { type: 'string' },
          description: 'Ordered list of song IDs or song titles to audit (1..20)',
        },
        minScore: { type: 'number', description: 'Recommended congregational floor (default 8.0)' },
      },
      required: ['songs'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'find_similar_songs',
    tier: 0,
    domain: 'worship',
    description:
      'Find theologically solid alternative worship songs sharing theme, scripture, language, or tempo with a seed song (respecting D-428 guard).',
    inputSchema: {
      type: 'object',
      properties: {
        songId: { type: 'string', description: 'Seed song ID or title' },
        minScore: { type: 'number', description: 'Minimum theological score for alternatives (default 8.0)' },
        sameLang: { type: 'boolean', description: 'Restrict to same language (default true)' },
        limit: { type: 'number', description: 'Max results (1..15, default 5)' },
      },
      required: ['songId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'get_my_playlists',
    tier: 0,
    domain: 'personal',
    description:
      'Read the authenticated user playlists (requires Bearer JWT or Personal AI Token tvc_...) to avoid repeating recently sung songs.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max playlists to return (1..30, default 10)' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'propose_setlist_save',
    tier: 1,
    domain: 'worship',
    description:
      'Stage a new worship setlist proposal card for 1-tap owner confirmation inside TovCore (persisted to owner inbox if authenticated; never mutates playlists directly).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Setlist title (e.g. 主日敬拜 2026-11-29)' },
        songIds: { type: 'array', items: { type: 'string' }, description: 'Ordered list of song IDs (1..30)' },
        mode: { type: 'string', enum: ['lyrics', 'video'], description: 'Group playback mode: lyrics = big lyrics + small video window; video = 看视频模式 YouTube full-screen main picture + lyrics lower-third (toggle side/off), for groups without live musicians.' },
        repeat: { type: 'string', enum: ['off', 'one', 'all'], description: 'Repeat: off / one （单曲循环） / all （整单循环）. Per-song repeat also accepted in songs[]: number = extra plays, "loop" = loop that song.' },
        shuffle: { type: 'boolean', description: 'Random playback order in group mode.' },
        idempotency_key: { type: 'string', description: 'Stable key per user intent' },
        notes: { type: 'string', description: 'Optional worship leader notes' },
      },
      required: ['title', 'songIds', 'idempotency_key'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'propose_playlist_patch',
    tier: 1,
    domain: 'worship',
    description:
      'Stage a proposal to update/replace songs in an existing user playlist (two-phase confirmation; never mutates directly).',
    inputSchema: {
      type: 'object',
      properties: {
        playlistId: { type: 'string', description: 'Target playlist ID from get_my_playlists' },
        title: { type: 'string', description: 'Updated playlist title' },
        songIds: { type: 'array', items: { type: 'string' }, description: 'Proposed full ordered song IDs (1..30)' },
        idempotency_key: { type: 'string', description: 'Stable key per user intent' },
        reason: { type: 'string', description: 'Brief explanation of replacements/changes' },
      },
      required: ['playlistId', 'title', 'songIds', 'idempotency_key'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'propose_live_queue',
    tier: 1,
    domain: 'worship',
    description:
      'Stage a Group Live / TV Cast worship queue proposal so the worship leader can tap once in TovCore to launch live projection or group sync.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Live worship session title' },
        songIds: { type: 'array', items: { type: 'string' }, description: 'Ordered song IDs for projection/live queue (1..20)' },
        idempotency_key: { type: 'string', description: 'Stable key per session' },
        notes: { type: 'string', description: 'Optional leader cues (transitions, scripture reading)' },
      },
      required: ['title', 'songIds', 'idempotency_key'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'create_worship_slides',
    tier: 1,
    domain: 'worship',
    description:
      'Create worship projection slides from an ordered setlist (songIds from plan_worship_setlist/search). Returns a PPTX download URL, a web projector URL for TV/projector, and a per-song slide manifest. Projector backgrounds come from a big-motion effect library (27 effects + pure-black, numbered E01-E29 with E15 tunnel retired as too dizzy — specifying E15 auto-maps to E07 geometric; users may refer to effects by code, e.g. E16 prism; aurora family E05/E20-E24 and painted-stroke family E18/E25-E29 included); auto matches effect+color to each song tempo/mood and adjacent songs always differ. Show the user the effect library page https://tovcore.com/slides/effects/ to preview/pick an effect (tap a card for fullscreen). Lyrics come only from TovCore PPT-lyrics data (seed-generated from the most-supported lyrics when missing, marked in source); never pass lyrics yourself. Songs without usable lyrics are listed in missing and skipped. Decks expire in 30 days; anonymous rate limit is stricter than with a tvc_ token. GROUP WORSHIP MODE （小组诗歌）: attach a playback source per song — songs:[{id, youtubeUrl}] for official YouTube embed, or {id, audioUrl} with an 爱赞美 audio direct link (play.izanm.org/song/p/<id>.mp3 / play.j53.net) or an 爱赞美 page link (server resolves the direct link, unresolved ones return sourceWarnings for manual fill); or songIds + sources:[{songId, youtubeUrl, audioUrl}]. Link-only entries {title, youtubeUrl} also work (title slide + playback, no lyrics). The projectorUrl then shows big lyrics + playback controls (play/pause, prev/next song, progress, YouTube/爱赞美 source switch; manual lyric paging, optional rough progress-aligned auto-paging). Links are played only, never downloaded or re-hosted. VIDEO-WATCH MODE （看视频模式， for small groups without live musicians): pass mode=video — YouTube video becomes the main full-screen picture with lyrics as lower-third overlay (toggle lower/side/off in projector); repeat off/one/all for single-song loop / whole-setlist loop, shuffle:true for random order, and per-song repeat (number = extra plays, loop = loop that song). Builder page: https://tovcore.com/group-worship/. PRE-SERVICE HOME （聚会前首页， default ON): projector opens on a standalone home screen — rotating scripture golden verses in a centered card (25s fade, stays until leader presses arrow/space or clicks) with quiet-preparation / phone-silence reminders rotating in a bottom bar; welcome optional. It is NOT part of the song slide sequence; song slides have a 回首页 (back-to-home) button for breaks/ending. Control via prePages: false = none (straight to songs), [verses,quiet,phone,welcome] array = only those, or object {verses,quiet,phone,welcome,order}. Home is projector-only, not in PPTX, and totalSlides counts song slides only.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Deck title (e.g. 主日敬拜 2026-12-28), default 主日敬拜投影片' },
        songIds: { type: 'array', items: { type: 'string' }, description: 'Ordered song IDs (1..20), e.g. from plan_worship_setlist songs[].id' },
        songs: {
          type: 'array',
          items: { type: 'object' },
          description: 'Alternative to songIds: objects with id, optionally youtubeUrl (YouTube video link, official embed) and/or audioUrl （爱赞美 direct mp3 link play.izanm.org/song/p/<id>.mp3 or 爱赞美 page link to resolve) for group-worship playback; link-only {title, youtubeUrl|audioUrl} entries allowed (no lyrics). Never include lyrics.',
        },
        sources: {
          type: 'array',
          items: { type: 'object' },
          description: 'Group-worship playback sources aligned with songIds: [{songId, youtubeUrl, audioUrl}] (either or both; both = switchable in projector).',
        },
        lang: { type: 'string', enum: ['zh', 'zh-Hans', 'zh-Hant', 'en', 'ko', 'ja'], description: 'Preferred lyrics language (default zh)' },
        theme: { type: 'string', enum: ['auto', 'E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E07', 'E08', 'E09', 'E10', 'E11', 'E12', 'E13', 'E14', 'E15', 'E16', 'E17', 'E18', 'E19', 'E20', 'E21', 'E22', 'E23', 'E24', 'E25', 'E26', 'E27', 'E28', 'E29', 'stardust', 'beams', 'water', 'embers', 'aurora', 'neon', 'geometric', 'stained-glass', 'bokeh', 'ink-flow', 'waterfall', 'cross-light', 'candle', 'dawn-clouds', 'tunnel', 'prism', 'golden-wave', 'painted', 'pure-black', 'aurora-emerald', 'aurora-violet', 'aurora-dawn', 'aurora-deepsea', 'aurora-falls', 'watercolor', 'impasto', 'ink-wash', 'sunset-painted', 'ocean-painted', 'deep-blue', 'warm-gold', 'ink-green', 'dark-red', 'dark', 'light'], description: 'Big-motion animated background effect library (North-American LED-wall style, each effect a clearly different motion+color): E01 stardust 星尘深空 (slow, nebula+stars) / E02 beams 光束扫射 (fast, swinging gold light beams) / E03 water 水波荡漾 (slow, flowing waves) / E04 embers 余烬上升 (medium, rising sparks) / E05 aurora 极光光带 (slow, aurora curtains) / E06 neon 霓虹抽象 (fast, electric blue/magenta blobs+light trails) / E07 geometric 几何多边形 (fast, rotating gold/blue polygons) / E08 stained-glass 彩绘玻璃光 (medium, stained-glass panes) / E09 bokeh 大光斑 (slow, giant soft light orbs) / E10 ink-flow 墨流 (slow, ink clouds) / E11 waterfall 瀑布光 (medium, falling light curtains) / E12 cross-light 十字光 (slow, glowing cross, communion) / E13 candle 烛光 (slow, candle glow, prayer) / E14 dawn-clouds 云海晨光 (slow, dawn clouds) / E15 tunnel 几何隧道 (RETIRED 太晃, auto-maps to E07 geometric) / E16 prism 棱镜光 (fast, prism rainbow bands) / E17 golden-wave 金波 (medium, golden waves) / E18 painted 彩绘笔触 (medium, painted brush strokes) / E19 pure-black 纯黑极简 (scripture/closing) / E20 aurora-emerald 翠绿极光 (slow) / E21 aurora-violet 紫罗兰极光 (slow) / E22 aurora-dawn 晨曦极光 (slow) / E23 aurora-deepsea 深海极光 (slow) / E24 aurora-falls 极光瀑布 (slow) / E25 watercolor 水彩晕染 (slow) / E26 impasto 油画厚涂 (medium) / E27 ink-wash 泼墨山水 (slow) / E28 sunset-painted 晚霞笔触 (medium) / E29 ocean-painted 海洋笔触 (medium). Chinese names and effect codes E01-E29 accepted (e.g. effect E16 = prism; lowercase/number also work). Default auto picks per song tempo/mood (fast→neon/beams/geometric, medium→geometric/embers/stained-glass, slow→stardust/water/aurora, 十字架→embers, 圣餐→cross-light, 祷告→candle, 晨祷→dawn-clouds, 浇灌→waterfall, 平安→water, 荣耀/喜乐→beams; scripture/title/closing pure-black) and adjacent songs always get a different effect+color. Legacy deep-blue/warm-gold/ink-green/dark-red/dark/light still accepted and mapped into the library.' },
        effect: { type: 'string', enum: ['auto', 'E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E07', 'E08', 'E09', 'E10', 'E11', 'E12', 'E13', 'E14', 'E15', 'E16', 'E17', 'E18', 'E19', 'E20', 'E21', 'E22', 'E23', 'E24', 'E25', 'E26', 'E27', 'E28', 'E29', 'stardust', 'beams', 'water', 'embers', 'aurora', 'neon', 'geometric', 'stained-glass', 'bokeh', 'ink-flow', 'waterfall', 'cross-light', 'candle', 'dawn-clouds', 'tunnel', 'prism', 'golden-wave', 'painted', 'pure-black', 'aurora-emerald', 'aurora-violet', 'aurora-dawn', 'aurora-deepsea', 'aurora-falls', 'watercolor', 'impasto', 'ink-wash', 'sunset-painted', 'ocean-painted', 'deep-blue', 'warm-gold', 'ink-green', 'dark-red', 'dark', 'light'], description: 'Alias of theme (takes precedence when both given). Same effect library: E01 stardust 星尘深空 / E02 beams 光束扫射 / E03 water 水波荡漾 / E04 embers 余烬上升 / E05 aurora 极光光带 / E06 neon 霓虹抽象 / E07 geometric 几何多边形 / E08 stained-glass 彩绘玻璃光 / E09 bokeh 大光斑 / E10 ink-flow 墨流 / E11 waterfall 瀑布光 / E12 cross-light 十字光 / E13 candle 烛光 / E14 dawn-clouds 云海晨光 / E15 tunnel 几何隧道 (retired→E07) / E16 prism 棱镜光 / E17 golden-wave 金波 / E18 painted 彩绘笔触 / E19 pure-black 纯黑极简 / E20 aurora-emerald 翠绿极光 / E21 aurora-violet 紫罗兰极光 / E22 aurora-dawn 晨曦极光 / E23 aurora-deepsea 深海极光 / E24 aurora-falls 极光瀑布 / E25 watercolor 水彩晕染 / E26 impasto 油画厚涂 / E27 ink-wash 泼墨山水 / E28 sunset-painted 晚霞笔触 / E29 ocean-painted 海洋笔触 / auto.' },
        scripture: {
          type: 'object',
          properties: {
            reference: { type: 'string', description: 'Scripture reference shown on title/scripture slides (e.g. 罗马书 8:28)' },
            text: { type: 'string', description: 'Optional scripture text, one line per row (max 1000 chars)' },
          },
          additionalProperties: false,
          description: 'Optional scripture title/text slides before the songs',
        },
        closingText: { type: 'string', description: 'Optional closing slide text (e.g. 祝福/散会词, max 200 chars)' },
        prePages: { description: 'Pre-service HOME screen （聚会前首页， standalone, not in song sequence), default verses+quiet+phone on, welcome off. false=none (straight to songs); array e.g. ["verses","welcome"] only those; object {verses,quiet,phone,welcome,order} toggles. Verses rotate every 25s until leader presses arrow/space or clicks; back-to-home button in song slides.' },
        idempotency_key: { type: 'string', description: 'Stable key per user intent; same key returns the same deck instead of creating a new one' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'list_my_proposals',
    tier: 0,
    domain: 'personal',
    description: 'List pending/recent proposals in the authenticated user inbox (requires Bearer JWT or Personal AI Token tvc_...).',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['pending', 'confirmed', 'rejected', 'all'], description: 'Filter by status (default pending)' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
];


export async function loadHotIndex(env: SyncEnv): Promise<HotIndexCompact | null> {
  if (cachedHotIndex && Date.now() - cachedHotIndex.loadedAt < HOT_INDEX_TTL_MS) {
    return cachedHotIndex.data;
  }
  if (!env.MEDIA) return null;
  for (const key of ['v2/corpus/hot-index.json', 'corpus/catalog-delta.json']) {
    try {
      const obj = await env.MEDIA.get(key);
      if (!obj) continue;
      const buf = await obj.arrayBuffer();
      const text = new TextDecoder().decode(buf);
      const parsed = JSON.parse(text) as HotIndexCompact;
      if (Array.isArray(parsed.rows)) {
        cachedHotIndex = { data: parsed, loadedAt: Date.now() };
        return parsed;
      }
    } catch {
      // fall through to next key
    }
  }
  return null;
}
