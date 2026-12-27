// 分享按钮（D-54）：手机走系统分享面板，电脑 / 不支持时复制链接。用户取消系统分享不算失败。
import { t } from './i18n';
import { toast } from './store';

const touch = () => matchMedia('(pointer: coarse)').matches;

export async function share(url: string, title: string) {
  if (touch() && navigator.share) {
    try { await navigator.share({ title, url }); return; } catch (e: any) { if (e?.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast(t('链接已复制，可以贴给别人', 'Link copied. Paste it anywhere')); }
  catch { prompt(t('复制这个链接：', 'Copy this link:'), url); }
}

/** 页面上所有 [data-share] 按钮：分享 data-share-url（缺省 = 当前页，去掉查询参数） */
export function bindShareButtons(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-share]').forEach((b) => {
    if (b.dataset.bound) return;
    b.dataset.bound = '1';
    b.addEventListener('click', () => share(b.dataset.shareUrl || location.origin + location.pathname, b.dataset.shareTitle || document.title));
  });
}

/** 当前这页的短网址（D-82）：去掉末尾斜杠、utm 之类的跟踪参数和 #；/p/<短码>、/playlist?n=&s= 这类要留的参数照留 */
export function pageUrl() {
  const u = new URL(location.href);
  [...u.searchParams.keys()].filter((k) => /^(utm_|fbclid|gclid)/.test(k)).forEach((k) => u.searchParams.delete(k));
  u.hash = '';
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '');
  return u.href;
}
