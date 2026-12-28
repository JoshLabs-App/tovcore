// mcp.ts 拆出：executeMcpTool（纯搬移）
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
import {
  langCodeOf,
  formatHotRow,
  resolveSongInHot,
  findSimilarInHot,
  matchesAnyNegative,
  normalizeScriptureToken,
  formatSongDossierMarkdown,
  persistProposal,
} from './mcp-songs.ts';
import { createWorshipSlides, type SlidesCaller } from './mcp-slides.ts';

export async function executeMcpTool(
  env: SyncEnv,
  name: string,
  args: Record<string, unknown>,
  auth: ActiveSessionAuth | null = null,
  caller: SlidesCaller = { creatorKey: auth?.userId ? `user:${auth.userId}` : 'anon:unknown' },
) {
  switch (name) {
    case 'get_system_manifest': {
      const hot = await loadHotIndex(env);
      return toolResult({
        service: 'tovcore-mcp',
        brand: 'TovCore',
        endpoint: 'https://tovcore.com/api/mcp',
        llmsTxt: 'https://tovcore.com/llms.txt',
        discoveryUrl: 'https://tovcore.com/.well-known/mcp.json',
        version: SERVER_VERSION,
        catalogSize: hot?.rows?.length ?? 42986,
        catalogSource: hot ? 'r2-hot-index' : 'd1-community-fallback',
        authenticated: Boolean(auth),
        rules: {
          theologicalScale: '0.0 - 10.0 (Standard v3.3; recommended >= 8.0 for congregational worship)',
          bethelGuard: 'D-428: Bethel/Elevation/Hillsong streams excluded by default unless explicitly requested',
          writePolicy:
            'Two-phase confirmation required: external MCP can stage proposals into owner inbox or confirmUrl, never mutate user playlists directly (MCP_CALLER_FORBIDDEN). create_worship_slides only creates an expiring slide deck (30 days) and returns download/projector URLs; lyrics are taken from TovCore data, never from the AI caller.',
        },
        scenarios: [
          '1. 讲道经文一键配主日歌单（search_by_scripture + plan_worship_setlist + propose_setlist_save）',
          '2. 敬拜团歌单神学体检（audit_setlist + find_similar_songs）',
          '3. 懂我们教会的避重排歌（get_my_playlists + plan_worship_setlist + propose_playlist_patch）',
          '4. 个人灵修 / 查经伴读（search_by_scripture + get_song_detail）',
          '5. 社区缺口反哺自进化（未命中曲目自动匿名汇总，反哺每周采集评鉴）',
          '6. 一句话做敬拜投影片（plan_worship_setlist + create_worship_slides → PPTX 下载 + 电视投屏链接）',
          '7. 小组诗歌（create_worship_slides 每首带 youtubeUrl 官方嵌入或 audioUrl 爱赞美直链/页面链接 → 歌词大字投屏+播放控制；建单页 https://tovcore.com/group-worship/）',
        ],
        domains: [
          { domain: 'meta', tools: ['get_system_manifest'] },
          { domain: 'catalog', tools: ['search_songs', 'search_by_scripture', 'get_song_detail'] },
          { domain: 'insights', tools: ['list_popular_songs'] },
          {
            domain: 'worship',
            tools: [
              'plan_worship_setlist',
              'audit_setlist',
              'find_similar_songs',
              'propose_setlist_save',
              'propose_playlist_patch',
              'propose_live_queue',
              'create_worship_slides',
            ],
          },
          { domain: 'personal', tools: ['get_my_playlists', 'list_my_proposals'] },
        ],
        slideEffectLibraryUrl: 'https://tovcore.com/slides/effects/',
        groupWorshipUrl: 'https://tovcore.com/group-worship/',
        slideEffects: [
          { no: 'E01', id: 'stardust', zh: '星尘深空', pace: 'slow' },
          { no: 'E02', id: 'beams', zh: '光束扫射', pace: 'fast' },
          { no: 'E03', id: 'water', zh: '水波荡漾', pace: 'slow' },
          { no: 'E04', id: 'embers', zh: '余烬上升', pace: 'medium' },
          { no: 'E05', id: 'aurora', zh: '极光光带', pace: 'slow' },
          { no: 'E06', id: 'neon', zh: '霓虹抽象', pace: 'fast' },
          { no: 'E07', id: 'geometric', zh: '几何多边形', pace: 'fast' },
          { no: 'E08', id: 'stained-glass', zh: '彩绘玻璃光', pace: 'medium' },
          { no: 'E09', id: 'bokeh', zh: '大光斑', pace: 'slow' },
          { no: 'E10', id: 'ink-flow', zh: '墨流', pace: 'slow' },
          { no: 'E11', id: 'waterfall', zh: '瀑布光', pace: 'medium' },
          { no: 'E12', id: 'cross-light', zh: '十字光', pace: 'slow', note: 'communion/Good Friday' },
          { no: 'E13', id: 'candle', zh: '烛光', pace: 'slow', note: 'prayer/vigil' },
          { no: 'E14', id: 'dawn-clouds', zh: '云海晨光', pace: 'slow' },
          { no: 'E15', id: 'tunnel', zh: '几何隧道', pace: 'fast', retired: true, note: '太晃已撤，指定时自动改用 E07 geometric' },
          { no: 'E16', id: 'prism', zh: '棱镜光', pace: 'fast' },
          { no: 'E17', id: 'golden-wave', zh: '金波', pace: 'medium' },
          { no: 'E18', id: 'painted', zh: '彩绘笔触', pace: 'medium' },
          { no: 'E19', id: 'pure-black', zh: '纯黑极简', pace: 'slow', note: 'scripture/closing' },
          { no: 'E20', id: 'aurora-emerald', zh: '翠绿极光', pace: 'slow' },
          { no: 'E21', id: 'aurora-violet', zh: '紫罗兰极光', pace: 'slow' },
          { no: 'E22', id: 'aurora-dawn', zh: '晨曦极光', pace: 'slow' },
          { no: 'E23', id: 'aurora-deepsea', zh: '深海极光', pace: 'slow' },
          { no: 'E24', id: 'aurora-falls', zh: '极光瀑布', pace: 'slow' },
          { no: 'E25', id: 'watercolor', zh: '水彩晕染', pace: 'slow' },
          { no: 'E26', id: 'impasto', zh: '油画厚涂', pace: 'medium' },
          { no: 'E27', id: 'ink-wash', zh: '泼墨山水', pace: 'slow' },
          { no: 'E28', id: 'sunset-painted', zh: '晚霞笔触', pace: 'medium' },
          { no: 'E29', id: 'ocean-painted', zh: '海洋笔触', pace: 'medium' },
          { id: 'auto', zh: '自动', note: 'per-song tempo/mood; adjacent songs always differ in effect+color; legacy deep-blue/warm-gold/ink-green/dark-red/dark/light mapped' },
        ],
        resources: MCP_RESOURCES.map((r) => r.uri),
        prompts: MCP_PROMPTS.map((p) => p.name),
      });
    }

    case 'search_songs': {
      const query = String(args.query || '').trim().toLowerCase();
      const lang = typeof args.lang === 'string' ? args.lang : undefined;
      const minScore = typeof args.minScore === 'number' ? args.minScore : undefined;
      const tempo = typeof args.tempo === 'string' ? args.tempo : undefined;
      const includeBethel = Boolean(args.includeBethel);
      const excludeIds = new Set(Array.isArray(args.excludeIds) ? args.excludeIds.map((x) => String(x)) : []);
      const excludeKeywords = Array.isArray(args.excludeKeywords) ? args.excludeKeywords.map((x) => String(x)) : [];
      const limit = Math.max(1, Math.min(30, Number(args.limit || 10)));

      const hot = await loadHotIndex(env);
      if (hot?.rows && hot.dicts) {
        const matches: FormattedMcpSong[] = [];
        for (const row of hot.rows) {
          if (excludeIds.has(row[0])) continue;
          const flags = row[5];
          if (!includeBethel && (flags & FLAG_IS_BETHEL)) continue;
          if (lang && langCodeOf(flags) !== lang) continue;
          if (tempo === 'fast' && !(flags & FLAG_TEMPO_FAST)) continue;
          if (tempo === 'slow' && !(flags & FLAG_TEMPO_SLOW)) continue;
          if (minScore !== undefined && (row[4] < 0 || row[4] / 10 < minScore)) continue;
          if (query) {
            const artist = (hot.dicts.artists?.[row[3]] || '').toLowerCase();
            const artistEn = (hot.dicts.artistsEn?.[row[3]] || '').toLowerCase();
            const hay = `${row[1]} ${row[2]} ${artist} ${artistEn} ${row[11] || ''}`.toLowerCase();
            if (!hay.includes(query)) continue;
          }
          const formatted = formatHotRow(row, hot.dicts);
          if (matchesAnyNegative(formatted, excludeKeywords)) continue;
          matches.push(formatted);
          if (matches.length >= limit) break;
        }
        if (matches.length === 0 && query) {
          await recordAnonymousGap(env, 'search', query);
        }
        return toolResult({ count: matches.length, source: 'r2-hot-index', items: matches });
      }

      const community = await listActiveCommunitySongsD1(env.DB, 100);
      const filtered = community
        .filter((s) => {
          if (excludeIds.has(s.song_id)) return false;
          if (!query) return true;
          const hay = `${s.title || ''} ${s.artist || ''} ${s.lyrics || ''}`.toLowerCase();
          return hay.includes(query);
        })
        .slice(0, limit)
        .map((s) => ({
          id: s.song_id,
          title: s.title,
          artist: s.artist,
          youtubeId: s.yt_id || undefined,
          url: `https://tovcore.com/song/${encodeURIComponent(s.song_id)}/`,
        }));
      if (filtered.length === 0 && query) {
        await recordAnonymousGap(env, 'search', query);
      }
      return toolResult({ count: filtered.length, source: 'd1-community', items: filtered });
    }

    case 'search_by_scripture': {
      const rawScripture = String(args.scripture || '').trim();
      if (!rawScripture) {
        return toolResult({ error: { code: 'INVALID_ARGS', message: 'scripture is required' } }, true);
      }
      const token = normalizeScriptureToken(rawScripture) || rawScripture.toLowerCase();
      const lang = typeof args.lang === 'string' ? args.lang : undefined;
      const minScore = typeof args.minScore === 'number' ? args.minScore : 7.5;
      const limit = Math.max(1, Math.min(30, Number(args.limit || 10)));

      const hot = await loadHotIndex(env);
      const matches: FormattedMcpSong[] = [];
      if (hot?.rows && hot.dicts) {
        const matchedBookIndices = new Set<number>();
        (hot.dicts.books || []).forEach((b, idx) => {
          const hay = `${b.code} ${b.zh} ${b.en}`.toLowerCase();
          if (hay.includes(token) || token.includes(b.zh.toLowerCase()) || token.includes(b.en.toLowerCase())) {
            matchedBookIndices.add(idx);
          }
        });
        for (const row of hot.rows) {
          const flags = row[5];
          if (flags & FLAG_IS_BETHEL) continue;
          if (lang && langCodeOf(flags) !== lang) continue;
          if (row[4] < 0 || row[4] / 10 < minScore) continue;
          const rowBookIdxs = row[10] || [];
          const hasBookHit = rowBookIdxs.some((bi) => matchedBookIndices.has(bi));
          const formatted = formatHotRow(row, hot.dicts);
          if (!hasBookHit) {
            const hay = `${formatted.title} ${formatted.titleEn || ''} ${formatted.themes.join(' ')} ${formatted.books.join(' ')}`.toLowerCase();
            if (!hay.includes(token)) continue;
          }
          matches.push(formatted);
          if (matches.length >= 60) break;
        }
        matches.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
      }
      const top = matches.slice(0, limit);
      if (top.length === 0) {
        await recordAnonymousGap(env, 'scripture', rawScripture);
      }
      return toolResult({
        scripture: rawScripture,
        normalizedBook: token,
        count: top.length,
        items: top,
      });
    }

    case 'get_song_detail': {
      const songId = String(args.songId || '').trim();
      if (!songId) {
        return toolResult({ error: { code: 'INVALID_ARGS', message: 'songId is required' } }, true);
      }
      const hot = await loadHotIndex(env);
      if (hot?.rows && hot.dicts) {
        const found = hot.rows.find((r) => r[0] === songId);
        if (found) {
          const baseSong = formatHotRow(found, hot.dicts);
          const shardDetail = await loadSongDetailFromPack(env, songId);
          return toolResult({
            found: true,
            source: shardDetail ? 'r2-hot-index+pack-shard' : 'r2-hot-index',
            song: baseSong,
            theologicalReview: shardDetail?.eval ?? null,
            metadata: shardDetail?.meta ?? null,
          });
        }
      }
      const comm = await getCommunitySongsByIdsD1(env.DB, [songId]);
      if (comm.length > 0) {
        return toolResult({
          found: true,
          source: 'd1-community',
          song: { ...comm[0], url: `https://tovcore.com/song/${encodeURIComponent(songId)}/` },
        });
      }
      return toolResult({ found: false, songId, message: 'Song not found in index or community database' }, true);
    }

    case 'list_popular_songs': {
      const limit = Math.max(1, Math.min(50, Number(args.limit || 15)));
      const [popular, votes, hot] = await Promise.all([
        computePopularPlaysD1(env.DB),
        computeVoteTotalsD1(env.DB),
        loadHotIndex(env),
      ]);
      const tempoMap = new Map(votes.tempo.map((t) => [t.song_id, t.tempo]));
      const hotMap = new Map<string, FormattedMcpSong>();
      if (hot?.rows && hot.dicts) {
        for (const row of hot.rows) {
          hotMap.set(row[0], formatHotRow(row, hot.dicts));
        }
      }
      const items = [...popular]
        .sort((a, b) => b.plays - a.plays)
        .slice(0, limit)
        .map((entry) => {
          const meta = hotMap.get(entry.id);
          return {
            songId: entry.id,
            title: meta?.title,
            artist: meta?.artist,
            score: meta?.score ?? null,
            plays: entry.plays,
            tempoVote: tempoMap.get(entry.id) ?? meta?.tempo ?? null,
            url: `https://tovcore.com/song/${encodeURIComponent(entry.id)}/`,
          };
        });
      return toolResult({ count: items.length, items });
    }

    case 'plan_worship_setlist': {
      const theme = String(args.theme || '').trim().toLowerCase();
      const scripture = String(args.scripture || '').trim();
      const scriptureToken = scripture ? normalizeScriptureToken(scripture) : '';
      const lang = typeof args.lang === 'string' ? args.lang : 'zh';
      const count = Math.max(2, Math.min(8, Number(args.count || 4)));
      const minScore = typeof args.minScore === 'number' ? args.minScore : 8.0;
      const tempoPref = typeof args.tempoPreference === 'string' ? args.tempoPreference : 'balanced';
      const excludeSongIds = new Set(Array.isArray(args.excludeSongIds) ? args.excludeSongIds.map((x) => String(x)) : []);
      const negativeConstraints = Array.isArray(args.negativeConstraints)
        ? args.negativeConstraints.map((x) => String(x).trim()).filter(Boolean)
        : [];

      const hot = await loadHotIndex(env);
      const pool: FormattedMcpSong[] = [];
      const fallbackPool: FormattedMcpSong[] = [];
      if (hot?.rows && hot.dicts) {
        for (const row of hot.rows) {
          if (excludeSongIds.has(row[0])) continue;
          const flags = row[5];
          if (flags & FLAG_IS_BETHEL) continue;
          if (langCodeOf(flags) !== lang) continue;
          if (row[4] < 0 || row[4] / 10 < minScore) continue;
          const formatted = formatHotRow(row, hot.dicts);
          if (matchesAnyNegative(formatted, negativeConstraints)) continue;

          if (theme || scriptureToken) {
            const hay = `${formatted.title} ${formatted.titleEn || ''} ${formatted.themes.join(' ')} ${formatted.books.join(' ')}`.toLowerCase();
            const hitTheme = theme ? hay.includes(theme) : false;
            const hitScripture = scriptureToken ? hay.includes(scriptureToken) : false;
            if (hitTheme || hitScripture) {
              pool.push(formatted);
            } else if (fallbackPool.length < 40) {
              fallbackPool.push(formatted);
            }
          } else {
            pool.push(formatted);
          }
          if (pool.length >= 120) break;
        }
      }
      const workingPool = pool.length >= count ? pool : [...pool, ...fallbackPool];
      workingPool.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
      const fast = workingPool.filter((s) => s.tempo === 'fast');
      const slow = workingPool.filter((s) => s.tempo === 'slow');
      const mid = workingPool.filter((s) => s.tempo === 'medium');

      const picked: Array<FormattedMcpSong & { role: string }> = [];
      const seen = new Set<string>();
      const takeFrom = (arr: FormattedMcpSong[], role: string) => {
        const next = arr.find((s) => !seen.has(s.id));
        if (next) {
          seen.add(next.id);
          picked.push({ ...next, role });
        }
      };

      if (tempoPref === 'slow') {
        while (picked.length < count) {
          const before = picked.length;
          takeFrom(slow.length ? slow : workingPool, '安静默想与回应 (Contemplative Worship)');
          if (picked.length === before) break;
        }
      } else if (tempoPref === 'fast') {
        while (picked.length < count) {
          const before = picked.length;
          takeFrom(fast.length ? fast : workingPool, '欢呼赞美 (Joyful Praise)');
          if (picked.length === before) break;
        }
      } else {
        takeFrom(fast.length ? fast : workingPool, '开场敬拜 (Call to Worship)');
        while (picked.length < count - 1) {
          const before = picked.length;
          takeFrom(mid.length ? mid : workingPool, '颂赞与宣信 (Praise & Proclamation)');
          if (picked.length === before) break;
        }
        if (picked.length < count) {
          takeFrom(slow.length ? slow : workingPool, '回应与委身 (Response & Prayer)');
        }
      }
      while (picked.length < count) {
        const before = picked.length;
        takeFrom(workingPool, '会众敬拜 (Congregational)');
        if (picked.length === before) break;
      }

      return toolResult({
        theme: theme || scripture || '综合敬拜',
        scripture: scripture || undefined,
        lang,
        minScore,
        bethelExcluded: true,
        appliedNegativeConstraints: negativeConstraints,
        count: picked.length,
        songs: picked,
        nextStep:
          'Review the setlist with the worship leader, then call propose_setlist_save or propose_live_queue to stage a 1-tap confirmation card.',
      });
    }

    case 'audit_setlist': {
      const rawSongs = Array.isArray(args.songs) ? args.songs.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 20) : [];
      if (rawSongs.length === 0) {
        return toolResult({ error: { code: 'INVALID_ARGS', message: 'songs array (1..20 items) is required' } }, true);
      }
      const minScore = typeof args.minScore === 'number' ? args.minScore : 8.0;
      const hot = await loadHotIndex(env);
      const items: Array<Record<string, unknown>> = [];
      const ratedScores: number[] = [];
      const warnings: string[] = [];
      const tempos: string[] = [];

      for (const input of rawSongs) {
        const song = hot ? resolveSongInHot(hot, input) : null;
        if (!song) {
          await recordAnonymousGap(env, 'audit', input);
          items.push({ input, matched: false, status: 'unlisted', warning: '曲库暂未收录，已匿名记录至缺口队列' });
          warnings.push(`「${input}」暂未收录或未评鉴`);
          continue;
        }
        tempos.push(song.tempo);
        if (song.score !== null) ratedScores.push(song.score);
        const flags: string[] = [];
        if (song.isBethel) flags.push('D-428 护栏预警（Bethel/Elevation/Hillsong 体系）');
        if (song.score === null) flags.push('暂无完整神学评分');
        else if (song.score < minScore) flags.push(`神学分 ${song.score.toFixed(1)} 低于建议线 ${minScore.toFixed(1)}`);

        const needsReplacement = flags.length > 0;
        const replacements =
          needsReplacement && hot
            ? findSimilarInHot(hot, song, { minScore: Math.max(minScore, 8.2), sameLang: true, limit: 2 }).map((r) => ({
                id: r.id,
                title: r.title,
                artist: r.artist,
                score: r.score,
                tempo: r.tempo,
                url: r.url,
              }))
            : [];
        if (flags.length) warnings.push(`《${song.title}》：${flags.join('；')}`);
        items.push({
          input,
          matched: true,
          status: needsReplacement ? 'needs_attention' : 'pass',
          song,
          flags,
          suggestedReplacements: replacements,
        });
      }

      const avgScore = ratedScores.length ? Number((ratedScores.reduce((a, b) => a + b, 0) / ratedScores.length).toFixed(2)) : null;
      const tempoArc =
        tempos.length >= 2 && tempos.every((t) => t === tempos[0])
          ? `全部曲目均为 ${tempos[0]} 节奏，建议首尾增加快慢起伏`
          : '节奏过渡基本平衡';

      return toolResult({
        checkedCount: rawSongs.length,
        minScore,
        averageScore: avgScore,
        tempoArc,
        warningCount: warnings.length,
        warnings,
        items,
      });
    }

    case 'find_similar_songs': {
      const seedInput = String(args.songId || '').trim();
      if (!seedInput) {
        return toolResult({ error: { code: 'INVALID_ARGS', message: 'songId is required' } }, true);
      }
      const minScore = typeof args.minScore === 'number' ? args.minScore : 8.0;
      const sameLang = args.sameLang !== false;
      const limit = Math.max(1, Math.min(15, Number(args.limit || 5)));
      const hot = await loadHotIndex(env);
      const seed = hot ? resolveSongInHot(hot, seedInput) : null;
      if (!seed || !hot) {
        return toolResult({ found: false, seed: seedInput, message: 'Seed song not found in catalog' }, true);
      }
      const alternatives = findSimilarInHot(hot, seed, { minScore, sameLang, limit });
      return toolResult({
        seed,
        minScore,
        sameLang,
        bethelExcluded: true,
        count: alternatives.length,
        alternatives,
      });
    }

    case 'get_my_playlists': {
      if (!auth?.userId) {
        return toolResult(
          {
            error: {
              code: 'AUTH_REQUIRED',
              message: 'Bearer JWT or Personal AI Token (tvc_...) is required to read your playlists.',
            },
          },
          true,
        );
      }
      const limit = Math.max(1, Math.min(30, Number(args.limit || 10)));
      const { results } = await env.DB.prepare(
        `SELECT id, name, song_ids_json, updated_at
           FROM tovcore_playlists
          WHERE user_id = ? AND deleted_at IS NULL
          ORDER BY updated_at DESC LIMIT ?`,
      )
        .bind(auth.userId, limit)
        .all<{ id: string; name: string; song_ids_json: string; updated_at: string }>();

      const playlists = (results || []).map((r) => {
        let songIds: string[] = [];
        try {
          const parsed = JSON.parse(r.song_ids_json || '[]');
          if (Array.isArray(parsed)) songIds = parsed.map((x) => String(x));
        } catch {}
        return {
          playlistId: r.id,
          name: r.name,
          songCount: songIds.length,
          songIds,
          updatedAt: r.updated_at,
        };
      });
      return toolResult({ count: playlists.length, playlists });
    }

    case 'propose_setlist_save': {
      const title = String(args.title || '').trim().slice(0, 80);
      const idem = String(args.idempotency_key || '').trim();
      const songIds = Array.isArray(args.songIds)
        ? [...new Set(args.songIds.map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 30)
        : [];
      if (!title || !idem || songIds.length === 0) {
        return toolResult(
          {
            error: {
              code: 'INVALID_PROPOSAL',
              message: 'title, idempotency_key, and non-empty songIds are required.',
            },
          },
          true,
        );
      }
      const notes = typeof args.notes === 'string' ? args.notes.trim().slice(0, 300) : '';
      const proposalId = `mcp_setlist_${idem.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48)}`;
      const importQuery = new URLSearchParams({ title, songs: songIds.join(',') }).toString();
      const persistedToInbox = await persistProposal(env, auth, {
        proposalId,
        idempotencyKey: idem,
        kind: 'worship_setlist',
        title,
        songIds,
        notes,
      });

      return toolResult({
        queued: true,
        persistedToInbox,
        requiresOwnerConfirmation: true,
        proposalId,
        idempotency_key: idem,
        card: {
          type: 'worship_setlist_proposal',
          title,
          songCount: songIds.length,
          songIds,
          notes: notes || undefined,
          confirmUrl: `https://tovcore.com/?import_setlist=1&${importQuery}`,
        },
        nextStep: persistedToInbox
          ? 'Proposal saved to your TovCore inbox. Open TovCore to confirm with 1 tap.'
          : 'Proposal validated. Present the song list and confirmUrl to the user; nothing is saved until they confirm in TovCore.',
      });
    }

    case 'propose_playlist_patch': {
      const playlistId = String(args.playlistId || '').trim().slice(0, 64);
      const title = String(args.title || '').trim().slice(0, 80);
      const idem = String(args.idempotency_key || '').trim();
      const songIds = Array.isArray(args.songIds)
        ? [...new Set(args.songIds.map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 30)
        : [];
      if (!playlistId || !title || !idem || songIds.length === 0) {
        return toolResult(
          {
            error: {
              code: 'INVALID_PROPOSAL',
              message: 'playlistId, title, idempotency_key, and non-empty songIds are required.',
            },
          },
          true,
        );
      }
      const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, 260) : '';
      const notes = `[更新歌单 ${playlistId}] ${reason}`.trim();
      const proposalId = `mcp_patch_${idem.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48)}`;
      const importQuery = new URLSearchParams({ title, songs: songIds.join(','), patch_playlist: playlistId }).toString();
      const persistedToInbox = await persistProposal(env, auth, {
        proposalId,
        idempotencyKey: idem,
        kind: 'playlist_patch',
        title,
        songIds,
        notes,
      });
      return toolResult({
        queued: true,
        persistedToInbox,
        requiresOwnerConfirmation: true,
        proposalId,
        playlistId,
        card: {
          type: 'playlist_patch_proposal',
          playlistId,
          title,
          songCount: songIds.length,
          songIds,
          notes,
          confirmUrl: `https://tovcore.com/?import_setlist=1&${importQuery}`,
        },
      });
    }

    case 'propose_live_queue': {
      const title = String(args.title || '').trim().slice(0, 80);
      const idem = String(args.idempotency_key || '').trim();
      const songIds = Array.isArray(args.songIds)
        ? [...new Set(args.songIds.map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 20)
        : [];
      if (!title || !idem || songIds.length === 0) {
        return toolResult(
          {
            error: {
              code: 'INVALID_PROPOSAL',
              message: 'title, idempotency_key, and non-empty songIds are required.',
            },
          },
          true,
        );
      }
      const notes = typeof args.notes === 'string' ? args.notes.trim().slice(0, 300) : '';
      const proposalId = `mcp_live_${idem.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48)}`;
      const importQuery = new URLSearchParams({
        import_setlist: '1',
        live_queue: '1',
        title,
        songs: songIds.join(','),
      }).toString();
      const persistedToInbox = await persistProposal(env, auth, {
        proposalId,
        idempotencyKey: idem,
        kind: 'live_queue',
        title,
        songIds,
        notes: notes ? `[现场投屏/同屏] ${notes}` : '[现场投屏/同屏队列]',
      });
      return toolResult({
        queued: true,
        persistedToInbox,
        requiresOwnerConfirmation: true,
        proposalId,
        card: {
          type: 'live_queue_proposal',
          title,
          songCount: songIds.length,
          songIds,
          notes: notes || undefined,
          confirmUrl: `https://tovcore.com/?${importQuery}`,
        },
        nextStep:
          'Leader can tap confirmUrl or confirm in TovCore inbox to load this queue into Group Live / TV Cast immediately.',
      });
    }


    case 'create_worship_slides': {
      return createWorshipSlides(env, args, auth, caller);
    }

    case 'list_my_proposals': {
      if (!auth?.userId) {
        return toolResult(
          {
            error: {
              code: 'AUTH_REQUIRED',
              message: 'Bearer JWT or Personal AI Token (tvc_...) is required to list your personal proposal inbox.',
            },
          },
          true,
        );
      }
      await ensureMcpProposalsTable(env);
      const status = typeof args.status === 'string' ? args.status : 'pending';
      const sql =
        status === 'all'
          ? 'SELECT * FROM tovcore_mcp_proposals WHERE user_id = ? ORDER BY created_at DESC LIMIT 30'
          : 'SELECT * FROM tovcore_mcp_proposals WHERE user_id = ? AND status = ? ORDER BY created_at DESC LIMIT 30';
      const stmt = status === 'all' ? env.DB.prepare(sql).bind(auth.userId) : env.DB.prepare(sql).bind(auth.userId, status);
      const { results } = await stmt.all<McpProposalRow>();
      const items = (results || []).map((r) => ({
        proposalId: r.proposal_id,
        kind: r.kind,
        title: r.title,
        songIds: JSON.parse(r.song_ids_json || '[]') as string[],
        notes: r.notes,
        source: r.source,
        status: r.status,
        createdAt: r.created_at,
      }));
      return toolResult({ count: items.length, items });
    }

    default:
      return toolResult(
        {
          error: {
            code: 'MCP_CALLER_FORBIDDEN',
            message: `Unknown or forbidden tool: ${name}. External MCP callers cannot mutate user playlists or ledger records directly.`,
            recoveryHint: 'Call get_system_manifest or tools/list to inspect supported Tier 0/1 tools.',
          },
        },
        true,
      );
  }
}
