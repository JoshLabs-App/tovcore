// 伯特利（Bethel）体系（D-428）：harvest/bethel.py 生成 data/bethel.json。页面只写「伯特利体系」+ 关系，不写「不提供播放」之类（JOSHUA）。
// 音源那边的屏蔽在 audio.ts（isBethel），这里只管显示。
import data from '../../../data/bethel.json';

type Rel = { zh: string; en: string };
const D = data as unknown as { artists: Record<string, Rel>; reasons: Rel[]; songs: Record<string, number> };
/** 这首歌和伯特利的关系；不算的返回 null */
export const bethelOf = (id: string): Rel | null => (id in D.songs ? D.reasons[D.songs[id]] : null);
/** 这位歌手 / 团队和伯特利的关系；不算的返回 null */
export const bethelArtist = (name: string): Rel | null => D.artists[name] ?? null;
