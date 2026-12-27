// 网页搜索框的「按歌词找歌」：索引在 R2（dl.tovcore.com/lyrics/v1/search/），原理见 v2/shared/lyric-search.ts。
import { LyricSearcher, findLyricSnippet, lyricGrams, lyricNorm, type LyricSearchResult } from '../lib/lyric-search';
import { LYRICS_BASE, lyricsFile } from './staticlyrics';

let known: (id: string) => number | null = () => null;
let searcher: LyricSearcher | null = null;

/** 搜索词够不够查歌词（中文至少 2 个字，英文至少 3 个字母） */
export const canSearchLyrics = (q: string): boolean => lyricGrams(lyricNorm(q)).length > 0;

/** known(id)：这首歌在目录里的排序分（神学评分，没有 = 0）；不在目录里（已下架）返回 null，会被丢掉 */
export function searchLyrics(q: string, knownFn: (id: string) => number | null): Promise<LyricSearchResult> {
  known = knownFn;
  searcher ??= new LyricSearcher({
    fetchJson: async (path) => {
      const r = await fetch(LYRICS_BASE + path);
      if (!r.ok) throw new Error(`lyrics ${r.status}`);
      return r.json();
    },
    rank: (id) => known(id) ?? -1,
    verify: async (id, text) => {
      if (known(id) === null) return null;
      const f = await lyricsFile(id).catch(() => null);
      if (!f) return undefined;
      const bodies = [...(f.l ?? []).map((x) => x.body), ...(f.t ?? []).map((x) => x.lrc)];
      if (!bodies.length) return undefined;
      for (const b of bodies) {
        const hit = findLyricSnippet(b || '', text);
        if (hit) return hit;
      }
      return null;
    },
  });
  return searcher.search(q);
}
