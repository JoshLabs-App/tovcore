/**
 * 启动时先拉一次，之后
 * 上新曲目（inc_publish 只更新远端 catalog-delta.json，不发热更包）：回前台 / 窗口重新获得焦点时
 * 再拉一次，开着 App 的会话也能看到新歌，不用冷启动（全系标准第 4 节，D-530）。
 * 两次至少间隔 2 分钟；合并幂等，没新歌不重绘。
 */
export function installCatalogDeltaRefresh(refresh: () => Promise<void>, minGapMs = 2 * 60_000): void {
  void refresh();
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  let lastAt = Date.now();
  const onReturn = () => {
    if (document.hidden || Date.now() - lastAt < minGapMs) return;
    lastAt = Date.now();
    void refresh();
  };
  document.addEventListener('visibilitychange', onReturn);
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('focus', onReturn);
  }
}
