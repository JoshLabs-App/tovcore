import { readAuthReturn } from '../../../shared/family/email-login/email-login.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';
import { hostBridge } from '../bridge.ts';
import { signInWithTicket } from './email-login.ts';

/** 冷启带来的链接先处理一次，之后 App 开着时收到的也走同一处 */
export function bindDeepLinks(app: TovCoreSpotifyV2, initialDeepLink?: string): void {
  hostBridge.onDeepLink = (u) => { applyIncomingDeepLink(app, u); };
  if (initialDeepLink) applyIncomingDeepLink(app, initialDeepLink);
}

const ALLOWED_DEEP_LINK_HOSTS = new Set(['tovcore.com', 'www.tovcore.com', 'sg.askbible.me']);

/**
 * 解析来自原生壳冷启（host.info.initialDeepLink）或热启（window.__tovOnDeepLink）的深度链接。
 * 严格遵循 D-517：打开单曲仅切换详情/上下文队列，使用 autoplay=false，绝不在 iOS 自动触发播放。
 */
export function applyIncomingDeepLink(app: TovCoreSpotifyV2, rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let u: URL;
  try {
    u = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  const proto = u.protocol.toLowerCase();
  const host = u.hostname.toLowerCase();
  const isCustom = proto === 'tovcore:';
  const isAllowedWeb = (proto === 'https:' || proto === 'http:') && ALLOWED_DEEP_LINK_HOSTS.has(host);
  if (!isCustom && !isAllowedWeb) return false;

  // 寻到借登录回来 / 邮件确认页「返回 App」：有票据就兑换，不换页。只认自家 scheme，网页链接不许塞登录票据
  const ticket = isCustom ? readAuthReturn(u.searchParams.get('route') || '') : null;
  if (ticket !== null) {
    if (ticket) void signInWithTicket(app, ticket);
    return true;
  }

  let songId = u.searchParams.get('song')?.trim() || '';
  if (!songId && isCustom && host === 'song') {
    songId = decodeURIComponent(u.pathname.replace(/^\/+/, '').split('/')[0] || '');
  }
  if (!songId) {
    const m = u.pathname.match(/^\/song\/([^/?#]+)/);
    if (m?.[1]) songId = decodeURIComponent(m[1]);
  }
  if (songId) {
    const song = app.corpus.getSongById(songId);
    if (song) {
      app.viewingContextTitle = app.songTitle(song);
      app.viewingContextSub = app.songArtist(song);
      app.viewingContextSongs = [song];
      app.viewingPlaylistId = null;
      app.route = 'context';
      void app.startContextPlayback([song], 0, app.songTitle(song), false, 'deeplink', false);
      app.render();
      return true;
    }
  }

  const q = u.searchParams.get('q')?.trim() || '';
  if (q) {
    app.searchQuery = q;
    app.route = 'search';
    app.render();
    return true;
  }

  if (u.searchParams.get('feed') === '1' || u.pathname === '/feed' || (isCustom && host === 'feed')) {
    void app.launchDouyinFeed(true);
    return true;
  }

  return false;
}
