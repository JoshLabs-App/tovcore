// RadioScreen 的胶囊首数（从 RadioScreen.astro 原样拆出；只依赖 page）
import { t } from '../../scripts/i18n';
import * as P from '../../scripts/player';
import { timedOk } from '../../scripts/reco';
import { radioFilterAllows, radioFilterWithTheo, RF_THEO_STEPS, theoOk, Engine, type RecoSong } from '../../lib/reco';

export function makePaintChipCounts(page: HTMLElement) {
  return function paintChipCounts(r: ReturnType<typeof P.radio>, pool: RecoSong[]) {
    // 低分那份（约 1MB）只在选了 6 分以上 / 不限时才拉（reco.ts / player.ts，D-465 分开拉）；首数开着也不为它拉，没拉之前「6 分以上 / 不限」两颗按已有的歌数，会偏少
    const lane = r.lane, f = r.filter, LANGS = ['en', 'zh', 'yue', 'ja', 'ko'];
    const inF = pool.filter((s) => radioFilterAllows(f, s));
    // 滚动歌词开着时电台池是「先筛有时间轴的、再分快慢」（D-468，同安卓），各标签首数也在它里面数
    const timedBase = Engine.inLane(inF.filter((s) => timedOk(s.id, f)), lane), base = f.timed ? timedBase : Engine.inLane(inF, lane);
    const cnt = (xs: RecoSong[], key: (s: RecoSong) => string | undefined) => { const m: Record<string, number> = {}; for (const s of xs) { const k = key(s); if (k) m[k] = (m[k] ?? 0) + 1; } return m; };
    const laneLang = Engine.inLane(pool.filter((s) => radioFilterAllows({ ...f, sources: ['youtube', 'audio'] }, s)), lane);
    const anyTheo = Engine.inLane(pool.filter((s) => radioFilterAllows(radioFilterWithTheo(f, 0), s)), lane);
    const n: Record<string, Record<string, number>> = {
      lane: cnt(inF, (s) => s.tempo),
      sources: { youtube: laneLang.filter((s) => s.hasYoutube).length, audio: laneLang.filter((s) => s.hasMp3).length },
      langs: cnt(Engine.inLane(pool.filter((s) => radioFilterAllows({ ...f, langs: LANGS }, s)), lane), (s) => (LANGS.includes(s.lang) ? s.lang : 'zh')),
      lean: cnt(base, (s) => s.lean || 'none'), focus: cnt(base, (s) => s.focus),
      theo: Object.fromEntries(RF_THEO_STEPS.map((v) => [String(v), anyTheo.filter((s) => theoOk(s, v)).length])),
      timed: { '': timedBase.length },
    };
    page.querySelectorAll<HTMLElement>('.rd-chips[data-k="lane"] [data-lane], .rd-chips[data-k="sources"] [data-v], .rd-chips[data-k="langs"] [data-v], .rd-chips[data-k="lean"] [data-v], .rd-chips[data-k="focus"] [data-v], .rd-chips[data-k="theo"] [data-v], [data-rd-timed]').forEach((b) => {
      const k = b.closest<HTMLElement>('.rd-chips')!.dataset.k!, v = b.dataset.lane ?? b.dataset.v ?? '';
      if (P.pickOn() && !P.guestName()) return;
      const s = document.createElement('span'); s.className = 'rd-n2'; s.textContent = ` ${n[k]?.[v] ?? 0}`; b.append(s);
    });
    // 没标快慢的歌（O-273，同安卓）：两个都选时电台也放，只选一边时不放；单列在快慢后面，慢 + 快 + 未分 = 总数，不能点
    const untag = inF.filter((s) => !s.tempo).length;
    if (untag) { const u = document.createElement('span'); u.className = 'rd-n2 rd-untag'; u.textContent = t(`未分快慢 ${untag}`, `No tempo set ${untag}`); page.querySelector('.rd-chips[data-k="lane"]')!.append(u); }
  };
}
