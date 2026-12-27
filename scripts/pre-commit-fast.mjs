#!/usr/bin/env node
/**
 * TovCore 秒级 pre-commit 门禁
 * 0. 暂存了 docs/DECISIONS.md 时跑决定号查重（~/bin/check-decision-ids.mjs，规范 G-2）
 * 1. 自动刷新 docs/CODE_MAP.md 并严格仅执行 `git add -- docs/CODE_MAP.md`（绝不触碰其他未暂存文件）
 * 2. 执行业务层零硬编码色彩门禁（scripts/check-hardcoded-colors.mjs）
 * 3. 对暂存区 TS/TSX/JS/MJS 文件执行毫秒级语法速检（esbuild transformSync / node --check）
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const t0 = performance.now();
const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const stagedRaw = execFileSync(
  'git',
  ['diff', '--cached', '--name-only', '--diff-filter=ACMR'],
  { cwd: rootDir, encoding: 'utf8' },
);
const stagedFiles = stagedRaw
  .split(/\r?\n/)
  .map((s) => s.trim())
  .filter(Boolean);

if (stagedFiles.length === 0) {
  process.exit(0);
}

// 0. 决定号查重（规范 G-2）：暂存了 docs/DECISIONS.md 时，新增标题的 D-号不能和已有的撞；本机没有脚本（Windows / CI）就跳过
const decisionIdCheck = resolve(process.env.HOME || '', 'bin/check-decision-ids.mjs');
if (stagedFiles.includes('docs/DECISIONS.md') && existsSync(decisionIdCheck)) {
  const idRes = spawnSync(process.execPath, [decisionIdCheck], { cwd: rootDir, stdio: 'inherit' });
  if ((idRes.status ?? 1) !== 0) process.exit(idRes.status ?? 1);
}

// 1. 自动刷新代码导航地图，并严格仅暂存 docs/CODE_MAP.md
const mapRes = spawnSync(process.execPath, [resolve(rootDir, 'scripts/gen-code-map.mjs')], {
  cwd: rootDir,
  stdio: 'inherit',
});
if ((mapRes.status ?? 1) !== 0) {
  process.exit(mapRes.status ?? 1);
}
if (existsSync(resolve(rootDir, 'docs/CODE_MAP.md'))) {
  execFileSync('git', ['add', '--', 'docs/CODE_MAP.md'], { cwd: rootDir });
}

// 2. 业务层零硬编码色彩门禁
const colorRes = spawnSync(
  process.execPath,
  [resolve(rootDir, 'scripts/check-hardcoded-colors.mjs')],
  { cwd: rootDir, stdio: 'inherit' },
);
if ((colorRes.status ?? 1) !== 0) {
  process.exit(colorRes.status ?? 1);
}

// 2b. 模块边界 + 单文件 ≤800 行门禁（规则见 docs/OWNERSHIP.md）
const bRes = spawnSync(process.execPath, [resolve(rootDir, 'scripts/check-boundaries.mjs')], { cwd: rootDir, stdio: 'inherit' });
if ((bRes.status ?? 1) !== 0) {
  process.exit(bRes.status ?? 1);
}

// 3. 暂存 TS/TSX/JS/MJS 秒级语法速检
const tsFiles = stagedFiles.filter(
  (rel) => /\.(ts|tsx|mts)$/.test(rel) && !rel.endsWith('.d.ts') && existsSync(resolve(rootDir, rel)),
);
const jsFiles = stagedFiles.filter(
  (rel) => /\.(js|mjs|cjs)$/.test(rel) && existsSync(resolve(rootDir, rel)),
);

const syntaxErrors = [];

async function loadEsbuildTransform() {
  const candidates = [
    resolve(rootDir, 'v2/package.json'),
    resolve(rootDir, 'web/package.json'),
    resolve(rootDir, 'package.json'),
  ];
  for (const pkgJson of candidates) {
    if (!existsSync(pkgJson)) continue;
    try {
      const req = createRequire(pkgJson);
      const esbuildEntry = req.resolve('esbuild');
      const mod = await import(pathToFileURL(esbuildEntry).href);
      if (typeof mod.transformSync === 'function') return mod.transformSync;
    } catch {
      // try next candidate
    }
  }
  return null;
}

if (tsFiles.length > 0) {
  const transformSync = await loadEsbuildTransform();
  if (transformSync) {
    for (const rel of tsFiles) {
      const abs = resolve(rootDir, rel);
      const code = readFileSync(abs, 'utf8');
      const loader = rel.endsWith('.tsx') ? 'tsx' : 'ts';
      try {
        transformSync(code, { loader, sourcefile: rel, logLevel: 'silent' });
      } catch (err) {
        if (Array.isArray(err?.errors) && err.errors.length > 0) {
          for (const item of err.errors) {
            const loc = item.location
              ? `${item.location.file || rel}:${item.location.line}:${item.location.column}`
              : rel;
            syntaxErrors.push(`${loc} - ${item.text}`);
          }
        } else {
          syntaxErrors.push(`${rel} - ${err?.message ?? String(err)}`);
        }
      }
    }
  }
}

for (const rel of jsFiles) {
  const chk = spawnSync(process.execPath, ['--check', resolve(rootDir, rel)], {
    cwd: rootDir,
    encoding: 'utf8',
  });
  if ((chk.status ?? 1) !== 0) {
    syntaxErrors.push(`${rel} - ${(chk.stderr || chk.stdout || 'JS syntax error').trim()}`);
  }
}

if (syntaxErrors.length > 0) {
  console.error('❌ [pre-commit] 暂存文件存在语法错误，已拦截提交：');
  for (const msg of syntaxErrors) {
    console.error(`  ${msg}`);
  }
  process.exit(1);
}

const elapsedMs = Math.round(performance.now() - t0);
console.log(
  `✅ [pre-commit] 代码地图、色彩门禁与语法校验通过 (暂存 ${stagedFiles.length} 个文件，TS/JS ${tsFiles.length + jsFiles.length} 个，耗时 ${elapsedMs}ms)`,
);
