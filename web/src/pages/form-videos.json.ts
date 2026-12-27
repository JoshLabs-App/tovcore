// 歌词 / 歌谱专区：按需拉视频目录，不把几千首数据塞进分类页。
import { songs } from '../lib/songs';
import { youtubeOf, videoForm } from '../lib/youtube';
import { audioId } from '../lib/audio';
import { tagsOf, SCENES } from '../lib/tempo';
import taxonomy from '../../../data/taxonomy.json';

export function GET() {
  const rows = songs.flatMap((s) => {
    const video = youtubeOf(s); if (!video) return [];
    const tags = tagsOf(s.id, audioId(s.id), s.topics);
    return [[s.id, s.title, s.artist, s.evaluation?.theology ?? null, video.id, videoForm(video.id), tags.themes ?? [], tags.scenes ?? []]];
  }).sort((a, b) => Number(b[3] ?? -1) - Number(a[3] ?? -1));
  return Response.json({ rows, cats: [
    ...Object.entries(SCENES).map(([key, v]) => [`s:${key}`, v.zh, v.en]),
    ...taxonomy.themes.map((t) => [`t:${t.code}`, t.zh, t.en]),
  ] });
}
