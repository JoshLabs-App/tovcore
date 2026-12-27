// store.ts 是页面入口。访客的收藏首次登录时合并，账号的离线操作只由原账号重放。
import type { AuthUser as User } from './auth';
import { accountFence, isAccountDeletionPending, getClient, onAuthChange, signOut, withAccountDeletion, withAccountWriteLock } from './auth';
import { askNameAfterSignup, newNickname, writeCloudPlaylist } from './public';
import { MARKS, PLAYLIST_LIMIT, playlistLimitMessage, rawState, replaceState, reloadStoredAccount, forgetStoredAccount, setSyncHook, stateOwner, toast, type Change, type Mark, type Playlist } from './store';
import { t } from './i18n';
import { forgetAccountData } from './recodb';
import { cleanPlan } from './plan';

const LINKED = 'tovcore:linked';
const KIND: Record<Mark, string> = { saved: 'favorite', liked: 'like', skip: 'skip', more: 'favorite', block: 'block_artist', moreArtist: 'more_artist', blockLabel: 'block_label' };
const PAGE = 1000;
const emptyState = () => ({ playlists: [], saved: [], liked: [], skip: [], more: [], block: [], moreArtist: [], blockLabel: [] });
const pendingKey = (uid: string) => `tovcore:pending:${uid}`;
const stateKey = (uid: string) => `tovcore:account:${uid}`;
const revisionKey = (uid: string) => `tovcore:synced:${uid}`;
const fallback = new Map<string, string | null>();
function get(key: string): string | null {
  if (fallback.has(key)) return fallback.get(key) ?? null;
  try { return localStorage.getItem(key); } catch { return null; }
}
function set(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
    fallback.delete(key);
    return true;
  } catch { fallback.set(key, value); return false; }
}
function keys(prefix: string, strict = false): string[] {
  const found = new Set(fallback.keys());
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) found.add(key);
    }
  } catch (error) { if (strict) throw error; }
  return [...found].filter(key => key.startsWith(prefix)).sort();
}
const changeKey = (c: Change) => JSON.stringify(c.kind === 'mark' ? ['mark', c.mark === 'more' ? 'saved' : c.mark, c.song] : ['playlist', c.p.id]);
const tab = crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint32Array(4))].join('-');
let lastOrder = 0;
function stamp() {
  lastOrder = Math.max(lastOrder + 1, Math.round((performance.timeOrigin + performance.now()) * 1000));
  return `${lastOrder.toString().padStart(16, '0')}:${tab}`;
}
const latestLocal = new Map<string, string>();
function remember(uid: string, c: Change) {
  // 每次操作独立保存。另一个标签页确认旧请求时，只能删除旧请求自己的记录。
  const key = pendingKey(uid) + ':' + stamp(), entity = uid + changeKey(c);
  const previous = latestLocal.get(entity);
  const persisted = set(key, JSON.stringify(c));
  if (previous && persisted) set(previous, null);
  latestLocal.set(entity, key);
}
function valid(c: any): c is Change {
  return c?.kind === 'mark' ? MARKS.includes(c.mark) && typeof c.song === 'string' && typeof c.on === 'boolean'
    : c?.kind === 'playlist' && typeof c.p?.id === 'string' && typeof c.p.name === 'string' && Array.isArray(c.p.songs) && Number.isFinite(c.p.updated);
}
type Entry = { change: Change; receipts: string[] };
function pending(uid: string): Map<string, Entry> {
  const result = new Map<string, Entry>(), prefix = pendingKey(uid) + ':';
  for (const receipt of keys(prefix)) {
    try {
      const c: unknown = JSON.parse(get(receipt) || 'null');
      if (!valid(c)) continue;
      const key = changeKey(c), receipts = result.get(key)?.receipts ?? [];
      receipts.push(receipt);
      result.delete(key);
      result.set(key, { change: c, receipts });
    } catch {}
  }
  return result;
}
function acknowledge(uid: string, entry: Entry) {
  const key = uid + changeKey(entry.change);
  for (const receipt of entry.receipts) {
    set(receipt, null);
    if (latestLocal.get(key) === receipt) latestLocal.delete(key);
  }
}

type Scope = {
  user: User; fence: string; active: boolean; ready: boolean; reread: boolean; closing?: 'out' | 'delete';
  timer?: ReturnType<typeof setTimeout>; writing?: Promise<void>; linking?: Promise<void>;
};
let current: Scope | null = null;
let me: User | null = null;
let warned = false;
const fail = (err: unknown) => {
  console.warn('[sync] 同步失败', err);
  if (!warned) { warned = true; toast(t('没连上账号，这次改动先存在本机', 'Couldn’t reach your account; this change is saved on this device for now')); }
};
const active = (s: Scope) => s.active && current === s && me?.id === s.user.id && get(LINKED) === s.user.id
  && !isAccountDeletionPending(s.user.id) && s.fence === accountFence(s.user.id);
const check = (s: Scope) => { if (!active(s)) throw new Error('sync superseded'); };
const PLAN_SYNC_LIMIT = 16_000;
function utf8Bytes(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
    else n += 3;
  }
  return n;
}
const planTooLarge = (p: Playlist) => !!p.plan && utf8Bytes(JSON.stringify(p.plan)) > PLAN_SYNC_LIMIT;
const hasPrivateUpload = (p: Playlist) => {
  const ext = (p.plan as { ext?: Record<string, { k?: string; u?: string }> } | undefined)?.ext;
  if (!ext || typeof ext !== 'object') return false;
  return Object.entries(ext).some(([id, v]) =>
    id.startsWith('u:') && (v?.k === 'upload' || /^https:\/\/(?:dl\.tovcore\.com|tovcore-media\.joshlabs\.app)\/(?:user-audio|originals)\//i.test(v?.u ?? ''))
  );
};
export const oversized = (p: Playlist) => !p.deleted && (p.songs.length > PLAYLIST_LIMIT || planTooLarge(p));
// 含自传音频的歌单仅限本机与小组电视投屏，不自动同步到公开歌单表（避免触发 tovcore_playlist_auto_public 全网公开）
const localOnly = (p: Playlist) => oversized(p) || (!p.deleted && hasPrivateUpload(p));
function stop(s: Scope | null) {
  if (!s) return;
  s.active = false;
  clearTimeout(s.timer);
}

async function registerUser(s: Scope) {
  const u = s.user, sb = await getClient();
  check(s);
  const { data: row, error } = await sb.from('tovcore_users').select('user_id').eq('user_id', u.id).maybeSingle();
  if (error) throw error;
  check(s);
  const name = row ? null : await newNickname();
  await withAccountWriteLock(u.id, async () => {
    check(s);
    if (name) {
      const { data: inserted, error } = await sb.from('tovcore_users').upsert(
        { user_id: u.id, email: u.email ?? null, display_name: name },
        { onConflict: 'user_id', ignoreDuplicates: true },
      ).select('user_id');
      if (error) throw error;
      check(s);
      if (inserted?.length) void askNameAfterSignup(name).catch(() => {});
    }
    const { error } = await sb.from('tovcore_users').update({ last_seen_at: new Date().toISOString() }).eq('user_id', u.id);
    if (error) throw error;
  });
}

async function cloudMarks(s: Scope) {
  const sb = await getClient();
  const marks = emptyState() as Record<Mark, string[]>;
  const byKind = new Map(MARKS.filter(m => m !== 'more').map(m => [KIND[m], m]));
  for (let offset = 0; ;) {
    check(s);
    const { data, error } = await sb.from('tovcore_reactions').select('song_id, kind')
      .eq('user_id', s.user.id).order('created_at', { ascending: false }).order('song_id').order('kind')
      .range(offset, offset + PAGE - 1);
    check(s);
    if (error) {
      if (offset > 0 && error.code === 'PGRST103') return marks;
      throw error;
    }
    if (!data?.length) return marks;
    for (const row of data) {
      const m = byKind.get(row.kind);
      if (m) marks[m].push(row.song_id);
    }
    offset += data.length;
  }
}

async function cloudPlaylists(s: Scope) {
  const sb = await getClient(), byId = new Map<string, Playlist>();
  for (let offset = 0; ;) {
    check(s);
    const { data, error } = await sb.from('tovcore_playlists')
      .select('id, name, song_ids, plan, public_id, published_at, forked_from, updated_at, deleted_at')
      .eq('user_id', s.user.id).order('id').range(offset, offset + PAGE - 1);
    check(s);
    if (error) {
      if (offset > 0 && error.code === 'PGRST103') return byId;
      throw error;
    }
    if (!data?.length) return byId;
    for (const r of data) byId.set(r.id, {
      id: r.id, name: r.name, songs: r.song_ids ?? [], updated: Date.parse(r.updated_at),
      ...(r.plan ? { plan: cleanPlan(r.plan) } : {}), ...(r.forked_from ? { forkedFrom: r.forked_from } : {}),
      ...(r.deleted_at ? { deleted: Date.parse(r.deleted_at) } : {}), ...(r.public_id ? { code: r.public_id } : {}),
      ...(r.published_at ? { published: Date.parse(r.published_at) } : {}),
    });
    offset += data.length;
  }
}
function applyMark(marks: Record<Mark, string[]>, c: Extract<Change, { kind: 'mark' }>) {
  const mark = c.mark === 'more' ? 'saved' : c.mark;
  marks[mark] = marks[mark].filter(song => song !== c.song);
  if (!c.on) return;
  marks[mark].unshift(c.song);
  const opposite = mark === 'saved' ? 'skip' : mark === 'skip' ? 'saved' : mark === 'block' ? 'moreArtist' : mark === 'moreArtist' ? 'block' : null;
  if (opposite) marks[opposite] = marks[opposite].filter(song => song !== c.song);
}

async function link(s: Scope) {
  const uid = s.user.id;
  await registerUser(s).catch(e => { if (active(s)) console.warn('[sync] 用户登记失败', e); });
  if (s.closing) return;
  const revision = get(revisionKey(uid));
  const [marks, playlists] = await Promise.all([cloudMarks(s), cloudPlaylists(s)]);
  check(s);
  if (s.closing) return;
  // 读取期间有别的标签页成功写入；不能用写入前的读取结果覆盖它。
  if (revision !== get(revisionKey(uid))) { s.reread = true; return; }
  const entries = pending(uid);
  const local = rawState();
  if (stateOwner() !== uid && !fallback.has(LINKED)) return;
  for (const p of local.playlists) {
    const cloud = playlists.get(p.id), c: Change = { kind: 'playlist', p };
    if (!entries.has(changeKey(c)) && (!cloud || p.updated > cloud.updated || localOnly(p))) {
      remember(uid, c);
      entries.set(changeKey(c), { change: c, receipts: [] });
    }
  }
  for (const entry of entries.values()) {
    const c = entry.change;
    if (c.kind === 'mark') { applyMark(marks, c); continue; }
    const p = c.p, cloud = playlists.get(p.id);
    if (cloud && cloud.updated > p.updated && !localOnly(p)) { acknowledge(uid, entry); continue; }
    const { code, published, ...rest } = p;
    // 超过旧版本本地上限的草稿只在本机保留，不把云端的旧短码显示成这份草稿。
    playlists.set(p.id, { ...rest, ...(!localOnly(p) && cloud?.code ? { code: cloud.code, published: cloud.published } : {}) });
  }
  check(s);
  replaceState({ ...marks, playlists: [...playlists.values()].sort((a, b) => b.updated - a.updated) }, fallback.has(LINKED) ? stateOwner() : uid);
  s.ready = true;
  await drain(s);
}

type MarkChange = Extract<Change, { kind: 'mark' }>;
async function writeMarks(s: Scope, changes: MarkChange[]) {
  const sb = await getClient();
  const rows = changes.map(c => ({ user_id: s.user.id, song_id: c.song, kind: KIND[c.mark] }));
  check(s);
  const { error } = changes[0].on
    ? await sb.from('tovcore_reactions').upsert(rows.length === 1 ? rows[0] : rows, { onConflict: 'user_id,song_id,kind', ignoreDuplicates: true })
    : await sb.from('tovcore_reactions').delete().match(rows[0]);
  if (error) throw error;
}
function drain(s: Scope, force = false): Promise<void> {
  if (s.writing) return s.writing;
  if (!active(s) || (!s.ready && !force)) return Promise.resolve();
  clearTimeout(s.timer);
  const uid = s.user.id;
  s.writing = withAccountWriteLock(uid, async () => {
    while (active(s)) {
      const entries = [...pending(uid).values()];
      const send = entries.filter(({ change }) => change.kind !== 'playlist' || !localOnly(change.p));
      if (entries.some(({ change }) => change.kind === 'playlist' && oversized(change.p)) && !warned) {
        warned = true;
        toast(playlistLimitMessage());
      }
      if (!send.length) break;
      for (let i = 0; i < send.length;) {
        check(s);
        const entry = send[i++], c = entry.change, batch = [entry];
        if (c.kind === 'playlist') {
          if (!await writeCloudPlaylist(uid, c.p, () => check(s))) s.reread = true;
        } else {
          const marks = [c];
          while (c.on && i < send.length && batch.length < 200) {
            const next = send[i].change;
            if (next.kind !== 'mark' || !next.on || next.mark !== c.mark) break;
            marks.push(next); batch.push(send[i++]);
          }
          await writeMarks(s, marks);
        }
        if (!active(s)) return;
        set(revisionKey(uid), stamp());
        for (const sent of batch) acknowledge(uid, sent);
      }
      warned = false;
    }
  }).catch(e => { if (active(s)) fail(e); }).finally(() => {
    s.writing = undefined;
    if (s.reread && !s.linking && !s.closing && active(s)) void reconcile(s);
  });
  return s.writing;
}

function capture(c: Change, owner = stateOwner()) {
  const s = current, uid = owner ?? (fallback.has(LINKED) ? get(LINKED) : null);
  if (!uid || isAccountDeletionPending(uid) || (s && (s.user.id !== uid || s.closing || s.fence !== accountFence(uid)))) return;
  remember(uid, c);
  if (!s?.ready || !active(s)) return;
  clearTimeout(s.timer);
  if (c.kind === 'playlist') s.timer = setTimeout(() => { void drain(s); }, 800);
  else void drain(s);
}
function reconcile(s: Scope): Promise<void> {
  if (s.linking) return s.linking;
  s.ready = false;
  s.linking = (async () => {
    await s.writing;
    do {
      check(s);
      s.reread = false;
      await link(s);
    } while (s.reread && !s.closing);
  })().catch(e => { if (active(s)) fail(e); }).finally(() => { s.linking = undefined; });
  return s.linking;
}
const processedPurge = new Map<string, string>();
function activate(u: User) {
  stop(current);
  const fence = accountFence(u.id);
  if (fence.startsWith('purged:') && processedPurge.get(u.id) !== fence) {
    // This tab could have been suspended during deletion with quota-only receipts in memory.
    processedPurge.set(u.id, fence);
    for (const key of fallback.keys()) {
      if (key.startsWith(pendingKey(u.id) + ':') || key === stateKey(u.id) || key === revisionKey(u.id)) fallback.delete(key);
    }
    if (fallback.get(LINKED) === u.id) fallback.delete(LINKED);
    reloadStoredAccount(u.id);
  }
  const owner = get(LINKED), local = rawState(), visible = stateOwner();
  const guest = !owner && !visible;
  if (owner && visible === owner && owner !== u.id) set(stateKey(owner), JSON.stringify(local));
  set(LINKED, u.id);
  let restored = local;
  if (!guest && visible !== u.id) {
    restored = emptyState();
    try { restored = JSON.parse(get(stateKey(u.id)) || 'null') ?? restored; } catch {}
  }
  const s: Scope = { user: u, fence, active: true, ready: false, reread: false };
  current = s;
  if (guest && !isAccountDeletionPending(u.id)) {
    for (const m of MARKS) for (const song of [...local[m]].reverse()) remember(u.id, { kind: 'mark', mark: m, song, on: true });
    for (const p of local.playlists) remember(u.id, { kind: 'playlist', p });
  }
  // 离线切回原账号时也能立即打开上次没传完的草稿。
  for (const { change } of pending(u.id).values()) {
    if (change.kind === 'mark') applyMark(restored, change);
    else restored.playlists = [change.p, ...restored.playlists.filter(p => p.id !== change.p.id)];
  }
  replaceState(restored, fallback.has(LINKED) ? stateOwner() : u.id);
  if (active(s)) void reconcile(s);
}
function clearView(uid: string) {
  set(stateKey(uid), null);
  if (get(LINKED) !== uid) return;
  set(LINKED, null);
  replaceState(emptyState(), null);
}
let started = false;
export function startSync() {
  if (started) return;
  started = true;
  setSyncHook(capture, owner => {
    if (me && isAccountDeletionPending(me.id)) {
      toast(t('账号删除尚未完成，请在账号菜单继续删除。', 'Account deletion is unfinished. Open your account menu to continue.'));
      return false;
    }
    return !me || (!!current && !current.closing && active(current) && (owner === me.id || fallback.has(LINKED)));
  });
  onAuthChange((u, event) => {
    const old = current;
    me = u;
    if (u) { activate(u); return; }
    stop(old); current = null;
    const uid = old?.user.id ?? get(LINKED);
    if (event === 'SIGNED_OUT' && uid) clearView(uid);
  });
  const retry = () => {
    if (!current || current.closing || !me) return;
    if (active(current)) void reconcile(current);
    else if (accountFence(me.id).startsWith('done:') && !isAccountDeletionPending(me.id) && get(LINKED) === me.id) activate(me);
  };
  window.addEventListener('storage', e => { if (me && e.key === 'tovcore:write-fence:' + me.id) retry(); });
  window.addEventListener('online', retry);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) retry(); });
}

export async function signOutAndClear() {
  const s = current, uid = me?.id;
  if (!s || !uid) return;
  if (isAccountDeletionPending(uid)) {
    await signOut(uid);
    if (current === s || !current) clearView(uid);
    return;
  }
  check(s);
  s.closing = 'out';
  try {
    if (!s.ready && (stateOwner() === uid || fallback.has(LINKED))) {
      // 老版网页没有操作日志。云端读取尚未完成时，也要先保护本机的旧歌单。
      const entries = pending(uid);
      for (const p of rawState().playlists) {
        const c: Change = { kind: 'playlist', p };
        if (!entries.has(changeKey(c))) remember(uid, c);
      }
    }
    await drain(s, true);
    check(s);
    if ([...pending(uid).values()].some(({ change }) => change.kind !== 'playlist' || !localOnly(change.p))) {
      throw new Error(t('还有改动没同步，请联网后再退出', 'Some changes are not synced yet. Reconnect before signing out.'));
    }
    stop(s);
    await signOut(uid);
    if (current === s || !current) clearView(uid);
    if (current === s) { current = null; me = null; }
  } catch (e) {
    if (current === s && me?.id === uid) { s.closing = undefined; if (!s.active) activate(me); }
    throw e;
  }
}

export async function deleteAccountAndClear() {
  const s = current, uid = me?.id;
  if (!s || !uid || s.user.id !== uid) throw new Error(t('请先登录', 'Please sign in first'));
  s.closing = 'delete';
  stop(s);
  let completed = false;
  try {
    await withAccountDeletion(uid, () => {
      if (current !== s || me?.id !== uid || (get(LINKED) !== uid && !accountFence(uid).startsWith('clean!:'))) {
        throw new Error(t('登录账号已改变，请重新确认', 'Your signed-in account changed. Please confirm again.'));
      }
    }, async () => {
      await forgetAccountData(uid);
      // Strict removals: a failed disk cleanup must be retried before releasing the fence.
      const ownedKeys = [...keys(pendingKey(uid) + ':', true), stateKey(uid), pendingKey(uid), revisionKey(uid), 'tovcore:reco-taste:' + uid];
      for (const key of ownedKeys) { localStorage.removeItem(key); fallback.delete(key); }
      if (fallback.get(LINKED) === uid) fallback.delete(LINKED);
      forgetStoredAccount(uid);
      if (current === s && me?.id === uid) await signOut(uid);
    });
    completed = true;
  } finally {
    if (current === s && me?.id === uid) {
      s.closing = undefined;
      if (completed) { current = null; me = null; }
      else if (!isAccountDeletionPending(uid)) activate(me);
    }
  }
}
