// 站点地图分文件（D-78），见 sitemap.xml.ts
export const prerender = true; // 将来换 SSR（O-16）也照样构建时生成
import type { APIRoute, GetStaticPaths } from 'astro';
import { pageUrls, songChunk, songChunks, urlset } from '../lib/sitemap';

export const getStaticPaths = (() => [
  { params: { file: 'pages' } },
  ...Array.from({ length: songChunks() }, (_, i) => ({ params: { file: `songs-${i + 1}` } })),
]) satisfies GetStaticPaths;

export const GET: APIRoute = ({ params, site }) => {
  const f = params.file!;
  const paths = f === 'pages' ? pageUrls() : songChunk(Number(f.slice(6)) - 1);
  return new Response(urlset(paths, site!), { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
