/** app.ts 拆分：模块级图标、工具函数与类型（纯搬移）。 */
import { svgDataUri } from '../../../shared/covers.ts';


export type CenterRoute = 'home' | 'search' | 'library' | 'curated' | 'context' | 'artist' | 'account';
export type RightMode = 'review' | 'queue';
export type UiLang = 'zh' | 'en';
export type HomeChip = 'all' | 'zh' | 'en' | 'bible';
export type LibChip = 'playlists' | 'artists';

export interface ParsedLrcLine {
  sec: number;
  text: string;
  trans?: string;
}

// ============================================================================
// Pure Crisp Spotify-Proportion Vector Icons (Zero System Emoji / Font Drift)
// ============================================================================
export const ICON_PLAY = `<svg class="tc-ico-play" width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7.05 3.606l13.49 7.788a.7.7 0 0 1 0 1.212L7.05 20.394A.7.7 0 0 1 6 19.788V4.212a.7.7 0 0 1 1.05-.606z"/></svg>`;
export const ICON_PAUSE = `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5.7 3a.7.7 0 0 0-.7.7v16.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V3.7a.7.7 0 0 0-.7-.7H5.7zm10 0a.7.7 0 0 0-.7.7v16.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V3.7a.7.7 0 0 0-.7-.7h-2.6z"/></svg>`;
export const ICON_PREV = `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 4h2.5v16H5V4zm4.2 8L19 4.5v15L9.2 12z"/></svg>`;
export const ICON_NEXT = `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.5 4H19v16h-2.5V4zM5 19.5v-15L14.8 12 5 19.5z"/></svg>`;
export const ICON_SHUFFLE = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>`;
export const ICON_REPEAT = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`;
export const ICON_REPEAT_ONE = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4"/></svg>`;
export const ICON_DOTS = `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5.5" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="12" cy="18.5" r="1.75"/></svg>`;
export const ICON_CLOSE_X = `<svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>`;
export const ICON_BACK = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>`;
export const ICON_CHEVRON_DOWN = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`;
export const ICON_QUEUE = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="14" y2="18"/></svg>`;
export const ICON_PLUS = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="4.5" x2="12" y2="19.5"/><line x1="4.5" y1="12" x2="19.5" y2="12"/></svg>`;
export const ICON_DEVICE_SPEAKER = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 18H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v1"/><rect x="11" y="9" width="9" height="12" rx="1.8"/><circle cx="15.5" cy="17" r="1.8"/><circle cx="15.5" cy="12.3" r="0.7" fill="currentColor"/></svg>`;
export const ICON_SHARE_NODES = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><line x1="8.2" y1="13.3" x2="15.8" y2="17.7"/><line x1="15.8" y1="6.3" x2="8.2" y2="10.7"/></svg>`;
export const ICON_PIN = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" style="vertical-align:-2px;margin-right:3px;" aria-hidden="true"><path d="M16 3l5 5-2 2-1.5-.5L13 14v4l-2 2-3.5-3.5L3 21l-1-1 4.5-4.5L3 12l2-2h4l4.5-4.5L13 4l3-1z"/></svg>`;
export const ICON_GRID_TOGGLE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>`;
export const ICON_CAMERA_FINDER = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`;
export const ICON_CAST = ICON_DEVICE_SPEAKER;
export const ICON_VIDEO_SET = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><polygon points="10 9 15 12 10 15 10 9" fill="currentColor" stroke="none"/></svg>`;

export function svgHome(active: boolean): string {
  return active
    ? `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.71 2.29a1 1 0 0 0-1.42 0l-9 9A1 1 0 0 0 3 13h1v7a1 1 0 0 0 1 1h5v-6h4v6h5a1 1 0 0 0 1-1v-7h1a1 1 0 0 0 .71-1.71l-9-9z"/></svg>`
    : `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1v-9.5z"/></svg>`;
}

export function svgSearch(active: boolean): string {
  return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${active ? '2.8' : '2'}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.2" y2="16.2"/></svg>`;
}

export function svgLibrary(active: boolean): string {
  return active
    ? `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="4" width="3.2" height="16" rx="1"/><rect x="8.5" y="4" width="3.2" height="16" rx="1"/><path d="M14.5 4.4l5.8 14.8a1 1 0 0 1-.56 1.3l-1.3.5a1 1 0 0 1-1.3-.56L11.34 5.64a1 1 0 0 1 .56-1.3l1.3-.5a1 1 0 0 1 1.3.56z"/></svg>`
    : `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="4.5" y1="4.5" x2="4.5" y2="19.5"/><line x1="9.5" y1="4.5" x2="9.5" y2="19.5"/><line x1="14.2" y1="5" x2="19.5" y2="19.2"/></svg>`;
}

export function svgCuratedTab(active: boolean): string {
  return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="3" fill="${active ? '#FFFFFF' : '#B3B3B3'}"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2" stroke="${active ? '#FFFFFF' : '#B3B3B3'}" stroke-width="${active ? '2.2' : '1.85'}" stroke-linecap="round"/><circle cx="19" cy="4.5" r="2.6" fill="#8B5CF6" stroke="#000000" stroke-width="1"/></svg>`;
}

export const ICON_STAR_FILL = `<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>`;
export const ICON_BOOKMARK_FILL = `<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17 3H7c-1.1 0-1.99.9-1.99 2L5 21l7-3 7 3V5c0-1.1-.9-2-2-2z"/></svg>`;
export const ICON_PLAYLIST_ADD = `<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M14 10H3v2h11v-2zm0-4H3v2h11V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM3 16h7v-2H3v2z"/></svg>`;
export const ICON_PLAYLIST_CHECK = `<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 10h11v2H3v-2zm0-4h11v2H3V6zm0 8h7v2H3v-2zm17.59-2.07l-4.25 4.24-2.12-2.12-1.41 1.41L16.34 19 22 13.34l-1.41-1.41z"/></svg>`;
export const ICON_DND_ON = `<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm5 11H7v-2h10v2z"/></svg>`;
export const ICON_CHAT_BUBBLE_FILL = `<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg>`;
export const ICON_MORE_HORIZ_FILL = `<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg>`;
export const ICON_BEDTIME_FILL = `<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.34 2.02C6.59 1.82 2 6.42 2 12c0 5.52 4.48 10 10 10 3.71 0 6.93-2.02 8.66-5.02-7.51-.25-12.09-8.43-8.32-14.96z"/></svg>`;
export const ICON_ASPECT_RATIO_FILL = `<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 12h-2v3h-3v2h5v-5zM7 9h3V7H5v5h2V9zm14-6H3c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16.01H3V4.99h18v14.02z"/></svg>`;
export const ICON_SQUARE_FILL = `<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 3h18v18H3z"/></svg>`;
export const ICON_REPEAT_FILL = `<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/></svg>`;
export const ICON_REPEAT_ONE_FILL = `<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z"/></svg>`;
export const ICON_BLOCK_SONG = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`;
export const ICON_ARROW_DOWN_SOFT = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="18 13 12 19 6 13"/></svg>`;
export const ICON_MOON_TIMER = `<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>`;
export const ICON_SLIDERS = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="9" cy="6" r="2.2" fill="#161620"/><circle cx="15" cy="12" r="2.2" fill="#161620"/><circle cx="10" cy="18" r="2.2" fill="#161620"/></svg>`;

export function svgSaveState(saved: boolean, size = 24): string {
  return saved
    ? `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10.5" fill="#8B5CF6"/><polyline points="7.5 12.3 10.6 15.4 16.6 9.2" stroke="#FFFFFF" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`
    : `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`;
}

// Spotify's Iconic Liked-Songs Diagonal Purple-Lavender Heart Tile
export const LIKED_SONGS_URI = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#450AF5"/><stop offset="1" stop-color="#B794F4"/></linearGradient></defs><rect width="200" height="200" fill="url(#lg)"/><path d="M100 144s-44-26.8-44-56.5C56 71.2 68.8 59 84 59c9.1 0 16 4.8 16 4.8s6.9-4.8 16-4.8c15.2 0 28 12.2 28 28.5C144 117.2 100 144 100 144z" fill="#FFFFFF"/></svg>`,
);

export function esc(s: string | number | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function fmtTime(secRaw: number): string {
  const s = Math.max(0, Math.floor(secRaw || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function parseLrc(lrcRaw: string, transRaw?: string | null): ParsedLrcLine[] {
  const offMatch = lrcRaw.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  const offsetSec = offMatch ? Number(offMatch[1]) / 1000 : 0;

  const parseMap = (txt: string) => {
    const out: Array<{ sec: number; text: string }> = [];
    for (const line of txt.split(/\r?\n/)) {
      const tags = [...line.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
      if (tags.length === 0) continue;
      const text = line.replace(/\[[^\]]*\]/g, '').trim();
      if (!text || /^(专辑|歌手|作词|作曲|编曲)\s*[:：]/.test(text)) continue;
      for (const m of tags) {
        const minPart = Number(m[1] || '0');
        const secPart = Number(String(m[2] || '0').replace(':', '.'));
        const sec = Math.max(0, minPart * 60 + secPart - offsetSec);
        out.push({ sec, text });
      }
    }
    out.sort((a, b) => a.sec - b.sec);
    return out;
  };
  const main = parseMap(lrcRaw);
  if (!transRaw) return main;
  const trans = parseMap(transRaw);
  return main.map((item) => {
    const near = trans.find((t) => Math.abs(t.sec - item.sec) < 1.35);
    return near ? { ...item, trans: near.text } : item;
  });
}

export const TILE_COLORS = [
  '#6C4BD4',
  '#1E3264',
  '#8D67AB',
  '#148A08',
  '#B02897',
  '#27856A',
  '#E8115B',
  '#477D95',
  '#BA5D07',
  '#503750',
];
