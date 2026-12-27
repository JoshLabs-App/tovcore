// 爱赞美 mp3 的地址链（D-542）：边缘缓存代理优先，失败回退直连主/备。
// 从 player.ts 拆出（800 行边界门禁）；署名「音源：爱赞美」与回链在界面层保留。
const ZANMEI_HOSTS = ['https://play.izanm.org', 'https://play.j53.net'] as const;
export const ZANMEI_URL_RE = /^https:\/\/play\.(?:izanm\.org|j53\.net)\/song\/p\/(\d+)\.mp3$/;
// D-542 边缘缓存代理：固定 tovcore.com 域名（sg 镜像域名没有这条路由，
// 代理带 CORS *，跨源 <audio> 播放无碍）。代理刚失败过就 10 分钟内
// 降到直连之后，免得每首先卡 3.2 秒才换源。
const proxyUrl = (z: string) => `https://tovcore.com/api/audio/${z}.mp3`;
const isProxyUrl = (u: string) => u.startsWith('https://tovcore.com/api/audio/');
let proxyDownUntil = 0;
let preferredHost = 0, preferredHostUntil = 0;
const activeHostIdx = () => (Date.now() < preferredHostUntil ? preferredHost : 0);
const markBackupHostPreferred = () => { preferredHost = 1 - activeHostIdx(); preferredHostUntil = Date.now() + 10 * 60_000; };
/** 当前源失败/卡住要换下一个时记账：代理失败先降级代理，直连失败换主备 */
export const noteSrcFailed = (failedUrl: string) => {
  if (isProxyUrl(failedUrl)) proxyDownUntil = Date.now() + 10 * 60_000;
  else markBackupHostPreferred();
};
export const zanmeiUrls = (z: string) => {
  const h0 = activeHostIdx(), h1 = 1 - h0;
  const direct = [`${ZANMEI_HOSTS[h0]}/song/p/${z}.mp3`, `${ZANMEI_HOSTS[h1]}/song/p/${z}.mp3`];
  return Date.now() < proxyDownUntil ? [...direct, proxyUrl(z)] : [proxyUrl(z), ...direct];
};
let lastWarmAt = 0;
export function warmAudioOrigin() {
  const now = Date.now();
  if (now - lastWarmAt < 45_000 || typeof fetch === 'undefined') return;
  lastWarmAt = now;
  void fetch(`${ZANMEI_HOSTS[activeHostIdx()]}/favicon.ico`, { mode: 'no-cors', cache: 'no-store' }).catch(() => {});
}
