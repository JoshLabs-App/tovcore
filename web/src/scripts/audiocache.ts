// 手机里的歌（D-149 网站版）：听过的爱赞美 mp3 整首存进浏览器缓存（Cache Storage），下次直接读本机，没网也能放。
// 爱赞美的音频不给跨站读（没有 CORS），只能存成「看不见内容」的 opaque 响应，由 public/sw.js 在 <audio> 要这首时从缓存回给它。
// 歌名 / 音乐人另存 localStorage，没网时页面不靠歌曲索引也能列出来。
// 不设上限，只有「自动存」开关，不要的用户自己删（D-174，JOSHUA 2026-10-08「不要限制 1G，由用户决定」；原 D-149 是 200 首）。
import type { Track } from './player';

export const AUDIO_CACHE = 'tovcore-audio-v1'; // 和 sw.js 里一致
const META = 'tovcore:audiocache';
const AUTO = 'tovcore:audiocache:auto'; // '0' = 关
const key = (z: string) => `/__audio/${z}.mp3`; // 和 sw.js 里一致：主 / 备用地址算同一份

export interface Cached extends Track { z: string; at: number } // z = 爱赞美编号，at = 最近一次听的时间

const ok = () => typeof caches !== 'undefined';
function meta(): Record<string, Cached> {
  try { return JSON.parse(localStorage.getItem(META) || '{}') || {}; } catch { return {}; }
}
function setMeta(m: Record<string, Cached>) {
  try { localStorage.setItem(META, JSON.stringify(m)); } catch {}
  window.dispatchEvent(new CustomEvent('tovcore:audiocache'));
}

export function autoSave(): boolean { try { return localStorage.getItem(AUTO) !== '0'; } catch { return true; } }
export function setAutoSave(on: boolean) { try { localStorage.setItem(AUTO, on ? '1' : '0'); } catch {} }

const busy = new Set<string>();
const pending = new Map<string, { cancelled: boolean }>();
let writes: Promise<unknown> = Promise.resolve();
// Keep cache bytes and their metadata in the same order, including deletion during a download.
function serial<T>(run: () => Promise<T>): Promise<T> {
  const next = writes.then(run);
  writes = next.catch(() => {});
  return next;
}
/** 播放器开始放一首爱赞美 mp3 时调：没存过就在后台下整首存起来，存过就只更新「最近听过」 */
export async function remember(tr: Track, src: string, z: string) {
  if (!ok() || !z) return;
  const m = meta();
  if (m[tr.id]) { m[tr.id].at = Date.now(); setMeta(m); return; }
  if (busy.has(z) || !autoSave()) return;
  busy.add(z);
  const job = { cancelled: false };
  pending.set(tr.id, job);
  try {
    const c = await caches.open(AUDIO_CACHE);
    let response: Response | undefined;
    if (!(await c.match(key(z)))) {
      response = await fetch(src, { mode: 'no-cors' }); // 看不到状态码，所以只在 <audio> 已经放出声音之后才存（player.ts）
    }
    await serial(async () => {
      if (job.cancelled) return;
      if (response) await c.put(key(z), response);
      if (job.cancelled) { await c.delete(key(z)); return; }
      const n = meta();
      n[tr.id] = { id: tr.id, t: tr.t, a: tr.a, ...(tr.g ? { g: tr.g } : {}), z, at: Date.now() };
      setMeta(n);
      navigator.storage?.persist?.().catch(() => {});
    });
  } catch { /* 空间不够 / 隐私模式：不存就是了 */ } finally { busy.delete(z); pending.delete(tr.id); }
}

/** 真在缓存里的才算（用户清过浏览器数据时 localStorage 和缓存可能对不上），新的在前 */
export async function cachedList(): Promise<Cached[]> {
  if (!ok()) return [];
  return serial(async () => {
    const c = await caches.open(AUDIO_CACHE);
    const have = new Set((await c.keys()).map((r) => new URL(r.url).pathname));
    const m = meta();
    let changed = false;
    for (const id of Object.keys(m)) if (!have.has(key(m[id].z))) { delete m[id]; changed = true; }
    if (changed) setMeta(m);
    return Object.values(m).sort((a, b) => b.at - a.at);
  });
}

export async function removeCached(id: string) {
  const job = pending.get(id);
  if (job) job.cancelled = true;
  return serial(async () => {
    const m = meta(), x = m[id];
    if (!x) return;
    delete m[id];
    if (ok() && !Object.values(m).some((other) => other.z === x.z)) await (await caches.open(AUDIO_CACHE)).delete(key(x.z));
    setMeta(m);
  });
}

export async function clearCached() {
  for (const job of pending.values()) job.cancelled = true;
  return serial(async () => {
    if (ok()) await caches.delete(AUDIO_CACHE);
    setMeta({});
  });
}

