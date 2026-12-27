// 站点地图（D-78）：sitemap.xml 是索引，按类分文件；歌曲每 10000 条一个文件（单个上限 5 万条，爱赞美全收后会过）。
// 不收：个人 / 只读分享页（/playlists、/playlist、/p/*、/u/*，页面 noindex）、/lab、/app 数据。
export const prerender = true; // 将来换 SSR（O-16）也照样构建时生成
import type { APIRoute } from 'astro';
import { songChunks } from '../lib/sitemap';

export const GET: APIRoute = ({ site }) => {
  const files = ['pages', ...Array.from({ length: songChunks() }, (_, i) => `songs-${i + 1}`)];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${files.map((f) => `  <sitemap><loc>${new URL(`/sitemap-${f}.xml`, site)}</loc></sitemap>`).join('\n')}
</sitemapindex>`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
