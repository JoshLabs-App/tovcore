#!/usr/bin/env node
/**
 * 发包前查内置素材齐全，缺就停（规范 R-8，D-524）。
 *
 * 原生壳里内置的 v2 包（UI 三件套 + manifest.json + pack-manifest.json + 热索引种子）
 * 任何一件缺失 / 校验不符，都直接 exit 1，阻止出包或上传。
 *
 * 用法：
 *   node verify-builtin-pack.mjs --dir <内置 v2 目录>             # 已暂存的目录 / 已组装的 .app 内 v2 目录
 *   node verify-builtin-pack.mjs --zip <apk|ipa> --prefix <前缀>  # 成品包里再查一遍（如 assets/v2/）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { verifyManifestSignature } from './pack-sign.mjs';

const argv = process.argv.slice(2);
const arg = (k) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const DIR = arg('--dir');
const ZIP = arg('--zip');
const RAW_PREFIX = (arg('--prefix') || '').replace(/^\/+/, '');
const PREFIX = RAW_PREFIX && !RAW_PREFIX.endsWith('/') ? `${RAW_PREFIX}/` : RAW_PREFIX;

if (!DIR && !ZIP) {
  console.error('用法：verify-builtin-pack.mjs --dir <目录> | --zip <包> --prefix <前缀>');
  process.exit(2);
}

/** 读取内置文件；不存在返回 null */
function readRel(rel) {
  if (DIR) {
    const p = path.join(DIR, rel);
    return fs.existsSync(p) && fs.statSync(p).isFile() ? fs.readFileSync(p) : null;
  }
  try {
    return execFileSync('unzip', ['-p', ZIP, `${PREFIX}${rel}`], { maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

const sha256Hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const errors = [];
const where = DIR ? DIR : `${ZIP}!/${PREFIX}`;

if (ZIP && !fs.existsSync(ZIP)) {
  console.error(`✘ 内置素材检查：找不到成品包 ${ZIP}`);
  process.exit(1);
}

const packRaw = readRel('pack-manifest.json');
let pack = null;
if (!packRaw) {
  errors.push('缺 pack-manifest.json');
} else {
  try {
    pack = JSON.parse(packRaw.toString('utf8'));
  } catch {
    errors.push('pack-manifest.json 不是合法 JSON');
  }
}

if (pack) {
  const entry = pack.entry || 'bundle/index.html';
  const files = Array.isArray(pack.files) ? pack.files : [];
  if (!files.length) errors.push('pack-manifest.json 的 files 为空');
  if (!files.some((f) => f?.path === entry)) errors.push(`pack-manifest.json 缺入口 ${entry}`);
  if (!(Number(pack.builtAt) > 0)) errors.push('pack-manifest.json 缺 builtAt');
  if (process.env.TOVCORE_ALLOW_UNSIGNED_DEV !== '1' && !verifyManifestSignature(pack)) {
    errors.push('pack-manifest.json 签名校验失败');
  }
  for (const f of files) {
    const buf = readRel(f.path);
    if (!buf) {
      errors.push(`缺 ${f.path}`);
    } else if (buf.length !== Number(f.size) || sha256Hex(buf) !== String(f.sha256 || '').toLowerCase()) {
      errors.push(`${f.path} 与清单大小 / 哈希不符`);
    }
  }
}

const mfRaw = readRel('manifest.json');
if (!mfRaw) {
  errors.push('缺 manifest.json');
} else {
  try {
    const mf = JSON.parse(mfRaw.toString('utf8'));
    if (pack && mf?.bundle?.bundleId && mf.bundle.bundleId !== pack.bundleId) {
      errors.push(`manifest.json bundleId(${mf.bundle.bundleId}) 与 pack-manifest.json(${pack.bundleId}) 不一致`);
    }
  } catch {
    errors.push('manifest.json 不是合法 JSON');
  }
}

const hot = readRel('corpus/hot-index.json.gz');
if (!hot || hot.length === 0) {
  errors.push('缺 corpus/hot-index.json.gz（热索引种子）');
} else {
  try {
    const n = zlib.gunzipSync(hot).length;
    if (n < 1024) errors.push(`corpus/hot-index.json.gz 解压后仅 ${n} 字节，疑似空包`);
  } catch {
    errors.push('corpus/hot-index.json.gz 解压失败');
  }
}

if (errors.length) {
  console.error(`✘ 内置素材检查不通过（${where}），停止发包：`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(
  `✓ 内置素材齐全（${where}）：bundleId=${pack.bundleId} builtAt=${new Date(Number(pack.builtAt)).toISOString()}${pack.releaseNo ? ` V${pack.releaseNo}` : ''}`,
);
