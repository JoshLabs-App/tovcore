#!/bin/zsh
# H3：核对 APK 签名证书 SHA-256 是否出现在 assetlinks.json 里（package com.tovcore.app）；不一致或查不出来，退出码非 0。
# 用法：verify_apk_cert.sh <apk> [assetlinks.json]
set -euo pipefail

APK="${1:?用法：verify_apk_cert.sh <apk> [assetlinks.json]}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../../.." && pwd)"
LINKS="${2:-$REPO_ROOT/web/public/.well-known/assetlinks.json}"
[[ -f "$APK" ]] || { echo "✘ 找不到 APK：$APK" >&2; exit 1; }
[[ -f "$LINKS" ]] || { echo "✘ 找不到 assetlinks.json：$LINKS" >&2; exit 1; }

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
APKSIGNER="$(ls -d "$ANDROID_HOME"/build-tools/*/apksigner 2>/dev/null | sort -V | tail -n 1 || true)"
[[ -n "$APKSIGNER" ]] || { echo "✘ 找不到 apksigner（$ANDROID_HOME/build-tools）" >&2; exit 1; }

CERT_OUT="$("$APKSIGNER" verify --print-certs "$APK" 2>&1)" || { echo "✘ apksigner 验签失败：$CERT_OUT" >&2; exit 1; }
CERT_SHA="$(print -r -- "$CERT_OUT" | awk -F': ' '/Signer #1 certificate SHA-256 digest/ {print toupper($2); exit}' | tr -d ' \r')"
[[ -n "$CERT_SHA" ]] || { echo "✘ 读不出 APK 证书 SHA-256" >&2; exit 1; }

# assetlinks.json 里 com.tovcore.app 的指纹（冒号分隔、大写）去掉冒号后比对
LINK_SHAS="$(python3 -I - "$LINKS" <<'PY'
import json, sys
for e in json.load(open(sys.argv[1])):
    t = e.get('target', {})
    if t.get('namespace') == 'android_app' and t.get('package_name') == 'com.tovcore.app':
        for f in t.get('sha256_cert_fingerprints', []):
            print(f.replace(':', '').upper())
PY
)"
[[ -n "$LINK_SHAS" ]] || { echo "✘ assetlinks.json 里没有 com.tovcore.app 的指纹" >&2; exit 1; }

if print -r -- "$LINK_SHAS" | grep -qx -- "$CERT_SHA"; then
  echo "==> 证书核对通过：APK 证书 SHA-256 $CERT_SHA 与 assetlinks.json 一致"
else
  echo "✘ 证书不一致：APK 证书 SHA-256 $CERT_SHA 不在 assetlinks.json（$LINKS）里。这个包传上去老用户装不上更新，请勿发布。" >&2
  exit 1
fi
