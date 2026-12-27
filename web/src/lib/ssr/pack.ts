// 构建时把每页要的数据按编号哈希分片、gzip 压好（D-132），由 pages/ssr-data/ 下的端点写成 /ssr-data/<kind>/<分片>.bin。
// 文件内容：gzip 过的 JSON {编号: 数据}。线上 functions/_ssr/serve.ts 取出来解压。
import { gzipSync } from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { SHARDS, shardOf, shardName, type Kind } from './shard.ts';
import { cacheDir, inputFingerprint } from './shard-cache.ts';

export function shardPaths<T>(kind: Kind, items: () => Iterable<[string, T]>, fingerprintOf?: () => unknown) {
  // 增量复用（D-521）：指纹没变就直接拿上次同指纹生成的文件
  let dir: string | null | undefined;
  const cached = () => {
    if (dir !== undefined) return dir;
    const base = fingerprintOf && cacheDir();
    dir = base ? path.join(base, kind, inputFingerprint(fingerprintOf!)) : null;
    if (dir) fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  let groups: Map<number, [string, T][]> | null = null;
  const all = () => {
    if (groups) return groups;
    groups = new Map();
    for (const [k, v] of items()) {
      const n = shardOf(k, SHARDS[kind]);
      (groups.get(n) ?? groups.set(n, []).get(n)!).push([k, v]);
    }
    return groups;
  };
  return {
    paths: () => Array.from({ length: SHARDS[kind] }, (_, n) => ({ params: { n: shardName(n) }, props: { n } })),
    file: (n: number, view: (v: T) => unknown) => {
      const d = cached(), f = d && path.join(d, shardName(n) + '.bin');
      if (f && fs.existsSync(f)) return new Response(fs.readFileSync(f), { headers: { 'content-type': 'application/octet-stream' } });
      const obj: Record<string, unknown> = {};
      for (const [k, v] of all().get(n) ?? []) obj[k] = view(v);
      const bytes = gzipSync(Buffer.from(JSON.stringify(obj)), { level: 9 });
      if (f) { fs.writeFileSync(f + '.tmp', bytes); fs.renameSync(f + '.tmp', f); }
      return new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } });
    },
  };
}
