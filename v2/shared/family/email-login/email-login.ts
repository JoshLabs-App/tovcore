/**
 * 邮箱登录的等待与兄弟 App 借登录（全系列共用，正本在 01AskBible components/shared/）。
 * 等待记录存本机，关窗口、重绘、切去邮箱、整页重载、App 被系统收掉都接着等；
 * 各 App 只提供 poll（问一次服务器）和领到会话后怎么落地，不许在登录窗口里自己写轮询。
 */

const TTL_MS = 10 * 60_000;
const POLL_MS = 2000;

export interface PendingEmailLogin {
  pendingId: string;
  pick: number;
  email: string;
  expiresAt: number;
}

export type EmailLinkPoll<S> =
  | { status: 'ok'; session: S }
  | { status: 'pending' | 'expired' | 'network_error' };

export interface EmailLoginWatch<S> {
  poll: (pendingId: string) => Promise<EmailLinkPoll<S>>;
  onSession: (session: S) => void;
  onExpired?: () => void;
}

export interface EmailLoginWait {
  pending(now?: number): PendingEmailLogin | null;
  save(p: Omit<PendingEmailLogin, 'expiresAt'>): void;
  /** 登进了、换邮箱：不再等，也不算过期 */
  clear(): void;
  /** 挂在页面 / App 级；返回停止函数。再次调用会换掉上一个守望 */
  watch<S>(w: EmailLoginWatch<S>): () => void;
}

export function createEmailLoginWait(storageKey: string): EmailLoginWait {
  // 存储被禁用时至少本页面内还能等
  let memory: PendingEmailLogin | null = null;
  let stopCurrent: () => void = () => {};

  const pending = (now = Date.now()): PendingEmailLogin | null => {
    let p = memory;
    try {
      p ??= JSON.parse(localStorage.getItem(storageKey) || 'null') as PendingEmailLogin | null;
    } catch {
      /* 存储不可用或内容坏了，当作没有 */
    }
    if (p?.pendingId && typeof p.pick === 'number' && p.expiresAt > now) return p;
    if (p) clear();
    return null;
  };

  const save = (p: Omit<PendingEmailLogin, 'expiresAt'>): void => {
    const record = { ...p, expiresAt: Date.now() + TTL_MS };
    memory = null;
    try {
      localStorage.setItem(storageKey, JSON.stringify(record));
    } catch {
      memory = record;
    }
  };

  const clear = (): void => {
    memory = null;
    try {
      localStorage.removeItem(storageKey);
    } catch {
      /* 存储不可用 */
    }
  };

  const watch = <S>(w: EmailLoginWatch<S>): (() => void) => {
    stopCurrent();
    let stopped = false;
    let inflight = false;
    let deadline = Infinity;

    const tick = async (): Promise<void> => {
      // 在后台时不问：领到的会话可能随页面一起被系统收掉
      if (stopped || inflight || document.visibilityState === 'hidden') return;
      const p = pending();
      if (!p) {
        const timedOut = Date.now() >= deadline;
        stop();
        if (timedOut) w.onExpired?.();
        return;
      }
      deadline = p.expiresAt;
      inflight = true;
      const res = await w.poll(p.pendingId).catch((): EmailLinkPoll<S> => ({ status: 'network_error' }));
      inflight = false;
      if (res.status === 'ok') {
        // 等待期间守望被停掉也照样交出去
        clear();
        stop();
        w.onSession(res.session);
      } else if (res.status === 'expired' && pending()?.pendingId === p.pendingId) {
        clear();
        stop();
        w.onExpired?.();
      }
    };

    const onWake = (): void => void tick();
    const timer = window.setInterval(onWake, POLL_MS);
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    function stop(): void {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
    }
    stopCurrent = stop;
    onWake();
    return stop;
  };

  return { pending, save, clear, watch };
}

/** 安卓「用『寻到』登录」：寻到 App 的已验证链接，签好票据后定向交回来（寻到 lib/auth/app-handoff.ts） */
export function askbibleHandoffUrl(app: 'kandao' | 'tingdao' | 'chadao' | 'tovcore'): string {
  return `https://xd.askbible.me/login?handoff=${app}`;
}

/** 回跳路由 `/auth-return[#sso=票据]`：不是这条路由回 null；是但没带票据回 '' */
export function readAuthReturn(route: string): string | null {
  const m = /^#?\/auth-return(?:[?#](.*))?$/.exec(route.trim());
  if (!m) return null;
  const ticket = new URLSearchParams(m[1] || '').get('sso') || '';
  return /^[a-f0-9]{64}$/i.test(ticket) ? ticket.toLowerCase() : '';
}
