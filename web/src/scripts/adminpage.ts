// 管理员页共用（/admin/*，同安卓「我的」里管理员那几行）：没登录 / 不是管理员只显示一句话；rpc 出错抛给调用方
import { getClient, onAuthChange } from './auth';
import { h } from './i18n';
import { isAdmin } from './admin';

export async function adminRpc<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await (await getClient()).rpc(fn, args);
  if (error) throw error;
  return data as T;
}

/** 登录状态定了再判断是不是管理员；是就调 run */
export function adminGate(box: HTMLElement, signal: AbortSignal, run: () => void) {
  onAuthChange(async () => {
    if (await isAdmin()) run();
    else box.innerHTML = `<p class="muted">${h('只有管理员能看这一页。', 'Admins only.')}</p>`;
  }, signal);
}

export const when = (s?: string | null) => (s ? new Date(s).toLocaleString(document.documentElement.dataset.lang === 'en' ? 'en-US' : 'zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
