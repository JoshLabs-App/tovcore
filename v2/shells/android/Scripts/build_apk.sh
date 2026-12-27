#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ANDROID_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
V2_ROOT="$(cd "$ANDROID_ROOT/../.." && pwd)"
REPO_ROOT="$(cd "$V2_ROOT/.." && pwd)"
DIST_DIR="$V2_ROOT/dist"
ASSETS_V2="$ANDROID_ROOT/app/src/main/assets/v2"

cleanup() {
  rm -rf "$ASSETS_V2"
}
trap cleanup EXIT INT TERM

if [[ ! -f "$DIST_DIR/bundle/app.js" ]]; then
  echo "错误：请先在 v2/ 运行 npm run build" >&2
  exit 1
fi

echo "==> [1/2] 暂存 96KB UI 包 + 1.02MB 压缩热索引至 Android assets..."
mkdir -p "$ASSETS_V2/bundle" "$ASSETS_V2/corpus"
cp "$DIST_DIR/bundle/index.html" "$ASSETS_V2/bundle/"
cp "$DIST_DIR/bundle/styles.css" "$ASSETS_V2/bundle/"
cp "$DIST_DIR/bundle/app.js" "$ASSETS_V2/bundle/"
cp "$DIST_DIR/manifest.json" "$ASSETS_V2/"
cp "$DIST_DIR/pack-manifest.json" "$ASSETS_V2/"
HOT_GZ="$(ls "$DIST_DIR"/corpus/hot-index.*.json.gz | head -n 1)"
cp "$HOT_GZ" "$ASSETS_V2/corpus/hot-index.json.gz"
# R-8：内置素材缺失 / 与清单不符即停
node "$V2_ROOT/compiler/verify-builtin-pack.mjs" --dir "$ASSETS_V2"

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"

echo "==> [2/2] 编译 R8 压缩裁剪版 Release APK..."
cd "$ANDROID_ROOT"
"$ANDROID_ROOT/gradlew" -p "$ANDROID_ROOT" assembleRelease --console=plain

APK_PATH="$ANDROID_ROOT/app/build/outputs/apk/release/app-release.apk"
# R-8：成品 APK 里再查一遍内置素材
node "$V2_ROOT/compiler/verify-builtin-pack.mjs" --zip "$APK_PATH" --prefix assets/v2
# H3：证书 SHA-256 必须与 web/public/.well-known/assetlinks.json 一致，不一致退出码非 0（set -e 会中断）
"$SCRIPT_DIR/verify_apk_cert.sh" "$APK_PATH"
APK_BYTES="$(stat -f%z "$APK_PATH")"
APK_HUMAN="$(ls -lh "$APK_PATH" | awk '{print $5}')"
APK_SHA="$(shasum -a 256 "$APK_PATH" | awk '{print $1}')"
echo "==> 构建成功：$APK_PATH"
echo "==> 实测体积：${APK_HUMAN} (${APK_BYTES} bytes, 对比 V1 37.4 MB)"
echo "==> SHA-256：${APK_SHA}"
