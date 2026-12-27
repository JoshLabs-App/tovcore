// 浏览器端界面语言（D-43）：顶栏单选 简 / 繁 / EN，html[data-lang="en"] = 英文，不设 = 中文；
// 繁体（D-365）= 中文 + html[data-hant]，lang() 仍是 'zh'（歌曲语言过滤、歌词都按中文走），只是显示时转繁体。
import { hant } from './hant';
export type Lang = 'zh' | 'en';
export const lang = (): Lang => (document.documentElement.dataset.lang === 'en' ? 'en' : 'zh');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** 给 innerHTML 用：两种都输出，CSS 按当前语言显示一种（切换语言不用重画） */
export const h = (zh: string, en: string) =>
  `<span class="i-zh" lang="zh-Hans">${esc(zh)}</span><span class="i-en" lang="en">${esc(en)}</span>`;
/** 纯文本（toast、confirm、prompt、属性）：按当前语言取 */
export const t = (zh: string, en: string) => (lang() === 'en' ? en : hant(zh));
/** 顶栏三选一：zh / hant / en */
export const uiLang = () => (lang() === 'en' ? 'en' : document.documentElement.dataset.hant === '1' ? 'hant' : 'zh');
/** 语言一变就重跑（只有纯文本、属性这类 CSS 管不到的才需要） */
export const onLang = (fn: () => void, signal?: AbortSignal) => window.addEventListener('tovcore:lang', fn, { signal });
