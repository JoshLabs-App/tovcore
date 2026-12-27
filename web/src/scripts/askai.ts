// 问 AI（D-494，同安卓 AskAiIcon / iOS AskAiButton；JOSHUA「要一键点击，不要列 4 个子项再问，直接出图标放比较靠上的位置」）：
// 音乐人页、歌曲页标题旁一个 ✦ 图标，一点就在新标签打开，要查的方面都写进同一个问题里。
// 在中国（按时区）走秘塔 AI 搜索（不用翻墙，?q= 直接搜），别处走 Google AI 模式（udm=50，Gemini 回答）。
// 图标 a.ask-ai[data-ask-ai] 由 lib/ssr/list-render.ts / song-render.ts 出在 h1 里，AskAi.astro 填链接。
import { t } from './i18n';

const CN = ['Asia/Shanghai', 'Asia/Chongqing', 'Asia/Chungking', 'Asia/Harbin', 'Asia/Urumqi', 'Asia/Kashgar', 'PRC'];
const inChina = () => { try { return CN.includes(Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return false; } };
export const askAiUrl = (q: string) => (inChina() ? `https://metaso.cn/?q=${encodeURIComponent(q)}` : `https://www.google.com/search?udm=50&q=${encodeURIComponent(q)}`);

export const artistAiQuery = (a: string, isLabel: boolean) => isLabel
  ? t(`介绍一下基督教音乐发行方「${a}」：背景和成立经过、所属教会或体系、神学立场（有没有争议）、旗下音乐人、代表歌曲和专辑`, `Tell me about the Christian music label "${a}": background and history, church affiliation, theology (any controversies), artists, notable songs and albums`)
  : t(`介绍一下基督教敬拜音乐人「${a}」：背景和成立经过、主要成员、所属教会或体系、神学立场（有没有争议）、代表歌曲和专辑`, `Tell me about the Christian worship artist "${a}": background and history, key members, church affiliation, theology (any controversies), notable songs and albums`);

export const songAiQuery = (title: string, artist: string) => {
  const what = artist ? t(`基督教诗歌《${title}》（${artist}）`, `the Christian song "${title}" by ${artist}`) : t(`基督教诗歌《${title}》`, `the Christian song "${title}"`);
  return t(`介绍一下${what}：背后的故事、创作灵感和相关经文、词曲作者介绍、歌词要表达的信息`, `Tell me about ${what}: the story behind it, what inspired it and related Scripture, the songwriters, and the message of the lyrics`);
};
