// 站点地图内容（D-78）。网址一律带结尾斜杠（Cloudflare Pages 目录格式，和 canonical 一致）。
import { verseSongs } from './verses';
import { songs, langGroup, byTopic, byArtist, byBook, topicUrl, artistUrl, bookUrl, albumSlug, SERIES, seriesSongs, seriesUrl } from './songs';
import { listMorePages, byTheme, byScene } from './ssr/list-view';

const CHUNK = 10000;
const STATIC = ['/', '/browse/', '/verses/', '/music/', '/songs/', '/top/', '/week/', '/standard/', '/guide/', '/about/', '/about-data/', '/submit/', '/install/', '/terms/', '/projector/', '/projector/small-group/', '/projector/phone-remote/', '/projector/no-ppt/'];

export const songChunks = () => Math.max(1, Math.ceil(songs.length / CHUNK));
export const songChunk = (i: number) => songs.slice(i * CHUNK, (i + 1) * CHUNK).map((s) => `/song/${s.id}/`);

export function pageUrls(): string[] {
  // 和 songs/[...page]、songs/en/[...page] 的 pageSize 一致；中文、英文各自分页（D-120）
  const pages = (lang: 'zh' | 'en') => Math.ceil(songs.filter((s) => langGroup(s) === lang).length / 50);
  return [
    ...STATIC,
    '/songs/en/',
    ...Array.from({ length: Math.max(0, pages('zh') - 1) }, (_, i) => `/songs/${i + 2}/`),
    ...Array.from({ length: Math.max(0, pages('en') - 1) }, (_, i) => `/songs/en/${i + 2}/`),
    ...[...byTopic.keys()].map((t) => topicUrl(t) + '/'),
    ...[...byArtist.keys()].filter(Boolean).map((a) => artistUrl(a) + '/'),
    ...[...byBook.keys()].map((c) => bookUrl(c) + '/'),
    ...[...byTheme.keys()].map((c) => `/theme/${c}/`), // 主题（D-242）
    ...[...byScene.keys()].map((k) => `/scene/${k}/`), // 场景（D-241）
    ...[...albumSlug.values()].map((s) => `/album/${s}/`), // 专辑（D-420，两首以上的）
    ...SERIES.filter((x) => seriesSongs(x).length).map((x) => seriesUrl(x) + '/'), // 系列（D-420）
    ...listMorePages(), // 大分类页的第 2 页起（D-132 分页）
    ...verseSongs().map((v) => `/v/${v.slug}/`),
  ];
}

const esc = (u: string) => u.replace(/&/g, '&amp;').replace(/</g, '&lt;');
export const urlset = (paths: string[], site: URL) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((p) => `  <url><loc>${esc(new URL(encodeURI(p), site).href)}</loc></url>`).join('\n')}
</urlset>`;
