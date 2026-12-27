#!/usr/bin/env node
/**
 * CI Zero-Supabase Residual Gate for 01TovCore
 * Fails with exit code 1 if any active code, native shell, harvest script, config,
 * manifest, or build artifact references Supabase URLs, legacy project refs, SDK
 * packages, or PostgREST RPC paths, OR if required build artifacts are missing.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const isCiSourceGate = process.argv.includes("--ci");

const STRICT_PATTERNS = [
  /supabase\.co/i,
  /tgobadhdylarhssudplc/i,
  /@supabase\/supabase-js/i,
  /rest\/v1\/rpc/i,
  /\bsupabase\b/i,
];

const SCAN_TARGETS = [
  "web/src",
  "web/functions",
  "web/public",
  "web/package.json",
  "web/package-lock.json",
  "web/wrangler.toml",
  "web/dist",
  "workers",
  "v2/shared",
  "v2/bundle",
  "v2/shells",
  "v2/tests",
  "v2/package.json",
  "v2/dist/bundle",
  "harvest",
  "scripts",
  "web/scripts",
];

// Required build artifacts and active roots — missing any of these MUST fail (never silently skip)
const REQUIRED_TARGETS = [
  "web/src",
  "web/functions",
  ...(isCiSourceGate ? [] : ["web/dist"]),
  "workers/tovcore-sync",
  "workers/tovcore-reco",
  "v2/bundle",
  "v2/shells",
  // 构建产物：--ci 源码门禁在构建前跑（D-527 起部署现场构建 v2 内核），构建后的全量门禁再要求
  ...(isCiSourceGate ? [] : ["v2/dist/bundle"]),
  "harvest",
  "scripts",
  "web/scripts",
];

const IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  ".wrangler",
  ".astro",
  "build",
  ".build",
  ".gradle",
  ".kotlin",
  "__pycache__",
]);

const TEXT_EXTS = new Set([
  ".ts", ".tsx", ".js", ".mjs", ".cjs", ".astro", ".json", ".jsonc",
  ".toml", ".sql", ".css", ".html", ".txt", ".md", ".xml", ".yaml", ".yml",
  ".kt", ".kts", ".java", ".swift", ".py", ".sh", ".plist",
]);

const violations = [];
const missingRequired = [];

for (const req of REQUIRED_TARGETS) {
  const abs = path.join(ROOT, req);
  if (!fs.existsSync(abs)) {
    missingRequired.push(req);
  } else if (fs.statSync(abs).isDirectory() && fs.readdirSync(abs).length === 0) {
    missingRequired.push(`${req} (empty directory)`);
  }
}

function scanFile(absPath) {
  const rel = path.relative(ROOT, absPath);
  if (rel === "scripts/check-no-supabase.mjs") return;
  const ext = path.extname(absPath).toLowerCase();
  if (ext && !TEXT_EXTS.has(ext)) return;
  let content;
  try {
    content = fs.readFileSync(absPath, "utf8");
  } catch {
    return;
  }
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (
      (rel === "package.json" || rel === "web/package.json" || rel === "v2/package.json" || rel === "web/scripts/deploy.sh" || rel === "web/scripts/site-build.sh") &&
      line.includes("check-no-supabase")
    ) {
      continue;
    }
    for (const re of STRICT_PATTERNS) {
      if (re.test(line)) {
        violations.push({
          file: rel,
          line: i + 1,
          pattern: re.source,
          snippet: line.trim().slice(0, 140),
        });
        break;
      }
    }
  }
}

function walk(target) {
  const abs = path.join(ROOT, target);
  if (!fs.existsSync(abs)) return;
  const st = fs.statSync(abs);
  if (st.isFile()) {
    scanFile(abs);
    return;
  }
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const childRel = path.join(target, entry.name);
    const childAbs = path.join(ROOT, childRel);
    let childStat;
    try {
      childStat = fs.statSync(childAbs);
    } catch {
      continue;
    }
    if (childStat.isDirectory()) walk(childRel);
    else if (childStat.isFile()) scanFile(childAbs);
  }
}

for (const t of SCAN_TARGETS) walk(t);

if (missingRequired.length > 0) {
  console.error(`[check-no-supabase] FAILED: missing required active target(s) / build artifact(s):`);
  for (const m of missingRequired) console.error(`  - ${m}`);
  process.exit(1);
}

if (violations.length > 0) {
  console.error(`[check-no-supabase] FAILED: ${violations.length} residual reference(s) found:`);
  for (const v of violations.slice(0, 50)) {
    console.error(`  - ${v.file}:${v.line} (${v.pattern}): ${v.snippet}`);
  }
  process.exit(1);
}

console.log(`[check-no-supabase] PASS: 0 Supabase residuals across ${SCAN_TARGETS.length} active targets (all ${REQUIRED_TARGETS.length} required artifacts verified).`);
