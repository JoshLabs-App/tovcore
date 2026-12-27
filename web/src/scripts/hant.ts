// 繁体中文界面（D-365）：html[data-hant] 时，把页面上的简体字在浏览器里转成繁体（opencc-js cn→tw）。
// 不另写一套繁体文案：界面文字（i-zh）、歌名、主题、评鉴都跟着转；切回简体按记下的原文还原。
// 不转：<script> / <style> / 输入框里正在写的、[data-nohant] 里面（用户自己选了语言发布的歌词）。
// 转换库约 1MB，只在选了繁体时才加载，之后走浏览器缓存。

type Conv = (s: string) => string;
let conv: Conv | null = null;
let loading: Promise<Conv> | null = null;
let obs: MutationObserver | null = null;

const R = () => document.documentElement;
/** 现在是否要显示繁体（英文界面不转） */
export const isHant = () => R().dataset.hant === '1' && R().dataset.lang !== 'en';
/** 同步转一段文字：转换库还没到时原样返回（等它到了，页面上的会被整体再转一遍） */
export const hant = (s: string) => (conv && isHant() && /[一-鿿]/.test(s) ? conv(s) : s);

const ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'content'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'NOSCRIPT', 'CODE', 'PRE']);
// 改过的节点：原文 / 转后，切回简体时还原（只还原没被页面脚本改过的）
const texts = new Map<Text, [string, string]>();
const attrs = new Map<Element, Map<string, [string, string]>>();
let busy = false;

const skipped = (el: Element | null) => !!el && (SKIP.has(el.tagName) || !!el.closest('[data-nohant], [contenteditable="true"]'));

function convText(n: Text) {
  const v = n.data;
  if (!/[一-鿿]/.test(v) || skipped(n.parentElement)) return;
  const prev = texts.get(n);
  if (prev && prev[1] === v) return;
  const r = conv!(v);
  if (r === v) return;
  texts.set(n, [v, r]);
  n.data = r;
}
function convAttrs(el: Element) {
  if (skipped(el)) return;
  if (el.getAttribute('lang') === 'zh-Hans') el.setAttribute('lang', 'zh-Hant');
  for (const a of ATTRS) {
    if (a === 'content' && el.tagName !== 'META') continue;
    const v = el.getAttribute(a);
    if (!v || !/[一-鿿]/.test(v)) continue;
    const m = attrs.get(el), prev = m?.get(a);
    if (prev && prev[1] === v) continue;
    const r = conv!(v);
    if (r === v) continue;
    (m ?? attrs.set(el, new Map()).get(el)!).set(a, [v, r]);
    el.setAttribute(a, r);
  }
}
function convTree(node: Node) {
  if (node.nodeType === 3) return convText(node as Text);
  if (node.nodeType !== 1) return;
  const el = node as Element;
  if (skipped(el)) return;
  convAttrs(el);
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => (n.nodeType === 1 && skipped(n as Element) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? convText(n as Text) : convAttrs(n as Element);
}

function run() {
  if (!conv || !isHant()) return;
  busy = true;
  convTree(R());
  busy = false;
  obs ??= new MutationObserver((list) => {
    if (busy || !isHant()) return;
    busy = true;
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(convTree);
      else if (m.type === 'characterData') convText(m.target as Text);
      else convAttrs(m.target as Element);
    }
    busy = false;
  });
  obs.observe(R(), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS, 'lang'] });
}

function restore() {
  obs?.disconnect(); obs = null;
  for (const [n, [o, r]] of texts) if (n.data === r) n.data = o;
  for (const [el, m] of attrs) for (const [a, [o, r]] of m) if (el.getAttribute(a) === r) el.setAttribute(a, o);
  texts.clear(); attrs.clear();
  document.querySelectorAll('[lang="zh-Hant"]:not([data-nohant] *)').forEach((el) => el.setAttribute('lang', 'zh-Hans'));
}

function load(): Promise<Conv> {
  return (loading ??= import('opencc-js/cn2t').then((m) => (conv = m.Converter({ from: 'cn', to: 'tw' }))));
}

/** 语言变了 / 换页后调用：该转就转，该还原就还原 */
export function syncHant() {
  for (const n of texts.keys()) if (!n.isConnected) texts.delete(n);   // 换页后旧页面的节点
  for (const el of attrs.keys()) if (!el.isConnected) attrs.delete(el);
  if (!isHant()) { restore(); R().dataset.hantReady = '1'; return; }
  load().then(() => { run(); R().dataset.hantReady = '1'; window.dispatchEvent(new Event('tovcore:hant')); })
    .catch((e) => { console.warn('[hant] 转换库没加载到，先显示简体', e); R().dataset.hantReady = '1'; });
}
