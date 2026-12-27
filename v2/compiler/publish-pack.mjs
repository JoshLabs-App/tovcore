#!/usr/bin/env node
/**
 * TovCore V3 Immortal Shell Silent OTA Pack Publisher
 *
 * Tracks:
 *   --track v3         (default) Immortal Shell track with shellProtocolVersion
 *   --track v2         Legacy track frozen for already-released shells (requires --unlock-legacy-v2)
 * Channels:
 *   --channel stable   (default) Publishes <track>/pack-manifest.json
 *   --channel preview  Publishes <track>/pack-manifest-preview.json
 *   --promote-preview  Validates remote pack-manifest-preview.json and promotes to pack-manifest.json
 *   --dry-run          Prints diff/plan without writing to R2
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyManifestSignature } from './pack-sign.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const V2_ROOT = path.resolve(__dirname, '..');
const DIST_ROOT = path.join(V2_ROOT, 'dist');
const MANIFEST_PATH = path.join(DIST_ROOT, 'pack-manifest.json');
const BUCKET = 'tovcore-media';
const PUBLIC_BASE = 'https://dl.tovcore.com';

const argv = process.argv.slice(2);
const arg = (k, d) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : d;
};
const TRACK = (arg('--track', 'v3') || 'v3').trim().toLowerCase();
const UNLOCK_LEGACY_V2 = argv.includes('--unlock-legacy-v2');
const CHANNEL = (arg('--channel', 'stable') || 'stable').trim().toLowerCase();
const PROMOTE_PREVIEW = argv.includes('--promote-preview');
const DRY_RUN = argv.includes('--dry-run');

if (TRACK !== 'v3' && TRACK !== 'v2') {
  console.error(`❌ 无效 --track=${TRACK}，仅支持 v3 或 v2`);
  process.exit(2);
}
if (TRACK === 'v2' && !UNLOCK_LEGACY_V2) {
  console.error(
    '❌ 拒绝写入：v2/ 已为已上架旧版 iOS/Android 永久冻结，严禁日常发布覆写（必须显式传递 --unlock-legacy-v2 才允许操作）。',
  );
  process.exit(2);
}
if (CHANNEL !== 'stable' && CHANNEL !== 'preview') {
  console.error(`❌ 无效 --channel=${CHANNEL}，仅支持 stable 或 preview`);
  process.exit(2);
}

// 只有干跑才允许换线上地址（测试用，不依赖真实网络和线上当前编号）；真发布永远读正式地址
const REMOTE_BASE = `${DRY_RUN && process.env.TOV_PACK_PUBLIC_BASE ? process.env.TOV_PACK_PUBLIC_BASE.replace(/\/+$/, '') : PUBLIC_BASE}/${TRACK}`;
// 安卓壳 PROD_BASES 同序：三个镜像都要逐文件一致
const PACK_MIRRORS = ['https://dl.tovcore.com', 'https://sg.askbible.me', 'https://tovcore.com'].map((o) => `${o}/${TRACK}/`);

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

function normalizePrefix(raw) {
  const s = String(raw || '').trim().replace(/^\/+/, '');
  if (!s) return '';
  return s.endsWith('/') ? s : `${s}/`;
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function resolveWranglerBin() {
  const candidates = [
    path.resolve(V2_ROOT, '../workers/tovcore-sync/node_modules/.bin/wrangler'),
    path.resolve(V2_ROOT, '../web/node_modules/.bin/wrangler'),
    path.resolve(V2_ROOT, '../node_modules/.bin/wrangler'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return { cmd: c, prefix: [] };
  }
  return { cmd: 'npx', prefix: ['-y', 'wrangler@4.164.0'] };
}

const WRANGLER = resolveWranglerBin();

function putObject(r2Key, filePath, cacheControl) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = CONTENT_TYPES[ext] || 'application/octet-stream';
  const args = [
    ...WRANGLER.prefix,
    'r2',
    'object',
    'put',
    `${BUCKET}/${r2Key}`,
    '--remote',
    '--file',
    filePath,
    '--content-type',
    contentType,
    '--cache-control',
    cacheControl,
  ];
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      execFileSync(WRANGLER.cmd, args, { cwd: V2_ROOT, stdio: 'inherit' });
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < 3) {
        console.warn(`[PackPublish] Retry ${attempt}/2 for ${r2Key}...`);
      }
    }
  }
  throw lastErr;
}

async function fetchRemoteManifest(filename) {
  try {
    const res = await fetch(`${REMOTE_BASE}/${filename}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchRemoteFilesMap(channel) {
  const map = new Map();
  const stable = await fetchRemoteManifest('pack-manifest.json');
  const stablePrefix = normalizePrefix(stable?.objectPrefix);
  for (const f of stable?.files || []) {
    if (f?.path) map.set(`${stablePrefix}${f.path}`, f);
  }
  if (channel === 'preview') {
    const prev = await fetchRemoteManifest('pack-manifest-preview.json');
    const prevPrefix = normalizePrefix(prev?.objectPrefix);
    for (const f of prev?.files || []) {
      if (f?.path) map.set(`${prevPrefix}${f.path}`, f);
    }
  }
  return map;
}

async function promotePreview() {
  const doc = await fetchRemoteManifest('pack-manifest-preview.json');
  const entry = doc?.entry || 'bundle/index.html';
  const files = Array.isArray(doc?.files) ? doc.files : [];
  if (
    !doc ||
    doc.schemaVersion !== 1 ||
    !doc.bundleId ||
    !Number.isInteger(doc.shellProtocolVersion) ||
    doc.shellProtocolVersion < 1 ||
    !files.some((f) => f.path === entry)
  ) {
    throw new Error('线上 pack-manifest-preview.json 不存在、缺少 shellProtocolVersion 或格式无效，无法晋升为 stable');
  }
  if (!verifyManifestSignature(doc)) {
    throw new Error('线上 pack-manifest-preview.json P-256 数字签名校验失败，拒绝晋升为 stable');
  }

  const entryUrl = `${REMOTE_BASE}/${normalizePrefix(doc.objectPrefix)}${entry}`;
  const head = await fetch(entryUrl, { method: 'HEAD', cache: 'no-store' });
  if (!head.ok) {
    throw new Error(`预览入口文件抽检失败 (${entryUrl} -> HTTP ${head.status})`);
  }

  if (DRY_RUN) {
    console.log(
      `[dry-run] 拟将 ${TRACK}/pack-manifest-preview.json (bundleId=${doc.bundleId}, ${files.length} 文件) 晋升为 stable (${TRACK}/pack-manifest.json)`,
    );
    return;
  }

  const tmpFile = path.join(V2_ROOT, `.tmp-promote-${Date.now()}.json`);
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(doc, null, 2) + '\n', 'utf8');
    putObject(`${TRACK}/pack-manifest.json`, tmpFile, 'no-store, no-cache, must-revalidate');
    console.log(`✅ 已将 ${TRACK}/ preview (bundleId=${doc.bundleId}) 零重构秒切为全量 stable: ${REMOTE_BASE}/pack-manifest.json`);
  } finally {
    try {
      fs.rmSync(tmpFile, { force: true });
    } catch {}
  }
}

async function main() {
  if (PROMOTE_PREVIEW) {
    await promotePreview();
    return;
  }

  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error('pack-manifest.json not found. Run `npm run build:bundle` first.');
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const entry = manifest.entry || 'bundle/index.html';
  if (
    manifest.schemaVersion !== 1 ||
    !Number.isInteger(manifest.shellProtocolVersion) ||
    manifest.shellProtocolVersion < 1 ||
    !Array.isArray(manifest.files) ||
    manifest.files.length === 0 ||
    !manifest.files.some((f) => f.path === entry)
  ) {
    throw new Error('Invalid pack-manifest.json schema or missing shellProtocolVersion/entry.');
  }
  if (!verifyManifestSignature(manifest)) {
    throw new Error('pack-manifest.json P-256 数字签名校验失败，拒绝发布至线上轨道');
  }
  // U-10 / D-525：v3 轨必须带「第几次发布」编号，且大于线上 stable 的编号（编号在 build:bundle 时读线上 +1）
  if (TRACK === 'v3') {
    const releaseNo = Number(manifest.releaseNo);
    if (!Number.isInteger(releaseNo) || releaseNo < 1001) {
      throw new Error('pack-manifest.json 缺发布编号 releaseNo（build:bundle 时取不到线上清单？联网后重新 npm run build:bundle）');
    }
    const remoteNo = Number((await fetchRemoteManifest('pack-manifest.json'))?.releaseNo);
    if (Number.isInteger(remoteNo) && remoteNo >= releaseNo) {
      throw new Error(`发布编号 V${releaseNo} 不大于线上 V${remoteNo}，请重新 npm run build:bundle 再发布`);
    }
  }

  for (const item of manifest.files) {
    const localFile = path.join(DIST_ROOT, item.path);
    if (!fs.existsSync(localFile)) {
      throw new Error(`Missing bundle file: ${localFile}`);
    }
    const buf = fs.readFileSync(localFile);
    if (buf.length !== item.size || sha256Hex(buf) !== String(item.sha256 || '').toLowerCase()) {
      throw new Error(`Checksum mismatch before upload: ${item.path}`);
    }
  }

  const prefix = normalizePrefix(manifest.objectPrefix);
  const remoteMap = await fetchRemoteFilesMap(CHANNEL);
  const toUpload = [];
  let skipped = 0;
  for (const item of manifest.files) {
    const remoteKey = `${prefix}${item.path}`;
    const prev = remoteMap.get(remoteKey);
    if (prev && prev.size === item.size && prev.sha256 === item.sha256) {
      skipped += 1;
    } else {
      toUpload.push(item);
    }
  }

  const manifestTarget = CHANNEL === 'preview' ? 'pack-manifest-preview.json' : 'pack-manifest.json';
  if (DRY_RUN) {
    console.log(
      `[dry-run] track=${TRACK} channel=${CHANNEL} -> ${TRACK}/${manifestTarget} (bundleId=${manifest.bundleId} proto=${manifest.shellProtocolVersion} prefix=${prefix || '(root)'} 上传=${toUpload.length} 跳过=${skipped})`,
    );
    return;
  }

  console.log(
    `[PackPublish] Publishing bundleId=${manifest.bundleId} (v${manifest.version}, proto=${manifest.shellProtocolVersion}) to ${BUCKET}/${TRACK}/${prefix} (${manifestTarget}, upload=${toUpload.length}, skip=${skipped})...`,
  );

  // D-529：no-transform 防 Cloudflare 网页分析 / 邮箱混淆改写包内 HTML（安卓壳逐文件核 sha256）
  const cacheHeader = prefix ? 'public, max-age=31536000, immutable, no-transform' : 'public, max-age=300, no-transform';
  for (const item of toUpload) {
    const localFile = path.join(DIST_ROOT, item.path);
    putObject(`${TRACK}/${prefix}${item.path}`, localFile, cacheHeader);
  }

  putObject(`${TRACK}/${manifestTarget}`, MANIFEST_PATH, 'no-store, no-cache, must-revalidate, no-transform');
  console.log(`[PackPublish] Done! Live manifest: ${REMOTE_BASE}/${manifestTarget}`);
  // D-529：发布后用安卓真实请求头逐文件核对三个镜像（任何一个文件被改写，安卓壳切到该镜像时就整包拒收）
  if (CHANNEL === 'stable') {
    const r = spawnSync(process.execPath, [path.resolve(V2_ROOT, '../scripts/check-pack-live.mjs'), ...PACK_MIRRORS.map((b) => `${b}pack-manifest.json`)], {
      stdio: 'inherit',
      env: { ...process.env, EXPECT_BUNDLE_ID: manifest.bundleId },
    });
    if (r.status !== 0) throw new Error('线上热更包逐文件校验未通过（见上），安卓壳会拒收');
  }
}

main().catch((err) => {
  console.error('❌ [PackPublish] Failed:', err);
  process.exit(1);
});
