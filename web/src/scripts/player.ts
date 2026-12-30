// 音乐模式（D-63）：整站一个播放器 + 播放队列，换页不停（ClientRouter 下这个模块只执行一次，<audio> 一直活着）。
// 音源照 D-542（取代 D-59「不复制」部分）：爱赞美 mp3 经自有边缘缓存代理优先
// （tovcore.com/api/audio/，workers/audio-proxy），失败/卡住回退爱赞美直连主/备；
// 页面上必须注明「音源：爱赞美」并回链（署名保留）。iOS App Store 版隔离不变（D-517）。
// 中文歌放爱赞美的 mp3；英文歌放官方 YouTube 视频（D-125，scripts/yt.ts），同一个队列，换歌时两个引擎切换。
// 队列、播到哪、随机 / 循环存浏览器本机，刷新后还在（不自动出声，点播放才接着放）。
import type { Tier } from '../lib/tier';
import { t, h } from './i18n';
import { toast, songIndex, hasMark, toggleMark, isBlocked, isLabelBlocked, isMoreArtist, marked, playlists, type Row } from './store';
import { hasAudio, audioId, youtubeOf, bothSources, isBethel, isBethelVid, isBethelText, ensureAudioMap } from './audio-client';
import {
  isYtExtId, ytExtVid, isUrlExtId, isOriginalId, originalCode, isCustomTrackId, isSafeHttpUrl,
  cleanExtMap, resolveTracksFromIds, type ExtTrackMap,
} from '../lib/ext-tracks';
import { getOriginal, mediaUrl } from './originals';
import { applyVersion } from './versions';
import { YTMedia, captionsOn, warmYtApi } from './yt';
import { lyricsHidden } from './lyric-visibility';
import { followedMore, followedSkip, listenerRadio } from './follow';
import { accountWriteOwner, withOwnerWrite } from './auth';
import { reportPlaying } from './feed';
import { remember } from './audiocache';
import { recordListening } from './listening-history';
import { labelOf, recoTick, recoTransition, recoFlush, radioBatch, radioRelaxed, radioAdjusted, kickSync, maybeSync, setIsRadio, setRadioRedirect, refreshSnap, SkipIntent, RADIO, poolSong, radioFilter, setRadioFilter, guestRadio, setGuest, type GuestRadio, songBlocked, artistKindOf, loadPool, type BlockTag,
  loadTimed, timedLoaded, timedOk, loadLowPool, lowLoaded, timedVideo, timedMp3, tagsFit, radioMatchCount, radioEligible } from './reco';
import { tempoFix } from './tempo';
import { fetchCommunitySongsByIds, getCachedCommunitySong, reportEmbedBlocked } from './community-songs';
import { openTvCastForQueue } from './tv-cast';
import { defaultIntent, isDefaultIntent, normIntent, SLOW, FAST, BALANCED, LANES, Reranker, RF_YT, RF_LANGS, radioFilterOf, radioFilterAllows, radioFilterTheo, RECO_MIN_THEOLOGY, intentJson, Profile, type RecoIntent, type RadioFilter } from '../lib/reco';
import { tvModeOn } from '../lib/tvdetect';
import { showHint, buildSyncStub, localPlaylistMeta, tracksFromIds } from './player/track-ids';
import { pickMode, pickOn, playbackFilter, radio, refreshRadio, skipIfNoTimed, topUp } from './player/radio';
export * from './player/track-ids';
export * from './player/radio';
import { addToQueue, playNext, playNow } from './player/queue';
import { ZANMEI_URL_RE, zanmeiUrls, noteSrcFailed, warmAudioOrigin } from './player/audio-srcs';
export * from './player/queue';
export interface Track { id: string; t: string; a: string; g?: Tier; c?: string; u?: string; f?: string; v?: string; lyr?: string; x?: 1 } // x：点名放这个版本，不换成默认版本（D-356） // v：这张歌单指定要放的 YouTube 视频（D-315，歌单 plan.videos），比默认音源优先 // 编号、歌名、音乐人、封面分级（D-91，没有 = 未评）、c 旧版封面地址（已停用，存着的队列里还有，不读）、音频地址（原创诗歌 D-86 / 外部音频 u:<id> 用）、lyr 可选自定义歌词、f 从哪个推荐入口进的队列（RADIO …，个性化推荐第 3 步；空 = 自己点的）
export type Repeat = 'off' | 'all' | 'one';
// radio / intent / lane：我的电台（个性化推荐第 6、8 步，D-268 / D-270 / D-274），随队列存
interface State { q: Track[]; i: number; pos: number; shuffle: boolean; repeat: Repeat; radio?: boolean; intent?: RecoIntent; lane?: string }

export const playable = hasAudio;

export const canPlay = (x: Track) => {
  if (isYtExtId(x.id)) {
    const vid = x.v || ytExtVid(x.id);
    return !!vid && !isBethelVid(vid) && !isBethelText(x.t, x.a);
  }
  if (isUrlExtId(x.id)) return !!x.u && isSafeHttpUrl(x.u) && !isBethelText(x.t, x.a, x.u);
  if (x.u) return isSafeHttpUrl(x.u);
  return !isBethel(x.id) && ((!!x.v && !isBethelVid(x.v)) || playable(x.id)); // 伯特利体系连歌单指定的视频也不放（D-428）
};
/** 这首要放的 YouTube：外部 yt:<vid> 或歌单指定的（D-315）优先，其次官方 / 用户添加的；null = 放 mp3 */
export const trackYt = (tr: Track) => {
  if (tr.u) return null;
  if (isYtExtId(tr.id)) {
    const vid = tr.v || ytExtVid(tr.id);
    return vid ? { id: vid, channel: tr.a || '', user: true as const, external: true as const } : null;
  }
  const selected = radioYt(tr);
  if (selected !== undefined) return selected;
  return tr.v ? { id: tr.v, channel: '', user: true as const, pinned: true as const } : activeYoutube(tr.id);
};
/** 电台只选了一种音源（D-327）：两个源都有的歌照它放，不看 srcPref。undefined = 不管，null = 放 mp3 */
const radioYt = (tr: Track) => {
  if (tr.f !== RADIO || !bothSources(tr.id)) return undefined;
  const f = playbackFilter(), s = f.sources;
  // 歌词开着（D-463）：两个源都有的歌挑有时间轴的那个源放
  if (f.timed && timedVideo(tr.id, f)) return youtubeOf(tr.id);
  if (f.timed && timedMp3(tr.id, f)) return null;
  return s.length !== 1 ? undefined : s[0] === RF_YT ? youtubeOf(tr.id) : null;
};
const srcs = (tr: Track) => {
  if (tr.u) {
    const m = ZANMEI_URL_RE.exec(tr.u);
    return m ? zanmeiUrls(m[1]) : [tr.u];
  }
  const z = audioId(tr.id);
  return z ? zanmeiUrls(z) : [];
};
export const isOriginal = (id: string) => id.startsWith('o-');
// 两个源都有的歌放哪个（D-159）：默认爱赞美（手机网页切后台也能接着放），播放页可切，记在本机
type Src = 'zanmei' | 'yt';
let srcPref: Src = (() => { try { return localStorage.getItem('tovcore:src') === 'yt' ? 'yt' : 'zanmei'; } catch { return 'zanmei'; } })();
export const getSrc = () => srcPref;
export { bothSources };
/** 这首现在放的官方视频：只有 YouTube 源的歌，或两个源都有且选了 YouTube */
export const activeYoutube = (id: string) => { const y = youtubeOf(id); return y && (!audioId(id) || srcPref === 'yt') ? y : null; };
export const sourcePage = (id: string) => {
  if (isOriginal(id)) return `/o/${id.slice(2)}`;
  if (isYtExtId(id)) return `https://www.youtube.com/watch?v=${ytExtVid(id)}`;
  if (isUrlExtId(id)) return '';
  const y = activeYoutube(id);
  return y ? `https://www.youtube.com/watch?v=${y.id}` : `https://www.zanmei.ai/song/${audioId(id) || id}.html`;
};
export { youtubeOf };

const KEY = 'tovcore:player';
function makeAudioDeck(): HTMLAudioElement {
  const a = new Audio();
  a.preload = 'none';
  a.setAttribute('x-webkit-airplay', 'allow');
  if ('disableRemotePlayback' in a) (a as HTMLAudioElement & { disableRemotePlayback?: boolean }).disableRemotePlayback = false;
  return a;
}
export const deckA = makeAudioDeck();
export const deckB = makeAudioDeck();
export let audio = deckA;
let standby = deckB;
let preloadedSrc = '';
export const setPreloadedSrc = (v: string) => { preloadedSrc = v; };
let currentRate = 1;
let audioStallTimer = 0;
export function clearAudioStall() { if (audioStallTimer) { clearTimeout(audioStallTimer); audioStallTimer = 0; } }

/** 当前浏览器是否支持直接调起系统 AirPlay / 远程播放设备选择器（Safari iOS / iPadOS / macOS 等） */
export function canAirPlayPicker(): boolean {
  const a = audio as HTMLAudioElement & { webkitShowPlaybackTargetPicker?: () => void; remote?: { prompt?: () => Promise<void> } };
  return typeof a.webkitShowPlaybackTargetPicker === 'function' || typeof a.remote?.prompt === 'function';
}

/** 调起系统 AirPlay 设备选择器（将音频直投 Apple TV / HomePod；视频源提示配合屏幕镜像） */
export function promptAirPlay(): boolean {
  const a = audio as HTMLAudioElement & { webkitShowPlaybackTargetPicker?: () => void; remote?: { prompt?: () => Promise<void> } };
  if (typeof a.webkitShowPlaybackTargetPicker === 'function') {
    try {
      a.webkitShowPlaybackTargetPicker();
      return true;
    } catch {}
  }
  if (typeof a.remote?.prompt === 'function') {
    void a.remote.prompt().catch(() => {});
    return true;
  }
  return false;
}
// 英文歌的 YouTube 视频框（D-125）：挂在 <html> 下、<body> 外面，站内换页（ClientRouter 换掉整个 body）时不被移动，视频不重载不停
export const ytBox = document.createElement('div');
ytBox.className = 'ytbox';
ytBox.hidden = true;
ytBox.innerHTML = `<div class="ytbox-h small"><a class="ytbox-src" rel="noopener"></a><button type="button" class="ytbox-x ytbox-tv"></button><button type="button" class="ytbox-x ytbox-grp" hidden></button><button type="button" class="ytbox-x ytbox-sq"></button><button type="button" class="ytbox-x ytbox-fs"></button><button type="button" class="ytbox-x ytbox-hide"></button></div><div class="ytbox-v"></div><button type="button" class="ytbox-fx" aria-label="✕">✕</button>`;
document.documentElement.appendChild(ytBox);
// 正在播放页（D-324，同 iOS）：视频钉在顶上，可切 1:1 正方形（左右裁、留中间，选择记在本机）、全屏；高度交给 CSS 变量，页面内容让出位置
try { ytBox.classList.toggle('sq', localStorage.getItem('tovcore:videoSquare') === '1'); } catch {}
try { ytBox.classList.toggle('portrait', localStorage.getItem('tovcore:videoAspect') === 'portrait'); if (ytBox.classList.contains('portrait')) ytBox.classList.remove('sq'); } catch {}
// 不写在 <html style> 上：站内换页（ClientRouter）会把 <html> 的属性换成新页的，变量就丢了；单独一个 <style> 挂在 <html> 下，和视频框一样不被换掉
const ytHStyle = document.createElement('style');
document.documentElement.appendChild(ytHStyle);
const ytH = () => { ytHStyle.textContent = `:root{--yt-h:${ytBox.offsetHeight}px}`; };
new ResizeObserver(ytH).observe(ytBox);
new MutationObserver((ms) => { ytH(); if (ms.some((m) => (m.oldValue ?? '').split(' ').includes('pl-open') !== document.documentElement.classList.contains('pl-open')) && !ytBox.hidden) placeYt(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'], attributeOldValue: true }); // 打开 / 关上正在播放页时框的大小跟着变
function ytFull(on: boolean) {
  const root = document.documentElement;
  if (!on && wideAuto) { wideAuto = false; wideDismissed = true; }   // 宽窗口自动进的全屏，手动退了：这次不再自动进
  root.classList.toggle('yt-full', on);
  root.classList.remove('a-full');
  const so = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
  if (on) { root.requestFullscreen?.().then(() => so.lock?.('landscape')).catch(() => {}); }
  else { so.unlock?.(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
}
// 手机横过来自动进横屏舞台、竖回去自动退（D-328 恢复，JOSHUA 2026-12-29「要跟手机横屏的那种感觉」）：与电脑小窗 autoWide 同一个舞台、同一画面构成（视频 = yt-full 歌词叠画面，音频经 emit 转 a-full 电台全屏页）；只在正在放歌且在电台页 / 正在播放页 / 视频槽时进，冷启动 / 没在放不进（守 P0）；横着点了退出就不再弹，竖回去再横才又自动
let ytAuto = false, ytAutoDismissed = false;
const landMq = matchMedia('(orientation: landscape) and (max-height: 500px) and (pointer: coarse)');
let wasLand = landMq.matches;
function onTurn() {
  if (landMq.matches === wasLand) return;
  wasLand = landMq.matches;
  const root = document.documentElement;
  if (!landMq.matches) { ytAutoDismissed = false; if (ytAuto) { ytAuto = false; ytFull(false); emit(); } return; }
  if (ytAutoDismissed || root.classList.contains('yt-full') || root.classList.contains('a-full') || !current() || !isPlaying() || (!root.classList.contains('pl-open') && !root.classList.contains('yt-slot') && !document.querySelector('[data-page="radio"]:not([data-training])'))) return;
  ytAuto = true;
  if (!ytBox.hidden) ytFull(true); else { root.classList.add('yt-full'); emit(); }
}
landMq.addEventListener('change', onTurn);
// 电脑横屏小窗（会议共享，D-492 恢复并收窄，JOSHUA 2026-12-29）：横向且高 ≤ 640px 的小框里正在放歌 → 自动铺满成与手机横屏同一个舞台（只展示诗歌画面，像 PPT 一样共享）；放大 / 拉竖自动退出；正常大窗口 / 冷启动 / 没在放不进（守 P0），不调浏览器全屏；Esc / 退出后这次不再自动进，放大再缩小才又自动
const wideMq = matchMedia('(orientation: landscape) and (max-height: 640px) and (pointer: fine)');
let wideAuto = false, wideDismissed = false;
function autoWide() {
  const root = document.documentElement;
  if (!wideMq.matches) { wideDismissed = false; if (wideAuto) { wideAuto = false; ytFull(false); emit(); } return; }
  if (wideDismissed || root.classList.contains('yt-full') || root.classList.contains('a-full') || !document.querySelector('[data-page="radio"]:not([data-training])')) return;
  if (!current()) return;
  wideAuto = true; root.classList.add('yt-full'); root.classList.remove('a-full');
  emit(); // paintYt 按当前音源定格：视频留 yt-full 横屏层，音频转 a-full 电台全屏页
}
wideMq.addEventListener('change', autoWide);
document.addEventListener('astro:page-load', () => { wideDismissed = false; setTimeout(autoWide, 0); });
// 手机上翻页时顶上的视频框缩成右下角小窗，翻回最上面再展开（JOSHUA 2026-10-24 选 A，同 App 的 VideoDock）
addEventListener('scroll', () => {
  const y = scrollY, root = document.documentElement;
  if (y > 40 && !root.classList.contains('yt-mini')) root.classList.add('yt-mini');
  else if (y < 8 && root.classList.contains('yt-mini')) root.classList.remove('yt-mini');
}, { passive: true });
document.addEventListener('astro:page-load', () => document.documentElement.classList.remove('yt-mini'));
addEventListener('resize', () => { onTurn(); autoWide(); }); // 有的浏览器转屏不派发媒体查询变化，用尺寸变化兜底
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.documentElement.classList.contains('yt-full')) ytFull(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.documentElement.classList.contains('yt-full') && !document.querySelector('dialog[open]')) { e.stopImmediatePropagation(); ytFull(false); } }, true);
export const yt = new YTMedia(() => ytBox.querySelector<HTMLElement>('.ytbox-v')!);
addEventListener('tovcore:lyric-visibility', () => { if (lyricsHidden(current()?.id)) yt.setCaptions(false); });
let ytFolded = false; // 点了「收起」：暂停并收起视频框，再按播放才出来
type Eng = typeof audio | YTMedia;
export let eng: Eng = audio; // 正在用的引擎
export const setEng = (v: Eng) => { eng = v; };
const isYt = () => eng === yt;
export let st: State = restore();
export const setSt = (v: State) => { st = v; };
let loadedId = '';
export const setLoadedId = (v: string) => { loadedId = v; };
let srcTry = 0;
let fails = 0; // 连着放不了几首就停，免得一路跳到底

function restore(): State {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && Array.isArray(s.q)) return { q: s.q.filter(canPlay), i: s.i | 0, pos: +s.pos || 0, shuffle: !!s.shuffle, repeat: s.repeat || 'off',
      radio: !!s.radio, intent: s.intent ? normIntent(s.intent) : defaultIntent(), lane: LANES.includes(s.lane ?? '') ? s.lane : SLOW };
  } catch {}
  return { q: [], i: 0, pos: 0, shuffle: false, repeat: 'off' };
}
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify({ ...st, pos: eng.currentTime || st.pos })); } catch {} }, 300);
}
export const emit = () => { save(); paintYt(); reportPlaying(current()?.id ?? null, isPlaying()); window.dispatchEvent(new CustomEvent('tovcore:player')); }; // 正在听上报（D-130）
// 音乐人名 → 音乐人页网址（/artist-urls.json），第一次用时取，同 Player.astro
let urlMap: Promise<Record<string, string>> | null = null;
export const artistUrls = (): Promise<Record<string, string>> => (urlMap ??= fetch('/artist-urls.json').then((r) => (r.ok ? r.json() : {})).catch(() => { urlMap = null; return {}; }));
// 视频框：放英文歌 / 外部 YouTube 视频时显示在播放条上面（YouTube 要求看得见）；「收起」= 暂停 + 收起
function paintYt() {
  const cur = st.q[st.i], y = cur && isYt() ? trackYt(cur) : null;
  ytBox.hidden = !y || ytFolded;
  const root = document.documentElement;
  root.classList.toggle('yt-on', !ytBox.hidden);
  // 横屏全屏看视频，下一首是音频（D-396，同安卓 FullRadio AudioFull）：不退出，同一个全屏换成「电台全屏页」；再遇到视频接着放视频
  const kept = ytBox.hidden && !!cur && !ytFolded && root.classList.contains('yt-full');
  root.classList.toggle('a-full', kept);
  if (ytBox.hidden && !kept && root.classList.contains('yt-full')) ytFull(false);
  if (ytBox.hidden || !y) return;
  const a = ytBox.querySelector<HTMLAnchorElement>('.ytbox-src')!;
  a.href = `https://www.youtube.com/watch?v=${y.id}`; a.target = '_blank';
  if ('external' in y) {
    const ch = cur.a ? ` · ${cur.a.replace(/[&<>"]/g, '')}` : '';
    a.innerHTML = `YouTube${ch} · ${h('外链 · 未评鉴', 'External · Unreviewed')}`;
  } else {
    // 点了去这首歌的音乐人页（JOSHUA 2026-10-11，同 iOS YouTubeCredit）；查不到音乐人才去 YouTube 原视频
    // 视频在发行方频道上（TRIBL 等，D-399）：这行写的就是发行方名，点了去发行方页，不去这首的歌手页
    const who = labelOf(cur.id) || cur.a;
    if (who) void artistUrls().then((m) => { const u = m[who]; if (u && st.q[st.i]?.id === cur.id) { a.href = u; a.removeAttribute('target'); } });
    a.innerHTML = 'pinned' in y ? `YouTube · ${h('歌单指定的版本', 'version chosen by this playlist')}` : `YouTube · ${y.channel.replace(/[&<>"]/g, '')} · ${y.user ? h('用户添加', 'added by a user') : h('官方频道', 'official channel')}`;
  }
  ytBox.querySelector('.ytbox-tv')!.innerHTML = h('电视', 'TV');
  const ytGrp = ytBox.querySelector<HTMLButtonElement>('.ytbox-grp')!;
  ytGrp.hidden = !!st.radio || !st.q.length;
  if (!ytGrp.hidden) ytGrp.innerHTML = h('同屏', 'Sync');
  ytBox.querySelector('.ytbox-hide')!.innerHTML = h('收起', 'Hide');
  ytBox.querySelector('.ytbox-sq')!.innerHTML = ytBox.classList.contains('sq') ? '16:9' : '1:1';
  ytBox.querySelector('.ytbox-fs')!.innerHTML = h('全屏', 'Full screen');
  ytBox.querySelector('.ytbox-fx')!.setAttribute('aria-label', h('退出全屏', 'Exit full screen'));
  placeYt();
  ytH(); // 后台标签页不跑 ResizeObserver，这里同步量一次
}
// 放在底部播放条正上方（手机上播放条在底部导航上面，高度不一样，按实际位置算）
// 页面里有视频槽（电台页 [data-yt-slot]，D-324）且看得见：视频框贴着槽放（槽是 sticky，滚动时钉在顶上），不再浮在角落
function placeYt() {
  const root = document.documentElement;
  const slot = document.querySelector<HTMLElement>('[data-yt-slot]');
  const inSlot = !ytBox.hidden && !!slot?.offsetParent && !root.classList.contains('pl-open');
  root.classList.toggle('yt-slot', inSlot);
  if (inSlot) {
    const r = slot!.getBoundingClientRect();
    const w = slot!.closest('[data-page="radio"]:not([data-training])') ? r.width
      : ytBox.classList.contains('portrait') ? Math.min(r.width, 340, Math.max(240, innerHeight - 240) * 9 / 16)
      : ytBox.classList.contains('sq') && innerWidth > 700 ? Math.min(r.width, innerHeight * 0.45) : r.width;
    Object.assign(ytBox.style, { top: `${r.top}px`, left: `${r.left + (r.width - w) / 2}px`, width: `${w}px` });
    autoWide();
    return;
  }
  Object.assign(ytBox.style, { top: '', left: '', width: '', bottom: '' });   // 放在上面（JOSHUA 2026-10-11），位置全交给 global.css
}
addEventListener('resize', () => { if (!ytBox.hidden) placeYt(); });
addEventListener('scroll', () => { if (document.documentElement.classList.contains('yt-slot')) placeYt(); }, { passive: true, capture: true });
addEventListener('tovcore:player', () => setTimeout(() => { if (!ytBox.hidden) placeYt(); else autoWide(); }, 0)); // 电台页收到同一事件才显示槽，等它画完再量
// ClientRouter 换页会重置 html class；等新电台画完槽，再恢复视频状态与位置（暂停时也要做）。
document.addEventListener('astro:page-load', () => { setTimeout(paintYt, 0); });
// 别人发来的「复制链接」（D-328）：/song/<id>/?play=1 打开就把这首放进播放器、打开正在播放（浏览器不让自动出声就点一下播放）
document.addEventListener('astro:page-load', () => {
  const u = new URL(location.href);
  if (u.searchParams.get('play') !== '1' || !u.pathname.startsWith('/song/')) return;
  u.searchParams.delete('play');
  history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  const el = document.querySelector<HTMLElement>('.btn[data-play][data-track]') ?? document.querySelector<HTMLElement>('[data-play][data-track]');
  const tr = el && trackOf(el);
  if (!tr || !canPlay(tr)) return;
  if (current()?.id !== tr.id) playNow([tr], 0, { shuffle: false });
  document.querySelector<HTMLElement>('[data-pl-open]')?.click();
});
/** 进横屏全屏（电台页右边那列的全屏键，JOSHUA 2026-10-27「网站也可以有点击模仿手机电台横屏」）：放视频 = 视频全屏层；放音频 = 电台全屏页（同 D-396），
 *  两种都叠字幕 / 模糊层；电脑上调浏览器全屏（这是点击，浏览器让开），手机能转就转横 */
/** 将当前正在播放队列一键发送到电视大屏 */
export function castCurrentToTv(titleHint?: string) {
  if (!st.q.length) return toast(t('当前没有正在播放的歌曲', 'Nothing is playing right now'));
  openTvCastForQueue(st.q, st.i, titleHint || (st.radio ? t('我的电台', 'My radio') : t('小组播放队列', 'Group queue')));
}
export function enterFull() {
  if (!current()) return;
  ytFolded = false;
  ytFull(true);
  emit();
}
/** 退出全屏（电台全屏页右上角的退出键用） */
export function exitFull() {
  if (ytAuto) { ytAuto = false; ytAutoDismissed = true; }
  const wasFull = !!document.fullscreenElement;
  ytFull(false); // 清 yt-full / a-full 并退浏览器全屏
  emit(); // 视频框放回槽位（paintYt/placeYt）
  // 「返回列表」名副其实（复验反馈）：等全屏尺寸恢复（exitFullscreen 完成 + 双 rAF）再滚，
  // 列表首项进视野，不只停在播放器
  const go = () => requestAnimationFrame(() => requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>('.rd-home-song') ?? document.querySelector<HTMLElement>('.rd-home') ?? document.querySelector<HTMLElement>('[data-tracks]');
    if (!el) return;
    const top = el.getBoundingClientRect().top + scrollY - innerHeight * 0.35;
    scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }));
  if (wasFull && document.fullscreenElement) document.exitFullscreen().then(go).catch(go);
  else go();
}
/** 视频框 1:1 / 16:9（记在本机）；电台页放音频时的黑框也跟它（D-410） */
export const videoSquare = () => ytBox.classList.contains('sq');
export function setVideoSquare(sq: boolean) {
  ytBox.classList.remove('portrait');
  ytBox.classList.toggle('sq', sq);
  try { localStorage.removeItem('tovcore:videoAspect'); } catch {}
  try { localStorage.setItem('tovcore:videoSquare', sq ? '1' : '0'); } catch {}
  emit();
}
export const videoAspect = () => ytBox.classList.contains('portrait') ? 'portrait' : videoSquare() ? 'square' : 'original';
export function cycleVideoAspect() {
  const next = videoAspect() === 'original' ? 'square' : videoAspect() === 'square' ? 'portrait' : 'original';
  ytBox.classList.toggle('sq', next === 'square');
  ytBox.classList.toggle('portrait', next === 'portrait');
  try { localStorage.setItem('tovcore:videoSquare', next === 'square' ? '1' : '0'); localStorage.setItem('tovcore:videoAspect', next); } catch {}
  emit();
}
ytBox.addEventListener('click', (e) => {
  const tg = e.target as HTMLElement;
  if (tg.closest('.ytbox-tv')) return castCurrentToTv();
  if (tg.closest('.ytbox-grp')) { void import('./group-host-web').then((m) => m.openWebGroupShareForCurrentQueue()); return; }
  if (tg.closest('.ytbox-sq')) return setVideoSquare(!videoSquare());
  if (tg.closest('.ytbox-fs')) return ytFull(true);
  if (tg.closest('.ytbox-fx')) { if (ytAuto) { ytAuto = false; ytAutoDismissed = true; } return ytFull(false); }
  if (!tg.closest('.ytbox-hide')) return;
  ytFolded = true;
  yt.pause();
  emit();
});

// ---- 读状态（给界面用）----
/** 视频字幕开 / 关（D-400，默认关） */
export const captions = () => captionsOn();
export function setCaptions(on: boolean) { yt.setCaptions(on); emit(); }
export const queue = () => st.q;
export const index = () => st.i;
/** 跳到队列第 i 首放（横屏全屏的播放队列侧栏用） */
export function jumpTo(i: number) { if (i < 0 || i >= st.q.length) return; loadedId = ''; load(i, true); }
export const current = (): Track | null => st.q[st.i] ?? null;
/** 正在放的爱赞美 mp3 编号；放 YouTube / 原创诗歌 / 外部音频 / 没在放 = ''（带时间轴歌词只认这个，D-414） */
/** 正在放的 YouTube 视频号（D-421 歌词带用）；放音频 / 没在放 = 空 */
export const currentVideo = () => { const c = current(); return c && isYt() ? trackYt(c)?.id ?? '' : ''; };
export const mp3Id = () => { const c = current(); return c && !c.u && !isCustomTrackId(c.id) && !isYt() ? audioId(c.id) : ''; };
export const isPlaying = () => isYt() ? !yt.paused : !audio.paused && !audio.ended;
export const mode = () => ({ shuffle: st.shuffle, repeat: st.repeat });
/** 给界面读进度：转发正在用的那个引擎（mp3 或 YouTube）的 currentTime / duration 和 timeupdate / durationchange 事件 */
class Media extends EventTarget {
  get currentTime() { return eng.currentTime; }
  get duration() { return eng.duration; }
  get paused() { return eng.paused; }
}
export const media = new Media();
/** 播放速度：电台横屏按住画面 = 2 倍速，松手回 1 倍（JOSHUA 2026-10-22「点按住快进」） */
export function setRate(r: number) { currentRate = r; deckA.playbackRate = r; deckB.playbackRate = r; yt.playbackRate = r; }
for (const src of [deckA, deckB, yt] as EventTarget[])
  for (const ev of ['timeupdate', 'durationchange']) src.addEventListener(ev, () => { if (src === eng) media.dispatchEvent(new Event(ev)); });

function armAudioStall(tr: Track) {
  clearAudioStall();
  const list = srcs(tr);
  if (list.length <= 1) return;
  const snapId = tr.id;
  audioStallTimer = window.setTimeout(() => {
    audioStallTimer = 0;
    if (eng !== audio || loadedId !== snapId || audio.paused || audio.readyState >= 3 || audio.currentTime > 0) return;
    if (++srcTry < list.length) {
      noteSrcFailed(list[srcTry - 1]);
      audio.preload = 'auto';
      audio.src = list[srcTry];
      audio.play().catch(() => {});
    }
  }, 3200);
}

function preloadUpcoming() {
  if (!st.q.length) return;
  const nextIdx = st.i + 1 < st.q.length ? st.i + 1 : st.repeat === 'all' && st.q.length > 1 ? 0 : -1;
  if (nextIdx < 0) return;
  const nextTr = st.q[nextIdx];
  if (!nextTr) return;
  if (trackYt(nextTr)) { warmYtApi(); return; }
  const nextUrl = srcs(nextTr)[0];
  if (!nextUrl || preloadedSrc === nextUrl) return;
  preloadedSrc = nextUrl;
  standby.preload = tvModeOn() ? 'metadata' : 'auto';   // 电视上只预热下一首的连接/时长，不整首预缓冲跟正在播的抢带宽（切歌时 play() 照常拉流）；非电视不变
  standby.src = nextUrl;
  standby.load();
}

// ---- 放哪一首 ----
export function load(i: number, play: boolean, at = 0) {
  const tr = st.q[i];
  if (!tr) return;
  st.i = i;
  const y = trackYt(tr);
  if (y && lyricsHidden(tr.id)) yt.setCaptions(false);
  if (loadedId !== tr.id) {
    loadedId = tr.id;
    preloadedForId = '';
    srcTry = 0;
    clearAudioStall();
    if (y) {
      audio.pause();
      eng = yt;
      if (play) ytFolded = false;
      // 外部 YouTube 无站内/自备歌词时自适应允许 YouTube 原生 CC；曲库歌曲维持 D-400 默认关闭
      const allowNativeCc = isYtExtId(tr.id) && !tr.lyr && !lyricsHidden(tr.id);
      yt.load(y.id, play, at, { allowNativeCc });
    } else {
      if (isYt()) yt.stop();
      const primarySrc = srcs(tr)[0] || '';
      if (!at && primarySrc && preloadedSrc === primarySrc && standby.src === primarySrc) {
        audio.pause();
        const prev = audio;
        audio = standby;
        standby = prev;
        preloadedSrc = '';
        audio.playbackRate = currentRate;
        audio.currentTime = 0;
        eng = audio;
      } else {
        eng = audio;
        audio.preload = play ? 'auto' : 'metadata';
        audio.playbackRate = currentRate;
        if (primarySrc && audio.src !== primarySrc) audio.src = primarySrc;
        if (at) {
          if (audio.readyState >= 1) audio.currentTime = at;
          else audio.addEventListener('loadedmetadata', () => { if (eng === audio && loadedId === tr.id) audio.currentTime = at; }, { once: true });
        }
      }
      if (play) armAudioStall(tr);
    }
  } else if (!y && play) {
    audio.preload = 'auto';
    armAudioStall(tr);
  }
  setMeta(tr);
  if (play) { if (y) ytFolded = false; eng.play().catch(() => {}); }
  emit();
  tickReco(); // 换歌当场告诉记录器（这次换歌的原因跟着排进去）
  void topUp();
  if (tr.f === RADIO && st.radio) queueMicrotask(() => void skipIfNoTimed(tr.id));   // 歌词开着（D-463）：每首开播再查一次
}

/** 切音源：当前这首两个源都有就从原位置换过去接着放 */
export function setSrc(p: Src) {
  if (p === srcPref) return;
  srcPref = p;
  try { localStorage.setItem('tovcore:src', p); } catch {}
  const cur = current();
  if (cur && bothSources(cur.id) && loadedId === cur.id) {
    const playing = isPlaying(), at = eng.currentTime || 0;
    eng.pause();
    loadedId = '';
    load(st.i, playing, at);
  } else emit();
}

// 定时关闭（D-351，同 iOS / 安卓）：到点暂停；afterSong = 放完这首就停。只管这一次，不存
let sleepAt = 0, sleepSong = false, sleepTimer = 0;
export const sleep = () => ({ at: sleepAt, afterSong: sleepSong });
export function setSleep(min: number | null) {
  clearTimeout(sleepTimer); sleepSong = false;
  sleepAt = min ? Date.now() + min * 60_000 : 0;
  if (min) sleepTimer = window.setTimeout(sleepFire, min * 60_000);
  emit();
}
export function setSleepAfterSong() { setSleep(null); sleepSong = true; emit(); }
function sleepFire() {
  setSleep(null);
  if (!eng.paused) eng.pause();
  toast(t('定时到了，已暂停', 'Sleep timer ended — paused'));
}

export function toggle() {
  if (!current()) return;
  if (loadedId !== current()!.id) return load(st.i, true, st.pos);
  if (eng.paused) { if (isYt()) ytFolded = false; eng.play().catch(() => {}); emit(); } else eng.pause();
}
/** origin：这次换歌是谁做的（个性化推荐第 4 步）——页面上的下一首 IN_APP、锁屏 / 耳机 MEDIA_SESSION；auto = 放完 / 放不了自己跳 */
export function next(auto = false, origin = 'IN_APP') {
  if (!st.q.length) return;
  if (!auto) SkipIntent.mark(origin);
  if (auto && st.repeat === 'one') { eng.currentTime = 0; eng.play().catch(() => {}); return; }
  if (st.i + 1 < st.q.length) return load(st.i + 1, true);
  if (st.repeat === 'all' || !auto) return load(0, auto ? true : !eng.paused);
  eng.pause(); // 放到最后一首就停
  emit();
}
export function prev(restart = true) {
  if ((restart && eng.currentTime > 3) || st.i === 0) { eng.currentTime = 0; return; }
  SkipIntent.mark('PREV');
  load(st.i - 1, true);
}
export const jump = (i: number) => { if (i !== st.i) SkipIntent.mark('IN_APP_PICK'); load(i, true); };
export const seek = (sec: number) => { if (isFinite(sec)) eng.currentTime = sec; };

// 随机权重（D-255，同 iOS / 安卓，取最大）：我多听的歌 4；多听的音乐人、我跟随的人多听的 2；
// 我多听过的歌的同音乐人 1.5；其他 1。多听的歌是谁唱的查搜索索引（没载完就只看队列里有的）
export let idx: Map<string, Row> | null = null;
export const setIdx = (m: Map<string, Row> | null) => { idx = m; };
/** 弱提示（同安卓 Player.hint）：底部播放条歌手那行换成一行淡字，几秒后自己消失 */
let playIdsSeq = 0;
/** 零等待按编号起播：未载完 1.7MB 搜索索引前同步起播音频流（保住移动端点击手势并省去 2s 索引等待），完整标题/封面后台就地回填 */
export async function playIds(
  ids: string[],
  opts: { startId?: string; shuffle?: boolean; from?: string; vids?: Record<string, string>; ext?: ExtTrackMap; openYtSheet?: boolean } = {},
): Promise<void> {
  const cleanIds = ids.filter(Boolean);
  if (!cleanIds.length) return;
  if (opts.startId && !opts.shuffle && current()?.id === opts.startId) { toggle(); return; }
  const seq = ++playIdsSeq;
  const local = localPlaylistMeta();
  const mergedVids = { ...local.vids, ...(opts.vids ?? {}) };
  const mergedExt: ExtTrackMap = { ...local.ext, ...(cleanExtMap(opts.ext) ?? {}) };

  let startedSync = false;
  if (!idx) {
    const stubs = cleanIds.map((id) => buildSyncStub(id, mergedVids, mergedExt)).filter((x): x is Track => !!x);
    const startIdx = opts.startId ? stubs.findIndex((x) => x.id === opts.startId) : 0;
    if (stubs.length > 0 && (opts.shuffle || !opts.startId || startIdx >= 0)) {
      startedSync = true;
      playNow(stubs, Math.max(0, startIdx), { shuffle: Boolean(opts.shuffle), ...(opts.from ? { from: opts.from } : {}) });
      if (opts.openYtSheet && stubs.some((x) => Boolean(trackYt(x))) && !document.documentElement.classList.contains('pl-open')) {
        document.querySelector<HTMLElement>('[data-pl-open]')?.click();
      }
    }
  }

  const tracks = await tracksFromIds(cleanIds, opts.vids ?? {}, opts.ext ?? {});
  if (seq !== playIdsSeq) return;
  if (!tracks.length) {
    if (!startedSync) toast(t('这些歌暂时没有音源', 'No audio for these songs yet'));
    return;
  }
  if (startedSync) {
    const byId = new Map(tracks.map((x) => [x.id, x]));
    st.q = st.q.map((item) => {
      const rich = byId.get(item.id);
      return rich ? { ...rich, ...(item.f ? { f: item.f } : {}), ...(item.u ? { u: item.u } : {}), ...(item.x ? { x: item.x } : {}) } : item;
    });
    const cur = current();
    if (cur) setMeta(cur);
    emit();
    return;
  }
  const at = opts.startId ? tracks.findIndex((x) => x.id === opts.startId) : 0;
  playNow(tracks, Math.max(0, at), { shuffle: Boolean(opts.shuffle), ...(opts.from ? { from: opts.from } : {}) });
  if (opts.openYtSheet && tracks.some((x) => Boolean(trackYt(x))) && !document.documentElement.classList.contains('pl-open')) {
    document.querySelector<HTMLElement>('[data-pl-open]')?.click();
  }
}

// ---- 音频事件 ----
function failed(src: Eng) {
  if (!loadedId || src !== eng) return;
  clearAudioStall();
  const tr = st.q.find((x) => x.id === loadedId);
  // YouTube Error 101 / 150：版权方禁止站外嵌入播放
  if (src === yt && (yt.lastError === 101 || yt.lastError === 150)) {
    if (tr && !isYtExtId(tr.id) && audioId(tr.id)) {
      yt.stop();
      eng = audio;
      srcTry = 0;
      audio.preload = 'auto';
      audio.src = srcs(tr)[0];
      armAudioStall(tr);
      audio.play().catch(() => {});
      toast(t('该视频作者禁止嵌入播放，已自动切换为站内音频', 'Embedding disabled by video owner — switched to audio'));
      emit();
      return;
    }
    if (tr && isYtExtId(tr.id)) {
      reportEmbedBlocked(tr.id);
      toast(t('该 YouTube 视频禁止站外嵌入播放，请换一个版本或改用音频链接', 'Video owner disabled embedding — try another version or audio link'));
      if (++fails >= 3) { fails = 0; emit(); return; }
      SkipIntent.mark('SOURCE_ERROR');
      next(true);
      return;
    }
  }
  const list = tr ? srcs(tr) : [];
  if (src === audio && ++srcTry < list.length) {
    noteSrcFailed(list[srcTry - 1]);
    audio.preload = 'auto';
    audio.src = list[srcTry];
    audio.play().catch(() => {});
    return;
  }
  if (++fails >= 3) { fails = 0; toast(t('连着几首都放不了，先停下', 'Several songs failed to play. Stopped for now')); emit(); return; }
  toast(t('这首暂时放不了，跳到下一首', 'Couldn’t play this one. Skipping'));
  SkipIntent.mark('SOURCE_ERROR');
  next(true);
}
let lastSave = 0;
let rememberedId = '';
let historyRecordedId = '';
let preloadedForId = '';
for (const src of [deckA, deckB, yt] as Eng[]) {
  const mine = (fn: () => void) => () => { if (src === eng) fn(); };
  src.addEventListener('error', () => failed(src));
  src.addEventListener('canplay', mine(() => clearAudioStall()));
  // A replay or resumed listen can update history again; clearing history during playback stays cleared until then.
  src.addEventListener('playing', mine(() => { clearAudioStall(); historyRecordedId = ''; fails = 0; emit(); tickReco(); }));
  src.addEventListener('pause', mine(() => { clearAudioStall(); emit(); tickReco(); }));
  src.addEventListener('ended', mine(() => {
    clearAudioStall();
    // 爱赞美没音频的歌回一个不到 1 秒的空 mp3（名单漏掉的新歌）：说一声再跳，别悄悄换歌
    if (src === audio && !current()?.u && audio.duration < 3) toast(t('这首爱赞美暂无音源，跳到下一首', 'No audio for this song. Skipping'));
    recoTransition('AUTO');
    if (sleepSong) return sleepFire();  // 定时：放完这首就停（D-351）
    next(true);
  }));
  src.addEventListener('timeupdate', mine(() => {
    if (Date.now() - lastSave > 5000) { lastSave = Date.now(); st.pos = eng.currentTime; save(); }
    if (Date.now() - lastTick >= 1000) { tickReco(); topUp(); }
    // 放出声音 3 秒以上记听歌历史；待首段缓冲充裕（>=20s 缓冲余量或播满 15s）后再后台存离线整首与预缓冲下一首，避免开播瞬间抢跨洋带宽
    const cur = current();
    if (cur && !isCustomTrackId(cur.id) && cur.id === loadedId && historyRecordedId !== loadedId && !src.paused && eng.currentTime > 3) {
      historyRecordedId = loadedId;
      recordListening(cur);
    }
    if (cur && cur.id === loadedId && !src.paused && eng.currentTime > 4 && preloadedForId !== loadedId) {
      preloadedForId = loadedId;
      preloadUpcoming();
    }
    if (src === audio && cur && !cur.u && cur.id === loadedId && rememberedId !== loadedId && audio.currentTime > 3 && !tvModeOn()) {   // 电视上不后台整首下载存离线，免得跟正在播的抢带宽；退出 TV 后同一首仍会补存（rememberedId 未标记）
      const bufEnd = audio.buffered.length ? audio.buffered.end(audio.buffered.length - 1) : 0;
      if (audio.currentTime > 15 || bufEnd >= Math.min(audio.duration || 60, audio.currentTime + 20)) {
        rememberedId = loadedId;
        remember(cur, audio.currentSrc, audioId(cur.id));
      }
    }
    if ('mediaSession' in navigator && eng.duration && isFinite(eng.duration)) {
      try { navigator.mediaSession.setPositionState({ duration: eng.duration, position: eng.currentTime, playbackRate: 1 }); } catch {}
    }
  }));
}

// ---- 锁屏 / 耳机按键 ----
export function setMeta(tr: Track) {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: tr.t, artist: tr.a, album: t('唱到', 'TovCore'),
    artwork: [{ src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }], // 封面是代码画的（D-91），锁屏用 logo
  });
}
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const on = (a: MediaSessionAction, fn: MediaSessionActionHandler) => { try { ms.setActionHandler(a, fn); } catch {} };
  on('play', () => toggle());
  on('pause', () => eng.pause());
  on('previoustrack', () => { SkipIntent.markExternal('PREV'); prev(); });
  on('nexttrack', () => next(false, 'MEDIA_SESSION'));
  on('seekto', (d) => seek(d.seekTime ?? 0));
}

// ---- 页面上的按钮（整站一个委托监听）----
// data-track='{"id","t","a","c"}' 放在按钮上；
// [data-play]：放这首，并把同一个 [data-tracks] 范围里的歌一起排进队列（像音乐 App 点列表里一首）；
// [data-play-all] / [data-shuffle-all]：放范围里全部 / 随机；[data-qnext] 下一首播放；[data-qadd] 加入队列。
const trackOf = (el: Element): Track | null => { try { return JSON.parse((el as HTMLElement).dataset.track || 'null'); } catch { return null; } };
const scopeTracks = (scope: Element) =>
  [...scope.querySelectorAll('[data-track]')]
    .filter((el) => { const li = el.closest<HTMLElement>('[data-sl]'); return !li || getComputedStyle(li).display !== 'none'; }) // 按语言藏起来的歌不进队列（D-120）
    .map(trackOf).filter((x): x is Track => !!x && canPlay(x))
    .filter((x, k, a) => a.findIndex((y) => y.id === x.id) === k);

// 手指按下播放控件瞬间（早于 click 约 80-150ms）提前预热跨洋 TLS 连接池
document.addEventListener('pointerdown', (e) => {
  const el = (e.target as HTMLElement | null)?.closest?.('[data-play],[data-play-ids],[data-play-all],[data-shuffle-all],[data-rd-start],.rd-hb,[data-pl-toggle],[data-pk-try],[data-pk-play],[data-cs-play],[data-cs-home-play],[data-mu-cs-play],[data-flow-play]');
  if (el) { warmAudioOrigin(); void ensureAudioMap().catch(() => {}); }
}, { passive: true });

// [data-play-ids="编号,编号"]（或空值 + 外层 [data-ids]）：只有编号的列表（歌单是浏览器里画的），可带 data-start（从哪首开始）、data-shuffle
document.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-play-ids]');
  if (!el) return;
  e.preventDefault();
  const ids = el.dataset.playIds || el.closest<HTMLElement>('[data-ids]')?.dataset.ids || ''; // 空值 = 用外层 [data-ids] 那张列表
  // 歌单指定的视频（D-315）：按钮或外层列表上的 data-play-vids='{"歌id":"视频id"}'
  let vids: Record<string, string> = {};
  try { vids = JSON.parse(el.dataset.playVids || el.closest<HTMLElement>('[data-play-vids]')?.dataset.playVids || '{}') ?? {}; } catch { /* 坏的就当没有 */ }
  let ext: ExtTrackMap = {};
  try { ext = cleanExtMap(JSON.parse(el.dataset.playExt || el.closest<HTMLElement>('[data-play-ext]')?.dataset.playExt || '{}')) ?? {}; } catch { /* 坏的就当没有 */ }
  void playIds(ids.split(',').filter(Boolean), {
    ...(el.dataset.start ? { startId: el.dataset.start } : {}),
    shuffle: el.hasAttribute('data-shuffle'),
    vids,
    ext,
    openYtSheet: true,
  });
});

document.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-play],[data-play-all],[data-shuffle-all],[data-qnext],[data-qadd]');
  if (!el) return;
  e.preventDefault();
  const tr = trackOf(el);
  const scope = el.closest('[data-tracks]');
  if (el.hasAttribute('data-play')) {
    if (!tr) return;
    if (current()?.id === tr.id) return toggle();
    const list = scope ? scopeTracks(scope) : [tr];
    return playNow(list, Math.max(0, list.findIndex((x) => x.id === tr.id)), { shuffle: false });
  }
  if (el.hasAttribute('data-play-all') || el.hasAttribute('data-shuffle-all')) {
    const box = el.dataset.scope ? document.querySelector(el.dataset.scope) : scope;
    const list = box ? scopeTracks(box) : [];
    if (!list.length) return toast(t('这里的歌暂时没有音源', 'No audio for these songs yet'));
    return playNow(list, -1, { shuffle: el.hasAttribute('data-shuffle-all') });
  }
  if (!tr) return;
  if (el.hasAttribute('data-qnext')) playNext([tr]); else addToQueue([tr]);
});

// 「能播放 / 能后台听」是听歌用的：不再听、屏蔽音乐人的歌在列表里标 data-mute，CSS 在这两档藏掉；「全部」照列（D-231）
const markMuted = () => document.querySelectorAll<HTMLElement>('.slf > li').forEach((li) => {
  const id = li.querySelector<HTMLElement>('[data-add]')?.dataset.add ?? '';
  const mute = (id ? songBlocked(id, li.dataset.ar) : isBlocked(li.dataset.ar)) || (!!id && (hasMark('skip', id) || (followedSkip(id) && !hasMark('more', id))));
  if (mute) li.dataset.mute = ''; else delete li.dataset.mute;
});
document.addEventListener('astro:page-load', markMuted);
window.addEventListener('tovcore:store', markMuted);
markMuted();
// 屏蔽了东西的（D-399）：先拉推荐池，才知道每首的发行方 / feat，拉到再标一遍
if (marked('block').length || marked('blockLabel').length) void loadPool().then(markMuted);

// 刷新后把上次的队列接上（停在原来的位置，不自动出声；空闲时预热首曲元数据与连接池，点播放秒出声）
if (st.q.length) {
  st.i = Math.min(st.i, st.q.length - 1);
  setMeta(st.q[st.i]);
  setTimeout(() => {
    warmAudioOrigin();
    if (loadedId || !st.q.length) return;
    const cur = st.q[st.i];
    if (!cur) return;
    if (trackYt(cur)) warmYtApi();
    else {
      const u = srcs(cur)[0];
      if (u) { audio.preload = 'metadata'; audio.src = u; }
    }
  }, 250);
} else {
  setTimeout(warmAudioOrigin, 350);
}
// 空闲预热电台推荐池，避免首次点电台时才现拉 1.1MB 池文件
setTimeout(() => { void loadPool().catch(() => {}); }, 700);


// ---- 个性化推荐（D-260～D-277，规则在 lib/reco.ts，浏览器这层在 scripts/reco.ts）----
/** 进队列时记下从哪个推荐入口来的（空 = 自己点的），只有推荐入口里的跳过算「推错」 */
export function tag(x: Track, from?: string): Track { const { f: _f, ...rest } = x; return from ? { ...rest, f: from } : rest; }
let lastTick = 0;
/** 播放事件（第 3 步）：进度、暂停、换歌都喂给记录器；按顺序串着跑 */
export function tickReco() {
  lastTick = Date.now();
  const cur = loadedId ? current() : null, d = eng.duration;
  recoTick(cur && !cur.u && !isCustomTrackId(cur.id) ? cur.id : null, !!cur && isPlaying(), Math.round((eng.currentTime || 0) * 1000), isFinite(d) ? Math.round(d * 1000) : 0, isYt() ? 'YOUTUBE' : 'MP3', cur?.f ?? '');
}
setInterval(() => { tickReco(); maybeSync(); }, 3000); // 没有进度事件时（暂停、清空）也跟上
addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { recoFlush(); kickSync(); } });
kickSync(); // 开页面报一次、拉回别的设备的口味（第 10–11 步）
refreshSnap(true);
setIsRadio(() => !!st.radio);
if (pickOn()) void songIndex().then((m) => { idx = m; emit(); }).catch(() => {});
setRadioRedirect(() => void refreshRadio(true)); // 电台里连跳两首就换方向（第 7 步）
/** 低分那份推荐池晚到（D-465）：神学分选了 6 分以上 / 不限、在放我的电台，就把后面的歌按并进来的池子重换 */
addEventListener('tovcore:pool', () => {
  if (st.radio && current() && !pickMode() && radioFilterTheo(radioFilter()) < RECO_MIN_THEOLOGY) void refreshRadio(true);
});

