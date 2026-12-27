// 经文页数据分片（D-132）：/ssr-data/v/<分片>.bin，functions/v/[[path]].ts 读它现做经文页
import type { APIRoute } from 'astro';
import { verseSongs } from '../../../lib/verses';
import { verseView } from '../../../lib/ssr/list-view';
import { shardPaths } from '../../../lib/ssr/pack';

const packed = shardPaths('v', () => verseSongs().map((v): [string, typeof v] => [v.slug, v]));
export const getStaticPaths = packed.paths;
export const GET: APIRoute = ({ props }) => packed.file(props.n as number, verseView);
