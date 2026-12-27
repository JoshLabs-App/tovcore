import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSongKeys, songKeyLabel, SONG_KEY_NAMES } from '../shared/song-keys.ts';

test('调性表：正常解析、按调取歌号', () => {
  const t = parseSongKeys({ v: 1, builtAt: 1, n: 3, k: { G: ['1', '2'], Bb: ['3'], X: ['9'] } });
  assert.ok(t);
  assert.equal(t.total, 3);
  assert.deepEqual([...t.byKey.get('G')!], ['1', '2']);
  assert.equal(t.byKey.has('X'), false); // 不认识的调丢掉
});

test('调性表：版本不对 / 格式坏 / 空表都当失败', () => {
  assert.equal(parseSongKeys(null), null);
  assert.equal(parseSongKeys({}), null);
  assert.equal(parseSongKeys({ v: 2, k: { G: ['1'] } }), null);
  assert.equal(parseSongKeys({ v: 1, k: { G: [] } }), null);
  assert.equal(parseSongKeys({ v: 1, k: { G: 'oops' } }), null);
});

test('调名写法与顺序', () => {
  assert.equal(songKeyLabel('G', false), 'G 调');
  assert.equal(songKeyLabel('Bb', false), 'B♭ 调');
  assert.equal(songKeyLabel('F#', true), 'F♯');
  assert.equal(SONG_KEY_NAMES.length, 12);
});
