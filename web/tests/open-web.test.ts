import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { renderVerseMarkdown } from '../src/lib/ssr/verse-markdown.ts';
import type { VerseView } from '../src/lib/ssr/list-render.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

test('robots.txt allows mainstream search and AI crawlers while blocking internal paths', () => {
  const robots = read('web/public/robots.txt');
  assert.match(robots, /Sitemap:\s*https:\/\/tovcore\.com\/sitemap\.xml/);
  assert.match(robots, /Disallow:\s*\/admin\//);
  for (const bot of ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'OAI-SearchBot', 'ChatGPT-User', 'anthropic-ai']) {
    const blockRe = new RegExp(`User-agent:\\s*${bot}[\\s\\S]*?(?=\\nUser-agent:|\\nSitemap:|$)`, 'i');
    const block = robots.match(blockRe)?.[0] ?? '';
    assert.ok(block.length > 0, `Missing User-agent block for ${bot}`);
    assert.match(block, /Allow:\s*\//, `${bot} should explicitly Allow: /`);
    assert.doesNotMatch(block, /^Disallow:\s*\/\s*$/m, `${bot} must not Disallow: /`);
  }
});

test('_headers keeps public pages embeddable, enables CORS * on public assets, and isolates /admin/*', () => {
  const headers = read('web/public/_headers');
  const globalBlock = headers.match(/\/\*\r?\n(?:  .*\r?\n)+/)?.[0] ?? '';
  assert.ok(globalBlock.length > 0, 'Missing /* block in _headers');
  assert.doesNotMatch(globalBlock, /X-Frame-Options/i);
  assert.doesNotMatch(globalBlock, /frame-ancestors/i);

  const adminBlock = headers.match(/\/admin\/\*\r?\n(?:  .*\r?\n)+/)?.[0] ?? '';
  assert.match(adminBlock, /X-Frame-Options:\s*DENY/i);
  assert.match(adminBlock, /Content-Security-Policy:[^\n]*frame-ancestors 'none'/i);
  assert.match(adminBlock, /X-Robots-Tag:[^\n]*noindex/i);

  for (const route of ['/*.json', '/.well-known/mcp.json', '/llms.txt', '/llms-full.txt']) {
    const escaped = route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const block = headers.match(new RegExp(`${escaped}\\r?\\n(?:  .*\\r?\\n)+`))?.[0] ?? '';
    assert.match(block, /Access-Control-Allow-Origin:\s*\*/i, `Missing CORS * for ${route}`);
  }
});

test('Pages Functions omit X-Frame-Options and emit CORS * on Markdown endpoints', () => {
  for (const rel of [
    'web/functions/_ssr/serve.ts',
    'web/functions/song/[[path]].ts',
    'web/functions/app/evaluations.json.ts',
    'web/functions/_shared/compressed-asset.ts',
  ]) {
    assert.doesNotMatch(read(rel), /x-frame-options/i, `${rel} must not set X-Frame-Options`);
  }

  const serve = read('web/functions/_ssr/serve.ts');
  assert.match(serve, /request\.method\s*===\s*'OPTIONS'/);
  assert.match(serve, /'access-control-allow-origin':\s*'\*'/);
  assert.match(read('web/functions/v/[[path]].ts'), /renderMarkdown:\s*renderVerseMarkdown/);
});

test('renderVerseMarkdown outputs structured scripture, canonical URL, and song links', () => {
  const sample: VerseView = {
    head: { title: '约翰福音 3:16', titleEn: 'John 3:16', description: '', path: '/v/john-3-16/', jsonld: [] },
    ref: '约翰福音 3:16',
    en: 'John 3:16',
    book: { zh: '约翰福音', en: 'John', url: '/book/john/' },
    zh: [['16', '神爱世人，甚至将他的独生子赐给他们。']],
    enText: [['16', 'For God so loved the world, that he gave his one and only Son.']],
    songs: [{ id: '1', t: '爱的代价', a: '野地百合', ae: 'Lilies of the Field', al: '', sl: 'zh', tag: null, sc: 8.3, tr: '' }],
  };
  const md = renderVerseMarkdown(sample);
  assert.match(md, /# 约翰福音 3:16 \(John 3:16\)/);
  assert.match(md, /https:\/\/tovcore\.com\/v\/john-3-16\//);
  assert.match(md, /神爱世人/);
  assert.match(md, /For God so loved the world/);
  assert.match(md, /8\.3\/10/);
  assert.match(md, /https:\/\/tovcore\.com\/song\/1\.md/);
  assert.match(md, /Remote MCP: https:\/\/tovcore\.com\/api\/mcp/);
});

test('Base.astro and global.css implement ?embed=1 headless embed mode', () => {
  const base = read('web/src/layouts/Base.astro');
  assert.match(base, /dataset\.embed='1'/);
  assert.ok(!base.includes('playRadio(radio().lane)'), 'cold start never autoplays, embed included');
  assert.match(base, /'embed'/);

  const css = read('web/src/styles/global.css');
  assert.match(css, /html\[data-embed="1"\] header\.top/);
  assert.match(css, /html\[data-embed="1"\] \.desktop-tools/);
  assert.match(css, /html\[data-embed="1"\] nav\.tabbar/);
  assert.match(css, /html\[data-embed="1"\] footer\.foot/);
  assert.match(css, /html\[data-embed="1"\] #ibar/);
});
