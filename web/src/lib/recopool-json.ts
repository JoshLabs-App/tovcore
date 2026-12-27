// 推荐池小文件的内容（D-266 / D-465）：格式说明见 pages/reco-pool.json.ts 开头；主文件和低分那份（pages/reco-pool-low.json.ts）共用
import { recoPool as all } from './recopool';
import { RECO_MIN_THEOLOGY, theoOk } from './reco';
import { songs, artistProfileName } from './songs';
import profiles from '../../../data/artist-profiles.json';
import { artistLean } from './artist-lean';
import { channelArtistOf, labelOf, artistKind } from './channel-artist';

/** low = 低分那份（只要行，tags / kinds 不放） */
export function poolJson(low: boolean) {
  const recoPool = all.filter((p) => !theoOk(p, RECO_MIN_THEOLOGY) === low);   // 没评的（D-476）进主文件，默认 7 分电台不用拉低分那份
  const byId = new Map(songs.map((s) => [s.id, s]));
  const PROF = (profiles as unknown as { artists: Record<string, { tradition?: { zh: string; en: string }; same?: string }> }).artists;
  const leanCache = new Map<string, ReturnType<typeof artistLean>>();
  const leanOfArtist = (a: string) => {
    if (!leanCache.has(a)) { let p = PROF[a] ?? PROF[artistProfileName.get(a) ?? '']; if (p?.same) p = PROF[p.same]; leanCache.set(a, artistLean(a, p?.tradition)); }
    return leanCache.get(a);
  };
  const rows = recoPool.map((p) => [p.id, p.title ?? '', p.artist, p.workKey, p.season ?? '', p.hasMp3 ? 1 : 0, p.hasYoutube ? 1 : 0,
    p.themes.join(','), p.tempo, p.lang, p.scenes.join(','), p.tier ?? '', (p.styles ?? []).join(','), p.era ?? '', byId.has(p.id) ? channelArtistOf(byId.get(p.id)!) : '', leanOfArtist(p.artist)?.band ?? '', leanOfArtist(p.artist)?.how === 'src' ? 's' : '',
    byId.has(p.id) ? labelOf(byId.get(p.id)!) : '', (byId.get(p.id)?.feat ?? []).join('|'), p.vera ?? '', p.focus ?? '', p.rated === false ? null : Math.floor((p.theo ?? -1) * 100) / 100, (p.forms ?? []).join(','), p.sourcePublished ?? '']);
  if (low) return { v: 1, songs: rows, tags: {}, kinds: {} };
  const inPool = new Set(recoPool.map((p) => p.id));
  const tags: Record<string, [string, string]> = {};
  for (const s of songs) if (!inPool.has(s.id) && (labelOf(s) || s.feat?.length)) tags[s.id] = [labelOf(s), (s.feat ?? []).join('|')];
  const kinds: Record<string, string> = {};
  const names = new Set([...songs.flatMap((s) => [s.artist, ...(s.performers ?? []).map((x) => x.artist), labelOf(s), ...(s.feat ?? [])])]);
  for (const n of names) { const k = n && artistKind(n); if (k) kinds[n] = k; }
  return { v: 1, songs: rows, tags, kinds };
}
