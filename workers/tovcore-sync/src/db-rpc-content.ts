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
export async function rpcContent(fn: string, ctx: DbRpcContext): Promise<Response | null> {
  const { request, env, body, args, auth, nowIso, ok } = ctx;
  void request; void body; void nowIso; void ok;
  switch (fn) {
    // ── Originals ────────────────────────────────────────────────────────
    case 'tovcore_originals_list': {
      const lim = Math.min(200, Math.max(1, Number(args.lim || 100)));
      const res = await env.DB.prepare(
        `SELECT o.id, o.code, o.title, o.credits, o.lang, o.lyrics, o.chords, o.note, o.audio_path, o.score_paths_json,
                o.created_at, o.updated_at, COALESCE(u.display_name,'弟兄姊妹') AS author_name, u.public_id AS author_code,
                CASE WHEN o.user_id = ? THEN 1 ELSE 0 END AS mine
           FROM tovcore_originals o
           LEFT JOIN tovcore_users u ON u.user_id = o.user_id
          WHERE o.status = 'visible'
          ORDER BY o.created_at DESC LIMIT ?`,
      )
        .bind(auth?.userId ?? '', lim)
        .all<Record<string, unknown>>();
      return ok((res.results ?? []).map((r) => ({ ...r, score_paths: JSON.parse(String(r.score_paths_json || '[]')), mine: Boolean(r.mine) })));
    }

    case 'tovcore_original': {
      const code = String(args.code || '').trim();
      const r = await env.DB.prepare(
        `SELECT o.id, o.code, o.title, o.credits, o.lang, o.lyrics, o.chords, o.note, o.audio_path, o.score_paths_json,
                o.created_at, o.updated_at, COALESCE(u.display_name,'弟兄姊妹') AS author_name, u.public_id AS author_code,
                CASE WHEN o.user_id = ? THEN 1 ELSE 0 END AS mine
           FROM tovcore_originals o
           LEFT JOIN tovcore_users u ON u.user_id = o.user_id
          WHERE o.code = ? AND (o.status = 'visible' OR o.user_id = ?) LIMIT 1`,
      )
        .bind(auth?.userId ?? '', code, auth?.userId ?? '')
        .first<Record<string, unknown>>();
      if (!r) return ok(null);
      return ok({ ...r, score_paths: JSON.parse(String(r.score_paths_json || '[]')), mine: Boolean(r.mine) });
    }

    case 'tovcore_report_original': {
      const u = requireSignedIn(auth);
      await env.DB.prepare(
        `INSERT OR IGNORE INTO tovcore_original_reports (original_id, user_id, reason, created_at) VALUES (?, ?, ?, ?)`,
      )
        .bind(Number(args.p_id || 0), u.userId, String(args.p_reason || '').slice(0, 200), nowIso)
        .run();
      return ok(true);
    }

    // ── Lyrics & PPT ─────────────────────────────────────────────────────
    case 'tovcore_song_lyrics':
    case 'tovcore_song_lyrics_v2': {
      const songId = String(args.p_song_id || '');
      const res = await env.DB.prepare(
        `SELECT l.id, l.song_id, l.kind, l.lang, l.body, l.note, l.author_name, l.status, l.created_at, l.updated_at,
                CASE WHEN l.user_id = ? THEN 1 ELSE 0 END AS mine,
                COALESCE((SELECT SUM(v.stance) FROM tovcore_lyric_votes v WHERE v.lyric_id = l.id), 0) AS score,
                COALESCE((SELECT v.stance FROM tovcore_lyric_votes v WHERE v.lyric_id = l.id AND v.user_id = ? LIMIT 1), 0) AS my_stance,
                EXISTS(SELECT 1 FROM tovcore_lyric_reports r WHERE r.lyric_id = l.id AND r.user_id = ?) AS reported
           FROM tovcore_lyrics l
          WHERE l.song_id = ? AND (l.status = 'visible' OR l.user_id = ?)
          ORDER BY score DESC, l.created_at ASC`,
      )
        .bind(auth?.userId ?? '', auth?.userId ?? '', auth?.userId ?? '', songId, auth?.userId ?? '')
        .all<Record<string, unknown>>();
      return ok((res.results ?? []).map((r) => ({ ...r, mine: Boolean(r.mine), reported: Boolean(r.reported) })));
    }

    case 'tovcore_lyric_adopt': {
      const u = requireSignedIn(auth);
      requireNotBanned(u);
      const id = Number(args.p_id || 0);
      await env.DB.prepare(
        `INSERT OR IGNORE INTO tovcore_lyrics (id, song_id, user_id, author_name, kind, lang, body, harvest_source, status, created_at, updated_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'visible', ?, ?)`,
      )
        .bind(
          id,
          String(args.p_song_id || ''),
          String(args.p_author_name || '曲库采集'),
          String(args.p_kind || 'original'),
          String(args.p_lang || 'zh'),
          String(args.p_body || ''),
          String(args.p_source || ''),
          nowIso,
          nowIso,
        )
        .run();
      return ok(true);
    }

    case 'tovcore_lyric_edit': {
      const u = requireSignedIn(auth);
      requireNotBanned(u);
      const lyricId = Number(args.p_lyric_id || 0);
      const bodyTxt = String(args.p_body || '').trim();
      if (!lyricId || !bodyTxt) throw new Error('bad_value');
      const row = await env.DB.prepare('SELECT song_id FROM tovcore_lyrics WHERE id = ? LIMIT 1')
        .bind(lyricId)
        .first<{ song_id: string }>();
      if (!row) throw new Error('not_found');
      await env.DB.batch([
        env.DB.prepare('UPDATE tovcore_lyrics SET body = ?, updated_at = ? WHERE id = ?').bind(bodyTxt, nowIso, lyricId),
        env.DB.prepare(
          `INSERT INTO tovcore_lyric_revs (lyric_id, song_id, user_id, author_name, body, summary, restored_from, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          lyricId,
          row.song_id,
          u.userId,
          u.displayName,
          bodyTxt,
          args.p_summary ? String(args.p_summary).slice(0, 200) : null,
          args.p_restored_from ? Number(args.p_restored_from) : null,
          nowIso,
        ),
      ]);
      return ok(true);
    }

    case 'tovcore_lyric_edited_by_others': {
      const u = requireSignedIn(auth);
      const r = await env.DB.prepare(
        'SELECT 1 AS x FROM tovcore_lyric_revs WHERE lyric_id = ? AND user_id != ? LIMIT 1',
      )
        .bind(Number(args.p_lyric_id || 0), u.userId)
        .first<{ x: number }>();
      return ok(Boolean(r));
    }

    case 'tovcore_ppt_current': {
      const songId = String(args.p_song_id || '');
      const res = await env.DB.prepare(
        `SELECT id, song_id, lang, body, summary, author_name, created_at
           FROM tovcore_ppt_revs
          WHERE song_id = ?
          ORDER BY id DESC LIMIT 20`,
      )
        .bind(songId)
        .all<Record<string, unknown>>();
      const seen = new Set<string>();
      const latest: Record<string, unknown>[] = [];
      for (const r of res.results ?? []) {
        const l = String(r.lang || '');
        if (!seen.has(l)) {
          seen.add(l);
          latest.push(r);
        }
      }
      return ok(latest);
    }

    // ── Corrections, Objections, Artist Warnings, Song Links, Submissions ─
    case 'tovcore_corrections_of': {
      const res = await env.DB.prepare(
        `SELECT c.id, c.kind, c.target, c.field, c.current_value, c.suggestion, c.reason, c.source_url, c.created_at,
                COALESCE(u.display_name, '弟兄姊妹') AS author_name,
                CASE WHEN c.user_id = ? THEN 1 ELSE 0 END AS mine,
                COALESCE((SELECT SUM(v.stance) FROM tovcore_correction_votes v WHERE v.correction_id = c.id), 0) AS score,
                COALESCE((SELECT v.stance FROM tovcore_correction_votes v WHERE v.correction_id = c.id AND v.user_id = ? LIMIT 1), 0) AS my_stance,
                EXISTS(SELECT 1 FROM tovcore_correction_reports r WHERE r.correction_id = c.id AND r.user_id = ?) AS reported
           FROM tovcore_corrections c
           LEFT JOIN tovcore_users u ON u.user_id = c.user_id
          WHERE c.kind = ? AND c.target = ? AND (c.status = 'visible' OR c.user_id = ?)
          ORDER BY score DESC, c.created_at DESC`,
      )
        .bind(auth?.userId ?? '', auth?.userId ?? '', auth?.userId ?? '', String(args.p_kind || ''), String(args.p_target || ''), auth?.userId ?? '')
        .all<Record<string, unknown>>();
      return ok((res.results ?? []).map((r) => ({ ...r, mine: Boolean(r.mine), reported: Boolean(r.reported) })));
    }

    case 'tovcore_song_objections': {
      const res = await env.DB.prepare(
        `SELECT o.id, o.song_id, o.target, o.rubric_version, o.reason, o.scripture, o.created_at,
                COALESCE(u.display_name, '弟兄姊妹') AS author_name,
                CASE WHEN o.user_id = ? THEN 1 ELSE 0 END AS mine,
                COALESCE((SELECT SUM(a.stance) FROM tovcore_objection_agrees a WHERE a.objection_id = o.id), 0) AS score,
                COALESCE((SELECT a.stance FROM tovcore_objection_agrees a WHERE a.objection_id = o.id AND a.user_id = ? LIMIT 1), 0) AS my_stance,
                EXISTS(SELECT 1 FROM tovcore_objection_reports r WHERE r.objection_id = o.id AND r.user_id = ?) AS reported
           FROM tovcore_objections o
           LEFT JOIN tovcore_users u ON u.user_id = o.user_id
          WHERE o.song_id = ? AND (o.status = 'visible' OR o.user_id = ?)
          ORDER BY score DESC, o.created_at DESC`,
      )
        .bind(auth?.userId ?? '', auth?.userId ?? '', auth?.userId ?? '', String(args.p_song_id || ''), auth?.userId ?? '')
        .all<Record<string, unknown>>();
      return ok((res.results ?? []).map((r) => ({ ...r, mine: Boolean(r.mine), reported: Boolean(r.reported) })));
    }

    case 'tovcore_artist_warnings_of': {
      const res = await env.DB.prepare(
        `SELECT w.id, w.artist, w.person, w.level, w.summary, w.source_url, w.event_year, w.created_at,
                CASE WHEN w.user_id = ? THEN 1 ELSE 0 END AS mine,
                EXISTS(SELECT 1 FROM tovcore_artist_warning_reports r WHERE r.warning_id = w.id AND r.user_id = ?) AS reported
           FROM tovcore_artist_warnings w
          WHERE w.artist = ? AND (w.status = 'visible' OR w.user_id = ?)
          ORDER BY w.created_at DESC`,
      )
        .bind(auth?.userId ?? '', auth?.userId ?? '', String(args.p_artist || ''), auth?.userId ?? '')
        .all<Record<string, unknown>>();
      return ok((res.results ?? []).map((r) => ({ ...r, mine: Boolean(r.mine), reported: Boolean(r.reported) })));
    }

    case 'tovcore_song_links_of': {
      const ids = Array.isArray(args.p_song_ids) ? args.p_song_ids.filter((x): x is string => typeof x === 'string').slice(0, 50) : [];
      if (!ids.length) return ok([]);
      const ph = ids.map(() => '?').join(',');
      const res = await env.DB.prepare(
        `SELECT l.id, l.song_id, l.url, l.note, l.created_at,
                CASE WHEN l.user_id = ? THEN 1 ELSE 0 END AS mine,
                EXISTS(SELECT 1 FROM tovcore_song_link_reports r WHERE r.link_id = l.id AND r.user_id = ?) AS reported
           FROM tovcore_song_links l
          WHERE l.song_id IN (${ph}) AND (l.status = 'visible' OR l.user_id = ?)
          ORDER BY l.created_at DESC`,
      )
        .bind(auth?.userId ?? '', auth?.userId ?? '', ...ids, auth?.userId ?? '')
        .all<Record<string, unknown>>();
      return ok((res.results ?? []).map((r) => ({ ...r, mine: Boolean(r.mine), reported: Boolean(r.reported) })));
    }

    case 'tovcore_submit_song': {
      await env.DB.prepare(
        `INSERT INTO tovcore_submissions (user_id, kind, title, artist, link, note, email, from_page, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          auth?.userId ?? null,
          String(args.p_kind || 'song').slice(0, 40),
          String(args.p_title || '').slice(0, 120),
          String(args.p_artist || '').slice(0, 120),
          String(args.p_link || '').slice(0, 500),
          String(args.p_note || '').slice(0, 1000),
          String(args.p_email || '').slice(0, 120),
          String(args.p_from || '').slice(0, 120),
          nowIso,
        )
        .run();
      return ok(true);
    }

    // ── Wiki Revisions & Limits ──────────────────────────────────────────
    case 'tovcore_revise': {
      const u = requireSignedIn(auth);
      requireNotBanned(u);
      const items = Array.isArray(args.p_items) ? args.p_items : [];
      const batchId = crypto.randomUUID().slice(0, 12);
      const reason = String(args.p_reason || '').slice(0, 300);
      for (const it of items as Array<Record<string, unknown>>) {
        await env.DB.prepare(
          `INSERT INTO tovcore_revisions (batch_id, kind, target, field, old_value, new_value, reason, user_id, author_name, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
        )
          .bind(
            batchId,
            String(it.kind || 'song'),
            String(it.target || ''),
            String(it.field || ''),
            it.old_value != null ? String(it.old_value) : null,
            it.new_value != null ? String(it.new_value) : null,
            reason,
            u.userId,
            u.displayName,
            nowIso,
          )
          .run();
      }
      return ok({ batch_id: batchId, count: items.length });
    }

    case 'tovcore_revisions_history': {
      const res = await env.DB.prepare(
        `SELECT id, batch_id, kind, target, field, old_value, new_value, reason, author_name, status, created_at
           FROM tovcore_revisions WHERE kind = ? AND target = ? ORDER BY id DESC LIMIT 100`,
      )
        .bind(String(args.p_kind || 'song'), String(args.p_target || ''))
        .all();
      return ok(res.results ?? []);
    }

    case 'tovcore_revisions_recent': {
      requireAdmin(auth);
      const lim = Math.min(300, Math.max(1, Number(args.p_limit || 100)));
      const res = await env.DB.prepare(
        `SELECT id, batch_id, kind, target, field, old_value, new_value, reason, user_id, author_name, status, created_at
           FROM tovcore_revisions ORDER BY id DESC LIMIT ?`,
      )
        .bind(lim)
        .all();
      return ok(res.results ?? []);
    }

    case 'tovcore_revision_report': {
      const u = requireSignedIn(auth);
      const revId = Number(args.p_id || 0);
      await env.DB.prepare(
        `INSERT OR IGNORE INTO tovcore_revision_reports (revision_id, user_id, reason, created_at) VALUES (?, ?, NULL, ?)`,
      )
        .bind(revId, u.userId, nowIso)
        .run();
      const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM tovcore_revision_reports WHERE revision_id = ?')
        .bind(revId)
        .first<{ n: number }>();
      if ((cnt?.n ?? 0) >= 3) {
        await env.DB.prepare(`UPDATE tovcore_revisions SET status = 'reverted' WHERE id = ?`).bind(revId).run();
      }
      return ok(true);
    }

    case 'tovcore_revisions_current': {
      const pSite = Boolean(args.p_site);
      const cutoffIso = new Date(Date.now() - 3 * 86_400_000).toISOString();
      const res = await env.DB.prepare(
        `SELECT r.id, r.kind, r.target, r.field, r.new_value, r.created_at,
                COALESCE(u.is_admin, 0) AS author_is_admin,
                u.created_at AS author_created_at,
                COALESCE(et.daily_limit, 0) AS daily_limit
           FROM tovcore_revisions r
           LEFT JOIN tovcore_users u ON u.user_id = r.user_id
           LEFT JOIN tovcore_editor_trust et ON et.user_id = r.user_id
          WHERE r.status IN ('active', 'accepted')
          ORDER BY r.id DESC`,
      ).all<{
        id: number;
        kind: string;
        target: string;
        field: string;
        new_value: string | null;
        created_at: string;
        author_is_admin: number;
        author_created_at: string | null;
        daily_limit: number;
      }>();
      const seen = new Set<string>();
      const out: Array<{
        target_kind: string;
        target: string;
        field: string;
        value: unknown;
        rev_id: number;
        updated_at: string;
      }> = [];
      for (const r of res.results ?? []) {
        if (pSite) {
          const trusted =
            Boolean(r.author_is_admin) ||
            r.daily_limit >= 200 ||
            (Boolean(r.author_created_at) && String(r.author_created_at) <= cutoffIso);
          if (!trusted) continue;
        }
        const key = `${r.kind} ${r.target} ${r.field}`;
        if (seen.has(key)) continue;
        seen.add(key);
        let val: unknown = null;
        if (r.new_value !== null && r.new_value !== undefined) {
          try {
            val = JSON.parse(r.new_value);
          } catch {
            val = r.new_value;
          }
        }
        out.push({
          target_kind: r.kind,
          target: r.target,
          field: r.field,
          value: val,
          rev_id: r.id,
          updated_at: r.created_at,
        });
      }
      return ok(out);
    }

    case 'tovcore_revision_restore': {
      const u = requireSignedIn(auth);
      if (u.isTv) throw Object.assign(new Error('tv_session_forbidden'), { status: 403 });
      requireNotBanned(u);
      const revId = Number(args.p_id || 0);
      const rev = await env.DB.prepare(
        `SELECT r.id, r.user_id, r.status, COALESCE(u.is_admin, 0) AS author_is_admin
           FROM tovcore_revisions r
           LEFT JOIN tovcore_users u ON u.user_id = r.user_id
          WHERE r.id = ? LIMIT 1`,
      )
        .bind(revId)
        .first<{ id: number; user_id: string; status: string; author_is_admin: number }>();
      if (!rev) throw Object.assign(new Error('not_found'), { status: 404 });
      if (!u.isAdmin) {
        if (rev.status === 'accepted' || Boolean(rev.author_is_admin) || rev.user_id !== u.userId) {
          throw Object.assign(new Error('forbidden'), { status: 403 });
        }
      }
      await env.DB.prepare(`UPDATE tovcore_revisions SET status = 'reverted' WHERE id = ?`).bind(revId).run();
      return ok(true);
    }

    case 'tovcore_revision_decide': {
      requireAdmin(auth);
      const status = args.p_accept ? 'accepted' : 'voided';
      await env.DB.prepare('UPDATE tovcore_revisions SET status = ? WHERE id = ?').bind(status, Number(args.p_id || 0)).run();
      return ok(true);
    }

    case 'tovcore_revision_void_batch': {
      requireAdmin(auth);
      await env.DB.prepare(`UPDATE tovcore_revisions SET status = 'voided' WHERE batch_id = ?`).bind(String(args.p_batch || '')).run();
      return ok(true);
    }

    case 'tovcore_limit_request': {
      const u = requireSignedIn(auth);
      await env.DB.prepare(
        `INSERT INTO tovcore_limit_requests (user_id, message, status, created_at) VALUES (?, ?, 'pending', ?)`,
      )
        .bind(u.userId, String(args.p_message || '').slice(0, 400), nowIso)
        .run();
      return ok(true);
    }

    case 'tovcore_limit_requests_pending': {
      requireAdmin(auth);
      const res = await env.DB.prepare(
        `SELECT r.id, r.user_id, r.message, r.created_at, COALESCE(u.display_name,'弟兄姊妹') AS name
           FROM tovcore_limit_requests r
           LEFT JOIN tovcore_users u ON u.user_id = r.user_id
          WHERE r.status = 'pending' ORDER BY r.created_at ASC`,
      ).all();
      return ok(res.results ?? []);
    }

    case 'tovcore_limit_grant':
    case 'tovcore_limit_deny': {
      requireAdmin(auth);
      const id = Number(args.p_request || 0);
      const grant = fn === 'tovcore_limit_grant';
      const reqRow = await env.DB.prepare('SELECT user_id FROM tovcore_limit_requests WHERE id = ? LIMIT 1')
        .bind(id)
        .first<{ user_id: string }>();
      await env.DB.prepare('UPDATE tovcore_limit_requests SET status = ?, decided_at = ? WHERE id = ?')
        .bind(grant ? 'granted' : 'denied', nowIso, id)
        .run();
      if (grant && reqRow) {
        await env.DB.prepare(
          `INSERT INTO tovcore_editor_trust (user_id, daily_limit, updated_at) VALUES (?, 200, ?)
           ON CONFLICT(user_id) DO UPDATE SET daily_limit = 200, updated_at = excluded.updated_at`,
        )
          .bind(reqRow.user_id, nowIso)
          .run();
      }
      return ok(true);
    }
  }
  return null;
}
