/**
 * 歌词投屏的键盘操作：← / PageUp 上一页，→ / 空格 / PageDown 下一页，Esc 退出。
 * 接投影的电脑、翻页笔（翻页笔发的就是 PageUp / PageDown）都靠它；只在投屏开着时响应，不抢输入框的按键。
 */
export function installProjectorKeys(app: { projectorOpen: boolean; stepProjector: (delta: number) => void; render: () => void }): void {
  const h = {
    isOpen: () => app.projectorOpen,
    step: (d: number) => app.stepProjector(d),
    close: () => {
      app.projectorOpen = false;
      app.render();
    },
  };
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!h.isOpen() || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    switch (e.key) {
      case 'ArrowRight':
      case 'PageDown':
      case ' ':
        e.preventDefault();
        h.step(1);
        break;
      case 'ArrowLeft':
      case 'PageUp':
        e.preventDefault();
        h.step(-1);
        break;
      case 'Escape':
        e.preventDefault();
        h.close();
        break;
    }
  });
}
