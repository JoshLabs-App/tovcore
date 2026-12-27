#!/usr/bin/env node
/**
 * 共用组件副本防私改门禁（01AskBible D-392）。
 * 正本在 01AskBible 仓库 components/shared/，这里的副本由那边的 `npm run shared:sync` 写入，
 * 每个副本目录带 shared.lock.json（文件名 → sha256）；内容对不上、多文件、少文件都不过。
 * 本文件自己也是分发来的，不要在这里改。
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bases = ['src/shared', 'kernel/src/shared', 'v2/shared/family'].map((p) => join(root, p)).filter((p) => existsSync(p));
const fails = [];
let checked = 0;

for (const dir of bases.flatMap((base) => readdirSync(base).map((name) => join(base, name)))) {
  const name = relative(root, dir);
  if (!statSync(dir).isDirectory()) continue;
  const lockPath = join(dir, 'shared.lock.json');
  if (!existsSync(lockPath)) {
    fails.push(`${name} 缺 shared.lock.json`);
    continue;
  }
  const { files } = JSON.parse(readFileSync(lockPath, 'utf8'));
  for (const file of readdirSync(dir)) {
    if (file !== 'shared.lock.json' && !(file in files)) fails.push(`${name}/${file} 不是分发来的文件`);
  }
  for (const [file, hash] of Object.entries(files)) {
    checked += 1;
    const path = join(dir, file);
    const now = existsSync(path) ? createHash('sha256').update(readFileSync(path)).digest('hex') : '缺失';
    if (now !== hash) fails.push(`${name}/${file} 被改过或缺失`);
  }
}

if (!checked) fails.push('没有任何共用组件副本');
if (fails.length) {
  console.error(`[shared-ui] 共用组件副本不能在本仓库改，请改 01AskBible components/shared/ 再跑 npm run shared:sync：\n  ${fails.join('\n  ')}`);
  process.exit(1);
}
console.log(`[shared-ui] 通过：${checked} 个共用文件与正本一致`);
