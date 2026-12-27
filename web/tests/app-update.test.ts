import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canRefreshApp } from '../src/lib/app-update.ts';

test('新版只在前台、联网、没有播放和编辑时自动刷新', () => {
  const ready = { pending: true, visible: true, online: true, playing: false, editing: false };
  assert.equal(canRefreshApp(ready), true);
  for (const state of [{ pending: false }, { visible: false }, { online: false }, { playing: true }, { editing: true }]) {
    assert.equal(canRefreshApp({ ...ready, ...state }), false);
  }
});
