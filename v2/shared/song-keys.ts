/**
 * 按调性找歌：调性表的格式与读取（App 和网页共用）。
 *
 * 表放在 dl.tovcore.com/lyrics/v1/keys.json（和歌词检索同一个桶，一个文件，约几百 KB，选了调性才下载）：
 *   { v: 1, builtAt, n: 有调性的歌数, k: { "G": ["歌号", …], "D": […] } }
 * 调性按简谱习惯记「1=X」：估出来是小调的歌记成它的关系大调（E 小调记成 G），所以界面写「G 调（含关系小调）」。
 * 来源只有两种：歌词 / 歌谱里写明的调号；音频估算（把握度够的才收）。都不是官方谱面，界面必须注明「估算」。
 */

export const SONG_KEY_VERSION = 1;
/** 按音高顺序排列的 12 个调，界面上的调性按钮按这个顺序 */
export const SONG_KEY_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
export type SongKeyName = (typeof SONG_KEY_NAMES)[number];

export interface SongKeyTable {
  /** 调 -> 歌号集合 */
  byKey: Map<string, Set<string>>;
  total: number;
}

/** 解析线上表；格式不对返回 null（当作取失败，不缓存） */
export function parseSongKeys(doc: unknown): SongKeyTable | null {
  const d = doc as { v?: number; k?: Record<string, unknown> } | null;
  if (!d || typeof d !== 'object' || d.v !== SONG_KEY_VERSION || !d.k || typeof d.k !== 'object') return null;
  const byKey = new Map<string, Set<string>>();
  let total = 0;
  for (const name of SONG_KEY_NAMES) {
    const ids = d.k[name];
    if (!Array.isArray(ids)) continue;
    const set = new Set(ids.filter((x): x is string => typeof x === 'string'));
    byKey.set(name, set);
    total += set.size;
  }
  return total > 0 ? { byKey, total } : null;
}

/** 按钮 / 标题上的写法：中文「G 调」「B♭ 调」，英文「G」「B♭」 */
export function songKeyLabel(key: string, en: boolean): string {
  const name = key.replace('b', '♭').replace('#', '♯');
  return en ? name : `${name} 调`;
}
