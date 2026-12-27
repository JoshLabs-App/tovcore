// 热门音乐人分类（D-156）：读 data/eval-priority.json 的分阶名单（D-155，评鉴也按它排先后），
// 名单里的名字先按别名表归成规范名（D-157）、去重，只留网站上真有歌的音乐人，按名单原顺序。网站「分类 → 热门」和 App 的 catalog.popular 都用它。
import fs from 'node:fs';
import path from 'node:path';
import { byArtist, canonArtist } from './songs';

interface Tier { name: string; label: string; label_en: string; artists: string[] }

const file = path.resolve(process.cwd(), '..', 'data/eval-priority.json');
const tiers: Tier[] = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).tiers : [];

const count = (a: string) => { const n = byArtist.get(a); return Array.isArray(n) ? n.length : (n as number | undefined) ?? 0; };

export const popularTiers = tiers
  .map((t) => ({ name: t.name, label: t.label, labelEn: t.label_en, artists: [...new Set(t.artists.map(canonArtist))].filter((a) => count(a) > 0).map((a) => ({ name: a, count: count(a) })) }))
  .filter((t) => t.artists.length);

// 对外只显示一组「热门」（JOSHUA 2026-10-08「内部知道有分类，但是上面不要体现两个分类」）：两阶按名单顺序拼成一个列表
export const popularArtists = [...new Map(popularTiers.flatMap((t) => t.artists).map((a) => [a.name, a])).values()];
