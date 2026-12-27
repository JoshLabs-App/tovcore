import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupSyncErrorText } from '../src/lib/group-sync-errors.ts';

test('常见错误代码翻成人话，不把代码原样给组长', () => {
  for (const code of ['network_error', 'rate_limited', 'payload_too_large', 'invalid_songs', 'live_hub_unavailable', 'session_expired', 'http_502', 'something_new']) {
    const zh = groupSyncErrorText(code, 'zh');
    const en = groupSyncErrorText(code, 'en');
    assert.ok(!zh.includes('_') && !/http_/.test(zh), `${code} -> ${zh}`);
    assert.ok(!en.includes('_'), `${code} -> ${en}`);
    assert.ok(zh.length > 6 && en.length > 6);
  }
  assert.match(groupSyncErrorText('network_error', 'zh'), /网络/);
  assert.match(groupSyncErrorText('rate_limited', 'en'), /wait/i);
});
