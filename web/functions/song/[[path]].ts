// 歌曲页动态 SSR + 静态分片 SSR（纯 Cloudflare D1 后端）
import { getCommunitySongForSsrD1 } from "../../../workers/tovcore-sync/src/community-d1.ts";
import type { SyncEnv } from "../../../workers/tovcore-sync/src/types.ts";
import {
  renderCommunitySongPage,
  type CommunitySongRow,
} from "../../src/lib/community-song-server";
import { fillShell } from "../../src/lib/ssr/html";
import { renderSong, renderSongMarkdown, type SongView } from "../../src/lib/ssr/song-render";
import { oneSegment, serveSsr } from "../_ssr/serve";

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};

function parseDynamicSongSegment(pathname: string): { id: string; needsSlash: boolean } | null {
  const m = pathname.match(/^\/song\/((?:yt:[A-Za-z0-9_-]{11})|(?:u:[0-9a-zA-Z_-]{8,32}))(\/)?$/);
  if (!m) return null;
  return { id: m[1], needsSlash: !m[2] };
}

const staticSongHandler = serveSsr<SongView>({
  kind: "song",
  shell: "/song/__shell__/",
  route: oneSegment("song"),
  render: renderSong,
  renderMarkdown: renderSongMarkdown,
  aliases: () => "/song-aliases.json",
  redirectTo: (id) => `/song/${encodeURIComponent(id)}/`,
});

export const onRequest = async (ctx: {
  request: Request;
  env: SyncEnv & { ASSETS: { fetch: (r: Request | string) => Promise<Response> } };
  next: () => Promise<Response>;
  waitUntil: (p: Promise<unknown>) => void;
}) => {
  const { request, env } = ctx;
  if (request.method === "GET" || request.method === "HEAD") {
    const url = new URL(request.url);
    // 兼容历史 /song/yt:<vid> 被百分比编码为 /song/yt%3A<vid> 的分享链接
    if (/%3a/i.test(url.pathname)) {
      try {
        const decoded = decodeURIComponent(url.pathname);
        if (parseDynamicSongSegment(decoded)) {
          return new Response(null, {
            status: 308,
            headers: { location: `${decoded}${decoded.endsWith("/") ? "" : "/"}${url.search}` },
          });
        }
      } catch {}
    }
    const dyn = parseDynamicSongSegment(url.pathname);
    if (dyn) {
      if (dyn.needsSlash) {
        return new Response(null, { status: 308, headers: { location: `${url.pathname}/${url.search}` } });
      }
      if (!env.DB) {
        return new Response("Temporary error", { status: 503, headers: { "cache-control": "no-store", ...SECURITY_HEADERS } });
      }
      let row: CommunitySongRow | null = null;
      try {
        row = (await getCommunitySongForSsrD1(env.DB, dyn.id)) as CommunitySongRow | null;
      } catch {
        // 网络/D1 抖动时返回不缓存的 502，避免写入 404 负缓存
        return new Response("Temporary error", { status: 502, headers: { "cache-control": "no-store", ...SECURITY_HEADERS } });
      }
      if (row && (row.status === "promoted" || row.canonical_song_id) && row.canonical_song_id) {
        return new Response(null, {
          status: 301,
          headers: { location: `/song/${encodeURIComponent(row.canonical_song_id)}/${url.search}`, ...SECURITY_HEADERS },
        });
      }
      if (!row || row.status !== "active" || row.report_count >= 3) {
        return new Response("Not found", {
          status: 404,
          headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...SECURITY_HEADERS },
        });
      }
      const shellRes = await env.ASSETS.fetch(`${url.origin}/song/__shell__/`);
      if (!shellRes.ok) {
        return new Response("Shell missing", { status: 500, headers: { "cache-control": "no-store", ...SECURITY_HEADERS } });
      }
      const shell = await shellRes.text();
      const page = renderCommunitySongPage(row);
      const html = fillShell(shell, "/song/__shell__/", page.head, page.body, page.body2);
      return new Response(request.method === "HEAD" ? null : html, {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "public, max-age=30, stale-while-revalidate=120",
          ...SECURITY_HEADERS,
        },
      });
    }
  }
  return staticSongHandler(ctx);
};
