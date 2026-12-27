// 分类页（主题 / 音乐人 / 书卷，键 <kind>/<slug>/<页码>）和全部歌曲（键 songs/<zh|en>/<页码>）的数据分片（D-132）
import type { APIRoute } from 'astro';
import { allListPages, allSongsPages } from '../../../lib/ssr/list-view';
import { shardPaths } from '../../../lib/ssr/pack';

const packed = shardPaths('list', () => [...allListPages(), ...allSongsPages().map(([k, v]): [string, unknown] => [`songs/${k}`, v])]);
export const getStaticPaths = packed.paths;
export const GET: APIRoute = ({ props }) => packed.file(props.n as number, (v) => v);
