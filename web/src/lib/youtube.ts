// 英文歌试听（D-62）：harvest/youtube.py 找到的官方频道视频，data/youtube.json 按 MusicBrainz 录音 id 记。
// 英文歌的歌曲编号是「en-」+ 录音 id 前 8 位（songs.ts），这里按前 8 位对。
import fs from 'node:fs';
import path from 'node:path';
import type { Song } from './songs';
import { audioId, isBethel } from './audio';

const file = path.resolve(process.cwd(), '..', 'data/youtube.json');
const raw: Record<string, { id?: string; channel?: string }> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
const BY_ID = new Map<string, { id: string; channel: string; user?: true }>(Object.entries(raw).filter(([, v]) => v.id).map(([k, v]) => [`en-${k.slice(0, 8)}`, v as { id: string; channel: string }]));
// 官方频道收的新歌（D-138）：编号就是 yt-<视频 id>，data/channel-youtube.json 记频道名
const chFile = path.resolve(process.cwd(), '..', 'data/channel-youtube.json');
const ch: Record<string, string> = fs.existsSync(chFile) ? JSON.parse(fs.readFileSync(chFile, 'utf8')) : {};
for (const [vid, channel] of Object.entries(ch)) BY_ID.set(`yt-${vid}`, { id: vid, channel });
// 赞美之泉儿童敬拜赞美（D-326 补 7）：data/sop-kids-songs.json 每条自带视频 id 和频道名
const kidsFile = path.resolve(process.cwd(), '..', 'data/sop-kids-songs.json');
for (const r of (fs.existsSync(kidsFile) ? JSON.parse(fs.readFileSync(kidsFile, 'utf8')).songs : []) as { youtube: string; channel: string }[])
  BY_ID.set(`yt-${r.youtube}`, { id: r.youtube, channel: r.channel });
// 热门第一阶在爱赞美的歌（D-159）：编号就是爱赞美编号，和 mp3 并存
const zyFile = path.resolve(process.cwd(), '..', 'data/zanmei-youtube-web.json');
const zy: { c: string[]; v: Record<string, [string, number]> } = fs.existsSync(zyFile) ? JSON.parse(fs.readFileSync(zyFile, 'utf8')) : { c: [], v: {} };
for (const [zid, [vid, ci]] of Object.entries(zy.v)) BY_ID.set(zid, { id: vid, channel: zy.c[ci] });

// 用户添加的 YouTube（D-174 / O-113 选 A）：部署前 harvest/user_youtube.py 从数据库取（满 7 天、0 举报，或编辑核实过），
// 只给没有爱赞美 mp3、也没有官方视频的歌；user = true，页面和播放器标「用户添加的链接」，不说官方频道
const uyFile = path.resolve(process.cwd(), '..', 'data/user-youtube.json');
const uy: Record<string, [string, string]> = fs.existsSync(uyFile) ? JSON.parse(fs.readFileSync(uyFile, 'utf8')) : {};
for (const [sid, [vid, by]] of Object.entries(uy)) if (!BY_ID.has(sid) && !audioId(sid)) BY_ID.set(sid, { id: vid, channel: by, user: true });

// 视频上传年 + 最高清晰度（D-436）：harvest/video_meta.py 写 data/video-meta.json {视频号: [年, 高度]}
const vmFile = path.resolve(process.cwd(), '..', 'data/video-meta.json');
const VM: Record<string, [number | null, number | null]> = fs.existsSync(vmFile) ? JSON.parse(fs.readFileSync(vmFile, 'utf8')) : {};
// 当前来源视频在平台的发布时间；不使用歌曲发行年或本站收录时间。
const datesFile = path.resolve(process.cwd(), '..', 'data/source-published.json');
const sourceDates: Record<string, string> = fs.existsSync(datesFile) ? JSON.parse(fs.readFileSync(datesFile, 'utf8')) : {};
export const videoPublished = (vid: string) => sourceDates[vid] || undefined;
/** 视频上传年（D-436），查不到 undefined */
export const videoYear = (vid: string) => VM[vid]?.[0] ?? undefined;
// 视频类型自动标（D-455）：harvest/video_form.py 按标题写 data/video-form.json {视频号: ['lyric' | 'chord']}；用户票优先，App 里合并
const vfFile = path.resolve(process.cwd(), '..', 'data/video-form.json');
const VF: Record<string, string[]> = fs.existsSync(vfFile) ? JSON.parse(fs.readFileSync(vfFile, 'utf8')) : {};
/** 按标题认出的视频类型（D-455），没认出是空数组 */
export const videoForm = (vid: string) => VF[vid] ?? [];
// ≤360p 的老视频也照常放（D-436 改，JOSHUA「360的也保留」），只标年份

/** 这首歌的 YouTube 视频（英文歌 / 官方频道新歌 / 用户添加的）：{ id, channel, user? }，没有就 null。 */
// 伯特利体系（D-428）的编号不给视频
export const youtubeOf = (s: Song) => (isBethel(s.id) ? null : [s.id, ...(s.mergedFrom ?? [])].filter((id) => !isBethel(id)).map((id) => BY_ID.get(id)).find(Boolean) ?? null); // 合并过的看旧编号（O-83）
/** 按编号查视频（演唱版本用，D-356：版本编号可能是爱赞美数字或 yt-<视频 id>） */
export const youtubeById = (id: string) => (isBethel(id) ? null : BY_ID.get(id) ?? null);
