// 公开歌单（D-54）：歌单按「公开」才公开，短链接 /p/<6 位短码>；公开读只走数据库的 security definer 函数。
import { getClient, getUser, withOwnerWrite, accountWriteOwner, checkOwner } from './auth';
import { t, lang } from './i18n';
import { randomNickname, nicknameBatch } from '../lib/nickname';
import { cleanPlan, type Plan } from './plan';
import { PLAYLIST_LIMIT, playlistLimitMessage, type Playlist } from './store';
import { ensureBlocks, isBlockedUser } from './blocks';

export interface PublicPlaylist {
  code: string; name: string; songs: string[]; plan?: Plan; published: number; author: string; authorCode?: string; forks?: number; mine?: boolean;
}
const fromRow = (r: any): PublicPlaylist => ({
  code: r.public_id, name: r.name, songs: r.song_ids ?? [], published: Date.parse(r.published_at), author: r.author_name,
  ...(r.author_code ? { authorCode: r.author_code } : {}),
  ...(r.plan ? { plan: cleanPlan(r.plan) } : {}),
  ...(r.forks != null ? { forks: Number(r.forks) } : {}),
  ...(r.mine != null ? { mine: !!r.mine } : {}),
});

export const publicUrl = (code: string) => `${location.origin}/p/${code}`;
export const profileUrl = (code: string) => `${location.origin}/u/${code}`;
export const isCode = (x: string) => /^[a-z0-9]{6}$/.test(x);

export async function getPublic(code: string): Promise<PublicPlaylist | null> {
  const sb = await getClient();
  const { data, error } = await sb.rpc('tovcore_public_playlist', { code });
  if (error) throw error;
  return data?.[0] ? fromRow(data[0]) : null;
}

export async function listPublic(since?: Date, lim = 100): Promise<PublicPlaylist[]> {
  const sb = await getClient();
  const [{ data, error }] = await Promise.all([sb.rpc('tovcore_public_playlists', { ...(since ? { since: since.toISOString() } : {}), lim }), ensureBlocks()]);
  if (error) throw error;
  return (data ?? []).map(fromRow).filter((p: PublicPlaylist) => !isBlockedUser(p.authorCode)); // 屏蔽的人（O-133）
}

/** 个人页（D-60）：名字 + 这个人公开的歌单；短码不存在返回 null */
export async function getProfile(code: string): Promise<{ name: string; mine: boolean; playlists: PublicPlaylist[] } | null> {
  const sb = await getClient();
  const { data, error } = await sb.rpc('tovcore_profile', { code });
  if (error) throw error;
  return data ? { name: data.name, mine: !!data.mine, playlists: (data.playlists ?? []).map(fromRow) } : null;
}

/** 我的个人短码（没有就分配）和公开署名 */
export async function myProfile(): Promise<{ code: string; name: string }> {
  const u = getUser();
  if (!u) throw new Error('not signed in');
  const sb = await getClient();
  const { data: code, error } = await sb.rpc('tovcore_my_profile_code');
  if (error) throw error;
  const { data } = await sb.from('tovcore_users').select('display_name').eq('user_id', u.id).single();
  return { code: code as string, name: (data?.display_name ?? '').trim() };
}

// 查重最多等 2 秒，网络慢就不查（允许重名），选名字框不卡
const takenNames = async (names: string[]) => {
  const sb = await getClient();
  const q = sb.rpc('tovcore_names_taken', { names }).then(({ data, error }) => { if (error) throw error; return (data ?? []) as string[]; });
  return Promise.race([q, new Promise<string[]>((_, no) => setTimeout(() => no(new Error('timeout')), 2000))]);
};

/** D-117：随机一个没人用的可爱名字（「哼歌的麻雀」），查重失败就不查 */
export const newNickname = () => randomNickname(lang(), takenNames);

/** 选名字框（D-121）：列 6 个自动名点选、「换一组」、也可以自己起名。取消返回 null */
export function nameDialog(msg: string, initial: string): Promise<string | null> {
  const d = document.createElement('dialog');
  d.className = 'name-dlg';
  d.innerHTML = `<form method="dialog">
    <p class="nd-msg"></p>
    <div class="nd-picks" role="list"></div>
    <button type="button" class="nd-dice"></button>
    <input name="n" maxlength="40" autocomplete="off" />
    <p class="nd-act"><button value="cancel" class="btn nd-no"></button><button value="ok" class="btn btn--primary nd-ok"></button></p>
  </form>`;
  const q = <T extends HTMLElement>(sel: string) => d.querySelector(sel) as T;
  q('.nd-msg').textContent = msg;
  q('.nd-dice').textContent = t('换一组', 'Show others');
  q('.nd-no').textContent = t('取消', 'Cancel');
  q('.nd-ok').textContent = t('就用这个', 'Use this name');
  const input = q<HTMLInputElement>('input');
  input.placeholder = t('或者自己起个名', 'Or type your own');
  input.value = initial;
  const picks = q('.nd-picks');
  const mark = () => picks.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.textContent === input.value.trim()));
  const render = (names: string[]) => {
    picks.replaceChildren(...names.map((n) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'nd-pick'; b.textContent = n; b.setAttribute('role', 'listitem');
      b.addEventListener('click', () => { input.value = n; mark(); });
      return b;
    }));
    mark();
  };
  let round = 0;
  // 先立刻列 6 个，查重回来再把已有人用的换掉（网络慢也不卡）
  const fill = () => {
    const my = ++round;
    let names = nicknameBatch(lang(), 6);
    render(names);
    takenNames(names).then((used) => {
      if (my !== round || !used.length) return;
      const fresh = nicknameBatch(lang(), used.length, [...names, ...used]);
      names = names.map((n) => (used.includes(n) ? fresh.shift() ?? n : n));
      render(names);
    }).catch(() => {});
  };
  q('.nd-dice').addEventListener('click', fill);
  input.addEventListener('input', mark);
  document.body.append(d);
  d.showModal();
  input.blur();
  fill();
  if (!input.value.trim()) { input.value = picks.querySelector('button')?.textContent ?? ''; mark(); }
  return new Promise((res) => d.addEventListener('close', () => {
    const v = d.returnValue === 'ok' ? input.value.trim() : '';
    d.remove();
    res(v || null);
  }));
}

/** D-121：第一次登录（刚建账号）弹选名字框。D-185：只有这里和主动改名时问名字，发布 / 多听都不再问 */
export async function askNameAfterSignup(initial: string) {
  const u = getUser();
  if (!u) return;
  const n = await nameDialog(t(
    '给自己选个名字吧！别人在「大家在听」、公开歌单里看到的就是它。点一个喜欢的，或者换一组、自己起：',
    'Pick a name! Others see it under “Others are listening” and on your public playlists. Tap one you like, show others, or type your own:',
  ), initial);
  if (n == null || getUser()?.id !== u.id) return;
  if (n !== initial) await setDisplayName(n);
}

export async function setDisplayName(name: string) {
  const u = getUser();
  if (!u) throw new Error('not signed in');
  const sb = await getClient();
  const { error } = await sb.from('tovcore_users').update({ display_name: name.trim().slice(0, 40) || null }).eq('user_id', u.id);
  if (error) throw error;
}

/** 只覆盖等时或更老的云端版本。没有行时只插入，不覆盖刚从另一台设备传来的墓碑。 */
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
function hasPrivateUpload(p: Playlist): boolean {
  const ext = (p.plan as { ext?: Record<string, { k?: string; u?: string }> } | undefined)?.ext;
  if (!ext || typeof ext !== 'object') return false;
  return Object.entries(ext).some(([id, v]) =>
    id.startsWith('u:') && (v?.k === 'upload' || /^https:\/\/(?:dl\.tovcore\.com|tovcore-media\.joshlabs\.app)\/(?:user-audio|originals)\//i.test(v?.u ?? ''))
  );
}

export async function writeCloudPlaylist(uid: string, p: Playlist, check: () => void): Promise<boolean> {
  if (!p.deleted && p.songs.length > PLAYLIST_LIMIT) throw new Error(playlistLimitMessage());
  if (!p.deleted && p.plan && utf8Bytes(JSON.stringify(p.plan)) > 16_000) {
    throw new Error(t('这张歌单的附加歌词或曲目信息超出云端上限，请精简后再同步', 'This playlist’s metadata exceeds the cloud limit; trim optional lyrics and try again.'));
  }
  if (!p.deleted && hasPrivateUpload(p)) {
    throw new Error(t('含自传音频的歌单仅限本机和小组电视播放，不会公开分享', 'Playlists with personal uploaded audio stay on this device for local & TV playback and cannot be published.'));
  }
  const sb = await getClient();
  const values = {
    name: [...p.name].slice(0, 100).join(''), song_ids: p.songs.length > PLAYLIST_LIMIT ? [] : p.songs,
    plan: p.plan ?? null, forked_from: p.forkedFrom ?? null,
    updated_at: new Date(p.updated).toISOString(), deleted_at: p.deleted ? new Date(p.deleted).toISOString() : null,
  };
  check();
  const updated = await sb.from('tovcore_playlists').update(values).eq('user_id', uid).eq('id', p.id)
    .lte('updated_at', values.updated_at).select('id');
  if (updated.error) throw updated.error;
  if (updated.data?.length) return true;
  check();
  const inserted = await sb.from('tovcore_playlists').upsert({ user_id: uid, id: p.id, ...values },
    { onConflict: 'user_id,id', ignoreDuplicates: true }).select('id');
  if (inserted.error) throw inserted.error;
  return !!inserted.data?.length;
}

/** 公开 / 撤回。先把这份歌单写进库（同步可能还没推上去），再调函数；返回短码 */
export async function setPublished(p: Playlist, publish: boolean): Promise<string> {
  const owner = accountWriteOwner(), uid = owner.uid;
  const check = () => checkOwner(owner);
  return withOwnerWrite(owner, async (sb, token) => {
    if (!await writeCloudPlaylist(uid, p, check)) throw new Error(t('另一台设备已更新这张歌单', 'This playlist was updated on another device.'));
    check();
    const { data, error } = await sb.rpc('tovcore_publish_playlist', { pid: p.id, publish }).setHeader('Authorization', `Bearer ${token}`);
    if (error) throw error;
    check();
    return data as string;
  });
}

/** 本周一 0 点（本地时间）：「这周大家的歌单」从这里算 */
export function weekStart(d = new Date()) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

/** D-208 / D-209 短码改成 6 位数字：旧字母码换成新码，换到了就跳过去（返回 true，调用方不用再画）；rpc 默认查歌单，个人页传 tovcore_profile_new_code */
export async function redirectOldCode(code: string, to: (c: string) => string, rpc = 'tovcore_playlist_new_code'): Promise<boolean> {
  if (!/[a-z]/.test(code)) return false;
  try {
    const { data } = await (await getClient()).rpc(rpc, { code });
    if (typeof data === 'string' && data) { location.replace(to(data) + location.hash); return true; }
  } catch { /* 网络失败：照旧用旧码读，读不到再报错 */ }
  return false;
}
