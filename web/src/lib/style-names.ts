// 音乐风格的名字（D-297）。单独一个小文件：lib/ssr/list-render.ts 在 Cloudflare 上现做页面时也用，不能引 style.ts（读本机磁盘）。
import taxonomy from '../../../data/style-taxonomy.json';

export const STYLES: { code: string; zh: string; en: string }[] = taxonomy.styles.map((x) => ({ code: x.code, zh: x.zh, en: x.en }));
/** 声音风格（D-306）：听起来什么样，现在只靠用户标 */
export const SOUNDS: { code: string; zh: string; en: string }[] = taxonomy.sounds.map((x) => ({ code: x.code, zh: x.zh, en: x.en }));
/** 视频类型（D-383）：纯歌词 / 现场 / MV，只按歌、只靠用户标（tag_votes kind = form） */
export const VIDEO_FORMS = [{ code: 'lyric', zh: '纯歌词', en: 'Lyric video' }, { code: 'live', zh: '现场', en: 'Live' }, { code: 'mv', zh: 'MV', en: 'Music video' }, { code: 'still', zh: '静图', en: 'Still image' }, { code: 'chord', zh: '和弦谱', en: 'Chord chart' }];
