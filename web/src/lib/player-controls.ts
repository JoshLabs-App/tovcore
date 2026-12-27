// 播放控件唯一来源（D-519，JOSHUA 2026-12-05「多处共用同一个组件」）：
// 播放 / 暂停键、上一首 · 播放 · 下一首 · 循环 / 随机一排、进度条只在这里画。
// 主播放器（底部条、电台全屏、全屏播放页）、电台页、电视模式、手机遥控页都调用它，
// 只用参数决定外形 class、挂哪些 data- 钩子、显示哪些键。返回 HTML 字符串，
// Astro 里用 set:html，电视页这类运行时拼页面的直接拼进去。
import { ICON_REPEAT, ICON_SHUFFLE } from './icons';

const attr = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** 播放 / 暂停图标：所有地方换图标都调这一个 */
export const playIcon = (playing: boolean) => `<i class="${playing ? 'i-pause' : 'i-play'}" aria-hidden="true"></i>`;

/** 一个键：cls 是外形，hook 是给脚本找的属性（如 `data-pl-toggle` / `data-a="toggle"`） */
export interface Key { cls?: string; hook: string }

const LABEL = {
  toggle: ['播放 / 暂停', 'Play / Pause'],
  prev: ['上一首', 'Previous'],
  next: ['下一首', 'Next'],
  repeat: ['循环', 'Repeat'],
  shuffle: ['随机播放', 'Shuffle'],
} as const;

function key(kind: keyof typeof LABEL, k: Key, inner: string, base: string): string {
  const [zh, en] = LABEL[kind];
  const cls = [base, k.cls].filter(Boolean).join(' ');
  return `<button type="button" class="${attr(cls)}" ${k.hook} aria-label="${zh}" data-i18n="aria-label" data-zh="${zh}" data-en="${en}">${inner}</button>`;
}

export interface TransportOpts {
  /** 所有键共用的外形 class：主播放器 `ib`，电视 `tvx-ic`，遥控页 `btn` */
  base: string;
  play: Key;
  prev?: Key;
  next?: Key;
  /** 循环键：放最前（start）或最后（end） */
  repeat?: Key & { at: 'start' | 'end' };
  shuffle?: Key;
  playing?: boolean;
}

/** 上一首 · 播放 · 下一首（可带循环 / 随机）一排键，不含外层容器 */
export function transportHTML(o: TransportOpts): string {
  const out: string[] = [];
  if (o.repeat?.at === 'start') out.push(key('repeat', o.repeat, ICON_REPEAT, o.base));
  if (o.prev) out.push(key('prev', o.prev, '<i class="i-prev" aria-hidden="true"></i>', o.base));
  out.push(key('toggle', o.play, playIcon(!!o.playing), o.base));
  if (o.next) out.push(key('next', o.next, '<i class="i-next" aria-hidden="true"></i>', o.base));
  if (o.repeat?.at === 'end') out.push(key('repeat', o.repeat, ICON_REPEAT, o.base));
  if (o.shuffle) out.push(key('shuffle', o.shuffle, ICON_SHUFFLE, o.base));
  return out.join('');
}

export type SeekOpts =
  /** 可拖的 range 条，可带下方时间 */
  | { kind: 'range'; cls: string; label?: [string, string]; times?: boolean; time?: boolean }
  /** 细条：只显示 / 点哪跳哪（电台全屏、电视底栏） */
  | { kind: 'bar'; cls: string }
  /** 底部播放条顶边那根（看起来 2px，触摸区 16px，按住拖动） */
  | { kind: 'mini'; cls: string };

export function seekHTML(o: SeekOpts): string {
  if (o.kind === 'bar') return `<div class="${o.cls}"><i></i></div>`;
  if (o.kind === 'mini') {
    return `<div class="${o.cls}" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100" aria-label="进度" data-i18n="aria-label" data-zh="进度" data-en="Progress"><div class="m-bar"><i></i><b></b></div></div>`;
  }
  const [zh, en] = o.label ?? ['进度', 'Progress'];
  return `<div class="${o.cls}">${o.time ? '<output hidden></output>' : ''}<input type="range" min="0" max="1000" step="1" value="0" class="seek" aria-label="${zh}" data-i18n="aria-label" data-zh="${zh}" data-en="${en}" />${
    o.times ? '<div class="f-time small muted"><span class="cur">0:00</span><span class="dur">0:00</span></div>' : ''
  }</div>`;
}
