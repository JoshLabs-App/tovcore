// mcp.ts 拆出：歌曲检索/格式化辅助（纯搬移）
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
import {
  MCP_PROTOCOL,
  SERVER_VERSION,
  LANG_ZH,
  LANG_EN,
  LANG_KO,
  LANG_JA,
  FLAG_TEMPO_FAST,
  FLAG_TEMPO_SLOW,
  FLAG_HAS_EVAL,
  FLAG_IS_BETHEL,
  type HotIndexCompact,
  type FormattedMcpSong,
  type McpProposalRow,
  __resetMcpCacheForTests,
  ensureMcpProposalsTable,
  rpcOk,
  rpcErr,
  toolResult,
  type McpToolDef,
  MCP_TOOLS,
  loadHotIndex,
} from './mcp-catalog.ts';

export function langCodeOf(flags: number): 'zh' | 'en' | 'ko' | 'ja' {
  const v = flags & 0b11;
  if (v === LANG_EN) return 'en';
  if (v === LANG_KO) return 'ko';
  if (v === LANG_JA) return 'ja';
  return 'zh';
}


export function formatHotRow(
  row: NonNullable<HotIndexCompact['rows']>[number],
  dicts: NonNullable<HotIndexCompact['dicts']>,
): FormattedMcpSong {
  const [id, title, titleEn, artistIdx, scoreDeci, flags, audioId, youtubeId, _channelIdx, themeIdxs, bookIdxs] = row;
  const artist = dicts.artists?.[artistIdx] || '';
  const artistEn = dicts.artistsEn?.[artistIdx] || '';
  const themes = (themeIdxs || []).map((i) => dicts.themes?.[i]?.zh || dicts.themes?.[i]?.code).filter(Boolean) as string[];
  const books = (bookIdxs || []).map((i) => dicts.books?.[i]?.zh || dicts.books?.[i]?.code).filter(Boolean) as string[];
  const encId = encodeURIComponent(id);
  return {
    id,
    title,
    titleEn: titleEn || undefined,
    artist,
    artistEn: artistEn || undefined,
    score: scoreDeci >= 0 ? Number((scoreDeci / 10).toFixed(1)) : null,
    lang: langCodeOf(flags),
    tempo: (flags & FLAG_TEMPO_FAST) ? 'fast' : (flags & FLAG_TEMPO_SLOW) ? 'slow' : 'medium',
    hasEval: Boolean(flags & FLAG_HAS_EVAL),
    isBethel: Boolean(flags & FLAG_IS_BETHEL),
    hasAudio: Boolean(audioId),
    youtubeId: youtubeId || undefined,
    themes,
    books,
    url: `https://tovcore.com/song/${encId}/`,
    markdownUrl: `https://tovcore.com/song/${encId}.md`,
  };
}

export function resolveSongInHot(hot: HotIndexCompact, idOrTitle: string): FormattedMcpSong | null {
  if (!hot.rows || !hot.dicts) return null;
  const q = idOrTitle.trim();
  const ql = q.toLowerCase();
  const exactId = hot.rows.find((r) => r[0] === q);
  if (exactId) return formatHotRow(exactId, hot.dicts);
  const exactTitle = hot.rows.find((r) => r[1].toLowerCase() === ql || r[2].toLowerCase() === ql);
  if (exactTitle) return formatHotRow(exactTitle, hot.dicts);
  const partial = hot.rows.find((r) => r[1].toLowerCase().includes(ql) || r[2].toLowerCase().includes(ql));
  return partial ? formatHotRow(partial, hot.dicts) : null;
}

export function findSimilarInHot(
  hot: HotIndexCompact,
  seed: FormattedMcpSong,
  opts: { minScore: number; sameLang: boolean; limit: number },
): FormattedMcpSong[] {
  if (!hot.rows || !hot.dicts) return [];
  const seedThemes = new Set(seed.themes);
  const seedBooks = new Set(seed.books);
  const scored: Array<{ song: FormattedMcpSong; sim: number }> = [];
  for (const row of hot.rows) {
    if (row[0] === seed.id) continue;
    const flags = row[5];
    if (flags & FLAG_IS_BETHEL) continue;
    if (opts.sameLang && langCodeOf(flags) !== seed.lang) continue;
    if (row[4] < 0 || row[4] / 10 < opts.minScore) continue;
    const cand = formatHotRow(row, hot.dicts);
    let sim = 0;
    for (const t of cand.themes) if (seedThemes.has(t)) sim += 3;
    for (const b of cand.books) if (seedBooks.has(b)) sim += 2.5;
    if (cand.tempo === seed.tempo) sim += 1;
    if (cand.artist && cand.artist === seed.artist) sim += 0.5;
    if (sim > 0) {
      scored.push({ song: cand, sim: sim + (cand.score ?? 0) * 0.1 });
    }
  }
  scored.sort((a, b) => b.sim - a.sim);
  return scored.slice(0, opts.limit).map((x) => x.song);
}

export function matchesAnyNegative(song: FormattedMcpSong, negatives: string[]): boolean {
  if (negatives.length === 0) return false;
  const hay = `${song.id} ${song.title} ${song.titleEn || ''} ${song.artist} ${song.artistEn || ''} ${song.themes.join(' ')} ${song.books.join(' ')} ${song.tempo}`.toLowerCase();
  for (const raw of negatives) {
    const token = raw.trim().toLowerCase();
    if (!token) continue;
    if ((token === '快歌' || token === '不要快歌' || token === 'no fast') && song.tempo === 'fast') return true;
    if ((token === '慢歌' || token === '不要慢歌' || token === 'no slow') && song.tempo === 'slow') return true;
    const cleaned = token.replace(/^(不要|排除|避开|别选|去掉|exclude|avoid|no)\s*/i, '').trim();
    if (cleaned && hay.includes(cleaned)) return true;
  }
  return false;
}

export function normalizeScriptureToken(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/\d+[:：章篇节\-\s]*/g, '')
    .replace(/(第|章|篇|节|福音書|书|書)/g, '')
    .trim();
}

export function formatSongDossierMarkdown(song: FormattedMcpSong, detail: SongDetailShardPayload | null): string {
  const lines = [
    `# ${song.title}${song.titleEn ? ` (${song.titleEn})` : ''}`,
    '',
    `- **ID**: \`${song.id}\``,
    `- **Artist**: ${song.artist}${song.artistEn && song.artistEn !== song.artist ? ` (${song.artistEn})` : ''}`,
    `- **Theological Score**: ${song.score !== null ? `${song.score.toFixed(1)} / 10.0` : 'Unrated'}`,
    `- **Language / Tempo**: ${song.lang} / ${song.tempo}`,
    `- **D-428 Bethel Flag**: ${song.isBethel ? 'Yes (excluded by default)' : 'No'}`,
    ...(song.themes.length ? [`- **Themes**: ${song.themes.join(', ')}`] : []),
    ...(song.books.length ? [`- **Bible Books**: ${song.books.join(', ')}`] : []),
    `- **Canonical URL**: ${song.url}`,
    `- **Markdown URL**: ${song.markdownUrl}`,
    '',
  ];
  if (detail?.eval) {
    const ev = detail.eval;
    lines.push(`## Theological Review (${ev.rubricVersion || 'v3.3'})`, '');
    if (ev.sub) {
      lines.push(`- Biblical Accuracy (B): ${ev.sub.B}/10 | Focus (F): ${ev.sub.F}/10 | Clarity (C): ${ev.sub.C}/10`);
    }
    if (ev.summary) lines.push('', ev.summary, '');
    if (ev.biblicalReason) lines.push(`### Biblical Accuracy`, '', ev.biblicalReason, '');
    if (ev.focusReason) lines.push(`### Theological Focus`, '', ev.focusReason, '');
    if (ev.clarityReason) lines.push(`### Clarity`, '', ev.clarityReason, '');
    if (ev.hits?.length) {
      lines.push('### Rubric Checkpoints', '');
      for (const h of ev.hits.slice(0, 12)) {
        lines.push(`- [${h.code}] ${h.line ? `「${h.line}」 ` : ''}${h.why}`);
      }
      lines.push('');
    }
    if (ev.scriptureRefs?.length) {
      lines.push(`### Scripture References`, '', ev.scriptureRefs.join('; '), '');
    }
  }
  return lines.join('\n');
}

export async function persistProposal(
  env: SyncEnv,
  auth: ActiveSessionAuth | null,
  proposal: {
    proposalId: string;
    idempotencyKey: string;
    kind: 'worship_setlist' | 'playlist_patch' | 'live_queue';
    title: string;
    songIds: string[];
    notes: string;
  },
): Promise<boolean> {
  if (!auth?.userId || !env.DB) return false;
  await ensureMcpProposalsTable(env);
  try {
    await env.DB.prepare(
      `INSERT INTO tovcore_mcp_proposals (proposal_id, user_id, idempotency_key, kind, title, song_ids_json, notes, source, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'remote-mcp', 'pending', ?)
       ON CONFLICT(proposal_id) DO UPDATE SET kind = excluded.kind, title = excluded.title, song_ids_json = excluded.song_ids_json, notes = excluded.notes`,
    )
      .bind(
        proposal.proposalId,
        auth.userId,
        proposal.idempotencyKey,
        proposal.kind,
        proposal.title,
        JSON.stringify(proposal.songIds),
        proposal.notes,
        Date.now(),
      )
      .run();
    return true;
  } catch {
    return false;
  }
}
