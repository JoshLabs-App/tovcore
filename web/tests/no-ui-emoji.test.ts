import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCAN_ROOTS = [
  path.join(REPO_ROOT, 'web/src'),
  path.join(REPO_ROOT, 'v2/bundle/src'),
];

// 禁止在正式界面源码中使用彩色卡通 Emoji（📺 📲 🎬 ✨ 📖 🍎 🖥️ 🔗 🔀 🎲 📄 📱 🔒 📽 🔇 🔊 👍 等）充当图标（D-512）
const COLORFUL_EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2728}]/gu;

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walkFiles(full, out);
    } else if (/\.(ts|tsx|js|mjs|astro|css|html)$/.test(ent.name)) {
      out.push(full);
    }
  }
  return out;
}

function stripComments(src: string): string {
  return src
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

test('No colorful UI emojis in web/src and v2/bundle/src (D-512)', () => {
  const offenders: string[] = [];
  for (const root of SCAN_ROOTS) {
    for (const file of walkFiles(root)) {
      const cleaned = stripComments(fs.readFileSync(file, 'utf8'));
      const matches = [...cleaned.matchAll(COLORFUL_EMOJI_RE)];
      if (matches.length > 0) {
        const uniq = [...new Set(matches.map((m) => m[0]))].join(' ');
        offenders.push(`${path.relative(REPO_ROOT, file)}: ${uniq}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});
