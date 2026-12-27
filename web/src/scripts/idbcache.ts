// 按当前发布版本把大 JSON（搜索索引、推荐池）缓存在 IndexedDB：
// 同一个版本内刷新 / 换页 / 新开标签页直接秒读；版本更新后自动失效重拉；隐私模式或不支持时静默回退到普通 fetch。
const DB_NAME = 'tovcore-json-cache';
const STORE = 'kv';
const VER = import.meta.env?.PUBLIC_APP_VERSION || 'dev';
const CACHE_WAIT_MS = 1000;

let dbP: Promise<IDBDatabase | null> | null = null;
const openDb = (): Promise<IDBDatabase | null> => (dbP ??= new Promise((resolve) => {
  let settled = false;
  const finish = (db: IDBDatabase | null) => {
    if (settled) { db?.close(); return; }
    settled = true;
    clearTimeout(timer);
    if (db) db.onversionchange = () => { db.close(); dbP = null; };
    resolve(db);
  };
  // Cache is optional: a blocked upgrade or broken browser storage must not block search/radio.
  const timer = setTimeout(() => finish(null), CACHE_WAIT_MS);
  try {
    if (typeof indexedDB === 'undefined') return finish(null);
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => finish(req.result);
    req.onerror = req.onblocked = () => finish(null);
  } catch { finish(null); }
}));

const idbGet = async <T>(key: string): Promise<{ v: string; dh?: string; d: T } | null> => {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), CACHE_WAIT_MS);
    const finish = (value: { v: string; dh?: string; d: T } | null) => { clearTimeout(timer); resolve(value); };
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => finish((req.result as { v: string; dh?: string; d: T }) ?? null);
      req.onerror = tx.onabort = tx.onerror = () => finish(null);
    } catch { finish(null); }
  });
};

const idbPut = async <T>(key: string, val: { v: string; dh?: string; d: T }): Promise<void> => {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(val, key);
  } catch { /* 配额满或无痕模式忽略 */ }
};

let knownHashes: Record<string, string> | null = null;
let dataHashesP: Promise<Record<string, string> | null> | null = null;

export function setKnownDataHashes(hashes: Record<string, string> | null | undefined): void {
  if (hashes && typeof hashes === 'object') {
    knownHashes = { ...(knownHashes ?? {}), ...hashes };
  }
}

function fetchDataHashes(): Promise<Record<string, string> | null> {
  if (knownHashes) return Promise.resolve(knownHashes);
  return (dataHashesP ??= (async () => {
    try {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 800) : null;
      const res = await fetch('/app-version.json', ctrl ? { cache: 'no-store', signal: ctrl.signal } : { cache: 'no-store' });
      if (timer) clearTimeout(timer);
      if (!res.ok) return null;
      const doc = (await res.json()) as { dataHashes?: Record<string, string> };
      if (doc?.dataHashes && typeof doc.dataHashes === 'object') {
        knownHashes = doc.dataHashes;
        return knownHashes;
      }
      return null;
    } catch {
      return null;
    }
  })());
}

const pending = new Map<string, Promise<unknown>>();
export function fetchCachedJson<T>(url: string): Promise<T> {
  const running = pending.get(url);
  if (running) return running as Promise<T>;
  const request = readJson<T>(url).finally(() => pending.delete(url));
  pending.set(url, request);
  return request;
}

async function readJson<T>(url: string): Promise<T> {
  const hit = await idbGet<T>(url);
  if (hit && hit.v === VER && hit.d !== undefined) return hit.d;
  let remoteHashes: Record<string, string> | null = knownHashes;
  if (hit && hit.d !== undefined && hit.dh) {
    remoteHashes ??= await fetchDataHashes();
    if (remoteHashes?.[url] && remoteHashes[url] === hit.dh) {
      void idbPut(url, { v: VER, dh: hit.dh, d: hit.d });
      return hit.d;
    }
  }
  const res = await fetch(url);
  if (!res.ok) throw Error(String(res.status));
  const data = (await res.json()) as T;
  const dh = remoteHashes?.[url] ?? knownHashes?.[url];
  if (dh) {
    void idbPut(url, { v: VER, dh, d: data });
  } else {
    void idbPut(url, { v: VER, d: data });
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      void fetchDataHashes().then((hashes) => {
        if (hashes?.[url]) void idbPut(url, { v: VER, dh: hashes[url], d: data });
      });
    }
  }
  return data;
}
