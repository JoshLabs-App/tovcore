// 电视浏览器 TV 模式识别（D-397）。跑：cd web && npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTvUA, isAndroidTvUA, isAppleCastHostUA, tvWanted, tvRedirect, tvModeOn } from '../src/lib/tvdetect.ts';

const TV = [
  'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36',
  'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.128 Safari/537.36 WebAppManager',
  'Mozilla/5.0 (Linux; Android 10; BRAVIA 4K VH2 Build/QTG3.200305.006.S292) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; Android 9; AFTKA Build/PS7633) AppleWebKit/537.36 (KHTML, like Gecko) Silk/112.3.1 like Chrome/112.0 Safari/537.36',
  'Mozilla/5.0 (Linux; VIDAA) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/80 Safari/537.36',
  'Mozilla/5.0 (Linux; Android 12; Google TV Streamer; Android TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
  'Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91 Safari/537.36 CrKey/1.56.500000',
  'Opera/9.80 (Linux mips; U; HbbTV/1.1.1 (; Philips; ; ; ; ) CE-HTML/1.0 NETTV/3.2.1; en) Presto/2.6.33 Version/10.70',
];
const NOT = [
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; Tizen 5.5; SAMSUNG SM-R820) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/1.0 Chrome/69 Mobile Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
];

test('认得出电视', () => { for (const u of TV) assert.ok(isTvUA(u), u); });
test('电脑 / 手机 / 手表不当电视', () => { for (const u of NOT) assert.ok(!isTvUA(u), u); });

test('网址 ?tv= 优先并记下，其次本机选择，最后看浏览器', () => {
  assert.deepEqual(tvWanted(NOT[0], null, '1'), { on: true, store: '1' });
  assert.deepEqual(tvWanted(TV[0], '1', '0'), { on: false, store: '0' });
  assert.deepEqual(tvWanted(TV[0], '0', null), { on: false });
  assert.deepEqual(tvWanted(NOT[0], '1', null), { on: true });
  assert.deepEqual(tvWanted(TV[0], null, null), { on: true });
  assert.deepEqual(tvWanted(NOT[0], null, 'stage'), { on: true });
  assert.deepEqual(tvWanted(NOT[0], '0', 'stage'), { on: true });
  assert.deepEqual(tvWanted(NOT[0], null, 'x'), { on: false });
  assert.ok(isAppleCastHostUA(NOT[0]));
  assert.ok(isAppleCastHostUA(NOT[1]));
  assert.ok(!isAppleCastHostUA(TV[0]));
});

test('电视上只留电台、下载、投屏、遥控页', () => {
  for (const p of ['/radio', '/radio/', '/install/', '/projector/', '/projector/abc', '/show/xyz', '/remote']) assert.equal(tvRedirect(p), null, p);
  for (const p of ['/', '/song/123', '/radio/learned', '/music', '/about']) assert.equal(tvRedirect(p), '/radio', p);
});

test('哪些电视能装安卓 App', () => {
  const [tizen, webos, bravia, fire, vidaa, gtv, crkey] = TV;
  for (const u of [bravia, fire, gtv]) assert.ok(isAndroidTvUA(u), u);
  for (const u of [tizen, webos, vidaa, crkey, ...NOT]) assert.ok(!isAndroidTvUA(u), u);
});

test('tvModeOn 没有 document 时是关（播放层在电视外不降级）', () => { assert.equal(tvModeOn(), false); });
