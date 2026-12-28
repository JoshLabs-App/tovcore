import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// data/bethel.json is private ops data and is not in the public repo;
// fall back to a placeholder id when it is absent.
const bethelData = (() => {
  try {
    return JSON.parse(fs.readFileSync(new URL('../../../data/bethel.json', import.meta.url), 'utf8'));
  } catch { return { songs: {} }; }
})();
import { TovCoreLiveHub } from '../src/group-live-do.ts';
import {
  GROUP_CODE_RE,
  handleGroupLiveRoute,
  resetGroupRateLimitForTest,
} from '../src/group-live.ts';
import type {
  D1DatabaseLike,
  DurableObjectStateLike,
  DurableObjectStorageLike,
  SyncEnv,
} from '../src/types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL = fs.readFileSync(path.resolve(__dirname, '../schema.sql'), 'utf8');

function createLocalD1(): { db: D1DatabaseLike; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  raw.exec(SCHEMA_SQL);
  const db: D1DatabaseLike = {
    prepare(query: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          bound = values.map((v) => (v === undefined ? null : v));
          return stmt;
        },
        async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
          const row = raw.prepare(query).get(...(bound as never[])) as Record<string, unknown> | undefined;
          if (!row) return null;
          if (col) return (row[col] as T) ?? null;
          return { ...row } as T;
        },
        async all<T = Record<string, unknown>>() {
          const rows = raw.prepare(query).all(...(bound as never[])) as Array<Record<string, unknown>>;
          return { results: rows.map((r) => ({ ...r }) as T), success: true };
        },
        async run() {
          const info = raw.prepare(query).run(...(bound as never[]));
          return {
            success: true,
            meta: { changes: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0) },
          };
        },
      };
      return stmt;
    },
    async batch(statements) {
      const out = [];
      for (const s of statements) out.push(await s.all());
      return out;
    },
  };
  return { db, raw };
}

class MockSocket {
  public peer!: MockSocket;
  public inbox: Array<Record<string, unknown>> = [];
  private attachmentJson: string | null = null;

  send(data: string): void {
    this.peer.inbox.push(JSON.parse(data) as Record<string, unknown>);
  }

  serializeAttachment(val: unknown): void {
    this.attachmentJson = JSON.stringify(val);
  }

  deserializeAttachment(): unknown {
    return this.attachmentJson ? JSON.parse(this.attachmentJson) : undefined;
  }
}

// Install WebSocketPair polyfill for Node unit tests
if (typeof (globalThis as { WebSocketPair?: unknown }).WebSocketPair === 'undefined') {
  (globalThis as unknown as { WebSocketPair: unknown }).WebSocketPair = class {
    0: WebSocket;
    1: WebSocket;
    constructor() {
      const client = new MockSocket();
      const server = new MockSocket();
      client.peer = server;
      server.peer = client;
      this[0] = client as unknown as WebSocket;
      this[1] = server as unknown as WebSocket;
    }
  };
}

function createPersistedDoHarness(env: SyncEnv) {
  const rooms = new Map<
    string,
    {
      store: Map<string, unknown>;
      sockets: WebSocket[];
      hub: TovCoreLiveHub;
      state: DurableObjectStateLike;
    }
  >();

  function getOrCreateRoom(name: string) {
    let entry = rooms.get(name);
    if (!entry) {
      const store = new Map<string, unknown>();
      const sockets: WebSocket[] = [];
      const storage: DurableObjectStorageLike = {
        async get<T>(key: string) {
          const raw = store.get(key);
          return raw === undefined ? undefined : (JSON.parse(JSON.stringify(raw)) as T);
        },
        async put<T>(key: string, value: T) {
          store.set(key, JSON.parse(JSON.stringify(value)));
        },
        async delete(key: string) {
          return store.delete(key);
        },
      };
      const state: DurableObjectStateLike = {
        acceptWebSocket(ws: WebSocket) {
          sockets.push(ws);
        },
        getWebSockets() {
          return [...sockets];
        },
        storage,
      };
      const hub = new TovCoreLiveHub(state, env);
      entry = { store, sockets, hub, state };
      rooms.set(name, entry);
    }
    return entry;
  }

  const liveHub: NonNullable<SyncEnv['LIVE_HUB']> = {
    idFromName(name: string) {
      return name;
    },
    get(id: unknown) {
      const r = getOrCreateRoom(String(id));
      return {
        fetch: (req: Request) => r.hub.fetch(req),
      };
    },
  };

  return {
    liveHub,
    getRoom: (name: string) => getOrCreateRoom(name),
    simulateColdHibernationWake(name: string) {
      const r = getOrCreateRoom(name);
      // Evict in-memory DO instance while keeping SQLite storage & hibernated sockets
      r.hub = new TovCoreLiveHub(r.state, env);
      return r;
    },
  };
}

test('group-live REST: Bethel 2A + javascript: URL filtering, public zero-token leak, 410 expiry, limits & IP rate limit', async () => {
  resetGroupRateLimitForTest();
  const { db, raw } = createLocalD1();
  const env: SyncEnv = { DB: db };
  const sampleBethelSongId = Object.keys((bethelData as { songs?: Record<string, number> }).songs ?? {})[0] || 'bethel-1';

  // 1. Mixed payload with Bethel song ID, Bethel artist keyword, javascript: URL, and 2 clean worship tracks
  const createRes = await handleGroupLiveRoute(
    new Request('https://tovcore-sync.joshlabs.app/api/v2/group-live/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.10' },
      body: JSON.stringify({
        title: '周五小组查经敬拜',
        theme: '诗篇颂赞',
        scripture: '诗篇 23:1-6',
        songs: {
          items: [
            { id: sampleBethelSongId, title: 'Blocked Catalog Song', artist: 'Someone' },
            { id: 'yt:dQw4w9WgXcQ', title: 'Goodness of God Live', artist: 'Bethel Music', vid: 'dQw4w9WgXcQ' },
            { id: 'u:eviljs01', title: 'XSS Track', audioUrl: 'javascript:alert(1)' },
            { id: 'u:evildata1', title: 'Data URL Track', audioUrl: 'data:audio/mp3;base64,AAAA' },
            { id: 'yt:M7lc1UVf-VE', title: '奇异恩典 Amazing Grace', artist: '赞美之泉', vid: 'M7lc1UVf-VE' },
            { id: '16844', title: '恳求圣灵降临', artist: '三一敬拜', audioId: '16844' },
          ],
          ext: {
            'u:eviljs01': { t: 'XSS Track', u: 'javascript:alert(1)', k: 'audio' },
            'yt:M7lc1UVf-VE': { t: '奇异恩典 Amazing Grace', a: '赞美之泉', v: 'M7lc1UVf-VE', k: 'yt' },
          },
        },
      }),
    }),
    env,
    '/sessions',
  );
  assert.equal(createRes.status, 200);
  const created = (await createRes.json()) as Record<string, unknown>;
  assert.equal(created.ok, true);
  assert.match(String(created.code), GROUP_CODE_RE);
  assert.equal(created.shareUrl, `https://tovcore.com/g/${created.code}`);
  assert.equal(typeof created.hostToken, 'string');
  assert.equal(String(created.hostToken).length, 64);
  assert.equal(created.filteredCount, 4);
  // 2. Public GET never leaks hostToken or host_token_hash and only returns the 2 clean songs
  const getRes = await handleGroupLiveRoute(
    new Request(`https://tovcore-sync.joshlabs.app/api/v2/group-live/sessions/${created.code}`),
    env,
    `/sessions/${created.code}`,
  );
  assert.equal(getRes.status, 200);
  const pubText = await getRes.text();
  assert.equal(pubText.includes(String(created.hostToken)), false);
  assert.equal(pubText.includes('host_token_hash'), false);
  assert.equal(pubText.includes('javascript:'), false);
  const pubJson = JSON.parse(pubText) as { songs: { items: Array<{ id: string }> } };
  assert.deepEqual(
    pubJson.songs.items.map((x) => x.id),
    ['yt:M7lc1UVf-VE', '16844'],
  );
  // 3. All-Bethel / all-unsafe list returns 400 and never creates an empty session
  const emptyRes = await handleGroupLiveRoute(
    new Request('https://tovcore-sync.joshlabs.app/api/v2/group-live/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.11' },
      body: JSON.stringify({
        title: '空歌单拦截',
        songs: [{ id: 'yt:dQw4w9WgXcQ', title: 'Bethel Worship Night', artist: 'Bethel Music' }],
      }),
    }),
    env,
    '/sessions',
  );
  assert.equal(emptyRes.status, 400);
  // 4. > 50 songs returns 400; > 32KB payload returns 413
  const overCount = Array.from({ length: 51 }, (_, i) => ({ id: `s-${i}`, title: `Song ${i}` }));
  const countRes = await handleGroupLiveRoute(
    new Request('https://tovcore-sync.joshlabs.app/api/v2/group-live/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.12' },
      body: JSON.stringify({ title: '超50首', songs: overCount }),
    }),
    env,
    '/sessions',
  );
  assert.equal(countRes.status, 400);

  const hugeRes = await handleGroupLiveRoute(
    new Request('https://tovcore-sync.joshlabs.app/api/v2/group-live/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.12' },
      body: JSON.stringify({ title: '超大包', songs: [{ id: '16844', title: 'A', lyr: '赞'.repeat(16000) }] }),
    }),
    env,
    '/sessions',
  );
  assert.equal(hugeRes.status, 413);
  // 5. Expired session returns 410
  raw.prepare('UPDATE tovcore_group_sessions SET expires_at = ? WHERE code = ?').run(Date.now() - 1000, String(created.code));
  const expRes = await handleGroupLiveRoute(
    new Request(`https://tovcore-sync.joshlabs.app/api/v2/group-live/sessions/${created.code}`),
    env,
    `/sessions/${created.code}`,
  );
  assert.equal(expRes.status, 410);
  // 6. IP sliding-window rate limit (20/hr -> 21st returns 429)
  for (let i = 0; i < 20; i++) {
    const r = await handleGroupLiveRoute(
      new Request('https://tovcore-sync.joshlabs.app/api/v2/group-live/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.99' },
        body: JSON.stringify({ title: `RL ${i}`, songs: [{ id: '16844', title: '恳求圣灵降临' }] }),
      }),
      env,
      '/sessions',
    );
    assert.equal(r.status, 200);
  }
  const rlRes = await handleGroupLiveRoute(
    new Request('https://tovcore-sync.joshlabs.app/api/v2/group-live/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.99' },
      body: JSON.stringify({ title: 'RL 21', songs: [{ id: '16844', title: '恳求圣灵降临' }] }),
    }),
    env,
    '/sessions',
  );
  assert.equal(rlRes.status, 429);
});

test('group-live DO: blocks query token, drops non-host control frames 100%, broadcasts PUT updates, and recovers elapsedMs across hibernation', async () => {
  resetGroupRateLimitForTest();
  const { db } = createLocalD1();
  const env: SyncEnv = { DB: db };
  const harness = createPersistedDoHarness(env);
  env.LIVE_HUB = harness.liveHub;

  const createRes = await handleGroupLiveRoute(
    new Request('https://tovcore-sync.joshlabs.app/api/v2/group-live/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.55' },
      body: JSON.stringify({
        title: '主日青年小组',
        songs: [{ id: 'yt:M7lc1UVf-VE', title: '奇异恩典', artist: '小组', vid: 'M7lc1UVf-VE' }],
      }),
    }),
    env,
    '/sessions',
  );
  const { code, hostToken } = (await createRes.json()) as { code: string; hostToken: string };

  // 1. Passing hostToken in URL query is strictly rejected
  const badQueryWs = await handleGroupLiveRoute(
    new Request(`https://tovcore-sync.joshlabs.app/api/v2/group-live/ws?code=${code}&hostToken=${hostToken}`, {
      headers: { Upgrade: 'websocket' },
    }),
    env,
    '/ws',
  );
  assert.equal(badQueryWs.status, 400);
  // 2. Connect Host, legitimate Member, and Rogue Attacker
  const openWs = async () => {
    const res = await handleGroupLiveRoute(
      new Request(`https://tovcore-sync.joshlabs.app/api/v2/group-live/ws?code=${code}`, {
        headers: { Upgrade: 'websocket' },
      }),
      env,
      '/ws',
    );
    assert.equal(res.status, 101);
    const client = (res as unknown as { webSocket: MockSocket }).webSocket;
    return { client, server: client.peer as unknown as WebSocket };
  };

  const hostConn = await openWs();
  const memberConn = await openWs();
  const attackerConn = await openWs();
  const roomName = `grp:${code}`;
  let room = harness.getRoom(roomName);

  // Clear initial handshake frames
  memberConn.client.inbox.length = 0;
  attackerConn.client.inbox.length = 0;
  // 3. Attacker sends wrong hostToken + fake host_state + playlist_updated -> 100% dropped from member inbox!
  await room.hub.webSocketMessage(
    attackerConn.server,
    JSON.stringify({ type: 'host_auth', hostToken: '0'.repeat(64) }),
  );
  assert.equal(attackerConn.client.inbox.at(-1)?.type, 'auth_error');

  await room.hub.webSocketMessage(
    attackerConn.server,
    JSON.stringify({
      type: 'host_state',
      rev: 99,
      trackIdx: 0,
      songId: 'yt:M7lc1UVf-VE',
      sourceKind: 'youtube',
      vid: 'M7lc1UVf-VE',
      status: 'playing',
      posSec: 120,
      durSec: 240,
    }),
  );
  await room.hub.webSocketMessage(
    attackerConn.server,
    JSON.stringify({ type: 'playlist_updated', title: 'Hacked' }),
  );
  assert.equal(memberConn.client.inbox.length, 0, 'non-host control frames must never reach members');
  // 4. Real Host authenticates and pushes playing state at posSec = 42.5
  await room.hub.webSocketMessage(hostConn.server, JSON.stringify({ type: 'host_auth', hostToken }));
  assert.equal(hostConn.client.inbox.at(-1)?.type, 'host_ok');
  assert.equal(hostConn.client.inbox.at(-1)?.memberCount, 2);

  memberConn.client.inbox.length = 0;
  await room.hub.webSocketMessage(
    hostConn.server,
    JSON.stringify({
      type: 'host_state',
      rev: 1,
      trackIdx: 0,
      songId: 'yt:M7lc1UVf-VE',
      sourceKind: 'youtube',
      vid: 'M7lc1UVf-VE',
      status: 'playing',
      posSec: 42.5,
      durSec: 260,
    }),
  );
  assert.equal(memberConn.client.inbox.length, 1);
  assert.equal(memberConn.client.inbox[0]?.type, 'sync');
  assert.equal((memberConn.client.inbox[0]?.state as { posSec: number }).posSec, 42.5);
  // 5. Simulate DO Hibernation eviction -> wait 130ms -> new late-joining member & resync recover elapsedMs from ctx.storage!
  room = harness.simulateColdHibernationWake(roomName);
  await new Promise((r) => setTimeout(r, 130));

  const lateMember = await openWs();
  const initialSync = lateMember.client.inbox.find((m) => m.type === 'sync');
  assert.ok(initialSync, 'late joiner receives sync immediately on connect');
  assert.equal((initialSync.state as { posSec: number }).posSec, 42.5);
  assert.ok(
    Number(initialSync.elapsedMs) >= 110,
    `expected elapsedMs >= 110 after hibernation wake, got ${initialSync.elapsedMs}`,
  );
  assert.equal(initialSync.hostOnline, true);
  // 6. PUT /sessions/:code rejects wrong token (403) and broadcasts playlist_updated on valid token
  const forbiddenPut = await handleGroupLiveRoute(
    new Request(`https://tovcore-sync.joshlabs.app/api/v2/group-live/sessions/${code}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Group-Host-Token': 'f'.repeat(64) },
      body: JSON.stringify({ title: '篡改', songs: [{ id: '16844', title: '恳求圣灵降临' }] }),
    }),
    env,
    `/sessions/${code}`,
  );
  assert.equal(forbiddenPut.status, 403);

  lateMember.client.inbox.length = 0;
  const okPut = await handleGroupLiveRoute(
    new Request(`https://tovcore-sync.joshlabs.app/api/v2/group-live/sessions/${code}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Group-Host-Token': hostToken },
      body: JSON.stringify({
        title: '主日青年小组（加歌）',
        songs: [
          { id: 'yt:M7lc1UVf-VE', title: '奇异恩典', artist: '小组', vid: 'M7lc1UVf-VE' },
          { id: '16844', title: '恳求圣灵降临', artist: '三一敬拜', audioId: '16844' },
        ],
      }),
    }),
    env,
    `/sessions/${code}`,
  );
  assert.equal(okPut.status, 200);
  const plBroadcast = lateMember.client.inbox.find((m) => m.type === 'playlist_updated');
  assert.ok(plBroadcast, 'PUT broadcasts playlist_updated to connected members');
  assert.equal(plBroadcast.title, '主日青年小组（加歌）');
});
