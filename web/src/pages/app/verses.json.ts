// 原生 App 用：歌曲和评鉴里引用到的经文原文（和合本 / WEB，D-35），ref → { zh, en }。字段说明见 docs/APP-API.md。
import { songs } from '../../lib/songs';
import { passages } from '../../lib/scripture';
import { verseSlug, verseSongs } from '../../lib/verses';

// slug：经文页短网址 /v/<slug>（D-82），App 分享用。只有诗歌出处里引用过的经文才有经文页，
// 评鉴里才出现的引用没有页，给 null，免得分享出去 404
const withSlug = (ps: ReturnType<typeof passages>) => {
  const pages = new Set(verseSongs().map((v) => v.slug));
  return Object.fromEntries(Object.entries(ps).map(([r, p]) => { const s = verseSlug(r); return [r, { ...p, slug: s && pages.has(s) ? s : null }]; }));
};

export function GET() {
  const refs = new Set<string>();
  for (const s of songs) {
    s.scripture.forEach((r) => refs.add(r));
    const e = s.evaluation;
    if (e) e.scriptureRefs.forEach((r) => refs.add(r));
  }
  return new Response(JSON.stringify({ version: 1, generated_at: new Date().toISOString(), verses: withSlug(passages([...refs])) }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
