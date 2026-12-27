#!/usr/bin/env node
/**
 * TovCore 临时产物自动清理脚本 (`npm run clean:temp`)
 *
 * 设计原则：
 * - 严格保留增量编译与依赖缓存（`node_modules`、`.cache`、`.wrangler`、`.gradle`、`dist`、`build`、`.build`、`.astro`），保证日常构建秒级响应；
 * - 严禁触碰任何业务与评测实验目录（`trial/`、`harvest/`、`data/`、`cat.json`）；
 * - 自动清理超过 MAX_AGE_DAYS（默认 7 天）的非活跃 `.worktrees` 子目录；
 * - 自动清理散落的 `*.log`、`*.tmp`、`tmp-*`、`.tmp-*`、`coverage/`、`test-results/`。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_AGE_DAYS = Number(process.env.CLEAN_TEMP_MAX_DAYS || 7);
const CUTOFF_MS = Date.now() - MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
const dryRun = process.argv.includes('--dry-run');

const removed = [];

function safeRealpath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

function getActiveWorktreePaths() {
  const active = new Set();
  try {
    const out = execFileSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let currentPath = null;
    let isPrunable = false;
    const flush = () => {
      if (currentPath && !isPrunable) {
        active.add(currentPath);
        const real = safeRealpath(currentPath);
        if (real) active.add(real);
      }
      currentPath = null;
      isPrunable = false;
    };
    for (const line of out.split('\n')) {
      if (line.startsWith('worktree ')) {
        flush();
        currentPath = line.slice('worktree '.length).trim();
      } else if (line.startsWith('prunable')) {
        isPrunable = true;
      } else if (line.trim() === '') {
        flush();
      }
    }
    flush();
  } catch {
    // 非 git 仓库或 git 不可用时跳过
  }
  return active;
}

function removeTarget(targetPath, label) {
  if (dryRun) {
    removed.push(`[dry-run] ${label}`);
    return;
  }
  try {
    fs.rmSync(targetPath, { recursive: true, force: true });
    removed.push(label);
  } catch {
    // 清理脚本不阻断正常流程
  }
}

// 1. 清理已失效的 git worktree 元数据，并删除超过 MAX_AGE_DAYS 天的非活跃 .worktrees 子目录
try {
  if (!dryRun) {
    execFileSync('git', ['worktree', 'prune'], { cwd: ROOT, stdio: 'ignore' });
  }
} catch {
  // ignore
}

const worktreesDir = safeRealpath(path.join(ROOT, '.worktrees'));
if (worktreesDir && fs.existsSync(worktreesDir)) {
  const activeWorktrees = getActiveWorktreePaths();
  for (const ent of fs.readdirSync(worktreesDir, { withFileTypes: true })) {
    if (ent.name === '.DS_Store') continue;
    const full = path.join(worktreesDir, ent.name);
    const linked = path.join(ROOT, '.worktrees', ent.name);
    if (activeWorktrees.has(full) || activeWorktrees.has(linked)) continue;
    try {
      const stat = fs.lstatSync(full);
      if (stat.mtimeMs < CUTOFF_MS) {
        removeTarget(full, `.worktrees/${ent.name}`);
      }
    } catch {
      // ignore
    }
  }
}

// 2. 清理项目根目录、v2/、web/ 及外置 TovCore-TEMP 顶层下的散落日志、临时文件与覆盖率目录（严守增量缓存与业务数据不删）
const scanRoots = new Set([
  ROOT,
  path.join(ROOT, 'v2'),
  path.join(ROOT, 'web'),
]);
const cacheReal = safeRealpath(path.join(ROOT, '.cache'));
if (cacheReal) {
  const maybeTempRoot = path.dirname(cacheReal);
  if (maybeTempRoot !== ROOT && path.basename(maybeTempRoot).endsWith('-TEMP')) {
    scanRoots.add(maybeTempRoot);
  }
}

const TEMP_FILE_RE =
  /^(?:npm-debug\.log.*|yarn-debug\.log.*|yarn-error\.log.*|pnpm-debug\.log.*|tmp-.*|\.tmp-.*|.*\.(?:log|tmp))$/i;

const PROTECTED_NAMES = new Set([
  '.git',
  '.cache',
  '.worktrees',
  '.claude',
  'node_modules',
  '.wrangler',
  '.astro',
  '.gradle',
  'dist',
  'build',
  '.build',
  'v2',
  'web',
  'workers',
  'trial',
  'harvest',
  'data',
  'docs',
  'scripts',
  'recommendation',
  'tools',
  'cat.json',
  'workers-tovcore-sync-.wrangler',
  'workers-tovcore-reco-.wrangler',
  'workers-tv-relay-.wrangler',
  'workers-report-digest-.wrangler',
  'legacy-android-.gradle',
  'legacy-android-build',
  'legacy-android-app-build',
]);

for (const dir of scanRoots) {
  if (!fs.existsSync(dir)) continue;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (PROTECTED_NAMES.has(ent.name)) continue;
    if (ent.isSymbolicLink()) continue;
    const full = path.join(dir, ent.name);
    const relLabel = full.startsWith(ROOT) ? path.relative(ROOT, full) : `TEMP/${ent.name}`;
    if (ent.name === 'coverage' || ent.name === 'test-results') {
      removeTarget(full, relLabel);
      continue;
    }
    if (TEMP_FILE_RE.test(ent.name)) {
      removeTarget(full, relLabel);
    }
  }
}

if (removed.length > 0) {
  console.log(`🧹 clean-temp: cleaned ${removed.length} item(s): ${removed.join(', ')}`);
} else {
  console.log(`🧹 clean-temp: clean (0 expired items, threshold ${MAX_AGE_DAYS}d)`);
}
