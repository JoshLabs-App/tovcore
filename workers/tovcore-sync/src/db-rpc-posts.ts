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
export async function rpcPosts(fn: string, ctx: DbRpcContext): Promise<Response | null> {
  const { request, env, body, args, auth, nowIso, ok } = ctx;
  void request; void body; void nowIso; void ok;
  switch (fn) {
    // ── Posts, Feedback, Reports, Contributions ──────────────────────────
    case 'tovcore_posts_list':
    case 'tovcore_feedback_list': {
      const lim = Math.min(100, Math.max(1, Number(args.lim || 30)));
      const isFeedback = fn === 'tovcore_feedback_list' ? 1 : 0;
      const where: string[] = ['p.is_feedback = ?', 'p.deleted_at IS NULL'];
      const binds: unknown[] = [isFeedback];
      if (isFeedback && args.p_admin) {
        requireAdmin(auth);
      } else if (isFeedback) {
        if (auth) {
          where.push(`(p.status = 'visible' OR p.user_id = ?)`);
          binds.push(auth.userId);
        } else {
          where.push(`p.status = 'visible'`);
        }
      } else {
        where.push(`p.status = 'visible'`);
      }
      if (args.before) {
        where.push('p.created_at < ?');
        binds.push(String(args.before));
      }
      if (args.p_song) {
        where.push('p.song_id = ?');
        binds.push(String(args.p_song));
      }
      if (args.p_q) {
        where.push('p.body LIKE ?');
        binds.push(`%${String(args.p_q)}%`);
      }
      const res = await env.DB.prepare(
        `SELECT p.id, p.body, p.song_id AS song, p.tags_json, p.scripture, p.is_feedback, p.screenshots_json,
                p.created_at, p.edited_at, p.deleted_at, p.status, p.reply_n AS replies, p.amen_n AS amens,
                u.public_id AS code, COALESCE(u.display_name,'弟兄姊妹') AS name,
                CASE WHEN p.user_id = ? THEN 1 ELSE 0 END AS mine,
                EXISTS(SELECT 1 FROM tovcore_post_amens a WHERE a.kind='post' AND a.target=p.id AND a.user_id=?) AS my_amen,
                EXISTS(SELECT 1 FROM tovcore_post_saves s WHERE s.post_id=p.id AND s.user_id=?) AS saved
           FROM tovcore_posts p
           LEFT JOIN tovcore_users u ON u.user_id = p.user_id
          WHERE ${where.join(' AND ')}
          ORDER BY p.created_at DESC LIMIT ?`,
      )
        .bind(auth?.userId ?? '', auth?.userId ?? '', auth?.userId ?? '', ...binds, lim)
        .all<Record<string, unknown>>();
      return ok(
        (res.results ?? []).map((r) => ({
          ...r,
          is_feedback: Boolean(r.is_feedback),
          deleted: Boolean(r.deleted_at),
          hidden: r.status === 'hidden',
          mine: Boolean(r.mine),
          my_amen: Boolean(r.my_amen),
          saved: Boolean(r.saved),
          tags: JSON.parse(String(r.tags_json || '[]')),
          screenshots: JSON.parse(String(r.screenshots_json || '[]')),
        })),
      );
    }

    case 'tovcore_post_get': {
      const id = Number(args.p_id || 0);
      const isAdmin = Boolean(auth && auth.isAdmin && !auth.isTv);
      const uid = auth?.userId ?? '';
      const postVisSql = isAdmin
        ? 'WHERE p.id = ?'
        : uid
          ? `WHERE p.id = ? AND p.deleted_at IS NULL AND (p.status = 'visible' OR p.user_id = ?)`
          : `WHERE p.id = ? AND p.deleted_at IS NULL AND p.status = 'visible'`;
      const postBinds = isAdmin ? [uid, uid, uid, id] : uid ? [uid, uid, uid, id, uid] : [uid, uid, uid, id];
      const p = await env.DB.prepare(
        `SELECT p.id, p.body, p.song_id AS song, p.tags_json, p.scripture, p.is_feedback, p.screenshots_json,
                p.created_at, p.edited_at, p.deleted_at, p.status, p.reply_n AS replies, p.amen_n AS amens,
                u.public_id AS code, COALESCE(u.display_name,'弟兄姊妹') AS name,
                CASE WHEN p.user_id = ? THEN 1 ELSE 0 END AS mine,
                EXISTS(SELECT 1 FROM tovcore_post_amens a WHERE a.kind='post' AND a.target=p.id AND a.user_id=?) AS my_amen,
                EXISTS(SELECT 1 FROM tovcore_post_saves s WHERE s.post_id=p.id AND s.user_id=?) AS saved
           FROM tovcore_posts p
           LEFT JOIN tovcore_users u ON u.user_id = p.user_id
          ${postVisSql} LIMIT 1`,
      )
        .bind(...postBinds)
        .first<Record<string, unknown>>();
      if (!p) return ok(null);
      const replyVisSql = isAdmin
        ? 'WHERE r.post_id = ?'
        : uid
          ? `WHERE r.post_id = ? AND r.deleted_at IS NULL AND (r.status = 'visible' OR r.user_id = ?)`
          : `WHERE r.post_id = ? AND r.deleted_at IS NULL AND r.status = 'visible'`;
      const replyBinds = isAdmin ? [uid, uid, id] : uid ? [uid, uid, id, uid] : [uid, uid, id];
      const floors = await env.DB.prepare(
        `SELECT r.id, r.floor, r.body, r.deleted_at, r.status, r.created_at, r.edited_at, r.amen_n AS amens,
                u.public_id AS code, COALESCE(u.display_name,'弟兄姊妹') AS name,
                CASE WHEN r.user_id = ? THEN 1 ELSE 0 END AS mine,
                EXISTS(SELECT 1 FROM tovcore_post_amens a WHERE a.kind='reply' AND a.target=r.id AND a.user_id=?) AS my_amen
           FROM tovcore_post_replies r
           LEFT JOIN tovcore_users u ON u.user_id = r.user_id
          ${replyVisSql} ORDER BY r.floor ASC`,
      )
        .bind(...replyBinds)
        .all<Record<string, unknown>>();
      return ok({
        ...p,
        is_feedback: Boolean(p.is_feedback),
        deleted: Boolean(p.deleted_at),
        hidden: p.status === 'hidden',
        mine: Boolean(p.mine),
        my_amen: Boolean(p.my_amen),
        saved: Boolean(p.saved),
        tags: JSON.parse(String(p.tags_json || '[]')),
        screenshots: JSON.parse(String(p.screenshots_json || '[]')),
        floors: (floors.results ?? []).map((f) => ({
          ...f,
          deleted: Boolean(f.deleted_at),
          hidden: f.status === 'hidden',
          mine: Boolean(f.mine),
          my_amen: Boolean(f.my_amen),
          quote: null,
        })),
      });
    }

    case 'tovcore_post_create':
    case 'tovcore_feedback_submit': {
      const u = requireSignedIn(auth);
      requireNotBanned(u);
      const text = String(args.p_body || '').trim();
      if (text.length < 2) throw new Error('too_short');
      const isFeedback = fn === 'tovcore_feedback_submit' ? 1 : 0;
      if (!isFeedback && SPAM_RE.test(text)) throw new Error('spam');
      const reqId = typeof args.p_request_id === 'string' && args.p_request_id.trim() ? args.p_request_id.trim() : null;
      if (reqId) {
        const existing = await env.DB.prepare('SELECT id FROM tovcore_posts WHERE user_id = ? AND feedback_request_id = ? LIMIT 1')
          .bind(u.userId, reqId)
          .first<{ id: number }>();
        if (existing) return ok(existing.id);
      }
      const tags = [...new Set((text.match(/#([^\s#]{1,20})/g) ?? []).map((x) => x.slice(1)))].slice(0, 5);
      const shots = Array.isArray(args.p_screenshots) ? args.p_screenshots.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
      const res = await env.DB.prepare(
        `INSERT INTO tovcore_posts (user_id, song_id, body, tags_json, scripture, is_feedback, screenshots_json, feedback_request_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'visible', ?)`,
      )
        .bind(
          u.userId,
          args.p_song ? String(args.p_song) : null,
          text.slice(0, 4000),
          JSON.stringify(tags),
          args.p_scripture ? String(args.p_scripture).slice(0, 80) : null,
          isFeedback,
          JSON.stringify(shots),
          reqId,
          nowIso,
        )
        .run();
      return ok(Number(res.meta?.last_row_id ?? 0));
    }

    case 'tovcore_post_reply': {
      const u = requireSignedIn(auth);
      requireNotBanned(u);
      const postId = Number(args.p_post || 0);
      const text = String(args.p_body || '').trim();
      if (text.length < 1) throw new Error('too_short');
      if (SPAM_RE.test(text)) throw new Error('spam');
      const maxF = await env.DB.prepare('SELECT COALESCE(MAX(floor), 0) AS m FROM tovcore_post_replies WHERE post_id = ?')
        .bind(postId)
        .first<{ m: number }>();
      const floor = Number(maxF?.m ?? 0) + 1;
      const res = await env.DB.prepare(
        `INSERT INTO tovcore_post_replies (post_id, floor, user_id, quote_floor, body, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'visible', ?)`,
      )
        .bind(postId, floor, u.userId, args.p_quote ? Number(args.p_quote) : null, text.slice(0, 2000), nowIso)
        .run();
      await env.DB.prepare('UPDATE tovcore_posts SET reply_n = reply_n + 1 WHERE id = ?').bind(postId).run();
      return ok(Number(res.meta?.last_row_id ?? 0));
    }

    case 'tovcore_post_edit': {
      const u = requireSignedIn(auth);
      const table = args.p_kind === 'reply' ? 'tovcore_post_replies' : 'tovcore_posts';
      await env.DB.prepare(`UPDATE ${table} SET body = ?, edited_at = ? WHERE id = ? AND user_id = ?`)
        .bind(String(args.p_body || '').trim().slice(0, 4000), nowIso, Number(args.p_id || 0), u.userId)
        .run();
      return ok(null);
    }

    case 'tovcore_post_delete': {
      const u = requireSignedIn(auth);
      const table = args.p_kind === 'reply' ? 'tovcore_post_replies' : 'tovcore_posts';
      await env.DB.prepare(`UPDATE ${table} SET deleted_at = ? WHERE id = ? AND user_id = ?`)
        .bind(nowIso, Number(args.p_id || 0), u.userId)
        .run();
      return ok(null);
    }

    case 'tovcore_post_amen': {
      const u = requireSignedIn(auth);
      const kind = args.p_kind === 'reply' ? 'reply' : 'post';
      const id = Number(args.p_id || 0);
      if (args.p_on) {
        await env.DB.prepare('INSERT OR IGNORE INTO tovcore_post_amens (kind, target, user_id, created_at) VALUES (?, ?, ?, ?)')
          .bind(kind, id, u.userId, nowIso)
          .run();
      } else {
        await env.DB.prepare('DELETE FROM tovcore_post_amens WHERE kind = ? AND target = ? AND user_id = ?')
          .bind(kind, id, u.userId)
          .run();
      }
      const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM tovcore_post_amens WHERE kind = ? AND target = ?')
        .bind(kind, id)
        .first<{ n: number }>();
      const n = Number(cnt?.n ?? 0);
      const table = kind === 'reply' ? 'tovcore_post_replies' : 'tovcore_posts';
      await env.DB.prepare(`UPDATE ${table} SET amen_n = ? WHERE id = ?`).bind(n, id).run();
      return ok(n);
    }

    case 'tovcore_post_save': {
      const u = requireSignedIn(auth);
      const id = Number(args.p_id || 0);
      if (args.p_on) {
        await env.DB.prepare('INSERT OR IGNORE INTO tovcore_post_saves (user_id, post_id, created_at) VALUES (?, ?, ?)')
          .bind(u.userId, id, nowIso)
          .run();
      } else {
        await env.DB.prepare('DELETE FROM tovcore_post_saves WHERE user_id = ? AND post_id = ?').bind(u.userId, id).run();
      }
      return ok(Boolean(args.p_on));
    }

    case 'tovcore_post_report': {
      const u = requireSignedIn(auth);
      const kind = args.p_kind === 'reply' ? 'reply' : 'post';
      const id = Number(args.p_id || 0);
      await env.DB.prepare('INSERT OR IGNORE INTO tovcore_post_reports (kind, target, user_id, reason, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(kind, id, u.userId, String(args.p_reason || '').slice(0, 200), nowIso)
        .run();
      return ok(true);
    }

    case 'tovcore_post_moderate': {
      requireAdmin(auth);
      const table = args.p_kind === 'reply' ? 'tovcore_post_replies' : 'tovcore_posts';
      await env.DB.prepare(`UPDATE ${table} SET status = ? WHERE id = ?`)
        .bind(args.p_hide ? 'hidden' : 'visible', Number(args.p_id || 0))
        .run();
      return ok(null);
    }

    case 'tovcore_post_tags_top':
    case 'tovcore_post_mentions':
      return ok([]);
    case 'tovcore_post_unread':
      return ok(0);
    case 'tovcore_post_mark_seen': {
      const u = requireSignedIn(auth);
      await env.DB.prepare(
        `INSERT INTO tovcore_post_seen (user_id, seen_at) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET seen_at = excluded.seen_at`,
      )
        .bind(u.userId, nowIso)
        .run();
      return ok(null);
    }

    case 'tovcore_my_contribution_points': {
      const u = requireSignedIn(auth);
      const r = await env.DB.prepare('SELECT COALESCE(SUM(points), 0) AS n FROM tovcore_contrib WHERE user_id = ?')
        .bind(u.userId)
        .first<{ n: number }>();
      return ok(Number(r?.n ?? 0));
    }

    case 'tovcore_reports_pending_count': {
      requireAdmin(auth);
      const tables = [
        'tovcore_lyric_reports',
        'tovcore_objection_reports',
        'tovcore_artist_warning_reports',
        'tovcore_correction_reports',
        'tovcore_original_reports',
        'tovcore_post_reports',
        'tovcore_revision_reports',
        'tovcore_song_link_reports',
        'tovcore_community_song_reports',
      ];
      const counts = await Promise.all(
        tables.map((tb) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${tb} WHERE handled_at IS NULL`).first<{ n: number }>()),
      );
      return ok(counts.reduce((acc, r) => acc + Number(r?.n ?? 0), 0));
    }

    case 'tovcore_reports_pending':
    case 'tovcore_post_reports_pending': {
      requireAdmin(auth);
      const postOnly = fn === 'tovcore_post_reports_pending';
      type PendingRow = {
        kind: string;
        id: string;
        n: number;
        last: string;
        reasons_raw: string | null;
        body: string | null;
        author: string | null;
        author_id: string | null;
        song: string | null;
        post: number | null;
        hidden: number;
        banned: number;
      };
      const queries: Array<Promise<{ results?: PendingRow[] }>> = [
        env.DB.prepare(
          `SELECT r.kind, CAST(r.target AS TEXT) AS id, COUNT(*) AS n, MAX(r.created_at) AS last,
                  GROUP_CONCAT(r.reason, '') AS reasons_raw,
                  substr(COALESCE(p.body, pr.body, ''), 1, 400) AS body,
                  COALESCE(u.display_name, '弟兄姊妹') AS author,
                  COALESCE(p.user_id, pr.user_id) AS author_id,
                  COALESCE(p.song_id, p2.song_id) AS song,
                  COALESCE(pr.post_id, p.id) AS post,
                  CASE WHEN COALESCE(p.status, pr.status) = 'hidden' THEN 1 ELSE 0 END AS hidden,
                  EXISTS(SELECT 1 FROM tovcore_banned_users b WHERE b.user_id = COALESCE(p.user_id, pr.user_id)) AS banned
             FROM tovcore_post_reports r
             LEFT JOIN tovcore_posts p ON r.kind = 'post' AND p.id = r.target
             LEFT JOIN tovcore_post_replies pr ON r.kind = 'reply' AND pr.id = r.target
             LEFT JOIN tovcore_posts p2 ON pr.post_id = p2.id
             LEFT JOIN tovcore_users u ON u.user_id = COALESCE(p.user_id, pr.user_id)
            WHERE r.handled_at IS NULL
            GROUP BY r.kind, r.target`,
        ).all<PendingRow>(),
      ];
      if (!postOnly) {
        queries.push(
          env.DB.prepare(
            `SELECT 'lyric' AS kind, CAST(r.lyric_id AS TEXT) AS id, COUNT(*) AS n, MAX(r.created_at) AS last,
                    GROUP_CONCAT(r.reason, '') AS reasons_raw,
                    substr(COALESCE(l.body, ''), 1, 400) AS body,
                    COALESCE(u.display_name, '弟兄姊妹') AS author, l.user_id AS author_id,
                    l.song_id AS song, NULL AS post,
                    CASE WHEN l.status = 'hidden' THEN 1 ELSE 0 END AS hidden,
                    EXISTS(SELECT 1 FROM tovcore_banned_users b WHERE b.user_id = l.user_id) AS banned
               FROM tovcore_lyric_reports r
               LEFT JOIN tovcore_lyrics l ON l.id = r.lyric_id
               LEFT JOIN tovcore_users u ON u.user_id = l.user_id
              WHERE r.handled_at IS NULL GROUP BY r.lyric_id`,
          ).all<PendingRow>(),
          env.DB.prepare(
            `SELECT 'objection' AS kind, CAST(r.objection_id AS TEXT) AS id, COUNT(*) AS n, MAX(r.created_at) AS last,
                    GROUP_CONCAT(r.reason, '') AS reasons_raw,
                    substr(COALESCE(o.reason, ''), 1, 400) AS body,
                    COALESCE(u.display_name, '弟兄姊妹') AS author, o.user_id AS author_id,
                    o.song_id AS song, NULL AS post,
                    CASE WHEN o.status = 'hidden' THEN 1 ELSE 0 END AS hidden,
                    EXISTS(SELECT 1 FROM tovcore_banned_users b WHERE b.user_id = o.user_id) AS banned
               FROM tovcore_objection_reports r
               LEFT JOIN tovcore_objections o ON o.id = r.objection_id
               LEFT JOIN tovcore_users u ON u.user_id = o.user_id
              WHERE r.handled_at IS NULL GROUP BY r.objection_id`,
          ).all<PendingRow>(),
          env.DB.prepare(
            `SELECT 'artist_warning' AS kind, CAST(r.warning_id AS TEXT) AS id, COUNT(*) AS n, MAX(r.created_at) AS last,
                    GROUP_CONCAT(r.reason, '') AS reasons_raw,
                    COALESCE(w.artist, '') || '：' || substr(COALESCE(w.summary, ''), 1, 380) AS body,
                    COALESCE(u.display_name, '弟兄姊妹') AS author, w.user_id AS author_id,
                    NULL AS song, NULL AS post,
                    CASE WHEN w.status = 'hidden' THEN 1 ELSE 0 END AS hidden,
                    EXISTS(SELECT 1 FROM tovcore_banned_users b WHERE b.user_id = w.user_id) AS banned
               FROM tovcore_artist_warning_reports r
               LEFT JOIN tovcore_artist_warnings w ON w.id = r.warning_id
               LEFT JOIN tovcore_users u ON u.user_id = w.user_id
              WHERE r.handled_at IS NULL GROUP BY r.warning_id`,
          ).all<PendingRow>(),
          env.DB.prepare(
            `SELECT 'correction' AS kind, CAST(r.correction_id AS TEXT) AS id, COUNT(*) AS n, MAX(r.created_at) AS last,
                    GROUP_CONCAT(r.reason, '') AS reasons_raw,
                    COALESCE(c.field, '') || ' → ' || substr(COALESCE(c.suggestion, ''), 1, 300) AS body,
                    COALESCE(u.display_name, '弟兄姊妹') AS author, c.user_id AS author_id,
                    CASE WHEN c.kind = 'song' THEN c.target ELSE NULL END AS song, NULL AS post,
                    CASE WHEN c.status = 'hidden' THEN 1 ELSE 0 END AS hidden,
                    EXISTS(SELECT 1 FROM tovcore_banned_users b WHERE b.user_id = c.user_id) AS banned
               FROM tovcore_correction_reports r
               LEFT JOIN tovcore_corrections c ON c.id = r.correction_id
               LEFT JOIN tovcore_users u ON u.user_id = c.user_id
              WHERE r.handled_at IS NULL GROUP BY r.correction_id`,
          ).all<PendingRow>(),
          env.DB.prepare(
            `SELECT 'original' AS kind, CAST(r.original_id AS TEXT) AS id, COUNT(*) AS n, MAX(r.created_at) AS last,
                    GROUP_CONCAT(r.reason, '') AS reasons_raw,
                    COALESCE(o.title, '') || char(10) || substr(COALESCE(o.lyrics, ''), 1, 360) AS body,
                    COALESCE(u.display_name, '弟兄姊妹') AS author, o.user_id AS author_id,
                    NULL AS song, NULL AS post,
                    CASE WHEN o.status = 'hidden' THEN 1 ELSE 0 END AS hidden,
                    EXISTS(SELECT 1 FROM tovcore_banned_users b WHERE b.user_id = o.user_id) AS banned
               FROM tovcore_original_reports r
               LEFT JOIN tovcore_originals o ON o.id = r.original_id
               LEFT JOIN tovcore_users u ON u.user_id = o.user_id
              WHERE r.handled_at IS NULL GROUP BY r.original_id`,
          ).all<PendingRow>(),
          env.DB.prepare(
            `SELECT 'revision' AS kind, CAST(r.revision_id AS TEXT) AS id, COUNT(*) AS n, MAX(r.created_at) AS last,
                    GROUP_CONCAT(r.reason, '') AS reasons_raw,
                    COALESCE(rv.field, '') || ' = ' || substr(COALESCE(rv.new_value, ''), 1, 300) AS body,
                    COALESCE(u.display_name, '弟兄姊妹') AS author, rv.user_id AS author_id,
                    CASE WHEN rv.kind = 'song' THEN rv.target ELSE NULL END AS song, NULL AS post,
                    CASE WHEN rv.status IN ('voided', 'reverted') THEN 1 ELSE 0 END AS hidden,
                    EXISTS(SELECT 1 FROM tovcore_banned_users b WHERE b.user_id = rv.user_id) AS banned
               FROM tovcore_revision_reports r
               LEFT JOIN tovcore_revisions rv ON rv.id = r.revision_id
               LEFT JOIN tovcore_users u ON u.user_id = rv.user_id
              WHERE r.handled_at IS NULL GROUP BY r.revision_id`,
          ).all<PendingRow>(),
          env.DB.prepare(
            `SELECT 'song_link' AS kind, CAST(r.link_id AS TEXT) AS id, COUNT(*) AS n, MAX(r.created_at) AS last,
                    GROUP_CONCAT(r.reason, '') AS reasons_raw,
                    substr(COALESCE(l.url, ''), 1, 300) AS body,
                    COALESCE(u.display_name, '弟兄姊妹') AS author, l.user_id AS author_id,
                    l.song_id AS song, NULL AS post,
                    CASE WHEN l.status = 'hidden' THEN 1 ELSE 0 END AS hidden,
                    EXISTS(SELECT 1 FROM tovcore_banned_users b WHERE b.user_id = l.user_id) AS banned
               FROM tovcore_song_link_reports r
               LEFT JOIN tovcore_song_links l ON l.id = r.link_id
               LEFT JOIN tovcore_users u ON u.user_id = l.user_id
              WHERE r.handled_at IS NULL GROUP BY r.link_id`,
          ).all<PendingRow>(),
          env.DB.prepare(
            `SELECT 'community_song' AS kind, r.song_id AS id, COUNT(*) AS n, MAX(r.created_at) AS last,
                    GROUP_CONCAT(r.reason, '') AS reasons_raw,
                    COALESCE(c.title, r.song_id) || CASE WHEN c.artist != '' THEN ' · ' || c.artist ELSE '' END AS body,
                    COALESCE(u.display_name, c.author_name, '弟兄姊妹') AS author, c.user_id AS author_id,
                    r.song_id AS song, NULL AS post,
                    CASE WHEN c.status IN ('hidden', 'removed', 'withdrawn') THEN 1 ELSE 0 END AS hidden,
                    EXISTS(SELECT 1 FROM tovcore_banned_users b WHERE b.user_id = c.user_id) AS banned
               FROM tovcore_community_song_reports r
               LEFT JOIN tovcore_community_songs c ON c.song_id = r.song_id
               LEFT JOIN tovcore_users u ON u.user_id = c.user_id
              WHERE r.handled_at IS NULL GROUP BY r.song_id`,
          ).all<PendingRow>(),
        );
      }
      const batches = await Promise.all(queries);
      const merged = batches
        .flatMap((b) => b.results ?? [])
        .sort((a, b) => String(b.last || '').localeCompare(String(a.last || '')))
        .map((x) => ({
          kind: x.kind,
          id: x.id,
          n: Number(x.n || 0),
          last: x.last,
          reasons: x.reasons_raw ? x.reasons_raw.split('').filter(Boolean) : [],
          body: x.body,
          author: x.author,
          author_id: x.author_id,
          song: x.song,
          post: x.post,
          hidden: Boolean(x.hidden),
          banned: Boolean(x.banned),
        }));
      return ok(merged);
    }

    case 'tovcore_report_act': {
      requireAdmin(auth);
      const kind = String(args.p_kind || '');
      const id = String(args.p_id || '');
      const action = String(args.p_action || '');
      if (!['hide', 'ignore', 'restore'].includes(action)) {
        throw Object.assign(new Error('bad_action'), { status: 400 });
      }
      const hide = action === 'hide';
      const doStatus = action === 'hide' || action === 'restore';
      const numId = Number(id);
      switch (kind) {
        case 'post':
        case 'reply': {
          const table = kind === 'reply' ? 'tovcore_post_replies' : 'tovcore_posts';
          if (doStatus) {
            await env.DB.prepare(`UPDATE ${table} SET status = ? WHERE id = ?`).bind(hide ? 'hidden' : 'visible', numId).run();
          }
          if (action !== 'restore') {
            await env.DB.prepare('UPDATE tovcore_post_reports SET handled_at = ? WHERE kind = ? AND target = ? AND handled_at IS NULL')
              .bind(nowIso, kind, numId)
              .run();
          }
          break;
        }
        case 'lyric':
          if (doStatus) await env.DB.prepare('UPDATE tovcore_lyrics SET status = ? WHERE id = ?').bind(hide ? 'hidden' : 'visible', numId).run();
          if (action !== 'restore') await env.DB.prepare('UPDATE tovcore_lyric_reports SET handled_at = ? WHERE lyric_id = ? AND handled_at IS NULL').bind(nowIso, numId).run();
          break;
        case 'objection':
          if (doStatus) await env.DB.prepare('UPDATE tovcore_objections SET status = ? WHERE id = ?').bind(hide ? 'hidden' : 'visible', numId).run();
          if (action !== 'restore') await env.DB.prepare('UPDATE tovcore_objection_reports SET handled_at = ? WHERE objection_id = ? AND handled_at IS NULL').bind(nowIso, numId).run();
          break;
        case 'artist_warning':
          if (doStatus) await env.DB.prepare('UPDATE tovcore_artist_warnings SET status = ? WHERE id = ?').bind(hide ? 'hidden' : 'visible', numId).run();
          if (action !== 'restore') await env.DB.prepare('UPDATE tovcore_artist_warning_reports SET handled_at = ? WHERE warning_id = ? AND handled_at IS NULL').bind(nowIso, numId).run();
          break;
        case 'correction':
          if (doStatus) await env.DB.prepare('UPDATE tovcore_corrections SET status = ? WHERE id = ?').bind(hide ? 'hidden' : 'visible', numId).run();
          if (action !== 'restore') await env.DB.prepare('UPDATE tovcore_correction_reports SET handled_at = ? WHERE correction_id = ? AND handled_at IS NULL').bind(nowIso, numId).run();
          break;
        case 'original':
          if (doStatus) await env.DB.prepare('UPDATE tovcore_originals SET status = ? WHERE id = ?').bind(hide ? 'hidden' : 'visible', numId).run();
          if (action !== 'restore') await env.DB.prepare('UPDATE tovcore_original_reports SET handled_at = ? WHERE original_id = ? AND handled_at IS NULL').bind(nowIso, numId).run();
          break;
        case 'revision':
          if (doStatus) await env.DB.prepare('UPDATE tovcore_revisions SET status = ? WHERE id = ?').bind(hide ? 'voided' : 'active', numId).run();
          if (action !== 'restore') await env.DB.prepare('UPDATE tovcore_revision_reports SET handled_at = ? WHERE revision_id = ? AND handled_at IS NULL').bind(nowIso, numId).run();
          break;
        case 'song_link':
          if (doStatus) await env.DB.prepare('UPDATE tovcore_song_links SET status = ? WHERE id = ?').bind(hide ? 'hidden' : 'visible', numId).run();
          if (action !== 'restore') await env.DB.prepare('UPDATE tovcore_song_link_reports SET handled_at = ? WHERE link_id = ? AND handled_at IS NULL').bind(nowIso, numId).run();
          break;
        case 'community_song':
          if (doStatus) {
            await env.DB.prepare('UPDATE tovcore_community_songs SET status = ?, updated_at = ? WHERE song_id = ?')
              .bind(hide ? 'removed' : 'active', nowIso, id)
              .run();
          }
          if (action !== 'restore') {
            await env.DB.prepare('UPDATE tovcore_community_song_reports SET handled_at = ? WHERE song_id = ? AND handled_at IS NULL')
              .bind(nowIso, id)
              .run();
          }
          break;
        default:
          throw Object.assign(new Error(`bad_kind:${kind}`), { status: 400 });
      }
      return ok(null);
    }

    case 'tovcore_season_vote': {
      const u = requireSignedIn(auth);
      if (u.isTv) throw Object.assign(new Error('tv_session_forbidden'), { status: 403 });
      const votes = Array.isArray(args.p_votes) ? (args.p_votes as Array<Record<string, unknown>>) : [];
      if (votes.length > 500) throw Object.assign(new Error('too_many_votes'), { status: 400 });
      const ALLOWED_SEASONS = new Set([
        'CHRISTMAS', 'PASSION_EASTER', 'NEW_YEAR', 'THANKSGIVING',
        'WEDDING', 'MEMORIAL', 'BAPTISM', 'NONE',
      ]);
      let count = 0;
      for (const v of votes) {
        const song = String(v.song || '').trim();
        const val = String(v.value ?? '').trim();
        if (!song || song.length > 64) continue;
        if (val === '') {
          await env.DB.prepare('DELETE FROM tovcore_season_votes WHERE user_id = ? AND song_id = ?')
            .bind(u.userId, song)
            .run();
          count++;
        } else if (ALLOWED_SEASONS.has(val)) {
          await env.DB.prepare(
            `INSERT INTO tovcore_season_votes (song_id, user_id, value, updated_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(song_id, user_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          )
            .bind(song, u.userId, val, nowIso)
            .run();
          count++;
        }
      }
      return ok(count);
    }

    // ── Legacy Reco Taste Sync RPCs (compat with web/src/lib/reco.ts) ────
    case 'tovcore_reco_ingest': {
      const u = requireSignedIn(auth);
      const events = Array.isArray(args.p_events) ? (args.p_events as Array<Record<string, unknown>>) : [];
      for (const ev of events) {
        const songId = String(ev.song_id || ev.s || '').trim();
        if (songId) {
          await env.DB.prepare(
            `INSERT INTO tovcore_listen_songs (user_id, song_id, plays, updated_at) VALUES (?, ?, 1, ?)
             ON CONFLICT(user_id, song_id) DO UPDATE SET plays = plays + 1, updated_at = excluded.updated_at`,
          )
            .bind(u.userId, songId, nowIso)
            .run();
        }
      }
      return ok({ ok: true });
    }

    case 'tovcore_reco_taste_put': {
      const u = requireSignedIn(auth);
      const rows = Array.isArray(args.p_rows) ? (args.p_rows as Array<Record<string, unknown>>) : [];
      for (const r of rows) {
        await env.DB.prepare(
          `INSERT INTO tovcore_reco_taste (user_id, feature, value, weight, evidence, sticky, pinned, ignored, seq, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
           ON CONFLICT(user_id, feature, value) DO UPDATE SET
             weight = excluded.weight, evidence = excluded.evidence, sticky = excluded.sticky,
             pinned = excluded.pinned, ignored = excluded.ignored, seq = tovcore_reco_taste.seq + 1, updated_at = excluded.updated_at`,
        )
          .bind(
            u.userId,
            String(r.f || ''),
            String(r.v || ''),
            Number(r.w || 0),
            Number(r.n || 0),
            r.s ? 1 : 0,
            r.p ? 1 : 0,
            r.i ? 1 : 0,
            nowIso,
          )
          .run();
      }
      return ok({ ok: true });
    }

    case 'tovcore_reco_evidence_put': {
      const u = requireSignedIn(auth);
      const dev = String(args.p_device || 'web').slice(0, 64);
      const rows = Array.isArray(args.p_rows) ? (args.p_rows as Array<Record<string, unknown>>) : [];
      for (const r of rows) {
        await env.DB.prepare(
          `INSERT INTO tovcore_reco_evidence_daily (user_id, device, feature, day, payload_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, device, feature, day) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
        )
          .bind(u.userId, dev, String(r.k || ''), String(r.d || ''), JSON.stringify(r), nowIso)
          .run();
      }
      return ok({ ok: true });
    }

    case 'tovcore_reco_pull': {
      const u = requireSignedIn(auth);
      const rows = await env.DB.prepare('SELECT feature AS f, value AS v, weight AS w, evidence AS n, sticky AS s, pinned AS p, ignored AS i, seq, updated_at AS t FROM tovcore_reco_taste WHERE user_id = ?')
        .bind(u.userId)
        .all();
      return ok({ taste: rows.results ?? [], seq: 0 });
    }
  }
  return null;
}
