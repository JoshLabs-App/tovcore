// 打开时才生成的页面（D-132）的数据分片：构建时（pages/ssr-data/*）按编号哈希分进 N 个文件，
// 线上 Function（functions/_ssr/serve.ts）按同一个哈希找文件。两边都 import 这里，改分片数只改这一处。
// 分片多 = 每次请求要解压、解析的数据少（免费版每次请求 10ms CPU）；文件数不随歌数涨（Pages 上限 2 万个文件）。
export const SHARDS = { song: 2048, v: 256, list: 512 } as const;
export type Kind = keyof typeof SHARDS;

export function shardOf(key: string, n: number): number {
  let h = 0x811c9dc5; // FNV-1a 32 位
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0) % n;
}
export const shardName = (n: number) => String(n).padStart(4, '0');
