// 原生 App 的敬拜团体图谱 + 音乐人神学光谱（D-376，字段见 docs/APP-API.md「groups.json」）。单独一个小文件，不进 catalog.json（目录已经很大）。
// bands = 光谱三段（显示时左灵恩 → 右保守），categories = 6 类，groups = 55 个团体 / 厂牌，artists = 有光谱位置的音乐人。
// score：0 偏保守 – 100 偏灵恩，null = 未放（绝不当 50）；status verified 有出处 / partially_verified / unverified；judged = 没出处时的编辑判断依据。
// 用户投票（tag_votes kind = lean）App 运行时另取：没出处的，票多的盖过编辑判断。
import profiles from '../../../../data/artist-profiles.json';
import { byArtist, artistProfileName } from '../../lib/songs';
import { artistLean } from '../../lib/artist-lean';
import { atlasGroups, atlasCategories, BANDS } from '../../lib/groups';

export function GET() {
  const PROF = (profiles as unknown as { artists: Record<string, { tradition?: { zh: string; en: string }; same?: string }> }).artists;
  const artists: Record<string, { band: string; score: number; src?: true }> = {};
  for (const a of byArtist.keys()) {
    if (!a) continue;
    let p = PROF[a] ?? PROF[artistProfileName.get(a) ?? '']; if (p?.same) p = PROF[p.same];
    const l = artistLean(a, p?.tradition);
    if (l) artists[a] = { band: l.band, score: l.score, ...(l.how === 'src' ? { src: true as const } : {}) };
  }
  const out = {
    v: 1,
    bands: BANDS.filter((b) => b.id !== 'none').map((b) => ({ id: b.id, name: b.zh, en: b.en, desc: b.desc })),
    categories: atlasCategories.map((c) => ({ id: c.id, name: c.zh, en: c.en, desc: c.desc })),
    groups: atlasGroups.map((g) => ({
      name: g.name, cat: g.cat, diff: g.diff, band: g.band, score: g.orientation.orientationScore, status: g.orientation.classificationStatus,
      sources: g.orientation.evidenceUrls, why: g.orientation.explanation ?? null,
      judged: g.judged ? { basis: g.judged.basis, lyric_rate: g.judged.lyricRate ?? null } : null,
      songs: g.songs, avg: g.avg, founded: g.founded ?? null, origin: g.origin ?? null, church: g.church ?? null,
      ...(g.avatar ? { avatar: g.avatar } : {}),
    })),
    artists,
  };
  return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
