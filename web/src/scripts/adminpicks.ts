// 管理员推荐（JOSHUA 2026-10-24「管理员帐户有的推荐，就会全网加权，这样就不会多出另一个推荐出来」，同安卓 / iOS AdminPicks）：
// 管理员自己点的「点赞」= 推荐的歌、「收藏这个乐团」= 推荐的音乐人（库里函数从管理员的普通操作里取）；所有人都拉，电台里 ×ADMIN_PICK_BOOST、发现页最上面显示。没有单独的推荐键。
import { getClient } from './auth';

let picks = new Set<string>(), ok = false, loading: Promise<void> | null = null;
/** 推荐的音乐人按推荐先后（新的在前）、推荐的单首歌（新的在前；迁移 20261023020000 建表前拉不到，songsOk = false） */
let order: string[] = [], songs: string[] = [], songsOk = false;
export const hasPick = (artist: string) => picks.has(artist);
export const pickedArtists = () => order;
export const pickedSongs = () => songs;
export const songPicksReady = () => songsOk;
/** 电台加权：推荐的音乐人或推荐的这首歌 */
export const boosts = (id: string, artist: string) => picks.has(artist) || songs.includes(id);
export const picksReady = () => ok;
export function loadPicks(): Promise<void> {
  return (loading ??= getClient().then(async (c) => {
    const sr = await c.rpc('tovcore_song_recommends');
    if (!sr.error && Array.isArray(sr.data)) { songs = (sr.data as unknown[]).filter((a): a is string => typeof a === 'string' && !!a); songsOk = true; }
    const { data, error } = await c.rpc('tovcore_artist_recommends');
    if (error || !Array.isArray(data)) return;
    order = (data as unknown[]).filter((a): a is string => typeof a === 'string' && !!a).reverse();
    picks = new Set(order);
    ok = true;
  }).then(() => { window.dispatchEvent(new CustomEvent('tovcore:picks')); }, () => {}));
}
