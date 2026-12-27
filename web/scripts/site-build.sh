#!/bin/bash
# 网站构建（D-531 从 deploy.sh 抽出）：本机 deploy.sh 和云端 cloud-release.sh 共用这一份，步骤与门禁只写在这里。
# 前提：在要构建的那份代码里，.cache 源数据、web / v2 依赖都已就位。产物：web/dist
set -u
cd "$(dirname "$0")/.." || exit 1
ROOT=$(cd .. && pwd)
. ../scripts/release-scope.sh   # 按影响范围发布，说明见该文件
scope_plan_exit site-build.sh

# D-132：歌曲页 / 经文页只构建外壳 + 数据（dist/ssr-data/），请求时由 functions/_ssr/serve.ts 现做，所以 dist 只有几十 MB
# 用户添加的 YouTube 并进目录（D-174 / D-175）：data/user-youtube.json；连不上库就用上次的
python3 ../harvest/user_youtube.py || exit 1
# 管理员下架的歌（D-283）：data/song-hidden.json，构建时从目录里去掉
python3 ../harvest/song_hidden.py || exit 1
# 管理员改名 / 下架整张专辑、整个音乐人（D-299）：data/admin-edits.json（有 revisions.json 时只兜底）
python3 ../harvest/admin_edits.py || exit 1
# 维基式修改（D-303）：data/revisions.json，构建时盖歌曲资料、快慢 / 主题 / 场景、改名 / 下架；只算满 3 天 / 放宽 / 管理员的（D-309）
python3 ../harvest/revisions.py || exit 1
# 构建前先过类型检查、单测、色彩门禁与源码门禁；构建后再做全产物门禁核验。
# 同步网关（workers/tovcore-sync）的代码同时被 web/functions 直接引用上线（登录、同步、上传、数据库网关），它的测试也要过才发（纯 node，不到 1 秒）
(node ../scripts/check-boundaries.mjs && npm run check && npm test && npm --prefix "$ROOT/workers/tovcore-sync" test --silent && npm run check:colors && node ../scripts/check-no-supabase.mjs --ci) || { echo "✘ 验证没过（类型检查 + 测试 + 同步网关测试 + 色彩门禁），不部署"; exit 1; }
# D-521：歌曲数据分片按输入指纹复用上次产物；缓存目录由调用方给（TOVCORE_SSR_CACHE），off 强制全量
npx astro build || exit 1
CATALOG_SONGS=$(python3 -c "import gzip,json,os; p='dist/__large/catalog.bin'; f=gzip.open(p,'rb') if os.path.exists(p) else open('dist/app/catalog.json','rb'); print(len(json.load(f)['songs']))")
echo "构建曲库核验：${CATALOG_SONGS} 首"
if [ "${CATALOG_SONGS:-0}" -lt 40000 ]; then
  echo "✘ 构建曲库仅 ${CATALOG_SONGS} 首（< 40000），疑似缺 .cache 源数据，中断部署！"
  exit 1
fi
# 只留最近 2 份指纹的缓存
[ "${TOVCORE_SSR_CACHE:-off}" = off ] || for k in "$TOVCORE_SSR_CACHE"/*/; do ls -dt "$k"*/ 2>/dev/null | tail -n +3 | xargs rm -rf; done
# D-527：V2 内核现场构建——语料由刚建好的 web/dist 生成（manifest.json 要它的 hotIndex），再出签名内核包。
# 发布编号用线上热更包当前的 releaseNo（网站跟着已发布的编号显示，不自己 +1 占号）；取不到就不带编号
if [ -z "${TOVCORE_RELEASE_NO:-}" ]; then
  TOVCORE_RELEASE_NO=$(curl -fsS --max-time 15 "https://dl.tovcore.com/v3/pack-manifest.json?t=$(date +%s)" | python3 -c "import json,sys; print(int(json.load(sys.stdin).get('releaseNo') or 0))" 2>/dev/null)
fi
export TOVCORE_RELEASE_NO="${TOVCORE_RELEASE_NO:-0}"
(cd "$ROOT/v2" && npm run -s compile:corpus && npm run -s build:bundle) || { echo "✘ V2 内核构建失败，不部署"; exit 1; }
# H1：V2 内核发布门禁——内核构建完（v2/dist 的语料与 bundle 已齐）后，类型检查 + 全量单测（含苹果合规、安全区）都过才往下挂载 /app/、/web/ 上线。
# 计时类断言（搜索 / 冷读 / 电台耗时）机器忙时会误报，用 TOVCORE_SKIP_PERF=1 跳过；其余断言照常。
if scope_skips v2_full_tests; then
  echo "（SCOPE=${SCOPE_RAW}：跳过 V2 全量单测，只做类型检查）"
  (cd "$ROOT/v2" && npm run -s check) || { echo "✘ V2 类型检查没过，不部署"; exit 1; }
else
(cd "$ROOT/v2" && npm run -s check && TOVCORE_SKIP_PERF=1 npm test --silent) || { echo "✘ V2 内核门禁没过（类型检查 + 单测，含苹果合规 / 安全区），不部署"; exit 1; }
fi
for f in bundle/index.html bundle/styles.css bundle/app.js pack-manifest.json manifest.json; do
  [ -s "$ROOT/v2/dist/$f" ] || { echo "✘ V2 内核缺 $f，不部署"; exit 1; }
done
# 阶段 A（五端同源收口）：将 V2 唯一静态内核同步挂载到 /app/ 与 /web/，保留全部原有 /app/*.json 数据接口与 SEO 边缘页
for mount_dir in dist/app dist/web; do
  mkdir -p "$mount_dir"
  cp "$ROOT/v2/dist/bundle/index.html" "$mount_dir/index.html"
  cp "$ROOT/v2/dist/bundle/styles.css" "$mount_dir/styles.css"
  cp "$ROOT/v2/dist/bundle/app.js" "$mount_dir/app.js"
  cp "$ROOT/v2/dist/pack-manifest.json" "$mount_dir/pack-manifest.json"
done
cp "$ROOT/v2/dist/manifest.json" dist/manifest.json
echo "V2 内核：bundleId $(python3 -c "import json; print(json.load(open('$ROOT/v2/dist/pack-manifest.json'))['bundleId'])")（发布编号 ${TOVCORE_RELEASE_NO}）"
node ../scripts/check-no-supabase.mjs || { echo "✘ 构建产物门禁未过，不部署"; exit 1; }
