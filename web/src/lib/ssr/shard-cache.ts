// 歌曲数据分片的增量复用（D-521）：只在部署脚本设了 TOVCORE_SSR_CACHE（缓存目录）时启用。
// 判断依据是一把「输入指纹」：生成代码（web/src/lib、web/src/pages/ssr-data、依赖锁）+ data/ 与 trial/results-local
// 里每个文件的内容 + 内存里整份歌曲目录。任何一样变了就整批重做；歌曲之间互相引用（相关歌、排名），所以不按单首复用。
// 强制全量：TOVCORE_SSR_CACHE=off 或不设。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd(), '..');
const PATHS = ['data', 'trial/results-local', 'web/src/lib', 'web/src/pages/ssr-data', 'web/package-lock.json'];

export function cacheDir(): string | null {
  const d = process.env.TOVCORE_SSR_CACHE;
  return d && d !== 'off' ? d : null;
}

export function inputFingerprint(extra: () => unknown): string {
  // Outside a git checkout (tarball/CI cache miss) fall back to empty:
  // fingerprint then rests on extra() alone instead of crashing the build.
  const git = (...a: string[]) => {
    try { return execFileSync('git', ['-C', ROOT, ...a], { maxBuffer: 1 << 30 }); }
    catch { return Buffer.alloc(0); }
  };
  const h = createHash('sha256');
  h.update(git('ls-files', '-s', '--', ...PATHS)); // 已提交内容的 blob 哈希
  // 改过没提交的、不进 git 的（部署时从库里拉的 data/*.json）：按实际内容算
  const loose = git('ls-files', '-z', '-m', '-o', '--exclude-standard', '--', ...PATHS).toString().split('\0').filter(Boolean).sort();
  for (const f of loose) { h.update(f + '\0'); try { h.update(fs.readFileSync(path.join(ROOT, f))); } catch { h.update('missing'); } }
  h.update(JSON.stringify(extra()));
  return h.digest('hex').slice(0, 24);
}
