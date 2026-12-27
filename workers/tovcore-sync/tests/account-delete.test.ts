// 删号（体检 H2）：删甲不动乙、推荐画像清除失败不当成功、中途出错可重跑、定时任务补删
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  ANONYMIZED_TABLES,
  DELETED_AUTHOR_NAME,
  DELETED_USER_ID,
  STUCK_DELETION_AFTER_MS,
  sweepStuckDeletions,
} from "../src/account-delete.ts";
import { deleteAccountCore } from "../src/auth.ts";
import { signAccessJwt, verifyAccessJwt } from "../src/jwt.ts";
import type { ActiveSessionAuth, D1Database, R2Bucket, SyncEnv } from "../src/types.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL = fs.readFileSync(path.resolve(__dirname, "../schema.sql"), "utf8");

const UID_A = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const UID_B = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";

function createLocalD1(opts: { failBatchOnce?: () => boolean } = {}): { db: D1Database; raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  raw.exec(SCHEMA_SQL);
  const db: D1Database = {
    prepare(query: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          bound = values.map((v) => (v === undefined ? null : v));
          return stmt;
        },
        async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
          const row = raw.prepare(query).get(...(bound as any[])) as Record<string, unknown> | undefined;
          if (!row) return null;
          if (col) return (row[col] as T) ?? null;
          return { ...row } as T;
        },
        async all<T = Record<string, unknown>>() {
          const rows = raw.prepare(query).all(...(bound as any[])) as Array<Record<string, unknown>>;
          return { results: rows.map((r) => ({ ...r }) as T), success: true };
        },
        async run() {
          const info = raw.prepare(query).run(...(bound as any[]));
          return { success: true, meta: { changes: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0) } };
        },
      };
      return stmt;
    },
    async batch(statements) {
      // 真实 D1 的 batch 是一个事务：要么全做要么全不做。这里模拟「整批没执行就出错」
      if (statements.length > 10 && opts.failBatchOnce?.()) throw new Error("D1_ERROR: simulated mid-delete failure");
      const out = [];
      for (const s of statements) out.push(await s.all());
      return out;
    },
    async exec(sql: string) {
      raw.exec(sql);
      return { count: 1 };
    },
  };
  return { db, raw };
}

function createMemoryR2(opts: { failDeleteOnce?: () => boolean } = {}) {
  const store = new Map<string, Uint8Array>();
  const bucket = {
    async delete(keys: string | string[]) {
      if (opts.failDeleteOnce?.()) throw new Error("R2_ERROR: simulated delete failure");
      for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k);
    },
    async list(o?: { prefix?: string }) {
      const prefix = o?.prefix || "";
      const objects = [...store.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, size: 1 }));
      return { objects, truncated: false };
    },
  } as unknown as R2Bucket;
  return { bucket, store };
}

async function makeEnv(db: D1Database, extras: Partial<SyncEnv> = {}): Promise<SyncEnv> {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const priv = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const pub = await crypto.subtle.exportKey("jwk", kp.publicKey);
  return {
    DB: db,
    AUTH_ES256_PRIVATE_JWK: JSON.stringify({ ...priv, kid: "k1" }),
    AUTH_ES256_PUBLIC_JWK: JSON.stringify({ ...pub, kid: "k1" }),
    JWT_ISSUER: "https://tovcore.com",
    JWT_AUDIENCE: "tovcore",
    RECO_BASE_URL: "https://reco.test",
    ...extras,
  };
}

// ---- 推荐服务的假响应：记下每次请求带的登录 ----
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
function mockReco(behavior: () => Response | Promise<Response>) {
  const calls: Array<{ url: string; authorization: string }> = [];
  globalThis.fetch = (async (input: any, init?: any) => {
    calls.push({ url: String(input), authorization: String(init?.headers?.authorization ?? "") });
    return behavior();
  }) as typeof fetch;
  return calls;
}
const recoOk = () => new Response(JSON.stringify({ ok: true }), { status: 200 });

// ---- 每张表放甲、乙各一行（从表结构里自动凑出合法的行） ----
/** 删号清单里「整行删除」的表 -> 表里记用户号的列 */
const DELETE_TABLES: Record<string, string[]> = {
  tovcore_applied_ops: ["user_id"], tovcore_reactions: ["user_id"], tovcore_artist_prefs: ["user_id"],
  tovcore_playlists: ["user_id"], tovcore_playlist_adds: ["user_id"], tovcore_staged_blobs: ["user_id"],
  tovcore_originals: ["user_id"], tovcore_original_reports: ["user_id"],
  tovcore_follows: ["follower_id", "followee_id"], tovcore_blocks: ["blocker_id", "blocked_id"],
  tovcore_now_playing: ["user_id"], tovcore_posts: ["user_id"], tovcore_post_replies: ["user_id"],
  tovcore_post_amens: ["user_id"], tovcore_post_saves: ["user_id"], tovcore_post_reports: ["user_id"],
  tovcore_post_seen: ["user_id"], tovcore_contrib: ["user_id"], tovcore_lyrics: ["user_id"],
  tovcore_lyric_votes: ["user_id"], tovcore_lyric_reports: ["user_id"], tovcore_corrections: ["user_id"],
  tovcore_correction_votes: ["user_id"], tovcore_correction_reports: ["user_id"], tovcore_objections: ["user_id"],
  tovcore_objection_agrees: ["user_id"], tovcore_objection_reports: ["user_id"], tovcore_artist_warnings: ["user_id"],
  tovcore_artist_warning_reports: ["user_id"], tovcore_song_links: ["user_id"], tovcore_song_link_reports: ["user_id"],
  tovcore_tag_votes: ["user_id"], tovcore_tempo_votes: ["user_id"], tovcore_version_votes: ["user_id"],
  tovcore_season_votes: ["user_id"], tovcore_listen_songs: ["user_id"], tovcore_reco_taste: ["user_id"],
  tovcore_reco_evidence_daily: ["user_id"], tovcore_sessions: ["user_id"],
  // 体检 H2 补的 7 张整行删除的表（另 4 张只抹署名，见 ANONYMIZED_TABLES 与 revision_reports）
  tovcore_editor_trust: ["user_id"], tovcore_limit_requests: ["user_id"], tovcore_submissions: ["user_id"],
  tovcore_community_song_reports: ["user_id"], tovcore_group_sessions: ["owner_user_id"],
  tovcore_mcp_proposals: ["user_id"], tovcore_mcp_tokens: ["user_id"],
  // 电视配对表（6 位配对码改动后补）：已批准未领走的行记着账号
  tovcore_tv_logins: ["user_id"],
  // MCP 投影片 deck（D-543）：带账号生成的删号时清掉
  tovcore_mcp_slide_decks: ["user_id"],
};
const ANON_TABLES = [...ANONYMIZED_TABLES, "tovcore_revision_reports"];
/** 表里有用户号列、但这次不处理的表（原因见 docs/ACCOUNT-DELETE.md） */
const KNOWN_NOT_PURGED = [
  "tovcore_users", "tovcore_community_songs", "tovcore_otp_codes", "tovcore_banned_users",
  "tovcore_admin_edits", "tovcore_song_hidden", "tovcore_artist_recommend", "tovcore_song_recommend",
];

type Col = { name: string; type: string; notnull: number; dflt_value: unknown; pk: number };

function createMcpTokens(raw: DatabaseSync) {
  raw.exec(`CREATE TABLE IF NOT EXISTS tovcore_mcp_tokens (
    token_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL DEFAULT 'AI Client',
    token_hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, scopes TEXT NOT NULL DEFAULT 'read',
    created_at INTEGER NOT NULL, last_used_at INTEGER, revoked_at INTEGER)`);
}

/** 往一张表里放一行：用户号列填 owner，其余必填列按类型凑，CHECK 取第一个允许值 */
function seedRow(raw: DatabaseSync, table: string, userCols: string[], owner: string, tag: string, overrides: Record<string, unknown> = {}) {
  const cols = raw.prepare(`PRAGMA table_info(${table})`).all() as Col[];
  const ddl = String((raw.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(table) as any)?.sql ?? "");
  const values: Record<string, unknown> = {};
  for (const c of cols) {
    if (c.name in overrides) { values[c.name] = overrides[c.name]; continue; }
    const isUserCol = userCols.includes(c.name);
    const isAutoPk = c.pk === 1 && /INTEGER/i.test(c.type) && cols.filter((x) => x.pk).length === 1;
    if (isAutoPk) continue;
    if (isUserCol) {
      // 多个用户号列时：第一列放 owner，其余列放这一行专属的「别人」
      values[c.name] = c.name === userCols[0] ? owner : `other-of-${tag}`;
      continue;
    }
    const check = new RegExp(`${c.name}\\s+\\w+[^,]*CHECK\\s*\\(\\s*${c.name}\\s+IN\\s*\\(([^)]*)\\)`, "i").exec(ddl);
    if (check) { values[c.name] = check[1].split(",")[0].trim().replace(/^'|'$/g, ""); continue; }
    if (!c.notnull && c.dflt_value === null && c.pk === 0) continue;
    if (c.dflt_value !== null && c.pk === 0) continue;
    values[c.name] = /INT|REAL/i.test(c.type) ? Number(`${tag === "A" ? 1 : 2}${c.pk ? 7 : 0}`) : `${table}.${c.name}.${tag}`;
  }
  const names = Object.keys(values);
  raw.prepare(`INSERT INTO ${table} (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`).run(...(names.map((n) => values[n]) as any[]));
}

function rowsOf(raw: DatabaseSync, table: string, cols: string[], who: string): Array<Record<string, unknown>> {
  const where = cols.map((c) => `${c} = ?`).join(" OR ");
  return (raw.prepare(`SELECT * FROM ${table} WHERE ${where} ORDER BY rowid`).all(...cols.map(() => who)) as any[]).map((r) => ({ ...r }));
}

function seedUser(raw: DatabaseSync, uid: string, tag: string, nowMs: number) {
  const iso = new Date(nowMs).toISOString();
  raw.prepare("INSERT INTO tovcore_users (user_id, email, display_name, status, created_at, last_seen_at) VALUES (?,?,?,'active',?,?)")
    .run(uid, `${tag}@t.com`, `Name-${tag}`, iso, iso);
  raw.prepare("INSERT INTO tovcore_sessions (session_id, user_id, refresh_token_hash, device_id, device_name, platform, is_tv, created_at, last_seen_at, expires_at) VALUES (?,?,?,?,?,?,0,?,0,?)")
    .run(`sess-${tag}`, uid, `h-${tag}`, `d-${tag}`, "Test", "web", nowMs, nowMs + 86400_000);
}

async function authFor(env: SyncEnv, uid: string, sid: string): Promise<ActiveSessionAuth> {
  return { userId: uid, sessionId: sid, email: "", displayName: null, publicId: null, isAdmin: false, isTv: false } as unknown as ActiveSessionAuth;
}

function seedEverything(raw: DatabaseSync, nowMs: number) {
  createMcpTokens(raw);
  seedUser(raw, UID_A, "A", nowMs);
  seedUser(raw, UID_B, "B", nowMs);
  const sess = new Set(["tovcore_sessions"]);
  for (const [table, cols] of Object.entries(DELETE_TABLES)) {
    if (sess.has(table)) continue; // 登录记录已由 seedUser 放好
    seedRow(raw, table, cols, UID_A, "A");
    seedRow(raw, table, cols, UID_B, "B");
  }
  // 关注 / 屏蔽：再放一条「别人 -> 甲」，被删的是甲相关的所有行
  seedRow(raw, "tovcore_follows", ["followee_id", "follower_id"], UID_A, "A2");
  seedRow(raw, "tovcore_blocks", ["blocked_id", "blocker_id"], UID_A, "A2");
  for (const table of ANONYMIZED_TABLES) {
    seedRow(raw, table, ["user_id"], UID_A, "A", { author_name: "甲的署名" });
    seedRow(raw, table, ["user_id"], UID_B, "B", { author_name: "乙的署名" });
  }
  seedRow(raw, "tovcore_revision_reports", ["user_id"], UID_A, "A");
  seedRow(raw, "tovcore_revision_reports", ["user_id"], UID_B, "B");
  seedRow(raw, "tovcore_community_songs", ["user_id"], UID_A, "A", { kind: "upload", status: "active", created_at: "t", updated_at: "t" });
  seedRow(raw, "tovcore_community_songs", ["user_id"], UID_B, "B", { kind: "upload", status: "active", created_at: "t", updated_at: "t" });
}

const R2_KEYS = (uid: string) => [`originals/${uid}/a`, `user-audio/${uid}/b`, `community-audio/${uid}/c`, `v2/staging/${uid}/d`];

test("表清单守卫：库里每张带用户号的表，要么在删号清单里，要么写明了为什么不处理", () => {
  const raw = new DatabaseSync(":memory:");
  raw.exec(SCHEMA_SQL);
  createMcpTokens(raw);
  const known = new Set([...Object.keys(DELETE_TABLES), ...ANON_TABLES, ...KNOWN_NOT_PURGED]);
  const missing: string[] = [];
  for (const t of raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'tovcore_%'").all() as Array<{ name: string }>) {
    const cols = (raw.prepare(`PRAGMA table_info(${t.name})`).all() as Col[]).map((c) => c.name);
    if (cols.some((c) => /user_id|follower_id|followee_id|blocker_id|blocked_id|owner_user_id/.test(c)) && !known.has(t.name)) missing.push(t.name);
  }
  assert.deepEqual(missing, [], `这些表带用户号但没进删号清单：${missing.join(", ")}（加进 src/account-delete.ts 或写明为什么不处理）`);
});

test("删甲不动乙：每张表甲的行已删除或已抹署名，乙的行逐条不变；文件、推荐画像同样", async () => {
  const nowMs = Date.now();
  const { db, raw } = createLocalD1();
  const { bucket, store } = createMemoryR2();
  const env = await makeEnv(db, { MEDIA: bucket });
  seedEverything(raw, nowMs);
  for (const k of [...R2_KEYS(UID_A), ...R2_KEYS(UID_B)]) store.set(k, new Uint8Array([1]));
  const calls = mockReco(recoOk);

  const beforeB = new Map<string, unknown>();
  for (const [t, cols] of Object.entries(DELETE_TABLES)) beforeB.set(t, rowsOf(raw, t, cols, UID_B));
  for (const t of ANON_TABLES) beforeB.set(t, rowsOf(raw, t, ["user_id"], UID_B));
  beforeB.set("tovcore_community_songs", rowsOf(raw, "tovcore_community_songs", ["user_id"], UID_B));
  beforeB.set("tovcore_users", raw.prepare("SELECT * FROM tovcore_users WHERE user_id = ?").all(UID_B));
  const anonBefore = new Map<string, Array<Record<string, unknown>>>();
  for (const t of ANONYMIZED_TABLES) anonBefore.set(t, rowsOf(raw, t, ["user_id"], UID_A));
  for (const [t, rows] of beforeB) assert.ok((rows as unknown[]).length > 0, `准备数据：${t} 里乙应该有行`);

  const res = await deleteAccountCore(await authFor(env, UID_A, "sess-A"), "Bearer user-supplied", env);
  assert.deepEqual({ ok: res.ok, status: res.status, files: res.files }, { ok: true, status: 200, files: 4 });

  // 整行删除的表：甲 0 行，乙逐条不变
  for (const [t, cols] of Object.entries(DELETE_TABLES)) {
    assert.equal(rowsOf(raw, t, cols, UID_A).length, 0, `${t}：甲的行应已删除`);
    assert.deepEqual(rowsOf(raw, t, cols, UID_B), beforeB.get(t), `${t}：乙的行不应变化`);
  }
  // 只抹署名的表：甲的行还在、内容不变，署名和账号关联抹成占位；乙不变
  for (const t of ANONYMIZED_TABLES) {
    assert.equal(rowsOf(raw, t, ["user_id"], UID_A).length, 0, `${t}：甲的账号关联应已抹掉`);
    const kept = raw.prepare(`SELECT * FROM ${t} WHERE user_id = ? ORDER BY rowid`).all(DELETED_USER_ID) as Array<Record<string, unknown>>;
    assert.equal(kept.length, anonBefore.get(t)!.length, `${t}：内容行应保留`);
    for (const [i, row] of kept.entries()) {
      const before = anonBefore.get(t)![i]!;
      assert.equal(row.author_name, DELETED_AUTHOR_NAME);
      assert.notEqual(before.author_name, DELETED_AUTHOR_NAME);
      const { user_id: _a, author_name: _b, ...restNow } = row;
      const { user_id: _c, author_name: _d, ...restBefore } = before;
      assert.deepEqual(restNow, restBefore, `${t}：除署名和账号外内容不变`);
    }
    assert.deepEqual(rowsOf(raw, t, ["user_id"], UID_B), beforeB.get(t), `${t}：乙的行不应变化`);
  }
  assert.equal(rowsOf(raw, "tovcore_revision_reports", ["user_id"], UID_A).length, 0);
  assert.equal((raw.prepare("SELECT count(*) c FROM tovcore_revision_reports WHERE user_id = ?").get(DELETED_USER_ID) as any).c, 1);
  assert.deepEqual(rowsOf(raw, "tovcore_revision_reports", ["user_id"], UID_B), beforeB.get("tovcore_revision_reports"));
  // 社区上传：甲的下架并解除账号关联，乙不变
  assert.equal(rowsOf(raw, "tovcore_community_songs", ["user_id"], UID_A).length, 0);
  assert.equal((raw.prepare("SELECT count(*) c FROM tovcore_community_songs WHERE status = 'withdrawn' AND user_id IS NULL").get() as any).c, 1);
  assert.deepEqual(rowsOf(raw, "tovcore_community_songs", ["user_id"], UID_B), beforeB.get("tovcore_community_songs"));
  // 账号行：甲没了，乙不变
  assert.equal(raw.prepare("SELECT 1 FROM tovcore_users WHERE user_id = ?").get(UID_A), undefined);
  assert.deepEqual(raw.prepare("SELECT * FROM tovcore_users WHERE user_id = ?").all(UID_B), beforeB.get("tovcore_users"));
  // 文件
  for (const k of R2_KEYS(UID_A)) assert.equal(store.has(k), false);
  for (const k of R2_KEYS(UID_B)) assert.equal(store.has(k), true);
  // 推荐画像：调用了清除接口，用的是用户自己的登录
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://reco.test/api/reco/purge");
  assert.equal(calls[0]!.authorization, "Bearer user-supplied");
});

test("举报记录撞主键：两个已删号用户举报过同一条修改，只留一条匿名举报，不报错，未删号用户的举报不动", async () => {
  const { db, raw } = createLocalD1();
  const env = await makeEnv(db);
  seedUser(raw, UID_A, "A", Date.now());
  seedUser(raw, UID_B, "B", Date.now());
  const ins = raw.prepare("INSERT INTO tovcore_revision_reports (revision_id, user_id, reason, created_at) VALUES (?,?,?,?)");
  ins.run(7, DELETED_USER_ID, "更早已删号用户的举报", "t0");
  ins.run(7, UID_A, "甲的举报", "t1");
  ins.run(7, UID_B, "乙的举报", "t2");
  ins.run(8, UID_A, "甲的另一条", "t3");
  mockReco(recoOk);
  const res = await deleteAccountCore(await authFor(env, UID_A, "sess-A"), "Bearer x", env);
  assert.equal(res.ok, true);
  const all = (raw.prepare("SELECT revision_id, user_id, reason FROM tovcore_revision_reports ORDER BY revision_id, user_id").all() as Array<Record<string, unknown>>).map((r) => ({ ...r }));
  assert.deepEqual(all, [
    { revision_id: 7, user_id: UID_B, reason: "乙的举报" },
    { revision_id: 7, user_id: DELETED_USER_ID, reason: "更早已删号用户的举报" },
    { revision_id: 8, user_id: DELETED_USER_ID, reason: "甲的另一条" },
  ]);
});

test("推荐画像清除失败不能当成功：返回失败，账号留在「删除中」，其它数据已清", async () => {
  const nowMs = Date.now();
  for (const [name, behavior] of [
    ["推荐服务回 500", () => new Response("boom", { status: 500 })],
    ["推荐服务回 200 但内容不是成功", () => new Response(JSON.stringify({ error: "x" }), { status: 200 })],
    ["连不上推荐服务", () => { throw new Error("network"); }],
  ] as Array<[string, () => Response]>) {
    const { db, raw } = createLocalD1();
    const env = await makeEnv(db);
    seedUser(raw, UID_A, "A", nowMs);
    seedUser(raw, UID_B, "B", nowMs);
    seedRow(raw, "tovcore_posts", ["user_id"], UID_A, "A");
    seedRow(raw, "tovcore_posts", ["user_id"], UID_B, "B");
    mockReco(behavior);
    const res = await deleteAccountCore(await authFor(env, UID_A, "sess-A"), "Bearer x", env);
    assert.equal(res.ok, false, name);
    assert.equal(res.status, 502, name);
    assert.match(String(res.error), /^reco_purge_/, name);
    const row = raw.prepare("SELECT status FROM tovcore_users WHERE user_id = ?").get(UID_A) as any;
    assert.equal(row?.status, "deleting", `${name}：账号行必须留着等补删`);
    assert.equal(rowsOf(raw, "tovcore_posts", ["user_id"], UID_A).length, 0, name);
    assert.equal(rowsOf(raw, "tovcore_posts", ["user_id"], UID_B).length, 1, name);
  }
});

test("用户的登录过期被推荐服务拒绝（401）时，改用服务端现签的短期令牌重试一次", async () => {
  const { db, raw } = createLocalD1();
  const env = await makeEnv(db);
  seedUser(raw, UID_A, "A", Date.now());
  let n = 0;
  const calls = mockReco(() => (++n === 1 ? new Response("no", { status: 401 }) : recoOk()));
  const res = await deleteAccountCore(await authFor(env, UID_A, "sess-A"), "Bearer expired", env);
  assert.equal(res.ok, true);
  assert.equal(calls.length, 2);
  const claims = await verifyAccessJwt(calls[1]!.authorization, env);
  assert.equal(claims?.sub, UID_A);
});

test("中途出错：账号停在「删除中」、登录已吊销；定时任务一小时后接着删完，且重跑不报错、不误删别人", async () => {
  const nowMs = Date.now();
  const stage = ["r2", "d1"] as const;
  for (const failAt of stage) {
    let failedOnce = false;
    const fail = () => (failedOnce ? false : (failedOnce = true));
    const { db, raw } = createLocalD1({ failBatchOnce: failAt === "d1" ? fail : undefined });
    const { bucket, store } = createMemoryR2({ failDeleteOnce: failAt === "r2" ? fail : undefined });
    const env = await makeEnv(db, { MEDIA: bucket });
    seedEverything(raw, nowMs);
    for (const k of [...R2_KEYS(UID_A), ...R2_KEYS(UID_B)]) store.set(k, new Uint8Array([1]));
    const calls = mockReco(recoOk);
    const beforeB = rowsOf(raw, "tovcore_posts", ["user_id"], UID_B);

    // 第一次：出错
    await assert.rejects(() => deleteAccountCore({ userId: UID_A, sessionId: "sess-A", isTv: false } as unknown as ActiveSessionAuth, "Bearer x", env), /simulated/);
    const stuck = raw.prepare("SELECT status FROM tovcore_users WHERE user_id = ?").get(UID_A) as any;
    assert.equal(stuck.status, "deleting", `${failAt}：停在删除中`);
    assert.equal((raw.prepare("SELECT revoked_at FROM tovcore_sessions WHERE session_id = 'sess-A'").get() as any).revoked_at !== null, true, `${failAt}：登录已吊销`);

    // 不到 1 小时：定时任务不动它
    const early = await sweepStuckDeletions(env, nowMs + STUCK_DELETION_AFTER_MS - 60_000);
    assert.deepEqual(early, { found: 0, completed: 0, failed: 0 }, `${failAt}：没到 1 小时不处理`);
    assert.ok(raw.prepare("SELECT 1 FROM tovcore_users WHERE user_id = ?").get(UID_A), `${failAt}：还在`);

    // 超过 1 小时：定时任务补删，推荐画像用现签令牌（没有用户的登录）
    const late = await sweepStuckDeletions(env, nowMs + STUCK_DELETION_AFTER_MS + 60_000);
    assert.deepEqual(late, { found: 1, completed: 1, failed: 0 }, `${failAt}：补删完成`);
    assert.equal(raw.prepare("SELECT 1 FROM tovcore_users WHERE user_id = ?").get(UID_A), undefined);
    for (const [t, cols] of Object.entries(DELETE_TABLES)) assert.equal(rowsOf(raw, t, cols, UID_A).length, 0, `${failAt}：${t} 甲应已清`);
    for (const k of R2_KEYS(UID_A)) assert.equal(store.has(k), false);
    for (const k of R2_KEYS(UID_B)) assert.equal(store.has(k), true);
    assert.deepEqual(rowsOf(raw, "tovcore_posts", ["user_id"], UID_B), beforeB);
    assert.ok(raw.prepare("SELECT 1 FROM tovcore_users WHERE user_id = ?").get(UID_B), "乙的账号还在");
    const claims = await verifyAccessJwt(calls.at(-1)!.authorization, env);
    assert.equal(claims?.sub, UID_A, `${failAt}：补删用现签令牌清推荐画像`);

    // 再跑一轮：什么都没有，不报错
    assert.deepEqual(await sweepStuckDeletions(env, nowMs + 2 * STUCK_DELETION_AFTER_MS), { found: 0, completed: 0, failed: 0 });
  }
});

test("定时任务：推荐服务一直不通时账号继续留在「删除中」，下一轮再试；好账号不受影响", async () => {
  const nowMs = Date.now();
  const { db, raw } = createLocalD1();
  const env = await makeEnv(db);
  seedUser(raw, UID_A, "A", nowMs - 3 * STUCK_DELETION_AFTER_MS);
  seedUser(raw, UID_B, "B", nowMs); // 乙是正常在线用户
  raw.prepare("UPDATE tovcore_users SET status = 'deleting' WHERE user_id = ?").run(UID_A);
  mockReco(() => new Response("down", { status: 503 }));
  assert.deepEqual(await sweepStuckDeletions(env, nowMs), { found: 1, completed: 0, failed: 1 });
  assert.ok(raw.prepare("SELECT 1 FROM tovcore_users WHERE user_id = ?").get(UID_A));
  mockReco(recoOk);
  assert.deepEqual(await sweepStuckDeletions(env, nowMs), { found: 1, completed: 1, failed: 0 });
  assert.equal(raw.prepare("SELECT 1 FROM tovcore_users WHERE user_id = ?").get(UID_A), undefined);
  assert.equal((raw.prepare("SELECT status FROM tovcore_users WHERE user_id = ?").get(UID_B) as any).status, "active");
});

test("电视登录的会话不能删号（原有规则不变）", async () => {
  const { db } = createLocalD1();
  const env = await makeEnv(db);
  const res = await deleteAccountCore({ userId: UID_A, isTv: true } as unknown as ActiveSessionAuth, "Bearer x", env);
  assert.deepEqual({ ok: res.ok, status: res.status }, { ok: false, status: 403 });
});
