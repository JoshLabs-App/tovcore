// 跟随别人的收听偏好（D-96）：TA 的「多听 / 不再听」（D-94）默认公开；跟随要登录。
// 我跟随的人和他们的偏好存一份在本机（tovcore:follows），player.ts 排队列、音乐页推荐听听同步读；登录后从数据库刷新。
import { getClient, getUser, onAuthChange } from './auth';
import { t } from './i18n';
import { toast } from './store';

/** social = 关注（看 TA 的帖子 / 动态），radio = 跟随电台（TA 的收藏 / 不再听混进我的推荐）（D-445）；旧缓存没有这两项按都开 */
export interface Followee { code: string; name: string; more: string[]; skip: string[]; social?: boolean; radio?: boolean }
export interface Listener { code: string; name: string; mine: boolean; public: boolean; following: boolean; radio_following?: boolean; has_radio?: boolean; followers: number; more: string[]; skip: string[] }
export interface ListenerRow { code: string; name: string; followers: number; moreN: number; more: string[] }

const KEY = 'tovcore:follows';
let list: Followee[] = (() => { try { const x = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(x) ? x : []; } catch { return []; } })();
let moreSet = new Set<string>(), skipSet = new Set<string>();
const isRadio = (f: Followee) => f.radio !== false;
const index = () => { moreSet = new Set(list.filter(isRadio).flatMap((f) => f.more)); skipSet = new Set(list.filter(isRadio).flatMap((f) => f.skip)); };
index();
function put(next: Followee[]) {
  list = next;
  index();
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {}
  window.dispatchEvent(new CustomEvent('tovcore:follows'));
}

export const follows = () => list;
/** 跟随电台的人（首页 / 音乐页「跟着 TA 听」） */
export const radioFollows = () => list.filter(isRadio);
/** 关注了 TA（D-445） */
export const isFollowing = (code: string) => list.some((f) => f.code === code && f.social !== false);
/** 跟随 TA 的电台（D-445） */
export const isRadioFollowing = (code: string) => list.some((f) => f.code === code && isRadio(f));
/** 我跟随的人里有谁标了多听 / 不再听 */
export const followedMore = (id: string) => moreSet.has(id);
export const followedSkip = (id: string) => skipSet.has(id);

export async function refresh() {
  if (!getUser()) { if (list.length) put([]); return; }
  try {
    const sb = await getClient();
    const { data, error } = await sb.rpc('tovcore_my_follows');
    if (error) throw error;
    put((data ?? []).map((r: any) => ({ code: r.code, name: r.name, more: r.more ?? [], skip: r.skip ?? [], social: r.social !== false, radio: r.radio !== false })));
  } catch (e) { console.warn('[follow] 读取失败', e); }
}
onAuthChange(() => { refresh(); });

/** 关注 / 取消（D-445：只看 TA 的帖子和动态，不影响我的歌）；没登录提示先登录，返回 null */
export async function setFollow(code: string, on: boolean): Promise<boolean | null> {
  const r = await setKind(code, 'social', on, t('先登录，才能关注', 'Sign in to follow'));
  if (r !== null) toast(on ? t('已关注：社区「关注的人」里能看到 TA 的帖子', 'Following: their posts show up under Following in Community') : t('已取消关注', 'Unfollowed'));
  return r;
}
/** 跟随 TA 的电台 / 取消（D-445，原 D-96 的跟随）：TA 的收藏混进我的推荐和随机播放 */
export async function setRadioFollow(code: string, on: boolean): Promise<boolean | null> {
  const r = await setKind(code, 'radio', on, t('先登录，才能跟随', 'Sign in to follow their radio'));
  if (r !== null) toast(on ? t('已跟随 TA 的电台：TA 的收藏会混进你的推荐和随机播放', 'Following their radio: their picks now mix into your recommendations') : t('已取消跟随电台', 'Stopped following their radio'));
  return r;
}
async function setKind(code: string, kind: 'social' | 'radio', on: boolean, login: string): Promise<boolean | null> {
  if (!getUser()) {
    toast(login);
    document.getElementById('auth-btn')?.click();
    return null;
  }
  const sb = await getClient();
  const { error } = await sb.rpc('tovcore_follow_set', { code, kind, on_: on });
  if (error) { toast(t('没连上，稍后再试', 'Couldn’t connect. Try again later')); return null; }
  await refresh();
  return on;
}

/** 听 TA 的电台 / 套用（D-445）：TA 的电台风格、长期口味、收藏、不再听；TA 不公开或找不到返回 null */
export async function listenerRadio(code: string): Promise<any | null> {
  try { const sb = await getClient(); const { data, error } = await sb.rpc('tovcore_listener_radio', { code }); return error ? null : data ?? null; }
  catch { return null; }
}

export async function getListener(code: string): Promise<Listener | null> {
  const sb = await getClient();
  const { data, error } = await sb.rpc('tovcore_listener', { code });
  if (error) throw error;
  return data ? { ...data, mine: !!data.mine, followers: Number(data.followers) || 0, more: data.more ?? [], skip: data.skip ?? [] } : null;
}

export async function listListeners(lim = 24): Promise<ListenerRow[]> {
  const sb = await getClient();
  const { data, error } = await sb.rpc('tovcore_listeners', { lim });
  if (error) throw error;
  return (data ?? []).map((r: any) => ({ code: r.code, name: r.name, followers: Number(r.followers) || 0, moreN: Number(r.more_n) || 0, more: r.more ?? [] }));
}
