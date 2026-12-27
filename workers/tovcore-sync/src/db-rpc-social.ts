import {
  generateShortNumericCode,
  jsonResponse,
  type ActiveSessionAuth,
  type D1DatabaseLike,
  type SyncEnv,
} from './types.ts';
import { computePopularPlaysD1, computeVoteTotalsD1 } from './db-rpc-stats.ts';
import { requireAdmin, requireNotBanned, requireSignedIn, SPAM_RE, type DbRpcContext } from './db-rpc-auth.ts';

/** handleDbRpc 的一组 case（纯搬移）；未命中返回 null。 */
export async function rpcSocial(fn: string, ctx: DbRpcContext): Promise<Response | null> {
  const { request, env, body, args, auth, nowIso, ok } = ctx;
  void request; void body; void nowIso; void ok;
  switch (fn) {
    // ── Admin check & Admin picks ────────────────────────────────────────
    case 'tovcore_is_admin':
      return ok(Boolean(auth && auth.isAdmin && !auth.isTv));

    case 'tovcore_hidden_songs': {
      const res = await env.DB.prepare(
        'SELECT song_id, reason, created_at AS hidden_at FROM tovcore_song_hidden ORDER BY created_at DESC',
      ).all<{ song_id: string; reason: string; hidden_at: string }>();
      return ok(res.results ?? []);
    }

    case 'tovcore_artist_recommends': {
      const res = await env.DB.prepare('SELECT artist FROM tovcore_artist_recommend ORDER BY created_at ASC').all<{ artist: string }>();
      return ok((res.results ?? []).map((r) => r.artist));
    }

    case 'tovcore_song_recommends': {
      const res = await env.DB.prepare('SELECT song_id FROM tovcore_song_recommend ORDER BY created_at DESC').all<{ song_id: string }>();
      return ok((res.results ?? []).map((r) => r.song_id));
    }

    case 'tovcore_song_hide': {
      const admin = requireAdmin(auth);
      const song = String(args.p_song || '').trim();
      if (!song) throw new Error('bad_song');
      await env.DB.prepare(
        `INSERT INTO tovcore_song_hidden (song_id, reason, user_id, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(song_id) DO UPDATE SET reason = excluded.reason, user_id = excluded.user_id, created_at = excluded.created_at`,
      )
        .bind(song, String(args.p_reason || '').slice(0, 200), admin.userId, nowIso)
        .run();
      return ok(true);
    }

    case 'tovcore_song_unhide': {
      requireAdmin(auth);
      await env.DB.prepare('DELETE FROM tovcore_song_hidden WHERE song_id = ?').bind(String(args.p_song || '')).run();
      return ok(true);
    }

    case 'tovcore_admin_edit_put': {
      const admin = requireAdmin(auth);
      await env.DB.prepare(
        `INSERT INTO tovcore_admin_edits (kind, song_id, artist, album, value, reason, user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          String(args.p_kind || ''),
          String(args.p_song || ''),
          String(args.p_artist || ''),
          String(args.p_album || ''),
          String(args.p_value || ''),
          String(args.p_reason || ''),
          admin.userId,
          nowIso,
        )
        .run();
      return ok(true);
    }

    case 'tovcore_admin_edit_del': {
      requireAdmin(auth);
      await env.DB.prepare('DELETE FROM tovcore_admin_edits WHERE id = ?').bind(Number(args.p_id || 0)).run();
      return ok(true);
    }

    case 'tovcore_user_ban': {
      const admin = requireAdmin(auth);
      const target = String(args.p_user || '').trim();
      await env.DB.prepare(
        `INSERT INTO tovcore_banned_users (user_id, reason, banned_by, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET reason = excluded.reason, banned_by = excluded.banned_by, created_at = excluded.created_at`,
      )
        .bind(target, String(args.p_reason || '').slice(0, 200), admin.userId, nowIso)
        .run();
      return ok(1);
    }

    case 'tovcore_user_unban': {
      requireAdmin(auth);
      await env.DB.prepare('DELETE FROM tovcore_banned_users WHERE user_id = ?').bind(String(args.p_user || '')).run();
      return ok(1);
    }

    // ── Public Playlists & Profiles ──────────────────────────────────────
    case 'tovcore_public_playlist': {
      const code = String(args.code || '').trim();
      const row = await env.DB.prepare(
        `SELECT p.public_id AS code, p.name, p.song_ids_json, p.plan_json, p.published_at, p.updated_at,
                u.display_name AS author_name, u.public_id AS author_code,
                CASE WHEN p.user_id = ? THEN 1 ELSE 0 END AS mine
           FROM tovcore_playlists p
           JOIN tovcore_users u ON u.user_id = p.user_id
          WHERE (p.public_id = ? OR p.old_public_id = ?) AND p.deleted_at IS NULL AND p.published_at IS NOT NULL
          LIMIT 1`,
      )
        .bind(auth?.userId ?? '', code, code)
        .first<Record<string, unknown>>();
      if (!row) return ok([]);
      return ok([
        {
          ...row,
          song_ids: JSON.parse(String(row.song_ids_json || '[]')),
          plan: row.plan_json ? JSON.parse(String(row.plan_json)) : null,
          mine: Boolean(row.mine),
        },
      ]);
    }

    case 'tovcore_public_playlists': {
      const lim = Math.min(200, Math.max(1, Number(args.lim || 100)));
      const since = typeof args.since === 'string' ? args.since : null;
      const sql = since
        ? `SELECT p.public_id AS code, p.name, p.song_ids_json, p.plan_json, p.published_at, p.updated_at,
                  u.display_name AS author_name, u.public_id AS author_code
             FROM tovcore_playlists p
             JOIN tovcore_users u ON u.user_id = p.user_id
            WHERE p.public_id IS NOT NULL AND p.published_at IS NOT NULL AND p.deleted_at IS NULL AND p.published_at >= ?
            ORDER BY p.published_at DESC LIMIT ?`
        : `SELECT p.public_id AS code, p.name, p.song_ids_json, p.plan_json, p.published_at, p.updated_at,
                  u.display_name AS author_name, u.public_id AS author_code
             FROM tovcore_playlists p
             JOIN tovcore_users u ON u.user_id = p.user_id
            WHERE p.public_id IS NOT NULL AND p.published_at IS NOT NULL AND p.deleted_at IS NULL
            ORDER BY p.published_at DESC LIMIT ?`;
      const res = since
        ? await env.DB.prepare(sql).bind(since, lim).all<Record<string, unknown>>()
        : await env.DB.prepare(sql).bind(lim).all<Record<string, unknown>>();
      return ok(
        (res.results ?? []).map((row) => ({
          ...row,
          song_ids: JSON.parse(String(row.song_ids_json || '[]')),
          plan: row.plan_json ? JSON.parse(String(row.plan_json)) : null,
        })),
      );
    }

    case 'tovcore_profile': {
      const code = String(args.code || '').trim();
      const u = await env.DB.prepare(
        'SELECT user_id, display_name, public_id FROM tovcore_users WHERE public_id = ? OR old_public_id = ? LIMIT 1',
      )
        .bind(code, code)
        .first<{ user_id: string; display_name: string | null; public_id: string | null }>();
      if (!u) return ok(null);
      const pls = await env.DB.prepare(
        `SELECT public_id AS code, name, song_ids_json, plan_json, published_at, updated_at
           FROM tovcore_playlists
          WHERE user_id = ? AND public_id IS NOT NULL AND published_at IS NOT NULL AND deleted_at IS NULL
          ORDER BY published_at DESC LIMIT 100`,
      )
        .bind(u.user_id)
        .all<Record<string, unknown>>();
      return ok({
        name: u.display_name || '弟兄姊妹',
        mine: auth?.userId === u.user_id,
        playlists: (pls.results ?? []).map((row) => ({
          ...row,
          author_name: u.display_name || '弟兄姊妹',
          author_code: u.public_id,
          song_ids: JSON.parse(String(row.song_ids_json || '[]')),
          plan: row.plan_json ? JSON.parse(String(row.plan_json)) : null,
        })),
      });
    }

    case 'tovcore_my_profile_code': {
      const u = requireSignedIn(auth);
      if (u.publicId) return ok(u.publicId);
      const code = generateShortNumericCode(6);
      await env.DB.prepare('UPDATE tovcore_users SET public_id = ? WHERE user_id = ?').bind(code, u.userId).run();
      return ok(code);
    }

    case 'tovcore_names_taken': {
      const names = Array.isArray(args.names) ? args.names.filter((x): x is string => typeof x === 'string').slice(0, 50) : [];
      if (!names.length) return ok([]);
      const ph = names.map(() => '?').join(',');
      const res = await env.DB.prepare(`SELECT display_name FROM tovcore_users WHERE display_name IN (${ph})`)
        .bind(...names)
        .all<{ display_name: string }>();
      return ok((res.results ?? []).map((r) => r.display_name));
    }

    case 'tovcore_publish_playlist': {
      const u = requireSignedIn(auth);
      const pid = String(args.pid || '').trim();
      const publish = Boolean(args.publish);
      const row = await env.DB.prepare('SELECT public_id FROM tovcore_playlists WHERE user_id = ? AND id = ? LIMIT 1')
        .bind(u.userId, pid)
        .first<{ public_id: string | null }>();
      if (!row) throw new Error('playlist_not_found');
      if (!publish) {
        await env.DB.prepare('UPDATE tovcore_playlists SET published_at = NULL WHERE user_id = ? AND id = ?')
          .bind(u.userId, pid)
          .run();
        return ok('');
      }
      const code = row.public_id || generateShortNumericCode(6);
      await env.DB.prepare('UPDATE tovcore_playlists SET public_id = ?, published_at = ? WHERE user_id = ? AND id = ?')
        .bind(code, nowIso, u.userId, pid)
        .run();
      return ok(code);
    }

    case 'tovcore_playlist_new_code': {
      const row = await env.DB.prepare('SELECT public_id FROM tovcore_playlists WHERE old_public_id = ? LIMIT 1')
        .bind(String(args.code || ''))
        .first<{ public_id: string | null }>();
      return ok(row?.public_id ?? null);
    }

    case 'tovcore_profile_new_code': {
      const row = await env.DB.prepare('SELECT public_id FROM tovcore_users WHERE old_public_id = ? LIMIT 1')
        .bind(String(args.code || ''))
        .first<{ public_id: string | null }>();
      return ok(row?.public_id ?? null);
    }

    // ── Counts, Votes, Popular Plays ─────────────────────────────────────
    case 'tovcore_reaction_counts': {
      const ids = Array.isArray(args.p_song_ids) ? args.p_song_ids.filter((x): x is string => typeof x === 'string').slice(0, 200) : [];
      if (!ids.length) return ok([]);
      const ph = ids.map(() => '?').join(',');
      const res = await env.DB.prepare(
        `SELECT song_id, kind, COUNT(*) AS n FROM tovcore_reactions WHERE song_id IN (${ph}) GROUP BY song_id, kind`,
      )
        .bind(...ids)
        .all<{ song_id: string; kind: string; n: number }>();
      return ok(res.results ?? []);
    }

    case 'tovcore_version_counts': {
      const res = await env.DB.prepare(
        'SELECT version, artist, COUNT(*) AS n FROM tovcore_version_votes WHERE song_id = ? GROUP BY version, artist ORDER BY n DESC',
      )
        .bind(String(args.p_song_id || ''))
        .all();
      return ok(res.results ?? []);
    }

    case 'tovcore_popular_plays':
      return ok(await computePopularPlaysD1(env.DB));

    case 'tovcore_tempo_overrides':
      return ok((await computeVoteTotalsD1(env.DB)).tempo);
    case 'tovcore_tempo_state':
      return ok((await computeVoteTotalsD1(env.DB)).tempoState);
    case 'tovcore_tag_overrides':
      return ok((await computeVoteTotalsD1(env.DB)).tag);
    case 'tovcore_tag_overrides_multi':
      return ok((await computeVoteTotalsD1(env.DB)).multi);
    case 'tovcore_version_tops':
      return ok((await computeVoteTotalsD1(env.DB)).tops);

    // ── Song Related, Follows, Feed, Listeners, Now Playing, Radio Style ─
    case 'tovcore_song_playlists': {
      const songId = String(args.p_song_id || '');
      const lim = Math.min(30, Math.max(1, Number(args.lim || 6)));
      const res = await env.DB.prepare(
        `SELECT p.public_id AS code, p.name, u.display_name AS author_name, u.public_id AS author_code
           FROM tovcore_playlist_adds a
           JOIN tovcore_playlists p ON p.user_id = a.user_id AND p.id = a.playlist_id
           JOIN tovcore_users u ON u.user_id = p.user_id
          WHERE a.song_id = ? AND p.public_id IS NOT NULL AND p.published_at IS NOT NULL AND p.deleted_at IS NULL
          ORDER BY a.created_at DESC LIMIT ?`,
      )
        .bind(songId, lim)
        .all();
      return ok(res.results ?? []);
    }

    case 'tovcore_song_listeners': {
      const songId = String(args.p_song_id || '');
      const lim = Math.min(30, Math.max(1, Number(args.lim || 12)));
      const res = await env.DB.prepare(
        `SELECT u.public_id AS code, COALESCE(u.display_name, '弟兄姊妹') AS name
           FROM tovcore_reactions r
           JOIN tovcore_users u ON u.user_id = r.user_id
          WHERE r.song_id = ? AND r.kind IN ('favorite','like') AND u.prefs_public = 1 AND u.public_id IS NOT NULL
          GROUP BY u.user_id
          ORDER BY MAX(r.created_at) DESC LIMIT ?`,
      )
        .bind(songId, lim)
        .all();
      return ok(res.results ?? []);
    }

    case 'tovcore_set_now_playing': {
      const u = requireSignedIn(auth);
      const song = String(args.song_id || args.p_song_id || '').trim();
      if (song) {
        await env.DB.prepare(
          `INSERT INTO tovcore_now_playing (user_id, song_id, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET song_id = excluded.song_id, updated_at = excluded.updated_at`,
        )
          .bind(u.userId, song, nowIso)
          .run();
      }
      return ok(true);
    }

    case 'tovcore_set_radio_style': {
      const u = requireSignedIn(auth);
      await env.DB.prepare('UPDATE tovcore_users SET radio_style = ? WHERE user_id = ?')
        .bind(JSON.stringify(args.style ?? args.p_style ?? null), u.userId)
        .run();
      return ok(true);
    }

    case 'tovcore_my_follows': {
      const u = requireSignedIn(auth);
      const res = await env.DB.prepare(
        `SELECT u.public_id AS code, COALESCE(u.display_name, '弟兄姊妹') AS name, f.social, f.radio
           FROM tovcore_follows f
           JOIN tovcore_users u ON u.user_id = f.followee_id
          WHERE f.follower_id = ? AND u.public_id IS NOT NULL`,
      )
        .bind(u.userId)
        .all<{ code: string; name: string; social: number; radio: number }>();
      return ok((res.results ?? []).map((r) => ({ ...r, social: Boolean(r.social), radio: Boolean(r.radio) })));
    }

    case 'tovcore_follow_set': {
      const u = requireSignedIn(auth);
      const target = await env.DB.prepare('SELECT user_id FROM tovcore_users WHERE public_id = ? LIMIT 1')
        .bind(String(args.code || ''))
        .first<{ user_id: string }>();
      if (!target || target.user_id === u.userId) return ok(false);
      const col = args.kind === 'radio' ? 'radio' : 'social';
      const val = args.on_ ? 1 : 0;
      await env.DB.prepare(
        `INSERT INTO tovcore_follows (follower_id, followee_id, ${col}, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(follower_id, followee_id) DO UPDATE SET ${col} = excluded.${col}`,
      )
        .bind(u.userId, target.user_id, val, nowIso)
        .run();
      await env.DB.prepare('DELETE FROM tovcore_follows WHERE follower_id = ? AND followee_id = ? AND social = 0 AND radio = 0')
        .bind(u.userId, target.user_id)
        .run();
      return ok(true);
    }

    case 'tovcore_listener':
    case 'tovcore_listener_radio': {
      const u = await env.DB.prepare(
        'SELECT user_id, public_id AS code, COALESCE(display_name, \'弟兄姊妹\') AS name, radio_style FROM tovcore_users WHERE public_id = ? AND prefs_public = 1 LIMIT 1',
      )
        .bind(String(args.code || ''))
        .first<{ user_id: string; code: string; name: string; radio_style: string | null }>();
      if (!u) return ok(null);
      const [rx, fl] = await Promise.all([
        env.DB.prepare('SELECT song_id, kind FROM tovcore_reactions WHERE user_id = ?').bind(u.user_id).all<{ song_id: string; kind: string }>(),
        env.DB.prepare('SELECT COUNT(*) AS n FROM tovcore_follows WHERE followee_id = ?').bind(u.user_id).first<{ n: number }>(),
      ]);
      const more = (rx.results ?? []).filter((r) => r.kind === 'more' || r.kind === 'favorite').map((r) => r.song_id);
      const skip = (rx.results ?? []).filter((r) => r.kind === 'skip').map((r) => r.song_id);
      return ok({
        code: u.code,
        name: u.name,
        mine: auth?.userId === u.user_id,
        followers: Number(fl?.n ?? 0),
        more,
        skip,
        style: u.radio_style ? JSON.parse(u.radio_style) : null,
      });
    }

    case 'tovcore_listeners': {
      const lim = Math.min(100, Math.max(1, Number(args.lim || 30)));
      const res = await env.DB.prepare(
        `SELECT u.public_id AS code, COALESCE(u.display_name, '弟兄姊妹') AS name,
                (SELECT COUNT(*) FROM tovcore_follows f WHERE f.followee_id = u.user_id) AS followers,
                (SELECT COUNT(*) FROM tovcore_reactions r WHERE r.user_id = u.user_id AND r.kind IN ('favorite','more')) AS more_n
           FROM tovcore_users u
          WHERE u.prefs_public = 1 AND u.public_id IS NOT NULL AND u.status = 'active'
          ORDER BY followers DESC, more_n DESC LIMIT ?`,
      )
        .bind(lim)
        .all();
      return ok(res.results ?? []);
    }

    case 'tovcore_feed': {
      const lim = Math.min(100, Math.max(1, Number(args.lim || 30)));
      const res = await env.DB.prepare(
        `SELECT p.public_id AS code, p.name, p.published_at AS at, u.public_id AS author_code, COALESCE(u.display_name,'弟兄姊妹') AS author_name, 'playlist' AS kind
           FROM tovcore_playlists p
           JOIN tovcore_users u ON u.user_id = p.user_id
          WHERE p.public_id IS NOT NULL AND p.published_at IS NOT NULL AND p.deleted_at IS NULL
          ORDER BY p.published_at DESC LIMIT ?`,
      )
        .bind(lim)
        .all();
      return ok(res.results ?? []);
    }

    // ── Blocks ───────────────────────────────────────────────────────────
    case 'tovcore_my_blocks': {
      const u = requireSignedIn(auth);
      const res = await env.DB.prepare(
        `SELECT b.blocked_handle AS handle, COALESCE(u.public_id, '') AS code, COALESCE(u.display_name, b.label, '弟兄姊妹') AS name
           FROM tovcore_blocks b
           LEFT JOIN tovcore_users u ON u.user_id = b.blocked_id
          WHERE b.blocker_id = ?
          ORDER BY b.created_at DESC`,
      )
        .bind(u.userId)
        .all();
      return ok(res.results ?? []);
    }

    case 'tovcore_block_user':
    case 'tovcore_block_objection_author':
    case 'tovcore_block_correction_author': {
      const u = requireSignedIn(auth);
      let targetId: string | null = null;
      if (fn === 'tovcore_block_user') {
        const r = await env.DB.prepare('SELECT user_id FROM tovcore_users WHERE public_id = ? LIMIT 1')
          .bind(String(args.p_code || ''))
          .first<{ user_id: string }>();
        targetId = r?.user_id ?? null;
      } else if (fn === 'tovcore_block_objection_author') {
        const r = await env.DB.prepare('SELECT user_id FROM tovcore_objections WHERE id = ? LIMIT 1')
          .bind(Number(args.p_id || 0))
          .first<{ user_id: string }>();
        targetId = r?.user_id ?? null;
      } else {
        const r = await env.DB.prepare('SELECT user_id FROM tovcore_corrections WHERE id = ? LIMIT 1')
          .bind(Number(args.p_id || 0))
          .first<{ user_id: string }>();
        targetId = r?.user_id ?? null;
      }
      if (!targetId || targetId === u.userId) return ok(false);
      await env.DB.prepare(
        `INSERT OR IGNORE INTO tovcore_blocks (blocker_id, blocked_id, blocked_handle, label, created_at)
         VALUES (?, ?, ?, '', ?)`,
      )
        .bind(u.userId, targetId, targetId.slice(0, 12), nowIso)
        .run();
      return ok(true);
    }

    case 'tovcore_unblock': {
      const u = requireSignedIn(auth);
      await env.DB.prepare('DELETE FROM tovcore_blocks WHERE blocker_id = ? AND blocked_handle = ?')
        .bind(u.userId, String(args.p_handle || ''))
        .run();
      return ok(true);
    }
  }
  return null;
}
