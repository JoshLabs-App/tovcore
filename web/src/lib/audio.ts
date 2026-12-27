// 哪些歌能播（D-59 / D-63）：爱赞美来的中文歌（编号纯数字），去掉爱赞美本身没音频的（只回 432 字节空 mp3，
// 播了会一闪就跳下一首）。名单由 harvest/audio.py 生成到 data/no-audio.json，新抓了歌要重跑。
// 评鉴过的 10 首网址是 t01…t10，音源按 data/trial-zanmei.json 对到的爱赞美编号取（O-38 / D-115）。
// 英文歌（编号 en-<录音 id 前 8 位>）放官方频道的 YouTube 视频（D-62 / D-125），data/youtube.json 按 MusicBrainz 录音 id 记。
// 官方频道收的新歌（编号 yt-<视频 id>，D-138）也放 YouTube，data/channel-youtube.json 记「视频 id → 频道名」。
import noAudio from '../../../data/no-audio.json';
import trialZanmei from '../../../data/trial-zanmei.json';
import youtube from '../../../data/youtube.json';
import channelYoutube from '../../../data/channel-youtube.json';
// 热门第一阶在爱赞美的歌也挂官方视频（D-159），和爱赞美 mp3 两个源并存，播放页可切换
import zanmeiYoutube from '../../../data/zanmei-youtube-web.json';
import youtubeOnly from '../../../data/youtube-only.json';
// 伯特利体系的歌不播放（D-428）：harvest/bethel.py 生成的编号表，mp3、官方视频、用户添加的视频一律不给
import bethelData from '../../../data/bethel.json';
// 开关在 data/bethel-switch.json：play = false 关（现在），true 恢复播放（名单照旧只用来标注）
import { play as bethelPlay } from '../../../data/bethel-switch.json';
import { matchesBethelKeywords } from './ext-tracks';

const bethelRaw = bethelData as unknown as { artists?: Record<string, unknown>; songs: Record<string, number> };
const bethelSongs = bethelRaw.songs ?? {};
export const BETHEL_ARTISTS = Object.keys(bethelRaw.artists ?? {});
const BETHEL = new Set(bethelPlay ? [] : Object.keys(bethelSongs));
/** 伯特利体系（D-428）且开关关着：不给任何音源 */
export const isBethel = (id: string) => BETHEL.has(id);

const NO = new Set((noAudio as number[]).map(String));
const TRIAL = trialZanmei as unknown as Record<string, { zanmei: number | null; audio: boolean }>;
const YT = new Map<string, { id: string; channel: string; user?: true }>(Object.entries(youtube as Record<string, { id?: string; channel?: string }>)
  .filter(([, v]) => v.id).map(([k, v]) => [`en-${k.slice(0, 8)}`, { id: v.id!, channel: v.channel || '' }]));
for (const [vid, channel] of Object.entries(channelYoutube as Record<string, string>)) YT.set(`yt-${vid}`, { id: vid, channel });
const ZY = zanmeiYoutube as unknown as { c: string[]; v: Record<string, [string, number]> };
for (const [zid, [vid, ci]] of Object.entries(ZY.v)) YT.set(zid, { id: vid, channel: ZY.c[ci] });

// 伯特利体系已知 YouTube 视频 ID 集合（防止外部链接绕过 D-428 禁播）
const BETHEL_VIDS = new Set<string>();
if (!bethelPlay) {
  for (const sid of BETHEL) {
    if (sid.startsWith('yt-') && sid.length === 14) BETHEL_VIDS.add(sid.slice(3));
    const hit = YT.get(sid);
    if (hit?.id) BETHEL_VIDS.add(hit.id);
  }
}
/** 外链 YouTube 视频 ID 是否属于伯特利体系且开关关闭 */
export const isBethelVid = (vid: string) => !!vid && !bethelPlay && BETHEL_VIDS.has(vid);
/** 检查歌名 / 作者 / 频道 / URL 是否命中伯特利黑名单（尊重 bethel-switch.json） */
export const isBethelText = (...fields: (string | undefined | null)[]) =>
  matchesBethelKeywords(fields, BETHEL_ARTISTS, bethelPlay);

// 反向索引：YouTube vid → 曲库歌曲 ID（优先主库编号，跳过伯特利禁播曲目）
const VID_TO_SONG = new Map<string, string>();
for (const [sid, info] of YT) {
  if (BETHEL.has(sid) || !info.id) continue;
  const prev = VID_TO_SONG.get(info.id);
  if (!prev || (prev.startsWith('yt-') && !sid.startsWith('yt-'))) VID_TO_SONG.set(info.id, sid);
}

// 用户添加的 YouTube 链接（D-172）：歌曲页读到后登记进来，没别的音源的歌也能排进队列播放；
// 存一份在浏览器里，刷新后队列里的这些歌照样能放（最多留 300 首）。
const UKEY = 'tovcore:user-yt';
const USER = new Set<string>(); // 哪些歌的 YouTube 是用户加的（可以被换成别的用户链接，官方的不换）
const loadUser = (): Record<string, [string, string]> => { try { return JSON.parse(localStorage.getItem(UKEY) || '{}'); } catch { return {}; } };
if (typeof localStorage !== 'undefined') for (const [sid, [vid, ch]] of Object.entries(loadUser())) if (!YT.has(sid)) { USER.add(sid); YT.set(sid, { id: vid, channel: ch, user: true }); if (!BETHEL.has(sid) && !VID_TO_SONG.has(vid)) VID_TO_SONG.set(vid, sid); }
/** 登记用户添加的 YouTube 视频为这首歌的音源（官方的优先，已有就不动；replace = 换成用户点的另一条） */
export const addUserYoutube = (songId: string, vid: string, by: string, replace = false) => {
  if (BETHEL.has(songId) || isBethelVid(vid)) return;
  if (YT.has(songId) && !(replace && USER.has(songId))) return;
  USER.add(songId);
  YT.set(songId, { id: vid, channel: by, user: true });
  if (!VID_TO_SONG.has(vid)) VID_TO_SONG.set(vid, songId);
  try { const m = loadUser(); delete m[songId]; m[songId] = [vid, by]; const ks = Object.keys(m); for (const k of ks.slice(0, Math.max(0, ks.length - 300))) delete m[k]; localStorage.setItem(UKEY, JSON.stringify(m)); } catch { /* 隐私模式 */ }
};
/** 歌曲编号 → 爱赞美编号（只给真有音频的；放不了返回空） */
// 只放 YouTube 官方视频、不放爱赞美 mp3 的歌（D-326，JOSHUA「如果赞美之泉的，全用 YOUTUBE 的」：
// 爱赞美挂在赞美之泉名下的音频不一定是他们唱的，如「耶和华祝福满满」是孙媛的）。名单由 harvest/zanmei_youtube.py save() 生成
const YT_ONLY = new Set<string>((youtubeOnly as { ids: string[] }).ids);
export const audioId = (id: string) => {
  if (YT_ONLY.has(id) || BETHEL.has(id)) return '';
  const t = TRIAL[id];
  if (t) return t.audio && t.zanmei ? String(t.zanmei) : '';
  return /^\d+$/.test(id) && !NO.has(id) ? id : '';
};
// 并进目录的用户 YouTube（D-174）：文件是部署前生成的、不进 git，没有也能构建（glob 找不到就是空）
const UY = Object.values(import.meta.glob('../../../data/user-youtube.json', { eager: true, import: 'default' }))[0] as Record<string, [string, string]> | undefined;
for (const [sid, [vid, by]] of Object.entries(UY ?? {})) if (!YT.has(sid) && !audioId(sid)) { USER.add(sid); YT.set(sid, { id: vid, channel: by, user: true }); if (!BETHEL.has(sid) && !VID_TO_SONG.has(vid)) VID_TO_SONG.set(vid, sid); }
/** 按 YouTube 视频 ID 反查已收录的曲库歌曲 ID */
export const songIdByYoutubeVid = (vid: string): string | null => (isBethelVid(vid) ? null : VID_TO_SONG.get(vid) ?? null);
/** 英文歌 / 官方频道新歌的官方 YouTube 视频：{ id, channel }，没有就 null；user = 用户添加的（channel 是添加人） */
export const youtubeOf = (id: string) => (BETHEL.has(id) ? null : YT.get(id) ?? null);
export const hasAudio = (id: string) => !!audioId(id) || !!youtubeOf(id);
/** 爱赞美 mp3 和官方 YouTube 两个源都有（D-159） */
export const bothSources = (id: string) => !!audioId(id) && !!youtubeOf(id);
