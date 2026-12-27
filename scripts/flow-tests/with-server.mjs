#!/usr/bin/env node
// 一条命令跑流程剧本：自己起 V2 本机预览服（空闲端口，服务本目录 v2/dist），跑完只关自己起的那个。
//   node scripts/flow-tests/with-server.mjs [--only a,b] [--json]
//   node scripts/flow-tests/with-server.mjs --base https://tovcore.com/web   # 对线上跑（不起服务；剧本默认拦写请求）
// 前提：v2/dist/bundle 已构建（发布脚本里 site-build.sh 之后就有）。云端构建机没有公用库，自动跳过。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
if (!existsSync(join(homedir(), 'bin/flow-test-lib.mjs'))) {
  if (process.env.CI || process.env.WORKERS_CI) { console.warn('[流程剧本] 云端构建没有公用库和 Chrome，跳过（本机发布照常卡）'); process.exit(0); }
  console.error('缺少 ~/bin/flow-test-lib.mjs（全系公用的流程剧本库）'); process.exit(2);
}
const args = process.argv.slice(2);
const runner = join(ROOT, 'scripts/flow-tests/run.mjs');
const run = (extra) => new Promise((res) => spawn(process.execPath, [runner, ...args, ...extra], { stdio: 'inherit' }).on('exit', (c) => res(c ?? 1)));

if (args.includes('--base')) process.exit(await run([]));

if (!existsSync(join(ROOT, 'v2/dist/bundle/index.html'))) { console.error('v2/dist/bundle 还没构建（先 npm --prefix v2 run build）'); process.exit(2); }
const port = await new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const srv = spawn(process.execPath, ['--experimental-strip-types', join(ROOT, 'v2/tests/dev-preview-server.ts')], { cwd: join(ROOT, 'v2'), env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
let code = 1;
try {
  const t0 = Date.now();
  while (true) {
    try { if ((await fetch(`http://127.0.0.1:${port}/`)).ok) break; } catch {}
    if (Date.now() - t0 > 20000) throw new Error('本机预览服 20 秒没起来');
    await new Promise((r) => setTimeout(r, 200));
  }
  code = await run(['--base', `http://127.0.0.1:${port}`]);
} finally {
  srv.kill();
}
process.exit(code);
