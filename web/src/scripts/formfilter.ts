// 列表「筛选」里的「视频」一组（D-383：纯歌词 / 现场 / MV）。票在浏览器里拉（tag_votes kind = form，只看这首的票），
// 拉到后给每行写 data-fm，有人标过才在「筛选」面板里加这一组；点了写 .slw[data-fmf]，CSS 藏别的行，点击处理同年代 / 风格（layouts/Base.astro）。
import { tagFix, tagKey } from './tagvote';
import { t } from './i18n';

const FORMS = [{ code: 'lyric', zh: '纯歌词', en: 'Lyric video' }, { code: 'live', zh: '现场', en: 'Live' }, { code: 'mv', zh: 'MV', en: 'Music video' }, { code: 'still', zh: '静图', en: 'Still image' }, { code: 'chord', zh: '和弦谱', en: 'Chord chart' }];

export async function applyFormFilter(root: ParentNode = document) {
  const lists = [...root.querySelectorAll<HTMLElement>('.slw')].filter((w) => w.querySelector('.slf > li'));
  if (!lists.length) return;
  let fix: Awaited<ReturnType<typeof tagFix>>;
  try { fix = await tagFix(); } catch (e) { console.warn('[form] 读取失败', e); return; }
  for (const w of lists) {
    const rows = [...w.querySelectorAll<HTMLElement>('.slf > li')];
    for (const li of rows) {
      const id = li.querySelector<HTMLAnchorElement>('a.row')?.getAttribute('href')?.match(/^\/song\/([^/]+)/)?.[1];
      const v = id ? fix.multi.get(tagKey('song', decodeURIComponent(id), 'form'))?.values : undefined; // 可多选（和弦谱等），空格分隔，CSS 用 ~= 匹配
      if (v?.length) li.dataset.fm = v.join(' '); else delete li.dataset.fm;
    }
    w.querySelector('[data-lf-form]')?.remove();
    const on = FORMS.map((x) => ({ ...x, n: rows.filter((li) => (li.dataset.fm ?? '').split(' ').includes(x.code)).length })).filter((x) => x.n);
    if (!on.length) continue;
    let panel = w.querySelector<HTMLElement>('details.lf .lf-p');
    if (!panel) {   // 这张列表没有年代 / 风格可筛：补一个「筛选」
      w.querySelector('.slf')!.insertAdjacentHTML('beforebegin', `<details class="lf"><summary class="btn btn--ghost sm">${t('筛选', 'Filter')}</summary><div class="lf-p"></div></details>`
        + '<button type="button" class="lf-clear btn sm" data-lf-clear hidden></button>');
      panel = w.querySelector<HTMLElement>('details.lf .lf-p')!;
    }
    const cur = w.dataset.fmf ?? '';
    panel.insertAdjacentHTML('beforeend', `<div data-lf-form><p class="lf-h small muted">${t('视频', 'Video')}</p><div class="srcf small" role="group">`
      + `<button type="button" data-lf-btn="fmf" data-v="" aria-pressed="${!cur}">${t('全部', 'All')}</button>`
      + on.map((x) => `<button type="button" data-lf-btn="fmf" data-v="${x.code}" aria-pressed="${cur === x.code}" data-zh="${x.zh}" data-en="${x.en}">${t(x.zh, x.en)} ${x.n}</button>`).join('')
      + '</div></div>');
  }
}
