// 电台黑框没时间轴时的静态诗句（D-416，同安卓 ui/TimedLyrics.kt excerptOf）：
// 有副歌用第一段副歌，没有用第一段；取前两行做主句、第三行做次句。固定挑法（同一首每次一样），不随机、不轮换；
// 单行太长（超过 18 个字）就少取，挑不出来返回 null → 改显示封面 + 歌名。
// 「词曲：xx」这类署名行先去掉（同 scripts/sections.ts 的 CREDIT），不当诗句。
import { stanzas } from '../scripts/lyrics.ts';

export const EXCERPT_MAX = 18;
const CREDIT = /^\s*(词曲|作词|作曲|词|曲|编曲|lyrics|music|words|written by)\s*(\/\s*\S+\s*)?[:：]/i;
export interface Excerpt { main: string[]; rest: string | null }

export function excerptOf(body: string): Excerpt | null {
  const st = stanzas(body).map((s) => ({ ...s, lines: s.lines.filter((l) => !CREDIT.test(l)) })).filter((s) => s.lines.length);
  const pick = st.find((s) => s.ch) ?? st[0];
  if (!pick) return null;
  const ok: string[] = [];
  for (const l of pick.lines.map((x) => x.trim())) { if ([...l].length > EXCERPT_MAX) break; ok.push(l); }
  if (!ok.length) return null;
  return { main: ok.slice(0, 2), rest: ok[2] ?? null };
}

/** 电台黑框没时间轴时轮着显示的「两行一组」（D-419，同安卓 TimedLyrics.kt excerptOf）：按段落顺序每段两行一组，
 *  重复的组（副歌）只留第一次，署名行去掉；挑不出来返回 null → 改显示封面 + 歌名 */
export function excerptChunks(body: string): string[][] | null {
  const seen = new Set<string>(), out: string[][] = [];
  for (const s of stanzas(body)) {
    const ls = s.lines.map((l) => l.trim()).filter((l) => l && !CREDIT.test(l));
    for (let i = 0; i < ls.length; i += 2) {
      const c = ls.slice(i, i + 2), k = c.join('\n');
      if (!seen.has(k)) { seen.add(k); out.push(c); }
    }
  }
  return out.length ? out : null;
}
