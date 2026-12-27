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
      'Create worship projection slides from an ordered setlist (songIds from plan_worship_setlist/search). Returns a PPTX download URL, a web projector URL for TV/projector, and a per-song slide manifest. Projector backgrounds come from a big-motion effect library (18 effects: stardust/beams/water/embers/aurora/neon/geometric/stained-glass/bokeh/ink-flow/waterfall/cross-light/candle/dawn-clouds/tunnel/prism/golden-wave/painted/pure-black); auto matches effect+color to each song tempo/mood and adjacent songs always differ. Show the user the effect library page https://tovcore.com/slides/effects/ to preview/pick an effect (tap a card for fullscreen). Lyrics come only from TovCore PPT-lyrics data (seed-generated from the most-supported lyrics when missing, marked in source); never pass lyrics yourself. Songs without usable lyrics are listed in missing and skipped. Decks expire in 30 days; anonymous rate limit is stricter than with a tvc_ token.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Deck title (e.g. 主日敬拜 2026-12-28), default 主日敬拜投影片' },
        songIds: { type: 'array', items: { type: 'string' }, description: 'Ordered song IDs (1..20), e.g. from plan_worship_setlist songs[].id' },
        songs: {
          type: 'array',
          items: { type: 'object' },
          description: 'Alternative to songIds: plan_worship_setlist output songs array (objects with id)',
        },
        lang: { type: 'string', enum: ['zh', 'zh-Hans', 'zh-Hant', 'en', 'ko', 'ja'], description: 'Preferred lyrics language (default zh)' },
        theme: { type: 'string', enum: ['auto', 'stardust', 'beams', 'water', 'embers', 'aurora', 'neon', 'geometric', 'stained-glass', 'bokeh', 'ink-flow', 'waterfall', 'cross-light', 'candle', 'dawn-clouds', 'tunnel', 'prism', 'golden-wave', 'painted', 'pure-black', 'deep-blue', 'warm-gold', 'ink-green', 'dark-red', 'dark', 'light'], description: 'Big-motion animated background effect library (North-American LED-wall style, each effect a clearly different motion+color): stardust 星尘深空 (slow, nebula+stars) / beams 光束扫射 (fast, swinging gold light beams) / water 水波荡漾 (slow, flowing waves) / embers 余烬上升 (medium, rising sparks) / aurora 极光光带 (slow, aurora curtains) / neon 霓虹抽象 (fast, electric blue/magenta blobs+light trails) / geometric 几何多边形 (fast, rotating gold/blue polygons) / stained-glass 彩绘玻璃光 (medium, stained-glass panes) / bokeh 大光斑 (slow, giant soft light orbs) / ink-flow 墨流 (slow, ink clouds) / waterfall 瀑布光 (medium, falling light curtains) / cross-light 十字光 (slow, glowing cross, communion) / candle 烛光 (slow, candle glow, prayer) / dawn-clouds 云海晨光 (slow, dawn clouds) / tunnel 几何隧道 (fast, geometry tunnel) / prism 棱镜光 (fast, prism rainbow bands) / golden-wave 金波 (medium, golden waves) / painted 彩绘笔触 (medium, painted brush strokes) / pure-black 纯黑极简 (scripture/closing). Chinese names accepted. Default auto picks per song tempo/mood (fast→neon/beams/geometric, medium→geometric/embers/stained-glass, slow→stardust/water/aurora, 十字架→embers, 圣餐→cross-light, 祷告→candle, 晨祷→dawn-clouds, 浇灌→waterfall, 平安→water, 荣耀/喜乐→beams; scripture/title/closing pure-black) and adjacent songs always get a different effect+color. Legacy deep-blue/warm-gold/ink-green/dark-red/dark/light still accepted and mapped into the library.' },
        effect: { type: 'string', enum: ['auto', 'stardust', 'beams', 'water', 'embers', 'aurora', 'neon', 'geometric', 'stained-glass', 'bokeh', 'ink-flow', 'waterfall', 'cross-light', 'candle', 'dawn-clouds', 'tunnel', 'prism', 'golden-wave', 'painted', 'pure-black', 'deep-blue', 'warm-gold', 'ink-green', 'dark-red', 'dark', 'light'], description: 'Alias of theme (takes precedence when both given). Same effect library: stardust 星尘深空 / beams 光束扫射 / water 水波荡漾 / embers 余烬上升 / aurora 极光光带 / neon 霓虹抽象 / geometric 几何多边形 / stained-glass 彩绘玻璃光 / bokeh 大光斑 / ink-flow 墨流 / waterfall 瀑布光 / cross-light 十字光 / candle 烛光 / dawn-clouds 云海晨光 / tunnel 几何隧道 / prism 棱镜光 / golden-wave 金波 / painted 彩绘笔触 / pure-black 纯黑极简 / auto.' },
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
