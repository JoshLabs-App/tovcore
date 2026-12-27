#!/usr/bin/env node
/**
 * 从私有 R2 桶 tovcore-private 拉回已归档的生成/中间数据（见 docs/repo-archive.md）。
 * 归档是 main 某个提交的整仓快照 tar.gz；本脚本下载后先校验 SHA-256，
 * 再只解出指定路径（不带参数 = 清单 removed 里的全部路径）到仓库原位置。
 * 已存在的文件不覆盖（要覆盖先自己移走），免得盖掉本机新跑的结果。
 *
 * 用法：
 *   node scripts/fetch-repo-archive.mjs                 恢复清单里全部 removed 路径
 *   node scripts/fetch-repo-archive.mjs data/sub-review 只恢复这一条（可多个）
 *   node scripts/fetch-repo-archive.mjs --check         只校验清单与桶里对象大小，不下载
 *
 * 前提：本机 wrangler 已登录 Cloudflare（同 web/scripts/site-data.mjs 的用法）。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER_VERSION = '4.164.0'; // 同 web/scripts/preupload-pages-assets.mjs
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'repo-archive-manifest.json'), 'utf8'));
const archive = manifest.archives[0];
const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const wanted = args.filter((a) => !a.startsWith('--'));
// removed 条目里带中文说明的路径（如 trial/calib 那条）只取空格前的真路径
const removedPaths = manifest.removed.map((r) => r.path.split('（')[0]);
const targets = wanted.length ? wanted : removedPaths;
for (const t of targets) {
  if (t.includes('..') || path.isAbsolute(t)) {
    console.error(`✘ 路径不合法：${t}`);
    process.exit(2);
  }
}

function r2Get(key, file) {
  execFileSync('npx', ['-y', `wrangler@${WRANGLER_VERSION}`, 'r2', 'object', 'get',
    `${manifest.bucket}/${key}`, '--remote', '--file', file],
    { cwd: os.tmpdir(), stdio: ['ignore', 'inherit', 'inherit'], timeout: 900_000 });
}

if (checkOnly) {
  console.log(`清单：${manifest.bucket}/${archive.r2Key}`);
  console.log(`大小 ${archive.size} 字节，SHA-256 ${archive.sha256}`);
  console.log(`removed 共 ${manifest.removed.length} 条、${manifest.removed.reduce((s, r) => s + r.files, 0)} 个文件`);
  process.exit(0);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tovcore-archive-'));
try {
  const tar = path.join(dir, 'snapshot.tar.gz');
  console.log(`下载 ${manifest.bucket}/${archive.r2Key} …`);
  r2Get(archive.r2Key, tar);
  const buf = fs.readFileSync(tar);
  if (buf.length !== archive.size) throw new Error(`大小不一致 ${buf.length} != ${archive.size}`);
  const sha = createHash('sha256').update(buf).digest('hex');
  if (sha !== archive.sha256) throw new Error(`SHA-256 不一致：${sha}`);
  console.log('SHA-256 校验通过');
  for (const t of targets) {
    const dest = path.join(ROOT, t);
    // 只解这一条路径：tar 里是 <prefix><原路径>，解到临时目录再搬回原位；
    // 原位已有同名文件时不覆盖（trial/calib 保留了脚本，只补回队列数据）
    const member = archive.prefixInArchive + t;
    execFileSync('tar', ['-xzf', tar, '-C', dir, member], { stdio: 'inherit' });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(path.join(dir, member), dest, { recursive: true, force: false, errorOnExist: false });
    console.log(`✓ 已恢复 ${t}（已有文件未覆盖）`);
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
