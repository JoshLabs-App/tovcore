// 播放器 / 电台正在放：这首的语言小标签，点开下拉直接改（D-352，同 iOS SongLangMenu / 安卓 SongLangChip）。
// 走维基式修改（D-303，rpc tovcore_revise），改了马上生效、留版本；没登录先登录。
// 语言从 /search-index.json 取：r[6] = 分组（zh / en），r[7] = 韩文 / 日文才有的确切语言。
import { t } from './i18n';
import { getClient, getUser } from './auth';
import { songIndex, toast } from './store';
import { LANGS } from '../lib/revisions';

const label = (k: string) => { const l = LANGS.find((x) => x[0] === k); return l ? t(l[1], l[2]) : k; };
// 这次打开页面里改过的（网站是构建时盖修订，改完要等下次部署才进索引）
const fixed = new Map<string, string>();

async function langOf(id: string): Promise<string | undefined> {
  if (fixed.has(id)) return fixed.get(id);
  const r = (await songIndex().catch(() => null))?.get(id) as unknown[] | undefined;
  return r ? String(r[7] || r[6] || 'zh') : undefined;
}

const ERR: Record<string, [string, string]> = {
  rate_limited_day: ['今天的修改次数已用完', 'You’ve used up today’s edits'], rate_limited_hour: ['这一小时的修改次数已用完，稍后再试', 'Hourly edit limit reached, try again later'],
  banned: ['你的账号已被停止修改资料', 'Your account can no longer edit'], not_signed_in: ['请先登录', 'Please sign in first'],
};
const errText = (m: string) => { const k = Object.keys(ERR).find((x) => m.startsWith(x)); return k ? t(ERR[k][0], ERR[k][1]) : m; };

/** 把 el 变成语言标签；每次换歌调 paint(id)（id 空 = 藏起来） */
export function mountLangChip(el: HTMLElement, signal?: AbortSignal) {
  el.classList.add('slang');
  el.innerHTML = `<button type="button" class="slang-b" aria-haspopup="menu" aria-expanded="false"></button><span class="slang-m card" role="menu" hidden></span>`;
  const b = el.querySelector<HTMLButtonElement>('.slang-b')!, m = el.querySelector<HTMLElement>('.slang-m')!;
  let id = '', cur = '';
  const close = () => { m.hidden = true; b.setAttribute('aria-expanded', 'false'); };
  const draw = () => {
    b.innerHTML = `${label(cur)}<span aria-hidden="true"> ▾</span>`;
    b.setAttribute('aria-label', t(`语言：${label(cur)}，点一下改`, `Language: ${label(cur)}. Tap to correct`));
    m.innerHTML = `<span class="small muted slang-h">${t('这首的语言', 'Song language')}</span>` +
      LANGS.map(([k, zh, en]) => `<button type="button" role="menuitemradio" aria-checked="${k === cur}" data-k="${k}">${t(zh, en)}${k === cur ? ' ✓' : ''}</button>`).join('');
  };
  b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); m.hidden = !m.hidden; b.setAttribute('aria-expanded', String(!m.hidden)); });
  document.addEventListener('click', (e) => { if (!el.contains(e.target as Node)) close(); }, { signal });
  m.addEventListener('click', async (e) => {
    const k = (e.target as HTMLElement).closest<HTMLElement>('[data-k]')?.dataset.k;
    e.stopPropagation();
    if (!k) return;
    close();
    if (k === cur || !id) return;
    if (!getUser()) { toast(t('先登录，才能改语言', 'Sign in to correct the language')); document.getElementById('auth-btn')?.click(); return; }
    const songId = id, prev = cur;
    b.disabled = true;
    const { error } = await getClient().then((c) => c.rpc('tovcore_revise', {
      p_items: [{ k: 'song', t: songId, f: 'lang', v: k, p: prev }], p_reason: t('播放时改语言', 'Change language while playing'),
    }));
    b.disabled = false;
    if (error) { toast(errText(error.message)); return; }
    fixed.set(songId, k);
    if (id === songId) { cur = k; draw(); }
    toast(t(`已改成${label(k)}，谢谢纠正`, `Changed to ${label(k)}. Thanks!`));
  });
  return {
    async paint(next: string | undefined) {
      id = next ?? '';
      if (!id) { el.hidden = true; return; }
      const l = await langOf(id);
      if (id !== next) return;
      el.hidden = !l;
      if (l) { cur = l; draw(); }
    },
  };
}
