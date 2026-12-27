// D-32：歌单 / 收藏 / 点赞先存在这个浏览器里（localStorage），没登录也能用。
// 登录后由 sync.ts 并进账号，之后每次改动经 setSyncHook 推到数据库（D-40）。
// 读写都包 try/catch：隐私模式、禁用存储时页面照常能用，只是不记。
import { t } from './i18n';
import { planParams, type Plan } from './plan';
import { fetchCachedJson } from './idbcache';

// deleted：删除时间（墓碑），同步到别的设备用；页面上看不到
// plan：用选歌模板建的歌单才有（D-53）
// code / published：按「公开」后的短码和公开时间（D-54，只由数据库函数设，登录同步时带回来）；forkedFrom：另存自哪个公开歌单
export interface Playlist {
  id: string; name: string; songs: string[]; updated: number; deleted?: number; plan?: Plan;
  code?: string; published?: number; forkedFrom?: string;
}
// skip 不再听（D-94）：不进队列，和收藏互斥。more 多听 D-323 起并进 saved（收藏）：读写 more 都落到 saved，收藏的随机时排得靠前
// block 屏蔽的音乐人（D-161）：存的是音乐人名（合并后的那个写法），不是歌曲编号；这人的歌不进队列、不进推荐 / 动态
// moreArtist 多听的音乐人（D-255）：也存音乐人名，TA 的歌随机时权重 2；和 block 互斥
// blockLabel 屏蔽的发行方（D-399）：存唱片公司名（如 TRIBL），它发行的歌（视频在它频道上的）不进队列、不进推荐
export type Mark = 'saved' | 'liked' | 'skip' | 'more' | 'block' | 'moreArtist' | 'blockLabel';
export const MARKS: Mark[] = ['saved', 'liked', 'skip', 'more', 'block', 'moreArtist', 'blockLabel'];
interface State { playlists: Playlist[]; saved: string[]; liked: string[]; skip: string[]; more: string[]; block: string[]; moreArtist: string[]; blockLabel: string[] }

const KEY = 'tovcore:v1';
const linkedOwner = () => { try { return localStorage.getItem('tovcore:linked'); } catch { return null; } };
let visibleOwner = linkedOwner();
let lastStored: string | null = null;
let state: State = load();

function load(): State {
  try {
    lastStored = localStorage.getItem(KEY);
    const stored = JSON.parse(lastStored || 'null');
    visibleOwner = stored && 'accountOwner' in stored ? stored.accountOwner : linkedOwner();
    const { accountOwner, ...s } = stored ?? {};
    if (s && Array.isArray(s.playlists)) {
      const st: State = { saved: [], liked: [], skip: [], more: [], block: [], moreArtist: [], blockLabel: [], ...s };
      st.saved = [...st.saved, ...st.more.filter((id) => !st.saved.includes(id))]; st.more = []; // D-323：旧的多听并进收藏
      return st;
    }
  } catch {}
  return { playlists: [], saved: [], liked: [], skip: [], more: [], block: [], moreArtist: [], blockLabel: [] };
}
function refreshStoredState() {
  try { if (localStorage.getItem(KEY) !== lastStored) state = load(); } catch {}
}
function persist(replacing = false) {
  if (!replacing && (linkedOwner() !== visibleOwner || (mayEdit && !mayEdit(visibleOwner)))) {
    state = load();
    window.dispatchEvent(new CustomEvent('tovcore:store'));
    return false;
  }
  try {
    const next = JSON.stringify({ ...state, accountOwner: visibleOwner });
    localStorage.setItem(KEY, next);
    lastStored = next;
  } catch {}
  window.dispatchEvent(new CustomEvent('tovcore:store'));
  return true;
}

// 同步钩子：登录后 sync.ts 挂上，每次本机改动告诉它推哪一条
export type Change = { kind: 'mark'; mark: Mark; song: string; on: boolean } | { kind: 'playlist'; p: Playlist };
let hook: ((c: Change, owner: string | null) => void) | null = null;
let mayEdit: ((owner: string | null) => boolean) | undefined;
export const setSyncHook = (fn: typeof hook, allowed?: typeof mayEdit) => { hook = fn; mayEdit = allowed; };
const notify = (c: Change) => { try { hook?.(c, visibleOwner); } catch {} };
// 标记 / 加歌单的监听（个性化推荐第 7 步学口味用，scripts/reco.ts）：和同步钩子分开，互不影响
type MarkFn = (mark: Mark | 'playlist', song: string, on: boolean) => void;
const markFns: MarkFn[] = [];
export const onMark = (fn: MarkFn) => { markFns.push(fn); };
const marked_ = (m: Mark | 'playlist', song: string, on: boolean) => markFns.forEach((fn) => { try { fn(m, song, on); } catch {} });

/** 给 sync.ts 用：整份读出 / 用云端合并结果整份换掉（不触发钩子） */
export const rawState = (): State => { refreshStoredState(); return structuredClone(state); };
export const stateOwner = () => { refreshStoredState(); return visibleOwner; };
export function reloadStoredAccount(uid: string) {
  if (visibleOwner === uid) { state = load(); window.dispatchEvent(new CustomEvent('tovcore:store')); }
}
export function forgetStoredAccount(uid: string) {
  const linkedKey = 'tovcore:linked', linked = localStorage.getItem(linkedKey);
  const raw = localStorage.getItem(KEY);
  let owner = linked;
  if (raw) {
    try { const saved = JSON.parse(raw); if (saved && 'accountOwner' in saved) owner = saved.accountOwner; } catch { /* Legacy snapshot. */ }
    if (owner === uid) localStorage.removeItem(KEY);
  }
  if (linked === uid) localStorage.removeItem(linkedKey);
  reloadStoredAccount(uid);
}
export function replaceState(next: Partial<State>, owner = linkedOwner()) {
  if (owner !== linkedOwner()) return;
  visibleOwner = owner;
  state = { ...state, ...next };
  persist(true);
}
window.addEventListener('storage', (e) => {
  if (e.key === KEY) { state = load(); window.dispatchEvent(new CustomEvent('tovcore:store')); }
});

export const playlists = () => state.playlists.filter((p) => !p.deleted);
export const getPlaylist = (id: string) => playlists().find((p) => p.id === id);
// D-334：选歌单（聚会用，名字「选歌单 M/d」/ 旧「主日 M/d」）和听歌歌单分两组显示，数据不拆
export const SET_NAME = /^(?:选歌单|選歌單|主日|Set) (\d{1,2})\/(\d{1,2})/;
export const PICK_CUR_KEY = 'tovcore:pick-current';
/** 名字是「选歌单 M/d」，或用户手动「改成选歌单」（plan.kind = set，O-195） */
/** 显示用的歌单名：旧选歌单名里的日期「选歌单 10/11」不显示，只写「选歌单」（同 App plName，JOSHUA 2026-10-27「前面是 10/11 应该不要写这个吧……不知道是什么」）；存的名字不改（「上次唱」靠它认日期） */
export const plName = (name: string) => { const m = SET_NAME.exec(name); return m ? (t('选歌单', 'Setlist') + name.slice(m[0].length)).trim() : name; };
export const isSetlist = (p: Pick<Playlist, 'name' | 'plan'>) => SET_NAME.test(p.name) || p.plan?.kind === 'set';
export const markSetlist = (id: string) => updatePlaylist(id, (q) => { q.plan = { ...(q.plan ?? { theme: '', text: '', slots: {} }), kind: 'set' }; });
export const setlists = () => playlists().filter(isSetlist).sort((a, b) => b.updated - a.updated);
export const listenLists = () => playlists().filter((p) => !isSetlist(p));
/** 选歌页「正在选」的那张（只记在本机），没有就最近改过的一张 */
export function currentSetlist(): Playlist | undefined {
  let id = ''; try { id = localStorage.getItem(PICK_CUR_KEY) ?? ''; } catch { /* 无痕模式 */ }
  const l = setlists(); return l.find((p) => p.id === id) ?? l[0];
}
export const inAnyPlaylist = (song: string) => playlists().some((p) => p.songs.includes(song));

export const PLAYLIST_LIMIT = 500; // tovcore_playlists.song_ids
export const playlistLimitMessage = () => t('每张歌单最多 500 首，请分到另一张歌单', 'A playlist holds up to 500 songs. Put the rest in another playlist.');
function limitNotice(omitted: number) {
  // 有些入口在本次点击结束前还会显示「已保存」；最后报出实际未加入的首数。
  queueMicrotask(() => toast(t(`每张歌单最多 500 首，${omitted} 首未加入`, `A playlist holds 500 songs. ${omitted} could not be added.`)));
}

export function createPlaylist(name: string, songs: string[] = [], plan?: Plan, extra: { forkedFrom?: string } = {}): Playlist {
  refreshStoredState();
  const unique = [...new Set(songs)];
  if (unique.length > PLAYLIST_LIMIT) limitNotice(unique.length - PLAYLIST_LIMIT);
  const p: Playlist = { id: Math.random().toString(36).slice(2, 10), name: [...name.trim()].slice(0, 100).join('') || t('未命名歌单', 'Untitled playlist'), songs: unique.slice(0, PLAYLIST_LIMIT), updated: Date.now(), ...(plan ? { plan: structuredClone(plan) } : {}), ...(extra.forkedFrom ? { forkedFrom: extra.forkedFrom } : {}) };
  state.playlists.unshift(p);
  if (persist()) notify({ kind: 'playlist', p });
  return p;
}
export function updatePlaylist(id: string, fn: (p: Playlist) => void) {
  refreshStoredState();
  const p = getPlaylist(id);
  if (!p) return;
  const previousUpdated = p.updated;
  fn(p);
  p.name = [...p.name.trim()].slice(0, 100).join('') || t('未命名歌单', 'Untitled playlist');
  // 刚拉到的版本可能来自时钟更快的设备；本次编辑必须比它更新。
  p.updated = Math.max(Date.now(), previousUpdated + 1);
  if (persist()) notify({ kind: 'playlist', p });
}
export function toggleInPlaylist(id: string, song: string) {
  refreshStoredState();
  const songs = getPlaylist(id)?.songs;
  if (songs && !songs.includes(song) && songs.length >= PLAYLIST_LIMIT) { limitNotice(1); return; }
  updatePlaylist(id, (p) => {
    p.songs = p.songs.includes(song) ? p.songs.filter((s) => s !== song) : [...p.songs, song];
    if (p.songs.includes(song)) marked_('playlist', song, true);
  });
}
/** 一次加好几首（收藏多选导入，D-451）：已在歌单里的跳过，返回实际加了几首 */
export function addToPlaylist(id: string, songs: string[]): number {
  refreshStoredState();
  const have = getPlaylist(id)?.songs;
  if (!have) return 0;
  const missing = [...new Set(songs)].filter((s) => !have.includes(s));
  const add = missing.slice(0, Math.max(0, PLAYLIST_LIMIT - have.length));
  if (add.length !== missing.length) limitNotice(missing.length - add.length);
  if (!add.length) return 0;
  updatePlaylist(id, (p) => { p.songs = [...p.songs, ...add]; });
  add.forEach((s) => marked_('playlist', s, true));
  return add.length;
}
/** 公开 / 撤回后记下短码和状态（D-54）；不算一次修改，不改 updated、不推同步（库里已经改好了） */
export function setPublishState(id: string, code: string | undefined, published: number | undefined) {
  refreshStoredState();
  const p = getPlaylist(id);
  if (!p) return;
  if (code) p.code = code; else delete p.code;
  if (published) p.published = published; else delete p.published;
  persist();
  window.dispatchEvent(new CustomEvent('tovcore:store'));
}
export function deletePlaylist(id: string) {
  refreshStoredState();
  const p = getPlaylist(id);
  if (!p) return;
  p.deleted = p.updated = Math.max(Date.now(), p.updated + 1);
  if (persist()) notify({ kind: 'playlist', p });
}

const alias = (m: Mark): Mark => (m === 'more' ? 'saved' : m); // D-323
// 电台一次要对几万首各查一遍（D-471，同安卓 / iOS）：名单当集合查。名单改了都是整份换新数组（toggleMark 等），同一份数组只建一次集合
const sets = new WeakMap<readonly string[], Set<string>>();
const asSet = (a: readonly string[]) => { let s = sets.get(a); if (!s) sets.set(a, (s = new Set(a))); return s; };
export const hasMark = (m: Mark, song: string) => asSet(state[alias(m)]).has(song);
export const marked = (m: Mark) => state[alias(m)];
/** 这个音乐人屏蔽了没有（D-161） */
export const isBlocked = (artist: string | undefined) => !!artist && asSet(state.block).has(artist);
/** 这个发行方屏蔽了没有（D-399） */
export const isLabelBlocked = (label: string | undefined) => !!label && asSet(state.blockLabel).has(label);
/** 这个音乐人标了多听没有（D-255） */
export const isMoreArtist = (artist: string | undefined) => !!artist && asSet(state.moreArtist).has(artist);
export function toggleMark(m0: Mark, song: string) {
  refreshStoredState();
  const m = alias(m0);
  state[m] = state[m].includes(song) ? state[m].filter((s) => s !== song) : [song, ...state[m]];
  const on = state[m].includes(song);
  const other: Mark | null = m === 'skip' ? 'saved' : m === 'saved' ? 'skip' : m === 'block' ? 'moreArtist' : m === 'moreArtist' ? 'block' : null;
  const off = on && other && state[other].includes(song) ? other : null;
  if (off) state[off] = state[off].filter((s) => s !== song);
  if (!persist()) return hasMark(m, song);
  notify({ kind: 'mark', mark: m, song, on });
  if (off) notify({ kind: 'mark', mark: off, song, on: false });
  marked_(m, song, on);
  return on;
}

// 旧的长分享链接（/playlist?n=名称&s=id,id,id）：D-54 起不再生成给用户，公开歌单用 /p/<短码>；旧链接照样能打开
export const shareUrl = (p: Playlist) =>
  `${location.origin}/playlist?n=${encodeURIComponent(p.name)}&s=${p.songs.map(encodeURIComponent).join(',')}${p.plan ? planParams(p.songs, p.plan) : ''}`;

// 搜索索引兼作歌曲资料表：[id, 歌名, 繁体歌名, 音乐人, 主题, 神学性(0=未评)]
export type Row = [string, string, string, string, string, number];
let indexP: Promise<Map<string, Row>> | null = null;
// 合并掉的旧编号（O-83，/song-aliases.json）也能查到，查到的那行 r[0] 是现在的编号
export const songIndex = () =>
  (indexP ??= Promise.all([
    fetchCachedJson<Row[]>('/search-index.json'),
    fetch('/song-aliases.json').then((r) => r.json()).catch(() => ({})),
  ]).then(([rows, alias]: [Row[], Record<string, string>]) => {
    const m = new Map(rows.map((r) => [r[0], r]));
    for (const [old, id] of Object.entries(alias)) { const r = m.get(id); if (r) m.set(old, r); }
    return m;
  }));

export function toast(msg: string) {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout((t as any)._h);
  (t as any)._h = setTimeout(() => t!.classList.remove('show'), 2200);
}
