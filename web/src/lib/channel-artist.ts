import { songs, byArtist, toSimp, type Song } from './songs';
import { youtubeOf, youtubeById } from './youtube';
import artistAliases from '../../../data/artist-aliases.json';
import atlas from '../../../data/group-atlas.json';
import profiles from '../../../data/artist-profiles.json';

// 官方频道名 → 站内音乐人（D-361）：屏蔽音乐人时，视频是 TA 频道发的歌也一起挡（Bethel Music 频道里登记成 Brandon Lake / Josh Baldwin 的歌）。
// 频道名常带英文后缀或繁体（「讚美之泉 Stream Of Praise Music Ministries」），依次试整串、去掉后面英文那段、第一个词，归成规范名后要是站内有的音乐人才收
// 唱片公司不是音乐团体（JOSHUA 2026-10-11「唱片公司不能做为音乐团体，这是两个不同的」）：它的频道发别的乐队的歌，不归到它名下；
// 屏蔽它只挡登记在它名下的歌。新发现唱片公司频道就加在这里
export const LABELS = new Set(['TRIBL', 'Maranatha! Music']);
function build() {
  const key = (x: string) => toSimp(x.trim()).toLowerCase();
  const known = new Map<string, string>([...byArtist.keys()].map((a) => [key(a), a]));
  for (const [canon, alts] of Object.entries(artistAliases.aliases as Record<string, string[]>)) for (const a of alts) if (byArtist.has(canon)) known.set(key(a), canon);
  const out: Record<string, string> = {};
  for (const s of songs) for (const y of [youtubeOf(s), ...(s.performers ?? []).map((p) => youtubeById(p.id))]) {
    const ch = y && !y.user ? y.channel : '';
    if (!ch || ch in out) continue;
    const hit = [ch, ch.replace(/\s*[A-Za-z][A-Za-z0-9 &'’.\-]*$/, ''), ch.split(/\s+/)[0]].map((x) => known.get(key(x))).find(Boolean);
    if (hit && !LABELS.has(hit)) out[ch] = hit;
  }
  return out;
}
/** 频道名 → 音乐人；App 目录（/app/catalog.json channel_artists）和网站推荐池都用它 */
export const CHANNEL_ARTISTS = build();
/** 这首默认视频所在频道的音乐人，和登记的音乐人一样就空串（用户添加的链接不算） */
export function channelArtistOf(s: Song) {
  const y = youtubeOf(s);
  const a = y && !y.user ? CHANNEL_ARTISTS[y.channel] : '';
  return a && a !== s.artist ? a : '';
}

/** 这首的发行方（D-399）：默认视频在唱片公司频道上就是它，否则空串（用户添加的链接不算） */
export function labelOf(s: Song) {
  const y = youtubeOf(s);
  return y && !y.user && LABELS.has(y.channel) ? y.channel : '';
}

/** 音乐人类别（D-399）：label 发行方 / band 乐队（团体图谱里的团体、有成立年份的）/ person 艺人（有出生年份的）；分不出空串 */
const ATLAS = new Map((atlas.groups as { name: string; cat: string }[]).map((g) => [g.name, g.cat]));
const PROFILES = (profiles as { artists: Record<string, { founded?: unknown; born?: unknown }> }).artists;
export function artistKind(name: string): '' | 'label' | 'band' | 'person' {
  if (LABELS.has(name) || ATLAS.get(name) === 'label') return 'label';
  if (ATLAS.has(name)) return 'band';
  const p = PROFILES[name];
  if (p?.born) return 'person';
  if (p?.founded) return 'band';
  return '';
}
