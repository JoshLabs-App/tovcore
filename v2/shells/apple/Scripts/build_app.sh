#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APPLE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
V2_ROOT="$(cd "$APPLE_ROOT/../.." && pwd)"
DIST_DIR="$V2_ROOT/dist"
OUT_DIR="$APPLE_ROOT/build"
TMP_STAGE="$(mktemp -d "${TMPDIR:-/tmp}/tovcore-v2-app.XXXXXX")"
VER="2.1.13"

cleanup() {
  rm -rf "$TMP_STAGE"
}
trap cleanup EXIT INT TERM

if [[ ! -f "$DIST_DIR/bundle/app.js" ]]; then
  echo "错误：请先在 v2/ 运行 npm run build 生成 bundle 与热索引" >&2
  exit 1
fi

echo "==> [1/3] 编译 Swift 原生媒体微内核 (release)..."
cd "$APPLE_ROOT"
swift build -c release

BIN_PATH="$(swift build -c release --show-bin-path)/TovCoreV2"
strip -x "$BIN_PATH" -o "$TMP_STAGE/TovCoreV2"

echo "==> [2/3] 组装 TovCoreV2.app（仅嵌入 96KB UI 包 + 1.02MB 压缩热索引种子）..."
STAGE_APP="$TMP_STAGE/TovCoreV2.app"
mkdir -p "$STAGE_APP/Contents/MacOS" "$STAGE_APP/Contents/Resources/v2/bundle" "$STAGE_APP/Contents/Resources/v2/corpus" \
  "$STAGE_APP/Contents/Resources/en.lproj" "$STAGE_APP/Contents/Resources/zh-Hans.lproj" "$STAGE_APP/Contents/Resources/zh-Hant.lproj"

printf '"CFBundleDisplayName" = "TovCore";\n"CFBundleName" = "TovCore";\n' > "$STAGE_APP/Contents/Resources/en.lproj/InfoPlist.strings"
printf '"CFBundleDisplayName" = "唱到";\n"CFBundleName" = "唱到";\n' > "$STAGE_APP/Contents/Resources/zh-Hans.lproj/InfoPlist.strings"
printf '"CFBundleDisplayName" = "唱到";\n"CFBundleName" = "唱到";\n' > "$STAGE_APP/Contents/Resources/zh-Hant.lproj/InfoPlist.strings"

cp "$TMP_STAGE/TovCoreV2" "$STAGE_APP/Contents/MacOS/TovCoreV2"
chmod +x "$STAGE_APP/Contents/MacOS/TovCoreV2"

cp "$DIST_DIR/bundle/index.html" "$STAGE_APP/Contents/Resources/v2/bundle/"
cp "$DIST_DIR/bundle/styles.css" "$STAGE_APP/Contents/Resources/v2/bundle/"
cp "$DIST_DIR/bundle/app.js" "$STAGE_APP/Contents/Resources/v2/bundle/"
cp "$DIST_DIR/manifest.json" "$STAGE_APP/Contents/Resources/v2/"
cp "$DIST_DIR/pack-manifest.json" "$STAGE_APP/Contents/Resources/v2/"

# Embed only the 1.02 MB gzipped hot index (TovSchemeHandler gunzips in memory at 0ms!)
HOT_GZ="$(ls "$DIST_DIR"/corpus/hot-index.*.json.gz | head -n 1)"
cp "$HOT_GZ" "$STAGE_APP/Contents/Resources/v2/corpus/hot-index.json.gz"
# R-8：内置素材缺失 / 与清单不符即停
node "$V2_ROOT/compiler/verify-builtin-pack.mjs" --dir "$STAGE_APP/Contents/Resources/v2"

cat > "$STAGE_APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleExecutable</key>
  <string>TovCoreV2</string>
  <key>CFBundleIdentifier</key>
  <string>com.joshlabs.tovcore.v2</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>TovCore</string>
  <key>CFBundleDisplayName</key>
  <string>TovCore</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${VER}</string>
  <key>CFBundleVersion</key>
  <string>213</string>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key>
      <string>com.joshlabs.tovcore.v2</string>
      <key>CFBundleURLSchemes</key>
      <array>
        <string>tovcore</string>
      </array>
    </dict>
  </array>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
EOF

echo "==> [3/3] 原子替换最新成品..."
mkdir -p "$OUT_DIR"
rm -rf "$OUT_DIR/TovCoreV2.app"
mv "$STAGE_APP" "$OUT_DIR/TovCoreV2.app"

BIN_SIZE="$(ls -lh "$OUT_DIR/TovCoreV2.app/Contents/MacOS/TovCoreV2" | awk '{print $5}')"
TOTAL_SIZE="$(du -sh "$OUT_DIR/TovCoreV2.app" | cut -f1)"
echo "==> 构建成功：$OUT_DIR/TovCoreV2.app（纯原生微内核二进制：${BIN_SIZE}，含 4.28 万首热索引总体积：${TOTAL_SIZE}）"
