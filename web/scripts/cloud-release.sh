#!/bin/bash
# 网站云端发布（D-531）：Cloudflare 触发 Worker tovcore-publisher 在 cloud-release 分支更新时运行，不需要开 Mac。
#   构建命令 bash web/scripts/cloud-release.sh build ；部署命令 bash web/scripts/cloud-release.sh deploy
# 数据来自私有 R2 tovcore-build（site-data.mjs）。浏览器类门禁（速度 / 版面、老用户升级）构建机跑不了，发布后用 npm run postdeploy:verify 对线上补测。
# App 热更包（D-533）：V2 内核内容和线上热更包不同、且后台加了构建密钥 TOVCORE_PACK_SIGNING_KEY_B64 时，顺带签名发到 /v3/；没加密钥就只发网站。
# 私钥只在 deploy 里签名那一下用，装依赖、测试、构建、上传的进程都拿不到。
set -u
cd "$(dirname "$0")/.." || exit 1
ROOT=$(cd .. && pwd)
export TOVCORE_SSR_CACHE=off   # 全量做：歌曲分片冷构建本机只要 1 分 46 秒（2026-12-13 实测），不值得搬缓存
export CLOUDFLARE_ACCOUNT_ID=YOUR_CLOUDFLARE_ACCOUNT_ID

PACK_KEY="${TOVCORE_PACK_SIGNING_KEY_B64:-}"; unset TOVCORE_PACK_SIGNING_KEY_B64
PACK_MARK="$ROOT/.cache/release-pack"   # build 判定要发热更包时写下编号，deploy 看它

live_songs() { curl -fsS --compressed --max-time 60 "https://tovcore.com/app/catalog.json?t=$(date +%s)" | python3 -c "import json,sys; print(len(json.load(sys.stdin)['songs']))"; }

case "${1:-}" in
build)
  npm ci --no-audit --no-fund >/dev/null || { echo "✘ 装网站依赖失败"; exit 1; }
  (cd "$ROOT/v2" && npm ci --no-audit --no-fund >/dev/null) || { echo "✘ 装 v2 依赖失败"; exit 1; }
  node scripts/site-data.mjs pull || { echo "✘ 构建数据不齐，不发布（防掉歌）"; exit 1; }
  export TOVCORE_D1_SNAPSHOT="$ROOT/.cache/d1-snapshot.json" TOVCORE_ALLOW_UNSIGNED_DEV=1
  rm -f "$PACK_MARK"
  NEXT=$(cd "$ROOT/v2" && node compiler/cloud-pack.mjs next-no) || { echo "✘ 判断不了热更包要不要发，不发布"; exit 1; }
  if [ "$NEXT" = 0 ]; then echo "热更包：内核没变，不用发"
  elif [ -z "$PACK_KEY" ]; then echo "⚠ 热更包：内核有改动，但没有签名私钥，手机 App 这次不更新（回 Mac 跑 npm --prefix v2 run release:pack）"
  else echo "热更包：内核有改动，准备发 V${NEXT}"; export TOVCORE_RELEASE_NO="$NEXT"; echo "$NEXT" > "$PACK_MARK"; fi
  SECONDS=0
  bash scripts/site-build.sh || exit 1
  echo "网站构建用时 ${SECONDS} 秒"
  # 源数据落后于线上（本机刚上新、还没同步到 R2）时不能把新歌发没；管理员下架会少几首，留 50 首余量
  NEW=$(python3 -c "import gzip,json; print(len(json.load(gzip.open('dist/__large/catalog.bin','rb'))['songs']))") || exit 1
  LIVE=$(live_songs) || { echo "✘ 取不到线上曲库数量，不发布"; exit 1; }
  echo "曲库：本次 ${NEW} 首，线上 ${LIVE} 首"
  [ "$NEW" -ge $((LIVE - 50)) ] || { echo "✘ 比线上少 $((LIVE - NEW)) 首，源数据落后，不发布"; exit 1; }
  ;;
deploy)
  export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--require=\"$PWD/scripts/wrangler-network.cjs\""
  SHA=$(git rev-parse HEAD)
  if [ -f "$PACK_MARK" ]; then
    (cd "$ROOT/v2" && TOVCORE_PACK_SIGNING_KEY_B64="$PACK_KEY" node compiler/cloud-pack.mjs sign && node compiler/publish-pack.mjs ${CLOUD_RELEASE_DRY_RUN:+--dry-run}) || { echo "✘ 热更包没发成，网站也不发"; exit 1; }
  elif [ -n "$PACK_KEY" ]; then
    (cd "$ROOT/v2" && TOVCORE_PACK_SIGNING_KEY_B64="$PACK_KEY" node compiler/cloud-pack.mjs check-key) || echo "⚠ 签名私钥有问题，下次内核有改动时会发不出去，先修"
  fi
  [ -z "${CLOUD_RELEASE_DRY_RUN:-}" ] || { echo "（演练：没有上传）"; exit 0; }
  for i in 1 2 3; do
    if node scripts/preupload-pages-assets.mjs dist tovcore && npx -y wrangler@4.164.0 pages deploy dist --project-name tovcore --branch main --commit-hash "$SHA" --commit-dirty=true; then
      (cd "$ROOT" && npm run -s check:pack) || { echo "✘ 线上热更包逐文件校验未通过（网站已发布），立即查"; exit 1; }
      LIVE=$(live_songs) || exit 1
      echo "发布后线上曲库 ${LIVE} 首"
      [ "$LIVE" -ge 40000 ] || { echo "✘ 线上曲库异常，立即回退"; exit 1; }
      exit 0
    fi
    [ "$i" = 3 ] || { echo "上传失败（第 $i 次），15 秒后重试"; sleep 15; }
  done
  exit 1
  ;;
*) echo "用法：cloud-release.sh build | deploy"; exit 2 ;;
esac
