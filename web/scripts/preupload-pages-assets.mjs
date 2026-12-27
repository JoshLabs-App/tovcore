// Warm Pages' content-addressed cache in bounded batches, then let the normal
// `pages deploy` command publish the complete directory. Keep this command and
// deploy.sh on the same tested Wrangler version (the upload command is hidden).
import { readdir, stat, mkdir, mkdtemp, copyFile, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const WRANGLER_VERSION = '4.164.0';
const BATCH_BYTES = 8 * 1024 * 1024;
const EXCLUDED = new Set(['_worker.js', '_redirects', '_headers', '_routes.json', 'functions', '.wrangler', 'node_modules', '.git', '.DS_Store']);

export async function collectAssets(directory) {
  const files = [];
  async function walk(relative = '') {
    for (const entry of (await readdir(path.join(directory, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (EXCLUDED.has(entry.name)) continue;
      const name = path.join(relative, entry.name);
      if (entry.isDirectory()) await walk(name);
      else if (entry.isFile()) files.push({ name, size: (await stat(path.join(directory, name))).size });
      // A build must supply regular files. Never follow links outside dist.
      else throw new Error(`Unsupported asset type: ${name}`);
    }
  }
  await walk();
  return files;
}

export function partitionAssets(files, limit = BATCH_BYTES) {
  const batches = [];
  let batch = [], bytes = 0;
  for (const file of files) {
    if (batch.length && bytes + file.size > limit) {
      batches.push(batch); batch = []; bytes = 0;
    }
    batch.push(file); bytes += file.size;
    if (bytes >= limit) { batches.push(batch); batch = []; bytes = 0; }
  }
  if (batch.length) batches.push(batch);
  return batches;
}

export async function getUploadToken(project, env = process.env, fetcher = fetch) {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  if (!account || !env.CLOUDFLARE_API_TOKEN || !/^[a-z0-9-]+$/i.test(project)) {
    throw new Error('Pages pre-upload requires account, API token and a valid project name');
  }
  const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/pages/projects/${encodeURIComponent(project)}/upload-token`, {
    headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
    redirect: 'error', signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`Pages upload-token request failed (HTTP ${response.status})`);
  const data = await response.json();
  if (data.success !== true || typeof data.result?.jwt !== 'string' || !data.result.jwt) {
    throw new Error('Pages upload-token response did not contain a valid token');
  }
  return data.result.jwt;
}

// Same content hash Wrangler 4.164.0 uses for Pages assets (hashFile in cli.js).
async function loadHasher() {
  const { hash } = await import('blake3-wasm');
  return (bytes, name) => hash(bytes.toString('base64') + path.extname(name).substring(1)).toString('hex').slice(0, 32);
}

// One check-missing call for the whole site: return only the files Pages lacks.
// Any failure returns null so the caller falls back to uploading every batch.
export async function findMissing(directory, files, project, options = {}) {
  const { env = process.env, token = getUploadToken, fetcher = fetch, hasher = loadHasher } = options;
  try {
    const hashOf = await hasher();
    const hashes = [];
    for (const file of files) hashes.push(hashOf(await readFile(path.join(directory, file.name)), file.name));
    const jwt = await token(project, env, fetcher);
    const response = await fetcher('https://api.cloudflare.com/client/v4/pages/assets/check-missing', {
      method: 'POST', headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hashes }), redirect: 'error', signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (data.success !== true || !Array.isArray(data.result)) return null;
    const missing = new Set(data.result);
    return files.filter((_, index) => missing.has(hashes[index]));
  } catch { return null; }
}

function runWrangler(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['-y', `wrangler@${WRANGLER_VERSION}`, ...args], {
      env, stdio: 'inherit', shell: false,
    });
    let spawnError;
    child.once('error', error => { spawnError = error; });
    child.once('close', (code, signal) => {
      if (spawnError) reject(spawnError);
      else if (code === 0) resolve();
      else reject(new Error(`Pages asset upload failed (${signal || code})`));
    });
  });
}

export async function preupload(directory, project, options = {}) {
  const { env = process.env, token = getUploadToken, run = runWrangler, log = console.log, tempRoot = os.tmpdir(),
    wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)), maxAttempts = 3,
    missing = (dir, files) => findMissing(dir, files, project, { env, token }) } = options;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) throw new Error('maxAttempts must be positive');
  directory = path.resolve(directory);
  const all = await collectAssets(directory);
  const needed = await missing(directory, all);
  if (needed) log(`Pages 线上已有 ${all.length - needed.length}/${all.length} 个文件，只预上传缺的 ${needed.length} 个`);
  else log('Pages 线上清单查询失败，回退为整站分批预上传');
  const batches = partitionAssets(needed || all);
  for (let index = 0; index < batches.length; index++) {
    const temporary = await mkdtemp(path.join(tempRoot, 'tovcore-assets-'));
    const assets = path.join(temporary, 'assets');
    try {
      await mkdir(assets);
      for (const file of batches[index]) {
        const target = path.join(assets, file.name);
        await mkdir(path.dirname(target), { recursive: true });
        await copyFile(path.join(directory, file.name), target);
      }
      log(`Pages 缓存预上传 ${index + 1}/${batches.length}：${batches[index].length} 文件，${(batches[index].reduce((sum, file) => sum + file.size, 0) / 1024 / 1024).toFixed(1)} MiB`);
      const manifestPath = path.join(temporary, 'manifest.json');
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        let stage = 'upload-token';
        try {
          const jwt = await token(project, env);
          await rm(manifestPath, { force: true });
          stage = 'asset-upload';
          await run(['pages', 'project', 'upload', assets, '--output-manifest-path', manifestPath], {
            ...env, CF_PAGES_UPLOAD_JWT: jwt, WRANGLER_LOG_SANITIZE: 'true',
          });
          break;
        } catch {
          // Retry this batch with a fresh token. Keep errors credential-free and
          // preserve earlier batches in Pages' content-addressed cache.
          if (attempt === maxAttempts) throw new Error(`Pages batch ${index + 1} ${stage} failed after ${attempt} attempts`);
          log(`Pages 第 ${index + 1} 组 ${stage} 失败，${attempt * 5} 秒后重试该组（${attempt}/${maxAttempts}）`);
          await wait(attempt * 5_000);
        }
      }
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      if (!manifest || Array.isArray(manifest) || typeof manifest !== 'object' || Object.keys(manifest).length !== batches[index].length) {
        throw new Error('Pages upload manifest does not match the submitted batch');
      }
      for (const file of batches[index]) {
        if (!/^[0-9a-f]{32}$/.test(manifest['/' + file.name.split(path.sep).join('/')] || '')) {
          throw new Error(`Pages upload manifest omitted ${file.name}`);
        }
      }
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
  return { batches: batches.length, files: batches.reduce((sum, batch) => sum + batch.length, 0) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [directory, project] = process.argv.slice(2);
  if (!directory || !project) {
    console.error('Usage: node scripts/preupload-pages-assets.mjs DIRECTORY PROJECT');
    process.exitCode = 1;
  } else {
    preupload(directory, project).catch(() => {
      // Never echo API responses or child environments containing credentials.
      console.error('Pages 分批预上传失败，本轮停止发布；下次重试复用已上传缓存。');
      process.exitCode = 1;
    });
  }
}
