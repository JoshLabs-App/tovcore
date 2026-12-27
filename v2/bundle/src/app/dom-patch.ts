/** 局部 DOM 更新辅助（仅刷新 Toast 或开关弹层容器，避免整树重建） */
import type { TovCoreSpotifyV2 } from '../app.ts';

function patchSlotHtml(
  app: TovCoreSpotifyV2,
  root: HTMLElement,
  selector: string,
  html: string,
): boolean {
  const slot = root.querySelector<HTMLElement>(selector);
  if (!slot) return false;
  slot.innerHTML = html;
  app.bindActionsIn(slot);
  return true;
}

export function patchToastSlots(app: TovCoreSpotifyV2): boolean {
  const root = typeof document !== 'undefined' ? document.getElementById('app') : null;
  if (!root) return false;
  const ok1 = patchSlotHtml(app, root, '#sp-toast-slot', app.renderInlineToastHtml());
  const ok2 = patchSlotHtml(app, root, '#sp-toast-floating-slot', app.renderFloatingToastHtml());
  if (!ok1 || !ok2) {
    app.render();
    return false;
  }
  return true;
}

export function patchOverlaysSlot(app: TovCoreSpotifyV2): boolean {
  const root = typeof document !== 'undefined' ? document.getElementById('app') : null;
  if (!root) return false;
  const ok = patchSlotHtml(app, root, '#sp-overlays-slot', app.renderOverlaysHtml());
  if (!ok) {
    app.render();
    return false;
  }
  return true;
}
