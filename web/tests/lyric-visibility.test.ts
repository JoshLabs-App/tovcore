import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lyricsHidden, setLyricsHidden } from '../src/scripts/lyric-visibility.ts';
test('only the requested bilingual song defaults to hidden; individual choices are reversible', () => {
  assert.equal(lyricsHidden('yt-ef4cp_6yE2Y'), true);
  assert.equal(lyricsHidden('another-song'), false);
  assert.equal(lyricsHidden(), false);
  setLyricsHidden('another-song', true);
  assert.equal(lyricsHidden('another-song'), true);
  assert.equal(lyricsHidden('third-song'), false);
  setLyricsHidden('yt-ef4cp_6yE2Y', false);
  assert.equal(lyricsHidden('yt-ef4cp_6yE2Y'), false);
  setLyricsHidden('another-song', false);
  assert.equal(lyricsHidden('another-song'), false);
});
