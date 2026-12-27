import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import ts from 'typescript';

const marks = ['saved', 'liked', 'skip', 'more', 'block', 'moreArtist', 'blockLabel'];
const empty = () => ({ playlists: [] as any[], ...Object.fromEntries(marks.map(m => [m, []])) }) as any;
const copy = <T>(v: T): T => structuredClone(v);
const tick = async () => { for (let i = 0; i < 20; i++) await new Promise<void>(resolve => setImmediate(resolve)); };
const deferred = () => { let resolve!: (v: any) => void; const promise = new Promise<any>(r => { resolve = r; }); return { promise, resolve }; };
const compile = (name: string) => ts.transpileModule(readFileSync(new URL(`../src/scripts/${name}.ts`, import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const modules = { sync: compile('sync'), auth: compile('auth'), store: compile('store'), public: compile('public') };
const locks = new WeakMap<Map<string, string>, Map<string, Promise<unknown>>>();
const hasPending = (storage: Map<string, string>, uid: string) => [...storage.keys()].some(k => k.startsWith(`tovcore:pending:${uid}:`));

type Query = {
  table: string; action: string; filters: Record<string, unknown>; values?: any;
  from: number; to: number; orders: string[]; maxUpdated?: string; ignoreDuplicates?: boolean;
};
function harness(options: { storage?: Map<string, string>; initial?: any; reactions?: any[]; playlists?: any[]; maxRows?: number; pastEnd416?: boolean } = {}) {
  const storage = options.storage ?? new Map<string, string>();
  if (options.initial) storage.set('tovcore:v1', JSON.stringify(options.initial));
  let storageFull = false;
  const localStorage = {
    get length() { return storage.size; }, key: (i: number) => [...storage.keys()][i] ?? null,
    getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => {
      if (storageFull) throw new DOMException('quota', 'QuotaExceededError');
      storage.set(k, v);
    },
    removeItem: (k: string) => storage.delete(k),
  };
  const authListeners: ((u: any, event: string) => void)[] = [];
  const window = new EventTarget();
  const notice = { textContent: '', classList: { add() {}, remove() {} } };
  const document = Object.assign(new EventTarget(), { hidden: false, getElementById: () => notice });
  const timers = new Map<number, () => void>();
  let nextTimer = 0, currentId: string | null = null;
  const rows = { reactions: copy(options.reactions ?? []), playlists: copy(options.playlists ?? []) };
  const requests: Query[] = [], events: string[] = [];
  let intercept: ((q: Query) => any) | undefined, signOutError: Error | undefined;
  let onDelete: ((uid: string) => Promise<void>) | undefined;
  const authChange = (id: string | null, event: string = id ? 'SIGNED_IN' : 'SIGNED_OUT') => {
    currentId = id;
    authListeners.forEach(fn => fn(id ? { id, email: id + '@example.test' } : null, event));
  };
  async function execute(q: Query) {
    requests.push(copy(q));
    const intercepted = intercept?.(q);
    if (intercepted !== undefined) return intercepted;
    if (q.table === 'tovcore_users') return { data: q.action === 'select' ? { user_id: q.filters.user_id } : null, error: null };
    const key = q.table === 'tovcore_reactions' ? 'reactions' : 'playlists';
    const matches = (row: any) => Object.entries(q.filters).every(([k, v]) => row[k] === v)
      && (!q.maxUpdated || row.updated_at <= q.maxUpdated);
    if (q.action === 'select') {
      const result = rows[key].filter(matches);
      if (options.pastEnd416 && q.from > 0 && q.from >= result.length) return { data: null, error: { code: 'PGRST103' } };
      return { data: copy(result.slice(q.from, Math.min(q.to + 1, q.from + (options.maxRows ?? Infinity)))), error: null };
    }
    events.push(q.action + ':' + q.table);
    if (q.action === 'delete') { rows[key] = rows[key].filter(r => !matches(r)); return { data: null, error: null }; }
    if (q.action === 'update') {
      const changed = rows[key].filter(matches);
      changed.forEach(r => Object.assign(r, copy(q.values)));
      return { data: changed.map(r => ({ id: r.id })), error: null };
    }
    const inserted = [];
    for (const value of Array.isArray(q.values) ? q.values : [q.values]) {
      const keys = key === 'reactions' ? ['user_id', 'song_id', 'kind'] : ['user_id', 'id'];
      const index = rows[key].findIndex(r => keys.every(k => r[k] === value[k]));
      if (index < 0) { rows[key].push(copy(value)); inserted.push(value); }
      else if (!q.ignoreDuplicates) { Object.assign(rows[key][index], copy(value)); inserted.push(value); }
    }
    return { data: inserted.map(r => ({ id: r.id })), error: null };
  }
  const sb = { from(table: string) {
    const q: Query = { table, action: 'select', filters: {}, from: 0, to: 999, orders: [] };
    const builder: any = {
      select() { return builder; }, eq(k: string, v: unknown) { q.filters[k] = v; return builder; },
      lte(k: string, v: string) { assert.equal(k, 'updated_at'); q.maxUpdated = v; return builder; },
      match(v: Record<string, unknown>) { Object.assign(q.filters, v); return builder; },
      order(k: string) { q.orders.push(k); return builder; }, range(from: number, to: number) { q.from = from; q.to = to; return builder; },
      maybeSingle() { return builder; },
      upsert(values: any, opts: any = {}) { q.action = 'upsert'; q.values = copy(values); q.ignoreDuplicates = opts.ignoreDuplicates; return builder; },
      update(values: any) { q.action = 'update'; q.values = copy(values); return builder; }, delete() { q.action = 'delete'; return builder; },
      then(yes: any, no: any) { return execute(q).then(yes, no); },
    };
    return builder;
  } };
  const lock = (uid: string, work: () => Promise<unknown>) => {
    const group = locks.get(storage) ?? new Map<string, Promise<unknown>>();
    locks.set(storage, group);
    const next = Promise.resolve(group.get(uid)).catch(() => {}).then(work);
    group.set(uid, next);
    return next;
  };
  const dependencies: Record<string, any> = {
    './auth': {
      getClient: async () => sb, getUser: () => currentId ? { id: currentId } : null,
      onAuthChange: (fn: (u: any, event: string) => void) => authListeners.push(fn), withAccountWriteLock: lock,
      accountFence: (uid: string) => storage.get('tovcore:write-fence:' + uid) ?? '',
      isAccountDeletionPending: (uid: string) => /^(delete|clean!):/.test(storage.get('tovcore:write-fence:' + uid) ?? ''),
      signOut: async (uid: string) => { if (uid !== currentId) return; events.push('signout'); if (signOutError) throw signOutError; authChange(null); },
      withAccountDeletion: (uid: string, verify: () => void, clean: () => Promise<void>) => lock(uid, async () => {
        verify();
        if (uid !== currentId) throw new Error('账号已改变');
        events.push('delete-account'); await onDelete?.(uid);
        rows.reactions = rows.reactions.filter(r => r.user_id !== uid); rows.playlists = rows.playlists.filter(r => r.user_id !== uid);
        await clean();
      }),
    },
    './i18n': { t: (zh: string) => zh }, './plan': { cleanPlan: (p: any) => p },
    './blocks': {}, './idbcache': {}, './recodb': { forgetAccountData: async () => {} }, '../lib/nickname': {},
  };
  function loadModule(code: string) {
    const exports: any = {};
    runInContext(code, createContext({ exports, require: (name: string) => {
      if (!(name in dependencies)) throw new Error('Unexpected dependency ' + name); return dependencies[name];
    }, console: { warn() {} }, structuredClone, crypto, performance, queueMicrotask, CustomEvent, window, document, localStorage,
    setTimeout: (fn: () => void) => { timers.set(++nextTimer, fn); return nextTimer; }, clearTimeout: (id: number) => timers.delete(id) }));
    return exports;
  }
  const store = loadModule(modules.store);
  let changeHook: ((c: any) => void) | undefined;
  dependencies['./store'] = { ...store, setSyncHook(fn: (c: any) => void, allowed: (owner: string | null) => boolean) {
    changeHook = fn; store.setSyncHook(fn, allowed);
  }};
  dependencies['./public'] = { ...loadModule(modules.public), newNickname: async () => 'Test name', askNameAfterSignup: async () => {} };
  const api = loadModule(modules.sync); api.startSync();
  return {
    api, store, storage, rows, requests, events, timers, notice, authChange, state: () => copy(store.rawState()),
    fullStorage: (v: boolean) => { storageFull = v; },
    intercept: (fn?: (q: Query) => any) => { intercept = fn; }, signOutError: (error: Error | undefined) => { signOutError = error; },
    beforeDelete: (fn: (uid: string) => Promise<void>) => { onDelete = fn; },
    mark(mark: string, song: string, on: boolean) { if (store.hasMark(mark, song) !== on) store.toggleMark(mark, song); },
    playlist(p: any) {
      store.replaceState({ playlists: [copy(p), ...store.rawState().playlists.filter((v: any) => v.id !== p.id)] });
      changeHook?.({ kind: 'playlist', p: copy(p) });
    },
    online: () => window.dispatchEvent(new Event('online')),
    runTimers: () => { const queued = [...timers.values()]; timers.clear(); queued.forEach(fn => fn()); },
  };
}
const reaction = (song: string, kind = 'favorite', user_id = 'A') => ({ user_id, song_id: song, kind, created_at: '2026-11-17T00:00:00Z' });
const playlist = (id: string, updated = 1000, user_id = 'A') => ({ user_id, id, name: 'List ' + id, song_ids: ['t01'], updated_at: new Date(updated).toISOString(), deleted_at: null });

test('edits after importing a playlist from a faster device advance its version and reach the cloud', async () => {
  const future = Date.now() + 120_000;
  const h = harness({ playlists: [playlist('future', future)] });
  h.authChange('A'); await tick();
  h.store.updatePlaylist('future', (p: any) => { p.name = 'Renamed'; p.songs.push('t02'); });
  h.runTimers(); await tick();
  const local = h.state().playlists.find((p: any) => p.id === 'future');
  const cloud = h.rows.playlists.find(p => p.id === 'future');
  assert.ok(local.updated > future);
  assert.equal(cloud.name, 'Renamed');
  assert.deepEqual(cloud.song_ids, ['t01', 't02']);
  assert.equal(Date.parse(cloud.updated_at), local.updated);
  assert.equal(hasPending(h.storage, 'A'), false);
});

test('deleting a playlist from a faster device writes a newer tombstone that survives a reload', async () => {
  const future = Date.now() + 120_000;
  const h = harness({ playlists: [playlist('future', future)] });
  h.authChange('A'); await tick();
  h.store.deletePlaylist('future'); h.runTimers(); await tick();
  const cloud = h.rows.playlists.find(p => p.id === 'future');
  assert.ok(Date.parse(cloud.deleted_at) > future);
  assert.equal(cloud.deleted_at, cloud.updated_at);
  assert.equal(hasPending(h.storage, 'A'), false);
  const reopened = harness({ storage: h.storage, playlists: h.rows.playlists });
  reopened.authChange('A'); await tick();
  assert.equal(reopened.store.playlists().length, 0);
});

test('sync fetches all 1001+ saved rows and playlists with deterministic pagination and an owner filter', async () => {
  const h = harness({ reactions: Array.from({ length: 1003 }, (_, i) => reaction('z' + i)), playlists: Array.from({ length: 1002 }, (_, i) => playlist('p' + i)) });
  h.authChange('A'); await tick();
  assert.equal(h.state().saved.length, 1003); assert.equal(h.state().playlists.length, 1002);
  for (const table of ['tovcore_reactions', 'tovcore_playlists']) {
    const pages = h.requests.filter(q => q.table === table && q.action === 'select');
    const total = table.endsWith('reactions') ? 1003 : 1002;
    assert.deepEqual(pages.map(q => [q.from, q.to]), [[0, 999], [1000, 1999], [total, total + 999]]);
    assert.ok(pages.every(q => q.filters.user_id === 'A' && q.orders.includes(table.endsWith('reactions') ? 'song_id' : 'id')));
  }
});

test('a lower server row cap advances by the returned count until an empty page or an explicit range-end response', async () => {
  for (const pastEnd416 of [false, true]) {
    const h = harness({ maxRows: 2, pastEnd416,
      reactions: Array.from({ length: 5 }, (_, i) => reaction('s' + i)),
      playlists: Array.from({ length: 4 }, (_, i) => playlist('p' + i)),
    });
    h.authChange('A'); await tick();
    assert.equal(h.state().saved.length, 5); assert.equal(h.state().playlists.length, 4);
    const offsets = (table: string) => h.requests.filter(q => q.action === 'select' && q.table === table).map(q => q.from);
    assert.deepEqual(offsets('tovcore_reactions'), [0, 2, 4, 5]);
    assert.deepEqual(offsets('tovcore_playlists'), [0, 2, 4]);
  }
});

test('offline favorite additions and removals survive reopen and replay before cloud state replaces local state', async () => {
  const storage = new Map([['tovcore:linked', 'A']]);
  const h = harness({ storage, reactions: [reaction('removed')] }); h.authChange('A'); await tick();
  h.intercept(q => q.table === 'tovcore_reactions' && q.action !== 'select' ? { error: new Error('offline') } : undefined);
  h.mark('saved', 'added', true); h.mark('saved', 'removed', false); await tick();
  assert.ok(hasPending(storage, 'A'));
  const reopened = harness({ storage, reactions: [reaction('removed')] }); reopened.authChange('A'); await tick();
  assert.deepEqual(reopened.state().saved, ['added']); assert.deepEqual(reopened.rows.reactions.map(r => r.song_id), ['added']);
  assert.equal(hasPending(storage, 'A'), false);
});

test('edits made while initial cloud reads are in flight remain visible and are uploaded', async () => {
  const gate = deferred();
  const h = harness({ storage: new Map([['tovcore:linked', 'A']]), reactions: [reaction('cloud')] });
  h.intercept(q => q.table === 'tovcore_playlists' && q.action === 'select' ? gate.promise : undefined);
  h.authChange('A'); await tick(); h.mark('saved', 'during-load', true);
  h.playlist({ id: 'local', name: 'Local', songs: ['t02'], updated: 2000 });
  h.intercept(); gate.resolve({ data: [], error: null }); await tick();
  assert.deepEqual(h.state().saved, ['during-load', 'cloud']); assert.equal(h.rows.playlists[0].id, 'local');
  assert.ok(h.rows.reactions.some(r => r.song_id === 'during-load'));
});

test('a suspended tab discards quota-only A receipts after another tab purges A, and retains the new account’s saved items', async () => {
  const h = harness({ storage: new Map([['tovcore:linked', 'A']]), reactions: [reaction('keep-B', 'favorite', 'B')] });
  h.authChange('A'); await tick();
  h.intercept(q => q.table === 'tovcore_reactions' && q.action !== 'select' ? { error: new Error('offline') } : undefined);
  h.fullStorage(true);
  h.mark('saved', 'old-A', true); await tick();
  assert.ok(h.state().saved.includes('old-A'));
  assert.equal(hasPending(h.storage, 'A'), false);
  // The other tab finished A's deletion while this document was suspended.
  h.storage.delete('tovcore:v1'); h.storage.delete('tovcore:linked');
  h.storage.set('tovcore:write-fence:A', 'purged:other-tab');
  h.fullStorage(false); h.intercept();
  h.authChange('B'); await tick(); assert.deepEqual(h.state().saved, ['keep-B']);
  h.authChange('A'); await tick(); h.online(); await tick();
  assert.deepEqual(h.state().saved, []);
  assert.deepEqual(h.rows.reactions, [reaction('keep-B', 'favorite', 'B')]);
});

test('late responses for the old account cannot populate or upload into a different account', async () => {
  const gate = deferred();
  const h = harness({ storage: new Map([['tovcore:linked', 'A']]), initial: { ...empty(), saved: ['private-A'] }, reactions: [reaction('private-A'), reaction('private-B', 'favorite', 'B')] });
  h.intercept(q => q.table === 'tovcore_reactions' && q.action === 'select' && q.filters.user_id === 'A' ? gate.promise : undefined);
  h.authChange('A'); await tick(); h.authChange('B'); await tick(); assert.deepEqual(h.state().saved, ['private-B']);
  gate.resolve({ data: [reaction('late-A')], error: null }); await tick(); assert.deepEqual(h.state().saved, ['private-B']);
  assert.ok(!h.requests.some(q => q.action === 'upsert' && q.values?.user_id === 'B' && q.values?.song_id?.includes('-A')));
  assert.equal(h.storage.get('tovcore:linked'), 'B');
});

test('quick toggles serialize writes and a late acknowledgement does not discard the newer toggle', async () => {
  const h = harness(); h.authChange('A'); await tick(); const gate = deferred();
  h.intercept(q => q.table === 'tovcore_reactions' && q.action === 'upsert' ? gate.promise : undefined);
  h.mark('saved', 't01', true); await tick(); h.mark('saved', 't01', false); await tick();
  assert.equal(h.requests.filter(q => q.table === 'tovcore_reactions' && q.action === 'delete').length, 0);
  gate.resolve({ error: null }); await tick(); assert.equal(h.requests.at(-1)?.action, 'delete');
  assert.equal(hasPending(h.storage, 'A'), false); assert.deepEqual(h.state().saved, []);
});

test('a newer cloud playlist deletion wins over an older pending local edit', async () => {
  const old = { kind: 'playlist', p: { id: 'p1', name: 'Old', songs: ['t02'], updated: 1000 } };
  const h = harness({ storage: new Map([['tovcore:linked', 'A'], ['tovcore:pending:A:0001:first', JSON.stringify(old)]]), initial: { ...empty(), playlists: [old.p] }, playlists: [{ ...playlist('p1', 2000), deleted_at: new Date(2000).toISOString() }] });
  h.authChange('A'); await tick(); assert.equal(h.state().playlists[0].deleted, 2000);
  assert.ok(!h.requests.some(q => q.table === 'tovcore_playlists' && q.action === 'upsert')); assert.equal(hasPending(h.storage, 'A'), false);
});

test('sign out saves pending playlists before clearing and keeps local data when writes or logout fail', async () => {
  const h = harness(); h.authChange('A'); await tick(); h.playlist({ id: 'p1', name: 'New', songs: ['t01'], updated: 2000 });
  assert.equal(h.timers.size, 1); await h.api.signOutAndClear();
  assert.deepEqual(h.events.slice(-2), ['upsert:tovcore_playlists', 'signout']); assert.deepEqual(h.state(), empty()); assert.equal(h.timers.size, 0);
  const failed = harness(); failed.authChange('A'); await tick();
  failed.intercept(q => q.table === 'tovcore_reactions' && q.action !== 'select' ? { error: new Error('offline') } : undefined);
  failed.mark('saved', 'private', true); await tick(); await assert.rejects(failed.api.signOutAndClear(), /没同步/);
  assert.deepEqual(failed.state().saved, ['private']); assert.ok(!failed.events.includes('signout'));
  failed.intercept(); failed.signOutError(new Error('logout unavailable'));
  await assert.rejects(failed.api.signOutAndClear(), /logout unavailable/); await tick(); assert.deepEqual(failed.state().saved, ['private']);
});

test('account deletion cancels debounced writes, waits for in-flight writes, and prevents late reads restoring data', async () => {
  const h = harness(); h.authChange('A'); await tick(); const writeGate = deferred();
  h.intercept(q => q.table === 'tovcore_reactions' && q.action === 'upsert' ? writeGate.promise : undefined);
  h.mark('saved', 't01', true); await tick(); h.playlist({ id: 'p1', name: 'Must not reappear', songs: ['t01'], updated: 2000 });
  const deletion = h.api.deleteAccountAndClear(); await tick(); assert.ok(!h.events.includes('delete-account'));
  writeGate.resolve({ error: null }); await deletion; h.runTimers(); await tick();
  assert.deepEqual(h.state(), empty()); assert.deepEqual(h.events.slice(-2), ['delete-account', 'signout']);
  assert.ok(!h.requests.some(q => q.table === 'tovcore_playlists' && q.action === 'upsert'));
  const late = harness(), readGate = deferred();
  late.intercept(q => q.table === 'tovcore_reactions' && q.action === 'select' ? readGate.promise : undefined);
  late.authChange('A'); await tick(); await late.api.deleteAccountAndClear();
  readGate.resolve({ data: [reaction('private')], error: null }); await tick(); assert.deepEqual(late.state(), empty());
  assert.equal(late.storage.get('tovcore:linked'), undefined);
});

test('reconnect retries failed writes without requiring a page reload', async () => {
  const h = harness(); h.authChange('A'); await tick();
  h.intercept(q => q.table === 'tovcore_reactions' && q.action !== 'select' ? { error: new Error('offline') } : undefined);
  h.mark('liked', 't01', true); await tick(); h.intercept(); h.online(); await tick();
  assert.ok(h.rows.reactions.some(r => r.song_id === 't01' && r.kind === 'like')); assert.equal(hasPending(h.storage, 'A'), false);
});

test('two offline tabs preserve both accounts’ pending receipts and only upload the signed-in owner’s changes', async () => {
  const storage = new Map([['tovcore:linked', 'A']]);
  const first = harness({ storage }), second = harness({ storage });
  const offline = (q: Query) => q.table === 'tovcore_reactions' && q.action !== 'select' ? { error: new Error('offline') } : undefined;
  first.intercept(offline); second.intercept(offline);
  first.authChange('A'); second.authChange('A'); await tick();
  first.mark('saved', 'first', true); second.mark('saved', 'second', true); await tick();
  assert.equal([...storage.keys()].filter(k => k.startsWith('tovcore:pending:A:')).length, 2);
  first.authChange(null); assert.deepEqual(first.state(), empty());
  first.authChange('B'); await tick();
  first.mark('liked', 'B-only', true); await tick();
  assert.deepEqual(first.state().saved, []); assert.ok(hasPending(storage, 'A')); assert.ok(hasPending(storage, 'B'));
  const reopened = harness({ storage }); reopened.authChange('A'); await tick();
  assert.deepEqual(new Set(reopened.state().saved), new Set(['first', 'second']));
  assert.deepEqual(reopened.rows.reactions.map(r => r.user_id), ['A', 'A']);
  assert.ok(!hasPending(storage, 'A')); assert.ok(hasPending(storage, 'B'));
});

test('a second-page read failure preserves the complete local state until reconnect', async () => {
  const old = { id: 'draft', name: 'offline', songs: ['one'], updated: 1000 };
  const h = harness({ storage: new Map([['tovcore:linked', 'A']]), initial: { ...empty(), saved: ['local'], playlists: [old] },
    reactions: Array.from({ length: 1003 }, (_, i) => reaction('cloud-' + i)) });
  h.intercept(q => q.table === 'tovcore_reactions' && q.from === 1000 ? { error: new Error('second page offline') } : undefined);
  h.authChange('A'); await tick();
  assert.deepEqual(h.state().saved, ['local']); assert.deepEqual(h.state().playlists, [old]);
  h.mark('saved', 'offline-add', true);
  h.intercept(); h.online(); await tick();
  assert.equal(h.state().saved.length, 1004); assert.ok(h.state().saved.includes('offline-add')); assert.equal(h.rows.playlists[0].id, 'draft');
});

test('a cloud deletion after the initial load cannot be overwritten by a late local playlist write', async () => {
  const h = harness({ playlists: [playlist('same', 1000)] }); h.authChange('A'); await tick();
  const deletion = { ...playlist('same', 3000), deleted_at: new Date(3000).toISOString() };
  h.rows.playlists[0] = deletion;
  h.playlist({ id: 'same', name: 'queued before deletion', songs: ['stale'], updated: 2000 });
  h.runTimers(); await tick();
  assert.deepEqual(h.rows.playlists, [deletion]); assert.equal(h.state().playlists[0].deleted, 3000);
  assert.ok(!hasPending(h.storage, 'A'));
});

test('oversized legacy drafts survive sign out, offline reopen and unrelated sync, then upload after shrinking', async () => {
  const songs = Array.from({ length: 501 }, (_, i) => 'song-' + i);
  const draft = { id: 'big', name: 'old list', songs, updated: 2000, code: 'stale-code', published: 1000 };
  const h = harness({ storage: new Map([['tovcore:linked', 'A']]), initial: { ...empty(), playlists: [draft] }, playlists: [playlist('big', 1000)] });
  h.authChange('A'); await tick(); assert.deepEqual(h.state().playlists[0].songs, songs);
  assert.equal(h.state().playlists[0].code, undefined); assert.ok(hasPending(h.storage, 'A'));
  h.mark('liked', 'separate', true); await tick(); assert.equal(h.rows.reactions[0].song_id, 'separate');
  assert.deepEqual(h.rows.playlists[0].song_ids, ['t01']);
  await h.api.signOutAndClear(); assert.deepEqual(h.state(), empty());
  const reopened = harness({ storage: h.storage, playlists: h.rows.playlists });
  reopened.intercept(q => q.action === 'select' ? { error: new Error('offline') } : undefined);
  reopened.authChange('A'); await tick();
  assert.deepEqual(reopened.state().playlists[0].songs, songs);
  reopened.store.toggleInPlaylist('big', 'song-500'); reopened.intercept(); reopened.online(); await tick();
  assert.deepEqual(reopened.rows.playlists[0].song_ids, songs.slice(0, 500)); assert.ok(!hasPending(h.storage, 'A'));
});

test('guest creation preserves its return value and the 500-song limit reports the actual count across single and bulk edits', async () => {
  const h = harness(); h.authChange(null, 'INITIAL_SESSION');
  const songs = Array.from({ length: 503 }, (_, i) => 'song-' + i);
  const p = h.store.createPlaylist(' Guest ', songs); await tick();
  assert.equal(p.name, 'Guest'); assert.equal(p.songs.length, 500); assert.equal(h.state().playlists[0].id, p.id);
  assert.match(h.notice.textContent, /3 首未加入/);
  h.store.toggleInPlaylist(p.id, 'new'); await tick();
  assert.equal(h.store.getPlaylist(p.id).songs.length, 500); assert.match(h.notice.textContent, /1 首未加入/);
  h.store.toggleInPlaylist(p.id, 'song-499');
  assert.equal(h.store.addToPlaylist(p.id, ['song-0', 'A', 'A', 'B', 'C']), 1); await tick();
  assert.equal(h.store.getPlaylist(p.id).songs.at(-1), 'A'); assert.match(h.notice.textContent, /2 首未加入/);
  assert.equal(h.storage.get('tovcore:linked'), undefined);
});

test('account switching while deletion waits for a pending upload cannot delete or sign out the new user', async () => {
  const h = harness({ reactions: [reaction('belongs-to-B', 'favorite', 'B')] }), write = deferred();
  h.authChange('A'); await tick();
  h.intercept(q => q.table === 'tovcore_reactions' && q.action === 'upsert' ? write.promise : undefined);
  h.mark('liked', 'A-pending', true); await tick();
  const deleting = h.api.deleteAccountAndClear();
  h.authChange('B'); await tick();
  const rejected = assert.rejects(deleting, /账号已改变/);
  write.resolve({ error: null }); await rejected; await tick();
  assert.deepEqual(h.state().saved, ['belongs-to-B']); assert.ok(!h.events.includes('delete-account')); assert.ok(!h.events.includes('signout'));
  assert.ok(hasPending(h.storage, 'A'));
});

test('a deletion already submitted for A can finish after B signs in without signing B out or clearing B’s rows', async () => {
  const h = harness({ reactions: [reaction('A-data'), reaction('B-data', 'favorite', 'B')] }), response = deferred();
  h.authChange('A'); await tick(); h.beforeDelete(() => response.promise);
  const deleting = h.api.deleteAccountAndClear(); await tick(); assert.ok(h.events.includes('delete-account'));
  h.authChange('B'); await tick(); response.resolve(undefined); await deleting;
  assert.deepEqual(h.rows.reactions.map(r => r.song_id), ['B-data']); assert.deepEqual(h.state().saved, ['B-data']);
  assert.equal(h.storage.get('tovcore:linked'), 'B'); assert.ok(!h.events.includes('signout'));
});

test('the signed-in identity is verified before sending the deletion request and before logging out', async () => {
  const api: any = {}, calls: RequestInit[] = [];
  let id = 'B', signOuts = 0;
  const disk = new Map<string, string>();
  const sdk = { auth: {
    getSession: async () => ({ data: { session: id ? { user: { id }, access_token: 'test-token-' + id } : null } }),
    signOut: async () => { signOuts++; id = ''; return { error: new Error('remote revocation failed after local session ended') }; },
  } };
  runInContext(modules.auth, createContext({ exports: api, require: (name: string) => name === './i18n'
    ? { t: (zh: string) => zh } : {},
    crypto, localStorage: { getItem: (k: string) => disk.get(k), setItem: (k: string, v: string) => disk.set(k, v) },
    fetch: async (_url: string, init: RequestInit) => { calls.push(init); return { ok: true, json: async () => ({ ok: true }) }; },
  }));
  api.__setTestBridge({ client: sdk });
  await assert.rejects(api.withAccountDeletion('A', () => {}, async () => {}), /账号已改变/); await api.signOut('A');
  assert.equal(calls.length, 0); assert.equal(signOuts, 0);
  id = 'A'; await api.withAccountDeletion('A', () => {}, async () => {});
  assert.equal((calls[0].headers as Record<string, string>).authorization, 'Bearer test-token-A');
  await api.signOut('A'); assert.equal(signOuts, 1);
});

test('oversized plan and private uploaded audio playlists stay local without blocking sync or sign-out', async () => {
  const h = harness();
  h.authChange('user-1');
  await tick();

  // 1. 含私传音频的选歌单：不自动推送到公开云端歌单表
  h.playlist({
    id: 'pl-priv', name: '小组自传', songs: ['u:abc1234567'], updated: 200,
    plan: {
      theme: '', text: '', slots: {}, kind: 'set',
      ext: { 'u:abc1234567': { t: '小组伴奏', u: 'https://dl.tovcore.com/user-audio/11111111-2222-3333-4444-555555555555/abc123def456.mp3', k: 'upload' } },
    },
  });
  // 2. plan 体积超过 16KB 的旧草稿（~16.8KB）：不推送、不阻塞
  h.playlist({
    id: 'pl-big', name: '超大草稿', songs: ['u:big1234567'], updated: 210,
    plan: {
      theme: '', text: '', slots: {},
      ext: { 'u:big1234567': { t: '超长歌词', u: 'https://cdn.example.org/big.mp3', lyr: '赞美主'.repeat(1850), k: 'audio' } },
    },
  });
  // 3. 正常歌单：必须正常同步上云，不被前两张阻塞
  h.playlist({ id: 'pl-ok', name: '正常歌单', songs: ['101'], updated: 220 });

  for (const fn of [...h.timers.values()]) fn();
  await tick();

  const cloudIds = h.rows.playlists.map((r: any) => r.id);
  assert.deepEqual(cloudIds, ['pl-ok']);

  // 退出登录必须顺利完成，不得被 localOnly 歌单死锁
  await h.api.signOutAndClear();
  assert.ok(h.events.includes('signout'));
});
