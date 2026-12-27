// 独立 Worker 联动发布（H4）：改了 workers/ 或它打包的共享文件，部署脚本就会联动发对应 Worker；没改就不发。
// 用 DEPLOY_WORKERS_DRYRUN=1 试跑，只看「会发 / 不用发」，不上传。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const LIB = resolve(import.meta.dirname, '../scripts/deploy-workers.sh')
const DEPLOY = resolve(import.meta.dirname, '../scripts/deploy.sh')
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()

function setup() {
  const repo = mkdtempSync(join(tmpdir(), 'deploy-workers-'))
  git(repo, 'init', '-q')
  git(repo, 'config', 'user.email', 't@t'); git(repo, 'config', 'user.name', 't')
  const put = (p: string, s: string) => { mkdirSync(join(repo, p, '..'), { recursive: true }); writeFileSync(join(repo, p), s) }
  for (const p of ['workers/tovcore-reco/src/a.js', 'workers/tovcore-sync/src/a.ts', 'workers/tv-relay/src/a.ts', 'v2/shared/x.ts', 'data/bethel.json', 'data/bethel-switch.json', 'data/youtube.json', 'web/other.txt']) put(p, '1')
  const commit = (m: string) => { git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', m); return git(repo, 'rev-parse', '--short', 'HEAD') }
  const first = commit('first')
  const dryRun = (commitSha: string) => execFileSync('bash', ['-c', `. "${LIB}"; deploy_all_workers`], {
    encoding: 'utf8',
    env: { ...process.env, DEPLOY_WORKERS_DRYRUN: '1', COMMON: join(repo, '.git'), MAIN: repo, COMMIT: commitSha, WT: repo },
  })
  const record = (name: string, sha: string) => writeFileSync(join(repo, '.git', `tovcore-worker-deployed.${name}`), git(repo, 'rev-parse', sha))
  return { repo, put, commit, first, dryRun, record }
}
const willDeploy = (out: string) => [...out.matchAll(/会发布 Worker：(\S+)/g)].map((m) => m[1])

test('没有发布记录：三个 Worker 都会发一次，顺序 reco → sync → tv-relay', () => {
  const t = setup()
  assert.deepEqual(willDeploy(t.dryRun(t.first)), ['tovcore-reco', 'tovcore-sync', 'tv-relay'])
})

test('记录就是本次提交：都不用发', () => {
  const t = setup()
  for (const n of ['tovcore-reco', 'tovcore-sync', 'tv-relay']) t.record(n, t.first)
  assert.deepEqual(willDeploy(t.dryRun(t.first)), [])
})

test('只改网站无关文件：都不用发', () => {
  const t = setup()
  for (const n of ['tovcore-reco', 'tovcore-sync', 'tv-relay']) t.record(n, t.first)
  t.put('web/other.txt', '2')
  assert.deepEqual(willDeploy(t.dryRun(t.commit('web only'))), [])
})

test('改了 workers/tovcore-sync：只联动发 tovcore-sync', () => {
  const t = setup()
  for (const n of ['tovcore-reco', 'tovcore-sync', 'tv-relay']) t.record(n, t.first)
  t.put('workers/tovcore-sync/src/a.ts', '2')
  assert.deepEqual(willDeploy(t.dryRun(t.commit('sync'))), ['tovcore-sync'])
})

test('改了 workers/tovcore-reco / tv-relay：各自联动', () => {
  const t = setup()
  for (const n of ['tovcore-reco', 'tovcore-sync', 'tv-relay']) t.record(n, t.first)
  t.put('workers/tovcore-reco/src/a.js', '2'); t.put('workers/tv-relay/src/a.ts', '2')
  assert.deepEqual(willDeploy(t.dryRun(t.commit('reco+relay'))), ['tovcore-reco', 'tv-relay'])
})

test('同步网关打包的共享文件（v2/shared、data/bethel.json 等）变了：重发 tovcore-sync', () => {
  const t = setup()
  for (const n of ['tovcore-reco', 'tovcore-sync', 'tv-relay']) t.record(n, t.first)
  t.put('v2/shared/x.ts', '2'); t.put('data/youtube.json', '2')
  assert.deepEqual(willDeploy(t.dryRun(t.commit('shared'))), ['tovcore-sync'])
})

test('记录的提交已经不存在：当作没记录，重发', () => {
  const t = setup()
  writeFileSync(join(t.repo, '.git', 'tovcore-worker-deployed.tv-relay'), 'deadbeef'.repeat(5))
  assert.ok(willDeploy(t.dryRun(t.first)).includes('tv-relay'))
})

test('deploy.sh 真的接了联动：网站发布成功后载入并调用，且检查失败标记', () => {
  const s = readFileSync(DEPLOY, 'utf8')
  assert.match(s, /\. "\$WT\/web\/scripts\/deploy-workers\.sh"\s*\n\s*deploy_all_workers/)
  assert.ok(s.indexOf('deploy_all_workers') > s.indexOf('pages deploy'), '联动必须在网站发布之后')
  assert.match(s, /\[ "\$WORKER_FAIL" = 0 \]/)
})
