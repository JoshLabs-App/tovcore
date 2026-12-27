// @ts-check
import { defineConfig } from 'astro/config';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compressLargeAssets } from './scripts/compress-large-assets.mjs';

const appVersion = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const appShortSha = appVersion.slice(0, 7);
const pkgJson = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const appRelease = String(pkgJson.version || '2.1.10');
const bethelJson = JSON.parse(readFileSync(new URL('../data/bethel.json', import.meta.url), 'utf8'));
const bethelArtists = Object.keys(bethelJson.artists ?? {});
const HASHED_DATA_FILES = [
  '/search-index.json',
  '/reco-pool.json',
  '/reco-pool-low.json',
  '/audio-map.json',
  '/pick-data.json',
  '/covers-index.json',
  '/ratings-index.json',
];

// Vite 的按需加载帮手写了 import.meta，Chromium 63（三星 Tizen 2019）不认；客户端块都在 /_astro/ 下，换成固定地址。
function oldTvImportMeta() {
  const re = /import\.meta\.resolve\?new URL\(import\.meta\.resolve\((\w+)\)\):new URL\(\1,import\.meta\.url\)/g;
  return {
    name: 'old-tv-import-meta', apply: /** @type {'build'} */ ('build'),
    /** @param {string} code */
    renderChunk(code) { return re.test(code) ? { code: code.replace(re, (_, v) => `new URL(${v},location.origin+"/_astro/")`), map: null } : null; },
  };
}

export default defineConfig({
  site: 'https://tovcore.com',
  vite: {
    define: {
      'import.meta.env.PUBLIC_APP_VERSION': JSON.stringify(appVersion),
      'import.meta.env.PUBLIC_BETHEL_ARTISTS': JSON.stringify(bethelArtists),
    },
    build: { target: ['chrome63', 'safari12'] },
    plugins: [oldTvImportMeta()],
  },
  integrations: [{ name: 'app-version', hooks: {
    'astro:build:done': async ({ dir }) => {
      const distDir = fileURLToPath(dir);
      /** @type {Record<string, string>} */
      const dataHashes = {};
      for (const rel of HASHED_DATA_FILES) {
        const p = join(distDir, rel.slice(1));
        if (existsSync(p)) {
          dataHashes[rel] = createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 10);
        }
      }
      await writeFile(
        new URL('app-version.json', dir),
        JSON.stringify({ version: appVersion, shortSha: appShortSha, release: appRelease, dataHashes }),
      );
      await compressLargeAssets(dir);
    },
  } }],
});
