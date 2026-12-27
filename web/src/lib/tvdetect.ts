// 电视浏览器 TV 模式（D-397）：认不认得出是电视、要不要进 TV 模式、电视上该去哪一页。纯函数，tests/tvdetect.test.ts 测。
// 只看浏览器标识，不按屏幕尺寸判断（大显示器会被当成电视）；认漏了用 ?tv=1 打开，认错了 ?tv=0 关掉，选择记在本机。

// 三星 Tizen、LG webOS / NetCast、索尼 BRAVIA、海信 VIDAA、Android TV / Google TV、Fire TV（AFT 开头的型号）、Chromecast、Roku、HbbTV 机顶盒、松下 Viera、夏普 Aquos、飞利浦等
const TV_UA = /\b(SMART-?TV|SmartTV|Tizen|Web0S|webOS\.TV|NetCast|BRAVIA|VIDAA|HbbTV|Android ?TV|GoogleTV|CrKey|Roku|Viera|AQUOS|AFT[A-Z]\w*|DTV|PhilipsTV|NETTV)\b/i;
// 手表上的 Tizen 不是电视（不排除 Mobile：有的 Android TV 盒子标识里也带 Mobile）
const NOT_TV = /\b(SM-R\d+|Watch)\b/i;

export const isTvUA = (ua: string) => TV_UA.test(ua) && !NOT_TV.test(ua);

/** iPhone / iPad / Mac 等苹果设备（可通过 AirPlay 隔空投射或屏幕镜像连接 Apple TV 苹果盒子） */
export const isAppleCastHostUA = (ua: string) => /\b(iPhone|iPad|iPod|Macintosh)\b/i.test(ua) && !isTvUA(ua);

/** 本机记的选择（'1' 开 / '0' 关 / null 没选过）+ 网址里的 ?tv= → 这次要不要 TV 模式，以及要不要把新选择记下来。?tv=stage 为单次临时大屏投屏模式（不写本机长期记忆） */
export function tvWanted(ua: string, stored: string | null, param: string | null): { on: boolean; store?: '1' | '0' } {
  if (param === 'stage') return { on: true };
  if (param === '1' || param === '0') return { on: param === '1', store: param };
  if (stored === '1' || stored === '0') return { on: stored === '1' };
  return { on: isTvUA(ua) };
}

// 安卓系统的电视（Android TV / Google TV / Fire TV / 索尼 BRAVIA 等）能装安卓 App；三星 Tizen、LG webOS 这些装不了
export const isAndroidTvUA = (ua: string) => isTvUA(ua) && /\b(Android|AFT[A-Z]\w*|GoogleTV|BRAVIA)\b/i.test(ua) && !/\b(Tizen|Web0S|webOS)\b/i.test(ua);

// 电视上留得住的页：电台本身、下载页、投屏（大屏放歌词）和手机遥控那几页；其它页跳走
const KEEP = [/^\/radio\/?$/, /^\/install\/?$/, /^\/tvcheck\/?$/, /^\/projector(\/|$)/, /^\/show(\/|$)/, /^\/remote\/?$/];
/** 电视打开别的页都去电台开场页：那里「网页版」「下载电视 App」两个选择同时出（JOSHUA 2026-10-12；原「安卓电视先跳下载页」已改） */
export const tvRedirect = (path: string): string | null => (KEEP.some((r) => r.test(path)) ? null : '/radio');
export const isTvRadio = (path: string) => /^\/radio\/?$/.test(path);

/** TV 模式现在开着没有：判定只在 Base.astro 用 tvWanted() 做一次，结果写在 <html class="tv">（tv.ts showTv/hideTv 同步增删）。
 *  播放层（player/yt/RadioScreen）只读这个结果，不再各自判 UA / 本机选择 / ?tv=，免得几处口径不一致。 */
export const tvModeOn = () => typeof document !== 'undefined' && document.documentElement.classList.contains('tv');
