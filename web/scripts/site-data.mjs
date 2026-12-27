// 网站构建数据与私有 R2（tovcore-build）之间的搬运（D-531）。歌曲源数据有版权内容，桶不开公开访问。
//   node scripts/site-data.mjs push-source   本机：上传 .cache 里构建要的歌曲源数据（内容没变就跳过）
//   node scripts/site-data.mjs pull          云端：取回源数据 + D1 快照；缺、坏、过期就失败
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WRANGLER_VERSION } from './preupload-pages-assets.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CACHE = path.join(ROOT, '.cache');
const BUCKET = 'tovcore-build';
export const MIN_SONGS = 40000;
const D1_MAX_AGE_MS = 3 * 3600_000;
export const D1_SNAPSHOT = path.join(CACHE, 'd1-snapshot.json');

const sha256 = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const countLines = (f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).length;

/** D1 快照能不能用：四份名单都在、没过期。返回错误说明，能用返回 null。 */
export function snapshotProblem(doc, now = Date.now()) {
  const at = Date.parse(doc?.generatedAt ?? '');
  if (!Number.isFinite(at)) return 'D1 快照没有时间';
  if (now - at > D1_MAX_AGE_MS) return `D1 快照已过期（${doc.generatedAt}），查 tovcore-publisher 的定时任务`;
  for (const n of ['admin_edits', 'revisions', 'song_hidden', 'user_youtube'])
    if (!Array.isArray(doc.rows?.[n])) return `D1 快照缺 ${n}`;
  return null;
}

function r2(verb, key, file) {
  const args = ['-y', `wrangler@${WRANGLER_VERSION}`, 'r2', 'object', verb, `${BUCKET}/${key}`, '--remote', '--file', file];
  for (let i = 1; ; i++) {
    try {
      return execFileSync('npx', args, { cwd: os.tmpdir(), stdio: ['ignore', 'ignore', 'pipe'], timeout: 480_000 });
    } catch (e) {
      const why = String(e.stderr || e.message);
      if (/does not exist|not found|404/i.test(why) || i === 3) throw new Error(`R2 ${verb} ${key} 失败：${why.slice(-400)}`);
      console.warn(`R2 ${verb} ${key} 第 ${i} 次失败，重试`);
    }
  }
}

function withTemp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tovcore-data-'));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function getJson(key, dir) {
  const f = path.join(dir, 'pointer.json');
  r2('get', key, f);
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

function tryGetJson(key, dir) {
  try { return getJson(key, dir); } catch { return null; }
}

/** 先传内容、再改指针：传到一半断掉，指针仍指向上一份完整的。 */
function putPointed(prefix, file, ext, meta, dir) {
  const hash = sha256(file);
  const doc = { key: `${prefix}/${hash.slice(0, 16)}.${ext}`, sha256: hash, bytes: fs.statSync(file).size, ...meta, createdAt: new Date().toISOString() };
  r2('put', doc.key, file);
  const p = path.join(dir, 'pointer-out.json');
  fs.writeFileSync(p, JSON.stringify(doc));
  r2('put', `${prefix}/latest.json`, p);
  return doc;
}

function sourceFiles() {
  const artists = path.join(CACHE, 'artists');
  return ['zanmei/songs.jsonl', ...fs.readdirSync(artists).filter((f) => f.endsWith('.jsonl')).sort().map((f) => `artists/${f}`)];
}

export function pushSource() {
  const files = sourceFiles();
  const songs = countLines(path.join(CACHE, files[0]));
  if (songs < MIN_SONGS) throw new Error(`本机 songs.jsonl 只有 ${songs} 首（< ${MIN_SONGS}），不上传`);
  const contentId = createHash('sha256').update(files.map((f) => `${f} ${sha256(path.join(CACHE, f))}\n`).join('')).digest('hex');
  withTemp((dir) => {
    if (tryGetJson('source/latest.json', dir)?.contentId === contentId) return console.log('歌曲源数据与云端一致，不用传');
    const tar = path.join(dir, 'source.tar.gz');
    execFileSync('tar', ['-czf', tar, '-C', fs.realpathSync(CACHE), '-h', ...files], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    const doc = putPointed('source', tar, 'tar.gz', { contentId, songs }, dir);
    console.log(`歌曲源数据已传云端：${songs} 首，${(doc.bytes / 1048576).toFixed(1)} MB`);
  });
}

function fetchPointed(prefix, into, dir) {
  const doc = getJson(`${prefix}/latest.json`, dir);
  const f = path.join(dir, 'object');
  r2('get', doc.key, f);
  if (sha256(f) !== doc.sha256) throw new Error(`${doc.key} 校验不符`);
  fs.mkdirSync(into, { recursive: true });
  execFileSync('tar', ['-xf', f, '-C', into]);
  return doc;
}

export function pull() {
  withTemp((dir) => {
    const doc = fetchPointed('source', CACHE, dir);
    const songs = countLines(path.join(CACHE, 'zanmei/songs.jsonl'));
    if (songs < MIN_SONGS || songs !== doc.songs) throw new Error(`歌曲源数据 ${songs} 首，应为 ${doc.songs} 首且不少于 ${MIN_SONGS}`);
    console.log(`歌曲源数据 ${songs} 首（${doc.createdAt}）`);
    const snap = getJson('d1/latest.json', dir);
    const problem = snapshotProblem(snap);
    if (problem) throw new Error(problem);
    fs.writeFileSync(D1_SNAPSHOT, JSON.stringify(snap));
    console.log(`D1 快照 ${snap.generatedAt}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const run = { 'push-source': pushSource, pull }[process.argv[2]];
  if (!run) { console.error('用法：site-data.mjs push-source | pull'); process.exit(2); }
  try { run(); } catch (e) { console.error(`✘ ${e.message}`); process.exit(1); }
}
