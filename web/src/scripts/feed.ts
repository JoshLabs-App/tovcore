// 动态流（D-130）：正在听 / 收藏 / 多听 / 点赞 / 公开歌单 / 往歌单加歌 / 发布歌词。
// 谁的动态显示跟「偏好公开」开关走（D-96）；正在听由 player.ts 开始放一首歌时上报，10 分钟没动静就消失。
import { accountWriteOwner, getClient, getUser, withOwnerWrite, type AccountWriteOwner } from './auth';

export type FeedKind = 'now' | 'favorite' | 'more' | 'like' | 'playlist' | 'add' | 'lyrics'
  | 'lyrics_edit' | 'objection' | 'original' | 'link' // v2（D-380）
  | 'post' | 'reply' // v3（D-381）
  | 'tag' | 'version' | 'join'; // v4（D-389）：标歌每人每天一条；版本 ♡ 的版本编号 / 音乐人放在 playlistId / playlistName；join 新人加入（v5，D-417）
export interface FeedItem {
  kind: FeedKind; at: string; code: string; name: string; mine: boolean;
  songs: string[]; n: number; playlistId: string | null; playlistName: string | null; lang: string | null;
}

export async function listFeed(lim = 30, before?: string): Promise<FeedItem[]> {
  const sb = await getClient();
  const { data, error } = await sb.rpc('tovcore_feed', { lim, before: before ?? null, v: 5 }); // v2：异议 / 原创 / 歌词修订 / 视频链接（D-380）；v3：发帖 / 回复（D-381）；v4：标歌 / 版本 ♡（D-389）；v5：新人加入（D-417）
  if (error) throw error;
  return (data ?? []).map((r: any) => ({
    kind: r.kind, at: r.at, code: r.code, name: r.name, mine: !!r.mine, songs: r.songs ?? [], n: Number(r.n) || 0,
    playlistId: r.playlist_id, playlistName: r.playlist_name, lang: r.lang,
  }));
}

// 正在听：同一首只报一次；暂停 / 停了 2 分钟还没继续就报「停了」
let sent: string | null = null, sentOwner = '', stopTimer = 0;
async function send(id: string | null, owner: AccountWriteOwner) {
  if (owner.uid === sentOwner && id === sent) return;
  sentOwner = owner.uid; sent = id;
  try {
    await withOwnerWrite(owner, async (sb, token) => {
      await sb.rpc('tovcore_set_now_playing', { p_song_id: id }).setHeader('Authorization', `Bearer ${token}`);
    });
  } catch { /* Presence is optional when offline or closing the account. */ }
}
export function reportPlaying(id: string | null, playing: boolean) {
  clearTimeout(stopTimer);
  if (!getUser()) return;
  let owner;
  try { owner = accountWriteOwner(); } catch { return; }
  if (id && playing) void send(id, owner);
  else if (sent) stopTimer = window.setTimeout(() => { void send(null, owner); }, 120_000);
}

/** 「3 分钟前」 */
export function ago(at: string, zh: boolean) {
  const s = Math.max(0, (Date.now() - Date.parse(at)) / 1000);
  if (s < 60) return zh ? '刚刚' : 'just now';
  const m = Math.floor(s / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (m < 60) return zh ? `${m} 分钟前` : `${m}m ago`;
  if (h < 24) return zh ? `${h} 小时前` : `${h}h ago`;
  return zh ? `${d} 天前` : `${d}d ago`;
}
