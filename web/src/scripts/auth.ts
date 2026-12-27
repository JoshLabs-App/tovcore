// 账号与云端数据库客户端（纯 Cloudflare D1 + Workers 零依赖适配器）：
// - 只留邮箱登录（JOSHUA 2026-12-01）：/api/auth/request-code → 邮件确认 + 三选一配对轮询 /verify-code，6 位码兜底
// - ES256 短期 JWT（1h）+ 90 天刷新会话（单飞刷新锁 + 跨标签页同步）
// - 严格保留 AccountWriteOwner / accountFence / withAccountDeletion 并发防串号锁

import { loginDeviceId } from '../lib/email-login';
import { t } from './i18n';

import type { AuthChangeEvent, AuthUser, AuthSession, DbError, DbResult, DbQueryBuilder, DbClient } from './auth/types';
export type { AuthChangeEvent, AuthUser, User, AuthSession, DbError, DbResult, DbQueryBuilder, DbClient } from './auth/types';

const SESSION_KEY = 'tovcore:auth-session:v2';
const OWNER_HEADER = 'X-TovCore-Request-Owner';

let currentSession: AuthSession | null = null;
let testClientOverride: DbClient | null = null;
let testBeforeSession: (() => Promise<void>) | null = null;
let refreshInFlight: Promise<AuthSession | null> | null = null;
const authListeners: Array<(event: AuthChangeEvent, session: AuthSession | null) => void> = [];

let user: AuthUser | null = null;
let generation = 0;
let sessionFence = '';
let started = false;
let booting = false;
type AuthHandler = (u: AuthUser | null, event: AuthChangeEvent) => void;
const handlers: AuthHandler[] = [];

export const getUser = () => user;

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const pad = '='.repeat((4 - (part.length % 4)) % 4);
    const json = atob((part + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function loadStoredSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (parsed && typeof parsed.access_token === 'string' && parsed.user?.id) {
      return parsed;
    }
  } catch {}
  return null;
}
function saveStoredSession(session: AuthSession | null): void {
  currentSession = session;
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  } catch {}
}
function emitSession(event: AuthChangeEvent, session: AuthSession | null): void {
  for (const cb of [...authListeners]) {
    try { cb(event, session); } catch {}
  }
}
async function ensureFreshSession(): Promise<AuthSession | null> {
  if (testBeforeSession) await testBeforeSession();
  if (!currentSession) currentSession = loadStoredSession();
  if (!currentSession) return null;

  let expiresAt = currentSession.expires_at ?? 0;
  if (!expiresAt) {
    const p = decodeJwtPayload(currentSession.access_token);
    if (typeof p?.exp === 'number') expiresAt = p.exp * 1000;
  }
  if (!expiresAt || expiresAt - Date.now() > 120_000) {
    return currentSession;
  }
  if (!currentSession.refresh_token) return currentSession;

  if (!refreshInFlight) {
    const rt = currentSession.refresh_token;
    refreshInFlight = (async () => {
      try {
        const res = await fetch('/api/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: rt }),
        });
        if (res.status === 401) {
          saveStoredSession(null);
          emitSession('SIGNED_OUT', null);
          return null;
        }
        if (!res.ok) return currentSession;
        const data = (await res.json()) as Partial<AuthSession> & { ok?: boolean };
        if (data.access_token && data.user?.id) {
          const next: AuthSession = {
            access_token: data.access_token,
            refresh_token: data.refresh_token || rt,
            expires_at: data.expires_at,
            user: data.user,
          };
          saveStoredSession(next);
          emitSession('TOKEN_REFRESHED', next);
          return next;
        }
        return currentSession;
      } catch {
        return currentSession;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}
// ── Cross-tab locks & Account Write Fence (identical concurrency invariants) ──
function idbLock<T>(name: string, work: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = (version?: number) => {
      let req: IDBOpenDBRequest;
      try { req = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version); }
      catch (e) { reject(e); return; }
      let acquired = false;
      req.onupgradeneeded = () => { acquired = true; };
      req.onerror = () => { if (req.error?.name === 'VersionError') open(); else reject(req.error); };
      req.onsuccess = () => {
        const db = req.result;
        if (!acquired) { const next = db.version + 1; db.close(); open(next); return; }
        Promise.resolve().then(work).finally(() => db.close()).then(resolve, reject);
      };
    };
    open();
  });
}
const localWrites = new Map<string, Promise<unknown>>();
function withLock<T>(name: string, work: () => Promise<T>, shared = false): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(name, { mode: shared ? 'shared' : 'exclusive' }, work);
  }
  const previous = localWrites.get(name) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(() => typeof indexedDB !== 'undefined' ? idbLock(name, work) : work());
  localWrites.set(name, run);
  return run.finally(() => { if (localWrites.get(name) === run) localWrites.delete(name); });
}
export function withAccountWriteLock<T>(uid: string, work: () => Promise<T>): Promise<T> {
  return withLock('tovcore:account-write:' + uid, work);
}
const deleting = new Set<string>(), fences = new Map<string, string>();
const fenceKey = (uid: string) => 'tovcore:write-fence:' + uid;
const changed = () => new Error(t('登录账号已改变，请重新确认', 'Your signed-in account changed. Please confirm again.'));
const closing = () => new Error(t('账号删除尚未完成，请在账号菜单继续删除', 'Account deletion is in progress. Open your account menu to finish deletion.'));

export function accountFence(uid: string) {
  try {
    const value = localStorage.getItem(fenceKey(uid)) ?? '';
    fences.set(uid, value);
    return value;
  } catch { return fences.get(uid) ?? ''; }
}
function setFence(uid: string, value: string) {
  try { localStorage.setItem(fenceKey(uid), value); }
  catch { throw new Error(t('无法保存删除进度，请允许网站存储并重试', 'Could not save deletion progress. Allow site storage and retry.')); }
  fences.set(uid, value);
}
const pendingFence = (value: string) => value.startsWith('delete:') || value.startsWith('clean!:');
export function isAccountDeletionPending(uid: string) { return deleting.has(uid) || pendingFence(accountFence(uid)); }
function checkFence(uid: string, stamp: string) {
  if (deleting.has(uid) || pendingFence(stamp) || accountFence(uid) !== stamp ||
      (user?.id === uid && stamp.startsWith('purged:') && sessionFence !== stamp)) throw closing();
}
export type AccountWriteOwner = { readonly uid: string; readonly generation: number; readonly fence: string };
export function accountWriteOwner(): AccountWriteOwner {
  if (!user) throw new Error(t('请先登录', 'Please sign in first'));
  const uid = user.id, stamp = accountFence(uid);
  checkFence(uid, stamp);
  return { uid, generation, fence: stamp };
}
export function checkOwner(owner: AccountWriteOwner) {
  if (user?.id !== owner.uid || generation !== owner.generation) throw changed();
  checkFence(owner.uid, owner.fence);
}

function requestOwner() {
  return started ? JSON.stringify([generation, user?.id ?? '', user ? accountFence(user.id) : '']) : '';
}

export async function accountFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = typeof Request !== 'undefined' && input instanceof Request ? input : undefined;
  const urlStr = String(request?.url ?? input);
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
  if (!urlStr.includes('/api/db/')) return fetch(input, init);
  const headers = new Headers(init?.headers ?? request?.headers);
  const origin = headers.get(OWNER_HEADER);
  headers.delete(OWNER_HEADER);
  const outbound = { ...init, headers };
  if (method === 'GET' || method === 'HEAD') return fetch(input, outbound);
  const token = headers.get('Authorization')?.replace(/^Bearer /i, '');
  if (!token) {
    if (origin && (user || origin !== requestOwner())) throw changed();
    return fetch(input, outbound);
  }
  const payload = decodeJwtPayload(token);
  const uid = payload?.sub;
  if (typeof uid !== 'string' || !uid || (started && user?.id !== uid)) throw changed();
  const requestGeneration = generation;
  const stamp = accountFence(uid);
  checkFence(uid, stamp);
  if (origin && origin !== requestOwner()) throw changed();
  return withLock('tovcore:account-request:' + uid, async () => {
    if (started && (user?.id !== uid || requestGeneration !== generation)) throw changed();
    checkFence(uid, stamp);
    return fetch(input, outbound);
  }, true);
}

// ── Zero-SDK Structured Query Builder (/api/db/table & /api/db/rpc) ──────────
function createTableBuilder(table: string, initialOwner: string): DbQueryBuilder<any> {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (initialOwner) headers.set(OWNER_HEADER, initialOwner);

  const state: {
    op: 'select' | 'insert' | 'upsert' | 'update' | 'delete';
    select?: string;
    values?: object | Array<object>;
    onConflict?: string;
    ignoreDuplicates?: boolean;
    filters: Array<{ op: 'eq' | 'lte'; col: string; val: unknown }>;
    order: Array<{ col: string; ascending: boolean }>;
    range?: [number, number];
    limit?: number;
    single?: boolean;
    maybeSingle?: boolean;
    shouldThrow?: boolean;
  } = { op: 'select', filters: [], order: [] };

  let execP: Promise<DbResult<any>> | null = null;
  const run = (): Promise<DbResult<any>> => {
    if (execP) return execP;
    execP = (async () => {
      const reqHeaders = new Headers(headers);
      if (!reqHeaders.has('Authorization')) {
        const sess = await ensureFreshSession();
        if (sess?.access_token) reqHeaders.set('Authorization', `Bearer ${sess.access_token}`);
      }
      const res = await accountFetch(`/api/db/table/${encodeURIComponent(table)}`, {
        method: 'POST',
        headers: reqHeaders,
        body: JSON.stringify({
          op: state.op,
          select: state.select,
          values: state.values,
          onConflict: state.onConflict,
          ignoreDuplicates: state.ignoreDuplicates,
          filters: state.filters,
          order: state.order.length ? state.order : undefined,
          range: state.range,
          limit: state.limit,
          single: state.single,
          maybeSingle: state.maybeSingle,
        }),
      });
      const json = (await res.json().catch(() => ({ data: null, error: { message: `HTTP ${res.status}`, code: String(res.status) } }))) as DbResult<any>;
      if (!res.ok && !json.error) {
        json.error = { message: `HTTP ${res.status}`, code: String(res.status), status: res.status };
      }
      if (state.shouldThrow && json.error) throw new Error(json.error.message);
      const err = json.error ? { ...json.error, code: json.error.code ?? String(json.error.status ?? res.status) } : null; return { data: json.data ?? null, error: err, status: res.status };
    })();
    return execP;
  };

  const builder: DbQueryBuilder<any> = {
    headers,
    select(cols = '*') { state.select = cols; return builder; },
    insert(values) { state.op = 'insert'; state.values = values; return builder; },
    upsert(values, opts) {
      state.op = 'upsert';
      state.values = values;
      state.onConflict = opts?.onConflict;
      state.ignoreDuplicates = opts?.ignoreDuplicates;
      return builder;
    },
    update(values) { state.op = 'update'; state.values = values; return builder; },
    delete() { state.op = 'delete'; return builder; },
    eq(col, val) { state.filters.push({ op: 'eq', col, val }); return builder; },
    lte(col, val) { state.filters.push({ op: 'lte', col, val }); return builder; },
    match(obj) {
      for (const [k, v] of Object.entries(obj)) state.filters.push({ op: 'eq', col: k, val: v });
      return builder;
    },
    order(col, opts) { state.order.push({ col, ascending: opts?.ascending !== false }); return builder; },
    range(from, to) { state.range = [from, to]; return builder; },
    limit(n) { state.limit = n; return builder; },
    single() { state.single = true; return builder; },
    maybeSingle() { state.maybeSingle = true; return builder; },
    setHeader(key, value) { headers.set(key, value); return builder; },
    throwOnError() { state.shouldThrow = true; return builder; },
    then(onfulfilled, onrejected) { return run().then(onfulfilled, onrejected); },
  };
  return builder;
}

function createRpcBuilder(fn: string, args: Record<string, unknown> = {}, initialOwner: string): DbQueryBuilder<any> {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (initialOwner) headers.set(OWNER_HEADER, initialOwner);
  let range: [number, number] | undefined;
  let shouldThrow = false;
  let execP: Promise<DbResult<any>> | null = null;

  const run = (): Promise<DbResult<any>> => {
    if (execP) return execP;
    execP = (async () => {
      const reqHeaders = new Headers(headers);
      if (!reqHeaders.has('Authorization')) {
        const sess = await ensureFreshSession();
        if (sess?.access_token) reqHeaders.set('Authorization', `Bearer ${sess.access_token}`);
      }
      const res = await accountFetch(`/api/db/rpc/${encodeURIComponent(fn)}`, {
        method: 'POST',
        headers: reqHeaders,
        body: JSON.stringify({ args, ...(range ? { range } : {}) }),
      });
      const json = (await res.json().catch(() => ({ data: null, error: { message: `HTTP ${res.status}`, code: String(res.status) } }))) as DbResult<any>;
      if (!res.ok && !json.error) {
        json.error = { message: `HTTP ${res.status}`, code: String(res.status), status: res.status };
      }
      if (shouldThrow && json.error) throw new Error(json.error.message);
      const err = json.error ? { ...json.error, code: json.error.code ?? String(json.error.status ?? res.status) } : null; return { data: json.data ?? null, error: err, status: res.status };
    })();
    return execP;
  };

  const builder: DbQueryBuilder<any> = {
    headers,
    select() { return builder; },
    insert() { return builder; },
    upsert() { return builder; },
    update() { return builder; },
    delete() { return builder; },
    eq() { return builder; },
    lte() { return builder; },
    match() { return builder; },
    order() { return builder; },
    range(from, to) { range = [from, to]; return builder; },
    limit(n) { range = [0, Math.max(0, n - 1)]; return builder; },
    single() { return builder; },
    maybeSingle() { return builder; },
    setHeader(key, value) { headers.set(key, value); return builder; },
    throwOnError() { shouldThrow = true; return builder; },
    then(onfulfilled, onrejected) { return run().then(onfulfilled, onrejected); },
  };
  return builder;
}

const baseClient: DbClient = {
  from(table: string) {
    return createTableBuilder(table, requestOwner());
  },
  rpc(fn: string, args?: Record<string, unknown>) {
    return createRpcBuilder(fn, args ?? {}, requestOwner());
  },
  functions: {
    async invoke(name: string, opts?: { body?: unknown; headers?: Record<string, string> }): Promise<DbResult<any>> {
      const headers = new Headers(opts?.headers);
      headers.set('Content-Type', 'application/json');
      if (!headers.has('Authorization')) {
        const sess = await ensureFreshSession();
        if (sess?.access_token) headers.set('Authorization', `Bearer ${sess.access_token}`);
      }
      const endpoint = name === 'tv-login' ? '/api/tv-login' : `/api/${encodeURIComponent(name)}`;
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(opts?.body ?? {}),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) return { data: null, error: { message: (data as any)?.error || `HTTP ${res.status}`, code: String(res.status), status: res.status }, status: res.status };
        return { data, error: null, status: res.status };
      } catch (err) {
        return { data: null, error: { message: (err as Error).message, code: "NETWORK_ERROR" }, status: 0 };
      }
    },
  },
  auth: {
    async getSession() {
      const session = await ensureFreshSession();
      return { data: { session }, error: null };
    },
    async setSession(input) {
      let nextUser = input.user;
      if (!nextUser) {
        const payload = decodeJwtPayload(input.access_token);
        const uid = typeof payload?.sub === 'string' ? payload.sub : '';
        const email = typeof payload?.email === 'string' ? payload.email : '';
        if (!uid) return { data: { session: null }, error: { message: 'invalid_token', code: 'INVALID_TOKEN' } };
        nextUser = { id: uid, email, user_metadata: { name: email.split('@')[0] || '' } };
      }
      const next: AuthSession = {
        access_token: input.access_token,
        refresh_token: input.refresh_token,
        expires_at: input.expires_at,
        user: nextUser,
      };
      saveStoredSession(next);
      emitSession('SIGNED_IN', next);
      return { data: { session: next }, error: null };
    },
    async signOut() {
      const old = currentSession;
      saveStoredSession(null);
      emitSession('SIGNED_OUT', null);
      if (old?.access_token || old?.refresh_token) {
        try {
          await fetch('/api/auth/signout', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(old.access_token ? { Authorization: `Bearer ${old.access_token}` } : {}),
            },
            body: JSON.stringify({
              refresh_token: old.refresh_token || '',
              ...(old.passport_token ? { passport_token: old.passport_token } : {}),
            }),
          });
        } catch {}
        try {
          await fetch('https://sync.askbible.me/v1/auth/logout', {
            method: 'POST',
            credentials: 'include',
            headers: old.passport_token ? { Authorization: `Bearer ${old.passport_token}` } : {},
          });
        } catch {}
      }
      return { error: null };
    },
    onAuthStateChange(cb) {
      authListeners.push(cb);
      return {
        data: {
          subscription: {
            unsubscribe() {
              const i = authListeners.indexOf(cb);
              if (i >= 0) authListeners.splice(i, 1);
            },
          },
        },
      };
    },
  },
};

export function __setTestBridge(b?: { client?: DbClient | null; beforeSession?: (() => Promise<void>) | null }) {
  testClientOverride = b?.client ?? null;
  testBeforeSession = b?.beforeSession ?? null;
}
export function getClient(): Promise<DbClient> {
  if (testClientOverride) {
    const owner = requestOwner();
    const c = testClientOverride;
    return Promise.resolve(Object.assign(Object.create(c) as DbClient, {
      from(table: string) {
        const q = c.from(table);
        q.headers.set(OWNER_HEADER, owner || requestOwner());
        return q;
      },
      rpc(fn: string, args?: Record<string, unknown>) {
        return c.rpc(fn, args).setHeader(OWNER_HEADER, owner || requestOwner());
      },
    }));
  }
  const owner = requestOwner();
  const scoped: DbClient = {
    ...baseClient,
    from(table: string) {
      return createTableBuilder(table, owner || requestOwner());
    },
    rpc(fn: string, args?: Record<string, unknown>) {
      return createRpcBuilder(fn, args ?? {}, owner || requestOwner());
    },
  };
  return Promise.resolve(scoped);
}

export function withLocalAccountWrite<T>(owner: AccountWriteOwner, work: () => Promise<T>): Promise<T> {
  checkOwner(owner);
  return withLock('tovcore:account-request:' + owner.uid, async () => { checkOwner(owner); return work(); }, true);
}

export function withOwnerWrite<T>(owner: AccountWriteOwner, work: (sb: DbClient, token: string) => Promise<T>): Promise<T> {
  checkOwner(owner);
  return withAccountWriteLock(owner.uid, async () => {
    checkOwner(owner);
    const sb = await getClient();
    const { data, error } = await sb.auth.getSession();
    checkOwner(owner);
    if (error) throw new Error(error.message);
    if (!data.session?.access_token || data.session.user.id !== owner.uid) throw changed();
    return work(sb, data.session.access_token);
  });
}

export function accountPurgedSince(owner: AccountWriteOwner) {
  const now = accountFence(owner.uid);
  return now !== owner.fence && now.startsWith('purged:');
}

class DeleteRejected extends Error {}

export async function withAccountDeletion(uid: string, verify: () => void, cleanLocal: () => Promise<void>) {
  if (deleting.has(uid)) throw closing();
  const observed = accountFence(uid);
  deleting.add(uid);
  try {
    await withAccountWriteLock(uid, () => withLock('tovcore:account-request:' + uid, async () => {
      const prior = accountFence(uid);
      if (prior !== observed && prior.startsWith('purged:')) return;
      verify();
      const suffix = pendingFence(prior) ? prior.slice(7) : crypto.getRandomValues(new Uint32Array(4)).join('-');
      if (!prior.startsWith('clean!:')) {
        let dispatched = false;
        try {
          await deleteAccount(uid, () => {
            verify();
            setFence(uid, 'delete:' + suffix);
            dispatched = true;
          });
        } catch (e) {
          if (dispatched && !pendingFence(prior) && e instanceof DeleteRejected) setFence(uid, 'done:' + suffix);
          throw e;
        }
        setFence(uid, 'clean!:' + suffix);
      }
      await cleanLocal();
      setFence(uid, 'purged:' + suffix);
    }));
  } finally { deleting.delete(uid); }
}

export function onAuthChange(fn: AuthHandler, signal?: AbortSignal) {
  handlers.push(fn);
  signal?.addEventListener('abort', () => { const k = handlers.indexOf(fn); if (k >= 0) handlers.splice(k, 1); });
  if (started) fn(user, 'INITIAL_SESSION');
}

function applyAuthState(event: AuthChangeEvent, session: AuthSession | null) {
  const next = session?.user ?? null;
  if (started && next?.id === user?.id && event !== 'SIGNED_OUT') return;
  generation++;
  started = true;
  user = next;
  sessionFence = user ? accountFence(user.id) : '';
  handlers.forEach((fn) => fn(user, event));
}

async function syncPassportWebSso(): Promise<void> {
  if (typeof window === 'undefined' || !window.location || testClientOverride) return;
  const PASSPORT = 'https://sync.askbible.me';
  let ticket = '';
  let sawNone = false;
  try {
    const hp = new URLSearchParams((location.hash || '').replace(/^#/, ''));
    const ht = hp.get('sso') || '';
    if (ht) {
      hp.delete('sso');
      const nh = hp.toString();
      history.replaceState(null, '', `${location.pathname}${location.search}${nh ? `#${nh}` : ''}`);
      if (ht === 'none') sawNone = true;
      else if (/^[a-f0-9]{64}$/i.test(ht)) ticket = ht.toLowerCase();
    } else if ((location.search || '').includes('sso=')) {
      const sp = new URLSearchParams(location.search);
      const st = sp.get('sso') || '';
      sp.delete('sso');
      const ns = sp.toString();
      history.replaceState(null, '', `${location.pathname}${ns ? `?${ns}` : ''}${location.hash}`);
      if (st === 'none') sawNone = true;
      else if (/^[a-f0-9]{64}$/i.test(st)) ticket = st.toLowerCase();
    }
  } catch {}

  if (ticket) {
    try {
      const ex = await fetch('/api/auth/sso-exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket, platform: 'tovcore-web' }),
      });
      const data = (await ex.json().catch(() => ({}))) as Partial<AuthSession> & { ok?: boolean };
      if (ex.ok && data.access_token && data.user?.id) {
        await baseClient.auth.setSession({
          access_token: data.access_token,
          refresh_token: data.refresh_token || '',
          expires_at: data.expires_at,
          passport_token: data.passport_token,
          user: data.user,
        });
        return;
      }
    } catch {}
  }

  if (sawNone) return;

  try {
    const cur = currentSession ?? loadStoredSession();
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (cur?.passport_token) headers.Authorization = `Bearer ${cur.passport_token}`;
    const ssoRes = await fetch(`${PASSPORT}/v1/auth/sso`, {
      method: 'GET',
      credentials: 'include',
      headers,
      cache: 'no-store',
    });
    if (!ssoRes.ok) return;
    const sso = (await ssoRes.json().catch(() => ({}))) as {
      ok?: boolean;
      signedIn?: boolean;
      revoked?: boolean;
      sessionToken?: string;
      user?: { email?: string };
    };
    if (!sso.ok) return;
    if (sso.signedIn && sso.sessionToken && sso.user?.email) {
      const sameEmail = cur?.user?.email?.toLowerCase() === sso.user.email.toLowerCase();
      if (!cur || !sameEmail) {
        const ex = await fetch('/api/auth/sso-exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passportToken: sso.sessionToken, platform: 'tovcore-web' }),
        });
        const data = (await ex.json().catch(() => ({}))) as Partial<AuthSession> & { ok?: boolean };
        if (ex.ok && data.access_token && data.user?.id) {
          await baseClient.auth.setSession({
            access_token: data.access_token,
            refresh_token: data.refresh_token || '',
            expires_at: data.expires_at,
            passport_token: data.passport_token || sso.sessionToken,
            user: data.user,
          });
        }
      }
      return;
    }
    if (!sso.signedIn && sso.revoked && cur?.passport_token) {
      await baseClient.auth.signOut();
      return;
    }
    // Safari ITP 下跨域名 fetch 不附带 .askbible.me Cookie：冷启动且未探测过时做一次无感顶层探针
    if (
      !cur &&
      !sso.signedIn &&
      typeof sessionStorage !== 'undefined' &&
      !sessionStorage.getItem('tov_sso_probed') &&
      !location.pathname.startsWith('/tv') &&
      !location.pathname.startsWith('/r') &&
      !navigator.webdriver
    ) {
      sessionStorage.setItem('tov_sso_probed', '1');
      location.replace(`${PASSPORT}/v1/auth/sso/authorize?return_to=${encodeURIComponent(location.href)}`);
    }
  } catch {}
}

export async function decoratePassportSiblingUrl(targetUrl: string): Promise<string> {
  const cur = currentSession ?? loadStoredSession();
  const pToken = cur?.passport_token;
  if (!pToken) return targetUrl;
  try {
    const u = new URL(targetUrl);
    if (u.hostname.includes('apps.apple.com') || u.hostname.includes('play.google.com')) return targetUrl;
    const res = await fetch('https://sync.askbible.me/v1/auth/sso/ticket', {
      method: 'POST',
      credentials: 'include',
      headers: { Authorization: `Bearer ${pToken}`, Accept: 'application/json' },
    });
    if (!res.ok) return targetUrl;
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; ticket?: string };
    if (j.ok && j.ticket) {
      const hp = new URLSearchParams(u.hash.replace(/^#/, ''));
      hp.set('sso', j.ticket);
      u.hash = hp.toString();
      return u.toString();
    }
  } catch {}
  return targetUrl;
}

export function startAuth() {
  if (booting) return;
  booting = true;
  const authTarget = testClientOverride ?? baseClient;
  authTarget.auth.onAuthStateChange((event, session) => applyAuthState(event, session));
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (e.key !== SESSION_KEY) return;
      currentSession = loadStoredSession();
      applyAuthState(currentSession ? 'SIGNED_IN' : 'SIGNED_OUT', currentSession);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void syncPassportWebSso();
    });
  }
  (testClientOverride ? testClientOverride.auth.getSession().then(r => r.data.session) : ensureFreshSession())
    .then((sess) => {
      applyAuthState('INITIAL_SESSION', sess);
      void syncPassportWebSso();
    })
    .catch(() => applyAuthState('INITIAL_SESSION', null));
}

/** 邮件「确认登录」后问一次，已确认就登进；等待在 AuthButton 的共用守望里 */
export async function checkEmailLink(pendingId: string): Promise<'ok' | 'pending' | 'expired'> {
  const res = await fetch('/api/auth/verify-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pendingId, deviceId: loginDeviceId(), platform: 'web', deviceName: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 60) : 'Browser' }),
  }).catch(() => null);
  if (!res || res.status === 409 || res.status === 429 || res.status >= 500) return 'pending';
  const data = (await res.json().catch(() => ({}))) as Partial<AuthSession>;
  if (!res.ok || !data.access_token || !data.user?.id) return 'expired';
  await baseClient.auth.setSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token || '',
    expires_at: data.expires_at,
    passport_token: data.passport_token,
    user: data.user,
  });
  return 'ok';
}

export async function verifyEmailCode(email: string, token: string): Promise<void> {
  const res = await fetch('/api/auth/verify-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
      code: token.replace(/\s+/g, ''),
      platform: 'web',
      deviceName: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 60) : 'Browser',
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<AuthSession> & { ok?: boolean; error?: string };
  if (!res.ok || !data.access_token || !data.user?.id) {
    throw new Error(data.error || t('验证码无效或已过期', 'Invalid or expired code'));
  }
  await baseClient.auth.setSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token || '',
    expires_at: data.expires_at,
    passport_token: data.passport_token,
    user: data.user,
  });
}

async function deleteAccount(expectedUserId: string, beforeSend: () => void) {
  const sb = await getClient();
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token || data.session?.user.id !== expectedUserId) {
    throw new Error(t('登录账号已改变，请重新确认', 'Your signed-in account changed. Please confirm again.'));
  }
  beforeSend();
  let response: Response | undefined, body: any;
  try {
    response = await fetch('/api/delete-account', { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    body = await response.json();
  } catch {}
  if (response?.status === 401 && body?.error === 'login required') {
    throw new DeleteRejected(t('登录已过期，请重新登录后继续删除', 'Sign in again to delete your account.'));
  }
  if (!response?.ok || body?.ok !== true) throw closing();
}

export async function signOut(expectedUserId: string) {
  const originalGeneration = generation;
  const sb = await getClient();
  const { data, error: sessionError } = await sb.auth.getSession();
  if (sessionError) throw new Error(sessionError.message);
  if (!data.session || data.session.user.id !== expectedUserId || generation !== originalGeneration) return;
  const { error } = await sb.auth.signOut();
  if (error && (await sb.auth.getSession()).data.session?.user.id === expectedUserId) throw new Error(error.message);
}

export const displayName = (u: AuthUser) =>
  (u.user_metadata?.full_name || u.user_metadata?.name || u.display_name || u.email?.split('@')[0] || t('弟兄姊妹', 'A fellow believer')) as string;
