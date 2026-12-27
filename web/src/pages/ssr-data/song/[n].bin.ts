// 歌曲页数据分片（D-132）：/ssr-data/song/<分片>.bin，functions/song/[[path]].ts 读它现做歌曲页
import type { APIRoute } from 'astro';
import { songs } from '../../../lib/songs';
import { songView } from '../../../lib/ssr/song-view';
import { shardPaths } from '../../../lib/ssr/pack';

const packed = shardPaths('song', () => songs.map((s): [string, typeof s] => [s.id, s]), () => songs);
export const getStaticPaths = packed.paths;
export const GET: APIRoute = ({ props }) => packed.file(props.n as number, songView);
