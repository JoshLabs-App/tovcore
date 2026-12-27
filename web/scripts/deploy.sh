#!/bin/bash
# tovcore 部署（D-332，改 D-90；D-527 起 V2 内核也在临时目录里现场构建）：只打包 main 已提交的代码——把 main 的 HEAD 取到临时目录（git worktree）里构建、上传，
# 主工作区里别的会话没提交的改动不会被带上线，也不会挡部署。谁提交谁部署：提交到 main 后 cd web && npm run deploy。
# 同一时间只能有一个部署（锁在 .git 里，所有会话 / worktree 共用）；类型检查或测试不过不部署；上传失败自动重试 3 次。
# 谁在部署：cat "$(git rev-parse --git-common-dir)/tovcore-deploy.lock/owner"；记录：.git/tovcore-deploy.log
set -u
cd "$(dirname "$0")/.."
. ../scripts/release-scope.sh   # 按影响范围发布（SCOPE=copy|data|page|…，默认 full，说明见该文件）
scope_plan_exit deploy.sh
COMMON=$(cd "$(git rev-parse --git-common-dir)" && pwd)
MAIN=$(dirname "$COMMON")                    # 主目录（.cache、web/node_modules、不进 git 的 data 文件都在这里）
# main 取「本地 main 与 origin/main 里较新的那个」（worktree 会话直接推 origin/main，主目录的本地 main 常落后）；两边分叉就停
git fetch -q origin main 2>/dev/null || echo "（取 origin/main 失败，用本地 main）"
if git rev-parse -q --verify origin/main >/dev/null && ! git merge-base --is-ancestor origin/main main; then
  git merge-base --is-ancestor main origin/main || { echo "✘ 本地 main 与 origin/main 分叉，先合好再部署"; exit 1; }
  COMMIT=$(git rev-parse --short origin/main)
else
  COMMIT=$(git rev-parse --short main)
fi

LOCK="$COMMON/tovcore-deploy.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  PID=$(sed -n 's/^pid=//p' "$LOCK/owner" 2>/dev/null)
  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then echo "✘ 已有部署在跑，别杀它、别回滚："; cat "$LOCK/owner"; exit 1; fi
  echo "（上一个部署锁没释放、进程已不在，接手）"; rm -rf "$LOCK"; mkdir "$LOCK" || exit 1
fi
printf 'pid=%s\nstart=%s\ncommit=%s\n' $$ "$(date '+%F %T')" "$COMMIT" > "$LOCK/owner"

# 临时目录：main 的 HEAD，干净的已提交代码
WT=$(mktemp -d "${TMPDIR:-/tmp}/tovcore-deploy.XXXXXX")/src
cleanup() { git -C "$MAIN" worktree remove --force "$WT" >/dev/null 2>&1; rm -rf "$(dirname "$WT")"; rm -rf "$LOCK"; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$MAIN" worktree add --detach "$WT" "$COMMIT" >/dev/null || { echo "✘ 取不出 main 的代码"; exit 1; }
# 防旧盖新：公用拦截 ~/bin/release-guard.mjs（云端构建机没有它，自动跳过），说明见 APP/skills/joshlabs-dev/references/release-guard.md
guard() { [ ! -f "$HOME/bin/release-guard.mjs" ] || (cd "$WT" && node "$HOME/bin/release-guard.mjs" "$@"); }
guard pre || exit 1
echo "部署 main ${COMMIT}（只含已提交的代码；主工作区没提交的改动不带）"
# 不进 git、构建要用的：.cache（外置软链解析真实目录）、依赖（解析真实目录后用 APFS 克隆拷贝 cp -Rc）
CACHE_REAL=$(cd "$MAIN/.cache" && pwd -P) || { echo "✘ 缺少 .cache 目录，禁止部署（防止掉歌）"; exit 1; }
[ -s "$CACHE_REAL/zanmei/songs.jsonl" ] || { echo "✘ 缺少 .cache/zanmei/songs.jsonl，禁止部署"; exit 1; }
[ -d "$CACHE_REAL/artists" ] || { echo "✘ 缺少 .cache/artists 目录，禁止部署"; exit 1; }
WEB_NM_REAL=$(cd "$MAIN/web/node_modules" && pwd -P)
ln -s "$CACHE_REAL" "$WT/.cache"
cp -Rc "$WEB_NM_REAL" "$WT/web/node_modules" || { echo "✘ 拷依赖失败"; exit 1; }
# D-527：V2 内核不再从主目录 v2/dist（软链到 TEMP）拷，在临时目录里按本次提交现场构建；v2 依赖按 lock 现装（几秒，走 npm 缓存）
(cd "$WT/v2" && npm ci --prefer-offline --no-audit --no-fund >/dev/null) || { echo "✘ 装 v2 依赖失败"; exit 1; }
PULLED="user-youtube.json song-hidden.json admin-edits.json revisions.json"
for f in $PULLED; do [ -f "$MAIN/data/$f" ] && cp "$MAIN/data/$f" "$WT/data/$f"; done
cd "$WT/web" || exit 1

[ "${TOVCORE_SSR_CACHE:-}" = off ] || export TOVCORE_SSR_CACHE="$COMMON/tovcore-ssr-cache"
bash scripts/site-build.sh || exit 1
# 电视中继的限速逻辑测试（纯 node，不到 1 秒）
npm --prefix "$WT/workers/tv-relay" test --silent || { echo "✘ 电视中继测试没过，不部署"; exit 1; }
# 拉到的新文件拷回主目录：下次部署的兜底、本机 dev 也用最新的
for f in $PULLED; do [ -f "$WT/data/$f" ] && cp "$WT/data/$f" "$MAIN/data/$f"; done

# D-529 老用户升级门禁（同听到 D-317）：老用户的 Service Worker 不许把页面 / 配置卡在旧版（/web、/app 设计为「先出缓存、后台取新」，允许晚一次）
(cd "$WT" && npm run -s check:upgrade) || { echo "✘ 老用户升级门禁未过，不部署"; exit 1; }
# 发布前速度 / 版面门禁（JOSHUA 2026-12-08）：本机按手机 4G / 电脑宽带限速打开这次的 dist，超速或横向溢出就不发（上限 scripts/perf-budgets.json）
if scope_skips perf_gate; then echo "（SCOPE=${SCOPE_RAW}：跳过速度 / 版面门禁）"; else
node ../scripts/perf-gate.mjs --web-dir="$PWD/dist" || { echo "✘ 速度 / 版面门禁未过，不部署"; exit 1; }
fi
# 用户流程剧本（JOSHUA 2026-12-18）：像真人一样点电台划歌 / 播放页 / 搜索 / 上新曲目，状态不对就不发（说明 docs/FLOW-TESTS.md）。云端构建机没有公用库，脚本自己跳过
(cd "$WT" && node scripts/flow-tests/with-server.mjs) || { echo "✘ 用户流程剧本未过，不部署"; exit 1; }
guard final || exit 1
echo "部署文件数：$(find dist -type f | wc -l)（上限 20000），大小：$(du -sh dist | cut -f1)"
export CLOUDFLARE_API_TOKEN=$(cat ~/.config/cloudflare/token) CLOUDFLARE_ACCOUNT_ID=YOUR_CLOUDFLARE_ACCOUNT_ID
export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--require=\"$PWD/scripts/wrangler-network.cjs\""
for i in 1 2 3; do
  # Wrangler's default asset batches contain up to 40 MiB before base64 encoding.
  # Warm its cache with smaller directories first; only the final command publishes.
  if node scripts/preupload-pages-assets.mjs dist tovcore && npx -y wrangler@4.164.0 pages deploy dist --project-name tovcore --branch main --commit-hash "$(git -C "$MAIN" rev-parse "$COMMIT")" --commit-dirty=true; then
    echo "$(date '+%F %T') $COMMIT ok" >> "$COMMON/tovcore-deploy.log"
    # D-531：云端发布用的源数据跟着更新；失败不影响本次已发布的网站（云端会因曲库比线上少而中止）
    node scripts/site-data.mjs push-source || echo "⚠ 云端构建数据没更新，补跑：cd web && node scripts/site-data.mjs push-source"
    # 独立 Worker（reco / sync / tv-relay）：有改动才联动发，逻辑在 scripts/deploy-workers.sh（说明、试跑方式见该文件）
    . "$WT/web/scripts/deploy-workers.sh"
    deploy_all_workers
    # D-529 发布后门禁：安卓真实请求头逐文件核对三个镜像的热更包（Cloudflare 改写 HTML 会让安卓整包拒收）
    (cd "$WT" && npm run -s check:pack) || { echo "✘ 线上热更包逐文件校验未通过（网站已发布），安卓切到该镜像会拒收，立即查"; exit 1; }
    [ "$WORKER_FAIL" = 0 ] || { echo "✘ 有 Worker 没发出去，见上面"; exit 1; }
    guard done || exit 1
    exit 0
  fi
  echo "上传失败（第 $i 次），30 秒后重试"; sleep 30
done
echo "$(date '+%F %T') $COMMIT FAILED" >> "$COMMON/tovcore-deploy.log"; exit 1
