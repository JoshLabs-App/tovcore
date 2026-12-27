// 播放控件唯一来源（D-519，JOSHUA 2026-12-05「多处共用同一个组件」）：
// 播放键、上下首 / 随机 / 循环一排、进度条都只在这里画；桌面底栏、迷你条、
// 手机全屏播放、吸顶小条、沉浸歌词页只传参数（尺寸、显示哪些键、元素 id 前缀）。
import { ICON_PLAY, ICON_PAUSE, ICON_PREV, ICON_NEXT, ICON_SHUFFLE, ICON_REPEAT, ICON_REPEAT_ONE, fmtTime } from './helpers.ts';

export type PlaySize = 'xl' | 'md' | 'mini' | 'plain';

const PLAY_CLASS: Record<PlaySize, string> = {
  xl: 'sp-play-fab-xl',
  md: 'play-circle',
  mini: 'sp-mini-play-btn',
  plain: 'icon-44',
};

export function playButton(playing: boolean, size: PlaySize = 'md', style = ''): string {
  const st = style ? ` style="${style}"` : '';
  return `<button class="${PLAY_CLASS[size]}${size === 'plain' ? ' pc-plain' : ''}"${st} data-act="player-toggle" aria-label="Play or Pause">${playing ? ICON_PAUSE : ICON_PLAY}</button>`;
}

export interface TransportOpts {
  playing: boolean;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one' | string;
  size?: PlaySize;
  /** 两端随机 / 循环键往外贴边（手机全屏播放用） */
  bleed?: boolean;
}

export function transportRow(o: TransportOpts): string {
  const l = o.bleed ? ' style="margin-left:-10px;"' : '';
  const r = o.bleed ? ' style="margin-right:-10px;"' : '';
  return `<button class="sp-ctrl-btn ${o.shuffle ? 'active' : ''}"${l} data-act="toggle-shuffle" aria-label="Shuffle">${ICON_SHUFFLE}</button>
    <button class="icon-44 pc-on-media" data-act="player-prev" aria-label="Previous">${ICON_PREV}</button>
    ${playButton(o.playing, o.size ?? 'md')}
    <button class="icon-44 pc-on-media" data-act="player-next" aria-label="Next">${ICON_NEXT}</button>
    <button class="sp-ctrl-btn ${o.repeat !== 'off' ? 'active' : ''}"${r} data-act="cycle-repeat" aria-label="Repeat">${o.repeat === 'one' ? ICON_REPEAT_ONE : ICON_REPEAT}</button>`;
}

export interface ScrubOpts {
  posSec: number;
  durSec: number;
  sliderId: string;
  posId: string;
  durId: string;
  /** inline：时间在两侧（桌面）；stacked：时间在条下方（手机 / 沉浸页） */
  layout: 'inline' | 'stacked';
  rowStyle?: string;
  timesStyle?: string;
  /** stacked 时夹在两个时间中间的提示文字 */
  hint?: string;
}

export function scrubRow(o: ScrubOpts): string {
  const pct = o.durSec > 0 ? Math.min(100, (o.posSec / o.durSec) * 100) : 0;
  const slider = `<input id="${o.sliderId}" class="scrub-slider" style="--prog-pct:${pct.toFixed(1)}%;" type="range" min="0" max="${Math.max(1, Math.floor(o.durSec || 240))}" value="${Math.floor(o.posSec || 0)}" aria-label="Seek" />`;
  const rs = o.rowStyle ? ` style="${o.rowStyle}"` : '';
  if (o.layout === 'inline') {
    return `<div class="scrub-row"${rs}>
      <span id="${o.posId}" style="font-size:11.5px;color:var(--text-secondary);">${fmtTime(o.posSec)}</span>
      ${slider}
      <span id="${o.durId}" style="font-size:11.5px;color:var(--text-secondary);">${fmtTime(o.durSec)}</span>
    </div>`;
  }
  const ts = o.timesStyle ? ` style="${o.timesStyle}"` : '';
  return `<div class="scrub-row"${rs}>
    ${slider}
    <div class="scrub-times"${ts}>
      <span id="${o.posId}">${fmtTime(o.posSec)}</span>
      ${o.hint ? `<span style="font-size:11px;opacity:0.65;">${o.hint}</span>` : ''}
      <span id="${o.durId}">${fmtTime(o.durSec)}</span>
    </div>
  </div>`;
}

/** 迷你条 / 吸顶条底部那根细进度线 */
export function miniProgress(posSec: number, durSec: number, id: string, trackStyle = '', fillStyle = ''): string {
  const pct = durSec > 0 ? Math.min(100, (posSec / durSec) * 100) : 0;
  return `<div class="sp-mini-progress-track"${trackStyle ? ` style="${trackStyle}"` : ''}><div id="${id}" class="sp-mini-progress" style="width:${pct.toFixed(1)}%;${fillStyle}"></div></div>`;
}
