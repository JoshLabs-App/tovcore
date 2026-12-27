/**
 * 安全区（刘海 / 灵动岛）门禁 · D-535
 *
 * 背景（D-534 事故）：iOS 壳 `.ignoresSafeArea()` + `viewport-fit=cover` 让 WebView 延伸进
 * 刘海区，推荐流顶栏 `.im-topbar` 没写 `env(safe-area-inset-top)`，整排按键被刘海挡住点不了。
 * 底栏早就做了安全区，唯独顶部漏了——这类问题不能靠人肉记住，必须发版前门禁拦住。
 *
 * 本门禁三道闸：
 *  1. 全屏浮层清单：CSS 里所有 `position:fixed` 全屏浮层必须登记进 OVERLAY_REGISTRY，
 *     并有对应的安全区处理；出现未登记的新浮层直接失败，逼作者当场处理。
 *  2. 关键顶/底区逐条断言：主舞台、移动端顶栏、电台顶栏、横屏字幕层、各底部弹层。
 *  3. TS 源码内联 `position:fixed` 清零：全屏层一律走 styles.css，别绕过本门禁。
 *
 * 新增全屏浮层的正确姿势：
 *   a. 在 styles.css 给顶/底/侧内容预留 `env(safe-area-inset-*)`（顶部用 padding/top，
 *      底部用 padding-bottom，横屏侧边用 max()）；
 *   b. 把浮层选择器登记进下面 OVERLAY_REGISTRY 并写明它的安全区子规则；
 *   c. 跑 `npm test` 确认通过。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const V2_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cssPath = path.join(V2_ROOT, 'bundle/styles.css');
const cssRaw = fs.readFileSync(cssPath, 'utf8');
// 去掉注释再解析，避免选择器里混入 /* 说明 */
const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, '');

type Block = { selector: string; body: string };
const blocks: Block[] = [];
{
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) {
    blocks.push({
      selector: m[1]!.replace(/\s+/g, ' ').trim(),
      body: m[2]!.replace(/\s+/g, ''),
    });
  }
}

/** 浮层选择器 → 必须含这些 env() 的规则选择器（selector 子串匹配，body 归一化后包含 token） */
const OVERLAY_REGISTRY: Record<string, Array<{ selector: string; tokens: string[] }>> = {
  // 沉浸式全屏播放页：自身 padding 预留顶部
  '.sp-fullscreen-sheet': [{ selector: '.sp-fullscreen-sheet', tokens: ['env(safe-area-inset-top'] }],
  // 底部动作面板：backdrop 本身不承载内容，内容在 sheet，须留底部
  '.sp-sheet-backdrop': [{ selector: '.sp-action-sheet', tokens: ['env(safe-area-inset-bottom'] }],
  // 全屏投屏页：自身预留顶部 + 底部
  '.projector-overlay': [{ selector: '.projector-overlay', tokens: ['env(safe-area-inset-top', 'env(safe-area-inset-bottom'] }],
  // 电台瀑布流（D-534 事故主体）：顶栏 + 底部信息区都要留
  '.im-feed-overlay': [
    { selector: '.im-top-zone', tokens: ['env(safe-area-inset-top'] },
    { selector: '.im-bottom-zone', tokens: ['env(safe-area-inset-bottom'] },
  ],
  // 横屏字幕层：右上角控制组用 max() 预留顶部与右侧
  '.im-land-overlay': [{ selector: '.im-land-top-actions', tokens: ['env(safe-area-inset-top', 'env(safe-area-inset-right'] }],
  // 电台设置左抽屉：顶/左/右（横屏时左边缘就是刘海）
  '.im-drawer-backdrop': [
    { selector: '.im-drawer-sheet', tokens: ['env(safe-area-inset-top', 'env(safe-area-inset-left', 'env(safe-area-inset-right'] },
  ],
  // 壳层状态栏背景条（非交互层，本身用 env 撑高度、给刘海区铺底色）
  '.sp-shell': [{ selector: '.sp-shell::before', tokens: ['env(safe-area-inset-top'] }],
};

/** 非全屏浮层、但顶/底内容贴屏幕边缘的关键区，逐条点名断言 */
const MUST_HAVE: Array<{ selector: string; tokens: string[]; why: string }> = [
  { selector: '.sp-center-stage', tokens: ['padding-top:env(safe-area-inset-top'], why: '主内容舞台顶部（歌评/选歌/探索页都靠它推开刘海）' },
  { selector: '.mob-home-topbar', tokens: ['env(safe-area-inset-top'], why: '首页移动端顶部胶囊栏' },
  { selector: '.sp-white-search-wrap', tokens: ['top:env(safe-area-inset-top'], why: '选歌页吸顶搜索框（2026-12-26 漏网：sticky 不是 fixed，旧门禁扫不到，滚动后落入灵动岛区）' },
  { selector: '.im-topbar', tokens: ['env(safe-area-inset-left', 'env(safe-area-inset-right'], why: '推荐流顶栏左右防旋转遮挡（顶部由 .im-top-zone 负责）' },
  { selector: '.np-sticky-mini', tokens: ['env(safe-area-inset-top'], why: '全屏播放页吸顶迷你条' },
  { selector: '.im-land-exit-btn', tokens: [], why: '横屏返回键（位于 .im-land-top-actions 内，随其安全区）' },
];

function findBlock(substr: string): Block | undefined {
  return blocks.find((b) => b.selector.includes(substr));
}

test('全屏浮层清单：CSS 里所有 position:fixed 全屏层都必须登记并预留安全区', () => {
  const found = new Set<string>();
  for (const b of blocks) {
    const body = b.body;
    const isFixed = body.includes('position:fixed');
    const fullscreen =
      body.includes('inset:0') ||
      (body.includes('top:0') && body.includes('left:0') && (body.includes('right:0') || body.includes('bottom:0')));
    if (!isFixed || !fullscreen) continue;
    // 提取首个 class 名作为浮层标识（伪元素如 ::before 归并到宿主）
    const cls = b.selector.match(/\.[A-Za-z][\w-]*/)?.[0];
    if (!cls) continue;
    found.add(cls);
  }

  const registered = new Set(Object.keys(OVERLAY_REGISTRY));
  const unregistered = [...found].filter((c) => !registered.has(c));
  assert.deepEqual(
    unregistered,
    [],
    `发现未登记的全屏浮层：${unregistered.join(', ')}。\n` +
      '刘海/灵动岛会盖住贴屏幕边缘的按键（见 D-534 推荐流事故）。\n' +
      '处理办法：给浮层顶/底/侧内容预留 env(safe-area-inset-*)，然后登记进 v2/tests/safe-area-gate.test.ts 的 OVERLAY_REGISTRY。',
  );

  // 已登记的每个浮层，逐条验证其安全区子规则真实存在
  for (const [overlay, reqs] of Object.entries(OVERLAY_REGISTRY)) {
    assert.ok(
      found.has(overlay as keyof typeof found & string) || findBlock(overlay),
      `OVERLAY_REGISTRY 登记的 ${overlay} 在 styles.css 里已不存在（可能是选择器改名了），请更新登记`,
    );
    for (const req of reqs) {
      for (const token of req.tokens) {
        const hit = blocks.find((b) => b.selector.includes(req.selector) && b.body.includes(token));
        assert.ok(
          hit,
          `全屏浮层 ${overlay} 的安全区子规则缺失：${req.selector} 必须包含 ${token}（D-535 门禁）`,
        );
      }
    }
  }
});

test('关键顶/底区逐条断言：主舞台、移动端顶栏、推荐流顶栏等必须含 env(safe-area-inset-*)', () => {
  for (const req of MUST_HAVE) {
    if (req.tokens.length === 0) {
      assert.ok(findBlock(req.selector), `关键区 ${req.selector} 不存在于 styles.css（${req.why}）`);
      continue;
    }
    for (const token of req.tokens) {
      const hit = blocks.find((b) => b.selector.includes(req.selector) && b.body.includes(token));
      assert.ok(hit, `关键区 ${req.selector} 缺少 ${token}（${req.why}｜D-535 门禁）`);
    }
  }
});

test('TS 源码零内联全屏浮层：全屏层一律走 styles.css，防止绕过本门禁', () => {
  const srcDir = path.join(V2_ROOT, 'bundle/src');
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else if (/\.(ts|js)$/.test(name)) {
        const text = fs.readFileSync(p, 'utf8');
        if (/position\s*:\s*fixed/.test(text)) offenders.push(path.relative(srcDir, p));
      }
    }
  };
  walk(srcDir);
  assert.deepEqual(
    offenders,
    [],
    `以下 TS 文件出现内联 position:fixed：${offenders.join(', ')}。\n` +
      '全屏浮层必须写在 bundle/styles.css 并登记进 safe-area-gate 门禁，不要内联绕过。',
  );
});

test('吸顶栏扫描：bundle 与 web 样式里 sticky+top:0 的栏必须自带顶部安全区', () => {
  // 2026-12-26 事故：.sp-white-search-wrap 是 sticky 不是 fixed，旧门禁只扫 fixed 全屏层，
  // 搜索框滚动吸顶后整块落入灵动岛区。此闸扫 App bundle + 网站样式，新增吸顶栏漏写安全区直接失败。
  const REPO_ROOT = path.resolve(V2_ROOT, '..');
  const allow: Array<{ file: string; selector: string; why: string }> = [
    { file: 'v2/bundle/styles.css', selector: '.sp-desktop-topbar', why: '仅 ≥1024px 桌面媒体查询内，无刘海' },
    { file: 'web/src/components/RadioScreen.astro', selector: '.rd-vslot', why: '电台视频槽，顶部由固定播放器高度 --yt-h 占位' },
  ];
  const files: string[] = ['v2/bundle/styles.css'];
  const walk = (dir: string) => {
    for (const name of fs.readdirSync(dir)) {
      const fp = path.join(dir, name);
      if (fs.statSync(fp).isDirectory()) walk(fp);
      else if (/\.(astro|css|html)$/.test(name)) files.push(path.relative(REPO_ROOT, fp));
    }
  };
  walk(path.join(REPO_ROOT, 'web/src'));
  walk(path.join(REPO_ROOT, 'web/public'));

  const offenders: string[] = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const selector = m[1]!.replace(/\s+/g, ' ').trim();
      const body = m[2]!.replace(/\s+/g, '');
      const stickyTop = body.includes('position:sticky') && /(^|;)top:0(;|$)/.test(body);
      if (!stickyTop) continue;
      if (body.includes('env(safe-area-inset-top')) continue;
      if (allow.some((a) => a.file === file && selector.includes(a.selector))) continue;
      offenders.push(`${file} :: ${selector}`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    '以下吸顶栏贴屏幕顶部却没预留刘海/灵动岛安全区，滚动吸顶后栏内按键会被挡住：\n' +
      offenders.join('\n') +
      '\n处理：top 改 env(safe-area-inset-top, 0px)（或 padding-top 预留），确属桌面/占位例外则登记进本测试 allow 并写明原因。',
  );
});
