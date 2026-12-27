// 管理员改动（D-299，表 tovcore_admin_edits）：改歌名 / 专辑名 / 音乐人名、整张专辑 / 整个音乐人下架。
// 规则同 iOS Model/AdminEdits.swift、安卓 data/AdminEdits.kt：
// - 专辑按「音乐人 + 专辑名」认；音乐人既认原名也认改后的名
// - 下架的音乐人 / 专辑里的歌整首拿掉（在几张专辑里，任何一张下架就拿掉）
// 构建时 lib/songs.ts 读 data/admin-edits.json（harvest/admin_edits.py 部署前从库里拉）盖到目录上。
export type AdminEdit = { id: number; kind: 'song_title' | 'album_rename' | 'artist_rename' | 'hide_album' | 'hide_artist';
  song_id?: string | null; artist?: string | null; album?: string | null; value?: string | null; reason?: string | null };
type S = { id: string; title: string; artist: string; albums: string[] };

const key = (a: string, b: string) => a + '\u0001' + b;

/** 盖改动：返回留下的歌（原对象就地改）和音乐人改名表（旧名 → 新名） */
export function applyAdminEdits<T extends S>(edits: AdminEdit[], songs: T[]): { songs: T[]; renamed: Map<string, string> } {
  const rename = new Map<string, string>(), titles = new Map<string, string>(), albums = new Map<string, string>();
  const hideArtist = new Set<string>(), hideAlbum = new Set<string>();
  for (const e of edits) {
    if (e.kind === 'song_title' && e.song_id && e.value) titles.set(e.song_id, e.value);
    else if (e.kind === 'artist_rename' && e.artist && e.value) rename.set(e.artist, e.value);
    else if (e.kind === 'album_rename' && e.artist && e.album && e.value) albums.set(key(e.artist, e.album), e.value);
    else if (e.kind === 'hide_album' && e.artist && e.album) hideAlbum.add(key(e.artist, e.album));
    else if (e.kind === 'hide_artist' && e.artist) hideArtist.add(e.artist);
  }
  if (!edits.length) return { songs, renamed: rename };
  const out = songs.filter((s) => {
    const orig = s.artist, now = rename.get(orig) ?? orig;
    if (hideArtist.has(orig) || hideArtist.has(now)) return false;
    if (s.albums.some((b) => hideAlbum.has(key(orig, b)) || hideAlbum.has(key(now, b)))) return false;
    s.albums = s.albums.map((b) => albums.get(key(now, b)) ?? albums.get(key(orig, b)) ?? b);
    s.artist = now;
    const t = titles.get(s.id); if (t) s.title = t;
    return true;
  });
  return { songs: out, renamed: rename };
}
