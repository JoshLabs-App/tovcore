// 按影响范围发布（JOSHUA 2026-12-24）：用 SCOPE_PLAN=1 演习，证明各档跳过什么、保留什么；full 与改动前完全一致。不部署、不碰网络。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../..')
const SCRIPTS = { 'deploy.sh': 'web/scripts/deploy.sh', 'site-build.sh': 'web/scripts/site-build.sh', 'release-pack.sh': 'v2/scripts/release-pack.sh' } as const
const GATE_OF = { 'deploy.sh': 'perf_gate', 'site-build.sh': 'v2_full_tests', 'release-pack.sh': 'pack_unit_tests' } as const
const plan = (script: keyof typeof SCRIPTS, scope?: string) => {
  const env: NodeJS.ProcessEnv = { ...process.env, SCOPE_PLAN: '1' }
  delete env.SCOPE
  if (scope !== undefined) env.SCOPE = scope
  return execFileSync('bash', [resolve(ROOT, SCRIPTS[script])], { encoding: 'utf8', cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })
}

for (const script of Object.keys(SCRIPTS) as (keyof typeof SCRIPTS)[]) {
  const gate = GATE_OF[script]
  test(`${script}：copy / data / page 跳过 ${gate}，仍列出必跑保护`, () => {
    for (const s of ['copy', 'data', 'page']) {
      const out = plan(script, s)
      assert.match(out, new RegExp(`跳过 ${gate}`), s)
      assert.match(out, /必跑 /, s)
    }
  })
  test(`${script}：full、不写、重档、乱写都按 full 全套`, () => {
    for (const s of [undefined, 'full', 'gateway', 'login', 'payment', 'shared', 'oops', '']) {
      const out = plan(script, s)
      assert.match(out, new RegExp(`运行 ${gate}`), String(s))
      assert.doesNotMatch(out, /跳过/, String(s))
    }
  })
}

test('必跑保护写进计划：曲库 / .cache / 发布锁 / check:pack / 探活', () => {
  const d = plan('deploy.sh', 'copy')
  for (const k of ['曲库>=40000', '.cache', '已提交main', '发布锁', '部署后check:pack']) assert.ok(d.includes(k), k)
})

test('脚本里只有三处门禁挂在范围开关后，其余保护没有任何开关', () => {
  for (const [name, p] of Object.entries(SCRIPTS)) {
    const src = readFileSync(resolve(ROOT, p), 'utf8')
    const guarded = [...src.matchAll(/scope_skips (\w+)/g)].map((m) => m[1])
    assert.deepEqual(guarded, [GATE_OF[name as keyof typeof SCRIPTS]], name)
  }
  const deploy = readFileSync(resolve(ROOT, SCRIPTS['deploy.sh']), 'utf8')
  const build = readFileSync(resolve(ROOT, SCRIPTS['site-build.sh']), 'utf8')
  // 这些行不在任何 scope_skips 分支里：直接顶格、无条件执行
  for (const needle of ['npm run -s check:pack', 'check:upgrade', 'flow-tests/with-server.mjs', '禁止部署（防止掉歌）']) assert.ok(deploy.includes(needle), needle)
  assert.ok(build.includes('-lt 40000'))
  assert.doesNotMatch(deploy, /scope_skips[^\n]*\n[^\n]*check:pack/)
})
