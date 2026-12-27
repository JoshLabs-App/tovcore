// 删除账号：每一步都能重跑（重跑不报错、不误删），中途出错账号停在「删除中」，由定时任务接着删完。
//
// 处理方式（JOSHUA 授权项目管理 2026-12-23 决定）：
// - 维基修改历史三张表（tovcore_lyric_revs / tovcore_ppt_revs / tovcore_revisions）和举报记录
//   （tovcore_revision_reports）：内容保留，只把署名和账号关联抹成固定占位值；
// - 其余含个人数据的表：整行删除；
// - 不改库结构：user_id 列都是 NOT NULL，所以用固定占位值，不用 NULL。
import { signAccessJwt } from './jwt.ts';
import { isUuid36, type SyncEnv } from './types.ts';

/** 被抹掉账号关联后，历史记录里统一写的用户号（不是任何真实账号）。 */
export const DELETED_USER_ID = 'deleted-user';
/** 被抹掉署名后统一写的署名，和表结构里 author_name 的默认值相同。 */
export const DELETED_AUTHOR_NAME = '弟兄姊妹';
/** 停在「删除中」超过这个时间，定时任务就接着删完。 */
export const STUCK_DELETION_AFTER_MS = 60 * 60 * 1000;

export type AccountPurgeResult = { ok: boolean; files: number; status: number; error?: string };

/** 只抹署名和账号关联、内容保留的表。 */
export const ANONYMIZED_TABLES = ['tovcore_lyric_revs', 'tovcore_ppt_revs', 'tovcore_revisions'] as const;

function isNoSuchTable(e: unknown): boolean {
  return /no such table/i.test(String((e as { message?: string } | null)?.message ?? e));
}

async function deleteUserR2(env: SyncEnv, uid: string): Promise<number> {
  let files = 0;
  if (!env.MEDIA) return files;
  for (const prefix of [`originals/${uid}/`, `user-audio/${uid}/`, `community-audio/${uid}/`, `v2/staging/${uid}/`]) {
    let cursor: string | undefined;
    do {
      const page = await env.MEDIA.list({ prefix, cursor, limit: 1000 });
      const keys = page.objects.map((o) => o.key);
      if (keys.length) {
        await env.MEDIA.delete(keys);
        files += keys.length;
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  return files;
}

async function deleteUserD1Data(env: SyncEnv, uid: string, nowIso: string): Promise<void> {
  const del = (table: string, col = 'user_id') => env.DB.prepare(`DELETE FROM ${table} WHERE ${col} = ?`).bind(uid);
  await env.DB.batch([
    // 社区新歌：自己上传的下架留墓碑；公开链接投稿只解除账号关联
    env.DB.prepare(`UPDATE tovcore_community_songs SET status = 'withdrawn', user_id = NULL, updated_at = ? WHERE user_id = ? AND kind = 'upload'`).bind(nowIso, uid),
    env.DB.prepare(`UPDATE tovcore_community_songs SET user_id = NULL, updated_at = ? WHERE user_id = ? AND kind != 'upload'`).bind(nowIso, uid),
    // 维基修改历史：内容保留，只抹署名和账号关联
    env.DB.prepare(`UPDATE tovcore_lyric_revs SET user_id = ?, author_name = ? WHERE user_id = ?`).bind(DELETED_USER_ID, DELETED_AUTHOR_NAME, uid),
    env.DB.prepare(`UPDATE tovcore_ppt_revs SET user_id = ?, author_name = ? WHERE user_id = ?`).bind(DELETED_USER_ID, DELETED_AUTHOR_NAME, uid),
    env.DB.prepare(`UPDATE tovcore_revisions SET user_id = ?, author_name = ? WHERE user_id = ?`).bind(DELETED_USER_ID, DELETED_AUTHOR_NAME, uid),
    // 举报记录：主键含 user_id，同一条修改已有别的已删号用户的匿名举报时会撞主键，撞上的忽略后删掉剩下的（重复举报）
    env.DB.prepare(`UPDATE OR IGNORE tovcore_revision_reports SET user_id = ? WHERE user_id = ?`).bind(DELETED_USER_ID, uid),
    del('tovcore_revision_reports'),
    // 其余含个人数据的表：整行删除
    del('tovcore_applied_ops'),
    del('tovcore_reactions'),
    del('tovcore_artist_prefs'),
    del('tovcore_playlists'),
    del('tovcore_playlist_adds'),
    del('tovcore_staged_blobs'),
    del('tovcore_originals'),
    del('tovcore_original_reports'),
    env.DB.prepare('DELETE FROM tovcore_follows WHERE follower_id = ? OR followee_id = ?').bind(uid, uid),
    env.DB.prepare('DELETE FROM tovcore_blocks WHERE blocker_id = ? OR blocked_id = ?').bind(uid, uid),
    del('tovcore_now_playing'),
    del('tovcore_posts'),
    del('tovcore_post_replies'),
    del('tovcore_post_amens'),
    del('tovcore_post_saves'),
    del('tovcore_post_reports'),
    del('tovcore_post_seen'),
    del('tovcore_contrib'),
    del('tovcore_lyrics'),
    del('tovcore_lyric_votes'),
    del('tovcore_lyric_reports'),
    del('tovcore_corrections'),
    del('tovcore_correction_votes'),
    del('tovcore_correction_reports'),
    del('tovcore_objections'),
    del('tovcore_objection_agrees'),
    del('tovcore_objection_reports'),
    del('tovcore_artist_warnings'),
    del('tovcore_artist_warning_reports'),
    del('tovcore_song_links'),
    del('tovcore_song_link_reports'),
    del('tovcore_tag_votes'),
    del('tovcore_tempo_votes'),
    del('tovcore_version_votes'),
    del('tovcore_season_votes'),
    del('tovcore_listen_songs'),
    del('tovcore_reco_taste'),
    del('tovcore_reco_evidence_daily'),
    // 体检 H2 补齐的表
    del('tovcore_editor_trust'),
    del('tovcore_limit_requests'),
    del('tovcore_submissions'),
    del('tovcore_community_song_reports'),
    del('tovcore_group_sessions', 'owner_user_id'),
    del('tovcore_mcp_proposals'),
    // 电视配对：已批准但还没领走的配对行记着这个账号（几分钟过期，但删号时不留）
    del('tovcore_tv_logins'),
    del('tovcore_sessions'),
  ]);
  // 个人 AI 令牌表是用到时才建的，没建过就没有这个人的数据
  try {
    await del('tovcore_mcp_tokens').run();
  } catch (e) {
    if (!isNoSuchTable(e)) throw e;
  }
  // MCP 投影片 deck 表同理（D-543，用到时才建）；带账号生成的 deck 删号时一并清掉
  try {
    await del('tovcore_mcp_slide_decks').run();
  } catch (e) {
    if (!isNoSuchTable(e)) throw e;
  }
}

async function recoPurgeOnce(recoBase: string, authorization: string): Promise<{ ok: boolean; error?: string; status?: number }> {
  let res: Response;
  try {
    res = await fetch(`${recoBase}/api/reco/purge`, {
      method: 'POST',
      headers: { authorization },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { ok: false, error: 'reco_purge_unreachable' };
  }
  if (!res.ok) return { ok: false, status: res.status, error: `reco_purge_http_${res.status}` };
  const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
  if (!body?.ok) return { ok: false, error: 'reco_purge_bad_response' };
  return { ok: true };
}

/** 清除云端推荐画像；返回失败时调用方不能当成功。 */
export async function purgeRecoProfile(env: SyncEnv, uid: string, rawAuthHeader = ''): Promise<{ ok: boolean; error?: string }> {
  // 推荐画像的键是 acct:<36 位用户号>；不是这种用户号的账号不可能有画像
  if (!isUuid36(uid)) return { ok: true };
  const recoBase = (env.RECO_BASE_URL || 'https://tovcore-reco.joshlabs.app').replace(/\/+$/, '');
  let last: { ok: boolean; error?: string; status?: number } = { ok: false, error: 'reco_purge_unavailable' };
  if (rawAuthHeader) {
    last = await recoPurgeOnce(recoBase, rawAuthHeader);
    if (last.ok) return { ok: true };
    if (last.status !== 401) return last;
  }
  // 定时任务接手时没有用户的登录，现签一个 5 分钟的短期令牌
  if (!env.AUTH_ES256_PRIVATE_JWK) return last;
  let token: string;
  try {
    ({ token } = await signAccessJwt({ userId: uid, sessionId: 'account-delete', email: '', ttlSec: 300 }, env));
  } catch {
    return { ok: false, error: 'reco_purge_unavailable' };
  }
  return recoPurgeOnce(recoBase, `Bearer ${token}`);
}

/**
 * 删除一个账号的全部个人数据。可重复调用：
 * 1) 标记删除中并吊销登录（已在删除中则不动时间戳，定时任务按它判断「卡住多久」）
 * 2) 删文件  3) 删库里的个人数据  4) 清推荐画像（失败就停在这里，账号保留「删除中」）
 * 5) 最后才删账号行。
 */
export async function purgeAccount(env: SyncEnv, uid: string, rawAuthHeader = '', nowMs = Date.now()): Promise<AccountPurgeResult> {
  const nowIso = new Date(nowMs).toISOString();

  await env.DB.batch([
    env.DB.prepare(`UPDATE tovcore_users SET status = 'deleting', last_seen_at = ? WHERE user_id = ? AND status != 'deleting'`).bind(nowIso, uid),
    env.DB.prepare('UPDATE tovcore_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').bind(nowMs, uid),
  ]);

  const files = await deleteUserR2(env, uid);
  await deleteUserD1Data(env, uid, nowIso);

  const reco = await purgeRecoProfile(env, uid, rawAuthHeader);
  if (!reco.ok) {
    return { ok: false, files, status: 502, error: reco.error || 'reco_purge_failed' };
  }

  await env.DB.prepare('DELETE FROM tovcore_users WHERE user_id = ?').bind(uid).run();
  return { ok: true, files, status: 200 };
}

/** 定时任务：把停在「删除中」超过 1 小时的账号接着删完。单个账号出错不影响其他账号。 */
export async function sweepStuckDeletions(
  env: SyncEnv,
  nowMs = Date.now(),
  limit = 10,
): Promise<{ found: number; completed: number; failed: number }> {
  const cutoffIso = new Date(nowMs - STUCK_DELETION_AFTER_MS).toISOString();
  const rows = await env.DB.prepare(
    `SELECT user_id FROM tovcore_users WHERE status = 'deleting' AND last_seen_at < ? ORDER BY last_seen_at LIMIT ?`,
  )
    .bind(cutoffIso, limit)
    .all<{ user_id: string }>();
  const ids = (rows.results ?? []).map((r) => r.user_id);
  let completed = 0;
  let failed = 0;
  for (const uid of ids) {
    try {
      const res = await purgeAccount(env, uid, '', nowMs);
      if (res.ok) completed++;
      else failed++;
    } catch {
      failed++;
    }
  }
  return { found: ids.length, completed, failed };
}
