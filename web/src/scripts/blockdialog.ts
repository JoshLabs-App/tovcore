// 「屏蔽…」弹窗（D-399，同安卓 ui/Blocking.kt BlockTagsDialog）：列出这首的乐队 / 艺人（含 feat）/ 发行方，
// 每行一个勾，勾一个单独屏蔽、勾几个一起屏蔽；已屏蔽的显示「已屏蔽」+ 解除。fallback = 推荐池里没有这首时用的音乐人名
import { blockTagsOf, artistKindOf, loadPool, type BlockTag } from './reco';
import { blockTags, blockArtist, blockLabel } from './player';
import { isBlocked, isLabelBlocked, toggleMark } from './store';
import { t } from './i18n';

const esc = (x: string) => x.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const kindText = (k: string) => (k === 'label' ? t('发行方', 'Label') : k === 'band' ? t('乐队', 'Band') : k === 'person' ? t('艺人', 'Artist') : t('音乐人', 'Musician'));
const isOn = (x: BlockTag) => (x.kind === 'label' ? isLabelBlocked(x.name) || isBlocked(x.name) : isBlocked(x.name));

let dlg: HTMLDialogElement | null = null;
function ensure() {
  if (dlg) return dlg;
  const st = document.createElement('style');
  st.textContent = `
  .bt-dlg { border: 0; padding: 0; border-radius: 16px; width: min(400px, calc(100vw - 32px)); background: var(--surface); color: var(--text-primary); box-shadow: 0 20px 60px rgb(10 20 50 / .25); }
  .bt-dlg::backdrop { background: rgb(11 16 32 / .45); }
  .bt-dlg form { padding: 18px 20px; }
  .bt-dlg h2 { margin: 0 0 6px; font-size: 1.15rem; }
  .bt-dlg .bt-tip { margin: 0 0 10px; color: var(--text-secondary); font-size: .85rem; }
  .bt-dlg ul { list-style: none; margin: 0; padding: 0; }
  .bt-dlg li { display: flex; align-items: center; gap: 10px; padding: 6px 0; }
  .bt-dlg li label { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0; cursor: pointer; }
  .bt-dlg .bt-n { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bt-dlg .bt-k { display: block; color: var(--text-secondary); font-size: .8rem; }
  .bt-dlg .bt-un, .bt-dlg .bt-act button { background: none; border: 0; font: inherit; color: var(--link); cursor: pointer; padding: 6px 8px; }
  .bt-dlg .bt-act { display: flex; justify-content: flex-end; gap: 4px; margin-top: 10px; }
  .bt-dlg .bt-act button:disabled { opacity: .45; cursor: default; }
  @media (max-width: 640px) { .bt-dlg { margin: auto auto 0; width: 100vw; max-width: 100vw; border-radius: 18px 18px 0 0; } .bt-dlg form { padding-bottom: calc(18px + env(safe-area-inset-bottom)); } }`;
  document.head.append(st);
  dlg = document.createElement('dialog');
  dlg.className = 'bt-dlg';
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg!.close(); });
  document.body.append(dlg);
  return dlg;
}

/** 打开这首的「屏蔽…」弹窗 */
export async function openBlockDialog(id: string, fallback: string) {
  await loadPool();
  const d = ensure();
  const tags = (() => { const l = blockTagsOf(id, fallback); return l.length ? l : fallback ? [{ name: fallback, kind: artistKindOf(fallback) }] : []; })();
  if (!tags.length) return;
  const picked = new Set<string>();
  const paint = () => {
    d.innerHTML = `<form method="dialog"><h2>${esc(t('屏蔽…', 'Block…'))}</h2><p class="bt-tip">${esc(t('勾一个是单独屏蔽，勾几个就一起屏蔽。屏蔽发行方 = 它发行的歌（含它频道上别的乐队、艺人）都不放。', 'Tick one to block it alone, or several to block them together. Blocking a label hides everything it releases, including other bands and artists on its channel.'))}</p><ul>${
      tags.map((x, i) => {
        const on = isOn(x);
        return `<li><label><input type="checkbox" data-i="${i}"${on || picked.has(x.name) ? ' checked' : ''}${on ? ' disabled' : ''}><span style="min-width:0"><span class="bt-n">${esc(x.name)}</span><span class="bt-k">${esc(kindText(x.kind) + (on ? t(' · 已屏蔽', ' · blocked') : ''))}</span></span></label>${on ? `<button type="button" class="bt-un" data-un="${i}">${esc(t('解除', 'Unblock'))}</button>` : ''}</li>`;
      }).join('')}</ul><div class="bt-act"><button type="button" data-cancel>${esc(t('取消', 'Cancel'))}</button><button type="button" data-ok${picked.size ? '' : ' disabled'}>${esc(picked.size > 1 ? t(`一起屏蔽（${picked.size}）`, `Block ${picked.size}`) : t('屏蔽', 'Block'))}</button></div></form>`;
  };
  paint();
  d.onchange = (e) => {
    const c = (e.target as HTMLElement).closest<HTMLInputElement>('input[data-i]');
    if (!c) return;
    const x = tags[+c.dataset.i!];
    if (c.checked) picked.add(x.name); else picked.delete(x.name);
    paint();
  };
  d.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.hasAttribute('data-cancel')) return d.close();
    if (b.hasAttribute('data-ok')) { blockTags(tags.filter((x) => picked.has(x.name))); return d.close(); }
    if (b.dataset.un) {
      const x = tags[+b.dataset.un];
      if (x.kind === 'label') { if (isBlocked(x.name)) toggleMark('block', x.name); if (isLabelBlocked(x.name)) blockLabel(x.name); }
      else blockArtist(x.name);
      paint();
    }
  };
  if (!d.open) d.showModal();
}
