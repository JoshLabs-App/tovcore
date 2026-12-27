// 带时间轴歌词（D-411 数据，D-414 显示，同安卓 data/Lrc.kt）：线上表 tovcore_lyrics_timed 里的 LRC 原文。
// 一行可以挂几个时间（副歌重复），拆开后按时间排；[ar:] [ti:] 这类标签跳过，[offset:+500] 整体挪（正数 = 歌词提前）；
// 只有时间没有字的行留成空行（间奏），开头连着的空行去掉。
export interface LrcLine { ms: number; text: string; tr?: string }
/** youtube / trans：YouTube 上传者字幕做的那行（D-421，lang = en-yt）对应的视频号和中文翻译 LRC */
export interface LrcRow { lang: string; lrc: string; zanmei_id: string; youtube?: string; trans?: string }

const TIME = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
const OFFSET = /\[offset:\s*([+-]?\d+)\s*\]/i;

export function parseLrc(lrc: string): LrcLine[] {
  const offset = Number(OFFSET.exec(lrc)?.[1] ?? 0) || 0;
  const out: LrcLine[] = [];
  for (const raw of lrc.split(/\r?\n/)) {
    let rest = raw.trim();
    const times: number[] = [];
    for (let m = TIME.exec(rest); m; m = TIME.exec(rest)) {
      const f = m[3] ?? '';
      times.push(Number(m[1]) * 60_000 + Number(m[2]) * 1000 + (f ? Number(f.padEnd(3, '0')) : 0));
      rest = rest.slice(m[0].length).trimStart();
    }
    const text = rest.trim();
    for (const ms of times) out.push({ ms: Math.max(0, ms - offset), text });
  }
  out.sort((a, b) => a.ms - b.ms || Number(!a.text) - Number(!b.text));
  let i = 0;
  while (i < out.length && !out[i].text) i++;
  return out.slice(i);
}

/** 放到 ms 时该亮哪一行；还没到第一行 = -1 */
export function lrcIndexAt(lines: LrcLine[], ms: number): number {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].ms <= ms) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** 只要和正在放的 mp3 同编号的（时间轴是按那段 mp3 做的），再挑界面语言那份 */
export function pickLrc(rows: LrcRow[], audioId: string, uiLang: string): LrcRow | null {
  const base = (l: string) => l.split('-')[0];
  return rows.filter((r) => audioId && !r.youtube && String(r.zanmei_id) === audioId && r.lrc.trim())
    .sort((a, b) => Number(base(a.lang) !== base(uiLang)) - Number(base(b.lang) !== base(uiLang)))[0] ?? null;
}

/** 该亮哪一行（D-415）：到了间奏空行，焦点停在上一句有字的行，gap = 进入间奏多久（毫秒，不在间奏 = 0）；还没到第一行 idx = -1 */
export function lrcFocus(lines: LrcLine[], ms: number): { idx: number; gap: number } {
  const i = lrcIndexAt(lines, ms);
  if (i < 0 || lines[i].text) return { idx: i, gap: 0 };
  let j = i;
  while (j >= 0 && !lines[j].text) j--;
  return { idx: j, gap: ms - lines[j + 1].ms };   // 从这段间奏第一个空行算起
}

/** 放 YouTube 时（D-421，同安卓 Lrc.forVideo）：时间轴按这个视频做的那行；英文 + 同时间点的中文翻译（tr） */
export function lrcForVideo(rows: LrcRow[], video: string): LrcLine[] {
  const r = rows.find((x) => video && x.youtube === video && x.lrc.trim());
  return r ? lrcLines(r) : [];
}

/** 一行 LRC + 同时间点的中文翻译（D-476 补，同安卓 Lrc.lines）：trans 的时间戳照抄 lrc，lrc 的 [offset] 也套给它；mp3 那行（爱赞美英文）也有 */
export function lrcLines(r: LrcRow): LrcLine[] {
  const off = OFFSET.exec(r.lrc)?.[0] ?? '';
  const tr = new Map(r.trans ? parseLrc(off + '\n' + r.trans).filter((l) => l.text).map((l) => [l.ms, l.text]) : []);
  return parseLrc(r.lrc).map((l) => (l.text && tr.has(l.ms) ? { ...l, tr: tr.get(l.ms) } : l));
}

/** 没时间轴时电视按段显示（D-430，同安卓 Lrc.chunkAt）：整首两行一组平均摊到歌长上，放到 ms 时显示第几组；不知道歌长每组 8 秒，放完停在最后一组 */
export function chunkAt(chunks: number, durMs: number, ms: number): number {
  if (chunks <= 0) return -1;
  const each = durMs > 0 && isFinite(durMs) ? Math.max(1, Math.floor(durMs / chunks)) : 8000;
  return Math.min(chunks - 1, Math.floor(Math.max(0, ms) / each));
}
