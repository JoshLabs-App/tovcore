import type { TovHostAction, TovHostRequestMap } from '../../shared/protocol.ts';

export type InvokeBridgeFn = <A extends TovHostAction>(
  action: A,
  payload: TovHostRequestMap[A],
) => Promise<unknown>;

export class BootHealthReporter {
  private healthyReported = false;
  private failedReported = false;
  private readonly isNative: () => boolean;
  private readonly invoke: InvokeBridgeFn;

  constructor(isNative: () => boolean, invoke: InvokeBridgeFn) {
    this.isNative = isNative;
    this.invoke = invoke;
  }

  bindEarlyFailureGuard(): void {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const isBenignRejection = (text: string): boolean =>
      /AbortError|Failed to fetch|Load failed|NetworkError|IPC timeout|offline|network/i.test(text);

    window.addEventListener('error', (ev) => {
      if (this.healthyReported || !this.isNative()) return;
      const errEv = ev as ErrorEvent;
      if (!errEv.error && !errEv.message) return;
      const msg = errEv.message || String(errEv.error || 'window_error');
      this.reportFailed(`error:${msg}`);
    });
    window.addEventListener('unhandledrejection', (ev) => {
      if (this.healthyReported || !this.isNative()) return;
      const reason = (ev as PromiseRejectionEvent)?.reason;
      const text = reason instanceof Error ? `${reason.name}:${reason.message}` : String(reason || '');
      if (!text || isBenignRejection(text)) return;
      this.reportFailed(`rejection:${text}`);
    });
  }

  confirmDomHealthy(): void {
    if (this.healthyReported || this.failedReported || !this.isNative()) return;
    const isHidden = typeof document !== 'undefined' && document.hidden;
    const schedule =
      !isHidden && typeof requestAnimationFrame === 'function'
        ? (cb: () => void) => requestAnimationFrame(() => cb())
        : (cb: () => void) => setTimeout(cb, isHidden ? 50 : 0);
    schedule(() => {
      if (this.healthyReported || this.failedReported) return;
      if (typeof document !== 'undefined') {
        const root = document.getElementById('app');
        const textLen = (root?.textContent || '').trim().length;
        if (!root || root.children.length === 0 || textLen <= 20) {
          this.reportFailed(`empty_dom:children=${root?.children.length ?? -1},len=${textLen}`);
          return;
        }
      }
      this.healthyReported = true;
      void this.invoke('pack.bootHealthy', {}).catch(() => {});
    });
  }

  reportFailed(reason: string): void {
    if (this.healthyReported || this.failedReported || !this.isNative()) return;
    this.failedReported = true;
    void this.invoke('pack.bootFailed', { reason: String(reason || 'boot_failed').slice(0, 200) }).catch(() => {});
  }
}

export async function handleExtraWebFallback(action: string, payload: unknown): Promise<unknown> {
  switch (action) {
    case 'system.copyText': {
      const text = String((payload as { text?: string } | undefined)?.text ?? '');
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        }
      } catch {}
      return { ok: true };
    }
    case 'system.openExternal': {
      const rawUrl = String((payload as { url?: string } | undefined)?.url ?? '');
      if (/^https?:\/\//i.test(rawUrl) && typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(rawUrl, '_blank', 'noopener,noreferrer');
      }
      return { ok: true };
    }
    case 'system.keepAwake':
    case 'system.haptic':
    case 'host.ytConfig':
    case 'host.setDataMirrors':
    case 'pack.setBases':
      return { ok: true };
    default:
      return null;
  }
}
