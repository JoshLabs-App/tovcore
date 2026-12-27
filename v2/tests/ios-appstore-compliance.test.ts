import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');

test('D-517: iOS project.yml must NOT declare UIBackgroundModes audio', () => {
  const yml = fs.readFileSync(path.join(ROOT, 'shells/apple/ios/project.yml'), 'utf8');
  assert.doesNotMatch(yml, /UIBackgroundModes/, 'iOS App Store edition must not declare UIBackgroundModes');
});

test('D-517: iOS HostWebView blocks third-party MP3 streaming, allows YouTube embed & system.openExternal', () => {
  const swift = fs.readFileSync(
    path.join(ROOT, 'shells/apple/Sources/TovCoreV2/HostWebView.swift'),
    'utf8',
  );
  assert.match(swift, /if sourceKind == "youtube", Self\.isValidYouTubeId\(youtubeId\)/);
  assert.match(swift, /#if os\(iOS\)[\s\S]*D-517[\s\S]*activeSourceKind = "none"/);
  assert.match(swift, /case "system\.openExternal":[\s\S]*scene\.open\(url/);
});

test('D-517: V2 frontend isolates iOS into 3-tab UI with Radio Feed YouTube playback and stop-on-exit', () => {
  const appTs = [path.join(ROOT, 'bundle/src/app.ts'), ...fs.readdirSync(path.join(ROOT, 'bundle/src/app')).sort().map((n) => path.join(ROOT, 'bundle/src/app', n))].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  assert.match(appTs, /if \(this\.corpus\.iosYoutubeOnly && \(!this\.feedOpen \|\| !song\.youtubeId\)\) \{[\s\S]*playing: false/);
  assert.match(appTs, /grid-template-columns:repeat\(3,1fr\)/);
  assert.match(appTs, /case 'open-song-in-feed':/);
  assert.match(appTs, /data-act="open-song-in-feed"/);
  assert.match(appTs, /if \(!open && this\.corpus\.iosYoutubeOnly[\s\S]*cmd: 'stop'/);
  assert.match(appTs, /cur && !this\.corpus\.iosYoutubeOnly/);
});

test('email link login & mobile settings: hide 6-digit code when linkOnly and hide MCP on iOS/mobile', () => {
  const methods05 = fs.readFileSync(path.join(ROOT, 'bundle/src/app/methods-05.ts'), 'utf8');
  assert.match(methods05, /!this\.linkOnly[\s\S]*otp-verify-form/);
  assert.match(methods05, /this\.linkOnly[\s\S]*确认链接已失效，请重新发送登录邮件/);
  assert.match(
    methods05,
    /showDesktopMcp\s*=\s*!this\.corpus\.iosYoutubeOnly[\s\S]*!this\.isMobileViewport\(\)/,
  );
  assert.match(methods05, /showDesktopMcp\s*\?\s*renderMcpAccountCard/);
});
