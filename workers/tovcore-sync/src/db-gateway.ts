import { verifyActiveSession } from './jwt.ts';
import {
  generateShortNumericCode,
  jsonResponse,
  type ActiveSessionAuth,
  type D1DatabaseLike,
  type SyncEnv,
} from './types.ts';

import { computePopularPlaysD1, computeVoteTotalsD1 } from './db-rpc-stats.ts';
import type { DbRpcContext } from './db-rpc-auth.ts';
import { rpcSocial } from './db-rpc-social.ts';
import { rpcContent } from './db-rpc-content.ts';
import { rpcPosts } from './db-rpc-posts.ts';
import { checkOriginalPaths } from './original-paths.ts';

export { computePopularPlaysD1, computeVoteTotalsD1 };

interface TablePolicy {
  columns: readonly string[];
  writable: readonly string[];
  /** 网关上禁止删除这张表的行（只能走专门流程，如删号） */
  noDelete?: boolean;
  /** 只许新增：经网关不许改、不许删（版本表，改写历史会让历史失去意义） */
  insertOnly?: boolean;
  /** 一人在该表只有一行（主键就是 user_id）：更新可以只带 user_id 条件，不会波及多行 */
  singleRowPerUser?: boolean;
  publicRead?: boolean;
  ownerScopedRead?: boolean;
  banChecked?: boolean;
  jsonCols?: Record<string, string>; // apiField -> dbCol
  conflictMap?: Record<string, string>;
  autoAuthorName?: boolean;
  autoCreatedAt?: boolean;
  autoUpdatedAt?: boolean;
}

const TABLE_POLICIES: Record<string, TablePolicy> = {
  tovcore_users: {
    columns: ['user_id', 'display_name', 'public_id', 'prefs_public', 'playlist_auto_public', 'radio_style', 'created_at', 'last_seen_at'],
    writable: ['user_id', 'display_name', 'prefs_public', 'playlist_auto_public', 'radio_style', 'last_seen_at'],
    ownerScopedRead: true,
    // 用户行不能经网关删：删号只走删号流程（M13）。自己删掉用户行后，按用户号清数据的删号流程就找不到旧数据，被封的人也能借此换新身份
    noDelete: true,
    singleRowPerUser: true,
    conflictMap: { user_id: 'user_id' },
  },
  tovcore_playlists: {
    columns: ['user_id', 'id', 'name', 'song_ids', 'plan', 'public_id', 'published_at', 'forked_from', 'updated_at', 'deleted_at'],
    writable: ['user_id', 'id', 'name', 'song_ids', 'plan', 'forked_from', 'updated_at', 'deleted_at'],
    ownerScopedRead: true,
    jsonCols: { song_ids: 'song_ids_json', plan: 'plan_json' },
    conflictMap: { 'user_id,id': 'user_id,id' },
  },
  tovcore_reactions: {
    columns: ['user_id', 'song_id', 'kind', 'created_at'],
    writable: ['user_id', 'song_id', 'kind', 'created_at'],
    ownerScopedRead: true,
    conflictMap: { 'user_id,song_id,kind': 'user_id,song_id,kind' },
    autoCreatedAt: true,
  },
  tovcore_originals: {
    columns: ['id', 'code', 'user_id', 'title', 'credits', 'lang', 'lyrics', 'chords', 'note', 'audio_path', 'score_paths', 'status', 'created_at', 'updated_at'],
    writable: ['title', 'credits', 'lang', 'lyrics', 'chords', 'note', 'audio_path', 'score_paths', 'updated_at'],
    publicRead: true,
    banChecked: true,
    jsonCols: { score_paths: 'score_paths_json' },
    autoCreatedAt: true,
    autoUpdatedAt: true,
  },
  tovcore_lyrics: {
    columns: ['id', 'song_id', 'user_id', 'author_name', 'kind', 'lang', 'body', 'note', 'status', 'created_at', 'updated_at'],
    writable: ['song_id', 'kind', 'lang', 'body', 'note'],
    publicRead: true,
    banChecked: true,
    autoAuthorName: true,
    autoCreatedAt: true,
    autoUpdatedAt: true,
  },
  tovcore_lyric_revs: {
    columns: ['id', 'lyric_id', 'song_id', 'user_id', 'author_name', 'body', 'summary', 'restored_from', 'created_at'],
    writable: [],
    publicRead: true,
  },
  tovcore_lyric_votes: {
    columns: ['lyric_id', 'user_id', 'stance', 'created_at'],
    writable: ['lyric_id', 'stance'],
    ownerScopedRead: true,
    autoCreatedAt: true,
  },
  tovcore_lyric_reports: {
    columns: ['lyric_id', 'user_id', 'reason', 'created_at'],
    writable: ['lyric_id', 'reason'],
    ownerScopedRead: true,
    autoCreatedAt: true,
  },
  tovcore_ppt_revs: {
    columns: ['id', 'song_id', 'lang', 'user_id', 'author_name', 'body', 'summary', 'restored_from', 'created_at'],
    writable: ['song_id', 'lang', 'body', 'summary', 'restored_from'],
    insertOnly: true,
    publicRead: true,
    banChecked: true,
    autoAuthorName: true,
    autoCreatedAt: true,
  },
  tovcore_corrections: {
    columns: ['id', 'kind', 'target', 'field', 'current_value', 'suggestion', 'reason', 'source_url', 'user_id', 'status', 'created_at'],
    writable: ['kind', 'target', 'field', 'current_value', 'suggestion', 'reason', 'source_url'],
    ownerScopedRead: true,
    banChecked: true,
    autoCreatedAt: true,
  },
  tovcore_correction_votes: {
    columns: ['correction_id', 'user_id', 'stance', 'created_at'],
    writable: ['correction_id', 'stance'],
    ownerScopedRead: true,
    autoCreatedAt: true,
  },
  tovcore_correction_reports: {
    columns: ['correction_id', 'user_id', 'reason', 'created_at'],
    writable: ['correction_id', 'reason'],
    ownerScopedRead: true,
    autoCreatedAt: true,
  },
  tovcore_objections: {
    columns: ['id', 'song_id', 'target', 'rubric_version', 'reason', 'scripture', 'user_id', 'status', 'created_at'],
    writable: ['song_id', 'target', 'rubric_version', 'reason', 'scripture'],
    ownerScopedRead: true,
    banChecked: true,
    autoCreatedAt: true,
  },
  tovcore_objection_agrees: {
    columns: ['objection_id', 'user_id', 'stance', 'created_at'],
    writable: ['objection_id', 'stance'],
    ownerScopedRead: true,
    autoCreatedAt: true,
  },
  tovcore_objection_reports: {
    columns: ['objection_id', 'user_id', 'reason', 'created_at'],
    writable: ['objection_id', 'reason'],
    ownerScopedRead: true,
    autoCreatedAt: true,
  },
  tovcore_artist_warnings: {
    columns: ['id', 'artist', 'person', 'level', 'summary', 'source_url', 'event_year', 'user_id', 'status', 'created_at'],
    writable: ['artist', 'person', 'level', 'summary', 'source_url', 'event_year'],
    ownerScopedRead: true,
    banChecked: true,
    autoCreatedAt: true,
  },
  tovcore_artist_warning_reports: {
    columns: ['warning_id', 'user_id', 'reason', 'created_at'],
    writable: ['warning_id', 'reason'],
    ownerScopedRead: true,
    autoCreatedAt: true,
  },
  tovcore_song_links: {
    columns: ['id', 'song_id', 'url', 'note', 'user_id', 'status', 'created_at'],
    writable: ['song_id', 'url', 'note'],
    ownerScopedRead: true,
    banChecked: true,
    autoCreatedAt: true,
  },
  tovcore_song_link_reports: {
    columns: ['link_id', 'user_id', 'reason', 'created_at'],
    writable: ['link_id', 'reason'],
    ownerScopedRead: true,
    autoCreatedAt: true,
  },
  tovcore_tag_votes: {
    columns: ['target_kind', 'target', 'kind', 'user_id', 'value', 'updated_at'],
    writable: ['target_kind', 'target', 'kind', 'value'],
    ownerScopedRead: true,
    conflictMap: { 'target_kind,target,kind,user_id': 'target_kind,target,kind,user_id' },
    autoUpdatedAt: true,
  },
  tovcore_tempo_votes: {
    columns: ['song_id', 'user_id', 'tempo', 'updated_at'],
    writable: ['song_id', 'tempo'],
    ownerScopedRead: true,
    conflictMap: { 'song_id,user_id': 'song_id,user_id' },
    autoUpdatedAt: true,
  },
  tovcore_version_votes: {
    columns: ['song_id', 'user_id', 'version', 'artist', 'updated_at'],
    writable: ['song_id', 'version', 'artist'],
    ownerScopedRead: true,
    conflictMap: { 'song_id,user_id': 'song_id,user_id' },
    autoUpdatedAt: true,
  },
};

function dbColOf(policy: TablePolicy, apiCol: string): string {
  return policy.jsonCols?.[apiCol] ?? apiCol;
}

function hydrateRow(policy: TablePolicy, raw: Record<string, unknown>): Record<string, unknown> {
  if (!policy.jsonCols) return raw;
  const out: Record<string, unknown> = { ...raw };
  for (const [apiCol, dbCol] of Object.entries(policy.jsonCols)) {
    if (dbCol in out) {
      const val = out[dbCol];
      delete out[dbCol];
      if (typeof val === 'string') {
        try {
          out[apiCol] = JSON.parse(val);
        } catch {
          out[apiCol] = null;
        }
      } else {
        out[apiCol] = val ?? null;
      }
    }
  }
  return out;
}

function encodeVal(policy: TablePolicy, apiCol: string, val: unknown): unknown {
  if (policy.jsonCols && apiCol in policy.jsonCols) {
    return val === null || val === undefined ? null : JSON.stringify(val);
  }
  if (typeof val === 'boolean') return val ? 1 : 0;
  return val === undefined ? null : val;
}

function parseSelectCols(policy: TablePolicy, raw?: string | null): string[] {
  if (!raw || raw.trim() === '*') return [...policy.columns];
  const cols = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const c of cols) {
    if (!policy.columns.includes(c)) throw new Error(`disallowed_column:${c}`);
  }
  return cols;
}

interface FilterItem {
  op: 'eq' | 'lte';
  col: string;
  val: unknown;
}

interface TableQueryPayload {
  op: 'select' | 'insert' | 'upsert' | 'update' | 'delete';
  select?: string | null;
  filters?: FilterItem[];
  values?: Record<string, unknown> | Array<Record<string, unknown>>;
  onConflict?: string;
  ignoreDuplicates?: boolean;
  order?: Array<{ col: string; ascending?: boolean }>;
  range?: [number, number];
  limit?: number;
  single?: boolean;
  maybeSingle?: boolean;
}

/** 和 V2 同步（v2-sync.ts）同一套「版本号」：每次写入把该用户的 server_seq +1，并记到行的 updated_seq 上 */
async function nextUserSeq(env: SyncEnv, userId: string): Promise<number> {
  await env.DB.prepare('UPDATE tovcore_users SET server_seq = server_seq + 1 WHERE user_id = ?').bind(userId).run();
  const row = await env.DB.prepare('SELECT server_seq FROM tovcore_users WHERE user_id = ? LIMIT 1')
    .bind(userId)
    .first<{ server_seq: number }>();
  return Number(row?.server_seq || 0);
}
const SEQ_TABLES = new Set(['tovcore_playlists', 'tovcore_reactions']);

export async function handleDbTable(request: Request, env: SyncEnv, tableName: string): Promise<Response> {
  if (request.method !== 'POST') return jsonResponse({ error: { message: 'method_not_allowed' } }, 405);
  const policy = TABLE_POLICIES[tableName];
  if (!policy) return jsonResponse({ error: { message: `table_not_allowed:${tableName}` } }, 403);

  const payload = (await request.json().catch(() => null)) as TableQueryPayload | null;
  if (!payload || typeof payload.op !== 'string') {
    return jsonResponse({ error: { message: 'invalid_query_payload' } }, 400);
  }

  const auth = await verifyActiveSession(request.headers.get('authorization'), env);
  const nowIso = new Date().toISOString();

  if (payload.op !== 'select') {
    if (!auth) return jsonResponse({ error: { message: 'not_signed_in' } }, 401);
    if (policy.banChecked && auth.isBanned) return jsonResponse({ error: { message: 'banned' } }, 403);
    if (!policy.writable.length) return jsonResponse({ error: { message: 'table_read_only' } }, 403);
  } else if (policy.ownerScopedRead && !auth) {
    return jsonResponse({ error: { message: 'not_signed_in' } }, 401);
  }

  const filters = Array.isArray(payload.filters) ? payload.filters : [];
  for (const f of filters) {
    if (!policy.columns.includes(f.col) || (f.op !== 'eq' && f.op !== 'lte')) {
      return jsonResponse({ error: { message: `invalid_filter:${f.col}` } }, 400);
    }
  }

  try {
    if (payload.op === 'select') {
      const selCols = parseSelectCols(policy, payload.select);
      const sqlCols = selCols.map((c) => dbColOf(policy, c)).join(', ');
      const where: string[] = [];
      const binds: unknown[] = [];
      if (policy.ownerScopedRead && auth) {
        where.push('user_id = ?');
        binds.push(auth.userId);
      } else if (policy.publicRead && policy.columns.includes('status')) {
        if (auth) {
          where.push(`(status = 'visible' OR user_id = ?)`);
          binds.push(auth.userId);
        } else {
          where.push(`status = 'visible'`);
        }
      }
      for (const f of filters) {
        if (policy.ownerScopedRead && f.col === 'user_id') continue;
        where.push(`${dbColOf(policy, f.col)} ${f.op === 'lte' ? '<=' : '='} ?`);
        binds.push(f.val);
      }
      let sql = `SELECT ${sqlCols} FROM ${tableName}`;
      if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
      if (Array.isArray(payload.order) && payload.order.length) {
        const ordParts: string[] = [];
        for (const o of payload.order) {
          if (!policy.columns.includes(o.col)) throw new Error(`invalid_order:${o.col}`);
          ordParts.push(`${dbColOf(policy, o.col)} ${o.ascending === false ? 'DESC' : 'ASC'}`);
        }
        sql += ` ORDER BY ${ordParts.join(', ')}`;
      }
      if (Array.isArray(payload.range) && payload.range.length === 2) {
        const from = Math.max(0, Math.floor(Number(payload.range[0]) || 0));
        const to = Math.max(from, Math.floor(Number(payload.range[1]) || from));
        const lim = Math.min(1000, to - from + 1);
        sql += ` LIMIT ${lim} OFFSET ${from}`;
      } else if (typeof payload.limit === 'number') {
        sql += ` LIMIT ${Math.min(1000, Math.max(1, Math.floor(payload.limit)))}`;
      } else if (policy.publicRead && !policy.ownerScopedRead) {
        // 游客也能读的公开表：没写 range / limit 时也不整表扫（range、limit 本来就最多 1000）
        sql += ' LIMIT 1000';
      }
      const rows = ((await env.DB.prepare(sql).bind(...binds).all()).results ?? []).map((r) => hydrateRow(policy, r));
      if (payload.single) {
        if (!rows.length) return jsonResponse({ data: null, error: { message: 'not_found' } }, 200);
        return jsonResponse({ data: rows[0], error: null });
      }
      if (payload.maybeSingle) {
        return jsonResponse({ data: rows[0] ?? null, error: null });
      }
      return jsonResponse({ data: rows, error: null });
    }

    if (payload.op === 'insert' || payload.op === 'upsert') {
      if (policy.insertOnly && payload.op === 'upsert') return jsonResponse({ error: { message: 'table_update_forbidden' } }, 403);
      const items = Array.isArray(payload.values) ? payload.values : payload.values ? [payload.values] : [];
      if (!items.length || items.length > 500) {
        return jsonResponse({ error: { message: 'invalid_values' } }, 400);
      }
      const returnedRows: Record<string, unknown>[] = [];
      for (const rawItem of items) {
        const rowObj: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(rawItem)) {
          if (k === 'user_id') {
            if (v && v !== auth!.userId) return jsonResponse({ error: { message: 'forbidden_owner_mismatch' } }, 403);
            continue;
          }
          if (!policy.writable.includes(k)) continue;
          rowObj[k] = v;
        }
        if (tableName === 'tovcore_originals') {
          const bad = checkOriginalPaths(rowObj, auth!.userId);
          if (bad) return jsonResponse({ error: { message: bad } }, 400);
        }
        if (policy.columns.includes('user_id')) rowObj.user_id = auth!.userId;
        if (policy.autoAuthorName && !rowObj.author_name) rowObj.author_name = auth!.displayName;
        if (policy.autoCreatedAt && !rowObj.created_at) rowObj.created_at = nowIso;
        if (policy.autoUpdatedAt && !rowObj.updated_at) rowObj.updated_at = nowIso;
        if (tableName === 'tovcore_users') {
          if (!rowObj.created_at) rowObj.created_at = nowIso;
          if (!rowObj.last_seen_at) rowObj.last_seen_at = nowIso;
        }
        if (tableName === 'tovcore_originals' && !rowObj.code) {
          rowObj.code = generateShortNumericCode(6);
        }

        const apiCols = Object.keys(rowObj);
        const dbCols = apiCols.map((c) => dbColOf(policy, c));
        const vals = apiCols.map((c) => encodeVal(policy, c, rowObj[c]));
        if (SEQ_TABLES.has(tableName)) {
          dbCols.push('updated_seq');
          vals.push(await nextUserSeq(env, auth!.userId));
        }
        const ph = dbCols.map(() => '?').join(', ');

        let sql = `INSERT INTO ${tableName} (${dbCols.join(', ')}) VALUES (${ph})`;
        if (payload.op === 'upsert') {
          const conflictCols = payload.onConflict && policy.conflictMap?.[payload.onConflict];
          if (!conflictCols) {
            return jsonResponse({ error: { message: 'disallowed_upsert_conflict' } }, 400);
          }
          if (payload.ignoreDuplicates) {
            sql += ` ON CONFLICT(${conflictCols}) DO NOTHING`;
          } else {
            const conflictSet = new Set(conflictCols.split(',').map((s) => s.trim()));
            const protectedCols = new Set(['user_id', 'created_at', 'email', 'apple_sub', 'public_id', 'old_public_id', 'is_admin', 'status', 'server_seq']);
            const upd = dbCols
              .filter((c) => !conflictSet.has(c) && !protectedCols.has(c))
              .map((c) => `${c} = excluded.${c}`);
            if (upd.length) {
              // 歌单：已删除的不能被比删除更早的写入复活（和 V2 同步同一条规则）
              const tombstoneGuard =
                tableName === 'tovcore_playlists'
                  ? ` AND (${tableName}.deleted_at IS NULL OR excluded.deleted_at IS NOT NULL OR excluded.updated_at >= ${tableName}.deleted_at)`
                  : '';
              sql += ` ON CONFLICT(${conflictCols}) DO UPDATE SET ${upd.join(', ')} WHERE ${tableName}.user_id = ?${tombstoneGuard}`;
              vals.push(auth!.userId);
            } else {
              sql += ` ON CONFLICT(${conflictCols}) DO NOTHING`;
            }
          }
        }
        const runRes = await env.DB.prepare(sql).bind(...vals).run();
        if (runRes.meta?.changes) {
          const out: Record<string, unknown> = { ...rowObj };
          if (runRes.meta?.last_row_id && policy.columns.includes('id') && !('id' in out)) {
            out.id = runRes.meta.last_row_id;
          }
          returnedRows.push(out);
        }
      }
      if (payload.select) {
        if (payload.single) return jsonResponse({ data: returnedRows[0] ?? null, error: null });
        if (payload.maybeSingle) return jsonResponse({ data: returnedRows[0] ?? null, error: null });
        return jsonResponse({ data: returnedRows, error: null });
      }
      return jsonResponse({ data: returnedRows, error: null });
    }

    if (payload.op === 'update') {
      if (policy.insertOnly) return jsonResponse({ error: { message: 'table_update_forbidden' } }, 403);
      // 更新必须带条件：user_id 条件只表示「本人」，不算条件；不带条件会改掉本人在该表的全部行（M13）
      if (!policy.singleRowPerUser && !filters.some((f) => f.col !== 'user_id')) {
        return jsonResponse({ error: { message: 'update_requires_filter' } }, 400);
      }
      const rawVals = (!Array.isArray(payload.values) ? payload.values : null) || {};
      if (tableName === 'tovcore_originals') {
        const bad = checkOriginalPaths(rawVals as Record<string, unknown>, auth!.userId);
        if (bad) return jsonResponse({ error: { message: bad } }, 400);
      }
      const sets: string[] = [];
      const binds: unknown[] = [];
      for (const [k, v] of Object.entries(rawVals)) {
        if (k === 'user_id' || !policy.writable.includes(k)) continue;
        sets.push(`${dbColOf(policy, k)} = ?`);
        binds.push(encodeVal(policy, k, v));
      }
      if (policy.autoUpdatedAt && !('updated_at' in rawVals)) {
        sets.push('updated_at = ?');
        binds.push(nowIso);
      }
      if (!sets.length) return jsonResponse({ data: [], error: null });
      if (SEQ_TABLES.has(tableName)) {
        sets.push('updated_seq = ?');
        binds.push(await nextUserSeq(env, auth!.userId));
      }

      const where: string[] = ['user_id = ?'];
      binds.push(auth!.userId);
      if (tableName === 'tovcore_playlists' && 'deleted_at' in rawVals && !rawVals.deleted_at && typeof rawVals.updated_at === 'string') {
        // 把歌单改成「没删」的写入：已删除的只有比删除更晚才算数，晚到的旧修改不能让它复活
        where.push('(deleted_at IS NULL OR ? >= deleted_at)');
        binds.push(rawVals.updated_at);
      }
      for (const f of filters) {
        if (f.col === 'user_id') continue;
        where.push(`${dbColOf(policy, f.col)} ${f.op === 'lte' ? '<=' : '='} ?`);
        binds.push(f.val);
      }
      const runRes = await env.DB.prepare(`UPDATE ${tableName} SET ${sets.join(', ')} WHERE ${where.join(' AND ')}`).bind(...binds).run();
      if (payload.select) {
        if (!runRes.meta?.changes) return jsonResponse({ data: [], error: null });
        const selCols = parseSelectCols(policy, payload.select);
        const selSql = `SELECT ${selCols.map((c) => dbColOf(policy, c)).join(', ')} FROM ${tableName} WHERE ${where.join(' AND ')}`;
        const selBinds = binds.slice(sets.length);
        const rows = ((await env.DB.prepare(selSql).bind(...selBinds).all()).results ?? []).map((r) => hydrateRow(policy, r));
        return jsonResponse({ data: rows, error: null });
      }
      return jsonResponse({ data: null, error: null });
    }

    if (payload.op === 'delete') {
      if (policy.noDelete || policy.insertOnly) return jsonResponse({ error: { message: 'table_delete_forbidden' } }, 403);
      // 删除必须带条件：user_id 条件只表示「本人」，不算条件；不带条件会删掉本人在该表的全部行（M13）
      if (!filters.some((f) => f.col !== 'user_id')) {
        return jsonResponse({ error: { message: 'delete_requires_filter' } }, 400);
      }
      const where: string[] = ['user_id = ?'];
      const binds: unknown[] = [auth!.userId];
      for (const f of filters) {
        if (f.col === 'user_id') continue;
        where.push(`${dbColOf(policy, f.col)} ${f.op === 'lte' ? '<=' : '='} ?`);
        binds.push(f.val);
      }
      await env.DB.prepare(`DELETE FROM ${tableName} WHERE ${where.join(' AND ')}`).bind(...binds).run();
      return jsonResponse({ data: null, error: null });
    }

    return jsonResponse({ error: { message: 'unsupported_op' } }, 400);
  } catch (err) {
    return jsonResponse({ data: null, error: { message: (err as Error).message } }, 400);
  }
}

// ── Vote Totals Aggregation (used by both /api/vote-totals and RPC fallbacks) ────
export async function handleDbRpc(request: Request, env: SyncEnv, fn: string): Promise<Response> {
  if (request.method !== 'POST') return jsonResponse({ error: { message: 'method_not_allowed' } }, 405);
  const body = (await request.json().catch(() => ({}))) as { args?: Record<string, unknown>; range?: [number, number] };
  const args = body.args && typeof body.args === 'object' ? body.args : (body as Record<string, unknown>);
  const auth = await verifyActiveSession(request.headers.get('authorization'), env);
  const nowIso = new Date().toISOString();

  const ok = (data: unknown) => {
    if (Array.isArray(data) && Array.isArray(body.range) && body.range.length === 2) {
      const from = Math.max(0, Number(body.range[0]) || 0);
      const to = Math.max(from, Number(body.range[1]) || from);
      return jsonResponse({ data: data.slice(from, to + 1), error: null });
    }
    return jsonResponse({ data, error: null });
  };

  try {
    const ctx: DbRpcContext = { request, env, body, args, auth, nowIso, ok };
    for (const part of [rpcSocial, rpcContent, rpcPosts]) {
      const res = await part(fn, ctx);
      if (res) return res;
    }
    switch (fn) {
      default:
        return jsonResponse({ data: null, error: { message: `unknown_rpc:${fn}` } }, 404);
    }
  } catch (err) {
    const e = err as Error & { status?: number };
    return jsonResponse({ data: null, error: { message: e.message || 'rpc_error' } }, e.status || 400);
  }
}
