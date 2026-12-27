// 云端发热更包用的几步（D-533），由 web/scripts/cloud-release.sh 调用。
//   node compiler/cloud-pack.mjs next-no   内核内容和线上热更包不同 → 打印下一个发布编号；相同 → 打印 0
//       做法：用线上那份的构建时间和编号重新出包，比 bundleId（同样的代码出包逐字节一致）。只能在正式构建之前跑，会覆盖 dist。
//   node compiler/cloud-pack.mjs sign      用 TOVCORE_PACK_SIGNING_KEY_B64（私钥 PEM 的 base64）给 dist/pack-manifest.json 签名；
//       钥匙不对（和三端内置公钥不配对）就失败，不改文件。
//   node compiler/cloud-pack.mjs check-key 只验钥匙配不配对，不写文件（内核没变时每次发布也验，免得到要发包那天才发现）
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { signManifest, verifyManifestSignature } from './pack-sign.mjs';

const V2 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(V2, 'dist/pack-manifest.json');
const read = () => JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));

async function getJson(url) {
  const r = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${url} HTTP ${r.status}`);
  return r.json();
}

async function nextNo() {
  const live = await getJson('https://dl.tovcore.com/v3/pack-manifest.json');
  if (!verifyManifestSignature(live) || !(live.releaseNo >= 1001)) throw new Error('线上热更包清单验签不过或没有编号');
  const corpus = path.join(V2, 'dist/corpus');
  fs.mkdirSync(corpus, { recursive: true });
  fs.writeFileSync(path.join(corpus, 'corpus-meta.json'), JSON.stringify(await getJson('https://dl.tovcore.com/corpus/corpus-meta.json')));
  execFileSync(process.execPath, ['compiler/build-bundle.mjs'], {
    cwd: V2,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, TOVCORE_ALLOW_UNSIGNED_DEV: '1', TOVCORE_PACK_BUILT_AT_MS: String(live.builtAt), TOVCORE_RELEASE_NO: String(live.releaseNo) },
  });
  if (read().bundleId === live.bundleId) return 0;
  const head = Number(execFileSync('git', ['-C', V2, 'log', '-1', '--format=%ct', 'HEAD'], { encoding: 'utf8' })) * 1000;
  // 原生壳按 builtAt 防回滚：比线上旧的提交发出去也会被拒收
  if (head <= live.builtAt) throw new Error('这次提交比线上热更包旧，不能发');
  return live.releaseNo + 1;
}

function signed() {
  const pem = Buffer.from(process.env.TOVCORE_PACK_SIGNING_KEY_B64 || '', 'base64').toString('utf8');
  if (!pem.includes('PRIVATE KEY')) throw new Error('构建密钥 TOVCORE_PACK_SIGNING_KEY_B64 缺失或不是私钥的 base64');
  let doc;
  try { doc = signManifest(read(), pem); } catch { throw new Error('私钥格式不对，签不了名'); } // 不带原始错误，免得日志里出现钥匙内容
  if (!verifyManifestSignature(doc)) throw new Error('私钥和 App 内置公钥不配对，所有手机都会拒收，停止');
  return doc;
}

function sign() {
  const doc = signed();
  fs.writeFileSync(MANIFEST, JSON.stringify(doc, null, 2));
  return `已签名 bundleId ${doc.bundleId}，V${doc.releaseNo}`;
}

function checkKey() {
  signed();
  return '热更包签名私钥可用，与 App 内置公钥配对';
}

try {
  const run = { 'next-no': nextNo, sign, 'check-key': checkKey }[process.argv[2]];
  if (!run) throw new Error('用法：cloud-pack.mjs next-no | sign | check-key');
  console.log(await run());
} catch (e) {
  console.error(`✘ ${e.message}`);
  process.exit(1);
}
