// 维基式修改（D-303）：盖修订的规则，同 iOS RevisionTests.swift、安卓 RevisionsTest.kt 同一批用例。跑：cd web && node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySongRevisions, adminEditsOf, hiddenOf, songRevisions, type Revision } from '../src/lib/revisions.ts';
import { applyAdminEdits } from '../src/lib/admin-edits.ts';

const song = (id: string, artist: string, albums: string[]) =>
  ({ id, title: `T${id}`, artist, albums, lyricist: '', composer: '', year: '', lang: 'zh', scripture: [] as string[], era: undefined as string | undefined });
const fresh = () => [song('1', 'A', ['X']), song('2', 'A', ['Y']), song('3', 'B', ['X']), song('4', 'C', ['X', 'Z'])];
const rev = (k: Revision['target_kind'], t: string, f: string, v: Revision['value']): Revision => ({ target_kind: k, target: t, field: f, value: v });
const apply = (revs: Revision[]) => {
  const s = fresh(); applySongRevisions(songRevisions(revs), s);
  return applyAdminEdits(adminEditsOf(revs), s);
};

test('没有修订不变', () => { assert.deepEqual(apply([]).songs, fresh()); });
test('单首各字段；记下改过的字段', () => {
  const revs = [rev('song', '2', 'title', '新'), rev('song', '2', 'lyricist', '甲'), rev('song', '2', 'tempo', 's'), rev('song', '2', 'theme', ['grace']), rev('song', '2', 'album', ['Y2', 'W'])];
  const s = apply(revs).songs.find((x) => x.id === '2')!;
  assert.equal(s.title, '新'); assert.equal(s.lyricist, '甲'); assert.deepEqual(s.albums, ['Y2', 'W']);
  assert.deepEqual([...songRevisions(revs).get('2')!.keys()], ['title', 'lyricist', 'tempo', 'theme', 'album']);
  assert.equal(songRevisions(revs).get('2')!.get('tempo'), 's');
  assert.equal(apply(revs).songs.find((x) => x.id === '1')!.title, 'T1');
});
test('value = null（退回原始资料）不盖、不算改过', () => {
  const revs = [rev('song', '3', 'tempo', null), rev('song', '3', 'title', null)];
  assert.equal(songRevisions(revs).size, 0); assert.equal(apply(revs).songs[2].title, 'T3');
});
test('改年份顺带改年代；年代也直接改了就以年代为准', () => {
  const a = apply([rev('song', '1', 'year', 1779)]).songs[0];
  assert.equal(a.year, '1779'); assert.equal(a.era, 'hymn');
  const b = apply([rev('song', '1', 'year', 1779), rev('song', '1', 'era', 'recent')]).songs[0];
  assert.equal(b.era, 'recent');
});
test('改名 / 下架专辑、音乐人走 D-299 同一套；专辑对象 = 音乐人 + \\u0001 + 专辑名', () => {
  const r = apply([rev('album', 'A\u0001X', 'title', 'X2'), rev('album', 'C\u0001Z', 'hidden', true), rev('artist', 'B', 'name', 'B2')]);
  assert.deepEqual(r.songs.map((x) => x.id), ['1', '2', '3']);
  assert.deepEqual(r.songs[0].albums, ['X2']); assert.deepEqual(r.songs[2].albums, ['X']); assert.equal(r.songs[2].artist, 'B2');
  assert.equal(r.renamed.get('B'), 'B2');
});
test('下架改成 false（恢复）就不算下架', () => {
  assert.equal(apply([rev('artist', 'A', 'hidden', false)]).songs.length, 4);
  assert.deepEqual([...hiddenOf([rev('song', '1', 'hidden', true), rev('song', '2', 'hidden', false)])], ['1']);
});
test('单首改了音乐人', () => {
  const r = apply([rev('song', '3', 'artist', 'D'), rev('song', '4', 'artist', 'A')]);
  assert.equal(r.songs[2].artist, 'D'); assert.equal(r.songs[3].artist, 'A');
});
