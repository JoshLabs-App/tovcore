import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import ts from 'typescript';
import { MemStore, newEvent } from '../src/lib/reco.ts';

const transpile = (text: string) => ts.transpileModule(text, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const compile = (name: string) => transpile(readFileSync(new URL('../src/scripts/' + name + '.ts', import.meta.url), 'utf8'));
const pageScript = (name: string) => transpile(readFileSync(new URL('../src/pages/originals/' + name + '.astro', import.meta.url), 'utf8').match(/<script>([\s\S]*?)<\/script>/)![1]);
const uploadScript = pageScript('upload'), originalsListScript = pageScript('index');
const source = { auth: compile('auth'), originals: compile('originals'), sync: compile('sync'), feedback: compile('feedback'), reco: compile('reco') };
const turn = () => new Promise<void>(r => setImmediate(r));
function gate() { let release!: () => void; const wait = new Promise<void>(r => { release = r; }); return { wait, release }; }
const file = { name: 'recording.mp3', type: 'audio/mpeg' };
const input = { title: 'song', credits: 'owner', lang: 'en', lyrics: 'lyrics', chords: null, note: null, score_paths: [], audio_path: null, declared: true };
type Event = { kind: string; token?: string; path?: string; rpc?: any };
async function setup(storage = new Map<string, string>(), locks?: LockManager) {
  let sdkId: string | null = 'A', listen: (kind: string, session: any) => void = () => {};
  let hook: (e: Event) => Promise<void> | void = () => {};
  let beforeSession: (() => Promise<void>) | undefined;
  let reply = 'ok', cleanupFails = false;
  const session = () => sdkId ? { user: { id: sdkId }, access_token: 'token-' + sdkId } : null;
  const events: Event[] = [], files = new Set<string>();
  const profiles: string[] = [];
  const emit = async (e: Event) => { events.push(e); await hook(e); };
  let feedbackError: any = null;
  let saveReply: ((row: any) => any) | undefined;
  let mineReply: (token?: string) => any = () => ({ data: [], error: null });
  function query(table: string, action = 'select', args?: unknown) {
    let token: string | undefined;
    let values: any;
    const q: any = {
      headers: new Headers(),
      select: () => q, eq: () => q, order: () => q, range: () => q, single: () => q, maybeSingle: () => q,
      insert: (row: any) => { action = 'insert'; values = row; return q; }, update: (row: any) => { action = 'update'; values = row; return q; },
      upsert: () => { action = 'upsert'; return q; }, delete: () => { action = 'delete'; return q; },
      setHeader: (key: string, value: string) => { q.headers.set(key, value); if (key === 'Authorization') token = value; return q; },
      then: (yes: any, no: any) => Promise.resolve().then(async () => {
        if (table.startsWith('tovcore_fixture_')) {
          await emit({ kind: table, token, rpc: args });
          return { data: [], error: null };
        }
        if (table === 'tovcore_feedback_submit') {
          await emit({ kind: 'feedback', token, rpc: args });
          return { error: feedbackError, data: feedbackError ? null : { id: 7, points: 1, total: 1 } };
        }
        if (table === 'tovcore_originals' || table === 'tovcore_report_original') {
          if (action === 'select') return mineReply(token);
          await emit({ kind: action, token: token ?? ('Bearer token-' + sdkId) });
          const row = { code: 'abc123', audio_path: values?.audio_path ?? null, score_paths: values?.score_paths ?? [] };
          return values && saveReply ? saveReply(row) : { status: 200, error: null, data: row };
        }
        if (table === 'tovcore_original') return { error: null, data: [{ ...input, code: 'abc123', mine: true,
          audio_path: 'originals/A/old.mp3', score_paths: ['originals/A/sheet.pdf'] }] };
        if (table === 'tovcore_users' && action !== 'select') profiles.push(sdkId!);
        return { error: null, data: table === 'tovcore_users' ? { user_id: sdkId } : [] };
      }).then(yes, no),
    };
    return q;
  }
  const sdk = { auth: {
    onAuthStateChange: (cb: typeof listen) => { listen = cb; },
    getSession: async () => { await beforeSession?.(); return { data: { session: session() }, error: null }; },
    signOut: async () => { sdkId = null; listen('SIGNED_OUT', null); return { error: null }; },
  }, from: (table: string) => query(table), rpc: (name: string, args: unknown) => query(name, 'report', args) };
  let fileIndex = 0, maxFenceSize = Infinity;
  const localStorage = {
    get length() { return storage.size; }, key: (i: number) => [...storage.keys()][i] ?? null,
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (k.startsWith('tovcore:write-fence:') && v.length > maxFenceSize) throw new DOMException('quota', 'QuotaExceededError');
      storage.set(k, v);
    }, removeItem: (k: string) => storage.delete(k),
  };
  const network = async (url: string, init: any) => {
    const token = new Headers(init.headers).get('authorization')!;
    if (url === '/api/delete-account') {
      await emit({ kind: 'purge', token });
      if (reply === '401') return { ok: false, status: 401, json: async () => ({ error: 'login required' }) };
      for (const path of files) if (path.startsWith('originals/' + token.slice('Bearer token-'.length) + '/')) files.delete(path);
      if (reply === 'lost') throw new TypeError('Lost response after commit');
      if (reply === 'invalid') return { ok: true, status: 200, json: async () => ({}) };
      if (reply === '502') return { ok: false, status: 502, json: async () => ({ error: 'RPC' }) };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.includes('/api/db/')) {
      assert.ok(!new Headers(init.headers).has('X-TovCore-Request-Owner'), 'local scope stays inside the client');
      await emit({ kind: 'rest', path: url }); return { ok: true };
    }
    if (init.method === 'POST') {
      const path = 'originals/' + token.slice('Bearer token-'.length) + '/' + (++fileIndex) + '.mp3';
      await emit({ kind: 'upload', token, path }); files.add(path);
      return { ok: true, json: async () => ({ path }) };
    }
    const path = new URL(url, 'https://site.test').searchParams.get('path')!;
    await emit({ kind: 'remove', token, path }); files.delete(path); return { ok: true };
  };
  class Control {
    handlers: Record<string, Function> = {};
    files: File[] = []; value = ''; checked = true; hidden = false; disabled = false; textContent = ''; href = ''; innerHTML = '';
    elements = { namedItem: (_name: string) => ({ value: '' }) };
    children: Control[] = []; insertAdjacentHTML() {}
    reset() {}
    addEventListener(name: string, fn: Function) { this.handlers[name] = fn; }
    fire(name: string) { return this.handlers[name]({ preventDefault() {} }); }
    append() {} replaceChildren() { this.innerHTML = ''; }
    getContext() { return { fillRect() {}, drawImage() {} }; }
    toBlob(cb: (v: Blob) => void) { cb(new Blob(['jpeg'], { type: 'image/jpeg' })); }
  }
  const window = new EventTarget(), document = Object.assign(new EventTarget(), { hidden: false, createElement: () => new Control() });
  const empty = { playlists: [] };
  const dep: any = { './recodb': { forgetAccountData: async () => { if (cleanupFails) throw new Error('IDB blocked'); } },
    './i18n': { t: (_zh: string, en: string) => en }, './plan': {},
    './store': { MARKS: [], rawState: () => empty, stateOwner: () => sdkId, onMark() {}, setSyncHook() {}, replaceState() {}, reloadStoredAccount() {}, forgetStoredAccount(uid: string) {
      if (storage.get('tovcore:linked') === uid) storage.delete('tovcore:linked');
    }, toast() {} }, './public': {},
    './posts': { postUrl: () => '/post/7', postError: () => 'Feedback failed' }, 'astro:transitions/client': { navigate: async () => {} } };
  const load = (code: string, globals: Record<string, unknown> = {}) => {
    const exports: any = {};
    runInContext(code, createContext({ exports, require: (name: string) => dep[name], crypto, performance, File, Blob, URL, Headers, Request, atob, CustomEvent, navigator: { locks },
      createImageBitmap: async () => ({ width: 10, height: 10, close() {} }),
      fetch: network, localStorage, window, document, setTimeout, clearTimeout, console: { warn() {} }, ...globals }));
    return exports;
  };
  const auth = dep['./auth'] = load(source.auth);
  auth.__setTestBridge({ client: sdk });
  const guardedFetch: typeof fetch = auth.accountFetch;
  await auth.getClient();
  auth.startAuth(); await turn();
  const sync = load(source.sync), originals = dep['./originals'] = load(source.originals); sync.startSync();
  const sign = (id: string) => { sdkId = id; listen('SIGNED_IN', session()); };
  sign('A'); await turn();
  function originalsPage() {
    const controls = new Map<string, Control>();
    const get = (id: string) => { if (!controls.has(id)) controls.set(id, new Control()); return controls.get(id)!; };
    dep['../../scripts/auth'] = auth; dep['../../scripts/originals'] = originals;
    dep['../../scripts/i18n'] = { ...dep['./i18n'], h: dep['./i18n'].t };
    dep['../../scripts/page'] = { onPage: (_p: string, fn: Function) => fn(null, new AbortController().signal) };
    dep['../../scripts/lyrics'] = { esc: (s: string) => s };
    return get;
  }
  return { auth, sync, originals, events, files, storage, sign, profiles,
    rest: (uid: string, requestHeaders?: Headers) => {
      const headers = new Headers(requestHeaders);
      headers.set('Authorization', 'Bearer test.' + btoa(JSON.stringify({ sub: uid })) + '.fixture');
      return guardedFetch('https://tovcore.com/api/db/rpc/tovcore_fixture', { method: 'POST', headers });
    },
    loadReco() {
      const snapshot = () => ({ seasons: new Map() });
      const db = { adoptAnonymous: async () => {}, pendingCount: async () => 1 };
      Object.assign(dep['./recodb'], { recoStore: async () => db, forgetStaleMemory: async () => {} });
      dep['../../../data/taxonomy.json'] = { themes: [] };
      dep['../lib/reco'] = {
        emptySnapshot: snapshot, Engine: { snapshot }, Sync: { async run(_db: unknown, uid: string, call: Function) {
          await call('tovcore_fixture_first', { uid });
          await call('tovcore_fixture_second', { uid });
          return 123;
        } },
      };
      return load(source.reco);
    },
    online: () => window.dispatchEvent(new globalThis.Event('online')),
    saveReply(fn: (row: any) => any) { saveReply = fn; },
    mineReply(fn: typeof mineReply) { mineReply = fn; },
    uploadsList() {
      const get = originalsPage();
      load(originalsListScript, { document: { getElementById: get }, location: { hash: '#mine' } });
      return get;
    },
    uploadPage(navigate: (url: string) => Promise<void> = async () => {}, search = '') {
      const get = originalsPage();
      get('review-result').hidden = true;
      get('audio').files = [new File(['audio'], 'music.mp3')];
      get('scores').files = [new File(['score'], 'sheet.pdf')];
      dep['astro:transitions/client'] = { navigate };
      load(uploadScript, { document: { getElementById: get }, location: { search }, URLSearchParams,
        FormData: class { entries() { return Object.entries({ ...input, lyrics: 'These song lyrics are long enough to publish' }); } },
      });
      return { get, submit: () => get('f').fire('submit') };
    },
    feedback() {
      const find = new Map<string, Control>();
      const control = (id: string) => { if (!find.has(id)) find.set(id, new Control()); return find.get(id)!; };
      const page = Object.assign(new Control(), { querySelector: control });
      dep['./page'] = { onPage: (_s: string, fn: Function) => fn(page, new AbortController().signal) };
      load(source.feedback);
      control('#fb-text').value = 'Feedback from the user';
      return { add: async () => {
        control('#fb-files').files = [new File(['fixture'], 'screenshot.png', { type: 'image/png' })];
        control('#fb-files').fire('change'); await turn();
      }, submit: () => control('form').fire('submit'), result: (e: any) => { feedbackError = e; } };
    },
    sdkOnly: (id: string) => { sdkId = id; }, onRequest: (fn: typeof hook) => { hook = fn; },
    beforeSession: (fn?: () => Promise<void>) => { beforeSession = fn; },
    failDelete: () => { reply = '401'; }, reply: (v: string) => { reply = v; }, cleanupFails: (v: boolean) => { cleanupFails = v; }, maxFence: (size: number) => { maxFenceSize = size; } };
}

test('account deletion waits for an original upload and rejects new original writes until purge completes without Web Locks', async () => {
  const h = await setup(), upload = gate(), entered = gate(), purge = gate(), purging = gate();
  h.onRequest(e => {
    if (e.kind === 'upload') { entered.release(); return upload.wait; }
    if (e.kind === 'purge') { purging.release(); return purge.wait; }
  });
  const pending = h.originals.uploadOriginalFile('audio', file, h.auth.accountWriteOwner());
  await entered.wait;
  const deleting = h.sync.deleteAccountAndClear();
  await assert.rejects(h.originals.uploadFile('score', file), /deletion is in progress/);
  await assert.rejects(h.originals.deleteFile('originals/A/old.pdf'), /deletion is in progress/);
  await assert.rejects(h.originals.saveOriginal(input), /deletion is in progress/);
  assert.deepEqual(h.events.map(e => e.kind), ['upload']);
  upload.release(); const receipt = await pending; await purging.wait;
  await assert.rejects(h.originals.reportOriginal('abc123', true), /deletion is in progress/);
  purge.release(); await deleting; await receipt.discard();
  assert.deepEqual(h.events.map(e => e.kind), ['upload', 'purge']); assert.equal(h.files.size, 0);
});

test('multipart upload, save, report and rollback retain the initiating identity across account switches', async () => {
  const h = await setup(), a = h.auth.accountWriteOwner(), first = await h.originals.uploadOriginalFile('audio', file, a);
  h.sdkOnly('B'); // Auth callback has not yet caught up with the SDK session.
  await assert.rejects(h.originals.saveOriginal(input, undefined, a), /account changed/);
  await assert.rejects(h.originals.deleteOriginal({ code: 'abc123', audio_path: first.path, score_paths: [] }, a), /account changed/);
  await assert.rejects(h.originals.reportOriginal('abc123', true, '', a), /account changed/);
  h.sign('B'); await turn();
  await assert.rejects(h.originals.uploadOriginalFile('score', file, a), /account changed/);
  await assert.rejects(h.originals.saveOriginal(input, undefined, a), /account changed/);
  await first.discard();
  assert.deepEqual(h.events.map(e => [e.kind, e.token]), [['upload', 'Bearer token-A'], ['remove', 'Bearer token-A']]);
  assert.equal(h.events[1].path, first.path); assert.equal(h.files.size, 0);
  await h.originals.reportOriginal('abc123', true);
  assert.equal(h.events.at(-1)?.token, 'Bearer token-B');
  h.sign('A');
  await assert.rejects(h.originals.saveOriginal(input, undefined, a), /account changed/);
});

test('queued original writes are rechecked on lock grant; deleteOriginal holds one lock for its row and all files', async () => {
  const h = await setup(), busy = gate(), entered = gate(), a = h.auth.accountWriteOwner();
  const held = h.auth.withAccountWriteLock('A', async () => { entered.release(); await busy.wait; });
  await entered.wait;
  const queued = assert.rejects(h.originals.saveOriginal(input, undefined, a), /account changed/);
  h.sign('B'); busy.release(); await held; await queued;
  const written = await h.originals.saveOriginal(input), b = h.auth.accountWriteOwner();
  const row = gate(), deleting = gate();
  h.onRequest(e => { if (e.kind === 'delete') { deleting.release(); return row.wait; } });
  const removed = h.originals.deleteOriginal({ code: written, audio_path: 'originals/B/audio', score_paths: ['originals/B/sheet'] }, b);
  await deleting.wait; h.sign('A'); row.release(); await removed;
  assert.deepEqual(h.events.map(e => [e.kind, e.token]), [
    ['insert', 'Bearer token-B'], ['delete', 'Bearer token-B'], ['remove', 'Bearer token-B'], ['remove', 'Bearer token-B'],
  ]);
});

test('failed purge unfreezes writes and rollback under a quota that permits no growth of the active fence', async () => {
  const h = await setup(), a = h.auth.accountWriteOwner(), receipt = await h.originals.uploadOriginalFile('audio', file, a);
  h.failDelete(); h.onRequest(e => {
    if (e.kind === 'purge') h.maxFence(h.storage.get('tovcore:write-fence:A')!.length);
  });
  await assert.rejects(h.sync.deleteAccountAndClear(), /delete/);
  assert.match(h.storage.get('tovcore:write-fence:A')!, /^done:/);
  const fresh = h.auth.accountWriteOwner(); await h.originals.saveOriginal(input, undefined, fresh);
  await receipt.discard(); assert.equal(h.files.size, 0);
});

test('an edit completing after an account switch cleans only replaced paths with the original token', async () => {
  const h = await setup(), entered = gate(), response = gate();
  h.onRequest(e => { if (e.kind === 'update') { entered.release(); return response.wait; } });
  h.saveReply(row => ({ status: 200, error: null, data: { ...row, score_paths: ['originals/A/still-linked.pdf'] } }));
  const saved = h.originals.saveOriginal({ ...input, audio_path: 'originals/A/kept.mp3' }, 'abc123', h.auth.accountWriteOwner(),
    ['originals/A/old.pdf', 'originals/A/kept.mp3', 'originals/A/still-linked.pdf', 'originals/B/unrelated.pdf', 'originals/A/old.pdf']);
  await entered.wait; h.sign('B'); response.release(); await saved;
  assert.deepEqual(h.events.filter(e => e.kind === 'remove'), [{ kind: 'remove', path: 'originals/A/old.pdf', token: 'Bearer token-A' }]);
});

test('unconfirmed inserts keep every referenced file and the form cannot issue a second insert', async () => {
  const replies = [
    () => { throw new TypeError('response lost after commit'); },
    () => ({ status: 0, error: { code: '', message: 'Failed to fetch' }, data: null }),
    () => ({ status: 502, error: { code: '23514', message: 'gateway' }, data: null }),
    () => ({ status: 400, error: { code: 'ERROR', message: 'unknown response' }, data: null }),
    () => ({ status: 406, error: { code: 'PGRST116', message: 'representation' }, data: null }),
    () => ({ status: 503, error: null, data: { code: 'abc123', audio_path: null, score_paths: [] } }),
    () => ({ status: 200, error: null, data: { code: 'invalid' } }),
    () => undefined,
  ];
  for (const reply of replies) {
    const h = await setup(), page = h.uploadPage();
    let saved: any;
    h.saveReply(row => { saved = row; return reply(); });
    await page.submit();
    assert.deepEqual([...h.files].sort(), [saved.audio_path, ...saved.score_paths].sort());
    assert.match(page.get('msg').textContent, /not confirmed/);
    assert.equal(page.get('review-result').href, '/originals#mine');
    assert.equal(page.get('review-result').hidden, false); assert.equal(page.get('send').disabled, true);
    await page.submit();
    assert.deepEqual(h.events.map(e => e.kind), ['upload', 'upload', 'insert']);
  }
});

test('explicit rejection and failed multipart upload clear only this attempt and allow another submission', async () => {
  for (const failure of ['database', 'second file']) {
    const h = await setup(), page = h.uploadPage();
    h.files.add('originals/A/pre-existing');
    if (failure === 'database') h.saveReply(() => ({ status: 400, error: { code: '23514', message: 'lyrics rejected' }, data: null }));
    else h.onRequest(e => { if (e.kind === 'upload' && e.path?.endsWith('2.mp3')) throw new Error('upload failed'); });
    await page.submit();
    assert.deepEqual([...h.files], ['originals/A/pre-existing']);
    assert.equal(h.events.filter(e => e.kind === 'insert').length, failure === 'database' ? 1 : 0);
    assert.equal(page.get('send').disabled, false); assert.equal(page.get('review-result').hidden, true);
    h.saveReply(row => ({ status: 201, error: null, data: row })); h.onRequest(() => {});
    await page.submit();
    assert.equal(h.files.size, 3);
    assert.equal(h.events.at(-1)?.kind, 'insert');
  }
});

test('unknown edits retain both sets of attachments and point to the existing song for verification', async () => {
  const h = await setup(), page = h.uploadPage(undefined, '?c=abc123');
  h.files.add('originals/A/old.mp3'); h.files.add('originals/A/sheet.pdf');
  h.saveReply(row => ({ status: 200, error: null, data: { ...row, code: 'xyz789' } }));
  await turn(); await page.submit();
  assert.equal(h.files.size, 4); assert.deepEqual(h.events.map(e => e.kind), ['upload', 'upload', 'update']);
  assert.equal(page.get('review-result').href, '/o/abc123'); assert.equal(page.get('send').disabled, true);
});

test('navigation failure after confirmed publication retains attachments and links to the saved song', async () => {
  let committed = false;
  const locks = { request: async (name: string, _options: unknown, work: Function) => {
    const value = await work();
    if (committed && name === 'tovcore:account-write:A') throw new Error('lock cleanup failed after commit');
    return value;
  } } as LockManager;
  const h = await setup(new Map(), locks), page = h.uploadPage(async () => { throw new Error('navigation failed'); });
  h.saveReply(row => { committed = true; return { status: 201, error: null, data: row }; });
  await page.submit(); await page.submit();
  assert.equal(h.files.size, 2); assert.deepEqual(h.events.map(e => e.kind), ['upload', 'upload', 'insert']);
  assert.equal(page.get('review-result').href, '/o/abc123'); assert.equal(page.get('msg').textContent, 'Your song was saved.');
});

test('My uploads distinguishes a failed lookup from an empty result and discards a delayed response after switching accounts', async () => {
  const h = await setup(), wait = gate(), entered = gate();
  h.mineReply(async token => {
    if (token === 'Bearer token-A') { entered.release(); await wait.wait; return { data: [{ code: 'abc123', title: 'A_private' }], error: null }; }
    return { data: null, error: { message: 'unavailable' } };
  });
  const get = h.uploadsList(); await entered.wait;
  h.sign('B'); await turn(); wait.release(); await turn();
  assert.equal(get('mine').hidden, false);
  assert.match(get('mine-list').innerHTML, /Could not verify your uploads/); assert.doesNotMatch(get('mine-list').innerHTML, /A_private/);
  h.mineReply(() => ({ data: [], error: null })); h.sign('A'); await turn();
  assert.match(get('mine-list').innerHTML, /This account has no uploads/);
});

test('feedback discards its own screenshots after a pre-submit account switch or a definite database rejection', async () => {
  const h = await setup(), page = h.feedback(), entered = gate(), response = gate();
  await page.add();
  h.onRequest(e => { if (e.kind === 'upload') { entered.release(); return response.wait; } });
  const attempt = page.submit(); await entered.wait; h.sign('B'); response.release(); await attempt;
  assert.deepEqual(h.events.map(e => [e.kind, e.token]), [['upload', 'Bearer token-A'], ['remove', 'Bearer token-A']]);
  assert.equal(h.files.size, 0);
  page.result({ code: '23514', message: 'Rejected' }); await page.submit();
  assert.deepEqual(h.events.slice(-3).map(e => [e.kind, e.token]), [['upload', 'Bearer token-B'], ['feedback', 'Bearer token-B'], ['remove', 'Bearer token-B']]);
  assert.equal(h.files.size, 0);
});

test('ambiguous feedback keeps its screenshot and request ID; only the original account retries the same post', async () => {
  const h = await setup(), page = h.feedback(); await page.add();
  page.result({ code: '', message: 'response lost' }); await page.submit(); assert.equal(h.files.size, 1);
  h.sign('B'); await page.submit(); assert.deepEqual(h.events.map(e => e.kind), ['upload', 'feedback']);
  h.sign('A'); page.result(null); await page.submit();
  assert.deepEqual(h.events.map(e => e.kind), ['upload', 'feedback', 'feedback']);
  assert.deepEqual(h.events[1], h.events[2]); assert.equal(h.files.size, 1);
});

test('a lost reply blocks sync, profile recreation, uploads and all authenticated RPC writes across tabs and reopening', async () => {
  const disk = new Map<string, string>();
  const first = await setup(disk), oldTab = await setup(disk);
  await first.originals.uploadOriginalFile('audio', file, first.auth.accountWriteOwner());
  first.reply('lost');
  await assert.rejects(first.sync.deleteAccountAndClear(), /deletion is in progress/);
  assert.equal(first.files.size, 0, 'server already committed');
  const stamp = disk.get('tovcore:write-fence:A');
  assert.match(stamp!, /^delete:/);
  const reopened = await setup(disk);
  for (const tab of [first, oldTab, reopened]) {
    const count = tab.profiles.length;
    tab.online(); await turn();
    await assert.rejects(tab.originals.saveOriginal(input), /deletion is in progress/);
    await assert.rejects(tab.rest('A'), /deletion is in progress/);
    assert.equal(tab.profiles.length, count);
    assert.ok(!tab.events.some(e => e.kind === 'rest'));
  }
  assert.equal(reopened.profiles.length, 0);
  reopened.reply('401');
  await assert.rejects(reopened.sync.deleteAccountAndClear(), /Sign in again/);
  assert.equal(disk.get('tovcore:write-fence:A'), stamp, '401 can only speak for the latest attempt');
  await reopened.sync.signOutAndClear(); reopened.sign('B'); await turn();
  await reopened.rest('B'); await reopened.originals.saveOriginal(input);
  assert.equal(reopened.events.at(-1)?.token, 'Bearer token-B');
  disk.set('tovcore:account:B', 'B private data'); disk.set('tovcore:pending:B:1', 'B queue');
  disk.set('tovcore:account:A', 'A private data'); disk.set('tovcore:pending:A:1', 'A queue');
  reopened.sign('A'); await turn(); reopened.reply('ok'); reopened.maxFence(stamp!.length);
  await reopened.sync.deleteAccountAndClear();
  assert.match(disk.get('tovcore:write-fence:A')!, /^purged:/);
  assert.equal(disk.get('tovcore:account:A'), undefined); assert.equal(disk.get('tovcore:pending:A:1'), undefined);
  assert.equal(disk.get('tovcore:account:B'), 'B private data'); assert.equal(disk.get('tovcore:pending:B:1'), 'B queue');
  await assert.rejects(oldTab.rest('A'), /deletion is in progress/);
  oldTab.online(); await turn(); assert.equal(oldTab.profiles.length, 1);
});

test('an unusable initial intent prevents the destructive request; partial or malformed responses stay pending', async () => {
  const full = await setup(); full.maxFence(0);
  await assert.rejects(full.sync.deleteAccountAndClear(), /Allow site storage/);
  assert.ok(!full.events.some(e => e.kind === 'purge')); assert.ok(!full.auth.isAccountDeletionPending('A'));
  for (const reply of ['502', 'invalid']) {
    const tab = await setup(); tab.reply(reply);
    await assert.rejects(tab.sync.deleteAccountAndClear(), /deletion is in progress/);
    assert.ok(tab.auth.isAccountDeletionPending('A'));
  }
});

test('an outstanding confirmation for A cannot delete or sign out a later login to A', async () => {
  const tab = await setup(), entered = gate(), release = gate();
  const busy = tab.auth.withAccountWriteLock('A', async () => { entered.release(); await release.wait; });
  await entered.wait;
  const deleting = tab.sync.deleteAccountAndClear();
  tab.sign('B'); tab.sign('A'); release.release(); await busy;
  await assert.rejects(deleting, /account changed/);
  assert.ok(!tab.events.some(e => e.kind === 'purge'));
  assert.equal(tab.auth.getUser().id, 'A');

  const checking = gate(), resume = gate();
  tab.storage.set('tovcore:write-fence:A', 'delete:pending');
  tab.beforeSession(async () => { checking.release(); await resume.wait; });
  const signingOut = tab.sync.signOutAndClear();
  await checking.wait; tab.sign('B'); tab.sign('A'); resume.release();
  await signingOut;
  assert.equal(tab.auth.getUser().id, 'A');
  assert.equal(tab.storage.get('tovcore:linked'), 'A');
  assert.equal(tab.storage.get('tovcore:write-fence:A'), 'delete:pending');
});

test('a queued table write and RPC cannot borrow a different account token or a new login of the same account', async () => {
  const tab = await setup();
  const pendingClient = tab.auth.getClient();
  tab.sign('B');
  const stale = await pendingClient;
  const table = stale.from('tovcore_reactions').insert({ user_id: 'A' });
  const rpc = stale.rpc('tovcore_fixture_first', { uid: 'A' });
  await assert.rejects(tab.rest('B', table.headers), /account changed/);
  await assert.rejects(tab.rest('B', rpc.headers), /account changed/);
  tab.sign('A');
  await assert.rejects(tab.rest('A', rpc.headers), /account changed/);
  assert.ok(!tab.events.some(e => e.kind === 'rest'));
  const fresh = await tab.auth.getClient();
  await tab.rest('A', fresh.rpc('tovcore_fixture_first', { uid: 'A' }).headers);
  assert.equal(tab.events.filter(e => e.kind === 'rest').length, 1);
});

test('the zero-SDK Cloudflare client rejects A→B while resolving a token for table mutations and RPC, and strips the local marker before fetch', async () => {
  const api: any = {}, sent: Headers[] = [];
  let uid = 'A';
  let waitForToken: (() => Promise<void>) | undefined;
  const token = () => 'e30.' + btoa(JSON.stringify({ sub: uid, exp: Math.floor(Date.now() / 1000) + 3600 })) + '.fixture';
  const storageMap = new Map<string, string>();
  const deps: any = { './i18n': { t: (_: string, en: string) => en } };
  runInContext(source.auth, createContext({
    exports: api,
    require: (n: string) => deps[n],
    Headers, Request, URL, atob, btoa,
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => storageMap.set(k, v),
      removeItem: (k: string) => storageMap.delete(k),
    },
    fetch: async (_url: string, init: RequestInit) => {
      sent.push(new Headers(init.headers));
      return new Response('{"data":[],"error":null}', { headers: { 'Content-Type': 'application/json' } });
    },
  }));
  const sign = async (id: string) => {
    uid = id;
    const client = await api.getClient();
    await client.auth.setSession({ access_token: token(), refresh_token: 'rt-' + id, expires_at: Date.now() + 3600_000, user: { id } });
  };
  api.startAuth(); await turn();
  for (const build of [(sb: any) => sb.from('tovcore_reactions').insert({ user_id: 'A' }), (sb: any) => sb.rpc('tovcore_fixture_first', { uid: 'A' })]) {
    await sign('A');
    const started = gate(), resume = gate(), client = await api.getClient();
    waitForToken = async () => { started.release(); await resume.wait; };
    api.__setTestBridge({ beforeSession: async () => { await waitForToken?.(); } });
    const writing = Promise.resolve(build(client).throwOnError());
    await started.wait;
    api.__setTestBridge({ beforeSession: null });
    await sign('B');
    resume.release();
    await assert.rejects(writing, /account changed/);
    waitForToken = undefined;
  }
  assert.equal(sent.length, 0);
  const b = await api.getClient();
  await b.from('tovcore_reactions').insert({ user_id: 'B' }).throwOnError();
  await b.rpc('tovcore_fixture_first', { uid: 'B' }).throwOnError();
  await b.from('tovcore_songs').select().throwOnError();
  assert.equal(sent.length, 3);
  assert.ok(sent.every(headers => !headers.has('X-TovCore-Request-Owner') && headers.get('authorization') === 'Bearer ' + token()));
});

test('recommendation sync stops after an account switch, resumes with B, and performs no write when A reopens pending', async () => {
  const tab = await setup(), entered = gate(), resume = gate(), bDone = gate();
  tab.onRequest(e => {
    if (e.kind === 'tovcore_fixture_first' && e.rpc.uid === 'A') { entered.release(); return resume.wait; }
    if (e.kind === 'tovcore_fixture_second' && e.rpc.uid === 'B') bDone.release();
  });
  tab.loadReco(); await entered.wait;
  tab.sign('B'); resume.release(); await bDone.wait;
  assert.deepEqual(tab.events.filter(e => e.kind.startsWith('tovcore_fixture_')).map(e => [e.kind, e.rpc.uid, e.token]), [
    ['tovcore_fixture_first', 'A', 'Bearer token-A'], ['tovcore_fixture_first', 'B', 'Bearer token-B'], ['tovcore_fixture_second', 'B', 'Bearer token-B'],
  ]);
  const disk = new Map([['tovcore:write-fence:A', 'delete:1:oldtab']]), reopened = await setup(disk);
  const reco = reopened.loadReco(); reco.maybeSync(); reco.kickSync(); await reco.radioAdjusted({}, 'song1'); await turn();
  assert.equal(reopened.events.length, 0);
  assert.equal(disk.get('tovcore:write-fence:A'), 'delete:1:oldtab');
  await assert.rejects(reco.setSeasonTag('song1', 'ADVENT'), /deletion is in progress/);
});

test('an old recommendation memory store drops only the deleted user’s unsent events once per confirmed purge', async () => {
  const api: any = {};
  runInContext(compile('recodb'), createContext({ exports: api, require: () => ({ MemStore }), console: { warn() {} } }));
  const db = await api.recoStore();
  const add = (owner: string, eventId: string) => db.addEvent(newEvent({ eventId, owner, sessionId: 'session', type: 'PLAY', songId: 'song1', occurredAt: 1 }));
  await add('A', 'old'); await add('B', 'keep');
  await api.forgetStaleMemory('A', 'purged:other-tab');
  assert.equal(await db.pendingCount('A'), 0); assert.equal(await db.pendingCount('B'), 1);
  await add('A', 'new'); await api.forgetStaleMemory('A', 'purged:other-tab');
  assert.equal(await db.pendingCount('A'), 1);
});

test('confirmed deletion retains its hold until persisted local cleanup succeeds and retries cleanup without another HTTP request', async () => {
  const tab = await setup(); tab.cleanupFails(true);
  await assert.rejects(tab.sync.deleteAccountAndClear(), /IDB blocked/);
  assert.match(tab.storage.get('tovcore:write-fence:A')!, /^clean!:/);
  const reopened = await setup(tab.storage);
  assert.equal(reopened.profiles.length, 0);
  assert.throws(() => reopened.auth.accountWriteOwner(), /deletion is in progress/);
  await reopened.sync.deleteAccountAndClear();
  assert.equal(reopened.events.filter(e => e.kind === 'purge').length, 0);
  assert.match(tab.storage.get('tovcore:write-fence:A')!, /^purged:/);
});

test('the deletion on one tab drains an independent authenticated write on another and keeps B available', async () => {
  const queued = new Map<string, Promise<unknown>>();
  const locks = { request(name: string, _options: unknown, work: () => Promise<unknown>) {
    const task = (queued.get(name) ?? Promise.resolve()).catch(() => {}).then(work); queued.set(name, task); return task;
  } } as LockManager;
  const disk = new Map<string, string>(), first = await setup(disk, locks), other = await setup(disk, locks);
  const busy = gate(), entered = gate(), purging = gate(), reply = gate();
  other.onRequest(e => { if (e.kind === 'rest') { entered.release(); return busy.wait; } });
  first.onRequest(e => { if (e.kind === 'purge') { purging.release(); return reply.wait; } });
  const active = other.rest('A'); await entered.wait;
  const deletion = first.sync.deleteAccountAndClear(); await turn();
  assert.ok(!first.events.some(e => e.kind === 'purge'));
  busy.release(); await active; await purging.wait;
  await assert.rejects(other.rest('A'), /deletion is in progress/);
  other.sign('B'); await other.rest('B');
  reply.release(); await deletion;
  assert.equal(disk.get('tovcore:linked'), 'B');
});
