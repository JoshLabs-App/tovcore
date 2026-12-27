// 换页不重载（D-63，Astro ClientRouter）：页面脚本整站只执行一次，换页后要重新挂到新页面的元素上。
// onPage(选择器, fn)：每次换页后，页面上有这个元素才跑 fn(元素, signal)；
// 挂在 window / document 上的监听一律带 { signal }，离开这一页时自动拆掉，不会越挂越多。
export function onPage<E extends Element = HTMLElement>(sel: string, fn: (el: E, signal: AbortSignal) => void) {
  let ctrl: AbortController | null = null;
  const run = () => {
    ctrl?.abort();
    ctrl = null;
    const el = document.querySelector<E>(sel);
    if (!el) return;
    ctrl = new AbortController();
    fn(el, ctrl.signal);
  };
  document.addEventListener('astro:page-load', run);
  document.addEventListener('astro:before-swap', () => { ctrl?.abort(); ctrl = null; });
}

// O-257：歌曲页每块各自向数据库要数据（异议、更正、歌词、链接、PPT、歌单、版本票数……），一打开就全发 ≈ 10 个请求，
// 爬虫（Google 会跑脚本）也照发。改成这块滚到离屏幕 800px 内才拉；爬虫永远不拉（这些都是用户内容，正文不靠它）。
const BOT = typeof navigator !== 'undefined' && /bot|crawl|spider|slurp|bingpreview|headless|lighthouse|preview/i.test(navigator.userAgent);
/** 返回 lazy(fn)：el 已经到过屏幕附近就马上跑 fn，否则等到了再跑（只跑最后交进来的那个） */
export function nearView(el: Element, signal?: AbortSignal): (fn: () => void) => void {
  let near = false;
  let pending: (() => void) | null = null;
  if (!BOT) {
    if (typeof IntersectionObserver === 'undefined') near = true;
    else {
      const io = new IntersectionObserver((es) => {
        if (!es.some((e) => e.isIntersecting)) return;
        near = true;
        io.disconnect();
        const f = pending;
        pending = null;
        f?.();
      }, { rootMargin: '800px 0px' });
      io.observe(el);
      signal?.addEventListener('abort', () => io.disconnect());
    }
  }
  return (fn) => { if (near) fn(); else pending = fn; };
}
