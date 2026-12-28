/**
 * TovCore Remote MCP — TOVPACK2 R2 Detail Shard Reader, MCP Resources & MCP Prompts
 *
 * Reads full theological evaluation & metadata from R2 `v2/corpus/pack-dir.bin` +
 * `v2/corpus/tovcore-offline.pack` using the exact same FNV-1a 1024-bucket hash as V2.
 */
import type { SyncEnv } from './types.ts';

export interface SongDetailShardPayload {
  eval?: {
    score?: number;
    rubricVersion?: string;
    sub?: { B: number; F: number; C: number; R?: number; U?: number; U_codes?: string[] };
    summary?: string;
    biblicalReason?: string;
    focusReason?: string;
    clarityReason?: string;
    focusQuestions?: Record<string, string>;
    hits?: Array<{ code: string; line?: string; why: string }>;
    scriptureRefs?: string[];
    contentTags?: string[];
    en?: {
      title_en?: string;
      summary?: string;
      biblical_reason?: string;
      focus_reason?: string;
      clarity_reason?: string;
    } | null;
  };
  meta?: {
    lyricist?: string;
    composer?: string;
    year?: string;
    albums?: string[];
    publisher?: string;
    originalTitle?: string;
    translator?: string;
    lyricsExcerpt?: string;
    scripture?: string[];
  };
}

const SHARD_COUNT = 1024;
const PACK_DIR_TTL_MS = 10 * 60 * 1000;
let cachedPackDir: { offsets: Int32Array; lengths: Int32Array; loadedAt: number } | null = null;
const shardCache = new Map<number, { loadedAt: number; songs: Record<string, SongDetailShardPayload> }>();

export function __resetPackCacheForTests(): void {
  cachedPackDir = null;
  shardCache.clear();
}

export function fnv1aShard(songId: string, buckets = SHARD_COUNT): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < songId.length; i++) {
    h = Math.imul(h ^ songId.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h % buckets;
}

async function ensurePackDir(env: SyncEnv) {
  if (cachedPackDir && Date.now() - cachedPackDir.loadedAt < PACK_DIR_TTL_MS) {
    return cachedPackDir;
  }
  if (!env.MEDIA) return null;
  try {
    const dirObj = await env.MEDIA.get('v2/corpus/pack-dir.bin');
    if (!dirObj) return null;
    const buf = await dirObj.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length < 24) return null;
    const magic = String.fromCharCode(...bytes.slice(0, 8));
    if (magic !== 'TOVPACK2') return null;
    const view = new DataView(buf);
    const count = view.getInt32(8, true);
    if (bytes.length < 16 + count * 8) return null;
    const offsets = new Int32Array(count);
    const lengths = new Int32Array(count);
    for (let i = 0; i < count; i++) {
      const pos = 16 + i * 8;
      offsets[i] = view.getInt32(pos, true);
      lengths[i] = view.getInt32(pos + 4, true);
    }
    cachedPackDir = { offsets, lengths, loadedAt: Date.now() };
    return cachedPackDir;
  } catch {
    return null;
  }
}

export async function loadSongDetailFromPack(env: SyncEnv, songId: string): Promise<SongDetailShardPayload | null> {
  if (!env.MEDIA || !songId) return null;
  const bucketIdx = fnv1aShard(songId);
  const hit = shardCache.get(bucketIdx);
  if (hit && Date.now() - hit.loadedAt < PACK_DIR_TTL_MS) {
    return hit.songs[songId] ?? null;
  }

  const dir = await ensurePackDir(env);
  if (!dir || bucketIdx < 0 || bucketIdx >= dir.offsets.length) return null;
  const offset = dir.offsets[bucketIdx]!;
  const length = dir.lengths[bucketIdx]!;
  if (offset <= 0 || length <= 0) return null;

  try {
    const sliceObj = await env.MEDIA.get('v2/corpus/tovcore-offline.pack', { range: { offset, length } });
    if (!sliceObj) return null;
    let rawJsonText = '';
    if (sliceObj.body) {
      const decompressed = sliceObj.body.pipeThrough(new DecompressionStream('deflate-raw'));
      rawJsonText = await new Response(decompressed).text();
    } else {
      const ab = await sliceObj.arrayBuffer();
      const decompressed = new Blob([ab]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      rawJsonText = await new Response(decompressed).text();
    }
    const parsed = JSON.parse(rawJsonText) as { songs?: Record<string, SongDetailShardPayload> };
    const songs = parsed.songs || {};
    if (shardCache.size > 32) {
      const oldest = shardCache.keys().next().value;
      if (oldest !== undefined) shardCache.delete(oldest);
    }
    shardCache.set(bucketIdx, { loadedAt: Date.now(), songs });
    return songs[songId] ?? null;
  } catch {
    return null;
  }
}

export const MCP_RESOURCES = [
  {
    uri: 'tovcore://rubric',
    name: 'TovCore Theological Rating Standard (v3.3)',
    description: '0–10 theological scoring formula (B/F/C/Richness), D-428 Bethel guard, and congregational worship floor.',
    mimeType: 'text/markdown',
  },
  {
    uri: 'tovcore://scenarios',
    name: 'TovCore Six Core Worship AI Scenarios',
    description: 'The 6 real-world worship & devotion scenarios supported by TovCore MCP.',
    mimeType: 'text/markdown',
  },
  {
    uri: 'tovcore://themes',
    name: 'TovCore Worship Themes & Bible Books Directory',
    description: 'Controlled theme & Bible book vocabulary used across search_songs and search_by_scripture.',
    mimeType: 'application/json',
  },
];

export const MCP_RESOURCE_TEMPLATES = [
  {
    uriTemplate: 'tovcore://song/{songId}',
    name: 'Song Theological Dossier',
    description: 'Full Markdown theological evaluation, B/F/C/R breakdown, scripture refs, and canonical link for a song ID.',
    mimeType: 'text/markdown',
  },
];

export const MCP_PROMPTS = [
  {
    name: 'sunday-worship-planner',
    description: '按讲道主题或经文编排主日敬拜 4 首歌（开场快歌 → 颂赞宣信 → 回应慢歌），严格执行神学护栏并生成 1 秒确认卡片。',
    arguments: [
      { name: 'themeOrScripture', description: '讲道主题或经文（如 罗马书 8 章、十字架与恩典）', required: true },
      { name: 'lang', description: '语种（zh / en，默认 zh）', required: false },
      { name: 'count', description: '歌曲数量（2-8，默认 4）', required: false },
    ],
  },
  {
    name: 'sermon-to-songs',
    description: '根据讲道大纲与核心经文，挑出最忠于经文的回应诗歌并附上逐首神学评鉴理由。',
    arguments: [
      { name: 'sermonNotes', description: '讲道大纲、经文或查经笔记', required: true },
      { name: 'lang', description: '语种（zh / en，默认 zh）', required: false },
    ],
  },
  {
    name: 'setlist-theology-audit',
    description: '对敬拜团拟定的歌单做批量神学体检：查总分、D-428 护栏、风险点与节奏曲线，并为偏弱曲目推荐稳妥替代曲。',
    arguments: [
      { name: 'songs', description: '待体检歌名或 ID 列表（逗号分隔）', required: true },
    ],
  },
];

export const RUBRIC_MARKDOWN = `# TovCore 神学评分标准（v3.3）

- **总分公式**：\`底分 7.0 + 丰富度（内容单元 × 0.4，封顶 +2.6）− 扣分（(30 − B − F − C) × 0.27）\`，最高 9.6，不给满分 10。
- **严重偏差封顶**：当「合乎圣经 (B)」≤ 4.0 时，总分最高不超过 4.0。
- **三小项（满分各 10）**：
  1. **合乎圣经 (B)**：神学陈述是否忠于圣经启示。
  2. **神学焦点 (F)**：敬拜、盼望与注意力最终指向三一神还是指向自我。
  3. **表达清晰度 (C)**：神是谁、人是谁、救赎关系是否清楚。
- **会众敬拜建议线**：主日会众公祷与敬拜建议优先选用 \`>= 8.0\` 分曲目。
- **D-428 护栏**：默认排除 Bethel / Elevation / Hillsong 体系曲目，除非用户显式要求包含（\`includeBethel: true\`）。
- **两阶段确认安全红线**：外部 AI 绝不直接改写用户歌单，所有写入通过 \`propose_setlist_save\` / \`propose_playlist_patch\` / \`propose_live_queue\` 进入收件箱，由本人 1 秒确认生效。
`;

export const SCENARIOS_MARKDOWN = `# TovCore 六大核心落地场景

1. **讲道经文一键配主日歌单**：贴入本周讲道经文或大纲 → \`search_by_scripture\` + \`plan_worship_setlist\` + \`get_song_detail\` → \`propose_setlist_save\` 推送到 TovCore 手机端 1 秒入库。
2. **敬拜团歌单神学体检**：贴入同工发来的 3–8 首歌 → \`audit_setlist\` 批量输出神学均分、风险预警、D-428 检查与节奏曲线 → \`find_similar_songs\` 给稳妥替代曲。
3. **懂我们教会的避重排歌**：连接个人 AI 密钥后调用 \`get_my_playlists\` 读取近期歌单，自动避开刚唱过的歌，按本教会习惯编排新歌单。
4. **个人灵修 / 查经伴读**：按正在研读的经文挑选安静默想慢歌，并引用完整神学评鉴说明歌词如何呼应经文。
5. **社区缺口反哺自进化**：外部 AI 检索未命中或未评鉴的曲目自动匿名汇总，反哺 TovCore 每周增量采集与评鉴流水线。
6. **一句话做敬拜投影片**：排好歌单后调用 \`create_worship_slides\`（songIds），歌词只从 TovCore PPT 版数据取，返回 PPTX 下载链接 + 电视投屏链接 + 每首屏数清单；缺歌词的歌列入 missing 跳过，绝不让 AI 补写歌词。小组诗歌模式：每首可带 youtubeUrl（YouTube 官方嵌入）或 audioUrl（爱赞美直链 play.izanm.org/song/p/数字.mp3 或爱赞美页面链接，服务端解析直链），投屏页变歌词大字+播放控制（播放/暂停、上下首、进度、源切换，翻页手动为主）；建单页 https://tovcore.com/group-worship/ 。链接只播放不转存。
`;

export function buildPromptMessages(name: string, args: Record<string, string>): Array<{ role: string; content: { type: 'text'; text: string } }> | null {
  switch (name) {
    case 'sunday-worship-planner': {
      const target = args.themeOrScripture || '十字架与恩典';
      const lang = args.lang || 'zh';
      const count = args.count || '4';
      return [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `请使用 TovCore MCP 为主日敬拜编排 ${count} 首 ${lang} 敬拜诗歌，主题/经文为「${target}」。步骤：1) 先调用 get_system_manifest 确认神学护栏；2) 如有个人授权则调用 get_my_playlists 避开近期刚唱过的歌；3) 调用 plan_worship_setlist（minScore >= 8.0，遵守 D-428）；4) 对入选曲目调用 get_song_detail 简述神学亮点与经文呼应；5) 最后调用 propose_setlist_save 生成 1 秒确认卡片。`,
          },
        },
      ];
    }
    case 'sermon-to-songs': {
      const notes = args.sermonNotes || '';
      const lang = args.lang || 'zh';
      return [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `以下是讲道大纲/经文：\n\n${notes}\n\n请调用 TovCore MCP 的 search_by_scripture 与 search_songs（lang=${lang}, minScore>=8.0），精选 3-4 首最贴合讲道核心信息的回应诗歌，并调用 get_song_detail 说明每首歌的神学评分、维度表现与歌词呼应点。`,
          },
        },
      ];
    }
    case 'setlist-theology-audit': {
      const songs = args.songs || '';
      return [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `请对以下敬拜团候选歌单做神学与流程体检：${songs}。请调用 TovCore MCP 的 audit_setlist 批量核查总分、D-428 护栏与节奏起伏；对分数低于 8.0 或触碰护栏的曲目，调用 find_similar_songs 提供 2 首高分替代曲，并输出一份可直接发敬拜团微信群的审歌纪要。`,
          },
        },
      ];
    }
    default:
      return null;
  }
}
