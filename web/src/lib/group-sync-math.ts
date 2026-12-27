import type { ExtTrackMap } from './ext-tracks.ts';

export const GROUP_LIVE_API_BASE = 'https://tovcore-sync.joshlabs.app';
export const GROUP_CODE_RE = /^[23456789abcdefghjkmnpqrstuvwxyz]{8}$/;
export const DRIFT_DEADBAND_SEC = 2.0;
export const SEEK_COOLDOWN_MS = 6000;
export const NETWORK_COMPENSATION_SEC = 0.15;
export const SEEK_LEAD_SEC = 0.3;

export interface GroupSongSnapshotItem {
  id: string;
  title: string;
  artist: string;
  vid?: string;
  audioId?: string;
  audioUrl?: string;
  lyr?: string;
}

export interface GroupSongsPayload {
  items: GroupSongSnapshotItem[];
  videos?: Record<string, string>;
  ext?: ExtTrackMap;
}

export interface GroupPlaybackState {
  rev: number;
  trackIdx: number;
  songId: string;
  sourceKind: 'youtube' | 'mp3' | 'none';
  vid: string;
  status: 'playing' | 'paused' | 'ended';
  posSec: number;
  durSec: number;
}

export interface GroupSessionPublicResponse {
  ok: boolean;
  code: string;
  title: string;
  theme: string;
  scripture: string;
  songs: {
    items: GroupSongSnapshotItem[];
    videos: Record<string, string>;
    ext: ExtTrackMap;
  };
  state: GroupPlaybackState | null;
  serverNow: number;
  expiresAt: number;
  error?: string;
}

export interface ParsedLyricLine {
  sec: number;
  text: string;
  trans?: string;
}

export interface ParseGroupLyricsOptions {
  transText?: string;
  plainTransText?: string;
}

/** 从 /g/<code> 或 /group/?c=<code> 提取去歧义 8 位短码 */
export function extractGroupCodeFromUrl(pathname: string, search: string): string {
  const m = /^\/g\/([23456789abcdefghjkmnpqrstuvwxyz]{8})\/?$/i.exec(pathname.trim());
  if (m?.[1]) return m[1].toLowerCase();
  const sp = new URLSearchParams(search || '');
  const c = (sp.get('c') || sp.get('code') || '').trim().toLowerCase();
  return GROUP_CODE_RE.test(c) ? c : '';
}

/** 单调时钟目标播放秒数计算：完全无视组员手机系统时钟 Date.now() 偏差 */
export function computeTargetPos(
  state: GroupPlaybackState,
  elapsedMs: number,
  recvPerfMs: number,
  nowPerfMs: number,
): number {
  if (state.status !== 'playing') {
    return Math.max(0, state.posSec);
  }
  const localDeltaMs = Math.max(0, nowPerfMs - recvPerfMs);
  const raw = state.posSec + (Math.max(0, elapsedMs) + localDeltaMs) / 1000 + NETWORK_COMPENSATION_SEC;
  return state.durSec > 0 ? Math.min(state.durSec, Math.max(0, raw)) : Math.max(0, raw);
}

/** 漂移死区与冷却锁：仅 |localPos - targetPos| > 2.0s 且冷却 >= 6s 且非缓冲态才触发 seek */
export function evaluateMemberDrift(params: {
  localPosSec: number;
  targetPosSec: number;
  lastSeekPerfMs: number;
  nowPerfMs: number;
  isBuffering: boolean;
}): { shouldSeek: boolean; seekToSec: number; driftSec: number } {
  const driftSec = Math.abs(params.localPosSec - params.targetPosSec);
  const cooledDown =
    params.lastSeekPerfMs <= 0 || params.nowPerfMs - params.lastSeekPerfMs >= SEEK_COOLDOWN_MS;
  const shouldSeek = driftSec > DRIFT_DEADBAND_SEC && cooledDown && !params.isBuffering;
  return {
    shouldSeek,
    seekToSec: params.targetPosSec + SEEK_LEAD_SEC,
    driftSec,
  };
}

function parseRawLrcEntries(src: string, fallbackOffsetSec = 0): Array<{ sec: number; text: string }> {
  const offsetMatch = /\[offset:\s*([+-]?\d+)\s*\]/i.exec(src);
  const offsetSec = offsetMatch ? (Number(offsetMatch[1]) || 0) / 1000 : fallbackOffsetSec;
  const tagRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const out: Array<{ sec: number; text: string }> = [];
  for (const ln of String(src || '').replace(/\r\n?/g, '\n').split('\n')) {
    tagRe.lastIndex = 0;
    const matches = [...ln.matchAll(tagRe)];
    if (!matches.length) continue;
    const body = ln.replace(tagRe, '').trim();
    if (!body) continue;
    for (const m of matches) {
      const mins = Number(m[1] || 0);
      const secs = Number(m[2] || 0);
      const frac = m[3] ? Number(m[3].padEnd(3, '0')) / 1000 : 0;
      out.push({ sec: Math.max(0, mins * 60 + secs + frac - offsetSec), text: body });
    }
  }
  out.sort((a, b) => a.sec - b.sec);
  return out;
}

/** 解析 LRC 时间轴或纯文本分段歌词（支持中英双语 LRC 译文合并与纯文本行对齐双语） */
export function parseGroupLyrics(
  rawText: string,
  durSec = 240,
  opts?: ParseGroupLyricsOptions,
): { timed: boolean; lines: ParsedLyricLine[] } {
  const mainOffsetMatch = /\[offset:\s*([+-]?\d+)\s*\]/i.exec(String(rawText || ''));
  const mainOffsetSec = mainOffsetMatch ? (Number(mainOffsetMatch[1]) || 0) / 1000 : 0;
  const rawTimed = parseRawLrcEntries(rawText, 0);

  // Merge adjacent identical-timestamp bilingual lines (e.g. [00:16.88]English \n [00:16.88]中文)
  const mergedMain: ParsedLyricLine[] = [];
  for (const item of rawTimed) {
    const prev = mergedMain[mergedMain.length - 1];
    if (prev && !prev.trans && Math.abs(prev.sec - item.sec) < 0.05 && prev.text !== item.text) {
      prev.trans = item.text;
    } else {
      mergedMain.push({ sec: item.sec, text: item.text });
    }
  }

  if (mergedMain.length >= 2) {
    const transEntries = opts?.transText ? parseRawLrcEntries(opts.transText, mainOffsetSec) : [];
    if (transEntries.length > 0) {
      for (const line of mergedMain) {
        if (line.trans) continue;
        let best: { sec: number; text: string } | undefined;
        let bestDiff = 1.35;
        for (const tr of transEntries) {
          const d = Math.abs(tr.sec - line.sec);
          if (d < bestDiff) {
            bestDiff = d;
            best = tr;
            if (d < 0.02) break;
          }
        }
        if (best && best.text !== line.text) {
          line.trans = best.text;
        }
      }
    }
    return { timed: true, lines: mergedMain };
  }

  const rawLines = String(rawText || '').replace(/\r\n?/g, '\n').split('\n');
  const plain = rawLines.map((x) => x.replace(/\[[^\]]*\]/g, '').trim()).filter(Boolean);
  const plainTrans = opts?.plainTransText
    ? String(opts.plainTransText)
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((x) => x.replace(/\[[^\]]*\]/g, '').trim())
        .filter(Boolean)
    : [];

  let paired: Array<{ text: string; trans?: string }>;
  if (plainTrans.length > 0 && plainTrans.length === plain.length) {
    paired = plain.map((text, i) => ({
      text,
      ...(plainTrans[i] && plainTrans[i] !== text ? { trans: plainTrans[i] } : {}),
    }));
  } else if (
    plainTrans.length === 0 &&
    plain.length >= 2 &&
    plain.length % 2 === 0 &&
    plain.every((ln, idx) => (idx % 2 === 0 ? !/[\u3400-\u9fff]/.test(ln) : /[\u3400-\u9fff]/.test(ln)))
  ) {
    paired = [];
    for (let i = 0; i < plain.length; i += 2) {
      paired.push({ text: plain[i]!, trans: plain[i + 1] });
    }
  } else {
    paired = plain.map((text) => ({ text }));
  }

  const span = Math.max(60, durSec > 0 ? durSec * 0.9 : Math.max(120, paired.length * 6));
  return {
    timed: false,
    lines: paired.map((item, idx) => ({
      sec: paired.length > 1 ? (idx / paired.length) * span : 0,
      text: item.text,
      ...(item.trans ? { trans: item.trans } : {}),
    })),
  };
}

export function findActiveLyricIndex(lines: readonly ParsedLyricLine[], posSec: number): number {
  if (!lines.length) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((lines[mid]?.sec ?? 0) <= posSec + 0.2) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
