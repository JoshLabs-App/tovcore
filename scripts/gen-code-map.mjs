#!/usr/bin/env node
/**
 * TovCore 自动化代码地图生成器 (`npm run map` / `npm run map:check`)
 *
 * 扫描范围：
 * - `v2/bundle/src/**`、`v2/shared/**`、`v2/compiler/**`
 * - `v2/shells/apple/**`（及兼容 `v2/ios/**`）、`v2/shells/android/**`（及兼容 `v2/android/**`）
 * - `workers/tovcore-sync/src/**`、`workers/tovcore-reco/**`、`workers/tv-relay/**`
 * - `web/src/**`、`web/functions/**`
 * - `recommendation/**`、`scripts/**`
 *
 * 输出确定性（不含动态时间戳）的 `docs/CODE_MAP.md`：
 * 1. 全仓模块职责与体量总表 + `v2/bundle/src` 逐文件清单
 * 2. >800 行源码文件核心符号目录（不写行号）
 * 3. Cloudflare Workers API 路由、D1 RPC 分发与 Schema 表（不写行号 / 行数等易变数字）
 * 4. Astro Web 页面与 Pages Functions 边缘路由索引
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// 只统计 git 已跟踪（含已暂存）的文件：生成结果不能随「这个检出里恰好有哪些被忽略的构建产物」而变。
// 主目录里有 v2/shells/apple/ios/Resources/v2/bundle/app.js 这类被忽略的大文件、工作区里没有，
// 以前同一份代码在两边生成出不同的 CODE_MAP.md，来回提交就留下 MM 状态。取不到清单（不在 git 里）时退回扫描目录。
const tracked = (() => {
  try {
    const raw = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    return new Set(raw.split('\0').filter(Boolean));
  } catch {
    return null;
  }
})();

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.cache',
  '.worktrees',
  '.claude',
  '.wrangler',
  '.astro',
  '.gradle',
  'dist',
  'build',
  '.build',
  'DerivedData',
  'coverage',
  'test-results',
  '__pycache__',
]);

function readLines(rel) {
  const abs = resolve(root, rel);
  if (!existsSync(abs)) return [];
  return readFileSync(abs, 'utf8').replace(/\r\n/g, '\n').split('\n');
}

function countLines(rel) {
  const abs = resolve(root, rel);
  if (!existsSync(abs)) return 0;
  const raw = readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
  if (!raw) return 0;
  return raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length;
}

function walkFiles(dirRel, filterFn) {
  const absDir = resolve(root, dirRel);
  if (!existsSync(absDir)) return [];
  const results = [];
  const visit = (curAbs, curRel) => {
    const entries = readdirSync(curAbs, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const ent of entries) {
      if (ent.name === '.DS_Store' || SKIP_DIRS.has(ent.name) || ent.name.startsWith('.tmp-')) {
        continue;
      }
      if (ent.isSymbolicLink()) continue;
      const nextAbs = resolve(curAbs, ent.name);
      const nextRel = posix.join(curRel, ent.name);
      if (ent.isDirectory()) {
        visit(nextAbs, nextRel);
      } else if (ent.isFile() && (!tracked || tracked.has(nextRel)) && (!filterFn || filterFn(nextRel, ent.name))) {
        results.push(nextRel);
      }
    }
  };
  visit(absDir, dirRel);
  return results.sort((a, b) => a.localeCompare(b));
}

function firstDocSummary(rel) {
  const lines = readLines(rel);
  for (let i = 0; i < Math.min(lines.length, 18); i++) {
    const raw = lines[i].trim();
    if (!raw || raw === '/**' || raw === '*/' || raw.startsWith('#!')) continue;
    if (/^(import |export |from |const |let |var |type |interface |---)/.test(raw)) break;
    const cleaned = raw
      .replace(/^(\/\*\*?|\*\/|\*|\/\/|#)\s*/, '')
      .replace(/\*\/$/, '')
      .trim();
    if (cleaned.length >= 4) {
      return cleaned.slice(0, 76);
    }
  }
  return '-';
}

function scanDomainOverview() {
  const domains = [
    {
      label: '`v2/bundle/src`',
      dirs: ['v2/bundle/src'],
      ext: /\.(ts|tsx)$/,
      desc: 'V2 零依赖前端核心状态机、沉浸式推荐流、歌词字幕、云端同步与投屏桥接',
    },
    {
      label: '`v2/shared` + `v2/compiler`',
      dirs: ['v2/shared', 'v2/compiler'],
      ext: /\.(ts|mjs)$/,
      desc: '跨端协议契约、推荐规则纯函数、无依赖 PPTX 导出器、语料分片与 UI 打包器',
    },
    {
      label: '`v2/shells/android`',
      dirs: ['v2/shells/android', 'v2/android'],
      ext: /\.(kt|kts|java)$/,
      desc: 'Android 原生媒体微内核（ExoPlayer 后台缓存音频 + YouTube IFrame 降级内核）',
    },
    {
      label: '`v2/shells/apple`',
      dirs: ['v2/shells/apple', 'v2/ios'],
      ext: /\.swift$/,
      desc: 'Apple (iOS/macOS) 原生媒体微内核（WKWebView `tov://` 协议 + AVPlayer 锁屏控制）',
    },
    {
      label: '`workers/tovcore-sync`',
      dirs: ['workers/tovcore-sync/src'],
      ext: /\.ts$/,
      desc: 'Cloudflare D1 统一边缘网关（ES256 双钥鉴权、22 表网关、RPC、LiveHub DO、Cron）',
    },
    {
      label: '`workers/tovcore-reco` + `tv-relay`',
      dirs: ['workers/tovcore-reco/src', 'workers/tv-relay/src', 'workers/report-digest'],
      ext: /\.(ts|js)$/,
      desc: 'Spotify 式混合云端画像 Worker（D1 + R2 相似分片 + Vectorize）与电视配对中继',
    },
    {
      label: '`web/src` + `web/functions`',
      dirs: ['web/src', 'web/functions'],
      ext: /\.(astro|ts|tsx|js|mjs)$/,
      desc: 'tovcore.com 正式站（Astro 按需 SSR 歌曲/经文页 + 电台/歌单/投影 + 同源 API 代理）',
    },
    {
      label: '`recommendation`',
      dirs: ['recommendation'],
      ext: /\.(md|json|py)$/,
      desc: '推荐算法规范（SPEC / CLOUD-RECO-V2）、权重参数表（rules-v1.json）与黄金测试向量',
    },
  ];

  return domains.map((d) => {
    const files = d.dirs.flatMap((dir) => walkFiles(dir, (rel) => d.ext.test(rel)));
    return `| ${d.label} | ${d.desc} |`;
  });
}

function scanModuleFileTable(dirRels, extRe) {
  const files = dirRels.flatMap((d) => walkFiles(d, (rel) => extRe.test(rel)));
  return files.map((rel) => `| \`${rel}\` | ${firstDocSummary(rel)} |`);
}

function extractSymbolAnchors(rel) {
  const lines = readLines(rel);
  const anchors = [];
  const isSwift = rel.endsWith('.swift');
  const isKt = rel.endsWith('.kt');
  const isAstro = rel.endsWith('.astro');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let label = null;

    if (isSwift) {
      const m = line.match(
        /^\s*(?:public\s+|private\s+|internal\s+|final\s+|@MainActor\s+)*(struct|class|enum|func)\s+([A-Za-z0-9_]+)/,
      );
      if (m && /^ {0,4}(?:@MainActor\s+|public\s+|private\s+|final\s+)*(?:struct|class|enum|func)\s+/.test(line)) {
        label = `\`${m[1]} ${m[2]}\``;
      }
    } else if (isKt) {
      const m = line.match(
        /^\s*(?:private\s+|internal\s+|suspend\s+|override\s+)*(class|object|interface|fun)\s+([A-Za-z0-9_]+)/,
      );
      if (m && /^ {0,4}(?:private\s+|internal\s+|suspend\s+|override\s+)*(?:class|object|interface|fun)\s+/.test(line)) {
        label = `\`${m[1]} ${m[2]}\``;
      }
    } else if (isAstro) {
      if (/^---\s*$/.test(line) && i === 0) label = 'Astro Frontmatter';
      else if (/^<script\b/.test(line.trim())) label = '`<script>` 客户端交互入口';
      else if (/^<style\b/.test(line.trim())) label = '`<style>` 样式块';
      else {
        const mFn = line.match(/^\s*(?:async\s+)?function\s+([A-Za-z0-9_]+)/);
        if (mFn) label = `\`function ${mFn[1]}\``;
      }
    } else {
      const mClass = line.match(/^(?:export\s+)?class\s+([A-Za-z0-9_]+)/);
      const mExportFn = line.match(/^export\s+(?:default\s+)?(?:async\s+)?function\s+([A-Za-z0-9_]+)/);
      const mFn = line.match(/^(?:async\s+)?function\s+([A-Za-z0-9_]+)/);
      const mMethod = line.match(
        /^  (?:public|private|protected)?\s*(?:async\s+)?([a-zA-Z][A-Za-z0-9_]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/,
      );
      const mRpcBranch = line.match(/^\s*(?:else\s+)?if\s*\(\s*fn\s*===\s*['"]([^'"]+)['"]\s*\)/);
      const mConst = line.match(/^export\s+const\s+([A-Za-z0-9_]+)\s*(?::[^=]+)?=/);

      if (mClass) label = `\`class ${mClass[1]}\``;
      else if (mExportFn) label = `\`export function ${mExportFn[1]}\``;
      else if (mFn) label = `\`function ${mFn[1]}\``;
      else if (mConst) label = `\`export const ${mConst[1]}\``;
      else if (mRpcBranch) label = `RPC \`${mRpcBranch[1]}\``;
      else if (mMethod && !['if', 'for', 'while', 'switch', 'catch'].includes(mMethod[1])) {
        label = `\`.${mMethod[1]}()\``;
      }
    }

    if (label) {
      anchors.push(`- ${label}`);
      if (anchors.length >= 45) break;
    }
  }
  return anchors;
}

function scanLargeFiles(threshold = 800) {
  const roots = ['v2', 'workers', 'web', 'recommendation', 'scripts'];
  const allFiles = [];
  for (const r of roots) {
    const found = walkFiles(
      r,
      (rel) =>
        /\.(ts|tsx|js|mjs|mts|astro|swift|kt)$/.test(rel) &&
        !rel.endsWith('.d.ts') &&
        !rel.includes('/tests/') &&
        !rel.endsWith('.test.ts'),
    );
    for (const rel of found) {
      const total = countLines(rel);
      if (total > threshold) {
        allFiles.push({ rel, total });
      }
    }
  }
  allFiles.sort((a, b) => b.total - a.total || a.rel.localeCompare(b.rel));
  return allFiles.map(({ rel, total }) => {
    const anchors = extractSymbolAnchors(rel);
    return [
      `### \`${rel}\``,
      anchors.length > 0 ? anchors.join('\n') : '- （纯模板或常量定义）',
    ].join('\n');
  });
}

function scanWorkerRoutes() {
  const out = [];

  // 1. workers/tovcore-sync/src/index.ts top-level HTTP routes
  const idxRel = 'workers/tovcore-sync/src/index.ts';
  const idxLines = readLines(idxRel);
  for (let i = 0; i < idxLines.length; i++) {
    const l = idxLines[i];
    const mEq = [...l.matchAll(/path\s*===\s*'([^']+)'/g)].map((m) => m[1]);
    const mStart = [...l.matchAll(/path\.startsWith\('([^']+)'\)/g)].map((m) => `${m[1]}*`);
    const paths = [...mEq, ...mStart];
    if (paths.length === 0) continue;
    const methodMatch = l.match(/request\.method\s*===\s*'([A-Z]+)'/);
    const method = methodMatch ? methodMatch[1] : 'ANY';
    out.push(`- \`${method} ${paths.join(' | ')}\` → \`${idxRel}\``);
  }

  // 2. workers/tovcore-sync/src/auth.ts subroutes
  const authRel = 'workers/tovcore-sync/src/auth.ts';
  const authLines = readLines(authRel);
  for (let i = 0; i < authLines.length; i++) {
    const l = authLines[i];
    const m = l.match(/subPath\s*===\s*'([^']+)'/);
    if (!m) continue;
    const methodMatch = l.match(/request\.method\s*===\s*'([A-Z]+)'/);
    const method = methodMatch ? methodMatch[1] : 'ANY';
    out.push(`- \`${method} /api/auth${m[1]}\` → \`${authRel}\``);
  }

  // 3. workers/tovcore-sync/src/v2-sync.ts subroutes
  const v2SyncRel = 'workers/tovcore-sync/src/v2-sync.ts';
  const v2Lines = readLines(v2SyncRel);
  for (let i = 0; i < v2Lines.length; i++) {
    const l = v2Lines[i];
    const mEq = l.match(/subPath\s*===\s*'([^']+)'/);
    const mStart = l.match(/subPath\.startsWith\('([^']+)'\)/);
    const route = mEq ? mEq[1] : mStart ? `${mStart[1]}*` : null;
    if (!route) continue;
    const methodMatch = l.match(/request\.method\s*===\s*'([A-Z]+)'/);
    const method = methodMatch ? methodMatch[1] : 'ANY';
    out.push(`- \`${method} /v2${route}\` → \`${v2SyncRel}\``);
  }

  // 4. workers/tovcore-reco/src/index.js routes
  const recoRel = 'workers/tovcore-reco/src/index.js';
  const recoLines = readLines(recoRel);
  for (let i = 0; i < recoLines.length; i++) {
    const l = recoLines[i];
    const m = l.match(/url\.pathname\s*===\s*['"]([^'"]+)['"]/);
    if (!m) continue;
    const methodMatch = l.match(/request\.method\s*===\s*['"]([A-Z]+)['"]/);
    const method = methodMatch ? methodMatch[1] : 'ANY';
    out.push(`- \`${method} ${m[1]}\` → \`${recoRel}\``);
  }

  return out;
}

function scanGatewayRpcAndPolicies() {
  const gwRel = 'workers/tovcore-sync/src/db-gateway.ts';
  const gwFiles = [gwRel, ...walkFiles('workers/tovcore-sync/src', (r) => /\/db-rpc-[a-z]+\.ts$/.test(r)).sort()];
  const lines = gwFiles.flatMap((f) => readLines(f));
  const policies = [];
  const rpcs = [];
  let inPolicies = false;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('const TABLE_POLICIES')) {
      inPolicies = true;
      continue;
    }
    if (inPolicies) {
      if (/^};/.test(l)) {
        inPolicies = false;
      } else {
        const pm = l.match(/^  ([a-z0-9_]+):\s*\{/);
        if (pm) policies.push(`\`${pm[1]}\``);
      }
    }
    const rm = l.match(/^\s*(?:else\s+)?if\s*\(\s*fn\s*===\s*['"]([^'"]+)['"]\s*\)/);
    if (rm) {
      rpcs.push(`- \`POST /api/db/rpc/${rm[1]}\` → \`${gwRel}\``);
    }
  }
  return { policies, rpcs };
}

function scanD1SchemaTables(schemaRel) {
  const lines = readLines(schemaRel);
  const tables = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/i);
    if (!m) continue;
    const tableName = m[1];
    const startLine = i + 1;
    let pk = '';
    const cols = [];
    for (let j = i + 1; j < lines.length; j++) {
      const clean = lines[j].replace(/--.*$/, '').trim();
      if (/^\)\s*;/.test(clean)) {
        i = j;
        break;
      }
      const pkMatch = clean.match(/^PRIMARY\s+KEY\s*\(([^)]+)\)/i);
      if (pkMatch) {
        pk = pkMatch[1].replace(/\s+/g, ' ').trim();
        continue;
      }
      const colMatch = clean.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s+(?:TEXT|INTEGER|REAL|BLOB|NUMERIC)\b(.*)$/i);
      if (colMatch) {
        cols.push(colMatch[1]);
        if (/\bPRIMARY\s+KEY\b/i.test(colMatch[2])) pk = colMatch[1];
      }
    }
    const summary =
      cols.slice(0, 7).map((c) => `\`${c}\``).join(', ') +
      (cols.length > 7 ? ` 等 ${cols.length} 列` : '');
    tables.push(`| \`${tableName}\` | \`${pk || '-'}\` | ${summary} |`);
  }
  return tables;
}

function scanWebRoutes() {
  const pageFiles = walkFiles('web/src/pages', (rel) => /\.(astro|ts|js)$/.test(rel));
  const fnFiles = walkFiles('web/functions', (rel) => /\.(ts|js)$/.test(rel));
  const pages = pageFiles.map((rel) => {
    const route =
      '/' +
      rel
        .replace(/^web\/src\/pages\//, '')
        .replace(/index\.astro$/, '')
        .replace(/\.astro$/, '/')
        .replace(/\.ts$/, '');
    return `| \`${route.replace(/\/+/g, '/')}\` | \`${rel}\` |`;
  });
  const fns = fnFiles.map((rel) => `| \`${rel}\` | ${firstDocSummary(rel)} |`);
  return { pages, fns };
}

const domainRows = scanDomainOverview();
const v2SrcRows = scanModuleFileTable(['v2/bundle/src', 'v2/shared', 'v2/compiler'], /\.(ts|mjs)$/);
const workerSrcRows = scanModuleFileTable(
  ['workers/tovcore-sync/src', 'workers/tovcore-reco/src', 'workers/tv-relay/src'],
  /\.(ts|js)$/,
);
const recoRows = scanModuleFileTable(['recommendation'], /\.(md|json|py)$/);
const largeSections = scanLargeFiles(800);
const workerRoutes = scanWorkerRoutes();
const { policies: gwPolicies, rpcs: gwRpcs } = scanGatewayRpcAndPolicies();
const syncTables = scanD1SchemaTables('workers/tovcore-sync/schema.sql');
const recoTables = scanD1SchemaTables('workers/tovcore-reco/schema.sql');
const { pages: webPages, fns: webFns } = scanWebRoutes();

const md = `# TovCore 全仓代码导航地图（自动生成）

> 本文件由 \`scripts/gen-code-map.mjs\` 自动扫描生成（\`npm run map\` 刷新，\`npm run map:check\` 门禁校验，\`pre-commit\` 自动同步）。
> 请勿手工编辑本文件；本文件不写行数 / 行号（易变数字会让每次编辑都产生改动、并行冲突），定位用 \`rg -n 符号名\`。

## 1. 全仓模块职责与体量总览

| 领域目录 | 职责边界 |
| :--- | :--- |
${domainRows.join('\n')}

### 1.1 \`v2/\` 核心源码清单（前端状态机 + 共享协议 + 编译器）

| 文件路径 | 职责摘要 |
| :--- | :--- |
${v2SrcRows.join('\n')}

### 1.2 \`workers/\` 与 \`recommendation/\` 源码清单

| 文件路径 | 职责摘要 |
| :--- | :--- |
${[...workerSrcRows, ...recoRows].join('\n')}

---

## 2. 大型文件核心符号目录（超 800 行；门禁要求为 0，出现即需拆分）

${largeSections.length ? largeSections.join('\n\n') : '（无）'}

---

## 3. Cloudflare Workers 边缘网关路由与 D1 数据契约

### 3.1 HTTP / WebSocket 入口路由
${workerRoutes.join('\n')}

### 3.2 \`workers/tovcore-sync/src/db-gateway.ts\` 白名单表策略（共 ${gwPolicies.length} 张表）
${gwPolicies.join(' · ')}

### 3.3 \`workers/tovcore-sync/src/db-gateway.ts\` RPC 路由（共 ${gwRpcs.length} 个端点）
${gwRpcs.join('\n')}

### 3.4 D1 \`tovcore-db\` 表结构（\`workers/tovcore-sync/schema.sql\`）

| 表名 | 主键 (PK) | 关键列 |
| :--- | :--- | :--- |
${syncTables.join('\n')}

### 3.5 D1 \`tovcore-reco\` 表结构（\`workers/tovcore-reco/schema.sql\`）

| 表名 | 主键 (PK) | 关键列 |
| :--- | :--- | :--- |
${recoTables.join('\n')}

---

## 4. \`web/\` 页面路由与 Pages Functions 索引

### 4.1 Astro 页面入口（共 ${webPages.length} 项）

| URL 路由 | 页面文件 |
| :--- | :--- |
${webPages.join('\n')}

### 4.2 Cloudflare Pages Functions（\`web/functions/**\`）

| 函数文件 | 职责摘要 |
| :--- | :--- |
${webFns.join('\n')}
`;

const outPath = resolve(root, 'docs/CODE_MAP.md');
if (process.argv.includes('--check')) {
  const cur = existsSync(outPath) ? readFileSync(outPath, 'utf8').replace(/\r\n/g, '\n') : '';
  if (cur !== md) {
    console.error('❌ docs/CODE_MAP.md 已过期，与当前源码不一致，请运行 npm run map 刷新！');
    process.exit(1);
  }
  console.log(`✅ docs/CODE_MAP.md 与当前源码 100% 同步（${md.split('\n').length} 行）`);
} else {
  mkdirSync(resolve(root, 'docs'), { recursive: true });
  writeFileSync(outPath, md, 'utf8');
  console.log(`✅ 已生成 docs/CODE_MAP.md（${md.split('\n').length} 行）`);
}
