// 线条图标（跟文字颜色走）。别用 🔀 🔁 这类 emoji：苹果上会画成蓝色方块的系统图标。
const svg = (body: string) =>
  `<svg class="ico" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICON_SHUFFLE = svg('<path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="m15 15 6 6"/><path d="M4 4l5 5"/>');
export const ICON_REPEAT = svg('<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>');
export const ICON_REPEAT_ONE = svg('<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4"/>');
export const ICON_TV = svg('<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8M12 18v3"/>');
export const ICON_PROJECTOR = svg('<rect x="3" y="5" width="18" height="12" rx="2"/><circle cx="12" cy="11" r="2.5"/><path d="M12 17v4M8 21h8"/>');
// 播放 / 暂停 / 下一首 / 上一首（D-290）：样式在 global.css .i-play 等，形状同 App。⏸ ▶ 这类字符苹果 Safari 会画成表情，别再用
export const ICON_PLAY = '<i class="i-play" aria-hidden="true"></i>';
export const ICON_PAUSE = '<i class="i-pause" aria-hidden="true"></i>';
export const ICON_NEXT = '<i class="i-next" aria-hidden="true"></i>';
export const ICON_PREV = '<i class="i-prev" aria-hidden="true"></i>';
// 神学分小标签（同安卓 TheologyPill：紫底「★ 9.2」，不写「神学性」，JOSHUA 2026-10-10）；没评的不出
export const theoPill = (v?: number | null) => (v ? `<span class="tpill"><b aria-hidden="true">★</b>${v.toFixed(1)}</span>` : '');
