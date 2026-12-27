// 点赞人数（D-40）：页面上 .mbtn[data-mark="liked"] 按钮后面显示「N」。
// 人数只算登录用户（rpc tovcore_reaction_counts，没登录也能读）；没登录点的赞只存本机，不计入，第一次点时提示一句。
import { getClient, getUser, onAuthChange } from './auth';
import { toast } from './store';
import { t } from './i18n';

// D-109：人少时不展示行为数字，先关掉（人数和「登录后才计入人数」的提示都不出）；O-66 定了什么时候开，改成 true
const SHOW_COUNTS = false;

export function startLikeCounts(signal?: AbortSignal) {
  if (!SHOW_COUNTS) return;
  const btns = [...document.querySelectorAll<HTMLButtonElement>('.mbtn[data-mark="liked"]')];
  if (!btns.length) return;
  const ids = [...new Set(btns.map((b) => b.dataset.id!))];
  const label = (b: HTMLButtonElement) =>
    b.querySelector<HTMLElement>('.mc') ?? b.appendChild(Object.assign(document.createElement('span'), { className: 'mc' }));

  async function load() {
    try {
      const sb = await getClient();
      const { data, error } = await sb.rpc('tovcore_reaction_counts', { p_song_ids: ids });
      if (error) throw error;
      const n = new Map<string, number>();
      for (const r of data as { song_id: string; kind: string; n: number }[]) if (r.kind === 'like') n.set(r.song_id, Number(r.n));
      btns.forEach((b) => {
        const v = n.get(b.dataset.id!) ?? 0;
        label(b).textContent = v ? String(v) : '';
      });
    } catch (e) {
      console.warn('[counts] 读取失败', e);
    }
  }

  // 登录后点赞要等推上数据库再重读，攒一下
  let timer: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener('tovcore:store', () => { clearTimeout(timer); timer = setTimeout(load, 1500); }, { signal });

  let told = false;
  btns.forEach((b) => b.addEventListener('click', () => {
    if (getUser() || told) return;
    told = true;
    setTimeout(() => toast(t('登录后点赞才计入人数', 'Sign in for your like to count')), 2300); // 等页面自己的提示先过去
  }));

  onAuthChange(() => load(), signal);
}
