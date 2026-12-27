import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { signAnonToken, verifyAccountJwt as verifyRecoJwt, verifyAnonToken } from "../../tovcore-reco/src/core.js";
import { handleAuthRoute, handleTvLogin } from "../src/auth.ts";
import {
  getCommunitySongForSsrD1,
  markEmbedBlockedD1,
  reportCommunitySongD1,
  upsertCommunitySongD1,
  withdrawCommunitySongD1,
} from "../src/community-d1.ts";
import { runHourlyDigest } from "../src/cron.ts";
import { handleDbRpc, handleDbTable } from "../src/db-gateway.ts";
import { signAccessJwt, verifyAccessJwt, verifyActiveSession } from "../src/jwt.ts";
import type { D1Database, R2Bucket, SyncEnv } from "../src/types.ts";
import { handleV2SyncRoute } from "../src/v2-sync.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL = fs.readFileSync(path.resolve(__dirname, "../schema.sql"), "utf8");

function createLocalD1(): { db: D1Database; raw: DatabaseSync } {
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

function createMemoryR2() {
  const store = new Map<string, Uint8Array>();
  const bucket: R2Bucket = {
    async put(key, value) {
      const buf = value instanceof ArrayBuffer
        ? new Uint8Array(value)
        : ArrayBuffer.isView(value)
        ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        : new TextEncoder().encode(String(value));
      store.set(key, buf);
    },
    async get(key) {
      const buf = store.get(key);
      if (!buf) return null;
      return {
        body: new ReadableStream({
          start(c) {
            c.enqueue(buf);
            c.close();
          },
        }),
        size: buf.byteLength,
        httpEtag: `"${key}"`,
        httpMetadata: { contentType: "audio/mpeg" },
        async arrayBuffer() {
          return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
        },
      };
    },
    async head(key) {
      const buf = store.get(key);
      if (!buf) return null;
      return { size: buf.byteLength, httpEtag: `"${key}"`, httpMetadata: { contentType: "audio/mpeg" } };
    },
    async delete(keys) {
      const arr = Array.isArray(keys) ? keys : [keys];
      for (const k of arr) store.delete(k);
    },
    async list(opts) {
      const prefix = opts?.prefix || "";
      const objects = [...store.keys()]
        .filter((k) => k.startsWith(prefix))
        .map((key) => ({ key, size: store.get(key)!.byteLength }));
      return { objects, truncated: false };
    },
  };
  return { bucket, store };
}

async function generateEs256Jwks() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const priv = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const pub = await crypto.subtle.exportKey("jwk", kp.publicKey);
  priv.kid = "k-test-1";
  pub.kid = "k-test-1";
  return {
    privateKey: kp.privateKey,
    privateJwk: JSON.stringify(priv),
    publicJwk: JSON.stringify(pub),
  };
}

function makeEnv(db: D1Database, jwks: { privateJwk: string; publicJwk: string }, extras: Partial<SyncEnv> = {}): SyncEnv {
  return {
    DB: db,
    AUTH_ES256_PRIVATE_JWK: jwks.privateJwk,
    AUTH_ES256_PUBLIC_JWK: jwks.publicJwk,
    JWT_ISSUER: "https://tovcore.com",
    JWT_AUDIENCE: "tovcore",
    ...extras,
  };
}

async function rawSign(header: object, payload: object, privateKey: CryptoKey): Promise<string> {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const input = `${enc(header)}.${enc(payload)}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, new TextEncoder().encode(input));
  return `${input}.${Buffer.from(new Uint8Array(sig)).toString("base64url")}`;
}

test("ES256 JWT sign/verify + cross-service tovcore-reco verification (positive & negative)", async () => {
  const { db } = createLocalD1();
  const jwks = await generateEs256Jwks();
  const env = makeEnv(db, jwks);
  const uid = "11111111-2222-3333-4444-555555555555";
  const nowSec = Math.floor(Date.now() / 1000);

  const { token } = await signAccessJwt(
    { userId: uid, sessionId: "sess_1", email: "user@tovcore.com" },
    env,
    nowSec,
  );

  // Positive: tovcore-sync verify
  const verified = await verifyAccessJwt(token, env, nowSec);
  assert.equal(verified?.sub, uid);
  assert.equal(verified?.sid, "sess_1");

  // Positive: cross-service tovcore-reco verifyAccountJwt
  const recoSub = await verifyRecoJwt(`Bearer ${token}`, {
    AUTH_ES256_PUBLIC_JWK: jwks.publicJwk,
    JWT_ISSUER: "https://tovcore.com",
    JWT_AUDIENCE: "tovcore",
  });
  assert.equal(recoSub, `acct:${uid}`);

  // Negative: tampered signature
  const parts = token.split(".");
  const tampered = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -4)}AAAA`;
  assert.equal(await verifyAccessJwt(tampered, env, nowSec), null);
  assert.equal(await verifyRecoJwt(`Bearer ${tampered}`, { AUTH_ES256_PUBLIC_JWK: jwks.publicJwk }), null);

  // Negative: wrong issuer
  const wrongIss = await rawSign(
    { alg: "ES256", typ: "JWT", kid: "k-test-1" },
    { iss: "https://evil.example", aud: "tovcore", sub: uid, sid: "s", iat: nowSec, exp: nowSec + 3600 },
    jwks.privateKey,
  );
  assert.equal(await verifyAccessJwt(wrongIss, env, nowSec), null);
  assert.equal(await verifyRecoJwt(`Bearer ${wrongIss}`, { AUTH_ES256_PUBLIC_JWK: jwks.publicJwk }), null);

  // Negative: wrong audience
  const wrongAud = await rawSign(
    { alg: "ES256", typ: "JWT", kid: "k-test-1" },
    { iss: "https://tovcore.com", aud: "other-app", sub: uid, sid: "s", iat: nowSec, exp: nowSec + 3600 },
    jwks.privateKey,
  );
  assert.equal(await verifyAccessJwt(wrongAud, env, nowSec), null);
  assert.equal(await verifyRecoJwt(`Bearer ${wrongAud}`, { AUTH_ES256_PUBLIC_JWK: jwks.publicJwk }), null);

  // Negative: expired
  const expired = await rawSign(
    { alg: "ES256", typ: "JWT", kid: "k-test-1" },
    { iss: "https://tovcore.com", aud: "tovcore", sub: uid, sid: "s", iat: nowSec - 7200, exp: nowSec - 60 },
    jwks.privateKey,
  );
  assert.equal(await verifyAccessJwt(expired, env, nowSec), null);
  assert.equal(await verifyRecoJwt(`Bearer ${expired}`, { AUTH_ES256_PUBLIC_JWK: jwks.publicJwk }), null);

  // Negative: non-UUID sub
  const badSub = await rawSign(
    { alg: "ES256", typ: "JWT", kid: "k-test-1" },
    { iss: "https://tovcore.com", aud: "tovcore", sub: "not-a-uuid", sid: "s", iat: nowSec, exp: nowSec + 3600 },
    jwks.privateKey,
  );
  assert.equal(await verifyAccessJwt(badSub, env, nowSec), null);
  assert.equal(await verifyRecoJwt(`Bearer ${badSub}`, { AUTH_ES256_PUBLIC_JWK: jwks.publicJwk }), null);

  // Negative: alg=none rejected
  const algNone = await rawSign(
    { alg: "none", typ: "JWT" },
    { iss: "https://tovcore.com", aud: "tovcore", sub: uid, sid: "s", iat: nowSec, exp: nowSec + 3600 },
    jwks.privateKey,
  );
  assert.equal(await verifyAccessJwt(algNone, env, nowSec), null);
  assert.equal(await verifyRecoJwt(`Bearer ${algNone}`, { AUTH_ES256_PUBLIC_JWK: jwks.publicJwk }), null);
});

test("Auth OTP returns 503 when RESEND_API_KEY missing; TV login & Admin RPC permissions + deleteAccount 4-prefix R2 cleanup", async () => {
  const { db, raw } = createLocalD1();
  const { bucket, store } = createMemoryR2();
  const jwks = await generateEs256Jwks();
  const envNoResend = makeEnv(db, jwks, { MEDIA: bucket });

  // 1. Missing RESEND_API_KEY must return 503 (never silent success)
  const r503 = await handleAuthRoute(
    new Request("https://tovcore.com/api/auth/request-code", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "member@tovcore.com" }),
    }),
    envNoResend,
    "/request-code",
  );
  assert.equal(r503.status, 503);
  const body503 = (await r503.json()) as { error?: string };
  assert.ok(body503.error && body503.error.length > 0);

  // 2. Seed regular user + admin user + sessions directly to test RBAC, TV login, and deleteAccount
  const uid = "22222222-3333-4444-5555-666666666666";
  const adminUid = "99999999-8888-7777-6666-555555555555";
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  raw.prepare("INSERT INTO tovcore_users (user_id, email, display_name, is_admin, status, created_at, last_seen_at) VALUES (?, ?, ?, 0, 'active', ?, ?)").run(uid, "member@tovcore.com", "Member", nowIso, nowIso);
  raw.prepare("INSERT INTO tovcore_users (user_id, email, display_name, is_admin, status, created_at, last_seen_at) VALUES (?, ?, ?, 1, 'active', ?, ?)").run(adminUid, "admin@tovcore.com", "Admin", nowIso, nowIso);
  raw.prepare("INSERT INTO tovcore_sessions (session_id, user_id, refresh_token_hash, device_id, device_name, platform, is_tv, created_at, last_seen_at, expires_at) VALUES ('s-user', ?, 'h1', 'dev1', 'Test', 'web', 0, ?, 0, ?)").run(uid, nowMs, nowMs + 86400_000);
  raw.prepare("INSERT INTO tovcore_sessions (session_id, user_id, refresh_token_hash, device_id, device_name, platform, is_tv, created_at, last_seen_at, expires_at) VALUES ('s-admin', ?, 'h2', 'dev1', 'Test', 'web', 0, ?, 0, ?)").run(adminUid, nowMs, nowMs + 86400_000);
  raw.prepare("INSERT INTO tovcore_sessions (session_id, user_id, refresh_token_hash, device_id, device_name, platform, is_tv, created_at, last_seen_at, expires_at) VALUES ('s-admin-tv', ?, 'h3', 'dev1', 'Test', 'web', 1, ?, 0, ?)").run(adminUid, nowMs, nowMs + 86400_000);

  const nowSec = Math.floor(nowMs / 1000);
  const { token: userToken } = await signAccessJwt({ userId: uid, sessionId: "s-user", email: "member@tovcore.com" }, envNoResend, nowSec);
  const { token: adminToken } = await signAccessJwt({ userId: adminUid, sessionId: "s-admin", email: "admin@tovcore.com" }, envNoResend, nowSec);
  const { token: adminTvToken } = await signAccessJwt({ userId: adminUid, sessionId: "s-admin-tv", email: "admin@tovcore.com", isTv: true }, envNoResend, nowSec);

  // Ordinary user rejected on admin RPC (403)
  const nonAdminRpc = await handleDbRpc(
    new Request("https://tovcore.com/api/db/rpc/tovcore_admin_edit_put", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ p_kind: "song", p_target: "1001", p_patch: { title: "新标题" } }),
    }),
    envNoResend,
    "tovcore_admin_edit_put",
  );
  assert.equal(nonAdminRpc.status, 403);

  // TV session (even of an admin!) rejected on admin RPC (403)
  const tvAdminRpc = await handleDbRpc(
    new Request("https://tovcore.com/api/db/rpc/tovcore_admin_edit_put", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminTvToken}` },
      body: JSON.stringify({ p_kind: "song", p_target: "1001", p_patch: { title: "新标题" } }),
    }),
    envNoResend,
    "tovcore_admin_edit_put",
  );
  assert.equal(tvAdminRpc.status, 403);

  // Real admin succeeds (200)
  const okAdminRpc = await handleDbRpc(
    new Request("https://tovcore.com/api/db/rpc/tovcore_admin_edit_put", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ p_kind: "song", p_target: "1001", p_patch: { title: "新标题" } }),
    }),
    envNoResend,
    "tovcore_admin_edit_put",
  );
  assert.equal(okAdminRpc.status, 200);

  // TV login flow: start -> approve -> poll issues tv=1 token, and tv=1 is REJECTED on delete-account (403)
  const tvStart = await handleTvLogin(
    new Request("https://tovcore.com/api/tv-login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "start" }),
    }),
    envNoResend,
  );
  assert.equal(tvStart.status, 200);
  const { code: tvCode, device: tvDevice } = (await tvStart.json()) as { code: string; device: string };
  assert.match(tvCode, /^\d{6}$/);

  const tvApprove = await handleTvLogin(
    new Request("https://tovcore.com/api/tv-login", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ action: "approve", code: tvCode }),
    }),
    envNoResend,
  );
  assert.equal(tvApprove.status, 200);

  const tvPoll = await handleTvLogin(
    new Request("https://tovcore.com/api/tv-login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "poll", device: tvDevice }),
    }),
    envNoResend,
  );
  assert.equal(tvPoll.status, 200);
  const tvSession = (await tvPoll.json()) as { ok?: boolean; access_token: string };
  assert.ok(tvSession.access_token);

  // TV token MUST be rejected by /api/v2/account/delete (403)
  const tvDel = await handleV2SyncRoute(
    new Request("https://tovcore.com/api/v2/account/delete", {
      method: "POST",
      headers: { authorization: `Bearer ${tvSession.access_token}` },
    }),
    envNoResend,
    "/account/delete",
  );
  assert.equal(tvDel.status, 403);

  // Seed 4 R2 prefixes + uploaded community song, then delete account with regular user token
  await bucket.put(`originals/${uid}/a.mp3`, "a");
  await bucket.put(`community-audio/${uid}/b.mp3`, "b");
  await bucket.put(`user-audio/${uid}/c.mp3`, "c");
  await bucket.put(`v2/staging/${uid}/d.mp3`, "d");
  await bucket.put(`originals/${adminUid}/keep.mp3`, "keep");

  await upsertCommunitySongD1(db, {
    song_id: "u:userup123456",
    kind: "upload",
    audio_url: `https://dl.tovcore.com/community-audio/${uid}/b.mp3`,
    audio_path: `community-audio/${uid}/b.mp3`,
    title: "自传赞美",
    artist: "弟兄",
    lang: "zh",
    user_id: uid, ip_hash: null,
  });

  // 删号会请求推荐服务清除画像（失败就不算删成功），测试里换成假的，不连外网
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch;
  let delRes: Response;
  try {
    delRes = await handleV2SyncRoute(
      new Request("https://tovcore.com/api/v2/account/delete", {
        method: "POST",
        headers: { authorization: `Bearer ${userToken}` },
      }),
      envNoResend,
      "/account/delete",
    );
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(delRes.status, 200);
  // All 4 R2 prefixes cleaned, other user untouched
  assert.equal(store.has(`originals/${uid}/a.mp3`), false);
  assert.equal(store.has(`community-audio/${uid}/b.mp3`), false);
  assert.equal(store.has(`user-audio/${uid}/c.mp3`), false);
  assert.equal(store.has(`v2/staging/${uid}/d.mp3`), false);
  assert.equal(store.has(`originals/${adminUid}/keep.mp3`), true);
  // Uploaded community song marked withdrawn (tombstone locked)
  const csAfter = await getCommunitySongForSsrD1(db, "u:userup123456");
  assert.equal(csAfter?.status, "withdrawn");
  // Old session immediately invalid
  assert.equal(await verifyActiveSession(`Bearer ${userToken}`, envNoResend), null);
});

test("2A community songs: 5-state CHECK constraint, non-refreshing created_at, tombstone lock, 3-report & embed auto-hide", async () => {
  const { db, raw } = createLocalD1();

  // 1. SQLite CHECK rejects invalid status "visible"
  assert.throws(() => {
    raw.prepare(
      "INSERT INTO tovcore_community_songs (song_id, kind, title, artist, status, created_at, updated_at) VALUES ('yt:badstatus11', 'youtube', 'T', 'A', 'visible', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
    ).run();
  }, /CHECK constraint failed/i);

  // 2. First insert active
  const first = await upsertCommunitySongD1(db, {
    song_id: "yt:dQw4w9WgXcQ",
    kind: "youtube",
    yt_id: "dQw4w9WgXcQ",
    title: "奇异恩典",
    artist: "团契",
    lang: "zh",
    user_id: null, ip_hash: "iphash1",
  });
  assert.equal(first.status, "active");
  assert.equal(first.existed, false);

  // Backdate created_at to verify duplicate submit NEVER refreshes created_at
  raw.prepare("UPDATE tovcore_community_songs SET created_at = '2025-01-01T00:00:00.000Z' WHERE song_id = 'yt:dQw4w9WgXcQ'").run();
  const dup = await upsertCommunitySongD1(db, {
    song_id: "yt:dQw4w9WgXcQ",
    kind: "youtube",
    yt_id: "dQw4w9WgXcQ",
    title: "刷榜改名",
    artist: "团契",
    lang: "zh",
    user_id: null, ip_hash: "iphash2",
  });
  assert.equal(dup.existed, true);
  assert.equal((await getCommunitySongForSsrD1(db, "yt:dQw4w9WgXcQ"))!.created_at, "2025-01-01T00:00:00.000Z");

  // 3. Three distinct reporters auto-hide -> tombstone locked
  await reportCommunitySongD1(db, "yt:dQw4w9WgXcQ", "rep1", null, "broken");
  await reportCommunitySongD1(db, "yt:dQw4w9WgXcQ", "rep2", null, "broken");
  const third = await reportCommunitySongD1(db, "yt:dQw4w9WgXcQ", "rep3", null, "broken");
  assert.equal(third.report_count, 3);
  assert.equal(third.status, "hidden");

  // Tombstone lock: re-submitting hidden song returns blocked=true and never resurrects
  const resurrect = await upsertCommunitySongD1(db, {
    song_id: "yt:dQw4w9WgXcQ",
    kind: "youtube",
    yt_id: "dQw4w9WgXcQ",
    title: "试图复活",
    artist: "团契",
    lang: "zh",
    user_id: null, ip_hash: "iphash3",
  });
  assert.equal(resurrect.ok, false); assert.equal(resurrect.reason, "taken_down");
  assert.equal((await getCommunitySongForSsrD1(db, "yt:dQw4w9WgXcQ"))!.status, "hidden");

  // 4. Withdraw + tombstone lock
  await upsertCommunitySongD1(db, {
    song_id: "yt:withdraw001",
    kind: "youtube",
    yt_id: "withdraw001",
    title: "可撤回",
    artist: "团契",
    lang: "zh",
    user_id: null, ip_hash: "owner_ip",
  });
  const wrongOwner = await withdrawCommunitySongD1(db, "yt:withdraw001", null, "other_ip");
  assert.equal(wrongOwner.ok, false);
  const okWithdraw = await withdrawCommunitySongD1(db, "yt:withdraw001", null, "owner_ip");
  assert.equal(okWithdraw.ok, true);
  const resurrWithdraw = await upsertCommunitySongD1(db, {
    song_id: "yt:withdraw001",
    kind: "youtube",
    yt_id: "withdraw001",
    title: "重贴",
    artist: "团契",
    lang: "zh",
    user_id: null, ip_hash: "other_ip",
  });
  assert.equal(resurrWithdraw.ok, false); assert.equal(resurrWithdraw.reason, "taken_down");

  // 5. Embed block auto-hide
  await upsertCommunitySongD1(db, {
    song_id: "yt:embedblk001",
    kind: "youtube",
    yt_id: "embedblk001",
    title: "禁嵌测试",
    artist: "团契",
    lang: "zh",
    user_id: null, ip_hash: "ip_e",
  });
  await markEmbedBlockedD1(db, "yt:embedblk001");
  assert.equal((await getCommunitySongForSsrD1(db, "yt:embedblk001"))!.status, "hidden");
});

test("V2 sync push/pull normalizes legacy plan.ext.l -> lyr and preserves opId idempotency; hourly digest covers community_song_reports", async () => {
  const { db, raw } = createLocalD1();
  const jwks = await generateEs256Jwks();
  const sentEmails: unknown[] = [];
  const env = makeEnv(db, jwks, {
    MAIL: { async send(msg) { sentEmails.push(msg); } },
    REPORT_TO: "admin@tovcore.com",
  });

  const uid = "33333333-4444-5555-6666-777777777777";
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  raw.prepare("INSERT INTO tovcore_users (user_id, email, display_name, status, created_at, last_seen_at) VALUES (?, 'sync@tovcore.com', 'Syncer', 'active', ?, ?)").run(uid, nowIso, nowIso);
  raw.prepare("INSERT INTO tovcore_sessions (session_id, user_id, refresh_token_hash, device_id, device_name, platform, is_tv, created_at, last_seen_at, expires_at) VALUES ('s-sync', ?, 'h', 'dev1', 'Test', 'web', 0, ?, 0, ?)").run(uid, nowMs, nowMs + 86400_000);
  const nowSec = Math.floor(nowMs / 1000);
  const { token } = await signAccessJwt({ userId: uid, sessionId: "s-sync", email: "sync@tovcore.com" }, env, nowSec);

  const pushRes = await handleV2SyncRoute(
    new Request("https://tovcore.com/api/v2/sync/push", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        ops: [
          {
            opId: "op-1",
            type: "playlist.upsert",
            payload: {
              playlistId: "pl-sync-1",
              name: "主日敬拜",
              songIds: ["yt:dQw4w9WgXcQ"],
              plan: {
                ext: { "yt:dQw4w9WgXcQ": { t: "赞美", v: "dQw4w9WgXcQ", l: "遗留字段歌词", k: "yt" } },
              },
            },
          },
        ],
      }),
    }),
    env,
    "/sync/push",
  );
  assert.equal(pushRes.status, 200);

  const pullRes = await handleV2SyncRoute(
    new Request("https://tovcore.com/api/v2/sync/pull", {
      headers: { authorization: `Bearer ${token}` },
    }),
    env,
    "/sync/pull",
  );
  assert.equal(pullRes.status, 200);
  const pulled = (await pullRes.json()) as { snapshot: { playlists: Record<string, { plan?: { ext?: Record<string, { lyr?: string; l?: string }> } }> } };
  const extEntry = pulled.snapshot.playlists["pl-sync-1"]?.plan?.ext?.["yt:dQw4w9WgXcQ"];
  assert.equal(extEntry?.lyr, "遗留字段歌词");
  assert.equal(extEntry?.l, undefined);

  // Table gateway strict allowlist rejects unknown tables
  const badTable = await handleDbTable(
    new Request("https://tovcore.com/api/db/table/sqlite_master", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "select" }),
    }),
    env,
    "sqlite_master",
  );
  assert.equal(badTable.status, 403);

  // Hourly digest includes community_song_reports
  await upsertCommunitySongD1(db, {
    song_id: "yt:digest00001",
    kind: "youtube",
    yt_id: "digest00001",
    title: "测试举报汇总",
    artist: "团契",
    lang: "zh",
    user_id: null, ip_hash: "ip_d",
  });
  await reportCommunitySongD1(db, "yt:digest00001", "rep-digest-1", null, "wrong_content");
  const digest = await runHourlyDigest(env, new Date(Date.now() - 3600_000), new Date(Date.now() + 60_000), (f, t, raw) => ({ f, t, raw }));
  assert.ok(digest.sent >= 1);
  assert.equal(sentEmails.length, 1);
});


test("5. P0-1 reco anonymous HMAC roundtrip with empty env", async () => {
  const tok = await signAnonToken("device_abc_12345", {});
  assert.ok(tok.startsWith("anon:device_abc_12345."));
  const verified = await verifyAnonToken(tok, {});
  assert.equal(verified, "anon:device_abc_12345");
  const bad = await verifyAnonToken(`${tok}x`, {});
  assert.equal(bad, null);
});

test("6. P0-2 db-gateway upsert blocks cross-account original hijack and preserves sensitive user fields", async () => {
  const { db, raw } = createLocalD1();
  const jwks = await generateEs256Jwks();
  const env = makeEnv(db, jwks);
  const nowIso = new Date().toISOString();

  const victimId = "11111111-1111-4111-8111-111111111111";
  const attackerId = "22222222-2222-4222-8222-222222222222";
  raw.prepare(
    `INSERT INTO tovcore_users (user_id, email, display_name, public_id, is_admin, status, server_seq, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
  ).run(victimId, "victim@tovcore.com", "Victim", "100001", 1, 7, nowIso, nowIso);
  raw.prepare(
    `INSERT INTO tovcore_users (user_id, email, display_name, public_id, is_admin, status, server_seq, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
  ).run(attackerId, "attacker@tovcore.com", "Attacker", "100002", 0, 1, nowIso, nowIso);

  const nowMs = Date.now();
  raw.prepare(
    `INSERT INTO tovcore_sessions (session_id, refresh_token_hash, user_id, email, device_id, device_name, platform, is_tv, created_at, last_seen_at, expires_at)
     VALUES (?, ?, ?, ?, 'd1', 'web', 'web', 0, ?, ?, ?)`,
  ).run("sess-v", "h-v", victimId, "victim@tovcore.com", nowMs, nowMs, nowMs + 86400_000);
  raw.prepare(
    `INSERT INTO tovcore_sessions (session_id, refresh_token_hash, user_id, email, device_id, device_name, platform, is_tv, created_at, last_seen_at, expires_at)
     VALUES (?, ?, ?, ?, 'd2', 'web', 'web', 0, ?, ?, ?)`,
  ).run("sess-a", "h-a", attackerId, "attacker@tovcore.com", nowMs, nowMs, nowMs + 86400_000);

  raw.prepare(
    `INSERT INTO tovcore_originals (code, user_id, title, lyrics, status, created_at, updated_at)
     VALUES ('777888', ?, 'Victim Original', 'Holy lyrics', 'visible', ?, ?)`,
  ).run(victimId, nowIso, nowIso);

  const { token: victimJwt } = await signAccessJwt({ userId: victimId, sessionId: "sess-v", email: "victim@tovcore.com" }, env);
  const { token: attackerJwt } = await signAccessJwt({ userId: attackerId, sessionId: "sess-a", email: "attacker@tovcore.com" }, env);

  // Attacker attempts upsert on tovcore_originals with victim's 6-digit code -> MUST fail 400
  const hijackRes = await handleDbTable(
    new Request("https://tovcore.com/api/db/table/tovcore_originals", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${attackerJwt}` },
      body: JSON.stringify({ op: "upsert", values: { code: "777888", title: "HIJACKED", lyrics: "pwned" } }),
    }),
    env,
    "tovcore_originals",
  );
  assert.equal(hijackRes.status, 400);
  const orig = raw.prepare("SELECT user_id, title FROM tovcore_originals WHERE code = '777888'").get() as { user_id: string; title: string };
  assert.equal(orig.user_id, victimId);
  assert.equal(orig.title, "Victim Original");

  // User sends upsert on tovcore_users WITHOUT onConflict -> MUST fail 400 and not wipe fields
  const badUserUpsert = await handleDbTable(
    new Request("https://tovcore.com/api/db/table/tovcore_users", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${victimJwt}` },
      body: JSON.stringify({ op: "upsert", values: { display_name: "WipeTest" } }),
    }),
    env,
    "tovcore_users",
  );
  assert.equal(badUserUpsert.status, 400);

  // Legitimate upsert on tovcore_users WITH onConflict='user_id' updates display_name while preserving email/public_id/is_admin/server_seq
  const okUserUpsert = await handleDbTable(
    new Request("https://tovcore.com/api/db/table/tovcore_users", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${victimJwt}` },
      body: JSON.stringify({ op: "upsert", onConflict: "user_id", values: { display_name: "RenamedAdmin" } }),
    }),
    env,
    "tovcore_users",
  );
  assert.equal(okUserUpsert.status, 200);
  const uRow = raw.prepare("SELECT email, display_name, public_id, is_admin, server_seq FROM tovcore_users WHERE user_id = ?").get(victimId) as Record<string, unknown>;
  assert.equal(uRow.email, "victim@tovcore.com");
  assert.equal(uRow.display_name, "RenamedAdmin");
  assert.equal(uRow.public_id, "100001");
  assert.equal(uRow.is_admin, 1);
  assert.equal(uRow.server_seq, 7);
});

test("7. P0-3 feedback_list p_admin & post_get enforce strict RBAC and status filtering", async () => {
  const { db, raw } = createLocalD1();
  const jwks = await generateEs256Jwks();
  const env = makeEnv(db, jwks);
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  const adminId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const userId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const otherId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  for (const [id, email, isAdmin] of [
    [adminId, "admin@tovcore.com", 1],
    [userId, "user@tovcore.com", 0],
    [otherId, "other@tovcore.com", 0],
  ] as const) {
    raw.prepare(
      `INSERT INTO tovcore_users (user_id, email, display_name, is_admin, status, server_seq, created_at, last_seen_at)
       VALUES (?, ?, 'N', ?, 'active', 0, ?, ?)`,
    ).run(id, email, isAdmin, nowIso, nowIso);
    raw.prepare(
      `INSERT INTO tovcore_sessions (session_id, refresh_token_hash, user_id, email, device_id, device_name, platform, is_tv, created_at, last_seen_at, expires_at)
       VALUES (?, ?, ?, ?, 'd', 'web', 'web', 0, ?, ?, ?)`,
    ).run(`s-${id}`, `h-${id}`, id, email, nowMs, nowMs, nowMs + 86400_000);
  }
  const { token: adminJwt } = await signAccessJwt({ userId: adminId, sessionId: `s-${adminId}`, email: "admin@tovcore.com" }, env);
  const { token: userJwt } = await signAccessJwt({ userId: userId, sessionId: `s-${userId}`, email: "user@tovcore.com" }, env);
  const { token: otherJwt } = await signAccessJwt({ userId: otherId, sessionId: `s-${otherId}`, email: "other@tovcore.com" }, env);

  raw.prepare(
    `INSERT INTO tovcore_posts (id, user_id, body, is_feedback, screenshots_json, status, created_at)
     VALUES (42, ?, 'PRIVATE_HIDDEN_FEEDBACK_SECRET', 1, '["originals/x/secret.png"]', 'hidden', ?)`,
  ).run(userId, nowIso);
  raw.prepare(
    `INSERT INTO tovcore_posts (id, user_id, body, is_feedback, status, created_at, deleted_at)
     VALUES (43, ?, 'DELETED_POST_SECRET', 0, 'visible', ?, ?)`,
  ).run(userId, nowIso, nowIso);

  // Anonymous p_admin=true -> 401
  const anonFb = await handleDbRpc(
    new Request("https://tovcore.com/api/db/rpc/tovcore_feedback_list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ args: { p_admin: true } }),
    }),
    env,
    "tovcore_feedback_list",
  );
  assert.equal(anonFb.status, 401);

  // Regular user p_admin=true -> 403
  const userFb = await handleDbRpc(
    new Request("https://tovcore.com/api/db/rpc/tovcore_feedback_list", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${otherJwt}` },
      body: JSON.stringify({ args: { p_admin: true } }),
    }),
    env,
    "tovcore_feedback_list",
  );
  assert.equal(userFb.status, 403);

  // Admin p_admin=true -> 200 sees hidden feedback
  const adminFb = await handleDbRpc(
    new Request("https://tovcore.com/api/db/rpc/tovcore_feedback_list", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminJwt}` },
      body: JSON.stringify({ args: { p_admin: true } }),
    }),
    env,
    "tovcore_feedback_list",
  );
  assert.equal(adminFb.status, 200);
  const adminFbBody = (await adminFb.json()) as { data: Array<{ id: number }> };
  assert.equal(adminFbBody.data.length, 1);

  // Anonymous & other user calling tovcore_post_get on hidden (42) or deleted (43) -> data: null
  for (const [pid, authHdr] of [[42, ""], [42, `Bearer ${otherJwt}`], [43, ""], [43, `Bearer ${userJwt}`]] as const) {
    const res = await handleDbRpc(
      new Request("https://tovcore.com/api/db/rpc/tovcore_post_get", {
        method: "POST",
        headers: { "content-type": "application/json", ...(authHdr ? { authorization: authHdr } : {}) },
        body: JSON.stringify({ args: { p_id: pid } }),
      }),
      env,
      "tovcore_post_get",
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { data: unknown };
    assert.equal(body.data, null);
  }

  // Owner can read their own hidden (not deleted) feedback (42)
  const ownerRes = await handleDbRpc(
    new Request("https://tovcore.com/api/db/rpc/tovcore_post_get", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${userJwt}` },
      body: JSON.stringify({ args: { p_id: 42 } }),
    }),
    env,
    "tovcore_post_get",
  );
  const ownerBody = (await ownerRes.json()) as { data: { id: number } | null };
  assert.equal(ownerBody.data?.id, 42);
});

test("8. P1-1 & P1-3 missing RPCs, revision restore RBAC, 10-kind reports & hourly cron dedup lock", async () => {
  const { db, raw } = createLocalD1();
  const jwks = await generateEs256Jwks();
  const sentEmails: unknown[] = [];
  const env = makeEnv(db, jwks, {
    MAIL: { async send(msg) { sentEmails.push(msg); } },
  });
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  const adminId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const userId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  for (const [id, email, isAdmin] of [
    [adminId, "admin2@tovcore.com", 1],
    [userId, "user2@tovcore.com", 0],
  ] as const) {
    raw.prepare(
      `INSERT INTO tovcore_users (user_id, email, display_name, is_admin, status, server_seq, created_at, last_seen_at)
       VALUES (?, ?, 'N', ?, 'active', 0, ?, ?)`,
    ).run(id, email, isAdmin, nowIso, nowIso);
    raw.prepare(
      `INSERT INTO tovcore_sessions (session_id, refresh_token_hash, user_id, email, device_id, device_name, platform, is_tv, created_at, last_seen_at, expires_at)
       VALUES (?, ?, ?, ?, 'd', 'web', 'web', 0, ?, ?, ?)`,
    ).run(`s-${id}`, `h-${id}`, id, email, nowMs, nowMs, nowMs + 86400_000);
  }
  raw.prepare(
    `INSERT INTO tovcore_sessions (session_id, refresh_token_hash, user_id, email, device_id, device_name, platform, is_tv, created_at, last_seen_at, expires_at)
     VALUES ('s-tv', 'h-tv', ?, 'admin2@tovcore.com', 'tv1', 'tv', 'tv', 1, ?, ?, ?)`,
  ).run(adminId, nowMs, nowMs, nowMs + 86400_000);

  const { token: adminJwt } = await signAccessJwt({ userId: adminId, sessionId: `s-${adminId}`, email: "admin2@tovcore.com" }, env);
  const { token: userJwt } = await signAccessJwt({ userId: userId, sessionId: `s-${userId}`, email: "user2@tovcore.com" }, env);
  const { token: tvJwt } = await signAccessJwt({ userId: adminId, sessionId: "s-tv", email: "admin2@tovcore.com", isTv: true }, env);

  // tovcore_season_vote
  const svRes = await handleDbRpc(
    new Request("https://tovcore.com/api/db/rpc/tovcore_season_vote", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${userJwt}` },
      body: JSON.stringify({ args: { p_votes: [{ song: "1001", value: "CHRISTMAS" }] } }),
    }),
    env,
    "tovcore_season_vote",
  );
  assert.equal(svRes.status, 200);
  const svRow = raw.prepare("SELECT value FROM tovcore_season_votes WHERE song_id = '1001' AND user_id = ?").get(userId) as { value: string };
  assert.equal(svRow.value, "CHRISTMAS");

  // tovcore_hidden_songs includes reason
  raw.prepare("INSERT INTO tovcore_song_hidden (song_id, reason, user_id, created_at) VALUES ('9001', '版权原因', ?, ?)").run(adminId, nowIso);
  const hsRes = await handleDbRpc(
    new Request("https://tovcore.com/api/db/rpc/tovcore_hidden_songs", { method: "POST", body: "{}" }),
    env,
    "tovcore_hidden_songs",
  );
  const hsBody = (await hsRes.json()) as { data: Array<{ song_id: string; reason: string }> };
  assert.equal(hsBody.data[0]?.reason, "版权原因");

  // tovcore_revisions_current & tovcore_revision_restore RBAC
  raw.prepare(
    `INSERT INTO tovcore_revisions (id, batch_id, kind, target, field, new_value, user_id, status, created_at)
     VALUES (101, 'b1', 'song', '1001', 'title', '"新歌名"', ?, 'accepted', ?)`,
  ).run(adminId, nowIso);
  const rcRes = await handleDbRpc(
    new Request("https://tovcore.com/api/db/rpc/tovcore_revisions_current", { method: "POST", body: JSON.stringify({ args: { p_site: true } }) }),
    env,
    "tovcore_revisions_current",
  );
  const rcBody = (await rcRes.json()) as { data: Array<{ target: string; value: string }> };
  assert.equal(rcBody.data[0]?.value, "新歌名");

  // Regular user & TV session cannot restore admin accepted revision -> 403
  for (const tok of [userJwt, tvJwt]) {
    const deny = await handleDbRpc(
      new Request("https://tovcore.com/api/db/rpc/tovcore_revision_restore", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
        body: JSON.stringify({ args: { p_id: 101 } }),
      }),
      env,
      "tovcore_revision_restore",
    );
    assert.equal(deny.status, 403);
  }
  // Admin can restore
  const allow = await handleDbRpc(
    new Request("https://tovcore.com/api/db/rpc/tovcore_revision_restore", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminJwt}` },
      body: JSON.stringify({ args: { p_id: 101 } }),
    }),
    env,
    "tovcore_revision_restore",
  );
  assert.equal(allow.status, 200);

  // Full 10-kind reports pending & act (lyric + song_link + community_song)
  raw.prepare("INSERT INTO tovcore_lyrics (id, song_id, user_id, kind, lang, body, status, created_at, updated_at) VALUES (5, '1001', ?, 'lyrics', 'zh', 'bad', 'visible', ?, ?)").run(userId, nowIso, nowIso);
  raw.prepare("INSERT INTO tovcore_lyric_reports (lyric_id, user_id, reason, created_at) VALUES (5, ?, 'spam', ?)").run(adminId, nowIso);
  raw.prepare("INSERT INTO tovcore_song_links (id, song_id, url, user_id, status, created_at) VALUES (6, '1001', 'https://youtu.be/12345678901', ?, 'visible', ?)").run(userId, nowIso);
  raw.prepare("INSERT INTO tovcore_song_link_reports (link_id, user_id, reason, created_at) VALUES (6, ?, 'broken', ?)").run(adminId, nowIso);

  const pendRes = await handleDbRpc(
    new Request("https://tovcore.com/api/db/rpc/tovcore_reports_pending", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminJwt}` },
      body: "{}",
    }),
    env,
    "tovcore_reports_pending",
  );
  const pendBody = (await pendRes.json()) as { data: Array<{ kind: string; id: string }> };
  const kinds = new Set(pendBody.data.map((r) => r.kind));
  assert.ok(kinds.has("lyric") && kinds.has("song_link"));

  // Act on both lyric and song_link
  for (const [kind, id] of [["lyric", "5"], ["song_link", "6"]] as const) {
    const actRes = await handleDbRpc(
      new Request("https://tovcore.com/api/db/rpc/tovcore_report_act", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${adminJwt}` },
        body: JSON.stringify({ args: { p_kind: kind, p_id: id, p_action: "hide" } }),
      }),
      env,
      "tovcore_report_act",
    );
    assert.equal(actRes.status, 200);
  }
  const cntRes = await handleDbRpc(
    new Request("https://tovcore.com/api/db/rpc/tovcore_reports_pending_count", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminJwt}` },
      body: "{}",
    }),
    env,
    "tovcore_reports_pending_count",
  );
  const cntBody = (await cntRes.json()) as { data: number };
  assert.equal(cntBody.data, 0);

  // P1-3 Hourly cron dedup lock: second run in same hour skips sending duplicate email
  raw.prepare("INSERT INTO tovcore_lyric_reports (lyric_id, user_id, reason, created_at) VALUES (5, ?, 'dup_test', ?)").run(userId, nowIso);
  const fromD = new Date(Date.now() - 3600_000);
  const toD = new Date(Date.now() + 60_000);
  const run1 = await runHourlyDigest(env, fromD, toD, (f, t, r) => ({ f, t, r }));
  const run2 = await runHourlyDigest(env, fromD, toD, (f, t, r) => ({ f, t, r }));
  assert.equal(run1.sent, 1);
  assert.equal(run2.sent, 0);
  assert.equal(run2.skipped, true);
  assert.equal(sentEmails.length, 1);
});

// ---- 邮件「确认登录」+ 三选一配对（JoshLabs 标准 2026-12-01） ----
import { pickNumbers } from "../src/email-link-login.ts";

test("email link login: 三选一、只开不确认、点对轮询登进一次、点错作废、重发旧链接失效、验证码兜底、乱码不报错", async () => {
  for (let i = 0; i < 200; i++) {
    const { pick, choices } = pickNumbers();
    assert.equal(new Set(choices).size, 3);
    assert.ok(choices.includes(pick));
    assert.ok(choices.every((n) => n >= 10 && n <= 99));
  }
  const { db } = createLocalD1();
  const jwks = await generateEs256Jwks();
  const env = makeEnv(db, jwks, { DEV_MODE: "1" } as Partial<SyncEnv>);
  const call = async (sub: string, body: unknown, method = "POST") => {
    const r = await handleAuthRoute(new Request(`https://tovcore.com/api/auth${sub}`, method === "GET" ? { method } : {
      method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }), env, sub);
    return { status: r.status, json: method === "GET" ? await r.text() : ((await r.json()) as any), headers: r.headers };
  };
  const send = async (email: string) => {
    const r = await call("/request-code", { email });
    assert.equal(r.status, 200);
    assert.ok(r.json.pendingId && r.json.pick && r.json.devLinkToken);
    return r.json as { pendingId: string; pick: number; devLinkToken: string; devCode: string };
  };

  // 确认页
  const page = await call("/confirm", null, "GET");
  assert.equal(page.status, 200);
  assert.match(page.json as string, /\/api\/auth\/link-info/);
  assert.match(page.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);

  // 只打开不确认：info 不泄露 pick；轮询 409
  const a = await send("a@tovcore.com");
  const info = await call("/link-info", { token: a.devLinkToken });
  assert.equal(info.json.state, "pending");
  assert.equal(info.json.pick, undefined);
  assert.ok(info.json.choices.includes(a.pick));
  assert.match(info.json.email, /^a\*\*\*@/);
  assert.equal((await call("/verify-code", { pendingId: a.pendingId })).status, 409);

  // 点对 → 轮询登进，只一次
  assert.equal((await call("/link-confirm", { token: a.devLinkToken, pick: a.pick })).json.result, "ok");
  assert.equal((await call("/link-info", { token: a.devLinkToken })).json.state, "done");
  const ok = await call("/verify-code", { pendingId: a.pendingId });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.access_token);
  assert.equal(ok.json.user.email, "a@tovcore.com");
  assert.equal((await call("/verify-code", { pendingId: a.pendingId })).status, 401);

  // 点错作废
  const b = await send("b@tovcore.com");
  const wrong = info.json.choices && [10, 11, 12].find((n) => n !== b.pick)!;
  assert.equal((await call("/link-confirm", { token: b.devLinkToken, pick: wrong })).json.result, "wrong");
  assert.equal((await call("/link-confirm", { token: b.devLinkToken, pick: b.pick })).json.result, "expired");
  assert.equal((await call("/verify-code", { pendingId: b.pendingId })).status, 401);

  // 重发：旧链接失效（冷却时间内重发会 429，直接改库时间绕过）
  const c1 = await send("c@tovcore.com");
  await db.prepare("UPDATE tovcore_otp_codes SET created_at = 0 WHERE email = ?").bind("c@tovcore.com").run();
  const c2 = await send("c@tovcore.com");
  assert.equal((await call("/link-info", { token: c1.devLinkToken })).json.state, "expired");
  assert.equal((await call("/link-confirm", { token: c1.devLinkToken, pick: c1.pick })).json.result, "expired");

  // 验证码兜底照常
  const v = await call("/verify-code", { email: "c@tovcore.com", code: c2.devCode });
  assert.equal(v.status, 200);
  assert.ok(v.json.access_token);

  // 乱码
  assert.equal((await call("/link-info", { token: "garbage" })).json.state, "expired");
  assert.equal((await call("/link-confirm", { token: "x".repeat(43), pick: 22 })).json.result, "expired");
  assert.equal((await call("/verify-code", { pendingId: "garbage" })).status, 401);
});

test("只留邮箱登录：/oauth 返回 410；用第三方注册过的老用户用同一邮箱登录仍是原账号", async () => {
  const { db, raw } = createLocalD1();
  const jwks = await generateEs256Jwks();
  const env = makeEnv(db, jwks, { DEV_MODE: "1" } as Partial<SyncEnv>);
  const post = async (sub: string, body: unknown) => {
    const r = await handleAuthRoute(new Request(`https://tovcore.com/api/auth${sub}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, sub);
    return { status: r.status, json: (await r.json()) as any };
  };
  assert.equal((await post("/oauth", { provider: "google", idToken: "x.y.z" })).status, 410);
  const now = new Date().toISOString();
  raw.prepare("INSERT INTO tovcore_users (user_id, email, apple_sub, display_name, is_admin, status, created_at, last_seen_at) VALUES (?, ?, ?, 'Old', 0, 'active', ?, ?)")
    .run("11111111-2222-3333-4444-555555555555", "Old.User@Gmail.com", "apple-sub-1", now, now);
  const sent = await post("/request-code", { email: "old.user@gmail.com" });
  const v = await post("/verify-code", { email: "old.user@gmail.com", code: sent.json.devCode });
  assert.equal(v.status, 200);
  assert.equal(v.json.user.id, "11111111-2222-3333-4444-555555555555");
});

test("邮件登录：通行证出错或连不上回 503，App 接着等，不当成链接失效（看到 O-63）", async () => {
  const { handleAuthRoute } = await import("../src/auth.ts");
  const ask = (fetchImpl: () => Promise<Response>) =>
    handleAuthRoute(
      new Request("https://tovcore.com/api/auth/verify-code", { method: "POST", body: JSON.stringify({ pendingId: "p" }) }),
      { ASKBIBLE_SYNC: { fetch: fetchImpl } } as never,
      "/verify-code",
    );
  assert.equal((await ask(async () => new Response("", { status: 500 }))).status, 503);
  assert.equal((await ask(async () => { throw new Error("down"); })).status, 503);
  assert.equal((await ask(async () => new Response("{}", { status: 401 }))).status, 401);
  assert.equal((await ask(async () => new Response("{}", { status: 409 }))).status, 409);
});

test("V2 sync：客户端真实发的 artist.pref 指令能存下来、能取消；想多听和跳过互斥", async () => {
  const { db, raw } = createLocalD1();
  const jwks = await generateEs256Jwks();
  const env = makeEnv(db, jwks, {});
  const uid = "44444444-5555-6666-7777-888888888888";
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  raw.prepare("INSERT INTO tovcore_users (user_id, email, display_name, status, created_at, last_seen_at) VALUES (?, 'ap@tovcore.com', 'AP', 'active', ?, ?)").run(uid, nowIso, nowIso);
  raw.prepare("INSERT INTO tovcore_sessions (session_id, user_id, refresh_token_hash, device_id, device_name, platform, is_tv, created_at, last_seen_at, expires_at) VALUES ('s-ap', ?, 'h', 'dev1', 'Test', 'web', 0, ?, 0, ?)").run(uid, nowMs, nowMs + 86400_000);
  const { token } = await signAccessJwt({ userId: uid, sessionId: "s-ap", email: "ap@tovcore.com" }, env, Math.floor(nowMs / 1000));

  const push = async (ops: unknown[]) => {
    const res = await handleV2SyncRoute(
      new Request("https://tovcore.com/api/v2/sync/push", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ ops }),
      }),
      env,
      "/sync/push",
    );
    assert.equal(res.status, 200);
  };
  const pull = async () => {
    const res = await handleV2SyncRoute(
      new Request("https://tovcore.com/api/v2/sync/pull", { headers: { authorization: `Bearer ${token}` } }),
      env,
      "/sync/pull",
    );
    return ((await res.json()) as { snapshot: { reactions: Record<string, string[]>; artistPrefs: { block: string[]; less: string[] } } }).snapshot;
  };
  const op = (n: number, type: string, payload: Record<string, unknown>) => ({ opId: `ap-${n}`, type, payload, clientCreatedAt: nowMs + n });

  // 少推 A、屏蔽 B
  await push([
    op(1, "artist.pref", { artist: "歌手A", kind: "less", active: true }),
    op(2, "artist.pref", { artist: "歌手B", kind: "block", active: true }),
  ]);
  let snap = await pull();
  assert.deepEqual(snap.artistPrefs.less, ["歌手A"]);
  assert.deepEqual(snap.artistPrefs.block, ["歌手B"]);

  // B 改成少推（只发 less active），A 取消
  await push([
    op(3, "artist.pref", { artist: "歌手B", kind: "less", active: true }),
    op(4, "artist.pref", { artist: "歌手A", kind: "less", active: false }),
  ]);
  snap = await pull();
  assert.deepEqual(snap.artistPrefs.less, ["歌手B"]);
  assert.deepEqual(snap.artistPrefs.block, []);

  // 取消 block 但当前是 less：不能误删
  await push([op(5, "artist.pref", { artist: "歌手B", kind: "block", active: false })]);
  snap = await pull();
  assert.deepEqual(snap.artistPrefs.less, ["歌手B"]);

  // 想多听 / 跳过互斥
  await push([op(6, "reaction.set", { songId: "t01", kind: "more", active: true })]);
  await push([op(7, "reaction.set", { songId: "t01", kind: "skip", active: true })]);
  snap = await pull();
  assert.deepEqual(snap.reactions.more, []);
  assert.deepEqual(snap.reactions.skip, ["t01"]);
});

test("数据库网关：游客读公开表没写 limit 也最多返回 1000 行，不整表扫", async () => {
  const { db, raw } = createLocalD1();
  const jwks = await generateEs256Jwks();
  const env = makeEnv(db, jwks, {});
  const ins = raw.prepare("INSERT INTO tovcore_lyrics (song_id, body, status, created_at, updated_at) VALUES ('t01', 'x', 'visible', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')");
  for (let i = 0; i < 1100; i++) ins.run();
  const res = await handleDbTable(
    new Request("https://tovcore.com/api/db/table/tovcore_lyrics", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "select", select: "id" }),
    }),
    env,
    "tovcore_lyrics",
  );
  assert.equal(res.status, 200);
  const out = (await res.json()) as { data: unknown[] };
  assert.equal(out.data.length, 1000);
});

async function setupSyncUser(uid: string, sid: string) {
  const { db, raw } = createLocalD1();
  const jwks = await generateEs256Jwks();
  const env = makeEnv(db, jwks, {});
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  raw.prepare("INSERT INTO tovcore_users (user_id, email, display_name, status, created_at, last_seen_at) VALUES (?, ?, 'U', 'active', ?, ?)").run(uid, `${sid}@tovcore.com`, nowIso, nowIso);
  raw.prepare("INSERT INTO tovcore_sessions (session_id, user_id, refresh_token_hash, device_id, device_name, platform, is_tv, created_at, last_seen_at, expires_at) VALUES (?, ?, 'h', 'dev1', 'Test', 'web', 0, ?, 0, ?)").run(sid, uid, nowMs, nowMs + 86400_000);
  const { token } = await signAccessJwt({ userId: uid, sessionId: sid, email: `${sid}@tovcore.com` }, env, Math.floor(nowMs / 1000));
  const push = async (ops: unknown[]) => {
    const res = await handleV2SyncRoute(
      new Request("https://tovcore.com/api/v2/sync/push", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ ops }) }),
      env, "/sync/push");
    assert.equal(res.status, 200);
  };
  const pull = async () => {
    const res = await handleV2SyncRoute(new Request("https://tovcore.com/api/v2/sync/pull", { headers: { authorization: `Bearer ${token}` } }), env, "/sync/pull");
    return ((await res.json()) as { snapshot: { playlists: Record<string, { deleted: boolean; songIds: string[] }> } }).snapshot;
  };
  const table = async (name: string, body: Record<string, unknown>) => {
    const res = await handleDbTable(
      new Request(`https://tovcore.com/api/db/table/${name}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }),
      env, name);
    return (await res.json()) as { data: any; error: unknown };
  };
  return { raw, push, pull, table, env };
}

test("V2 同步：删除留标记，离线设备晚到的更早修改不能让已删歌单复活；更晚的修改可以", async () => {
  const { push, pull } = await setupSyncUser("55555555-6666-7777-8888-999999999999", "s-del");
  const T = Date.parse("2026-12-01T00:00:00Z");
  const op = (n: number, type: string, payload: Record<string, unknown>, at: number) => ({ opId: `d-${n}`, type, payload, clientCreatedAt: at });
  await push([op(1, "playlist.upsert", { playlistId: "pl-a", name: "A", songIds: ["t01"] }, T + 1000)]);
  await push([op(2, "playlist.delete", { playlistId: "pl-a" }, T + 3000)]);
  // 另一台离线设备在删除之前改过，现在才联网
  await push([op(3, "playlist.upsert", { playlistId: "pl-a", name: "A旧", songIds: ["t01", "t02"] }, T + 2000)]);
  let snap = await pull();
  assert.equal(snap.playlists["pl-a"]!.deleted, true);
  assert.deepEqual(snap.playlists["pl-a"]!.songIds, []);
  // 删除之后才发生的修改算数（有人在删除后又编辑了它）
  await push([op(4, "playlist.upsert", { playlistId: "pl-a", name: "A新", songIds: ["t03"] }, T + 4000)]);
  snap = await pull();
  assert.equal(snap.playlists["pl-a"]!.deleted, false);
  assert.deepEqual(snap.playlists["pl-a"]!.songIds, ["t03"]);

  // 服务端从没见过的歌单被删：也留标记，之后晚到的旧版本不复活
  await push([op(5, "playlist.delete", { playlistId: "pl-never" }, T + 5000)]);
  await push([op(6, "playlist.upsert", { playlistId: "pl-never", name: "X", songIds: ["t01"] }, T + 4500)]);
  snap = await pull();
  assert.equal(snap.playlists["pl-never"]!.deleted, true);
});

test("数据库网关：歌单 / 反应写入也认删除标记并记版本号，和 V2 同步同一套规则", async () => {
  const uid = "66666666-7777-8888-9999-000000000000";
  const { raw, push, pull, table } = await setupSyncUser(uid, "s-gw");
  const T = Date.parse("2026-12-02T00:00:00Z");
  const iso = (ms: number) => new Date(ms).toISOString();
  // 旧网页写入一张歌单
  let r = await table("tovcore_playlists", { op: "upsert", onConflict: "user_id,id", values: { id: "pl-g", name: "G", song_ids: ["t01"], updated_at: iso(T + 1000), deleted_at: null } });
  assert.equal(r.error, null);
  // V2 删除它
  await push([{ opId: "g-1", type: "playlist.delete", payload: { playlistId: "pl-g" }, clientCreatedAt: T + 3000 }]);
  // 旧网页晚到的更早修改（update 与 upsert 两种写法）都不能复活
  await table("tovcore_playlists", { op: "update", values: { name: "G旧", song_ids: ["t09"], updated_at: iso(T + 2000), deleted_at: null }, filters: [{ op: "eq", col: "id", val: "pl-g" }] });
  await table("tovcore_playlists", { op: "upsert", onConflict: "user_id,id", values: { id: "pl-g", name: "G旧2", song_ids: ["t08"], updated_at: iso(T + 2500), deleted_at: null } });
  let snap = await pull();
  assert.equal(snap.playlists["pl-g"]!.deleted, true);
  // 更晚的写入可以
  await table("tovcore_playlists", { op: "update", values: { name: "G新", song_ids: ["t02"], updated_at: iso(T + 4000), deleted_at: null }, filters: [{ op: "eq", col: "id", val: "pl-g" }] });
  snap = await pull();
  assert.equal(snap.playlists["pl-g"]!.deleted, false);
  assert.deepEqual(snap.playlists["pl-g"]!.songIds, ["t02"]);
  // 版本号：网关写入会推进用户的 server_seq 并记到行上
  const seqRow = raw.prepare("SELECT server_seq FROM tovcore_users WHERE user_id = ?").get(uid) as { server_seq: number };
  const plRow = raw.prepare("SELECT updated_seq FROM tovcore_playlists WHERE user_id = ? AND id = 'pl-g'").get(uid) as { updated_seq: number };
  assert.ok(seqRow.server_seq >= 3 && plRow.updated_seq >= 3, `seq=${seqRow.server_seq} row=${plRow.updated_seq}`);
  const rx = await table("tovcore_reactions", { op: "upsert", onConflict: "user_id,song_id,kind", values: { song_id: "t01", kind: "like" } });
  assert.equal(rx.error, null);
  const rxRow = raw.prepare("SELECT updated_seq FROM tovcore_reactions WHERE user_id = ? AND song_id = 't01'").get(uid) as { updated_seq: number };
  assert.ok(rxRow.updated_seq > plRow.updated_seq - 1);
});

test("V2 /blobs/stage 已下线：返回 410，不再往存储里写东西", async () => {
  const { env, raw } = await setupSyncUser("77777777-8888-9999-0000-111111111111", "s-blob");
  const token = (await signAccessJwt({ userId: "77777777-8888-9999-0000-111111111111", sessionId: "s-blob", email: "s-blob@tovcore.com" }, env, Math.floor(Date.now() / 1000))).token;
  const puts: string[] = [];
  (env as unknown as { MEDIA: unknown }).MEDIA = { put: async (k: string) => { puts.push(k); }, get: async () => null, delete: async () => {}, list: async () => ({ objects: [], truncated: false }) };
  const res = await handleV2SyncRoute(
    new Request("https://tovcore.com/api/v2/blobs/stage?kind=audio", { method: "POST", headers: { "content-type": "audio/mpeg", authorization: `Bearer ${token}` }, body: new Uint8Array([0xff, 0xfb, 1, 2, 3]) }),
    env, "/blobs/stage");
  assert.equal(res.status, 410);
  assert.deepEqual(puts, []);
  assert.equal((raw.prepare("SELECT COUNT(*) n FROM tovcore_staged_blobs").get() as { n: number }).n, 0);
});

test("M13 数据库网关：用户表禁止删除（删号只走删号流程），改显示名等正常写入不受影响", async () => {
  const uid = "88888888-0000-4000-8000-000000000001";
  const { raw, table } = await setupSyncUser(uid, "s-m13-u");
  const count = () => (raw.prepare("SELECT COUNT(*) n FROM tovcore_users WHERE user_id = ?").get(uid) as { n: number }).n;
  // 不带条件、带本人条件两种写法都不行
  const bare = await table("tovcore_users", { op: "delete" });
  assert.ok(bare.error, "删用户行应被拒绝");
  const withCond = await table("tovcore_users", { op: "delete", filters: [{ op: "eq", col: "user_id", val: uid }] });
  assert.ok(withCond.error, "带 user_id 条件删用户行也应被拒绝");
  assert.equal(count(), 1, "用户行必须还在");
  // 正常用法：改显示名仍然成功
  const upd = await table("tovcore_users", { op: "update", values: { display_name: "新名字" }, filters: [{ op: "eq", col: "user_id", val: uid }] });
  assert.equal(upd.error, null);
  assert.equal((raw.prepare("SELECT display_name FROM tovcore_users WHERE user_id = ?").get(uid) as { display_name: string }).display_name, "新名字");
});

test("M13 数据库网关：删除必须带条件，不带条件的删除不能波及本人全部行；带条件删自己的歌单 / 收藏仍然成功", async () => {
  const uid = "88888888-0000-4000-8000-000000000002";
  const { raw, table } = await setupSyncUser(uid, "s-m13-d");
  const other = "88888888-0000-4000-8000-000000000003";
  const nowIso = new Date().toISOString();
  raw.prepare("INSERT INTO tovcore_users (user_id, email, display_name, status, created_at, last_seen_at) VALUES (?, 'o@tovcore.com', 'O', 'active', ?, ?)").run(other, nowIso, nowIso);
  for (const id of ["pl-a", "pl-b"]) {
    const r = await table("tovcore_playlists", { op: "upsert", onConflict: "user_id,id", values: { id, name: id, song_ids: ["t01"], updated_at: nowIso, deleted_at: null } });
    assert.equal(r.error, null);
  }
  for (const [song, kind] of [["t01", "like"], ["t02", "like"]]) {
    const r = await table("tovcore_reactions", { op: "upsert", onConflict: "user_id,song_id,kind", values: { song_id: song, kind } });
    assert.equal(r.error, null);
  }
  raw.prepare("INSERT INTO tovcore_playlists (user_id, id, name, song_ids_json, updated_at) VALUES (?, 'pl-x', 'X', '[]', ?)").run(other, nowIso);
  const n = (t: string, u = uid) => (raw.prepare(`SELECT COUNT(*) n FROM ${t} WHERE user_id = ?`).get(u) as { n: number }).n;

  // 不带条件：拒绝，行都在
  for (const t of ["tovcore_playlists", "tovcore_reactions"]) {
    const r = await table(t, { op: "delete" });
    assert.ok(r.error, `${t} 不带条件删除应被拒绝`);
    const r2 = await table(t, { op: "delete", filters: [] });
    assert.ok(r2.error, `${t} 空条件删除应被拒绝`);
    // 只带 user_id 等于没带条件（网关本来就把 user_id 条件当成「本人」）
    const r3 = await table(t, { op: "delete", filters: [{ op: "eq", col: "user_id", val: uid }] });
    assert.ok(r3.error, `${t} 只带 user_id 的删除应被拒绝`);
  }
  assert.equal(n("tovcore_playlists"), 2);
  assert.equal(n("tovcore_reactions"), 2);

  // 正常用法：带条件删自己的一张歌单 / 一条收藏，其余不动，别人的不动
  const d1 = await table("tovcore_playlists", { op: "delete", filters: [{ op: "eq", col: "id", val: "pl-a" }] });
  assert.equal(d1.error, null);
  assert.equal(n("tovcore_playlists"), 1);
  assert.equal(n("tovcore_playlists", other), 1);
  const d2 = await table("tovcore_reactions", { op: "delete", filters: [{ op: "eq", col: "song_id", val: "t01" }, { op: "eq", col: "kind", val: "like" }, { op: "eq", col: "user_id", val: uid }] });
  assert.equal(d2.error, null);
  assert.equal(n("tovcore_reactions"), 1);
});

test("M13 追加：更新必须带条件（user_id 以外），不带条件不能波及本人全部行；带条件更新、改显示名仍成功", async () => {
  const uid = "88888888-0000-4000-8000-000000000010";
  const { raw, table } = await setupSyncUser(uid, "s-m13-up");
  const nowIso = new Date().toISOString();
  for (const id of ["pl-a", "pl-b"]) {
    const r = await table("tovcore_playlists", { op: "upsert", onConflict: "user_id,id", values: { id, name: id, song_ids: ["t01"], updated_at: nowIso, deleted_at: null } });
    assert.equal(r.error, null);
  }
  const names = () => (raw.prepare("SELECT name FROM tovcore_playlists WHERE user_id = ? ORDER BY id").all(uid) as Array<{ name: string }>).map((x) => x.name);
  // 不带条件、空条件、只带 user_id：都拒绝，名字不变
  for (const filters of [undefined, [], [{ op: "eq", col: "user_id", val: uid }]]) {
    const r = await table("tovcore_playlists", { op: "update", values: { name: "被改了" }, filters });
    assert.ok(r.error, "不带条件的更新应被拒绝");
  }
  assert.deepEqual(names(), ["pl-a", "pl-b"]);
  // 正常用法：带条件只改一张
  const ok = await table("tovcore_playlists", { op: "update", values: { name: "改名" }, filters: [{ op: "eq", col: "user_id", val: uid }, { op: "eq", col: "id", val: "pl-a" }] });
  assert.equal(ok.error, null);
  assert.deepEqual(names(), ["改名", "pl-b"]);
  // 用户表一人一行（主键就是 user_id）：只带 user_id 的更新（改显示名、刷新最近上线）继续可用
  const nm = await table("tovcore_users", { op: "update", values: { display_name: "新名" }, filters: [{ op: "eq", col: "user_id", val: uid }] });
  assert.equal(nm.error, null);
  assert.equal((raw.prepare("SELECT display_name FROM tovcore_users WHERE user_id = ?").get(uid) as { display_name: string }).display_name, "新名");
});

test("M13 追加：版本表 tovcore_ppt_revs 经网关只许新增，不许改、不许删；新增和公开读不受影响", async () => {
  const uid = "88888888-0000-4000-8000-000000000011";
  const { raw, table } = await setupSyncUser(uid, "s-m13-ppt");
  const add = await table("tovcore_ppt_revs", { op: "insert", values: { song_id: "t01", lang: "zh-Hans", body: "第一版", summary: "新建" } });
  assert.equal(add.error, null);
  const row = () => (raw.prepare("SELECT id, body FROM tovcore_ppt_revs WHERE user_id = ?").all(uid) as Array<{ id: number; body: string }>).map((r) => ({ id: r.id, body: r.body }));
  assert.equal(row().length, 1);
  const id = row()[0]!.id;
  const upd = await table("tovcore_ppt_revs", { op: "update", values: { body: "偷偷改历史" }, filters: [{ op: "eq", col: "id", val: id }] });
  assert.ok(upd.error, "改版本应被拒绝");
  const del = await table("tovcore_ppt_revs", { op: "delete", filters: [{ op: "eq", col: "id", val: id }] });
  assert.ok(del.error, "删版本应被拒绝");
  assert.deepEqual(row(), [{ id, body: "第一版" }]);
  // 恢复旧版 = 再新增一个版本；公开读照常
  const again = await table("tovcore_ppt_revs", { op: "insert", values: { song_id: "t01", lang: "zh-Hans", body: "第一版", summary: "恢复", restored_from: id } });
  assert.equal(again.error, null);
  const read = await table("tovcore_ppt_revs", { op: "select", select: "id, body", filters: [{ op: "eq", col: "song_id", val: "t01" }] });
  assert.equal(read.data.length, 2);
});

test("M13 追加：原创歌曲的录音 / 歌谱路径必须在本人上传目录 originals/<本人>/ 之内；写别人的目录、公开桶其它文件、带引号的路径都被拒，写自己的目录成功", async () => {
  const uid = "88888888-0000-4000-8000-000000000012";
  const other = "88888888-0000-4000-8000-000000000013";
  const { raw, table } = await setupSyncUser(uid, "s-m13-orig");
  const mine = (n: string) => `originals/${uid}/${n}`;
  const bad: Array<[string, Record<string, unknown>]> = [
    ["别人的目录（录音）", { audio_path: `originals/${other}/abcdefghij12.mp3` }],
    ["别人的目录（歌谱）", { score_paths: [mine("abcdefghij12.pdf"), `originals/${other}/abcdefghij12.pdf`] }],
    ["公开桶里的安装包 / 热更包", { audio_path: "v3/pack-manifest.json" }],
    ["别的上传目录 user-audio", { audio_path: `user-audio/${uid}/abcdefghij12.mp3` }],
    ["路径穿越", { audio_path: `originals/${uid}/../${other}/abcdefghij12.mp3` }],
    ["带引号（会被拼进页面的 href / src）", { score_paths: [`originals/${uid}/a" onerror="x.pdf`] }],
    ["完整网址", { audio_path: "https://evil.example/x.mp3" }],
    ["歌谱不是列表", { score_paths: "originals/x" }],
    ["不是文本", { audio_path: 123 }],
  ];
  for (const [why, extra] of bad) {
    const r = await table("tovcore_originals", { op: "insert", values: { title: "T", credits: "C", lang: "zh-Hans", lyrics: "L", ...extra } });
    assert.ok(r.error, `新增应被拒绝：${why}`);
  }
  assert.equal((raw.prepare("SELECT COUNT(*) n FROM tovcore_originals WHERE user_id = ?").get(uid) as { n: number }).n, 0);
  // 正常用法：写自己的目录，新增和修改都成功
  const ok = await table("tovcore_originals", { op: "insert", select: "code", values: { title: "T", credits: "C", lang: "zh-Hans", lyrics: "L", audio_path: mine("abcdefghij12.mp3"), score_paths: [mine("abcdefghij13.pdf"), mine("abcdefghij14.png")] } });
  assert.equal(ok.error, null);
  const code = (raw.prepare("SELECT code FROM tovcore_originals WHERE user_id = ?").get(uid) as { code: string }).code;
  // 改成别人的目录被拒，原值不变
  const evil = await table("tovcore_originals", { op: "update", values: { audio_path: `originals/${other}/abcdefghij12.mp3` }, filters: [{ op: "eq", col: "code", val: code }] });
  assert.ok(evil.error);
  const evil2 = await table("tovcore_originals", { op: "update", values: { score_paths: ["v3/pack-manifest.json"] }, filters: [{ op: "eq", col: "code", val: code }] });
  assert.ok(evil2.error);
  const cur = raw.prepare("SELECT audio_path, score_paths_json FROM tovcore_originals WHERE code = ?").get(code) as { audio_path: string; score_paths_json: string };
  assert.equal(cur.audio_path, mine("abcdefghij12.mp3"));
  assert.deepEqual(JSON.parse(cur.score_paths_json), [mine("abcdefghij13.pdf"), mine("abcdefghij14.png")]);
  // 改成自己目录里的另一个文件、清空录音、只改标题（不带路径）都成功
  const up = await table("tovcore_originals", { op: "update", values: { audio_path: mine("zzzzzzzzzz99.m4a"), score_paths: [] }, filters: [{ op: "eq", col: "code", val: code }] });
  assert.equal(up.error, null);
  const up2 = await table("tovcore_originals", { op: "update", values: { audio_path: null }, filters: [{ op: "eq", col: "code", val: code }] });
  assert.equal(up2.error, null);
  const up3 = await table("tovcore_originals", { op: "update", values: { title: "新标题" }, filters: [{ op: "eq", col: "code", val: code }] });
  assert.equal(up3.error, null);
  assert.equal((raw.prepare("SELECT title, audio_path FROM tovcore_originals WHERE code = ?").get(code) as { title: string; audio_path: string | null }).title, "新标题");
});

test("M13 追加：V2 /originals/commit 和数据库网关用同一套路径校验：别人的目录、带引号、完整网址被拒，本人目录和不带文件的提交成功", async () => {
  const uid = "88888888-0000-4000-8000-000000000020";
  const other = "88888888-0000-4000-8000-000000000021";
  const { raw, env } = await setupSyncUser(uid, "s-m13-commit");
  const token = (await signAccessJwt({ userId: uid, sessionId: "s-m13-commit", email: "s-m13-commit@tovcore.com" }, env, Math.floor(Date.now() / 1000))).token;
  const commit = async (extra: Record<string, unknown>) => {
    const res = await handleV2SyncRoute(
      new Request("https://tovcore.com/api/v2/originals/commit", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ title: "T", credits: "C", lyrics: "L", ...extra }) }),
      env, "/originals/commit");
    return res.status;
  };
  const count = () => (raw.prepare("SELECT COUNT(*) n FROM tovcore_originals WHERE user_id = ?").get(uid) as { n: number }).n;
  const mine = (n: string) => `originals/${uid}/${n}`;
  for (const extra of [
    { audioPath: `originals/${other}/abcdefghij12.mp3` },
    { scorePaths: [mine("abcdefghij12.pdf"), `originals/${other}/abcdefghij12.pdf`] },
    { audioPath: "v3/pack-manifest.json" },
    { scorePaths: [`originals/${uid}/a" onerror="x.pdf`] },
    { audioPath: "https://evil.example/x.mp3" },
    { scorePaths: "originals/x" },
  ]) {
    assert.equal(await commit(extra), 400, JSON.stringify(extra));
  }
  assert.equal(count(), 0);
  // 正常用法：不带文件、带本人目录里的文件都成功
  assert.equal(await commit({}), 200);
  assert.equal(await commit({ audioPath: mine("abcdefghij12.mp3"), scorePaths: [mine("abcdefghij13.pdf")] }), 200);
  assert.equal(count(), 2);
});
