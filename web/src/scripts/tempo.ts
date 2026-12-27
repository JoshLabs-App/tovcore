// 快歌 / 慢歌投票纠正（D-222，照 iOS TempoVote.swift）：每人每首一票，再点一次自己选的 = 撤票；
// 有人投过且有胜负就按票（rpc tovcore_tempo_overrides），覆盖 D-221 按歌词用途自动分的结果。
// 歌曲页「节奏」卡（ssr/song-render.ts 画外壳）+ 音乐人页列表（ssr/list-render.ts 的 data-tp / data-hi）都用这里。
import { getClient, getUser, onAuthChange } from './auth';
import { toast } from './store';
import { t } from './i18n';
import { nearView } from './page';
import { voteTotals, rpcAll } from './vote-totals';

type Fix = { tempo: 'f' | 's'; fast: number; slow: number };
let cache: { at: number; p: Promise<Map<string, Fix>> } | null = null;
/** 纠正结果；force = 刚投完票。平时 10 分钟内只拉一次 */
export function tempoFix(force = false): Promise<Map<string, Fix>> {
  if (!force && cache && Date.now() - cache.at < 600_000) return cache.p;
  const p = (async () => {
    // 平时读边缘缓存的汇总（O-257）；刚投完票（force）或取不到时直接调库函数
    const data = (force ? null : (await voteTotals())?.tempo) ?? await rpcAll('tovcore_tempo_overrides', ['song_id']);
    return new Map((data as { song_id: string; tempo: 'f' | 's'; fast: number; slow: number }[]).map((r) => [r.song_id, { tempo: r.tempo, fast: Number(r.fast), slow: Number(r.slow) }]));
  })();
  cache = { at: Date.now(), p };
  p.catch(() => { cache = null; });
  return p;
}

/** 列表（D-239 每个列表都有）：把投票纠正盖到每行的 data-tp 上，按钮里的首数跟着改 */
export async function applyTempoFix(root: ParentNode = document) {
  const bars = [...root.querySelectorAll<HTMLElement>('.tpf')];
  if (!bars.length) return;
  let fix: Map<string, Fix>;
  try { fix = await tempoFix(); } catch (e) { console.warn('[tempo] 读取失败', e); return; }
  for (const bar of bars) {
    const w = bar.closest('.slw');
    if (!w) continue;
    const rows = [...w.querySelectorAll<HTMLElement>('.slf > li')];
    for (const li of rows) {
      const id = li.querySelector<HTMLAnchorElement>('a.row')?.getAttribute('href')?.match(/^\/song\/([^/]+)/)?.[1];
      const f = id ? fix.get(decodeURIComponent(id)) : undefined;
      if (f) li.dataset.tp = f.tempo;
    }
    for (const k of ['f', 's'] as const) {
      const n = rows.filter((li) => li.dataset.tp === k).length;
      bar.querySelectorAll(`[data-tpf-btn="${k}"] span, [data-tpf-btn="${k}"]:not(:has(span))`).forEach((el) => { el.textContent = el.textContent!.replace(/\d+$/, String(n)); });
    }
  }
}

/** 歌曲页「节奏」卡 */
export function startTempoVote(page: HTMLElement, signal?: AbortSignal) {
  const card = page.querySelector<HTMLElement>('[data-tempo-song]');
  if (!card) return;
  const id = card.dataset.tempoSong!, auto = card.dataset.auto as 'f' | 's' | '';
  const st = card.querySelector<HTMLElement>('.tempo-st')!, tip = card.querySelector<HTMLElement>('.tempo-tip')!;
  const btns = [...card.querySelectorAll<HTMLButtonElement>('[data-tempo-vote]')];
  let mine: 'f' | 's' | '' = '';
  const paint = (f?: Fix) => {
    const rev = card.dataset.rev === '1';   // 有人直接改过（D-303 / D-310）：以修订为准，票只记着
    const now = rev ? auto : f?.tempo ?? auto;
    const name = now === 'f' ? t('偏快歌', 'fast') : now === 's' ? t('偏慢歌', 'slow') : '';
    st.textContent = rev && name ? t(`${name} · 有人直接改过（见修改历史）`, `${name} · edited directly (see edit history)`) : f && name ? t(`${name} · 大家标注 · 偏慢 ${f.slow} 票 / 偏快 ${f.fast} 票`, `${name} · community · ${f.slow} slow / ${f.fast} fast votes`)
      : name ? t(`${name} · 自动分 · 等大家核对`, `${name} · auto-sorted · awaiting review`) : t('还没人标，你来标第一票', 'Not tagged yet — cast the first vote');  // 来源说法统一（D-382）
    btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tempoVote === mine)));
  };
  const load = async (force = false) => {
    try {
      const fix = await tempoFix(force);
      const u = getUser();
      mine = '';
      if (u) {
        const sb = await getClient();
        const { data } = await sb.from('tovcore_tempo_votes').select('tempo').eq('song_id', id).eq('user_id', u.id).maybeSingle();
        mine = (data?.tempo as 'f' | 's' | undefined) ?? '';
      }
      paint(fix.get(id));
    } catch (e) { console.warn('[tempo] 读取失败', e); paint(); }
  };
  const lazy = nearView(card, signal); // O-257：滚到附近才拉，爬虫不拉
  paint();
  lazy(load);
  onAuthChange(() => lazy(load), signal);
  btns.forEach((b) => b.addEventListener('click', async () => {
    const u = getUser();
    if (!u) { toast(t('先登录，才能标偏快 / 偏慢', 'Sign in to vote on tempo')); document.getElementById('auth-btn')?.click(); return; }
    const v = b.dataset.tempoVote as 'f' | 's';
    btns.forEach((x) => (x.disabled = true));
    try {
      const sb = await getClient();
      const q = sb.from('tovcore_tempo_votes');
      const { error } = mine === v ? await q.delete().eq('song_id', id).eq('user_id', u.id) // 再点一下 = 撤票
        : mine ? await q.update({ tempo: v }).eq('song_id', id).eq('user_id', u.id)
        : await q.insert({ song_id: id, tempo: v });
      if (error) throw error;
      tip.textContent = t('听了觉得不对就点一下，票多的算数', 'Sounds wrong? Tap to vote — the majority wins');
      await load(true);
    } catch (e) {
      console.warn('[tempo] 保存失败', e);
      tip.textContent = t('没保存成功，稍后再试', 'Couldn’t save, try again later');
    } finally { btns.forEach((x) => (x.disabled = false)); }
  }, { signal }));
}
