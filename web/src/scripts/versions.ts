// 演唱版本（D-356，照 iOS VersionVote.swift）：同一首歌各家唱的，每人每首选一个「我喜欢的版本」（表 tovcore_version_votes），
// 默认放哪个 = 自己选的 > 大家选得最多的（rpc tovcore_version_tops）> 主条。
// ① 歌曲页「演唱版本」卡（ssr/song-render.ts 画外壳）：排序、♡ 人数、「默认」标记，上面「播放」键换成默认版本；
// ② 播放器（player.ts）进队列时 applyVersion：这首默认放别人唱的版本时，换成那个版本的音源（u = mp3 / v = 视频）和音乐人。
import { getClient, getUser, onAuthChange } from './auth';
import { toast } from './store';
import { t } from './i18n';
import { nearView } from './page';
import { voteTotals, rpcAll } from './vote-totals';
import { audioId, ensureAudioMap, youtubeOf } from './audio-client';

type Pref = { v: string; a: string };
const KEY = 'tovcore:my-versions';
let mine: Record<string, Pref> = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } })();
let tops: Record<string, Pref & { n: number }> = {};
let topsAt = 0;
let mineUser: string | null | undefined;
const saveMine = () => { try { localStorage.setItem(KEY, JSON.stringify(mine)); } catch { /* 隐私模式 */ } };

/** 拉大家的选择 + 自己的选择；force = 刚选完。平时 10 分钟内只拉一次 */
export async function loadVersions(force = false) {
  await ensureAudioMap().catch(() => {});
  const u = getUser();
  if (!force && Date.now() - topsAt < 600_000 && mineUser === (u?.id ?? null)) return;
  const sb = await getClient();
  // 平时读边缘缓存的汇总（O-257）；刚选完（force）或取不到时直接调库函数
  const data = (force ? null : (await voteTotals())?.tops) ?? await rpcAll('tovcore_version_tops', ['song_id']);
  if (data) tops = Object.fromEntries((data as { song_id: string; version: string; artist: string; n: number }[]).map((r) => [r.song_id, { v: r.version, a: r.artist, n: Number(r.n) }]));
  topsAt = Date.now();
  if (u) {
    const { data: rows } = await sb.from('tovcore_version_votes').select('song_id,version,artist').eq('user_id', u.id);
    if (rows) { mine = Object.fromEntries((rows as { song_id: string; version: string; artist: string }[]).map((r) => [r.song_id, { v: r.version, a: r.artist }])); saveMine(); }
  }
  mineUser = u?.id ?? null;
}
// 登录状态变了不用 force：换了账号 mineUser 对不上自然重拉；force 会绕过汇总缓存直接调库函数（O-257）
if (typeof window !== 'undefined') { loadVersions().catch(() => {}); onAuthChange(() => { loadVersions().catch(() => {}); }); }

const playableId = (id: string) => !!audioId(id) || !!youtubeOf(id);
/** 这首默认放的版本（null = 主条） */
export const preferred = (songId: string): Pref | null => {
  for (const p of [mine[songId], tops[songId]]) if (p && p.v !== songId && playableId(p.v)) return p;
  return null;
};

type T = { id: string; a: string; u?: string; v?: string; x?: 1 };
/** 进队列前：没点名版本（x）、没指定音源（u / v）的，换成默认版本的音源 */
export function applyVersion<X extends T>(tr: X): X {
  if (tr.x || tr.u || tr.v) return tr;
  const p = preferred(tr.id);
  if (!p) return tr;
  const z = audioId(p.v), y = youtubeOf(p.v);
  if (z) return { ...tr, a: p.a || tr.a, u: `https://play.izanm.org/song/p/${z}.mp3` };
  if (y) return { ...tr, a: p.a || tr.a, v: y.id };
  return tr;
}

/** 歌曲页「演唱版本」卡 */
export function startVersions(page: HTMLElement, signal?: AbortSignal) {
  const card = page.querySelector<HTMLElement>('[data-versions]');
  if (!card) return;
  const song = card.dataset.versions!;
  const ul = card.querySelector('ul')!;
  const rows = [...ul.querySelectorAll<HTMLLIElement>('li[data-ver]')];
  // 主条那一行点名放主条，不被默认版本换掉
  const mainBtn = rows.find((li) => li.dataset.ver === song)?.querySelector<HTMLButtonElement>('[data-play]');
  if (mainBtn) mainBtn.dataset.track = JSON.stringify({ ...JSON.parse(mainBtn.dataset.track!), x: 1 });
  const topPlay = page.querySelector<HTMLButtonElement>('.lacts [data-play]');
  const topTrack = topPlay?.dataset.track;
  let counts: Record<string, number> = {};
  let busy = false;
  const paint = () => {
    const my = mine[song]?.v;
    const def = preferred(song)?.v ?? song;
    rows.sort((a, b) => Number(b.dataset.ver === def) - Number(a.dataset.ver === def) || (counts[b.dataset.ver!] ?? 0) - (counts[a.dataset.ver!] ?? 0) || Number(a.dataset.i) - Number(b.dataset.i));
    rows.forEach((li) => {
      ul.append(li);
      const v = li.dataset.ver!, on = v === my;
      const d = li.querySelector<HTMLElement>('.vdef')!;
      d.hidden = v !== def;
      d.textContent = on ? t('默认 · 你喜欢的', 'Default · your pick') : t('默认', 'Default');
      const b = li.querySelector<HTMLButtonElement>('[data-vlike]')!;
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('on', on);
      b.firstChild!.textContent = on ? '♥' : '♡';
      b.querySelector('.vn')!.textContent = counts[v] ? ` ${counts[v]}` : '';
    });
    // 上面的「播放」放默认版本
    const dt = rows.find((li) => li.dataset.ver === def)?.querySelector<HTMLButtonElement>('[data-play]')?.dataset.track;
    if (topPlay && topTrack) topPlay.dataset.track = def === song ? topTrack : dt ?? topTrack;
  };
  const load = async (force = false) => {
    try {
      await loadVersions(force);
      const sb = await getClient();
      const { data } = await sb.rpc('tovcore_version_counts', { p_song_id: song });
      counts = Object.fromEntries(((data ?? []) as { version: string; n: number }[]).map((r) => [r.version, Number(r.n)]));
    } catch (e) { console.warn('[versions] 读取失败', e); }
    paint();
  };
  const lazy = nearView(card, signal); // O-257：滚到附近才拉，爬虫不拉
  paint();
  lazy(load);
  onAuthChange(() => lazy(load), signal);
  card.addEventListener('click', async (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-vlike]');
    if (!b || busy) return;
    const u = getUser();
    if (!u) { toast(t('先登录，才能选喜欢的版本', 'Sign in to pick your favorite version')); document.getElementById('auth-btn')?.click(); return; }
    const li = b.closest<HTMLLIElement>('li')!, v = li.dataset.ver!, undo = mine[song]?.v === v;
    busy = true;
    try {
      const sb = await getClient();
      const { error } = undo
        ? await sb.from('tovcore_version_votes').delete().eq('song_id', song).eq('user_id', u.id)
        : await sb.from('tovcore_version_votes').upsert({ song_id: song, version: v, artist: li.dataset.artist ?? '' }, { onConflict: 'song_id,user_id' });
      if (error) throw error;
      if (undo) delete mine[song]; else mine[song] = { v, a: li.dataset.artist ?? '' };
      saveMine();
      toast(undo ? t('已取消，默认放大家选得最多的版本', 'Removed. The most-picked version plays by default') : t('以后默认放这个版本', 'This version will play by default'));
      await load(true);
    } catch (e) { console.warn('[versions] 保存失败', e); toast(t('没保存成功，稍后再试', 'Couldn’t save, try again later')); }
    busy = false;
  }, { signal });
}
