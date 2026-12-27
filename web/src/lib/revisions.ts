// 维基式资料修改（D-303 / D-309 / D-310，表 tovcore_revisions，设计见 docs/ARCHITECTURE.md「维基式资料修改」）。
// 构建时 lib/songs.ts 读 data/revisions.json（harvest/revisions.py 部署前拉 tovcore_revisions_current(true)：只算账号满 3 天、放宽过或管理员写的）盖到目录上。
// 规则同 iOS Model/Revisions.swift、安卓 data/Revisions.kt（同一批用例：tests/revisions.test.ts）。这个文件不读磁盘，浏览器脚本也能用。
import type { AdminEdit } from './admin-edits';

export type RevValue = string | number | boolean | string[] | null;
/** 一条当前生效的修订；value = null：退回了原始资料 */
export type Revision = { target_kind: 'song' | 'album' | 'artist'; target: string; field: string; value: RevValue; rev_id?: number };

/** 歌曲能改的字段（顺序 = 表单 / 历史里的顺序）；hidden 只管理员 */
export const SONG_FIELDS = ['title', 'artist', 'album', 'lyricist', 'composer', 'year', 'lang', 'tempo', 'era', 'style', 'scripture', 'theme', 'scene'] as const;
export const FIELD_NAME: Record<string, [string, string]> = {
  title: ['歌名', 'Title'], artist: ['音乐人', 'Artist'], album: ['专辑', 'Album'], lyricist: ['作词', 'Lyrics'], composer: ['作曲', 'Music'],
  year: ['年份', 'Year'], lang: ['语言', 'Language'], tempo: ['快慢', 'Tempo'], era: ['年代', 'Era'], style: ['风格', 'Style'],
  scripture: ['经文', 'Scripture'], theme: ['主题', 'Themes'], scene: ['场景', 'Occasions'], name: ['音乐人名', 'Artist name'], hidden: ['下架', 'Removed'],
};
export const LANGS: [string, string, string][] = [['zh', '中文', 'Chinese'], ['yue', '粤语', 'Cantonese'], ['en', '英文', 'English'], ['ko', '韩文', 'Korean'], ['ja', '日文', 'Japanese']];

export const text = (v: RevValue): string | undefined =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(Math.trunc(v)) : typeof v === 'boolean' ? String(v) : Array.isArray(v) ? v.join('、') : undefined;
export const list = (v: RevValue): string[] | undefined => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : undefined);

/** 年份 → 年代（同 lib/era.ts eraOf，这里不引它免得浏览器脚本带上别的） */
export const eraOfYear = (y: number | undefined): string | undefined =>
  !y || y < 1000 ? undefined : y < 1900 ? 'hymn' : y < 2000 ? 'classic' : y < 2010 ? '2000s' : y < 2020 ? '2010s' : 'recent';

/** 改名 / 下架类转成 AdminEdit（D-299 的盖法照用）；歌名在 applyRevisions 里按歌盖，不进这里 */
export function adminEditsOf(revs: Revision[]): AdminEdit[] {
  const out: AdminEdit[] = [];
  for (const r of revs) {
    const v = r.value, id = r.rev_id ?? 0;
    if (v === null || v === undefined) continue;
    if (r.target_kind === 'artist' && r.field === 'name' && typeof v === 'string') out.push({ id, kind: 'artist_rename', artist: r.target, value: v });
    else if (r.target_kind === 'artist' && r.field === 'hidden' && v === true) out.push({ id, kind: 'hide_artist', artist: r.target });
    else if (r.target_kind === 'album') {
      const i = r.target.indexOf('\u0001');
      if (i < 0) continue;
      const artist = r.target.slice(0, i), album = r.target.slice(i + 1);
      if (r.field === 'title' && typeof v === 'string') out.push({ id, kind: 'album_rename', artist, album, value: v });
      else if (r.field === 'hidden' && v === true) out.push({ id, kind: 'hide_album', artist, album });
    }
  }
  return out;
}

/** 下架的歌（song.hidden = true） */
export const hiddenOf = (revs: Revision[]) => new Set(revs.filter((r) => r.target_kind === 'song' && r.field === 'hidden' && r.value === true).map((r) => r.target));

/** 每首歌被改过的字段 → 值（value = null 的不算）。快慢 / 主题 / 场景 / 风格 / 年代由各自的模块按它盖（D-310：直接改优先于投票） */
export function songRevisions(revs: Revision[]): Map<string, Map<string, Exclude<RevValue, null>>> {
  const m = new Map<string, Map<string, Exclude<RevValue, null>>>();
  for (const r of revs) {
    if (r.target_kind !== 'song' || r.field === 'hidden' || r.value === null || r.value === undefined) continue;
    (m.get(r.target) ?? m.set(r.target, new Map()).get(r.target)!).set(r.field, r.value);
  }
  return m;
}

type S = { id: string; title: string; artist: string; albums: string[]; lyricist: string; composer: string; year: string; lang: string; scripture: string[]; era?: string };

/** 把歌曲字段盖到歌上（原对象就地改）：歌名、音乐人、专辑、作词、作曲、年份（顺带年代，除非年代也改了）、语言、经文、年代。
 *  返回改了经文的歌（调用方重算书卷）和改了年份的歌。快慢 / 主题 / 场景 / 风格不在歌对象上，见 songRevisions。 */
export function applySongRevisions(revs: Map<string, Map<string, Exclude<RevValue, null>>>, songs: S[]): { scripture: Set<string>; year: Set<string> } {
  const scripture = new Set<string>(), year = new Set<string>();
  if (!revs.size) return { scripture, year };
  for (const s of songs) {
    const m = revs.get(s.id);
    if (!m) continue;
    for (const [f, v] of m) {
      const t = text(v), l = list(v);
      if (f === 'title' && t) s.title = t;
      else if (f === 'artist' && t) s.artist = t;
      else if (f === 'album' && l) s.albums = l;
      else if (f === 'lyricist' && t !== undefined) s.lyricist = t;
      else if (f === 'composer' && t !== undefined) s.composer = t;
      else if (f === 'lang' && t) s.lang = t;
      else if (f === 'scripture' && l) { s.scripture = l; scripture.add(s.id); }
      else if (f === 'year' && t) { s.year = t; year.add(s.id); if (!m.has('era')) s.era = eraOfYear(parseInt(t)); }
      else if (f === 'era' && t) s.era = t;
    }
  }
  return { scripture, year };
}
