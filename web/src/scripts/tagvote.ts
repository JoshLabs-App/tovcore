// 「风格 · 声音」投票纠正（D-306，照 iOS TagVote.swift；音乐人卡另有「神学光谱」kind = lean，D-376 补 9）：每人对一首歌 / 一个音乐人的风格、声音各一票，再点一次自己选的 = 撤票；
// 声音全站共享，票多的算、打平不算，一票就生效（rpc tovcore_tag_overrides）。
// 风格可勾 1–3 个（D-319，value 存逗号分隔）：一个风格被勾的人数 > 投票人数一半才算（rpc tovcore_tag_overrides_multi）。
// 一首歌的风格 = 这首的票 > 音乐人的票 > AI 打的 > 音乐人多数风格；声音 = 这首的票 > 音乐人的票。
// 卡片外壳由 lib/ssr/tag-vote.ts 画（歌曲页、音乐人页），播放页 / 电台页从歌曲页取。
import { getClient, getUser, onAuthChange } from './auth';
import { toast } from './store';
import { t } from './i18n';
import { nearView } from './page';
import { voteTotals, rpcAll } from './vote-totals';
import { crowdLean } from '../lib/spectrum';

export type TagFix = { value: string; votes: number; total: number };
/** 风格多选（D-319）：过半的风格（按勾的人数从多到少）+ 投票人数 */
export type StyleFix = { values: string[]; voters: number };
export type TagFixes = { one: Map<string, TagFix>; multi: Map<string, StyleFix> };
export const tagKey = (tk: string, target: string, kind: string) => `${tk}|${target}|${kind}`;
let cache: { at: number; p: Promise<TagFixes> } | null = null;
/** 纠正结果：one = 声音等单选（票多不打平），multi = 风格（D-319，每个风格勾的人 > 投票人数一半）。force = 刚投完票。平时 10 分钟内只拉一次 */
export function tagFix(force = false): Promise<TagFixes> {
  if (!force && cache && Date.now() - cache.at < 600_000) return cache.p;
  const p = (async () => {
    // 平时读边缘缓存的汇总（O-257）；刚投完票（force）或取不到时直接调库函数
    // 两种都取全：数据库一次只回 1000 行，原来后面的票没生效
    const all = force ? null : await voteTotals();
    const k = ['target_kind', 'target', 'kind'];
    const [ta, tb] = all ? [all.tag, all.multi] : await Promise.all([rpcAll('tovcore_tag_overrides', k), rpcAll('tovcore_tag_overrides_multi', k)]);
    const a = { data: ta }, b = { data: tb };
    const one = new Map((a.data as { target_kind: string; target: string; kind: string; value: string; votes: number; total: number }[])
      .filter((r) => r.kind !== 'style')
      .map((r) => [tagKey(r.target_kind, r.target, r.kind), { value: r.value, votes: Number(r.votes), total: Number(r.total) }]));
    const multi = new Map((b.data as { target_kind: string; target: string; kind: string; vals: string[]; voters: number }[])
      .filter((r) => r.vals?.length)
      .map((r) => [tagKey(r.target_kind, r.target, r.kind), { values: r.vals, voters: Number(r.voters) }]));
    return { one, multi };
  })();
  cache = { at: Date.now(), p };
  p.catch(() => { cache = null; });
  return p;
}
/** 推荐池用：这首歌纠正后的声音等单选（没票返回 undefined，用池里原来的） */
export const fixedTag = (fix: TagFixes, id: string, artist: string, kind: string) =>
  fix.one.get(tagKey('song', id, kind))?.value ?? fix.one.get(tagKey('artist', artist, kind))?.value;
/** 推荐池用：这首歌纠正后的风格（D-319 多个；没票返回 undefined） */
export const fixedStyles = (fix: TagFixes, id: string, artist: string) =>
  fix.multi.get(tagKey('song', id, 'style'))?.values ?? fix.multi.get(tagKey('artist', artist, 'style'))?.values;

/** 页面里的每张「风格 · 声音」卡 */
export function startTagVote(root: ParentNode, signal?: AbortSignal) {
  root.querySelectorAll<HTMLElement>('[data-tv-target]').forEach((card) => one(card, signal));
}

function one(card: HTMLElement, signal?: AbortSignal) {
  const target = card.dataset.tvTarget!, tk = card.dataset.tvTk!, artist = card.dataset.tvArtist ?? '', auto = card.dataset.tvAuto ?? '', src = card.dataset.tvSrc ?? '';
  const tip = card.querySelector<HTMLElement>('.tv-tip')!, tipText = tip.textContent;
  const btns = [...card.querySelectorAll<HTMLButtonElement>('[data-tv-kind]')];
  // 显示名取那颗按钮的字（跟着界面语言：按钮里中英文各一个 span）
  const nameOf = (kind: string, v: string) => {
    const b = btns.find((x) => x.dataset.tvKind === kind && x.dataset.tvV === v);
    return b ? t(b.querySelector('.i-zh')?.textContent ?? b.textContent ?? '', b.querySelector('.i-en')?.textContent ?? b.textContent ?? '').trim() : '';
  };
  let mine: Record<string, string> = {};
  /** 我在这一组勾的（风格是逗号分隔的多个） */
  const picked = (kind: string) => (mine[kind] ?? '').split(',').filter(Boolean);
  const paint = (fix?: TagFixes) => {
    const say = (kind: string, vals: string[], how: string) => {
      const name = vals.map((v) => nameOf(kind, v)).filter(Boolean).join(t('、', ', '));
      card.querySelector<HTMLElement>(`[data-tv-st="${kind}"]`)!.textContent = !name ? t('还没人标，你来标第一票', 'Not tagged yet — cast the first vote') : `${name} · ${how}`;  // 来源说法统一（D-382）
    };
    // 风格（D-319 多个）：这首的票 > 音乐人的票 > 起步值（AI / 音乐人多数，逗号分隔）
    const ownS = fix?.multi.get(tagKey(tk, target, 'style')), viaS = tk === 'song' ? fix?.multi.get(tagKey('artist', artist, 'style')) : undefined;
    say('style', ownS?.values ?? viaS?.values ?? auto.split(',').filter(Boolean),
      ownS ? t(`大家标注 · ${ownS.voters} 人`, `community · ${ownS.voters} voters`) : viaS ? t('跟音乐人', 'from the artist')
        : src === 'rev' ? t('有人改过资料', 'edited by a user') : t('自动分 · 等大家核对', 'auto-sorted · awaiting review'));
    const own = fix?.one.get(tagKey(tk, target, 'sound')), viaArtist = tk === 'song' ? fix?.one.get(tagKey('artist', artist, 'sound')) : undefined;
    const v = own?.value ?? viaArtist?.value;
    say('sound', v ? [v] : [], own ? t(`大家标注 · ${own.votes}/${own.total} 票`, `community · ${own.votes}/${own.total} votes`) : t('跟音乐人', 'from the artist'));
    // 焦点（D-429，只有歌曲卡有）：这首的票 > 本机模型标的（推荐池里有）
    if (card.querySelector('[data-tv-st="focus"]')) {
      const fv = fix?.one.get(tagKey(tk, target, 'focus'));
      if (fv) say('focus', [fv.value], t(`大家标注 · ${fv.votes}/${fv.total} 票`, `community · ${fv.votes}/${fv.total} votes`));
      else void import('./reco').then((m) => m.loadPool().then(() => { const a = m.poolSong(target)?.focus; say('focus', a ? [a] : [], t('自动分 · 等大家核对', 'auto-sorted · awaiting review')); })).catch(() => say('focus', [], ''));
    }
    // 视频（纯歌词 / 现场 / MV，只有歌曲卡有）：只看这首的票
    const form = tk === 'song' ? fix?.multi.get(tagKey(tk, target, 'form')) : undefined;   // 可多选（含和弦谱）
    if (card.querySelector('[data-tv-st="form"]')) say('form', form?.values ?? [], form ? t(`大家标注 · ${form.voters} 人`, `community · ${form.voters} voters`) : '');
    // 神学光谱（D-376 补 9，只有音乐人卡有）：有出处的编辑位置优先；没有就看大家的票，再没有就是编辑判断
    const leanBox = card.querySelector<HTMLElement>('[data-tv-lean]');
    if (leanBox) {
      const LN: Record<string, [string, string]> = { cha: ['偏灵恩', 'Charismatic'], mid: ['中间', 'Middle'], con: ['偏保守', 'Conservative'] };
      const ed = leanBox.dataset.tvLean ?? '', how = leanBox.dataset.tvLeanHow ?? '', lv = fix?.one.get(tagKey('artist', target, 'lean'));
      const votes = lv && LN[lv.value] ? t(`大家标 ${LN[lv.value][0]} ${lv.votes}/${lv.total} 票`, `users: ${LN[lv.value][1]} ${lv.votes}/${lv.total}`) : '';
      const name = (k: string) => t(LN[k][0], LN[k][1]);
      card.querySelector<HTMLElement>('[data-tv-st="lean"]')!.textContent =
        how === 'src' && LN[ed] ? `${name(ed)} · ${t('有出处', 'sourced')}${votes ? ` · ${votes}` : ''}`
          : lv && LN[lv.value] ? `${name(how === 'judge' ? lv.value : crowdLean(lv.value === 'cha' ? lv.votes : lv.total - lv.votes, lv.value === 'cha' ? lv.total - lv.votes : lv.votes).band)} · ${t(`大家标注 · ${lv.votes}/${lv.total} 票`, `community · ${lv.votes}/${lv.total} votes`)}`
          : how === 'judge' && LN[ed] ? `${name(ed)} · ${t('编辑判断', 'editor’s judgement')}` : t('中间 · 默认，等大家标', 'Middle · default, awaiting votes'); // 没位置默认中间、票加权（补 14）
    }
    btns.forEach((b) => b.setAttribute('aria-pressed', String(picked(b.dataset.tvKind!).includes(b.dataset.tvV!))));
  };
  const load = async (force = false) => {
    try {
      const fix = await tagFix(force);
      const u = getUser();
      mine = {};
      if (u) {
        const sb = await getClient();
        const { data } = await sb.from('tovcore_tag_votes').select('kind,value').eq('target_kind', tk).eq('target', target).eq('user_id', u.id);
        for (const r of (data ?? []) as { kind: string; value: string }[]) mine[r.kind] = r.value;
      }
      paint(fix);
    } catch (e) { console.warn('[tagvote] 读取失败', e); paint(); }
  };
  const lazy = nearView(card, signal); // O-257：滚到附近才拉，爬虫不拉
  paint();
  lazy(load);
  onAuthChange(() => lazy(load), signal);
  btns.forEach((b) => b.addEventListener('click', async () => {
    const u = getUser();
    if (!u) { toast(t('先登录，才能打标', 'Sign in to tag')); document.getElementById('auth-btn')?.click(); return; }
    const kind = b.dataset.tvKind!, k = b.dataset.tvV!, had = mine[kind] ?? '';
    // 声音单选（再点撤票）；风格多选最多 3 个、视频类型多选不限，全取消 = 撤票（D-319）
    let v = had === k ? '' : k;
    if (kind === 'form') {   // 视频类型多选不限
      const p = picked(kind);
      v = (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]).join(',');
    }
    if (kind === 'style') {
      const p = picked(kind);
      if (p.includes(k)) p.splice(p.indexOf(k), 1); else if (p.length < 3) p.push(k); else { toast(t('风格最多选 3 个', 'Pick up to 3 styles')); return; }
      v = p.join(',');
    }
    btns.forEach((x) => (x.disabled = true));
    try {
      const sb = await getClient();
      const q = sb.from('tovcore_tag_votes');
      const own = (x: ReturnType<typeof q.delete>) => x.eq('target_kind', tk).eq('target', target).eq('kind', kind).eq('user_id', u.id);
      const { error } = !v ? await own(q.delete()) // 再点一下 / 全取消 = 撤票
        : had ? await q.update({ value: v }).eq('target_kind', tk).eq('target', target).eq('kind', kind).eq('user_id', u.id)
        : await q.insert({ target_kind: tk, target, kind, value: v });
      if (error) throw error;
      tip.textContent = tipText;
      await load(true);
    } catch (e) {
      console.warn('[tagvote] 保存失败', e);
      tip.textContent = t('没保存成功，稍后再试', 'Couldn’t save, try again later');
    } finally { btns.forEach((x) => (x.disabled = false)); }
  }, { signal }));
}
