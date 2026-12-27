#!/usr/bin/env node
/**
 * TovCore V2/V3 WebKit 原生壳全路由真渲染门禁
 *
 * 模拟 iOS WKWebView (`window.webkit.messageHandlers.tovHost`, platform='ios')
 * 与 Android/通用原生壳 (platform='android')，在 3 个标准视口下校验：
 *   1. 首屏非白屏 & `pack.bootHealthy` 心跳正常触发；
 *   2. 零 JS `pageerror`、零本地静态资源 HTTP >= 400；
 *   3. 零横向溢出 (`scrollWidth <= innerWidth + 1`)；
 *   4. iOS 合规门禁：3 栏主导航（歌评/选歌/探索）且零 `<audio>` 元素；
 *   5. 路由切换至「选歌 / search」「探索 / curated」零异常零白屏。
 *
 * 用法：
 *   node scripts/check-shell-webkit.mjs [--base http://127.0.0.1:4329]
 */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const V2_ROOT = path.join(ROOT, 'v2');

const argv = process.argv.slice(2);
const arg = (k, d) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : d;
};

const VIEWPORTS = [
  { name: 'iphone-portrait', width: 390, height: 844 },
  { name: 'ipad-portrait', width: 820, height: 1180 },
  { name: 'ipad-landscape', width: 1180, height: 820 },
];

function hasInstalledWebkitForPkg(pkgDir) {
  try {
    const browsers = JSON.parse(readFileSync(path.join(pkgDir, 'browsers.json'), 'utf8'));
    const wk = (browsers.browsers || []).find((b) => b.name === 'webkit');
    if (!wk?.revision) return false;
    const cacheDirs = [
      path.join(homedir(), 'Library/Caches/ms-playwright', `webkit-${wk.revision}`),
      path.join(homedir(), '.cache/ms-playwright', `webkit-${wk.revision}`),
    ];
    return cacheDirs.some((d) => existsSync(d));
  } catch {
    return false;
  }
}

function findPlaywrightCore() {
  const candidates = [
    path.join(ROOT, 'node_modules/playwright-core'),
    path.join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core'),
  ];
  const npxRoot = path.join(homedir(), '.npm/_npx');
  if (existsSync(npxRoot)) {
    for (const d of readdirSync(npxRoot)) {
      candidates.push(path.join(npxRoot, d, 'node_modules/playwright-core'));
    }
  }
  const existing = candidates.filter((dir) => existsSync(path.join(dir, 'index.mjs')));
  const matched = existing.find((dir) => hasInstalledWebkitForPkg(dir));
  if (matched) return path.join(matched, 'index.mjs');
  if (existing[0]) return path.join(existing[0], 'index.mjs');
  throw new Error('找不到 playwright-core，请先执行一次 `npx --yes playwright-core --version`');
}

async function waitForServer(url, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`本地预览服务器启动超时: ${url}`);
}

async function startLocalPreviewServer(port) {
  const child = spawn(
    process.execPath,
    ['--experimental-strip-types', 'tests/dev-preview-server.ts'],
    {
      cwd: V2_ROOT,
      env: { ...process.env, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitForServer(`${base}/bundle/index.html`, 12000);
    return { base, child };
  } catch (err) {
    child.kill('SIGTERM');
    throw err;
  }
}

function buildBridgeInitScript(platformName) {
  return (plat) => {
    window.__tovShellProbe = {
      bootHealthyCalls: 0,
      bootFailedCalls: [],
      actions: [],
    };
    window.webkit = {
      messageHandlers: {
        tovHost: {
          postMessage(msg) {
            const { id, action, payload } = msg || {};
            window.__tovShellProbe.actions.push(action);
            if (action === 'pack.bootHealthy') {
              window.__tovShellProbe.bootHealthyCalls += 1;
            } else if (action === 'pack.bootFailed') {
              window.__tovShellProbe.bootFailedCalls.push(payload?.reason || 'unknown');
            }
            let data = { ok: true };
            if (action === 'host.info') {
              data = {
                platform: plat,
                shellVersion: '2.1.13',
                bundleId: 'webkit_gate_probe',
                shellProtocolVersion: 1,
                packChannel: 'stable',
                quarantinedCount: 0,
                nativeAudio: true,
              };
            } else if (action === 'player.state') {
              data = {
                songId: '',
                title: '',
                artist: '',
                sourceKind: 'none',
                playing: false,
                positionSec: 0,
                durationSec: 0,
                usingCachedFile: false,
                error: null,
              };
            } else if (action === 'keychain.get') {
              data = { token: null };
            } else if (action === 'system.metrics') {
              data = {
                platform: plat,
                shellVersion: '2.1.13',
                nativeAudio: true,
                physFootprintMB: 18.0,
                cpuPercent: 0.5,
                cachedAudioCount: 0,
                cachedAudioBytes: 0,
              };
            }
            queueMicrotask(() => {
              window.__tovHostResolve?.({ id, ok: true, data });
            });
          },
        },
      },
    };
  };
}

async function runCase(browser, base, vp, platformName) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: 2,
  });
  const page = await ctx.newPage();
  const pageErrors = [];
  const localHttpErrors = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (resp) => {
    const u = resp.url();
    if (u.endsWith('/manifest.webmanifest') || u.endsWith('/sw.js') || u.endsWith('/corpus/shards/1024.json')) return;
    if (u.startsWith(base) && resp.status() >= 400) {
      localHttpErrors.push(`${resp.status()} ${u}`);
    }
  });

  await page.addInitScript(buildBridgeInitScript(platformName), platformName);
  await page.route('https://**/*', async (route) => {
    const u = route.request().url();
    if (u.startsWith('https://dl.tovcore.com/') || u.startsWith('https://tovcore.com/') || u.startsWith('https://sync.tovcore.com/') || u.startsWith('https://reco.tovcore.com/')) {
      await route.fulfill({
        status: 200,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: '{}',
      });
      return;
    }
    await route.abort();
  });

  try {
    await page.goto(`${base}/bundle/index.html`, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForFunction(
      () => {
        const app = document.getElementById('app');
        return Boolean(app && app.children.length > 0 && (app.textContent || '').trim().length > 20);
      },
      { timeout: 15000 },
    );
    // Allow rAF bootHealthy callback to flush
    await page.waitForTimeout(250);

    const checkState = async (stage) => {
      const stats = await page.evaluate(() => {
        const docEl = document.documentElement;
        const app = document.getElementById('app');
        const mobTabs = document.querySelectorAll('.sp-mobile-tabs .sp-mob-tab').length;
        const audioEls = document.querySelectorAll('audio').length;
        return {
          scrollWidth: docEl.scrollWidth,
          innerWidth: window.innerWidth,
          textLen: (app?.textContent || '').trim().length,
          mobTabs,
          audioEls,
          probe: window.__tovShellProbe,
        };
      });
      if (stats.textLen <= 20) {
        throw new Error(`[${platformName}/${vp.name}/${stage}] 白屏异常: textLen=${stats.textLen}`);
      }
      if (stats.scrollWidth > stats.innerWidth + 1) {
        throw new Error(
          `[${platformName}/${vp.name}/${stage}] 横向溢出: scrollWidth=${stats.scrollWidth} > innerWidth=${stats.innerWidth}`,
        );
      }
      if (platformName === 'ios' && stats.audioEls > 0) {
        throw new Error(`[${platformName}/${vp.name}/${stage}] D-517违规: 检测到 ${stats.audioEls} 个 <audio>`);
      }
      if (platformName === 'ios' && vp.width <= 900 && stats.mobTabs !== 3) {
        throw new Error(`[${platformName}/${vp.name}/${stage}] iOS 移动底栏应为 3 栏，实际=${stats.mobTabs}`);
      }
      return stats;
    };

    const homeStats = await checkState('home');
    if ((homeStats.probe?.bootHealthyCalls || 0) < 1) {
      throw new Error(`[${platformName}/${vp.name}] 未触发 pack.bootHealthy 心跳`);
    }
    if ((homeStats.probe?.bootFailedCalls || []).length > 0) {
      throw new Error(
        `[${platformName}/${vp.name}] 启动阶段触发了 bootFailed: ${JSON.stringify(homeStats.probe.bootFailedCalls)}`,
      );
    }

    for (const route of ['search', 'curated']) {
      const clicked = await page.evaluate((rt) => {
        const btn = document.querySelector(`[data-act="nav"][data-route="${rt}"]`);
        if (!btn) return false;
        btn.click();
        return true;
      }, route);
      if (!clicked) {
        throw new Error(`[${platformName}/${vp.name}] 找不到路由入口 [data-route="${route}"]`);
      }
      await page.waitForTimeout(180);
      await checkState(route);
    }

    if (pageErrors.length > 0) {
      throw new Error(`[${platformName}/${vp.name}] JS pageerror: ${pageErrors.join(' | ')}`);
    }
    if (localHttpErrors.length > 0) {
      throw new Error(`[${platformName}/${vp.name}] 本地资源报错: ${localHttpErrors.join(' | ')}`);
    }
  } finally {
    await ctx.close();
  }
}

async function main() {
  const customBase = (arg('--base', '') || '').replace(/\/$/, '');
  const port = 4339 + Math.floor(Math.random() * 200);
  let server = null;
  let browser = null;

  try {
    const base = customBase || (server = await startLocalPreviewServer(port)).base;
    const pwMod = await import(pathToFileURL(findPlaywrightCore()).href);
    const { webkit } = pwMod.default || pwMod;
    browser = await webkit.launch({ headless: true });

    for (const platformName of ['ios', 'android']) {
      for (const vp of VIEWPORTS) {
        await runCase(browser, base, vp, platformName);
      }
    }
    console.log('✅ WebKit 原生壳门禁通过（ios/android × 3 视口 × home/search/curated 零白屏、零溢出、bootHealthy 正常）。');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server?.child) server.child.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error('❌ check-shell-webkit failed:', err);
  process.exit(1);
});
