#!/usr/bin/env node
// 用户流程剧本：像真人一样点按钮，检查电台滑动 / 播放页 / 搜索 / 上新曲目这类「点一串之后状态不对」的 bug。
// 公用库 ~/bin/flow-test-lib.mjs；本项目只写 flows/*.mjs。说明 docs/FLOW-TESTS.md。
// 用法：node scripts/flow-tests/run.mjs --base http://127.0.0.1:<端口> [--only feed-wheel-steps,player-sheet] [--json]
// 本机预览服：cd v2 && PORT=4391 node --experimental-strip-types tests/dev-preview-server.ts（或 node scripts/flow-tests/serve.mjs 一条命令起停）
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const lib = await import(pathToFileURL(join(homedir(), 'bin/flow-test-lib.mjs')).href);
await lib.runFlowTests({ flowsDir: join(HERE, 'flows') });
