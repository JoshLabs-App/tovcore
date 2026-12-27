#!/usr/bin/env zsh
# TovCore V2 iOS 一键：同步 V2 静态内核 → XcodeGen → Archive → App Store 签名导出 → 上传 App Store Connect
# 用法：
#   ./release_ios_appstore.sh            # 打包并上传（build 号自动取线上最大 + 1）
#   ./release_ios_appstore.sh --no-upload # 仅打包并导出 .ipa，不上传
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APPLE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
IOS_ROOT="$APPLE_ROOT/ios"
V2_ROOT="$(cd "$APPLE_ROOT/../.." && pwd)"
DIST_DIR="$V2_ROOT/dist"

KID="${ASC_API_KEY_ID:-9HDA27WY8C}"
ISS="${ASC_API_KEY_ISSUER_ID:-a56f0624-e4a4-438d-be5d-92403dd9969b}"
VER="${MARKETING_VERSION:-2.1.14}"
DO_UPLOAD=1
if [[ "${1:-}" == "--no-upload" ]]; then
  DO_UPLOAD=0
fi

echo "==> [1/5] 构建最新 V2 前端 bundle..."
cd "$V2_ROOT"
npm run build:bundle

if [[ ! -f "$DIST_DIR/bundle/app.js" ]]; then
  echo "错误：缺少 $DIST_DIR/bundle/app.js" >&2
  exit 1
fi

HOT_GZ="$(ls "$DIST_DIR"/corpus/hot-index.*.json.gz | head -n 1)"
if [[ -z "$HOT_GZ" || ! -f "$HOT_GZ" ]]; then
  echo "错误：缺少 $DIST_DIR/corpus/hot-index.*.json.gz，请先在 v2/ 运行 npm run compile:corpus" >&2
  exit 1
fi

echo "==> [2/5] 同步 V2 内核与热索引到 iOS Resources/v2..."
RES_V2="$IOS_ROOT/Resources/v2"
rm -rf "$RES_V2"
mkdir -p "$RES_V2/bundle" "$RES_V2/corpus"
cp "$DIST_DIR/bundle/index.html" "$RES_V2/bundle/"
cp "$DIST_DIR/bundle/styles.css" "$RES_V2/bundle/"
cp "$DIST_DIR/bundle/app.js" "$RES_V2/bundle/"
cp "$DIST_DIR/manifest.json" "$RES_V2/"
cp "$DIST_DIR/pack-manifest.json" "$RES_V2/"
cp "$HOT_GZ" "$RES_V2/corpus/hot-index.json.gz"
# R-8：内置素材缺失 / 与清单不符即停
node "$V2_ROOT/compiler/verify-builtin-pack.mjs" --dir "$RES_V2"

echo "==> [3/5] 同步 App Store 描述文件并计算 build 号..."
cd "$SCRIPT_DIR"
node ensure-appstore-profile.mjs
LAST="$(node --input-type=module -e '
import { asc } from "./asc.mjs";
const r = await asc("GET", "/v1/builds?filter[app]=6821242796&sort=-uploadedDate&limit=20&fields[builds]=version");
console.log(Math.max(0, ...(r.body?.data ?? []).map(b => +b.attributes.version || 0)));')"
BUILD="${BUILD_NUMBER:-$((LAST + 1))}"
echo "→ 版本 ${VER} (build ${BUILD})"

echo "==> [4/5] XcodeGen + Archive + 导出 App Store IPA..."
OUT="${TMPDIR:-/tmp}/tovcore-v2-ios-release"
rm -rf "$OUT"
mkdir -p "$OUT"
cd "$IOS_ROOT"
xcodegen generate -q
xcodebuild -project TovCore.xcodeproj -scheme TovCore -configuration Release \
  -destination generic/platform=iOS \
  -archivePath "$OUT/TovCore.xcarchive" \
  MARKETING_VERSION="$VER" \
  CURRENT_PROJECT_VERSION="$BUILD" \
  archive

cat > "$OUT/export.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>teamID</key><string>YOUR_APPLE_TEAM_ID</string>
<key>signingStyle</key><string>manual</string>
<key>signingCertificate</key><string>Apple Distribution</string>
<key>provisioningProfiles</key><dict><key>app.joshlabs.tovcore</key><string>TovCore App Store</string></dict>
<key>destination</key><string>export</string>
<key>uploadSymbols</key><true/>
</dict></plist>
PL

xcodebuild -exportArchive \
  -archivePath "$OUT/TovCore.xcarchive" \
  -exportPath "$OUT/ipa" \
  -exportOptionsPlist "$OUT/export.plist"

IPA_PATH="$OUT/ipa/TovCore.ipa"
ls -lh "$IPA_PATH"
# R-8：成品 IPA 里再查一遍内置素材，缺就不上传
APP_NAME="$(basename "$(ls -d "$OUT/TovCore.xcarchive/Products/Applications/"*.app | head -n 1)")"
node "$V2_ROOT/compiler/verify-builtin-pack.mjs" --zip "$IPA_PATH" --prefix "Payload/$APP_NAME/v2"

if [[ "$DO_UPLOAD" -eq 1 ]]; then
  echo "==> [5/5] 直传 App Store Connect..."
  xcrun altool --upload-app \
    --type ios \
    --file "$IPA_PATH" \
    --apiKey "$KID" \
    --apiIssuer "$ISS"
  rm -rf "$OUT"
  echo "✓ TovCore iOS ${VER} (build ${BUILD}) 已上传至 App Store Connect！"
else
  echo "✓ 已跳过上传，IPA 位于：$IPA_PATH"
fi
