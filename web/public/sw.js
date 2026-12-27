// TovCore service worker（D-51）：让安卓 Chrome 认出「可安装」。网页照常走网络，发新版不会被旧缓存卡住。
// D-149「手机里的歌」：只多管两件事——
// 1. 爱赞美 mp3（D-542 代理 tovcore.com/api/audio/ 优先，直连 play.izanm.org / play.j53.net 回退）：没网时，本机存过（scripts/audiocache.ts）就从缓存回；
// 2. 没网时：打开任何页面都回「我的歌单」的离线副本（那页自己存的，见 playlists.astro），它用到的 /_astro/ 文件同样没网才读缓存。
const AUDIO = 'tovcore-audio-v1';
const OFFLINE = 'tovcore-offline-v1';
const STATIC = 'tovcore-static-v1';
const APP_SHELL = 'tovcore-v2-app-v1';
const MP3 = /^https:\/\/(?:play\.(?:izanm\.org|j53\.net)\/song\/p|tovcore\.com\/api\/audio)\/(\d+)\.mp3$/;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const m = MP3.exec(req.url);
  if (m) {
    // 有网照常走网络：存下的是跨站「看不见内容」的整份文件，浏览器拿它放不能拖进度，所以只在没网时用
    e.respondWith(fetch(req).catch(() => caches.open(AUDIO).then((c) => c.match(`/__audio/${m[1]}.mp3`)).then((r) => r || Response.error())));
    return;
  }
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const appMatch = /^\/(app|web)(?:\/(index\.html|styles\.css|app\.js)?)?$/.exec(url.pathname);
  if (appMatch) {
    const cacheKey = `/${appMatch[1]}/${appMatch[2] || 'index.html'}`;
    e.respondWith((async () => {
      const cache = await caches.open(APP_SHELL);
      const hit = await cache.match(cacheKey);
      const net = fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res.ok) void cache.put(cacheKey, res.clone());
          return res;
        })
        .catch(() => null);
      if (hit) {
        e.waitUntil(net);
        return hit;
      }
      return (await net) || Response.error();
    })());
    return;
  }
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.open(OFFLINE).then((c) => c.match('/playlists/')).then((r) => r || Response.error())));
  } else if (url.pathname.startsWith('/_astro/') || url.pathname.startsWith('/fonts/')) {
    // 带哈希的文件内容永不变：先读本机缓存（秒开），没有再走网络并顺手存一份（单独一个缓存，歌单页清离线副本时不受影响；超过 400 份删最旧的）
    e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) e.waitUntil(caches.open(STATIC).then(async (c) => { await c.put(req, res.clone()); const ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - 400))) await c.delete(k); }));
      return res;
    })));
  }
});
