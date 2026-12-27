import { deleteAccountCore } from './auth.ts';
import { verifyActiveSession } from './jwt.ts';
import { checkOriginalPaths } from './original-paths.ts';
import { generateShortNumericCode, jsonResponse, type SyncEnv } from './types.ts';

function normalizePlanJson(plan: unknown): string | null {
  if (!plan || typeof plan !== 'object') return null;
  const p = { ...(plan as Record<string, unknown>) };
  // Normalize legacy ext entry `l` -> `lyr` so cross-platform custom lyrics never drop
  if (p.ext && typeof p.ext === 'object') {
    const cleanExt: Record<string, unknown> = {};
    for (const [k, raw] of Object.entries(p.ext as Record<string, unknown>)) {
      if (!raw || typeof raw !== 'object') continue;
      const entry = { ...(raw as Record<string, unknown>) };
      if (typeof entry.lyr !== 'string' && typeof entry.l === 'string') {
        entry.lyr = entry.l;
      }
      delete entry.l;
      cleanExt[k] = entry;
    }
    p.ext = cleanExt;
  }
  return JSON.stringify(p);
}

export async function handleV2SyncRoute(request: Request, env: SyncEnv, subPath: string): Promise<Response> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const rawAuth = request.headers.get('authorization') || '';
  const auth = await verifyActiveSession(rawAuth, env, nowMs);
  if (!auth) return jsonResponse({ error: 'SESSION_REVOKED' }, 401);

  if (subPath === '/sync/pull' && request.method === 'GET') {
    const userRow = await env.DB.prepare('SELECT server_seq FROM tovcore_users WHERE user_id = ? LIMIT 1')
      .bind(auth.userId)
      .first<{ server_seq: number }>();

    const [rxRes, apRes, plRes] = await Promise.all([
      env.DB.prepare('SELECT song_id, kind FROM tovcore_reactions WHERE user_id = ? ORDER BY created_at DESC')
        .bind(auth.userId)
        .all<{ song_id: string; kind: string }>(),
      env.DB.prepare('SELECT artist_name, kind FROM tovcore_artist_prefs WHERE user_id = ?')
        .bind(auth.userId)
        .all<{ artist_name: string; kind: string }>(),
      env.DB.prepare(
        `SELECT id, name, song_ids_json, plan_json, public_id, published_at, updated_at, deleted_at, updated_seq
           FROM tovcore_playlists
          WHERE user_id = ?
          ORDER BY updated_at DESC
          LIMIT 500`,
      )
        .bind(auth.userId)
        .all<{
          id: string;
          name: string;
          song_ids_json: string;
          plan_json: string | null;
          public_id: string | null;
          published_at: string | null;
          updated_at: string;
          deleted_at: string | null;
          updated_seq: number;
        }>(),
    ]);

    const reactions: Record<'favorite' | 'like' | 'more' | 'skip', string[]> = {
      favorite: [],
      like: [],
      more: [],
      skip: [],
    };
    const artistPrefs: Record<'block' | 'less', string[]> = { block: [], less: [] };

    for (const r of rxRes.results ?? []) {
      if (r.kind === 'favorite' || r.kind === 'like' || r.kind === 'more' || r.kind === 'skip') {
        reactions[r.kind].push(r.song_id);
      } else if (r.kind === 'block_artist') {
        artistPrefs.block.push(r.song_id);
      }
    }
    for (const a of apRes.results ?? []) {
      if (a.kind === 'block' && !artistPrefs.block.includes(a.artist_name)) artistPrefs.block.push(a.artist_name);
      if (a.kind === 'less' && !artistPrefs.less.includes(a.artist_name)) artistPrefs.less.push(a.artist_name);
    }

    const playlists: Record<string, unknown> = {};
    for (const r of plRes.results ?? []) {
      let songIds: string[] = [];
      let plan: Record<string, unknown> | undefined;
      try {
        const parsed = JSON.parse(r.song_ids_json || '[]');
        if (Array.isArray(parsed)) songIds = parsed.filter((x): x is string => typeof x === 'string');
      } catch {}
      try {
        if (r.plan_json) plan = JSON.parse(r.plan_json) as Record<string, unknown>;
      } catch {}
      playlists[r.id] = {
        playlistId: r.id,
        name: r.name || '我的歌单',
        songIds,
        isPublic: Boolean(r.public_id && r.published_at),
        publicCode: r.public_id,
        deleted: Boolean(r.deleted_at),
        updatedSeq: Number(r.updated_seq || 0),
        updatedAt: Date.parse(r.updated_at) || nowMs,
        ...(plan ? { plan } : {}),
      };
    }

    return jsonResponse({
      ok: true,
      snapshot: {
        userId: auth.userId,
        email: auth.email,
        displayName: auth.displayName,
        serverSeq: Number(userRow?.server_seq || 0),
        reactions,
        artistPrefs,
        playlists,
      },
    });
  }

  if (subPath === '/sync/push' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { ops?: Array<{ opId: string; type: string; payload: Record<string, unknown>; clientCreatedAt?: number }> };
    const ops = Array.isArray(body.ops) ? body.ops.slice(0, 200) : [];
    const appliedOpIds: string[] = [];

    const userRow = await env.DB.prepare('SELECT server_seq FROM tovcore_users WHERE user_id = ? LIMIT 1')
      .bind(auth.userId)
      .first<{ server_seq: number }>();
    let seq = Number(userRow?.server_seq || 0);

    for (const op of ops) {
      if (!op || typeof op.opId !== 'string' || !op.opId) continue;
      const seen = await env.DB.prepare('SELECT 1 AS x FROM tovcore_applied_ops WHERE user_id = ? AND op_id = ? LIMIT 1')
        .bind(auth.userId, op.opId)
        .first<{ x: number }>();
      if (seen) {
        appliedOpIds.push(op.opId);
        continue;
      }

      seq += 1;
      const p = op.payload || {};
      const opIso = new Date(typeof op.clientCreatedAt === 'number' ? op.clientCreatedAt : nowMs).toISOString();

      if (op.type === 'reaction.set') {
        const songId = String(p.songId || '').trim();
        const kind = String(p.kind || '').trim();
        const active = Boolean(p.active);
        if (songId && ['favorite', 'like', 'more', 'skip'].includes(kind)) {
          if (active) {
            await env.DB.prepare(
              `INSERT INTO tovcore_reactions (user_id, song_id, kind, created_at, updated_seq)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(user_id, song_id, kind) DO UPDATE SET updated_seq = excluded.updated_seq`,
            )
              .bind(auth.userId, songId, kind, opIso, seq)
              .run();
            // 客户端「想多听」和「跳过」互斥（db.ts setReaction），只发一条指令，对立的那条由服务端清掉，
            // 否则同步回来两个都亮。
            const opposite = kind === 'more' ? 'skip' : kind === 'skip' ? 'more' : '';
            if (opposite) {
              await env.DB.prepare('DELETE FROM tovcore_reactions WHERE user_id = ? AND song_id = ? AND kind = ?')
                .bind(auth.userId, songId, opposite)
                .run();
            }
          } else {
            await env.DB.prepare('DELETE FROM tovcore_reactions WHERE user_id = ? AND song_id = ? AND kind = ?')
              .bind(auth.userId, songId, kind)
              .run();
          }
        }
      } else if (op.type === 'artistPref.set' || op.type === 'artist.pref') {
        const artist = String(p.artist || '').trim();
        // 客户端实际发的是 artist.pref { artist, kind, active }；artistPref.set { artist, pref } 是更早的写法，两种都认。
        const isClientForm = op.type === 'artist.pref';
        const kindIn = p.kind === 'less' || p.kind === 'block' ? p.kind : null;
        const pref: 'less' | 'block' | null = isClientForm
          ? (p.active === true ? kindIn : null)
          : p.pref === 'less' || p.pref === 'block'
            ? p.pref
            : null;
        // 客户端「取消」是 active:false + 具体 kind：只清掉同类，别误删已改成另一类的偏好
        const clearKind: 'less' | 'block' | null = isClientForm && !pref ? kindIn : null;
        if (artist && !(isClientForm && !kindIn)) {
          if (pref) {
            await env.DB.prepare(
              `INSERT INTO tovcore_artist_prefs (user_id, artist_name, kind, updated_seq, updated_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(user_id, artist_name) DO UPDATE SET kind = excluded.kind, updated_seq = excluded.updated_seq, updated_at = excluded.updated_at`,
            )
              .bind(auth.userId, artist, pref, seq, opIso)
              .run();
            if (pref === 'block') {
              await env.DB.prepare(
                `INSERT OR IGNORE INTO tovcore_reactions (user_id, song_id, kind, created_at, updated_seq)
                 VALUES (?, ?, 'block_artist', ?, ?)`,
              )
                .bind(auth.userId, artist, opIso, seq)
                .run();
            } else {
              await env.DB.prepare(`DELETE FROM tovcore_reactions WHERE user_id = ? AND song_id = ? AND kind = 'block_artist'`)
                .bind(auth.userId, artist)
                .run();
            }
          } else {
            await env.DB.prepare(
              clearKind
                ? 'DELETE FROM tovcore_artist_prefs WHERE user_id = ? AND artist_name = ? AND kind = ?'
                : 'DELETE FROM tovcore_artist_prefs WHERE user_id = ? AND artist_name = ?',
            )
              .bind(...(clearKind ? [auth.userId, artist, clearKind] : [auth.userId, artist]))
              .run();
            if (!clearKind || clearKind === 'block') {
              await env.DB.prepare(`DELETE FROM tovcore_reactions WHERE user_id = ? AND song_id = ? AND kind = 'block_artist'`)
                .bind(auth.userId, artist)
                .run();
            }
          }
        }
      } else if (op.type === 'playlist.upsert') {
        const playlistId = String(p.playlistId || '').trim();
        const name = String(p.name || '我的歌单').trim().slice(0, 80) || '我的歌单';
        const songIds = Array.isArray(p.songIds) ? p.songIds.filter((x): x is string => typeof x === 'string').slice(0, 500) : [];
        const planJson = normalizePlanJson(p.plan);
        if (playlistId) {
          await env.DB.prepare(
            `INSERT INTO tovcore_playlists (user_id, id, name, song_ids_json, plan_json, updated_at, deleted_at, updated_seq)
             VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
             ON CONFLICT(user_id, id) DO UPDATE SET
               name = excluded.name,
               song_ids_json = excluded.song_ids_json,
               plan_json = COALESCE(excluded.plan_json, tovcore_playlists.plan_json),
               updated_at = excluded.updated_at,
               deleted_at = NULL,
               updated_seq = excluded.updated_seq
             WHERE tovcore_playlists.deleted_at IS NULL OR excluded.updated_at >= tovcore_playlists.deleted_at`,
          )
            .bind(auth.userId, playlistId, name, JSON.stringify(songIds), planJson, opIso, seq)
            .run();
        }
      } else if (op.type === 'playlist.delete') {
        const playlistId = String(p.playlistId || '').trim();
        if (playlistId) {
          // 删除留标记（不存在也先留一条）：之后到达的、比删除更早的修改（离线设备晚到的旧歌单）不能让它复活
          await env.DB.prepare(
            `INSERT INTO tovcore_playlists (user_id, id, name, song_ids_json, plan_json, updated_at, deleted_at, updated_seq)
             VALUES (?, ?, '我的歌单', '[]', NULL, ?, ?, ?)
             ON CONFLICT(user_id, id) DO UPDATE SET
               song_ids_json = '[]',
               deleted_at = excluded.deleted_at,
               updated_at = excluded.updated_at,
               updated_seq = excluded.updated_seq`,
          )
            .bind(auth.userId, playlistId, opIso, opIso, seq)
            .run();
        }
      }

      await env.DB.prepare(
        'INSERT OR IGNORE INTO tovcore_applied_ops (user_id, op_id, seq, op_type, applied_at) VALUES (?, ?, ?, ?, ?)',
      )
        .bind(auth.userId, op.opId, seq, op.type, nowMs)
        .run();
      appliedOpIds.push(op.opId);
    }

    await env.DB.prepare('UPDATE tovcore_users SET server_seq = ?, last_seen_at = ? WHERE user_id = ?')
      .bind(seq, nowIso, auth.userId)
      .run();

    return jsonResponse({ ok: true, serverSeq: seq, appliedOpIds });
  }

  // /blobs/stage 已删除（2026-12-23）：没有任何客户端在用，比正式上传口 web/functions/api/originals-file.ts 弱（不验文件头、无每人额度）。
  // 上传统一走 originals-file；tovcore_staged_blobs 表和定时清理保留，用来清历史遗留。
  // 历史核查（git log -S）：只有服务端路由、已归档的旧网关与测试里出现过，从没有任何发布的客户端调用；仍回 410 而不是 404，明确告知「已下线」。
  if (subPath === '/blobs/stage') return jsonResponse({ error: 'gone', message: 'blobs/stage 已下线，请用 /api/originals-file 上传' }, 410);

  if (subPath === '/originals/commit' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const title = String(body.title || '').trim().slice(0, 120);
    const credits = String(body.credits || '').trim().slice(0, 120);
    const lang = body.lang === 'en' ? 'en' : 'zh';
    const lyrics = String(body.lyrics || '').trim();
    const requestId = typeof body.requestId === 'string' && body.requestId.trim() ? body.requestId.trim().slice(0, 64) : null;
    if (!title || !lyrics) return jsonResponse({ error: 'title_and_lyrics_required' }, 400);

    if (requestId) {
      const existing = await env.DB.prepare('SELECT code FROM tovcore_originals WHERE user_id = ? AND request_id = ? LIMIT 1')
        .bind(auth.userId, requestId)
        .first<{ code: string }>();
      if (existing) return jsonResponse({ ok: true, code: existing.code, existed: true });
    }

    const code = generateShortNumericCode(6);
    // 路径只能指向本人上传目录 originals/<本人>/ 之内（和数据库网关同一套校验）
    const badPath = checkOriginalPaths({ audio_path: body.audioPath ?? null, score_paths: body.scorePaths ?? null }, auth.userId);
    if (badPath) return jsonResponse({ error: badPath }, 400);
    const audioPath = typeof body.audioPath === 'string' ? body.audioPath : null;
    const scorePaths = Array.isArray(body.scorePaths) ? (body.scorePaths as string[]) : [];
    await env.DB.prepare(
      `INSERT INTO tovcore_originals
        (code, request_id, user_id, title, credits, lang, lyrics, chords, note, audio_path, score_paths_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'visible', ?, ?)`,
    )
      .bind(
        code,
        requestId,
        auth.userId,
        title,
        credits,
        lang,
        lyrics,
        typeof body.chords === 'string' ? body.chords : null,
        typeof body.note === 'string' ? body.note : null,
        audioPath,
        JSON.stringify(scorePaths),
        nowIso,
        nowIso,
      )
      .run();
    return jsonResponse({ ok: true, code });
  }

  if (subPath === '/originals/mine' && request.method === 'GET') {
    const rows = await env.DB.prepare(
      `SELECT id, code, title, credits, lang, lyrics, chords, note, audio_path, score_paths_json, created_at, updated_at
         FROM tovcore_originals
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT 100`,
    )
      .bind(auth.userId)
      .all();
    return jsonResponse({ ok: true, items: rows.results ?? [] });
  }

  if (subPath === '/account/delete' && request.method === 'POST') {
    const res = await deleteAccountCore(auth, rawAuth, env);
    if (!res.ok) return jsonResponse({ error: res.error || 'delete_failed' }, res.status);
    return jsonResponse({ ok: true, files: res.files });
  }

  return jsonResponse({ error: 'not_found' }, 404);
}
