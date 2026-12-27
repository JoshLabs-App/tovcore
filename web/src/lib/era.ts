// 年代五段（D-294）：传统圣诗（1900 前）/ 经典（1900–1999）/ 2000 年代 / 2010 年代 / 近年（2020 后）。
// 单独一个小文件：lib/ssr/list-render.ts 在 Cloudflare 上现做页面时也用，不能引 songs.ts（读本机磁盘）。
export type Era = 'hymn' | 'classic' | '2000s' | '2010s' | 'recent';
export const ERAS: { key: Era; zh: string; en: string }[] = [
  { key: 'hymn', zh: '传统圣诗', en: 'Hymns' }, { key: 'classic', zh: '经典', en: 'Classics' }, { key: '2000s', zh: '2000 年代', en: '2000s' },
  { key: '2010s', zh: '2010 年代', en: '2010s' }, { key: 'recent', zh: '近年', en: 'Recent' }];
export const eraOf = (y: number | null | undefined): Era | undefined =>
  !y || y < 1000 ? undefined : y < 1900 ? 'hymn' : y < 2000 ? 'classic' : y < 2010 ? '2000s' : y < 2020 ? '2010s' : 'recent';

/** 视频上传年份三段（D-436，电台「视频年份」，同安卓 VIDEO_ERAS / iOS VideoEra）：和歌曲年代是两回事 */
export const VIDEO_ERAS = [{ key: 'v15', zh: '2015 年后', en: '2015+' }, { key: 'v10', zh: '2010–2014', en: '2010–2014' }, { key: 'v09', zh: '2010 年前', en: 'Before 2010' }];
export const videoEraOf = (y: number | null | undefined) => (!y ? undefined : y >= 2015 ? 'v15' : y >= 2010 ? 'v10' : 'v09');

/** 年代上不上线（D-294）：先报覆盖率给 JOSHUA，他点头再改 true。关着时网站不显示、/app/catalog.json 不带 era */
export const ERA_LIVE = true;
