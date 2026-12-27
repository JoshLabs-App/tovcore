// 歌词焦点（D-429）：god 仰望神 / dialog 向神倾诉 / self 我的心路，本机模型三选一（trial/focus_tag.py export → data/song-focus.json），没标就没有。
import fs from 'node:fs';
import path from 'node:path';

const file = path.resolve(process.cwd(), '../data/song-focus.json');
const map: Record<string, string> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).focus : {};
export const FOCUS = [
  { code: 'god', zh: '仰望神', en: 'About God' },
  { code: 'dialog', zh: '向神倾诉', en: 'To God' },
  { code: 'self', zh: '我的心路', en: 'My Journey' },
] as const;
// 打标结果里爱赞美的歌是 z<编号>，网站的歌曲编号是纯数字
export const focusOf = (id: string): string | undefined => map[id] ?? map[`z${id}`];
