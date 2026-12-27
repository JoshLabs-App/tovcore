// 管理员改动（D-299）：同 iOS AdminEditTests.swift、安卓 AdminEditsTest.kt 同一批用例。跑：cd web && npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAdminEdits, type AdminEdit } from '../src/lib/admin-edits.ts';

const songs = () => [['1', 'A', ['X']], ['2', 'A', ['Y']], ['3', 'B', ['X']], ['4', 'C', ['X', 'Z']]]
  .map(([id, artist, albums]) => ({ id: id as string, title: 'T' + id, artist: artist as string, albums: albums as string[] }));
const e = (kind: AdminEdit['kind'], o: Partial<AdminEdit>): AdminEdit => ({ id: 1, kind, ...o });
const ids = (r: { songs: { id: string }[] }) => r.songs.map((s) => s.id);

test('没有改动', () => assert.deepEqual(ids(applyAdminEdits([], songs())), ['1', '2', '3', '4']));
test('改歌名', () => {
  const r = applyAdminEdits([e('song_title', { song_id: '2', value: '新' })], songs());
  assert.equal(r.songs[1].title, '新'); assert.equal(r.songs[0].title, 'T1');
});
test('专辑按音乐人 + 专辑名认', () => {
  const r = applyAdminEdits([e('album_rename', { artist: 'A', album: 'X', value: 'X2' })], songs());
  assert.deepEqual(r.songs[0].albums, ['X2']); assert.deepEqual(r.songs[2].albums, ['X']);
});
test('下架整张专辑（任何一张）', () => assert.deepEqual(ids(applyAdminEdits([e('hide_album', { artist: 'C', album: 'Z' })], songs())), ['1', '2', '3']));
test('下架音乐人', () => assert.deepEqual(ids(applyAdminEdits([e('hide_artist', { artist: 'A' })], songs())), ['3', '4']));
test('改音乐人名', () => {
  const r = applyAdminEdits([e('artist_rename', { artist: 'B', value: 'A' })], songs());
  assert.equal(r.songs[2].artist, 'A'); assert.equal(r.renamed.get('B'), 'A');
});
test('改名后按新名记的也认', () => {
  const r = applyAdminEdits([e('artist_rename', { artist: 'A', value: 'A2' }), e('album_rename', { artist: 'A2', album: 'X', value: 'X3' }),
    e('hide_album', { artist: 'A2', album: 'Y' })], songs());
  assert.deepEqual(ids(r), ['1', '3', '4']); assert.deepEqual(r.songs[0].albums, ['X3']); assert.equal(r.songs[0].artist, 'A2');
});
