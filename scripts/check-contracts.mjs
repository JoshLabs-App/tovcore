#!/usr/bin/env node
/**
 * TovCore Cross-Platform Bridge & Immortal PackStore Contract Gate
 *
 * Statically enforces:
 *   1. `v2/compiler/build-bundle.mjs` emits `pack-manifest.json` (`shellProtocolVersion: 1`, `entry`, `files`).
 *   2. `v2/compiler/publish-pack.mjs` isolates `v3` track and freezes `v2` (`--unlock-legacy-v2`), supports `preview`/`--promote-preview`.
 *   3. Web (`bridge.ts` / `protocol.ts`) <-> Apple (`HostWebView.swift` / `TovCorePackStore/PackStore.swift`) <-> Android (`MainActivity.kt` / `PackStore.kt`)
 *      all agree on `pack.checkUpdate`, `app.checkUpdate`, `pack.bootHealthy`, `pack.bootFailed`, `pack.commitPending`, `pack.setChannel`,
 *      multi-domain `/v3/` failover, watchdog rollback, and `Cache-Control: no-store, no-cache`.
 *   4. Apple & Android build scripts embed `pack-manifest.json` as builtin seed.
 *   5. `web/functions/v3/[[path]].ts` exposes `/v3/*` edge mirror and `workers/tovcore-sync/src/index.ts` exposes `/mcp`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function read(rel) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing required contract file: ${rel}`);
  }
  return fs.readFileSync(full, 'utf8');
}

const errors = [];
function assertContains(rel, content, needle, reason) {
  if (!content.includes(needle)) {
    errors.push(`[${rel}] missing \`${needle}\` — ${reason}`);
  }
}

try {
  const buildBundle = read('v2/compiler/build-bundle.mjs');
  const packSign = read('v2/compiler/pack-sign.mjs');
  const publishPack = read('v2/compiler/publish-pack.mjs');
  const protocol = read('v2/shared/protocol.ts');
  const bridge = read('v2/bundle/src/bridge.ts');
  const bridgeHealth = read('v2/bundle/src/bridge-pack-health.ts');
  const swiftHost = read('v2/shells/apple/Sources/TovCoreV2/HostWebView.swift');
  const swiftPack = read('v2/shells/apple/Sources/TovCorePackStore/PackStore.swift');
  const applePrivacy = read('v2/shells/apple/ios/Resources/PrivacyInfo.xcprivacy');
  const appleEntitlements = read('v2/shells/apple/ios/Resources/TovCore.entitlements');
  const kotlinHost = read('v2/shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt');
  const kotlinPack = read('v2/shells/android/app/src/main/java/com/tovcore/app/PackStore.kt');
  const kotlinYt = read('v2/shells/android/app/src/main/java/com/tovcore/app/YouTubeKernel.kt');
  const buildAppSh = read('v2/shells/apple/Scripts/build_app.sh');
  const buildApkSh = read('v2/shells/android/Scripts/build_apk.sh');
  const appleProjectYml = read('v2/shells/apple/ios/project.yml');
  const androidManifest = read('v2/shells/android/app/src/main/AndroidManifest.xml');
  const androidGradle = read('v2/shells/android/app/build.gradle.kts');
  const androidProguard = read('v2/shells/android/app/proguard-rules.pro');
  const androidBackup = read('v2/shells/android/app/src/main/res/xml/backup_rules.xml');
  const assetlinks = read('web/public/.well-known/assetlinks.json');
  const v3Mirror = read('web/functions/v3/[[path]].ts');
  const lyricsMirror = read('web/functions/lyrics/[[path]].ts');
  const versionMirror = read('web/functions/version.json.ts');
  const syncIndex = read('workers/tovcore-sync/src/index.ts');

  // 1. Build-time pack-manifest.json, P-256 signing & v3 track isolation
  assertContains('v2/compiler/build-bundle.mjs', buildBundle, 'pack-manifest.json', 'must emit pack-manifest.json');
  assertContains('v2/compiler/build-bundle.mjs', buildBundle, 'signManifestWithLocalKey', 'must sign pack-manifest.json with P-256');
  assertContains('v2/compiler/publish-pack.mjs', publishPack, 'verifyManifestSignature', 'publisher must verify P-256 signature before upload/promote');
  assertContains('v2/compiler/build-bundle.mjs', buildBundle, 'hostProtocol: 1', 'must declare hostProtocol');
  assertContains('v2/compiler/build-bundle.mjs', buildBundle, 'shellProtocolVersion: 1', 'must declare shellProtocolVersion');
  assertContains('v2/compiler/build-bundle.mjs', buildBundle, 'objectPrefix:', 'must emit immutable objectPrefix');
  assertContains('v2/compiler/publish-pack.mjs', publishPack, '--unlock-legacy-v2', 'must freeze legacy v2 track behind unlock flag');
  assertContains('v2/compiler/publish-pack.mjs', publishPack, '--promote-preview', 'must support zero-rebuild preview promotion');
  assertContains('v2/shells/apple/Scripts/build_app.sh', buildAppSh, 'pack-manifest.json', 'Apple build must embed pack-manifest.json');
  assertContains('v2/shells/apple/Scripts/build_app.sh', buildAppSh, 'CFBundleURLTypes', 'macOS build must register tovcore URL scheme');
  assertContains('v2/shells/apple/Scripts/build_app.sh', buildAppSh, 'VER="2.1.13"', 'macOS build_app.sh must bump version to 2.1.13');
  assertContains('v2/shells/android/app/build.gradle.kts', androidGradle, 'versionCode = 76', 'Android build.gradle.kts must bump versionCode to 76');
  assertContains('v2/shells/android/app/proguard-rules.pro', androidProguard, 'PlaybackService', 'Android proguard must keep PlaybackService');
  assertContains('v2/shells/android/Scripts/build_apk.sh', buildApkSh, 'pack-manifest.json', 'Android build must embed pack-manifest.json');

  // Cross-platform P-256 public key parity
  const pubKeyMatch = packSign.match(/PACK_SIGNING_PUBLIC_KEY_B64\s*=\s*'([^']+)'/);
  if (!pubKeyMatch) {
    errors.push('[v2/compiler/pack-sign.mjs] missing PACK_SIGNING_PUBLIC_KEY_B64');
  } else {
    const pubB64 = pubKeyMatch[1];
    assertContains('v2/shells/apple/Sources/TovCorePackStore/PackStore.swift', swiftPack, pubB64, 'Apple PackStore must embed identical P-256 public key');
    assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/PackStore.kt', kotlinPack, pubB64, 'Android PackStore must embed identical P-256 public key');
  }

  // 2. Typed bridge actions, boot health check & safe commitPending reload
  for (const act of [
    'pack.checkUpdate',
    'app.checkUpdate',
    'pack.bootHealthy',
    'pack.bootFailed',
    'pack.commitPending',
    'pack.setChannel',
    'pack.setBases',
    'host.ytConfig',
    'host.setDataMirrors',
    'system.copyText',
    'system.keepAwake',
    'system.haptic',
  ]) {
    assertContains('v2/shared/protocol.ts', protocol, `'${act}'`, `protocol must declare ${act}`);
  }
  assertContains('v2/shared/protocol.ts', protocol, 'fileDataBase64', 'protocol system.share must support fileDataBase64');
  assertContains('v2/bundle/src/bridge.ts', bridge, '__tovOnPackReady', 'bridge must register __tovOnPackReady silent reload listener');
  assertContains('v2/bundle/src/bridge.ts', bridge, '__tovOnDeepLink', 'bridge must register __tovOnDeepLink listener');
  assertContains('v2/bundle/src/bridge.ts', bridge, 'BootHealthReporter', 'bridge must wire BootHealthReporter');
  assertContains('v2/bundle/src/bridge-pack-health.ts', bridgeHealth, 'pack.bootHealthy', 'bridge health reporter must report pack.bootHealthy after DOM render');
  assertContains('v2/bundle/src/bridge-pack-health.ts', bridgeHealth, 'pack.bootFailed', 'bridge health reporter must report pack.bootFailed on early boot error');
  assertContains('v2/bundle/src/bridge.ts', bridge, 'pack.commitPending', 'bridge must commit staged pack before silent reload');

  // 3. Apple Immortal PackStore + Watchdog + Failover
  assertContains('v2/shells/apple/Sources/TovCoreV2/HostWebView.swift', swiftHost, 'PackStore.shared.resolveHotFile', 'TovSchemeHandler must resolve hot bundle first');
  assertContains('v2/shells/apple/Sources/TovCoreV2/HostWebView.swift', swiftHost, '"no-store, no-cache"', 'TovSchemeHandler must set Cache-Control: no-store, no-cache');
  assertContains('v2/shells/apple/Sources/TovCoreV2/HostWebView.swift', swiftHost, 'case "pack.checkUpdate":', 'Apple host must handle pack.checkUpdate');
  assertContains('v2/shells/apple/Sources/TovCoreV2/HostWebView.swift', swiftHost, 'case "pack.bootHealthy":', 'Apple host must handle pack.bootHealthy');
  assertContains('v2/shells/apple/Sources/TovCoreV2/HostWebView.swift', swiftHost, 'case "pack.bootFailed":', 'Apple host must handle pack.bootFailed');
  assertContains('v2/shells/apple/Sources/TovCoreV2/HostWebView.swift', swiftHost, 'case "pack.commitPending":', 'Apple host must handle pack.commitPending');
  assertContains('v2/shells/apple/Sources/TovCoreV2/HostWebView.swift', swiftHost, 'case "pack.setChannel":', 'Apple host must handle pack.setChannel');
  assertContains('v2/shells/apple/Sources/TovCoreV2/HostWebView.swift', swiftHost, '__tovOnPackReady', 'Apple host must notify __tovOnPackReady');
  assertContains('v2/shells/apple/Sources/TovCoreV2/HostWebView.swift', swiftHost, 'willEnterForegroundNotification', 'Apple host must arm watchdog and check update on foreground');
  assertContains('v2/shells/apple/Sources/TovCoreV2/HostWebView.swift', swiftHost, 'pendingReloadOnForeground', 'Apple host must defer WebView reload to foreground');
  assertContains('v2/shells/apple/Sources/TovCoreV2/HostWebView.swift', swiftHost, '"woff2"', 'Apple TovSchemeHandler must support extended static MIME types');
  for (const token of ['decidePolicyFor', 'WKUIDelegate', 'WeakScriptMessageHandler', 'runJavaScriptTextInputPanelWithPrompt', 'runOpenPanelWith', 'frameInfo.isMainFrame', 'hasPendingSwap', 'didFailProvisionalNavigation', 'didResignActiveNotification', 'case "host.ytConfig":', 'case "host.theme":', 'case "host.setDataMirrors":', 'case "pack.setBases":', 'case "system.copyText":', 'case "system.keepAwake":', 'case "system.haptic":', 'fileDataBase64', 'themeBgColor', 'lyrics/v1/', '/corpus/shards/', 'loadGunzipped', 'iframeApiUrl', '__tovOnDeepLink', 'onOpenURL']) {
    assertContains('v2/shells/apple/Sources/TovCoreV2/HostWebView.swift', swiftHost, token, `Apple host must implement ${token}`);
  }
  assertContains('v2/shells/apple/ios/project.yml', appleProjectYml, 'tovcore', 'iOS project.yml must register tovcore URL scheme');
  assertContains('v2/shells/apple/ios/Resources/PrivacyInfo.xcprivacy', applePrivacy, 'NSPrivacyAccessedAPICategoryFileTimestamp', 'iOS privacy manifest must declare FileTimestamp');
  assertContains('v2/shells/apple/ios/Resources/TovCore.entitlements', appleEntitlements, 'com.apple.developer.associated-domains', 'iOS entitlements must declare associated-domains');
  assertContains('v2/shells/apple/Sources/TovCorePackStore/PackStore.swift', swiftPack, 'installedOnBuiltinId', 'Apple PackStore must track installedOnBuiltinId');
  assertContains('v2/shells/apple/Sources/TovCorePackStore/PackStore.swift', swiftPack, 'bootAttempts', 'Apple PackStore must track quick-kill bootAttempts');
  assertContains('v2/shells/apple/Sources/TovCorePackStore/PackStore.swift', swiftPack, 'previousVerified', 'Apple PackStore must preserve previousVerified on rollback');
  assertContains('v2/shells/apple/Sources/TovCorePackStore/PackStore.swift', swiftPack, 'verifyManifestSignature', 'Apple PackStore must enforce P-256 signature verification');
  assertContains('v2/shells/apple/Sources/TovCorePackStore/PackStore.swift', swiftPack, 'effectiveMirrorOrigins', 'Apple PackStore must expose effectiveMirrorOrigins');
  assertContains('v2/shells/apple/Sources/TovCorePackStore/PackStore.swift', swiftPack, 'setCustomBases', 'Apple PackStore must support setCustomBases persistence');
  assertContains('v2/shells/apple/Sources/TovCorePackStore/PackStore.swift', swiftPack, 'https://dl.tovcore.com/v3/', 'Apple PackStore must use v3 track');
  assertContains('v2/shells/apple/Sources/TovCorePackStore/PackStore.swift', swiftPack, 'https://sg.askbible.me/v3/', 'Apple PackStore must configure multi-domain failover');
  assertContains('v2/shells/apple/Sources/TovCorePackStore/PackStore.swift', swiftPack, 'rollbackUnhealthyActiveBundle', 'Apple PackStore must support watchdog rollback');
  assertContains('v2/shells/apple/Sources/TovCorePackStore/PackStore.swift', swiftPack, 'effectiveObjectPrefix', 'Apple PackStore must support immutable objectPrefix');

  // 4. Android Immortal PackStore + Watchdog + Failover
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt', kotlinHost, 'packStore.openHotStream', 'MainActivity must resolve hot bundle first');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt', kotlinHost, '"no-store, no-cache"', 'MainActivity must set Cache-Control: no-store, no-cache');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt', kotlinHost, '"pack.checkUpdate" ->', 'Android host must handle pack.checkUpdate');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt', kotlinHost, '"pack.bootHealthy" ->', 'Android host must handle pack.bootHealthy');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt', kotlinHost, '"pack.bootFailed" ->', 'Android host must handle pack.bootFailed');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt', kotlinHost, '"pack.commitPending" ->', 'Android host must handle pack.commitPending');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt', kotlinHost, '"pack.setChannel" ->', 'Android host must handle pack.setChannel');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt', kotlinHost, '__tovOnPackReady', 'Android host must notify __tovOnPackReady');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt', kotlinHost, 'override fun onPause()', 'Android host must cancel watchdog in onPause');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt', kotlinHost, 'pendingReloadOnResume', 'Android host must defer WebView reload to onResume');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt', kotlinHost, '".woff2"', 'Android MainActivity must support extended static MIME types');
  for (const token of ['shouldOverrideUrlLoading', 'onReceivedError', 'createMainWebView', 'onShowFileChooser', 'WindowInsetsCompat.Type.ime()', 'hasPendingSwap', 'fileDataBase64', 'themeBgHex', '"pack.setBases" ->', '"system.openExternal" ->', '"host.ytConfig" ->', '"host.setDataMirrors" ->', '"system.copyText" ->', '"system.keepAwake" ->', '"system.haptic" ->', 'override fun onNewIntent(', '__tovOnDeepLink', 'openHotStream("$cleanRel.gz")', 'mirrorEffectivePath', 'controllerScript']) {
    assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/MainActivity.kt', kotlinHost, token, `Android host must implement ${token}`);
  }
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/YouTubeKernel.kt', kotlinYt, 'customControllerScript', 'YouTubeKernel must support hot controllerScript override');
  assertContains('v2/shells/android/app/src/main/AndroidManifest.xml', androidManifest, 'android:scheme="tovcore"', 'AndroidManifest must register tovcore custom scheme');
  assertContains('v2/shells/android/app/src/main/AndroidManifest.xml', androidManifest, 'android:autoVerify="true"', 'AndroidManifest must enable App Links autoVerify');
  assertContains('v2/shells/android/app/src/main/res/xml/backup_rules.xml', androidBackup, 'tov_pack_store_v3.xml', 'Android backup_rules must exclude pack store prefs');
  assertContains('web/public/.well-known/assetlinks.json', assetlinks, 'com.tovcore.app', 'assetlinks.json must declare com.tovcore.app');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/PackStore.kt', kotlinPack, 'installedOnBuiltinId', 'Android PackStore must track installedOnBuiltinId');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/PackStore.kt', kotlinPack, 'bootAttempts', 'Android PackStore must track quick-kill bootAttempts');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/PackStore.kt', kotlinPack, 'previousVerified', 'Android PackStore must preserve previousVerified on rollback');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/PackStore.kt', kotlinPack, 'verifyManifestSignature', 'Android PackStore must enforce P-256 signature verification');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/PackStore.kt', kotlinPack, 'effectiveMirrorOrigins', 'Android PackStore must expose effectiveMirrorOrigins');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/PackStore.kt', kotlinPack, 'setCustomBases', 'Android PackStore must support setCustomBases persistence');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/PackStore.kt', kotlinPack, 'https://dl.tovcore.com/v3/', 'Android PackStore must use v3 track');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/PackStore.kt', kotlinPack, 'https://sg.askbible.me/v3/', 'Android PackStore must configure multi-domain failover');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/PackStore.kt', kotlinPack, 'rollbackUnhealthyActiveBundle', 'Android PackStore must support watchdog rollback');
  assertContains('v2/shells/android/app/src/main/java/com/tovcore/app/PackStore.kt', kotlinPack, 'effectiveObjectPrefix', 'Android PackStore must support immutable objectPrefix');

  // 5. Edge v3 failover mirror, lyrics/version mirrors & Remote MCP endpoint gate
  assertContains('web/functions/v3/[[path]].ts', v3Mirror, 'v3/${clean}', 'v3 mirror function must read from v3/ prefix');
  assertContains('web/functions/v3/[[path]].ts', v3Mirror, "startsWith('bundles/')", 'v3 mirror function must allow immutable bundles/ prefix');
  assertContains('web/functions/lyrics/[[path]].ts', lyricsMirror, 'lyrics/${clean}', 'lyrics mirror must proxy R2 lyrics/');
  assertContains('web/functions/version.json.ts', versionMirror, 'version.json', 'version.json mirror must proxy R2 version.json');
  assertContains('workers/tovcore-sync/src/index.ts', syncIndex, "path === '/mcp'", 'tovcore-sync must expose /mcp endpoint');
} catch (err) {
  errors.push(err instanceof Error ? err.message : String(err));
}

if (errors.length > 0) {
  console.error('❌ check-contracts failed:\n' + errors.map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}

console.log('✅ check-contracts passed (Immortal Shell V3 + Watchdog + Failover + Remote MCP verified).');
