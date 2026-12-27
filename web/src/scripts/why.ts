// 「为什么放这首？」一行 + 弹层（D-279 / D-302，同安卓 ui/Radio.kt WhyRow / WhySheet）：电台页、正在播放页共用，只在电台在放时出。
// 弹层三个动作：多推荐这类 · X / 少推荐这类…（第二步勾，最多 2 个）/ 这首不适合现在；做完只换后面的歌，出提示条「已记住…」+ 撤销（10 秒）。
import { t, h } from './i18n';
import * as P from './player';
import { toast } from './store';
import { loadPool, explainSong, reasonText, boostTargetOf, downCandidates, featureName, recoFeedback, undoFeedback } from './reco';

// 样式跟着脚本走（电台页、播放页都要，又是 JS 画的，不放进别人也在改的 global.css）
const CSS = `.why-row{display:flex;align-items:center;gap:8px;width:100%;border:0;background:none;padding:8px 2px;font:inherit;color:inherit;cursor:pointer;text-align:left}
.why-row .why-q{color:#5b3fd0;font-weight:500;white-space:nowrap}.why-row .why-s{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#why-dlg{max-width:420px;width:calc(100% - 32px);border:0;padding:20px}#why-dlg::backdrop{background:rgb(0 0 0/.35)}#why-dlg h3{margin:0 0 8px}
.why-r{margin:4px 0}.why-acts{display:grid;gap:8px;margin:18px 0 10px}.why-acts .btn{text-align:left}.why-c{display:flex;align-items:center;gap:8px;padding:6px 0}
.why-end{display:flex;justify-content:flex-end;align-items:center;gap:12px;margin-top:14px}
#why-toast{position:fixed;left:50%;bottom:96px;transform:translate(-50%,20px);opacity:0;pointer-events:none;transition:.2s;z-index:60;display:flex;gap:14px;align-items:center;background:#24164a;color:#fff;border-radius:12px;padding:10px 16px;max-width:calc(100% - 32px)}
#why-toast.on{opacity:1;transform:translate(-50%,0);pointer-events:auto}#why-toast button{border:0;background:none;color:#c5b1ff;font:inherit;font-weight:600;cursor:pointer}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .why-row .why-q{color:#c5b1ff}}:root[data-theme="dark"] .why-row .why-q{color:#c5b1ff}`;
function style() { if (!document.getElementById('why-css')) { const s = document.createElement('style'); s.id = 'why-css'; s.textContent = CSS; document.head.append(s); } }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** 提示条：文字 +「撤销」，10 秒后自己消失 */
function undoBar(msg: string) {
  let bar = document.getElementById('why-toast');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'why-toast';
    bar.setAttribute('role', 'status');
    document.body.append(bar);
  }
  bar.innerHTML = `<span>${esc(msg)}</span><button type="button">${h('撤销', 'Undo')}</button>`;
  bar.classList.add('on');
  const hide = () => bar!.classList.remove('on');
  const timer = setTimeout(hide, 10_000);
  bar.querySelector('button')!.addEventListener('click', async () => {
    clearTimeout(timer); hide();
    try { if (await undoFeedback()) toast(t('已撤销', 'Undone')); }
    catch (err) { toast((err as Error).message); }
  }, { once: true });
}

function sheet(id: string) {
  const lane = P.radio().lane, e = explainSong(id, lane);
  if (!e) return;
  let dlg = document.getElementById('why-dlg') as HTMLDialogElement | null;
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'why-dlg';
    dlg.className = 'card';
    document.body.append(dlg);
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg!.close(); });
  }
  const boost = boostTargetOf(id), cands = downCandidates(id);
  const head = `<h3>${h('为什么放这首', 'Why this song')}</h3><p class="why-r">${esc(reasonText(e.reason, e.key, lane))}</p>${e.second ? `<p class="why-r">${esc(reasonText(e.second.reason, e.second.key, lane))}</p>` : ''}`;
  const step1 = () => {
    dlg!.innerHTML = head + `<div class="why-acts">`
      + (boost ? `<button type="button" class="btn wide" data-why="BOOST_FEATURE">${h('多推荐这类', 'More like this')} · ${esc(featureName(boost))}</button>` : '')
      + (cands.length ? `<button type="button" class="btn wide" data-why-down>${h('少推荐这类…', 'Less like this…')}</button>` : '')
      + `<button type="button" class="btn wide" data-why="NOT_NOW">${h('这首不适合现在', 'Not right now')}</button></div>`
      + `<p class="small muted">${h('只会换掉后面的歌，这首照放。', 'Only the songs after this one change.')}</p>`;
  };
  const step2 = () => {
    dlg!.innerHTML = head + `<p class="small why-q">${h('少推荐哪一类？（最多选 2 个）', 'Less of which? (up to 2)')}</p>`
      + cands.map((k, i) => `<label class="why-c"><input type="checkbox" value="${esc(k)}"${i === 0 ? ' checked' : ''} /> ${esc(featureName(k))}</label>`).join('')
      + `<div class="why-end"><button type="button" class="linkbtn" data-why-cancel>${h('取消', 'Cancel')}</button><button type="button" class="btn btn--primary" data-why="DOWNWEIGHT_FEATURE">${h('少推荐', 'Less')}</button></div>`;
    const boxes = [...dlg!.querySelectorAll<HTMLInputElement>('.why-c input')];
    const sync = () => {
      const n = boxes.filter((b) => b.checked).length;
      boxes.forEach((b) => { b.disabled = !b.checked && n >= 2; });
      dlg!.querySelector<HTMLButtonElement>('[data-why="DOWNWEIGHT_FEATURE"]')!.disabled = n === 0;
    };
    boxes.forEach((b) => b.addEventListener('change', sync));
    sync();
  };
  step1();
  dlg.onclick = async (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.matches('[data-why-down]')) return step2();
    if (b.matches('[data-why-cancel]')) return dlg!.close();
    const action = b.dataset.why;
    if (!action) return;
    const chosen = action === 'DOWNWEIGHT_FEATURE' ? [...dlg!.querySelectorAll<HTMLInputElement>('.why-c input:checked')].map((x) => x.value) : [];
    dlg!.close();
    try {
      const msg = await recoFeedback(id, action, chosen);
      if (msg) undoBar(msg);
    } catch (err) { toast(String((err as Error).message)); }
  };
  dlg.showModal();
}

/** 直接开详情弹层（电台页音频框最下面那行用，D-416） */
export const openWhy = sheet;

/** 在 box 里画「为什么放这首？」一行：电台在放、当前这首在推荐池里才出；切歌 / 口味变了跟着重画 */
export function mountWhy(box: HTMLElement, signal: AbortSignal) {
  style();
  const paint = () => {
    const r = P.radio(), cur = P.current();
    const e = r.on && cur ? explainSong(cur.id, r.lane) : null;
    box.hidden = !e;
    if (!e || !cur) { box.innerHTML = ''; box.dataset.html = ''; return; }
    const html = `<button type="button" class="why-row" data-why-open="${esc(cur.id)}"><span class="why-q">ⓘ ${h('为什么放这首？', 'Why this song?')}</span><span class="why-s small muted">${esc(reasonText(e.reason, e.key, r.lane))}</span></button>`;
    if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; } // 播放进度也会触发，没变就不重画（免得点不中）
  };
  box.addEventListener('click', (ev) => { const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-why-open]'); if (b) sheet(b.dataset.whyOpen!); }, { signal });
  for (const ev of ['tovcore:player', 'tovcore:reco', 'tovcore:lang']) window.addEventListener(ev, paint, { signal });
  void loadPool().then(paint);
}
