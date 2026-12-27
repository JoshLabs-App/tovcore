// 交流区发帖（D-381，同 iOS Model/Posts.swift / 安卓 data/Posts.kt）：Cloudflare D1
import { getClient, getUser } from './auth';
import { t } from './i18n';

export interface Post {
  is_feedback?: boolean; screenshots?: string[];
  id: number; body: string; song: string | null; code: string | null; name: string; mine: boolean;
  created_at: string; edited_at: string | null; deleted: boolean; hidden: boolean; replies: number; amens: number; my_amen: boolean;
  tags?: string[]; scripture?: string | null; saved?: boolean; // 第二版（D-385）
}
export interface Floor {
  id: number; floor: number; body: string; deleted: boolean; hidden: boolean; code: string | null; name: string; mine: boolean;
  created_at: string; edited_at: string | null; amens: number; my_amen: boolean;
  quote: { floor: number; name: string; body: string } | null;
}
export interface Mention { post: number; floor: number; name: string; body: string; post_body: string; quoted: boolean; created_at: string; unread: boolean }

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const sb = await getClient();
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export type PostScope = 'all' | 'following' | 'saved' | 'user';
/** scope：all / following（我跟随的人）/ saved（我收藏的）/ user（code 那个人的）；tag 标签，q 正文关键字，before 翻页（D-385） */
export const listPosts = (lim = 30, song?: string | null, o: { tag?: string | null; q?: string | null; scope?: PostScope; code?: string | null; before?: string | null } = {}) =>
  rpc<Post[]>('tovcore_posts_list', { lim, before: o.before ?? null, p_song: song ?? null, p_tag: o.tag ?? null, p_q: o.q?.trim() || null, p_scope: o.scope ?? 'all', p_code: o.code ?? null }).then((x) => x ?? []);
export const savePost = (id: number, on: boolean) => rpc<boolean>('tovcore_post_save', { p_id: id, p_on: on });
/** 最近 60 天常用标签 */
export const topTags = () => rpc<{ tag: string }[]>('tovcore_post_tags_top', { lim: 12 }).then((x) => (x ?? []).map((r) => r.tag).filter(Boolean), () => [] as string[]);
export const moderatePost = (kind: 'post' | 'reply', id: number, hide: boolean) => rpc<void>('tovcore_post_moderate', { p_kind: kind, p_id: id, p_hide: hide });
export interface PostReport { kind: 'post' | 'reply'; id: number; post: number; n: number; body: string; author: string; hidden: boolean; reasons: (string | null)[] | null }
export const postReports = () => rpc<PostReport[]>('tovcore_post_reports_pending').then((x) => x ?? []);
/** 全部 9 种举报（D-478，同安卓 data/Reports.kt）：hide 下架 / ignore 没问题 / restore 恢复；停用账号 = tovcore_user_ban + hide */
export type Report = { kind: string; id: string; n: number; reasons: (string | null)[]; body: string | null; author: string | null; author_id: string | null;
  song: string | null; post: number | null; hidden: boolean; banned: boolean };
export const allReports = () => rpc<Report[]>('tovcore_reports_pending').then((x) => x ?? []);
export const reportCount = () => rpc<number>('tovcore_reports_pending_count').then((x) => x ?? 0);
export const reportAct = (r: Report, action: 'hide' | 'ignore' | 'restore') => rpc<void>('tovcore_report_act', { p_kind: r.kind, p_id: r.id, p_action: action });
export const banReported = async (r: Report) => {
  if (r.author_id) await rpc<number>('tovcore_user_ban', { p_user: r.author_id, p_reason: `举报：${r.kind} #${r.id}` });
  await reportAct(r, 'hide');
};
export const reportKindName = (k: string) => ({ lyric: ['歌词', 'Lyrics'], objection: ['异议', 'Objection'], artist_warning: ['音乐人提醒', 'Artist note'],
  correction: ['资料纠错', 'Correction'], original: ['原创', 'Original'], post: ['帖子', 'Post'], reply: ['回复', 'Reply'],
  revision: ['资料修改', 'Edit'], song_link: ['音源链接', 'Source link'] } as Record<string, [string, string]>)[k] ?? [k, k];
export const getPost = (id: number) => rpc<(Post & { floors: Floor[] }) | null>('tovcore_post_get', { p_id: id });
export const createPost = (body: string, song?: string | null, scripture?: string | null) => rpc<number>('tovcore_post_create', { p_body: body, p_song: song ?? null, p_scripture: scripture?.trim() || null });
export const replyPost = (post: number, body: string, quote?: number | null) => rpc<number>('tovcore_post_reply', { p_post: post, p_body: body, p_quote: quote ?? null });
export const editPost = (kind: 'post' | 'reply', id: number, body: string) => rpc<void>('tovcore_post_edit', { p_kind: kind, p_id: id, p_body: body });
export const deletePost = (kind: 'post' | 'reply', id: number) => rpc<void>('tovcore_post_delete', { p_kind: kind, p_id: id });
export const amenPost = (kind: 'post' | 'reply', id: number, on: boolean) => rpc<number>('tovcore_post_amen', { p_kind: kind, p_id: id, p_on: on });
export const reportPost = (kind: 'post' | 'reply', id: number, reason: string) => rpc<boolean>('tovcore_post_report', { p_kind: kind, p_id: id, p_reason: reason });
export const postUnread = async () => (getUser() ? rpc<number>('tovcore_post_unread').catch(() => 0) : 0);
export const mentions = () => rpc<Mention[]>('tovcore_post_mentions', { lim: 50 }).then((x) => x ?? []);
export const markSeen = () => rpc<void>('tovcore_post_mark_seen').catch(() => {});

/** 发帖函数抛出的错误码 → 给人看的话 */
export function postError(e: unknown): string {
  const m = String((e as { message?: string })?.message ?? e);
  const map: [string, string, string][] = [
    ['not_signed_in', '请先登录', 'Please sign in first'],
    ['banned', '你的账号已被停止发言', 'Your account can no longer post'],
    ['spam', '内容里不能有网址、电话、微信 / QQ 等联系方式', 'Links, phone numbers and contact handles aren’t allowed'],
    ['too_short', '再多写几个字', 'Write a little more'],
    ['rate_limited_hour', '这一小时发得太多了，稍后再试', 'Too many posts this hour — try again later'],
    ['rate_limited_day', '今天发的已经到上限了，明天再来', 'You’ve reached today’s limit — try again tomorrow'],
    ['duplicate', '刚刚已经发过一样的内容了', 'You just posted the same thing'],
    ['not_found', '这个帖子已经不在了', 'This post is no longer available'],
    ['own_item', '不能举报自己的内容', 'You can’t report your own post'],
    ['bad_value', '经文出处太长，或格式不对', 'The Scripture reference is too long or invalid'],
  ];
  const hit = map.find(([k]) => m.includes(k));
  return hit ? t(hit[1], hit[2]) : t('出错了，稍后再试', 'Something went wrong, try again later');
}

export const postUrl = (id: number | string) => `/t/${id}`;

export const listFeedback = (lim = 30, before: string | null = null, admin = false) =>
  rpc<Post[]>('tovcore_feedback_list', { lim, before, p_admin: admin }).then(x => x ?? []);
