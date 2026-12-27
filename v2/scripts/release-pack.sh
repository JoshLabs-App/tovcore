#!/bin/bash
# 热更包发布（D-528，关 O-284；照 D-527 网站部署的做法）：在 main 已提交 HEAD 的临时 git worktree 里现场出包、发布，结束删掉。
# 不读写主目录 v2/dist；主工作区没提交的改动不会被带进包。用法：提交并推送后 npm --prefix v2 run release:pack
#   --dry-run   只出包、跑 publish:pack --dry-run，不写 R2
#   其余参数原样传给 publish-pack.mjs（如 --channel preview）
# 语料：包本身不含语料，build-bundle 只读 corpus-meta.json 写进 manifest.json（不上传），这里直接取线上那份。
set -u
cd "$(dirname "$0")/../.."
. scripts/release-scope.sh   # 按影响范围发布，说明见该文件
scope_plan_exit release-pack.sh
COMMON=$(cd "$(git rev-parse --git-common-dir)" && pwd)
MAIN=$(dirname "$COMMON")
DRY=0; PASS=()
for a in "$@"; do [ "$a" = --dry-run ] && DRY=1; PASS+=("$a"); done

git fetch -q origin main 2>/dev/null || echo "（取 origin/main 失败，用本地 main）"
if git rev-parse -q --verify origin/main >/dev/null && ! git merge-base --is-ancestor origin/main main; then
  git merge-base --is-ancestor main origin/main || { echo "✘ 本地 main 与 origin/main 分叉，先合好再发包"; exit 1; }
  COMMIT=$(git rev-parse --short origin/main)
else
  COMMIT=$(git rev-parse --short main)
fi

LOCK="$COMMON/tovcore-pack.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  PID=$(sed -n 's/^pid=//p' "$LOCK/owner" 2>/dev/null)
  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then echo "✘ 已有热更包发布在跑，别杀它："; cat "$LOCK/owner"; exit 1; fi
  echo "（上一个发包锁没释放、进程已不在，接手）"; rm -rf "$LOCK"; mkdir "$LOCK" || exit 1
fi
printf 'pid=%s\nstart=%s\ncommit=%s\n' $$ "$(date '+%F %T')" "$COMMIT" > "$LOCK/owner"

WT=$(mktemp -d "${TMPDIR:-/tmp}/tovcore-pack.XXXXXX")/src
cleanup() { git -C "$MAIN" worktree remove --force "$WT" >/dev/null 2>&1; rm -rf "$(dirname "$WT")"; rm -rf "$LOCK"; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$MAIN" worktree add -q --detach "$WT" "$COMMIT" >/dev/null 2>&1 || { echo "✘ 取不出 main 的代码"; exit 1; }
echo "发热更包：main ${COMMIT}（只含已提交的代码）"
# v2 类型检查会引到 web/src（如 group-poster.ts 用 qrcode-generator），网站依赖照 deploy.sh 用 APFS 克隆拷进来
WEB_NM_REAL=$(cd "$MAIN/web/node_modules" && pwd -P) || { echo "✘ 主目录缺 web/node_modules"; exit 1; }
cp -Rc "$WEB_NM_REAL" "$WT/web/node_modules" || { echo "✘ 拷网站依赖失败"; exit 1; }
cd "$WT/v2" || exit 1
npm ci --prefer-offline --no-audit --no-fund >/dev/null || { echo "✘ 装 v2 依赖失败"; exit 1; }
mkdir -p dist/corpus
curl -fsS --max-time 30 "https://dl.tovcore.com/corpus/corpus-meta.json?t=$(date +%s)" -o dist/corpus/corpus-meta.json \
  || { echo "✘ 取线上 corpus-meta.json 失败"; exit 1; }
# 门禁（H1）：类型检查 + 不依赖整份曲库、不含计时断言的几组单测：苹果合规、安全区、邮箱登录、协议（catalog-delta + 协议契约静态检查）；
# 其余单测依赖本机完整语料，开发时 npm --prefix v2 run verify 跑；发包签名由 publish-pack 验
npm run -s check || { echo "✘ 类型检查没过，不发包"; exit 1; }
if scope_skips pack_unit_tests; then
  echo "（SCOPE=${SCOPE_RAW}：跳过热更包四组单测和协议契约检查，类型检查与线上核验照旧）"
else
TOVCORE_SKIP_PERF=1 node --experimental-strip-types --test \
  tests/ios-appstore-compliance.test.ts tests/safe-area-gate.test.ts tests/email-link-client.test.ts tests/catalog-delta.test.ts \
  || { echo "✘ 发布门禁单测没过（苹果合规 / 安全区 / 邮箱登录 / 协议），不发包"; exit 1; }
node ../scripts/check-contracts.mjs || { echo "✘ 协议契约检查没过，不发包"; exit 1; }
fi
PREV_NO=$(curl -fsS --max-time 15 "https://dl.tovcore.com/v3/pack-manifest.json?t=$(date +%s)" | python3 -c "import json,sys; print(int(json.load(sys.stdin).get('releaseNo') or 0))" 2>/dev/null)
npm run -s build:bundle || { echo "✘ 出包失败"; exit 1; }
node compiler/publish-pack.mjs ${PASS[@]+"${PASS[@]}"} || { echo "✘ 发布失败"; exit 1; }
[ "$DRY" = 1 ] && { echo "（--dry-run：未写 R2）"; exit 0; }

# 线上核验：清单 bundleId / releaseNo 与本次构建一致、编号递增、app.js 哈希一致
python3 - "$PREV_NO" <<'PY' || { echo "✘ 线上核验不一致"; exit 1; }
import hashlib, json, sys, time, urllib.request
prev = int(sys.argv[1] or 0)
local = json.load(open('dist/pack-manifest.json'))
base = 'https://dl.tovcore.com/v3/'
# Cloudflare 拦 Python 默认 UA（403），带自己的 UA
get = lambda u, t: urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'tovcore-release-pack/1'}), timeout=t).read()
live = json.loads(get(f'{base}pack-manifest.json?t={int(time.time())}', 20))
assert live['bundleId'] == local['bundleId'], (live['bundleId'], local['bundleId'])
assert live.get('releaseNo') == local.get('releaseNo') and live['releaseNo'] > prev, (prev, live.get('releaseNo'))
for f in local['files']:
    body = get(f"{base}{local['objectPrefix']}{f['path']}?t={int(time.time())}", 30)
    assert hashlib.sha256(body).hexdigest() == f['sha256'], f['path']
print(f"线上核验通过：bundleId {live['bundleId']}，V{prev} → V{live['releaseNo']}，{len(local['files'])} 个文件哈希一致")
PY
echo "$(date '+%F %T') $COMMIT pack $(python3 -c "import json; print(json.load(open('dist/pack-manifest.json'))['bundleId'])") ok" >> "$COMMON/tovcore-deploy.log"
