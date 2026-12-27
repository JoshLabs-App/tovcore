// 字体 / 粗细 / 大小切换（D-189 / D-191）：选择写到目标元素的 data-font / data-weight / data-size，CSS 按它换；记在本机
export type Fmt = Record<string, string>; // font / weight / size，投屏还有 theme
export const SIZES = ['s', 'm', 'l', 'xl'];

export function bindFmt(bar: HTMLElement, target: HTMLElement, key: string, def: Fmt, signal: AbortSignal, onApply?: () => void) {
  let fmt: Fmt = { ...def };
  try { fmt = { ...def, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch {}
  const apply = () => {
    for (const k of Object.keys(fmt)) target.dataset[k] = fmt[k];
    bar.querySelectorAll<HTMLElement>('.grp').forEach((g) =>
      g.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === fmt[g.dataset.k!]))));
    onApply?.(); // 投屏自动风格（D-284）在这之后盖上本首歌的背景
  };
  const set = (k: string, v: string) => { fmt[k] = v; try { localStorage.setItem(key, JSON.stringify(fmt)); } catch {} apply(); };
  apply();
  bar.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-v]');
    const g = b?.closest<HTMLElement>('.grp');
    if (b && g) set(g.dataset.k!, b.dataset.v!);
  }, { signal });
  /** 放大 / 缩小一档（投屏时键盘 + -） */
  const step = (d: number) => set('size', SIZES[Math.max(0, Math.min(SIZES.length - 1, SIZES.indexOf(fmt.size) + d))]);
  return { step, set, get: () => fmt };
}
