/** 网页/PWA 端 V2 热索引 IndexedDB 缓存（按 URL + ETag 复用，800ms 超时静默降级） */
import type { HotIndexV2 } from '../../../shared/protocol.ts';

const DB_NAME = 'tovcore-v2-hot-index-v1';
const STORE = 'kv';
const CACHE_TIMEOUT_MS = 800;

export interface CachedHotIndexEntry {
  etag: string;
  data: HotIndexV2;
  savedAt: number;
}

export function canUseHotIndexIdb(): boolean {
  if (typeof indexedDB === 'undefined') return false;
  if (typeof location === 'undefined') return false;
  const protoOk = location.protocol === 'https:' || location.protocol === 'http:';
  return protoOk && location.host !== 'appassets.tovcore.local';
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openHotDb(): Promise<IDBDatabase | null> {
  if (!canUseHotIndexIdb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        db?.close();
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (db) {
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
      }
      resolve(db);
    };
    const timer = setTimeout(() => finish(null), CACHE_TIMEOUT_MS);
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE);
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
  return dbPromise;
}

export async function readCachedHotIndex(cacheKey: string): Promise<CachedHotIndexEntry | null> {
  const db = await openHotDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), CACHE_TIMEOUT_MS);
    const finish = (val: CachedHotIndexEntry | null) => {
      clearTimeout(timer);
      resolve(val);
    };
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(cacheKey);
      req.onsuccess = () => {
        const res = req.result as CachedHotIndexEntry | undefined;
        if (res && res.data && res.data.schemaVersion === 2 && Array.isArray(res.data.rows)) {
          finish(res);
        } else {
          finish(null);
        }
      };
      req.onerror = tx.onabort = tx.onerror = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

export async function writeCachedHotIndex(
  cacheKey: string,
  entry: { etag: string; data: HotIndexV2 },
): Promise<void> {
  const db = await openHotDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(
      { etag: entry.etag, data: entry.data, savedAt: Date.now() } satisfies CachedHotIndexEntry,
      cacheKey,
    );
  } catch {}
}
