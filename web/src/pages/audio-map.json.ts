// 浏览器端音频与屏蔽映射（按需懒加载 + IndexedDB 内容指纹缓存），从首屏 JS 包（原 421KB）抽离
import noAudio from '../../../data/no-audio.json';
import youtube from '../../../data/youtube.json';
import channelYoutube from '../../../data/channel-youtube.json';
import zanmeiYoutube from '../../../data/zanmei-youtube-web.json';
import bethelData from '../../../data/bethel.json';

const uyFiles = Object.values(
  import.meta.glob('../../../data/user-youtube.json', { eager: true, import: 'default' }),
) as Array<Record<string, [string, string]>>;
const userYoutube = uyFiles[0] ?? {};

export function GET() {
  const chList: string[] = [];
  const chIdx = new Map<string, number>();
  const intern = (name: string): number => {
    const clean = name || '';
    if (!clean) return -1;
    let idx = chIdx.get(clean);
    if (idx === undefined) {
      idx = chList.length;
      chList.push(clean);
      chIdx.set(clean, idx);
    }
    return idx;
  };

  const yt: Record<string, [string, number]> = {};
  for (const [k, v] of Object.entries(youtube as Record<string, { id?: string; channel?: string }>)) {
    if (v?.id) yt[k.slice(0, 8)] = [v.id, intern(v.channel || '')];
  }

  const cy: Record<string, number> = {};
  for (const [vid, channel] of Object.entries(channelYoutube as Record<string, string>)) {
    cy[vid] = intern(channel || '');
  }

  const zy = zanmeiYoutube as unknown as { c: string[]; v: Record<string, [string, number]> };
  const bethelSongs = Object.keys((bethelData as unknown as { songs?: Record<string, number> }).songs ?? {});

  return new Response(
    JSON.stringify({
      na: noAudio,
      ch: chList,
      yt,
      cy,
      zy,
      bh: bethelSongs,
      uy: userYoutube,
    }),
    { headers: { 'Content-Type': 'application/json; charset=utf-8' } },
  );
}
