import qrcode from 'qrcode-generator';
import {
  TOVCORE_BRAND_SCALES,
  TOVCORE_V2_SANCTUARY_TOKENS,
  TOVCORE_WEB_LIGHT_TOKENS,
} from '../styles/theme-palette.ts';

export const POSTER_WIDTH = 1080;
export const POSTER_HEIGHT = 1440;
export const QR_QUIET_ZONE_MODULES = 4;

export interface GroupPosterInput {
  title: string;
  shareUrl: string;
  songCount: number;
  songTitles: readonly string[];
  theme?: string;
  scripture?: string;
}

export interface GroupQrMatrix {
  url: string;
  moduleCount: number;
  quietZone: number;
  totalModules: number;
  isDark(row: number, col: number): boolean;
}

function sanitizeShareUrlForPoster(rawUrl: string): string {
  const u = new URL(rawUrl, 'https://tovcore.com');
  u.searchParams.delete('hostToken');
  u.searchParams.delete('token');
  u.searchParams.delete('host_token');
  return u.toString();
}

/** 构造纠错等级 M、白底留边 quietZone >= 4 modules 的二维码布尔矩阵（纯函数，Node 单测可直接验证） */
export function buildGroupQrMatrix(rawShareUrl: string): GroupQrMatrix {
  const url = sanitizeShareUrlForPoster(rawShareUrl);
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const moduleCount = qr.getModuleCount();
  const quietZone = QR_QUIET_ZONE_MODULES;
  const totalModules = moduleCount + quietZone * 2;
  return {
    url,
    moduleCount,
    quietZone,
    totalModules,
    isDark(row: number, col: number): boolean {
      if (row < 0 || col < 0 || row >= moduleCount || col >= moduleCount) return false;
      return qr.isDark(row, col);
    },
  };
}

/** 统一复制文案契约：【歌单名（N首）】点链接手机静音同步跟唱：https://tovcore.com/g/<code> */
export function formatGroupCopyText(title: string, songCount: number, rawShareUrl: string): string {
  const cleanTitle = (title || '小组敬拜歌单').trim().slice(0, 60) || '小组敬拜歌单';
  const cleanUrl = sanitizeShareUrlForPoster(rawShareUrl);
  return `【${cleanTitle}（${Math.max(1, songCount)}首）】点链接手机静音同步跟唱：${cleanUrl}`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const chars = [...(text || '').trim()];
  if (!chars.length) return ['小组敬拜歌单'];
  const lines: string[] = [];
  let cur = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    const test = cur + ch;
    if (ctx.measureText(test).width > maxWidth && cur.length > 0) {
      if (lines.length === maxLines - 1) {
        lines.push(cur.slice(0, Math.max(1, cur.length - 1)) + '…');
        return lines;
      }
      lines.push(cur);
      cur = ch;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines);
}

/** 使用 theme-palette.ts 权威令牌离线绘制 1080×1440 Sanctuary 二维码海报 PNG */
export function renderGroupPosterDataUrl(input: GroupPosterInput): string {
  const qrMatrix = buildGroupQrMatrix(input.shareUrl);
  const canvas = document.createElement('canvas');
  canvas.width = POSTER_WIDTH;
  canvas.height = POSTER_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // 1. Deep Sanctuary background gradient (100% theme-palette.ts tokens)
  const bgGrad = ctx.createLinearGradient(0, 0, 0, POSTER_HEIGHT);
  bgGrad.addColorStop(0, TOVCORE_BRAND_SCALES.primary[900]);
  bgGrad.addColorStop(0.52, TOVCORE_V2_SANCTUARY_TOKENS['--mini-player-bg']);
  bgGrad.addColorStop(1, TOVCORE_V2_SANCTUARY_TOKENS['--background']);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

  // Subtle Sanctuary outer frame
  ctx.save();
  ctx.globalAlpha = 0.24;
  ctx.strokeStyle = TOVCORE_BRAND_SCALES.gold[300];
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 44, 44, POSTER_WIDTH - 88, POSTER_HEIGHT - 88, 36);
  ctx.stroke();
  ctx.restore();

  const fontSans = '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", system-ui, sans-serif';
  const cx = POSTER_WIDTH / 2;

  // 2. Top TovCore Sanctuary brand badge
  ctx.textAlign = 'center';
  ctx.fillStyle = TOVCORE_BRAND_SCALES.gold[300];
  ctx.font = `600 28px ${fontSans}`;
  ctx.fillText('✝  唱到 · 小组同屏敬拜', cx, 118);

  // 3. Playlist title (up to 2 lines)
  ctx.fillStyle = TOVCORE_V2_SANCTUARY_TOKENS['--text-primary'];
  ctx.font = `800 58px ${fontSans}`;
  const titleLines = wrapTextLines(ctx, input.title || '小组敬拜歌单', 880, 2);
  let y = 206;
  for (const ln of titleLines) {
    ctx.fillText(ln, cx, y);
    y += 72;
  }

  // 4. Subtitle pill: 共 N 首 · 组长发声 · 手机静音同屏
  const subText = `共 ${Math.max(1, input.songCount)} 首 · 组长发声 · 手机静音同屏`;
  ctx.font = `600 30px ${fontSans}`;
  const subW = Math.min(900, ctx.measureText(subText).width + 68);
  ctx.save();
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = TOVCORE_BRAND_SCALES.secondary[700];
  drawRoundedRect(ctx, cx - subW / 2, y - 34, subW, 56, 28);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = TOVCORE_BRAND_SCALES.gold[200];
  ctx.fillText(subText, cx, y + 4);
  y += 58;

  const metaLine = [input.theme, input.scripture].map((x) => (x || '').trim()).filter(Boolean).join(' · ');
  if (metaLine) {
    ctx.fillStyle = TOVCORE_V2_SANCTUARY_TOKENS['--theology-text'];
    ctx.font = `500 26px ${fontSans}`;
    ctx.fillText(wrapTextLines(ctx, metaLine, 860, 1)[0] || '', cx, y + 6);
    y += 44;
  }

  // 5. Up to 5 song titles card
  const previewSongs = input.songTitles.slice(0, 5);
  const extraCount = Math.max(0, input.songCount - previewSongs.length);
  const rowCount = previewSongs.length + (extraCount > 0 ? 1 : 0);
  const rowStep = rowCount >= 5 ? 46 : 52;
  const listCardH = Math.max(120, rowCount * rowStep + 40);
  const listX = 96;
  const listW = POSTER_WIDTH - 192;

  ctx.save();
  ctx.globalAlpha = 0.56;
  ctx.fillStyle = TOVCORE_V2_SANCTUARY_TOKENS['--surface-elevated'];
  drawRoundedRect(ctx, listX, y, listW, listCardH, 24);
  ctx.fill();
  ctx.restore();

  ctx.textAlign = 'left';
  let rowY = y + 46;
  for (let i = 0; i < previewSongs.length; i++) {
    const idxStr = String(i + 1).padStart(2, '0');
    ctx.fillStyle = TOVCORE_BRAND_SCALES.gold[300];
    ctx.font = `700 25px ${fontSans}`;
    ctx.fillText(idxStr, listX + 34, rowY);

    ctx.fillStyle = TOVCORE_V2_SANCTUARY_TOKENS['--text-primary'];
    ctx.font = `500 27px ${fontSans}`;
    const cleanSong = wrapTextLines(ctx, previewSongs[i] || '', listW - 120, 1)[0] || '';
    ctx.fillText(cleanSong, listX + 86, rowY);
    rowY += rowStep;
  }
  if (extraCount > 0) {
    ctx.fillStyle = TOVCORE_V2_SANCTUARY_TOKENS['--text-secondary'];
    ctx.font = `500 24px ${fontSans}`;
    ctx.fillText(`… 及另外 ${extraCount} 首敬拜诗歌`, listX + 86, rowY);
  }

  // 6. High-contrast pure white QR card (quiet zone >= 4 modules, crisp integer cell size)
  const qrCardSize = y + listCardH > 730 ? 444 : 468;
  const qrX = Math.round((POSTER_WIDTH - qrCardSize) / 2);
  const qrY = Math.max(y + listCardH + 30, POSTER_HEIGHT - qrCardSize - 210);

  ctx.fillStyle = TOVCORE_WEB_LIGHT_TOKENS['--surface'];
  drawRoundedRect(ctx, qrX, qrY, qrCardSize, qrCardSize, 28);
  ctx.fill();

  const cellPx = Math.max(6, Math.floor((qrCardSize - 24) / qrMatrix.totalModules));
  const drawnSize = cellPx * qrMatrix.totalModules;
  const offsetX = qrX + Math.floor((qrCardSize - drawnSize) / 2);
  const offsetY = qrY + Math.floor((qrCardSize - drawnSize) / 2);

  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = TOVCORE_WEB_LIGHT_TOKENS['--surface'];
  ctx.fillRect(offsetX, offsetY, drawnSize, drawnSize);

  ctx.fillStyle = TOVCORE_BRAND_SCALES.primary[900];
  for (let r = 0; r < qrMatrix.moduleCount; r++) {
    for (let c = 0; c < qrMatrix.moduleCount; c++) {
      if (qrMatrix.isDark(r, c)) {
        ctx.fillRect(
          offsetX + (c + qrMatrix.quietZone) * cellPx,
          offsetY + (r + qrMatrix.quietZone) * cellPx,
          cellPx,
          cellPx,
        );
      }
    }
  }

  // 7. Bottom call-to-action & clean short URL (never prints hostToken)
  ctx.textAlign = 'center';
  const footerTop = qrY + qrCardSize + 54;
  ctx.fillStyle = TOVCORE_BRAND_SCALES.gold[200];
  ctx.font = `700 34px ${fontSans}`;
  ctx.fillText('微信扫码 / 长按识别 · 静音同步跟唱', cx, footerTop);

  const shortDisplay = qrMatrix.url.replace(/^https?:\/\//i, '');
  ctx.fillStyle = TOVCORE_V2_SANCTUARY_TOKENS['--text-secondary'];
  ctx.font = `500 25px ${fontSans}`;
  ctx.fillText(`${shortDisplay}  ·  无需下载登录`, cx, footerTop + 46);

  return canvas.toDataURL('image/png');
}

/** 将 data:image/png;base64,... 转为 File 供 navigator.share({ files }) 或触发 PNG 下载兜底 */
export function dataUrlToPngFile(dataUrl: string, fileName = 'tovcore-group-poster.png'): File | null {
  try {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    const bin = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], fileName, { type: 'image/png' });
  } catch {
    return null;
  }
}

export function triggerPosterDownload(dataUrl: string, title: string): void {
  const safeName = (title || '小组敬拜歌单').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 32) || 'tovcore-group';
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `${safeName}-同屏二维码.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
