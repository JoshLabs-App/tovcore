// 播放时用光谱色表示音乐人的神学光谱（D-376 补 11，JOSHUA「不写标签了，而是光色来表示」）：底部播放条上沿一道光、电台正在放卡片左边光边。
// 位置：有出处的 > 用户票 > 图谱编辑判断；都没有默认中间、用户票加权挪（补 14）。文字只给读屏（title / aria）。
import { spectrumColor, BAND_SCORE, crowdLean } from '../lib/spectrum';
import { tagFix, tagKey } from './tagvote';
import { t } from './i18n';

const NAME: Record<string, [string, string]> = { cha: ['偏灵恩', 'Charismatic'], mid: ['中间', 'Middle'], con: ['偏保守', 'Conservative'] };
let mapP: Promise<Record<string, [string, number, number?]>> | null = null;
const base = (): Promise<Record<string, [string, number, number?]>> => (mapP ??= fetch('/artist-lean.json').then((r) => (r.ok ? r.json() : {})).catch(() => { mapP = null; return {}; }));

/** 这位音乐人的光谱位置和颜色；没有返回 null */
export async function leanOf(artist: string): Promise<{ band: string; color: string; label: string; score: number } | null> {
  if (!artist) return null;
  const [m, fix] = await Promise.all([base(), tagFix().catch(() => null)]);
  const ed = m[artist], v = fix?.one.get(tagKey('artist', artist, 'lean')), vote = v?.value;
  let band: string | undefined, score: number;
  if (ed) {
    band = ed[1] ? ed[0] : vote && NAME[vote] ? vote : ed[0];
    if (!NAME[band]) return null;
    // 编辑给的位置用确切的那一点（Bethel 在最左端）；用户票只有三档，用那一段的中点
    score = band === ed[0] && ed[2] != null ? ed[2] : BAND_SCORE[band];
  } else if (v && (vote === 'cha' || vote === 'con')) {
    const cha = vote === 'cha' ? v.votes : v.total - v.votes;
    ({ band, score } = crowdLean(cha, v.total - cha));
  } else { band = 'mid'; score = 50; }
  return { band, score, color: spectrumColor(score), label: t(`神学光谱：${NAME[band][0]}`, `Theology spectrum: ${NAME[band][1]}`) };
}

/** 给一个元素点上光：设 --lean、加 has-lean；没位置就灭。stale() 为真时不改（换歌了） */
export function glow(el: HTMLElement, artist: string, stale: () => boolean = () => false) {
  leanOf(artist).then((l) => {
    if (stale()) return;
    el.classList.toggle('has-lean', !!l);
    if (l) { el.style.setProperty('--lean', l.color); el.dataset.leanLabel = l.label; } else { el.style.removeProperty('--lean'); delete el.dataset.leanLabel; }
  });
}
