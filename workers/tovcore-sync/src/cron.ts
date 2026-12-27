import type { SyncEnv } from './types.ts';

export interface DigestRow {
  kind: string;
  item: string;
  summary: string;
  reporter: string;
  reason: string | null;
  song_id: string | null;
  created_at: string;
}

export async function gcStagedBlobs(env: SyncEnv, nowMs = Date.now()): Promise<number> {
  const rows = await env.DB.prepare(
    `SELECT upload_id, r2_key FROM tovcore_staged_blobs WHERE status = 'staged' AND expires_at < ? LIMIT 200`,
  )
    .bind(nowMs)
    .all<{ upload_id: string; r2_key: string }>();
  const items = rows.results ?? [];
  if (!items.length) return 0;
  if (env.MEDIA) {
    await env.MEDIA.delete(items.map((x) => x.r2_key));
  }
  const ph = items.map(() => '?').join(',');
  await env.DB.prepare(`DELETE FROM tovcore_staged_blobs WHERE upload_id IN (${ph})`)
    .bind(...items.map((x) => x.upload_id))
    .run();
  return items.length;
}

export async function collectReportDigest(env: SyncEnv, fromIso: string, toIso: string): Promise<DigestRow[]> {
  // All 10 report categories (including new community_song_reports)
  const queries: Array<Promise<{ results: DigestRow[] }>> = [
    env.DB.prepare(
      `SELECT '歌词' AS kind, CAST(r.lyric_id AS TEXT) AS item, substr(COALESCE(l.body,''),1,80) AS summary,
              COALESCE(u.display_name, r.user_id) AS reporter, r.reason, l.song_id, r.created_at
         FROM tovcore_lyric_reports r
         LEFT JOIN tovcore_lyrics l ON l.id = r.lyric_id
         LEFT JOIN tovcore_users u ON u.user_id = r.user_id
        WHERE r.created_at >= ? AND r.created_at < ? AND r.handled_at IS NULL`,
    ).bind(fromIso, toIso).all<DigestRow>(),
    env.DB.prepare(
      `SELECT '异议' AS kind, CAST(r.objection_id AS TEXT) AS item, substr(COALESCE(o.reason,''),1,80) AS summary,
              COALESCE(u.display_name, r.user_id) AS reporter, r.reason, o.song_id, r.created_at
         FROM tovcore_objection_reports r
         LEFT JOIN tovcore_objections o ON o.id = r.objection_id
         LEFT JOIN tovcore_users u ON u.user_id = r.user_id
        WHERE r.created_at >= ? AND r.created_at < ? AND r.handled_at IS NULL`,
    ).bind(fromIso, toIso).all<DigestRow>(),
    env.DB.prepare(
      `SELECT '音乐人提醒' AS kind, CAST(r.warning_id AS TEXT) AS item, substr(COALESCE(w.summary,''),1,80) AS summary,
              COALESCE(u.display_name, r.user_id) AS reporter, r.reason, NULL AS song_id, r.created_at
         FROM tovcore_artist_warning_reports r
         LEFT JOIN tovcore_artist_warnings w ON w.id = r.warning_id
         LEFT JOIN tovcore_users u ON u.user_id = r.user_id
        WHERE r.created_at >= ? AND r.created_at < ? AND r.handled_at IS NULL`,
    ).bind(fromIso, toIso).all<DigestRow>(),
    env.DB.prepare(
      `SELECT '资料纠错' AS kind, CAST(r.correction_id AS TEXT) AS item, substr(COALESCE(c.reason,''),1,80) AS summary,
              COALESCE(u.display_name, r.user_id) AS reporter, r.reason, CASE WHEN c.kind='song' THEN c.target ELSE NULL END AS song_id, r.created_at
         FROM tovcore_correction_reports r
         LEFT JOIN tovcore_corrections c ON c.id = r.correction_id
         LEFT JOIN tovcore_users u ON u.user_id = r.user_id
        WHERE r.created_at >= ? AND r.created_at < ? AND r.handled_at IS NULL`,
    ).bind(fromIso, toIso).all<DigestRow>(),
    env.DB.prepare(
      `SELECT '原创' AS kind, CAST(r.original_id AS TEXT) AS item, substr(COALESCE(o.title,''),1,80) AS summary,
              COALESCE(u.display_name, r.user_id) AS reporter, r.reason, NULL AS song_id, r.created_at
         FROM tovcore_original_reports r
         LEFT JOIN tovcore_originals o ON o.id = r.original_id
         LEFT JOIN tovcore_users u ON u.user_id = r.user_id
        WHERE r.created_at >= ? AND r.created_at < ? AND r.handled_at IS NULL`,
    ).bind(fromIso, toIso).all<DigestRow>(),
    env.DB.prepare(
      `SELECT CASE WHEN r.kind='reply' THEN '回复' ELSE '帖子' END AS kind, CAST(r.target AS TEXT) AS item,
              substr(COALESCE(p.body, pr.body, ''),1,80) AS summary,
              COALESCE(u.display_name, r.user_id) AS reporter, r.reason, p.song_id, r.created_at
         FROM tovcore_post_reports r
         LEFT JOIN tovcore_posts p ON r.kind = 'post' AND p.id = r.target
         LEFT JOIN tovcore_post_replies pr ON r.kind = 'reply' AND pr.id = r.target
         LEFT JOIN tovcore_users u ON u.user_id = r.user_id
        WHERE r.created_at >= ? AND r.created_at < ? AND r.handled_at IS NULL`,
    ).bind(fromIso, toIso).all<DigestRow>(),
    env.DB.prepare(
      `SELECT '资料修改' AS kind, CAST(r.revision_id AS TEXT) AS item, substr(COALESCE(rv.field || ':' || COALESCE(rv.new_value,''),''),1,80) AS summary,
              COALESCE(u.display_name, r.user_id) AS reporter, r.reason, CASE WHEN rv.kind='song' THEN rv.target ELSE NULL END AS song_id, r.created_at
         FROM tovcore_revision_reports r
         LEFT JOIN tovcore_revisions rv ON rv.id = r.revision_id
         LEFT JOIN tovcore_users u ON u.user_id = r.user_id
        WHERE r.created_at >= ? AND r.created_at < ? AND r.handled_at IS NULL`,
    ).bind(fromIso, toIso).all<DigestRow>(),
    env.DB.prepare(
      `SELECT '音源链接' AS kind, CAST(r.link_id AS TEXT) AS item, substr(COALESCE(l.url,''),1,80) AS summary,
              COALESCE(u.display_name, r.user_id) AS reporter, r.reason, l.song_id, r.created_at
         FROM tovcore_song_link_reports r
         LEFT JOIN tovcore_song_links l ON l.id = r.link_id
         LEFT JOIN tovcore_users u ON u.user_id = r.user_id
        WHERE r.created_at >= ? AND r.created_at < ? AND r.handled_at IS NULL`,
    ).bind(fromIso, toIso).all<DigestRow>(),
    env.DB.prepare(
      `SELECT '社区新歌' AS kind, r.song_id AS item, substr(COALESCE(c.title,''),1,80) AS summary,
              COALESCE(u.display_name, r.reporter_key) AS reporter, r.reason, r.song_id, r.created_at
         FROM tovcore_community_song_reports r
         LEFT JOIN tovcore_community_songs c ON c.song_id = r.song_id
         LEFT JOIN tovcore_users u ON u.user_id = r.user_id
        WHERE r.created_at >= ? AND r.created_at < ? AND r.handled_at IS NULL`,
    ).bind(fromIso, toIso).all<DigestRow>(),
  ];

  const batches = await Promise.all(queries);
  return batches
    .flatMap((b) => b.results ?? [])
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

const b64Utf8 = (s: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const fmtLocal = (d: Date | string): string =>
  new Date(d).toLocaleString('zh-CN', { timeZone: 'America/Toronto', hour12: false });

export function buildDigestMime(fromAddr: string, toAddr: string, rows: DigestRow[], fromDate: Date, toDate: Date): string {
  const lines = rows.map((x, n) =>
    [
      `${n + 1}. 【${x.kind}】#${x.item}  ${fmtLocal(x.created_at)}`,
      `   内容：${x.summary ?? ''}`,
      `   举报人：${x.reporter}${x.reason ? `　理由：${x.reason}` : ''}`,
      x.song_id ? `   歌曲：https://tovcore.com/song/${x.song_id}/` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );
  const body = `${fmtLocal(fromDate)} – ${fmtLocal(toDate)} 有 ${rows.length} 条新举报（条款承诺 24 小时内处理）。\n\n${lines.join('\n\n')}\n\n处理：https://tovcore.com/admin/reports/\n`;
  const subject = `TovCore 新举报 ${rows.length} 条`;
  return [
    `From: =?UTF-8?B?${b64Utf8('TovCore 举报提醒')}?= <${fromAddr}>`,
    `To: ${toAddr}`,
    `Subject: =?UTF-8?B?${b64Utf8(subject)}?=`,
    `Message-ID: <${crypto.randomUUID()}@tovcore.com>`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64Utf8(body).replace(/.{76}/g, '$&\r\n'),
  ].join('\r\n');
}

export async function runHourlyDigest(
  env: SyncEnv,
  fromDate: Date,
  toDate: Date,
  createEmailMessage?: (from: string, to: string, raw: string) => unknown,
): Promise<{ sent: number; gc: number; skipped?: boolean }> {
  const gc = await gcStagedBlobs(env, toDate.getTime());
  const windowKey = fromDate.toISOString().slice(0, 13);
  const lockRes = await env.DB.prepare(
    `INSERT OR IGNORE INTO tovcore_cron_runs (job_name, window_key, ran_at, sent_count) VALUES ('hourly_digest', ?, ?, 0)`,
  )
    .bind(windowKey, toDate.toISOString())
    .run();
  if (!lockRes.meta?.changes) {
    return { sent: 0, gc, skipped: true };
  }
  const rows = await collectReportDigest(env, fromDate.toISOString(), toDate.toISOString());
  if (rows.length && env.MAIL && createEmailMessage) {
    const fromAddr = env.REPORT_FROM || 'report@tovcore.com';
    const toAddr = env.REPORT_TO || env.ADMIN_EMAIL || 'you@example.com';
    const raw = buildDigestMime(fromAddr, toAddr, rows, fromDate, toDate);
    await env.MAIL.send(createEmailMessage(fromAddr, toAddr, raw));
  }
  await env.DB.prepare(
    `UPDATE tovcore_cron_runs SET sent_count = ? WHERE job_name = 'hourly_digest' AND window_key = ?`,
  )
    .bind(rows.length, windowKey)
    .run();
  return { sent: rows.length, gc };
}
