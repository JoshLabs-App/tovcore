#!/usr/bin/env node
/**
 * TovCore V2 Bundle Packager (JoshBox Style)
 * Compiles the zero-dependency TypeScript UI & state engine into `dist/bundle/`,
 * bundles `tokens.css` + `styles.css`, computes SHA-256 content hashes,
 * and emits `dist/manifest.json` for atomic silent OTA updates.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { signManifestWithLocalKey } from './pack-sign.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const V2_ROOT = path.resolve(__dirname, '..');
const DIST_ROOT = path.join(V2_ROOT, 'dist');
const DIST_BUNDLE = path.join(DIST_ROOT, 'bundle');
const CORPUS_META_PATH = path.join(DIST_ROOT, 'corpus', 'corpus-meta.json');
const PKG_JSON = JSON.parse(fs.readFileSync(path.join(V2_ROOT, 'package.json'), 'utf8'));
const RELEASE_VERSION = String(PKG_JSON.version || '2.1.13');

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * 清单 builtAt 用代码提交时间，不用出包时间（规范 R-8，D-524）：
 * 同一份代码多次出包时间不同，新壳会误判线上包比内置包旧而拒收。
 * 可用 TOVCORE_PACK_BUILT_AT_MS 覆盖（没有 .git 的导出目录里由调用方传入）。
 */
function resolveCommitBuiltAtMs() {
  const env = Number(process.env.TOVCORE_PACK_BUILT_AT_MS);
  if (Number.isFinite(env) && env > 0) return Math.floor(env);
  let sec = 0;
  try {
    sec = Number(execFileSync('git', ['-C', V2_ROOT, 'log', '-1', '--format=%ct', 'HEAD'], { encoding: 'utf8' }).trim());
  } catch {}
  if (!(sec > 0)) {
    throw new Error('取不到提交时间（无 git 时请设 TOVCORE_PACK_BUILT_AT_MS），停止出包');
  }
  try {
    const dirty = execFileSync('git', ['-C', V2_ROOT, 'status', '--porcelain', '--', 'bundle'], { encoding: 'utf8' }).trim();
    if (dirty) console.warn('[V2 Bundle] 注意：v2/bundle 有未提交改动，builtAt 仍取 HEAD 提交时间；正式发包前请先提交。');
  } catch {}
  return sec * 1000;
}

/**
 * 第几次发布（规范 U-10，D-525）：线上 v3 清单的上一次 releaseNo + 1，从 1001 起。
 * 设置里显示为「V1001」。可用 TOVCORE_RELEASE_NO 覆盖；取不到线上清单时为 0（界面只显示日期）。
 */
async function resolveReleaseNo() {
  const env = Number(process.env.TOVCORE_RELEASE_NO);
  if (Number.isInteger(env) && env > 0) return env;
  // 显式设 0 = 不带编号（网站部署取不到线上编号时用，不自己 +1 占号，D-527）
  if (process.env.TOVCORE_RELEASE_NO === '0') return 0;
  try {
    const res = await fetch(`https://dl.tovcore.com/v3/pack-manifest.json?t=${Date.now()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const prev = Number((await res.json())?.releaseNo);
    return Number.isInteger(prev) && prev >= 1001 ? prev + 1 : 1001;
  } catch (err) {
    console.warn(`[V2 Bundle] 取不到线上发布编号（${err?.message || err}），本次不带编号`);
    return 0;
  }
}

async function main() {
  const t0 = performance.now();
  if (!fs.existsSync(CORPUS_META_PATH)) {
    throw new Error('Corpus not compiled yet. Run `npm run compile:corpus` first.');
  }
  const corpusMeta = JSON.parse(fs.readFileSync(CORPUS_META_PATH, 'utf8'));
  const builtAtMs = resolveCommitBuiltAtMs();
  const releaseNo = await resolveReleaseNo();

  const tmpDir = fs.mkdtempSync(path.join(V2_ROOT, '.tmp-bundle-'));
  const cleanup = () => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  };

  try {
    const entryTs = path.join(V2_ROOT, 'bundle', 'src', 'app.ts');
    const outJs = path.join(tmpDir, 'app.js');
    const entryCss = path.join(V2_ROOT, 'bundle', 'styles.css');
    const outCss = path.join(tmpDir, 'styles.css');

    await build({
      entryPoints: [entryTs],
      outfile: outJs,
      bundle: true,
      format: 'iife',
      target: ['es2022', 'safari17', 'chrome120'],
      minify: true,
      legalComments: 'none',
      define: {
        __TOVCORE_RELEASE_NO__: String(releaseNo),
        __TOVCORE_BUILT_AT__: String(builtAtMs),
      },
    });

    await build({
      entryPoints: [entryCss],
      outfile: outCss,
      bundle: true,
      target: ['safari17', 'chrome120'],
      minify: true,
      legalComments: 'none',
    });

    const jsBuf = fs.readFileSync(outJs);
    const cssBuf = fs.readFileSync(outCss);
    const assetVer = sha256Hex(Buffer.concat([cssBuf, jsBuf])).slice(0, 8);

    const htmlRaw = fs
      .readFileSync(path.join(V2_ROOT, 'bundle', 'index.html'), 'utf8')
      .replace('./styles.css', `./styles.css?v=${assetVer}`)
      .replace('./app.js', `./app.js?v=${assetVer}`);
    fs.writeFileSync(path.join(tmpDir, 'index.html'), htmlRaw, 'utf8');
    const htmlBuf = Buffer.from(htmlRaw, 'utf8');

    const combinedHash = sha256Hex(Buffer.concat([htmlBuf, cssBuf, jsBuf]));
    const totalBytes = htmlBuf.length + cssBuf.length + jsBuf.length;
    const totalGzBytes =
      zlib.gzipSync(htmlBuf).length +
      zlib.gzipSync(cssBuf).length +
      zlib.gzipSync(jsBuf).length;

    const nowMs = builtAtMs;
    const packFiles = [
      { path: 'bundle/index.html', sha256: sha256Hex(htmlBuf), size: htmlBuf.length },
      { path: 'bundle/styles.css', sha256: sha256Hex(cssBuf), size: cssBuf.length },
      { path: 'bundle/app.js', sha256: sha256Hex(jsBuf), size: jsBuf.length },
    ];
    const bundleId = combinedHash.slice(0, 16);
    const unsignedPackManifest = {
      schemaVersion: 1,
      hostProtocol: 1,
      shellProtocolVersion: 1,
      version: RELEASE_VERSION,
      bundleId,
      builtAt: nowMs,
      // 显示给人看的发布编号（V1001…），不参与签名与防回滚；防回滚仍比 bundleId / builtAt
      ...(releaseNo > 0 ? { releaseNo } : {}),
      entry: 'bundle/index.html',
      objectPrefix: `bundles/${bundleId}/`,
      files: packFiles,
    };
    const packManifest =
      process.env.TOVCORE_ALLOW_UNSIGNED_DEV === '1'
        ? unsignedPackManifest
        : signManifestWithLocalKey(unsignedPackManifest);

    const manifest = {
      schemaVersion: 2,
      generatedAt: new Date(nowMs).toISOString(),
      bundle: {
        version: `${RELEASE_VERSION}+${combinedHash.slice(0, 8)}`,
        bundleId: packManifest.bundleId,
        entry: '/bundle/index.html',
        sha256: combinedHash,
        bytes: totalBytes,
        gzipBytes: totalGzBytes,
      },
      hotIndex: {
        url: `/corpus/${corpusMeta.hotIndex.filename}`,
        fallbackUrl: '/corpus/hot-index.json',
        sha256: corpusMeta.hotIndex.sha256,
        bytes: corpusMeta.hotIndex.bytes,
        gzipBytes: corpusMeta.hotIndex.gzipBytes,
        songCount: corpusMeta.hotIndex.songCount,
        evalCount: corpusMeta.hotIndex.evalCount,
      },
      detailShards: {
        prefix: '/corpus/shards/',
        shardCount: corpusMeta.detailShards.shardCount,
        totalBytes: corpusMeta.detailShards.totalRawBytes,
      },
      offlinePack: corpusMeta.offlinePack
        ? {
            url: `/corpus/${corpusMeta.offlinePack.filename}`,
            fallbackUrl: '/corpus/tovcore-offline.pack',
            sha256: corpusMeta.offlinePack.sha256,
            bytes: corpusMeta.offlinePack.bytes,
          }
        : undefined,
      lyricsBase: 'https://dl.tovcore.com/lyrics/v1/',
    };

    fs.mkdirSync(DIST_ROOT, { recursive: true });
    const oldBundle = `${DIST_BUNDLE}.prev-${Date.now()}`;
    if (fs.existsSync(DIST_BUNDLE)) {
      fs.renameSync(DIST_BUNDLE, oldBundle);
    }
    fs.renameSync(tmpDir, DIST_BUNDLE);
    if (fs.existsSync(oldBundle)) {
      fs.rmSync(oldBundle, { recursive: true, force: true });
    }

    fs.writeFileSync(path.join(DIST_ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2));
    fs.writeFileSync(path.join(DIST_ROOT, 'pack-manifest.json'), JSON.stringify(packManifest, null, 2));

    const elapsedMs = Math.round(performance.now() - t0);
    console.log(
      `[V2 Bundle] Built in ${elapsedMs}ms — Total UI Bundle: ${(totalBytes / 1024).toFixed(1)} KB raw / ${(totalGzBytes / 1024).toFixed(1)} KB gzip (bundleId: ${packManifest.bundleId}, builtAt: ${new Date(nowMs).toISOString()}${releaseNo ? `, V${releaseNo}` : ''})`,
    );
  } finally {
    cleanup();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
