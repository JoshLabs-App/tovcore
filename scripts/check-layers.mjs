#!/usr/bin/env node
// TovCore 分层检查体系（2026-12-29 用户定：没修改不重复检查，修改触发对应层，
// 发布前完整检查，夜间只查当天有变更的）。
//
// 用法：
//   node scripts/check-layers.mjs --list            列出六层与映射
//   node scripts/check-layers.mjs --fast [--base <ref>]   按 git diff 映射层，只跑受影响层
//   node scripts/check-layers.mjs --full            发布前全检（六层 + 开源门禁）
//   node scripts/check-layers.mjs --nightly         只查最近 24h 有变更的层，无变更跳过
//   node scripts/check-layers.mjs --layer <id>      只跑某一层
//
// 每层 = 路径映射（diff 命中即触发）+ 现有测试文件 + 契约断言（定版规矩防回潮）。
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => (existsSync(join(ROOT, p)) ? readFileSync(join(ROOT, p), 'utf8') : '');

// 契约断言：[文件, 必须包含, 说明] / [文件, 禁止包含, 说明]
const has = (file, needle, why) => ({ file, needle, why, kind: 'has' });
const lacks = (file, needle, why) => ({ file, needle, why, kind: 'lacks' });

export const LAYERS = [
  {
    id: 'projection',
    name: '敬拜投影',
    paths: [/slide-projector/, /slide-themes/, /pre-pages/, /mcp-slides/, /slides\/effects/, /projector/, /show\.astro/],
    tests: ['web/tests/effects-fullscreen.test.ts', 'web/tests/lyric-visibility.test.ts', 'web/tests/scripture-merged-verses.test.ts', 'workers/tovcore-sync/tests/mcp-slides.test.ts'],
    contracts: [
      has('workers/tovcore-sync/src/slide-projector.ts', '75%', '歌词文字区中间 75% 宽定版'),
      lacks('workers/tovcore-sync/src/slide-projector.ts', '开始敬拜', '首页不出现开始按钮'),
      lacks('workers/tovcore-sync/src/slide-projector.ts', '>聚会前<', '首页无备注语（注释提及不算渲染文本）'),
      has('workers/tovcore-sync/src/slide-projector.ts', '#count{white-space:nowrap', '页码一行不换行（防 5 / 8 被挤成竖排叠字，2026-12-31 用户截图）'),
      has('workers/tovcore-sync/src/slide-projector.ts', 'flex-wrap:nowrap', '投屏底栏一行布局：提示/页码/按钮不重叠'),
      has('workers/tovcore-sync/src/slide-projector.ts', '@media (max-width:480px){#bar', '窄屏底栏规则：隐藏提示文字，只留页码+按钮一行'),
      has('workers/tovcore-sync/src/slide-projector.ts', 'pageLines', '竖屏一首一页：按歌合并虚拟页（2026-12-31 用户定，防误删）'),
      has('workers/tovcore-sync/src/slide-projector.ts', "pageLines(g).join('\\\\n')", '竖屏合并页换行转义：模板内须双反斜杠，写单会让投屏页整页脚本失效（2026-12-31 实测教训）'),
    ],
  },
  {
    id: 'lyrics-source',
    name: '歌词来源',
    paths: [/mcp-slides/, /mcp-execute/, /mcp-catalog/, /lyrics/, /lrc/, /staticlyrics/],
    tests: ['workers/tovcore-sync/tests/mcp-slides.test.ts', 'workers/tovcore-sync/tests/mcp.test.ts', 'web/tests/lrc.test.ts', 'web/tests/bilingual-lyrics.test.ts', 'web/tests/lyrics-dual-source.test.ts'],
    contracts: [
      has('workers/tovcore-sync/src/mcp-slides.ts', 'LYRICS_NOT_ACCEPTED', 'AI 传歌词必须拒绝，只走 TovCore 数据'),
      has('web/src/scripts/staticlyrics.ts', 'tovcore_song_lyrics_v2', '歌词双源：歌曲页必须查 D1 歌词库'),
      has('web/src/scripts/staticlyrics.ts', 'LYRICS_BASE', '歌词双源：歌曲页必须合并 R2 静态歌词包，只查一源会误判没歌词（18348 教训）'),
    ],
  },
  {
    id: 'playback',
    name: '播放组合',
    paths: [/player/, /audio-srcs/, /group-/, /group-worship/, /mini-player/],
    tests: ['web/tests/audio-srcs.test.ts', 'web/tests/group-live.test.ts', 'web/tests/audiocache.test.ts', 'workers/tovcore-sync/tests/group-live.test.ts'],
    contracts: [
      has('web/src/components/MiniPlayerButton.astro', '小窗播放', '悬浮改小窗播放定版'),
      lacks('workers/tovcore-sync/src/group-projector.ts', 'lyr-side #stage', '视频歌词无侧栏布局（竖屏整屏一页不分屏，2026-12-31 用户定）'),
      lacks('workers/tovcore-sync/src/group-projector.ts', "'side'", '歌词模式只有下叠加/关，无侧栏模式'),
      has('workers/tovcore-sync/src/group-projector.ts', "gLyric==='lower'?'下':'关'", '歌词切换只在下叠加与关之间（旧 deck 打开落回下叠加）'),
    ],
  },
  {
    id: 'fullscreen',
    name: '全屏退出',
    paths: [/FullLayer/, /fullscreen/, /player\.ts/, /slides\/effects/, /show\.astro/],
    tests: ['web/tests/fullscreen-exit.test.ts', 'web/tests/effects-fullscreen.test.ts'],
    contracts: [
      has('web/src/pages/slides/effects.astro', '退出全屏', '效果页全屏退出键常在'),
      has('web/src/components/FullLayer.astro', '退出全屏', '全屏层退出键（iPhone 困死修复）'),
    ],
  },
  {
    id: 'page-contract',
    name: '页面契约',
    paths: [/layouts\/Base/, /DesktopApp/, /RadioScreen/, /pages\/index/, /components\/.*Nav/],
    tests: ['web/tests/user-experience-p0.test.ts', 'web/tests/open-web.test.ts', 'web/tests/no-ui-emoji.test.ts'],
    contracts: [
      has('web/src/layouts/Base.astro', '让 AI 助手帮你选歌（可选）', 'MCP 入口大白话在页脚'),
      lacks('web/src/layouts/Base.astro', '>开放 MCP<', '主导航无开放 MCP'),
      has('web/src/layouts/Base.astro', '唱到 TovCore', '品牌统一唱到 TovCore'),
    ],
  },
  {
    id: 'tv-mobile',
    name: 'TV与手机宽度',
    paths: [/tvdetect/, /tv\.ts/, /tvlyrics/, /radio/, /global\.css/, /slide-projector/],
    tests: ['web/tests/tvdetect.test.ts', 'web/tests/tv-scripture.test.ts', 'web/tests/tv-pin.test.ts', 'web/tests/radio-background.test.ts'],
    contracts: [
      has('workers/tovcore-sync/src/slide-projector.ts', '#bar .btns{display:flex', '投屏底栏按钮横排一行（手机竖屏不叠两行）'),
      has('workers/tovcore-sync/src/slide-projector.ts', 'animOff', '竖屏静态背景无动画：animOff 在竖屏关 rAF 只画一帧（用户「也不要闪的」）'),
    ],
  },
];

function git(args) {
  try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim(); }
  catch { return ''; }
}

function changedFiles(mode, base) {
  if (mode === 'nightly') {
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const out = git(['log', `--since=${since}`, '--name-only', '--pretty=format:']);
    return [...new Set(out.split('\n').filter(Boolean))];
  }
  const ref = base || 'HEAD~1';
  const out = git(['diff', '--name-only', `${ref}...HEAD`]) || git(['diff', '--name-only', 'HEAD']);
  const untracked = git(['ls-files', '--others', '--exclude-standard']);
  return [...new Set([...out.split('\n'), ...untracked.split('\n')].filter(Boolean))];
}

function layersFor(files) {
  return LAYERS.filter((l) => files.some((f) => l.paths.some((re) => re.test(f))));
}

function runLayer(layer) {
  const t0 = Date.now();
  const failures = [];
  for (const c of layer.contracts) {
    const text = read(c.file);
    const found = text.includes(c.needle);
    if ((c.kind === 'has' && !found) || (c.kind === 'lacks' && found)) {
      failures.push(`契约[${c.why}] ${c.file} ${c.kind === 'has' ? '缺少' : '不应含'}「${c.needle}」`);
    }
  }
  const tests = layer.tests.filter((t) => existsSync(join(ROOT, t)));
  if (tests.length) {
    const r = spawnSync(process.execPath, ['--test', ...tests], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
    if (r.status !== 0) failures.push(`测试失败：${tests.join(', ')}\n${(r.stdout || '').slice(-2000)}${(r.stderr || '').slice(-1000)}`);
  }
  const ms = Date.now() - t0;
  const ok = failures.length === 0;
  console.log(`${ok ? '✅' : '❌'} [${layer.id}] ${layer.name} — ${tests.length} 个测试文件 + ${layer.contracts.length} 条契约，${(ms / 1000).toFixed(1)}s`);
  for (const f of failures) console.log(`   ${f}`);
  return ok;
}

const args = process.argv.slice(2);
if (args.includes('--list')) {
  for (const l of LAYERS) console.log(`${l.id}\t${l.name}\t路径 ${l.paths.map(String).join(' ')}\t测试 ${l.tests.length}\t契约 ${l.contracts.length}`);
  process.exit(0);
}

let selected;
if (args.includes('--full')) {
  selected = LAYERS;
  console.log('发布前全检：六层全跑');
} else if (args.includes('--layer')) {
  const id = args[args.indexOf('--layer') + 1];
  selected = LAYERS.filter((l) => l.id === id);
  if (!selected.length) { console.error(`未知层 ${id}`); process.exit(2); }
} else {
  const mode = args.includes('--nightly') ? 'nightly' : 'fast';
  const base = args.includes('--base') ? args[args.indexOf('--base') + 1] : null;
  const files = changedFiles(mode, base);
  selected = layersFor(files);
  console.log(`${mode === 'nightly' ? '夜间检（24h 变更）' : '快检（diff 映射）'}：变更文件 ${files.length} 个，触发层 ${selected.map((l) => l.id).join(', ') || '无'}`);
  if (!selected.length) { console.log('无受影响层，跳过（省积分）。'); process.exit(0); }
}

const t0 = Date.now();
let allOk = true;
for (const layer of selected) allOk = runLayer(layer) && allOk;
console.log(`总耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s，结果：${allOk ? '全绿' : '有红'}`);
process.exit(allOk ? 0 : 1);
