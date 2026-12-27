import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { countWildColorsInSource } from '../../scripts/check-hardcoded-colors.mjs';
import { TOVCORE_BRAND_SCALES, TOVCORE_WEB_DARK_TOKENS, TOVCORE_WEB_LIGHT_TOKENS } from '../src/styles/theme-palette.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

test('全站单一系统配色总表与零野生色值门禁精确拦截裸写色值', () => {
  assert.ok(TOVCORE_BRAND_SCALES.secondary[700].startsWith('#'));
  assert.ok(TOVCORE_WEB_LIGHT_TOKENS['--link'].startsWith('#'));
  assert.ok(TOVCORE_WEB_DARK_TOKENS['--background'].startsWith('#'));

  assert.equal(
    countWildColorsInSource(`
      /* 注释里的 #ff00aa 与 rgb(1, 2, 3) 不误判 */
      .btn { background: var(--brand); color: var(--text-primary); }
    `),
    0,
  );
  assert.equal(
    countWildColorsInSource(`.bad { color: #ff4455; background: rgba(12, 34, 56, 0.4); border-color: hsl(240 50% 50%); }`),
    3,
  );
});

// 2026-11-29 JOSHUA：除 Cabinet-X 外全部去掉底部版本戳 / 定位探针 / 1:1 手机模型；后台静默热更新保留。
test('网页端与 V2 不再有底部版本戳、定位探针与 1:1 手机模型', () => {
  for (const rel of [
    'web/src/components/UtilityDock.astro',
    'web/src/lib/utility-shell.ts',
    'web/src/scripts/utility-shell.ts',
    'web/src/styles/utility-shell.css',
    'v2/bundle/src/utility-shell.ts',
    'v2/bundle/utility-shell.css',
  ]) {
    assert.equal(fs.existsSync(path.join(REPO_ROOT, rel)), false, `${rel} 应已删除`);
  }
  for (const rel of ['web/src/layouts/Base.astro', 'web/src/pages/me.astro', 'v2/bundle/index.html', 'v2/bundle/src/app.ts']) {
    const src = read(rel);
    assert.doesNotMatch(src, /UtilityDock|utility-shell|tc-phone-|data-tc-probe|data-tc-src|Alt\+Shift\+C|手机 1:1|data-me-version-text/, rel);
  }
  // 静默热更新仍挂着
  assert.match(read('web/src/components/InstallGuide.astro'), /scripts\/app-update/);
});

test('全屏歌词层顶栏不外露「电视」胶囊，统一收进右上角 TOV 菜单内部', () => {
  const fullLayer = read('web/src/components/FullLayer.astro');
  assert.doesNotMatch(fullLayer, /fz-tvbtn/);
  assert.match(fullLayer, /<div class="fz-pip"><MiniPlayerButton \/><\/div>/);
  const popStart = fullLayer.indexOf('<div class="fz-fl-p"');
  const popEnd = fullLayer.indexOf('</div>\n  </div>', popStart);
  assert.ok(popStart > 0 && popEnd > popStart);
  assert.match(fullLayer.slice(popStart, popEnd), /data-fz-tvcast/);
});
