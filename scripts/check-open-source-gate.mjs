#!/usr/bin/env node
// Open-source gate: this repo is the public main repo. It must never contain
// secrets, account identifiers, modern hymn lyrics in full, the CUV
// new-punctuation text, or the audio-proxy worker. Run in CI on every push/PR
// and locally before committing:  node scripts/check-open-source-gate.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();
const SELF = 'scripts/check-open-source-gate.mjs';
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', '.astro']);
const TEXT_EXT = /\.(ts|tsx|js|mjs|cjs|json|jsonc|md|toml|yml|yaml|sh|py|astro|html|css|swift|kt|xml|txt|sql|plist|xcconfig|gradle|properties)$/i;

// Paths that are B-class (private data / copyrighted / ops) and must not exist here.
const FORBIDDEN_PATHS = [
  /(^|\/)audio-proxy(\/|$)/,                 // audio proxy worker stays private
  /(^|\/)cuv-simp\.json$/,                   // CUV new-punctuation text
  /(^|\/)(lyrics|lyrics-full|song-lyrics)[^\/]*\.(json|txt|csv|db|sqlite3?)$/i, // full-lyrics data files (code named lyrics.* is fine)
  /(^|\/)data\/lyrics(\/|$)/i,
  /(^|\/)\.env(\.|$)/,                       // env files (except .env.example handled below)
  /\.(pem|key|p12|keystore|jks)$/i,          // key material
];
const ALLOWED_PATHS = [/\.env\.example$/];

const PLACEHOLDER = /YOUR_[A-Z_]+|example|placeholder|redacted|xxxx|<[^>]+>|\$\{|process\.env|import\.meta/i;
// Test fixtures that look token-like but are not real credentials.
const FIXTURE = /0123456789abcdef|optional_personal|old\.user@gmail\.com|test|fake|dummy|sample/i;

const RULES = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/],
  ['github-token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/],
  ['openai-style-key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}\b/],
  ['aws-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['bearer-token', /Authorization["']?\s*[:=]\s*["'`]Bearer\s+[A-Za-z0-9._-]{24,}["'`]/],
  ['tovcore-personal-token', /\btvc_[A-Za-z0-9_-]{24,}\b/],
  ['cloudflare-account-id', /account_id["']?\s*[:=]\s*["'][0-9a-f]{32}["']/],
  ['d1-database-id', /database_id["']?\s*[:=]\s*["'][0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}["']/],
  ['kv-namespace-id', /"binding"\s*:[^}]*?"id"\s*:\s*"[0-9a-f]{32}"/],
  ['apple-team-id', /DEVELOPMENT_TEAM\s*[:=]\s*["']?[A-Z0-9]{10}\b|["'][A-Z0-9]{10}\.(?:app|me)\./],
  ['personal-gmail', /[A-Za-z0-9._%+-]+@gmail\.com/i],
  ['secret-assignment', /(?:api[_-]?key|secret|password|passwd|access[_-]?token|auth[_-]?token|private[_-]?key)["']?\s*[:=]\s*["'][^"'\s]{16,}["']/i],
  ['cuv-new-punctuation', /和合本新标点版全文|新标点和合本全文/], // cuv-simp.json path itself is forbidden above; mere mentions in code are fine
];

const failures = [];
let scanned = 0;

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const rel = relative(ROOT, full).split(sep).join('/');
    const st = statSync(full);
    if (st.isDirectory()) { walk(full); continue; }
    if (FORBIDDEN_PATHS.some((r) => r.test(rel)) && !ALLOWED_PATHS.some((r) => r.test(rel))) {
      failures.push(`${rel}: forbidden B-class path`);
      continue;
    }
    if (rel === SELF || !TEXT_EXT.test(rel) || st.size > 8 * 1024 * 1024) continue;
    scanned++;
    const text = readFileSync(full, 'utf8');
    for (const [rule, re] of RULES) {
      const m = text.match(new RegExp(re.source, re.flags.includes('i') ? 'gi' : 'g'));
      if (!m) continue;
      for (const hit of m) {
        if (PLACEHOLDER.test(hit) || FIXTURE.test(hit)) continue;
        if (rule === 'secret-assignment' && /(^|\/)tests?\/|\.test\./.test(rel)) continue; // test fixtures
        // personal-gmail: only flag non-fixture addresses (handled by FIXTURE above)
        failures.push(`${rel}: ${rule} match (value withheld)`);
        break;
      }
    }
    // Full modern-lyrics dataset heuristic: a JSON file carrying many long
    // lyric bodies. Public-domain bible JSON under data/bible is exempt.
    if (rel.endsWith('.json') && !rel.startsWith('data/bible/') && st.size > 200 * 1024) {
      const lyricKeys = (text.match(/"(?:lyrics|lyric|歌词)"\s*:/g) || []).length;
      if (lyricKeys >= 20) failures.push(`${rel}: looks like a full-lyrics dataset (${lyricKeys} lyric fields)`);
    }
  }
}

walk(ROOT);
if (failures.length) {
  console.error(`OPEN-SOURCE GATE FAILED (${failures.length}):`);
  for (const f of failures) console.error(' -', f);
  process.exit(1);
}
console.log(`open-source gate OK: ${scanned} text files scanned, no secrets / lyrics-full / B-class paths`);
