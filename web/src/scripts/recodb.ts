// 个性化听歌频道网站版第 2 步（D-266）：推荐用的本机数据存浏览器 IndexedDB（库名 tovcore-reco），接口同 lib/reco.ts 的 RecoStore。
// 查询都是「整张表读出来再筛」：一个人的数据几千行，够快，也省得维护索引。打不开（隐私模式等）就退回只存内存的 MemStore。
// 改表：DB_VERSION + 1，在 onupgradeneeded 里按旧版本号补，别删库（会清掉用户的口味）。
import { MemStore, k2, markKey, type RecoStore, type RecoEvent, type RecoSongStat, type RecoTaste, type RecoSession, type RecoSongTag, type RecoEvidence, type RecoEvidenceMark } from '../lib/reco';

// v2（D-302）：加 evidence（特征证据日汇总）、marks（同一场同一首同一种行为只算一次），给「我的电台学到了什么」
const DB_NAME = 'tovcore-reco', DB_VERSION = 2;
type Name = 'events' | 'stats' | 'taste' | 'session' | 'tags' | 'evidence' | 'marks';

function open(): Promise<IDBDatabase> {
  return new Promise((ok, bad) => {
    // 升级被别的标签页的旧连接挡住时，后面的 open 会一直排队不回话：4 秒没打开就退回只存内存，不让电台 / 推荐卡住（D-302）
    let done = false;
    const fail = (e: unknown) => { if (!done) { done = true; bad(e); } };
    const timer = setTimeout(() => fail(new Error('timeout')), 4000);
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('events')) db.createObjectStore('events', { keyPath: 'eventId' });
      for (const n of ['stats', 'taste', 'tags'] as const) if (!db.objectStoreNames.contains(n)) db.createObjectStore(n, { keyPath: 'key' });
      if (!db.objectStoreNames.contains('session')) db.createObjectStore('session', { keyPath: 'id' });
      for (const n of ['evidence', 'marks'] as const) if (!db.objectStoreNames.contains(n)) db.createObjectStore(n, { keyPath: 'key' });
    };
    r.onsuccess = () => {
      const db = r.result;
      if (done) { db.close(); return; } // 已经退回内存了，晚到的连接关掉，免得挡住以后的升级
      done = true; clearTimeout(timer);
      db.onversionchange = () => db.close(); // 别的标签页要升级表：让路（下次打开页面用新版）
      ok(db);
    };
    r.onerror = () => { clearTimeout(timer); fail(r.error); };
    r.onblocked = () => { clearTimeout(timer); fail(new Error('blocked')); };
  });
}

const req = <T>(r: IDBRequest<T>) => new Promise<T>((ok, bad) => { r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); });
const strip = <T>(x: T & { key?: string; id?: number }): T => { const { key: _k, id: _i, ...rest } = x as Record<string, unknown>; return rest as T; };

class IdbStore implements RecoStore {
  private db: IDBDatabase;
  constructor(db: IDBDatabase) { this.db = db; }
  private store(n: Name, mode: IDBTransactionMode = 'readonly') { return this.db.transaction(n, mode).objectStore(n); }
  private all<T>(n: Name) { return req(this.store(n).getAll() as IDBRequest<T[]>); }
  /** 一个事务里改完再返回（complete 才算落盘） */
  private write(n: Name, fn: (s: IDBObjectStore) => void) {
    return new Promise<void>((ok, bad) => { const tx = this.db.transaction(n, 'readwrite'); fn(tx.objectStore(n)); tx.oncomplete = () => ok(); tx.onerror = () => bad(tx.error); tx.onabort = () => bad(tx.error); });
  }

  async addEvent(e: RecoEvent) {
    if (await req(this.store('events').getKey(e.eventId))) return false;
    await this.write('events', (s) => s.put(e));
    return true;
  }
  async pendingEvents(owner: string, limit = 200) {
    return (await this.all<RecoEvent>('events')).filter((e) => !e.synced && e.owner === owner).sort((a, b) => a.occurredAt - b.occurredAt).slice(0, limit);
  }
  async pendingCount(owner?: string) { return (await this.all<RecoEvent>('events')).filter((e) => !e.synced && (owner === undefined || e.owner === owner)).length; }
  async markSynced(ids: string[]) {
    const set = new Set(ids), rows = (await this.all<RecoEvent>('events')).filter((e) => set.has(e.eventId));
    await this.write('events', (s) => rows.forEach((e) => s.put({ ...e, synced: true })));
  }
  async prune(syncedBefore: number, anyBefore: number) {
    const gone = (await this.all<RecoEvent>('events')).filter((e) => (e.synced && e.occurredAt < syncedBefore) || e.occurredAt < anyBefore);
    if (gone.length) await this.write('events', (s) => gone.forEach((e) => s.delete(e.eventId)));
  }

  async stat(owner: string, songId: string) { const r = await req(this.store('stats').get(k2(owner, songId))); return r ? strip<RecoSongStat>(r) : null; }
  async putStat(x: RecoSongStat) { await this.write('stats', (s) => s.put({ ...x, key: k2(x.owner, x.songId) })); }
  async stats(owner: string) { return (await this.all<RecoSongStat>('stats')).filter((x) => x.owner === owner).map(strip); }
  async playedSince(owner: string, since: number) { return (await this.stats(owner)).filter((x) => x.lastPlayedAt > since).map((x) => x.songId); }

  async taste(owner: string) { return (await this.all<RecoTaste>('taste')).filter((x) => x.owner === owner).map(strip); }
  async putTaste(rows: RecoTaste[]) { if (rows.length) await this.write('taste', (s) => rows.forEach((t) => s.put({ ...t, key: k2(t.owner, t.feature, t.value) }))); }
  async tasteSince(owner: string, since: number, limit = 2000) { return (await this.taste(owner)).filter((t) => t.updatedAt >= since).slice(0, limit); }

  async session() { const r = await req(this.store('session').get(1)); return r ? strip<RecoSession>(r) : null; }
  async putSession(x: RecoSession) { await this.write('session', (s) => s.put({ ...x, id: 1 })); }

  async tags(owner: string, tagKey = 'season') { return (await this.all<RecoSongTag>('tags')).filter((t) => t.owner === owner && t.tagKey === tagKey).map(strip); }
  async putTag(t: RecoSongTag) { await this.write('tags', (s) => s.put({ ...t, key: k2(t.owner, t.songId, t.tagKey) })); }
  async dropTag(owner: string, songId: string, tagKey = 'season') { await this.write('tags', (s) => s.delete(k2(owner, songId, tagKey))); }
  async pendingTags(owner: string) { return (await this.all<RecoSongTag>('tags')).filter((t) => t.owner === owner && !t.synced).slice(0, 500).map(strip); }
  async markTagSynced(owner: string, songId: string, tagKey: string, updatedAt: number) {
    const r = await req(this.store('tags').get(k2(owner, songId, tagKey)));
    if (r && r.updatedAt === updatedAt) await this.write('tags', (s) => s.put({ ...r, synced: true }));
  }
  async pruneClearedTags() {
    const gone = (await this.all<RecoSongTag & { key: string }>('tags')).filter((t) => t.synced && t.value === '');
    if (gone.length) await this.write('tags', (s) => gone.forEach((t) => s.delete(t.key)));
  }

  /** 登录后把没登录时攒的并进账号（D-264 ①）：同一首两边都有以账号为准，事件全部改归属 */
  async adoptAnonymous(owner: string) {
    if (!owner) return;
    const evs = (await this.all<RecoEvent>('events')).filter((e) => e.owner === '');
    if (evs.length) await this.write('events', (s) => evs.forEach((e) => s.put({ ...e, owner })));
    for (const n of ['stats', 'taste', 'tags', 'evidence'] as const) {
      const rows = await this.all<Record<string, unknown> & { owner: string; key: string }>(n);
      const have = new Set(rows.map((r) => r.key)), anon = rows.filter((r) => r.owner === '');
      if (!anon.length) continue;
      const keyOf = (r: Record<string, unknown>) => n === 'evidence' ? k2(owner, r.device as string, r.feature as string, r.day as string) : n === 'stats' ? k2(owner, r.songId as string) : n === 'taste' ? k2(owner, r.feature as string, r.value as string) : k2(owner, r.songId as string, r.tagKey as string);
      await this.write(n, (s) => anon.forEach((r) => {
        const key = keyOf(r);
        if (!have.has(key)) s.put({ ...r, owner, key, ...(n === 'tags' || n === 'evidence' ? { synced: false } : {}) });
        s.delete(r.key);
      }));
    }
  }
  async evidenceSince(owner: string, sinceDay: string) { return (await this.all<RecoEvidence>('evidence')).filter((e) => e.owner === owner && e.day >= sinceDay).map(strip); }
  async putEvidence(rows: RecoEvidence[]) { if (rows.length) await this.write('evidence', (s) => rows.forEach((e) => s.put({ ...e, key: k2(e.owner, e.device, e.feature, e.day) }))); }
  async pendingEvidence(owner: string, limit = 1000) { return (await this.all<RecoEvidence>('evidence')).filter((e) => e.owner === owner && e.device === '' && !e.synced).slice(0, limit).map(strip); }
  async markEvidenceSynced(owner: string, feature: string, day: string, updatedAt: number) {
    const r = await req(this.store('evidence').get(k2(owner, '', feature, day)));
    if (r && r.updatedAt === updatedAt) await this.write('evidence', (s) => s.put({ ...r, synced: true }));
  }
  async addMark(m: RecoEvidenceMark) {
    const key = markKey(m);
    if (await req(this.store('marks').getKey(key))) return false;
    await this.write('marks', (s) => s.put({ ...m, key }));
    return true;
  }
  async marksInSession(owner: string, day: string, feature: string, sessionId: string, dir: number) {
    return (await this.all<RecoEvidenceMark>('marks')).filter((m) => m.owner === owner && m.day === day && m.feature === feature && m.sessionId === sessionId && m.dir === dir).length;
  }
  async pruneEvidence(beforeDay: string, marksBeforeDay: string) {
    const ev = (await this.all<RecoEvidence & { key: string }>('evidence')).filter((e) => e.day < beforeDay);
    if (ev.length) await this.write('evidence', (s) => ev.forEach((e) => s.delete(e.key)));
    const mk = (await this.all<RecoEvidenceMark & { key: string }>('marks')).filter((m) => m.day < marksBeforeDay);
    if (mk.length) await this.write('marks', (s) => mk.forEach((m) => s.delete(m.key)));
  }

  /** 删除账号（D-233）时清掉这个账号在本机的推荐数据 */
  async forget(owner: string) {
    const names = ['events', 'stats', 'taste', 'tags', 'evidence', 'marks'];
    await new Promise<void>((resolve, reject) => {
      const tx = this.db.transaction(names, 'readwrite');
      for (const name of names) {
        const next = tx.objectStore(name).openCursor();
        next.onsuccess = () => {
          const cursor = next.result;
          if (!cursor) return;
          if (cursor.value.owner === owner) cursor.delete();
          cursor.continue();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
}

let storeP: Promise<RecoStore> | null = null;
const clearedMemory = new Map<string, string>();
/** 整站一个；IndexedDB 打不开就只存内存（这次打开页面期间有效） */
export const recoStore = () => (storeP ??= (typeof indexedDB === 'undefined' ? Promise.reject(new Error('no idb')) : open())
  .then((db) => new IdbStore(db) as RecoStore)
  .catch((e) => { console.warn('[reco] IndexedDB 打不开，推荐数据只存内存', e); return new MemStore(); }));

/** A suspended tab can keep quota-fallback data in memory after another tab purges the database. */
export async function forgetStaleMemory(uid: string, fence: string) {
  if (!fence.startsWith('purged:') || clearedMemory.get(uid) === fence) return;
  const store = await recoStore();
  if (store instanceof MemStore) await store.forget(uid);
  clearedMemory.set(uid, fence);
}

/** If normal playback fell back to memory, deletion must still clear any older persistent copy. */
export async function forgetAccountData(uid: string) {
  const store = await recoStore();
  await store.forget(uid);
  if (!(store instanceof IdbStore) && typeof indexedDB !== 'undefined') {
    const db = await open();
    try { await new IdbStore(db).forget(uid); } finally { db.close(); }
  }
}
