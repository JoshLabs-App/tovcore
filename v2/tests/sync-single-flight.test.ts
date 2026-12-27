import assert from 'node:assert/strict';
import test from 'node:test';
import { AppMethods03 } from '../bundle/src/app/methods-03.ts';

type Fake = {
  sessionMgr: { current: unknown; ensureValidSession: () => Promise<unknown> };
  authUserId: string;
  store: { state: Record<string, unknown>; acknowledgeOutbox: () => Promise<void>; applyServerSnapshot: () => Promise<void> };
  render: () => void;
  clearSignedInSession: () => Promise<void>;
};

function makeApp(): Fake {
  const session = { accessToken: 'a'.repeat(20), refreshToken: 'r'.repeat(20), expiresAtMs: Date.now() + 3600_000, userId: 'u-123456', email: 'a@b.c', displayName: 'x' };
  return {
    sessionMgr: { current: session, ensureValidSession: async () => session },
    authUserId: 'u-123456',
    store: {
      state: { outbox: [], playlists: new Map(), serverSeq: 0, artistPrefs: { less: new Set(), block: new Set() } },
      acknowledgeOutbox: async () => {},
      applyServerSnapshot: async () => {},
    },
    render: () => {},
    clearSignedInSession: async () => {},
  };
}

test('同步单飞：连点时同一时间只跑一次，期间再来的合并成跑完再跑一次', async () => {
  const realFetch = globalThis.fetch;
  let inFlight = 0;
  let maxInFlight = 0;
  let pulls = 0;
  globalThis.fetch = (async () => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    pulls++;
    await new Promise((r) => setTimeout(r, 15));
    inFlight--;
    return new Response(JSON.stringify({ snapshot: { userId: 'u-123456', serverSeq: 1, reactions: {}, artistPrefs: {}, playlists: {} } }), { status: 200 });
  }) as typeof fetch;
  try {
    const app = makeApp();
    const sync = AppMethods03.prototype.syncWithGateway as unknown as (this: Fake) => Promise<void>;
    await Promise.all([sync.call(app), sync.call(app), sync.call(app), sync.call(app)]);
    assert.equal(maxInFlight, 1, '不能并行拉取');
    assert.equal(pulls, 2, '4 次触发合并成 2 次');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('同步遇到断网不抛未处理错误，下一次还能再同步', async () => {
  const realFetch = globalThis.fetch;
  let fail = true;
  globalThis.fetch = (async () => {
    if (fail) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify({ snapshot: { userId: 'u-123456', serverSeq: 1, reactions: {}, artistPrefs: {}, playlists: {} } }), { status: 200 });
  }) as typeof fetch;
  try {
    const app = makeApp();
    const sync = AppMethods03.prototype.syncWithGateway as unknown as (this: Fake) => Promise<void>;
    await sync.call(app);
    fail = false;
    let applied = 0;
    app.store.applyServerSnapshot = async () => { applied++; };
    await sync.call(app);
    assert.equal(applied, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});
