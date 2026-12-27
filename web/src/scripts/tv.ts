// 电视浏览器 TV 模式（D-397）：电台整屏放，有视频放全屏视频，没视频是电台全屏页；下面一排控制栏平时藏起，
// 遥控器任意键 / 鼠标动 / 触屏叫出，5 秒没动作淡出。手机可输数字遥控码当遥控器（/remote，同 D-220 的配对）。
// 层挂在 <html> 下、<body> 外面（同 player.ts 的视频框），TV 模式时 <body> 整个藏掉。Base.astro 决定什么时候 show / hide。
import { t, lang as uiLang } from './i18n';
import * as P from './player';
import { loadTvSongVerse, type TvVerseCard } from '../lib/tv-scripture';
import { paintCover } from '../lib/tier';
import { radioFilterToggle, radioFilterTimed, radioFilterWithTheo, radioFilterTheo, nextTheo, RF_THEO_STEPS, RF_DEFAULT_THEO } from '../lib/reco';
import { loadTimed } from './reco';
import { toast, hasMark, toggleMark, listenLists, setlists, getPlaylist, plName, addToPlaylist, createPlaylist, updatePlaylist } from './store';
import { cleanExtMap, type ExtTrackMap } from '../lib/ext-tracks';
import { getClient, getUser, onAuthChange } from './auth';
import { signOutAndClear } from './sync';
import { announcePin } from './remotepair';
import { openRelayChannel } from '../lib/relayChannel';
import { mountTvLyrics, tvLyricsOn, setTvLyrics, lyricSize, lyricBlur, cycleLyricSize, cycleLyricBlur, cycleLyricPos, lyricPos, landStyle, toggleLandStyle } from './tvlyrics';
import { isTvUA } from '../lib/tvdetect';
import qrcode from 'qrcode-generator';
import { esc, GATE_CSS, TV_HTML, DIGIT_SHORTCUTS, extFromTrack, tvName, posName, blurName, theoName, fixedPin, playIcon } from './tv/consts';

const root = document.documentElement;
const HIDE_MS = 5000;
const BACK_KEYS = new Set(['Escape', 'Backspace', 'GoBack', 'BrowserBack', 'XF86Back']);
const BACK_CODES = new Set([10009, 461]);   // 三星 Tizen / LG webOS 的返回键

let box: HTMLDivElement | null = null;
let started = false, autoTried = false, autoBlocked = false, hideTimer: ReturnType<typeof setTimeout> | undefined;
let stageMode = false;
let stageCustomScripture = '';
let verseOn = (() => { try { return localStorage.getItem('tovcore:tv-verse') !== '0'; } catch { return true; } })();
let verseSongKey = '';
let activeVerseCard: TvVerseCard | null = null;
const VERSE_SHOW_MS = 8000;
let verseFadeTimer: number | undefined;
let verseActiveKey = '';

function resetVerseFade(vBox: HTMLElement, key: string) {
  if (verseFadeTimer !== undefined) {
    clearTimeout(verseFadeTimer);
    verseFadeTimer = undefined;
  }
  verseActiveKey = key;
  vBox.classList.remove('faded');
  if (!key) return;
  verseFadeTimer = window.setTimeout(() => {
    verseFadeTimer = undefined;
    if (verseActiveKey === key) vBox.classList.add('faded');
  }, VERSE_SHOW_MS);
}
let castGateTimer: ReturnType<typeof setTimeout> | undefined;
let pin = '', remote: { send: (s: object) => void } | null = null;

const $ = <T extends HTMLElement = HTMLElement>(s: string) => box!.querySelector<T>(s)!;
const shown = () => !!box && !box.hidden;


function hideCastGate() {
  clearTimeout(castGateTimer);
  const g = box?.querySelector<HTMLElement>('.tvx-gate');
  if (g) g.hidden = true;
}

function showCastGate() {
  if (!box || !shown() || P.isPlaying() || !P.current()) return;
  const g = $('.tvx-gate');
  const btn = $<HTMLButtonElement>('.tvx-gate-btn');
  btn.textContent = t('按遥控器 OK 开始播放', 'Press OK on remote to start playback');
  g.hidden = false;
  btn.focus();
}

function build() {
  const gst = document.createElement('style');
  gst.textContent = GATE_CSS;
  document.head.appendChild(gst);
  box = document.createElement('div');
  box.className = 'tvx';
  box.hidden = true;
  box.innerHTML = TV_HTML;
  root.appendChild(box);
  mountTvLyrics(box);   // 我们的歌词，像字幕一样在下方（D-430）
  box.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-a]');
    if (b) void act(b.dataset.a!, b.dataset.v);
  });
  document.addEventListener('keydown', onKey, true);
  for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, fsHint);
  for (const ev of ['mousemove', 'pointerdown', 'touchstart', 'wheel']) document.addEventListener(ev, () => { if (shown() && started) showBar(false); }, { passive: true });
  // 不在全屏时（刚进来浏览器没让全屏、或返回键退出了全屏），第一次按键 / 点一下补进全屏（浏览器规定全屏要用户先动一下）
  const leaving = (el: EventTarget | null) => !!(el as HTMLElement | null)?.closest?.('[data-a="exit"]');
  for (const ev of ['keydown', 'pointerdown']) document.addEventListener(ev, (e) => {
    if (shown() && !openingDl && !leaving(ev === 'keydown' ? document.activeElement : e.target)) fullscreen();
  }, true);
  onAuthChange(() => { if (!lg().hidden) openLogin(); });
  for (const ev of ['tovcore:player', 'tovcore:reco', 'tovcore:lang', 'tovcore:store']) addEventListener(ev, () => { if (P.isPlaying()) hideCastGate(); paint(); sendState(); });
  addEventListener('tovcore:store', () => { if (pickerMode && !$('.tvx-picker').hidden) void openPicker(pickerMode); });
  P.media.addEventListener('timeupdate', progress);
  P.media.addEventListener('durationchange', progress);
  void startRemote();
}

/** 进 TV 模式（电台页或本机大屏投屏模式） */
export function showTv(opts?: { stage?: boolean; customScripture?: string }) {
  if (!box) build();
  if (opts?.stage) stageMode = true;
  if (opts?.customScripture !== undefined) stageCustomScripture = opts.customScripture.trim();
  if (!root.classList.contains('tv')) P.setCaptions(false); // 每次进入电视默认关 YouTube 字幕；手动开启仍可用
  root.classList.add('tv');
  box!.hidden = false;
  if (stageMode && !started) {
    started = true;
    hideCastGate();
    box!.classList.add('on');
    if (!P.radio().on && !P.current()) void P.playRadio(P.radio().lane);
    else if (!P.isPlaying()) P.toggle();
    showBar(false);
  } else {
    box!.classList.toggle('on', started);
  }
  paint();
  if (!started) $('.tvx-go').focus();
  fullscreen();
  if (!started && !autoTried && autoPlayable()) autoStart();   // 进 TV 页就全屏（JOSHUA 2026-10-13）；从站内点进来能直接全屏，直接打开网址的等第一次按键
}

/** 从站内歌单 / 歌曲 / 电台一键进入本机电视大屏歌词+经文舞台（配合 Apple TV 镜像或 HDMI，不写本机长期 TV 标记） */
export function enterTvStage(customScripture = '') {
  showTv({ stage: true, customScripture });
}

// 开场两个选择同时出（JOSHUA 2026-10-12「TV打开要自动给你选 下载，还是网页版，要同时出现」）；
// 不倒数、不自动进，开场页也不全屏，点了「进入网页版」才全屏开播（JOSHUA 同日「不要自动进入了，而是需要点……点进入才全屏」，原 7 秒倒计时已作废）
const startButtons = () => [$('.tvx-go')];
/** 离开电台页（投屏 / 遥控页）或关掉 TV 模式 */
export function hideTv() {
  hideCastGate();
  stageMode = false;
  root.classList.remove('tv', 'tv-ui');
  if (box) box.hidden = true;
}

function fullscreen() {
  const el = root as HTMLElement & { webkitRequestFullscreen?: () => void; webkitRequestFullScreen?: () => void };
  if (isFull()) return;
  try { el.requestFullscreen ? el.requestFullscreen().then(fsHint, () => {}) : (el.webkitRequestFullscreen ?? el.webkitRequestFullScreen)?.call(el); } catch {}
  setTimeout(fsHint, 800);
}
const isFull = () => !!(document.fullscreenElement || (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement);
// 自动全屏（JOSHUA 2026-10-28「电视也做自动全屏」）：一打开就要全屏，浏览器多半要按一下键才肯；没成就在角上提示「按 OK 全屏」，进了全屏就收掉
function fsHint() {
  if (!box) return;
  const on = !isFull() && shown();
  let h = box.querySelector<HTMLElement>('.tvx-fs');
  if (!on) { h?.remove(); return; }
  if (!h) { h = document.createElement('p'); h.className = 'tvx-fs'; box.appendChild(h); }
  h.textContent = t('按遥控器 OK 进入全屏', 'Press OK on the remote for full screen');
}

// 所有电视统一使用 Web TV（不再区分安卓电视安装包），一打开即尝试自动开播；浏览器拦截自动发声则退回「按 OK 开始」单键页
const autoPlayable = () => isTvUA(navigator.userAgent);
function autoStart() {
  autoTried = true;
  start();
  setTimeout(() => {
    if (P.isPlaying()) return;
    started = false; autoBlocked = true;
    box!.classList.remove('on');
    root.classList.remove('tv-ui');
    paint();
    $('.tvx-go').focus();
  }, 4000);
}

// 点「进入网页版」：进全屏 + 开播（浏览器规定两样都要用户先按一下）
function start() {
  started = true;
  hideCastGate();
  box!.classList.add('on');
  fullscreen();
  if (!P.radio().on && !P.current()) void P.playRadio(P.radio().lane);
  else if (!P.isPlaying()) P.toggle();
  showBar(true);
}

let openingDl = false;   // 去登录时别再补全屏

function showBar(focus: boolean) {
  root.classList.add('tv-ui');
  if (focus && (!box!.contains(document.activeElement) || document.activeElement === $('.tvx-go'))) $('.tvx-pp').focus();
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hideBar, HIDE_MS);
}
function hideBar() {
  clearTimeout(hideTimer);
  if (!lg().hidden || !$('.tvx-picker').hidden) return;   // 登录卡开着不收
  root.classList.remove('tv-ui');
}

const rowButtons = () => [...box!.querySelectorAll<HTMLElement>('.tvx-row button:not([hidden])')];
function moveFocus(d: 1 | -1) {
  const bs = rowButtons(), i = bs.indexOf(document.activeElement as HTMLElement);
  bs[i < 0 ? 0 : Math.max(0, Math.min(bs.length - 1, i + d))].focus();
}

function onKey(e: KeyboardEvent) {
  if (!shown()) return;
  const k = e.key, back = BACK_KEYS.has(k) || BACK_CODES.has(e.keyCode);
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  // 投屏自动播放被浏览器拦截时的全屏「按 OK 开始播放」遮罩
  if (!$('.tvx-gate').hidden) {
    stop();
    if (back) return hideCastGate();
    return void act('gate-play');
  }
  // 遥控器上的媒体键：随时直接生效（415 播放 / 19 暂停 / 417 快进 / 412 快退，电视浏览器常见键码）
  if (k === 'MediaPlayPause' || k === 'MediaPlay' || k === 'MediaPause' || e.keyCode === 415 || e.keyCode === 19) { stop(); return P.toggle(); }
  if (k === 'MediaTrackNext' || k === 'MediaFastForward' || e.keyCode === 417) { stop(); return P.next(); }
  if (k === 'MediaTrackPrevious' || k === 'MediaRewind' || e.keyCode === 412) { stop(); return P.prev(); }
  if (!lg().hidden) {   // 登录卡开着：左右上下在卡里的键之间换，返回关掉
    stop();
    if (back) return closeLogin();
    if (k.startsWith('Arrow')) {
      const bs = [...lg().querySelectorAll<HTMLElement>('button')], i = bs.indexOf(document.activeElement as HTMLElement);
      const d = k === 'ArrowLeft' || k === 'ArrowUp' ? -1 : 1;
      return bs[i < 0 ? 0 : (i + d + bs.length) % bs.length]?.focus();
    }
    if (k === 'Enter' || k === ' ') (document.activeElement as HTMLElement | null)?.click();
    return;
  }
  if (!$('.tvx-picker').hidden) {
    stop();
    if (back) return closePicker();
    if (k.startsWith('Arrow') || k === 'Tab') {
      const bs = [...$('.tvx-picker').querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const i = bs.indexOf(document.activeElement as HTMLButtonElement);
      const d = k === 'ArrowLeft' || k === 'ArrowUp' || (k === 'Tab' && e.shiftKey) ? -1 : 1;
      const b = bs[(i + d + bs.length) % bs.length];
      b?.focus(); b?.scrollIntoView({ block: 'nearest' });
    } else if (k === 'Enter' || k === ' ') (document.activeElement as HTMLElement)?.click();
    return;
  }
  if (!started) {
    if (back) return;
    stop();
    if (k.startsWith('Arrow')) {   // 左右上下：在「网页版」和「下载 App」之间换，停倒数
      const bs = startButtons().filter((b) => !b.hidden), i = bs.indexOf(document.activeElement as HTMLElement);
      return bs[(i + 1) % bs.length].focus();
    }
    return void act('start');
  }
  // 遥控器数字键 0–9 与底栏 10 颗控制键一一对应
  const n = /^[0-9]$/.test(k) ? +k : e.keyCode >= 96 && e.keyCode <= 105 ? e.keyCode - 96 : -1;
  if (n >= 0 && DIGIT_SHORTCUTS[n]) {
    stop();
    if (e.repeat) return;
    if (root.classList.contains('tv-ui')) {
      showBar(false);
      box!.querySelector<HTMLElement>(`.tvx-row button[data-num="${n}"]`)?.focus();
    }
    const [da, dv] = DIGIT_SHORTCUTS[n];
    return void act(da, dv);
  }
  const ui = root.classList.contains('tv-ui');
  if (!ui) {
    if (back) {
      if (stageMode && k === 'Escape') { stop(); return void act('exit'); }
      return;   // 栏没出来时返回键照浏览器原样
    }
    stop();
    if (k === 'ArrowLeft') return P.prev();
    if (k === 'ArrowRight') return P.next();
    return showBar(true);   // OK / 上下 / 其它键：叫出栏
  }
  showBar(false);   // 有按键就重新计时
  if (back || k === 'ArrowDown') { stop(); return hideBar(); }
  if (k === 'ArrowLeft' || k === 'ArrowRight') { stop(); return moveFocus(k === 'ArrowLeft' ? -1 : 1); }
  if (!box!.contains(document.activeElement)) { stop(); $('.tvx-pp').focus(); }
}

async function act(a: string, v?: string) {
  const r = P.radio();
  const refreshIfMoreOpen = () => {
    if (pickerMode === 'more' && !$('.tvx-picker').hidden) void openPicker('more');
  };
  switch (a) {
    case 'gate-play': {
      hideCastGate();
      fullscreen();
      if (!P.isPlaying()) P.toggle();
      showBar(false);
      return;
    }
    case 'lists': case 'sets': case 'songs': case 'more': return openPicker(a);
    case 'add': {
      const song = P.current();
      if (!song) return;
      addSong = song;
      return openPicker('add');
    }
    case 'add-list': {
      if (!addSong || !v || !getPlaylist(v)) return;
      const added = addToPlaylist(v, [addSong.id]);
      const extEntry = extFromTrack(addSong);
      if (extEntry) {
        updatePlaylist(v, (p) => {
          p.plan = { ...(p.plan ?? { theme: '', text: '', slots: {} }), ext: cleanExtMap({ ...(p.plan?.ext ?? {}), [addSong!.id]: extEntry }) };
        });
      }
      toast(added ? t('已添加到歌单', 'Added to playlist') : t('已在这张歌单中', 'Already in this playlist'));
      return openPicker('add');
    }
    case 'add-new': {
      if (!addSong) return;
      const extEntry = extFromTrack(addSong);
      createPlaylist(t('我的歌单', 'My playlist'), [addSong.id], extEntry ? { theme: '', text: '', slots: {}, ext: cleanExtMap({ [addSong.id]: extEntry }) } : undefined);
      toast(t('已创建歌单并添加歌曲', 'Playlist created and song added'));
      return openPicker('add');
    }
    case 'picker-close': return closePicker();
    case 'pick-list': {
      if (pickerBusy || !v || !getPlaylist(v)) return;
      pickerBusy = true;
      const version = pickerVersion;
      try {
        await P.playLists([v]);
        if (P.radioLists().length === 1 && P.radioLists()[0] === v && !P.favOnly()) {
          const ids = P.pickPlayable();
          const first = ids.includes(P.current()?.id ?? '') ? P.current()!.id : ids[0];
          if (first) await P.playFavFrom(first);
          if (version === pickerVersion) await openPicker('songs');
        }
      } catch { toast(t('暂时无法播放，请重试', 'Could not play. Please try again.')); }
      finally { pickerBusy = false; }
      return;
    }
    case 'pick-song': {
      if (pickerBusy || !v) return;
      pickerBusy = true;
      try {
        if (P.pickOn() && !P.guestName()) {
          if (!P.pickPlayable().includes(v)) return;
          await P.playFavFrom(v);
        } else {
          const i = P.queue().findIndex((x) => x.id === v);
          if (i < 0) return;
          P.jump(i);
        }
        closePicker();
      } catch { toast(t('暂时无法播放，请重试', 'Could not play. Please try again.')); }
      finally { pickerBusy = false; }
      return;
    }
    case 'askbible': return void window.location.assign('https://askbible.me/tv');
    case 'start': return start();
    case 'prev': return P.prev();
    case 'next': return P.next();
    case 'toggle': return r.on || P.current() ? P.toggle() : void P.playRadio(r.lane);
    case 'refresh':
      await (r.on ? P.refreshRadio() : P.playRadio(r.lane));
      toast(t('已换一批推荐', 'Refreshed picks'));
      paint();
      return refreshIfMoreOpen();
    case 'lang':
    case 'src': {   // 视频 / 音频多选，至少留一个（D-327）
      const f = radioFilterToggle(P.playbackFilter(), a === 'lang' ? 'langs' : 'sources', v!);
      if (JSON.stringify(f) !== JSON.stringify(P.playbackFilter())) await P.adjustRadio(r.intent, f);
      paint();
      return refreshIfMoreOpen();
    }
    case 'lane': {  // 慢 / 快多选，两个都选 = 平衡（同 radio.astro）
      const l = r.lane, slow = l !== 'f', fast = l !== 's', mine = v === 's' ? slow : fast;
      const next = mine ? (slow && fast ? (v === 's' ? 'f' : 's') : l) : 'm';
      if (next !== l) await P.switchLane(next);
      paint();
      return refreshIfMoreOpen();
    }
    case 'lean': return;
    case 'acc': if (!$('.tvx-picker').hidden) closePicker(); return openLogin();
    case 'lg-out': await tvLogout(); return closeLogin();
    case 'lg-close': return closeLogin();
    case 'cc': P.setCaptions(!P.captions()); paint(); refreshIfMoreOpen(); return sendState();
    case 'lyrics': setTvLyrics(!tvLyricsOn()); paint(); refreshIfMoreOpen(); return sendState();
    case 'verse': {
      verseOn = !verseOn;
      try { localStorage.setItem('tovcore:tv-verse', verseOn ? '1' : '0'); } catch {}
      if (verseOn) verseActiveKey = '';
      paintVerse();
      paint();
      refreshIfMoreOpen();
      return;
    }
    case 'airplay': {
      if (P.promptAirPlay()) return;
      toast(t('苹果盒子：打开 iPhone / iPad / Mac 控制中心，点「屏幕镜像」或播放器 AirPlay 图标连接 Apple TV', 'On iPhone / iPad / Mac, open Control Center and tap Screen Mirroring or AirPlay to connect to Apple TV'));
      return;
    }
    case 'lsize': cycleLyricSize(v == null ? undefined : Number(v)); toast(t(`字幕大小 ${lyricSize()} 档`, `Lyrics size ${lyricSize()}`)); paint(); refreshIfMoreOpen(); return sendState();
    case 'land': toggleLandStyle(); toast(landStyle() ? t('横屏样式：歌词居中、画面模糊', 'Landscape style: centered lyrics, blurred video') : t('字幕样式：歌词在下方', 'Subtitle style: lyrics at the bottom')); paint(); refreshIfMoreOpen(); return sendState();
    case 'lpos': cycleLyricPos(v == null ? undefined : Number(v)); toast(posName()); paint(); refreshIfMoreOpen(); return sendState();
    case 'blur': cycleLyricBlur(v == null ? undefined : Number(v)); toast(blurName()); paint(); refreshIfMoreOpen(); return sendState();
    case 'timed': {
      if (P.pickOn() && !P.guestName()) { await P.changePickTimed(!P.pickTimed()); paint(); refreshIfMoreOpen(); return sendState(); }
      await loadTimed();
      const f = radioFilterTimed(P.radio().filter);
      await P.adjustRadio(P.radio().intent, f);
      toast(f.timed ? t('只放有滚动歌词的', 'Only songs with synced lyrics') : t('不限有没有滚动歌词', 'Any song, synced lyrics or not'));
      paint(); refreshIfMoreOpen(); return sendState();
    }
    case 'theo': {
      const cur = radioFilterTheo(r.filter), want = v != null && RF_THEO_STEPS.includes(Number(v)) ? Number(v) : nextTheo(cur);
      if (want !== cur) await P.adjustRadio(P.radio().intent, radioFilterWithTheo(P.radio().filter, want));
      toast(theoName(want));
      paint(); refreshIfMoreOpen(); return sendState();
    }
    case 'save': {
      const cur = P.current();
      if (!cur) return;
      const saved = toggleMark('saved', cur.id);
      toast(saved ? t('已收藏', 'Saved') : t('已取消收藏', 'Removed from saved'));
      paint(); return sendState();
    }
    case 'savedmode':
      if (v === 'default' || v === 'skip' || v === 'only') await P.selectSavedMode(v);
      paint();
      if (pickerMode && !$('.tvx-picker').hidden) void openPicker(pickerMode === 'more' ? 'more' : 'songs');
      return sendState();
    case 'favskip': await P.changeFavSkip(!P.favSkip()); paint(); refreshIfMoreOpen(); return sendState();
    case 'fav': await P.changeFavOnly(!P.favOnly()); paint(); refreshIfMoreOpen(); return sendState();
    case 'exit': {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      if (stageMode) {
        const wasStageUrl = new URLSearchParams(location.search).get('tv') === 'stage';
        hideTv();
        if (wasStageUrl) {
          const cleanUrl = new URL(location.href);
          cleanUrl.searchParams.delete('tv');
          history.replaceState(history.state, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
        }
        return;
      }
      try { localStorage.setItem('tovcore:tv', '0'); } catch {}
      location.href = '/';
    }
  }
}

function paintVerse() {
  if (!box) return;
  const vBox = box.querySelector<HTMLElement>('.tvx-verse');
  if (!vBox) return;
  const cur = P.current();
  const refEl = vBox.querySelector<HTMLElement>('.tvx-vref')!;
  const txtEl = vBox.querySelector<HTMLElement>('.tvx-vtxt')!;
  vBox.dataset.pos = lyricPos() === 0 ? 'bottom' : 'top';

  if (!verseOn || !started || !cur) {
    vBox.hidden = true;
    resetVerseFade(vBox, '');
    return;
  }
  if (activeVerseCard) {
    const extra = activeVerseCard.extraCount > 0 ? ` +${activeVerseCard.extraCount}` : '';
    refEl.textContent = `${activeVerseCard.ref}${extra}`;
    const body = uiLang() === 'en'
      ? (activeVerseCard.enText || activeVerseCard.zhText)
      : (activeVerseCard.zhText || activeVerseCard.enText);
    txtEl.textContent = body;
    txtEl.hidden = !body;
    vBox.hidden = false;
    const showKey = `${cur.id}:${activeVerseCard.ref}`;
    if (showKey !== verseActiveKey) resetVerseFade(vBox, showKey);
    return;
  }
  if (stageCustomScripture) {
    refEl.textContent = t('主题经文', 'Scripture');
    txtEl.textContent = stageCustomScripture;
    txtEl.hidden = false;
    vBox.hidden = false;
    const showKey = `${cur.id}:custom`;
    if (showKey !== verseActiveKey) resetVerseFade(vBox, showKey);
    return;
  }
  vBox.hidden = true;
  resetVerseFade(vBox, '');
}

function syncTvVerse(songId: string | undefined) {
  const k = songId ?? '';
  if (k === verseSongKey) {
    paintVerse();
    return;
  }
  verseSongKey = k;
  activeVerseCard = null;
  paintVerse();
  if (!k) return;
  void loadTvSongVerse(k).then((card) => {
    if (verseSongKey !== k) return;
    activeVerseCard = card;
    paintVerse();
  });
}

function paint() {
  if (!box) return;
  if (autoBlocked && !started && P.isPlaying()) { started = true; box.classList.add('on'); }
  const cur = P.current(), playing = P.isPlaying();
  const picking = P.pickOn() && !P.guestName();
  $('.tvx-logo').textContent = `${t('唱到', 'TovCore')} · ${t('电视电台', 'TV Radio')}`;
  $('.tvx-go').textContent = autoBlocked ? t('按 OK 开始', 'Press OK to start') : t('开始播放', 'Start');
  $('.tvx-tip').innerHTML = (autoBlocked
    ? esc(t('按一下遥控器 OK 键开始播放', 'Press OK on the remote to start'))
    : esc(t('手机打开 tovcore.com/r 输入遥控码即可远程选歌', 'Open tovcore.com/r on your phone and enter the code to pick songs remotely')))
    + (pin ? `<br>${pinText()}` : '');
  $('.tvx-pin').innerHTML = pin ? `${esc(t('遥控码', 'Code'))} <b>${pin}</b>` : '';
  $('.tvx-t').textContent = cur?.t ?? t('神学严选敬拜电台', 'Theologically Curated Worship Radio');
  $('.tvx-a').textContent = cur?.a ?? '';
  $('.tvx-bt').textContent = cur?.t ?? '';
  $('.tvx-ba').textContent = [cur?.a ?? '', picking ? P.pickName() : P.favOnly() && !P.guestName() ? t('只放收藏', 'Saved only') : ''].filter(Boolean).join(' · ');
  const cv = $('.tvx-cv');
  if (cur && cv.dataset.id !== cur.id) { cv.dataset.id = cur.id; paintCover(cv, cur.t, cur.g, false); }
  cv.hidden = !cur;
  $('.tvx-pp').innerHTML = playIcon(playing);
  $('.tvx-pp').setAttribute('aria-label', playing ? t('暂停', 'Pause') : t('播放', 'Play'));
  $('.tvx-songs').textContent = picking ? t('选歌 · 歌单', 'Songs · Lists') : t('选歌', 'Songs');
  $('.tvx-songs').setAttribute('aria-pressed', String(picking || (P.favOnly() && !P.guestName())));
  $('.tvx-save').textContent = !!cur && hasMark('saved', cur.id) ? t('✓ 已收藏', '✓ Saved') : t('收藏', 'Save');
  $('.tvx-save').setAttribute('aria-pressed', String(!!cur && hasMark('saved', cur.id)));
  ($('.tvx-save') as HTMLButtonElement).disabled = !cur;
  $('.tvx-lyrb').textContent = t('歌词', 'Lyrics');
  $('.tvx-lyrb').setAttribute('aria-pressed', String(tvLyricsOn()));
  $('.tvx-lpos').textContent = [t('字居上', 'Top'), t('字居中', 'Mid'), t('字居下', 'Bot')][lyricPos()];
  $('.tvx-verse-btn').textContent = t('经文', 'Scripture');
  $('.tvx-verse-btn').setAttribute('aria-pressed', String(verseOn));
  $('.tvx-more').textContent = t('设置', 'Settings');
  $('.tvx-exit').textContent = stageMode ? t('退出大屏', 'Exit') : t('退出', 'Exit');
  syncTvVerse(cur?.id);
  progress();
}

type PickerMode = 'lists' | 'sets' | 'songs' | 'add' | 'more';
let addSong: P.Track | null = null;
let pickerMode: PickerMode | null = null, pickerBusy = false, pickerVersion = 0;
function closePicker() {
  const prevMode = pickerMode;
  pickerVersion++;
  $('.tvx-picker').hidden = true;
  showBar(false);
  (prevMode === 'more' ? $('.tvx-more') : $('.tvx-songs')).focus();
}
async function openPicker(mode: PickerMode) {
  const version = ++pickerVersion;
  const previous = document.activeElement as HTMLElement | null;
  const previousAction = previous?.dataset.a;
  const previousValue = previous?.dataset.v;
  pickerMode = mode;
  $('.tvx-picker').hidden = false;
  clearTimeout(hideTimer);
  const titleMap: Record<PickerMode, string> = {
    songs: P.pickOn() && !P.guestName() ? P.pickName() : t('选歌与歌单', 'Songs & Playlists'),
    lists: t('我的歌单', 'My playlists'),
    sets: t('我的选歌', 'My setlists'),
    add: t('添加到我的歌单', 'Add to my playlist'),
    more: t('电视画面与电台设置', 'Display & Radio Settings'),
  };
  $('#tvx-picker-title').textContent = titleMap[mode];
  $('.tvx-picker-close').textContent = t('完成', 'Done');
  const tabs = $('.tvx-picker-tabs');
  tabs.replaceChildren();
  const showSourceTabs = mode === 'songs' || mode === 'lists' || mode === 'sets';
  tabs.hidden = !showSourceTabs;
  if (showSourceTabs) {
    const addTab = (actName: string, val: string, label: string, pressed: boolean) => {
      const tb = document.createElement('button');
      tb.type = 'button'; tb.className = 'tvx-ch'; tb.dataset.a = actName;
      if (val) tb.dataset.v = val;
      tb.textContent = label; tb.setAttribute('aria-pressed', String(pressed));
      tabs.appendChild(tb);
    };
    addTab('songs', '', t('当前播放列表', 'Current queue'), mode === 'songs');
    addTab('lists', '', t('我的歌单', 'Playlists'), mode === 'lists');
    addTab('sets', '', t('我的选歌', 'Setlists'), mode === 'sets');
    addTab('savedmode', 'only', t('只放收藏', 'Saved only'), P.favOnly() && !P.guestName());
    addTab('savedmode', 'default', t('默认电台', 'Default radio'), !P.pickOn() && !P.favOnly() && !P.favSkip() && !P.guestName());
  }

  const items = $('.tvx-picker-items');
  items.replaceChildren();
  items.classList.toggle('grid', mode === 'more');
  $('.tvx-picker-tip').textContent = mode === 'more' ? '' : t('正在加载…', 'Loading…');
  const button = (action: string, value: string, label: string, active: boolean) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tvx-ch'; b.dataset.a = action;
    if (value) b.dataset.v = value;
    b.textContent = label; b.setAttribute('aria-pressed', String(active)); items.appendChild(b);
  };
  try {
    if (mode === 'more') {
      const r = P.radio(), cur = P.current(), u = getUser();
      const posLabel = [t('字在上', 'Top'), t('字在中', 'Middle'), t('字在下', 'Bottom')][lyricPos()];
      const blurLabel = [t('关', 'Off'), t('弱', 'Low'), t('中', 'Mid'), t('强', 'High')][lyricBlur()];
      $('.tvx-picker-tip').textContent = pin ? `${t('手机遥控：打开 tovcore.com/r 输入', 'Phone remote: tovcore.com/r · code')} ${pin}` : '';
      button('refresh', '', `⟳ ${t('换一批推荐', 'New picks')}`, false);
      if (cur) button('add', '', `＋ ${t('加入歌单', 'Add to playlist')}`, false);
      button('lsize', '', `${t('字号大小', 'Text size')}：${lyricSize()}`, false);
      button('lpos', '', `${t('歌词位置', 'Position')}：${posLabel}`, false);
      button('blur', '', `${t('画面模糊', 'Blur')}：${blurLabel}`, lyricBlur() > 0);
      button('cc', '', t('原视频字幕 CC', 'Video CC'), P.captions());
      button('src', 'youtube', t('视频源', 'Video'), P.playbackFilter().sources.includes('youtube'));
      button('src', 'audio', t('音频源', 'Audio'), P.playbackFilter().sources.includes('audio'));
      button('lane', 's', t('偏慢歌', 'Slower'), r.lane === 'm' || r.lane === 's');
      button('lane', 'f', t('偏快歌', 'Upbeat'), r.lane === 'm' || r.lane === 'f');
      for (const [code, zh, en] of [['zh', '中文', 'Chinese'], ['en', '英文', 'English'], ['yue', '粤语', 'Cantonese'], ['ko', '韩语', 'Korean'], ['ja', '日语', 'Japanese']] as const) {
        button('lang', code, t(zh, en), P.playbackFilter().langs.includes(code));
      }
      button('timed', '', t('只放滚动歌词', 'Synced lyrics only'), P.pickOn() && !P.guestName() ? P.pickTimed() : !!r.filter.timed);
      button('theo', '', theoName(radioFilterTheo(r.filter)), radioFilterTheo(r.filter) !== RF_DEFAULT_THEO);
      button('savedmode', 'skip', t('不放已收藏', 'Skip saved'), P.favSkip() && !P.guestName());
      if (P.canAirPlayPicker() || stageMode) button('airplay', '', 'AirPlay', false);
      button('acc', '', u ? `${t('账号', 'Account')}：${userName() || t('已登录', 'Signed in')}` : t('扫码登录账号', 'Scan to sign in'), !!u);
    } else if (mode === 'add') {
      const lists = [...listenLists(), ...setlists()];
      for (const p of lists) {
        const has = !!addSong && p.songs.includes(addSong.id);
        button('add-list', p.id, `${has ? '✓ ' : ''}${plName(p.name)}${has ? t(' · 已添加', ' · Added') : ''}`, has);
      }
      $('.tvx-picker-tip').textContent = t(`「${addSong?.t ?? ''}」· 选择要加入的歌单`, `“${addSong?.t ?? ''}” · choose a playlist`);
      if (!lists.length) button('add-new', '', t('新建我的歌单并添加', 'Create new playlist and add'), false);
      if (!getUser()) button('acc', '', t('登录 / 同步歌单', 'Sign in / sync playlists'), false);
    } else if (mode === 'songs') {
      const tracks = P.pickOn() && !P.guestName() ? await P.tracksFromIds(P.pickPlayable()) : [...P.queue()];
      if (version !== pickerVersion) return;
      const unique = [...new Map(tracks.map((x) => [x.id, x])).values()];
      for (const x of unique) button('pick-song', x.id, `${x.t}${x.a ? ' · ' + x.a : ''}`, x.id === P.current()?.id);
      $('.tvx-picker-tip').textContent = unique.length ? t('点选歌曲立即切换播放', 'Select a song to play') : t('当前没有可播放的歌曲', 'No playable songs in this list');
    } else {
      const lists = mode === 'sets' ? setlists() : listenLists();
      for (const p of lists) button('pick-list', p.id, `${plName(p.name)} · ${p.songs.length} ${t('首', 'songs')}`, P.radioLists().includes(p.id) && !P.guestName());
      $('.tvx-picker-tip').textContent = lists.length ? t('选择一张歌单连续播放', 'Choose a playlist to play') : getUser() ? t('还没有歌单；在手机端创建后会自动同步', 'No playlists yet — create one on your phone') : t('扫码登录后同步手机里的歌单', 'Sign in to sync playlists from your phone');
      if (!getUser()) button('acc', '', t('扫码登录账号', 'Scan to sign in'), false);
    }
    const bs = [...$('.tvx-picker').querySelectorAll<HTMLButtonElement>('.tvx-picker-items button, .tvx-picker-tabs button')];
    (bs.find((b) => previousAction && b.dataset.a === previousAction && (previousValue ?? '') === (b.dataset.v ?? ''))
      ?? bs.find((b) => previousValue && b.dataset.v === previousValue)
      ?? bs.find((b) => b.closest('.tvx-picker-items') && b.getAttribute('aria-pressed') === 'true')
      ?? bs[0]
      ?? $('.tvx-picker-close')).focus();
    (document.activeElement as HTMLElement)?.scrollIntoView({ block: 'nearest' });
  } catch {
    if (version === pickerVersion) $('.tvx-picker-tip').textContent = t('加载失败，请返回后重试', 'Could not load. Go back and try again.');
  }
}

const pinText = () => `${esc(t('手机遥控：打开 tovcore.com/r 输入', 'Phone remote: open tovcore.com/r and enter'))} <b>${pin}</b>`;

function progress() {
  if (!box) return;
  const d = P.media.duration, c = P.media.currentTime;
  ($('.tvx-prog i') as HTMLElement).style.width = isFinite(d) && d > 0 ? `${Math.min(100, (c / d) * 100)}%` : '0';
}

// 手机遥控（D-220 的配对）：大屏挂在 pair:<码> 上回「radio」，手机在 /remote 认出是电台就进 tvr:<码> 频道发指令
async function startRemote() {
  try {
    pin = fixedPin();
    announcePin(null, pin, 'radio', new AbortController().signal);
    const ch = openRelayChannel(`tvr:${pin}`);
    ch.on('broadcast', { event: 'cmd' }, ({ payload }) => {
      const a = String(payload?.a ?? ''), v = payload?.v == null ? undefined : String(payload.v);
      if (a === 'hello') return sendState();
      if (a === 'login') return void tvLogin();
      if (a === 'logout') return void tvLogout();
      if (['play', 'radio', 'favfrom', 'lists', 'seek'].includes(a)) return void cast(a, v);
      if (['prev', 'next', 'toggle', 'refresh', 'src', 'lane', 'lean', 'cc', 'lyrics', 'lsize', 'lpos', 'land', 'blur', 'fav', 'timed', 'theo'].includes(a)) void act(a, v);
    }).subscribe((x) => { if (x === 'SUBSCRIBED') sendState(); });   // 电视自己重连上了也主动报一次（D-435）
    remote = { send: (s) => void ch.send({ type: 'broadcast', event: 'state', payload: s }) };
    setInterval(sendState, 15_000);   // 每 15 秒再报一次（D-435）：手机漏了哪条 15 秒内对上，手机也靠它判断电视还在
    onAuthChange((u) => { if (!u) keepLoginCode(); paint(); sendState(); void mineChannel(); });
    void mineChannel();
    paint();
  } catch { /* 连不上就只用遥控器 */ }
}
function sendState() {
  if (!remote) return;
  const cur = P.current(), r = P.radio();
  remote.send({ t: cur?.t ?? '', a: cur?.a ?? '', p: P.isPlaying(), on: r.on, src: r.filter.sources, lane: r.lane, lean: r.intent.lean ?? [], cc: P.captions(), lyr: tvLyricsOn(), fav: P.favOnly() && !P.guestName(), favn: P.favPlayable().length,
    login: getUser() ? '' : loginCode, user: getUser() ? userName() : '', timed: !!r.filter.timed, theo: radioFilterTheo(r.filter),   // timed / theo：D-465，同安卓 TvState
    ls: lyricSize(), bl: lyricBlur(), lp: lyricPos(), name: tvName(),   // name：手机投放列表里显示（D-500）   // 字幕大小 / 画面模糊（D-498），手机遥控页回了才显示
    id: cur?.id ?? '', pos: Math.round(P.media.currentTime || 0), dur: isFinite(P.media.duration) ? Math.round(P.media.duration) : 0, cast: 1 });   // D-497 投屏：手机拿 id / 进度画自己的播放条，cast = 认得投屏指令
}

// 遥控码固定（D-497，JOSHUA 2026-10-28「手机遥控能够比较固定绑定」）：第一次随机，之后记在电视浏览器里一直用这个，手机连过一次就记住
// 同账号自动找到（D-497）：电视登录了就挂在 tvu:<账号> 上，同账号的手机问 who，回遥控码，手机连码都不用输
let mineCh: { unsubscribe: () => unknown } | null = null, mineFor = '';
async function mineChannel() {
  const uid = getUser()?.id ?? '';
  if (uid === mineFor) return;
  mineFor = uid;
  if (mineCh) { void mineCh.unsubscribe(); mineCh = null; }
  if (!uid || !pin) return;
  const ch = openRelayChannel(`tvu:${uid}`);
  ch.on('broadcast', { event: 'who' }, () => void ch.send({ type: 'broadcast', event: 'here', payload: { pin, name: tvName() } })).subscribe();
  mineCh = ch;
}

// 投屏（D-497）：手机在 App / 网页里点的歌 / 歌单 / 电台送到电视来放，电视只管放，操作都在手机
async function cast(a: string, v?: string) {
  if (!started) { started = true; autoBlocked = false; box!.classList.add('on'); }
  hideCastGate();
  try {
    if (a === 'seek') return P.seek(Number(v));
    if (a === 'radio') { await P.playRadio(v || P.radio().lane); }
    else if (a === 'favfrom') { await P.playFavFrom(v!); }
    else if (a === 'lists') { await P.playLists(JSON.parse(v!) as string[]); }
    else if (a === 'play') {
      const o = JSON.parse(v!) as { ids: string[]; i?: number; vids?: Record<string, string>; ext?: ExtTrackMap };
      const safeExt = cleanExtMap(o.ext) ?? {};
      const tracks = await P.tracksFromIds(Array.isArray(o.ids) ? o.ids : [], o.vids ?? {}, safeExt);
      const want = Array.isArray(o.ids) ? o.ids[o.i ?? 0] : undefined;
      const at = Math.max(0, tracks.findIndex((x) => x.id === want));
      if (tracks.length) {
        P.playNow(tracks, at, { from: 'cast' });
        // 电视浏览器在无用户交互时常拦截音频/视频自动播放：2.5 秒后仍未起播则弹出高对比度焦点按钮
        clearTimeout(castGateTimer);
        castGateTimer = setTimeout(() => { if (!P.isPlaying()) showCastGate(); }, 2500);
      }
    }
  } catch { /* 坏指令不理 */ }
  paint(); sendState();
}

// 用手机登录（D-403，同安卓 TvRadio.kt）：电视上输密码太难。没登录时向函数 tv-login 要一个批准码放进 state 的 login，
// 手机遥控页点「让电视登录我的账号」批准后发 cmd login，这里凭只有电视知道的 device 取一份自己的会话；logout 退出（清本机数据同普通退出）
let loginDevice = '', loginCode = '', loginTimer = 0;
function userName() {
  const u = getUser(), m = (u?.user_metadata ?? {}) as Record<string, string>;
  return m.full_name || m.name || u?.email?.split('@')[0] || '';
}
const accText = () => getUser()
  ? t(`已登录：${userName()}（退出：手机遥控页）`, `Signed in: ${userName()} (sign out from the phone remote)`)
  : t('用手机登录：手机连上遥控后点「让电视登录我的账号」', 'Sign in with your phone: connect the phone remote, then tap “Sign this TV in”');
async function keepLoginCode() {
  clearTimeout(loginTimer);
  if (getUser()) { loginDevice = loginCode = ''; return; }
  try {
    const { data } = await (await getClient()).functions.invoke('tv-login', { body: { action: 'start' } });
    if (data?.device) { loginDevice = data.device; loginCode = data.code; sendState(); }
  } catch { /* 连不上就只能在电视上正常登录 */ }
  loginTimer = window.setTimeout(keepLoginCode, 9 * 60_000);   // 服务端 10 分钟过期
}
async function tvLogin() {
  if (!loginDevice) return;
  const sb = await getClient();
  for (let i = 0; i < 4; i++) {   // 手机批准完才发 login，一般第一次就取到
    const { data } = await sb.functions.invoke('tv-login', { body: { action: 'poll', device: loginDevice } });
    if (data?.access_token) {
      clearTimeout(loginTimer); loginDevice = loginCode = '';
      await sb.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });   // 触发 onAuthChange → sync 对账
      return;
    }
    if (!data?.pending) return;
    await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)));
  }
}
// 栏里「登录」键（JOSHUA 2026-10-13「全屏里，下方栏展示时要有用户登录键」）：打开一张卡。
// 没登录：手机遥控一键登录的步骤（不用在电视上打字）；登录了：显示是谁 +「退出登录」
const lg = () => $('.tvx-lg');
// 扫码登录（JOSHUA 2026-10-28）：手机扫了打开 /r?r=<遥控码>&login=1，自动连上电视；手机已登录就直接批准，没登录先登录再回来
function loginQr() {
  const q = qrcode(0, 'M');
  q.addData(`${location.origin}/r?r=${pin}&login=1`); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}
function openLogin() {
  const u = getUser();
  $('.tvx-lgt').textContent = u ? t(`已登录：${userName()}`, `Signed in: ${userName()}`) : t('登录唱到', 'Sign in to TovCore');
  $('.tvx-lgd').innerHTML = u ? esc(t('收藏、评分和电台口味会跟着账号走。', 'Your favorites, ratings and radio taste follow your account.'))
    : pin ? `<span class="tvx-qr">${loginQr()}</span>${esc(t('手机扫码，点「让电视登录我的账号」，电视就登录成你的账号', 'Scan with your phone and tap “Sign this TV in”'))}<br>${esc(t('或者', 'Or'))} ${pinText()}`
    : esc(t('最方便：用手机。', 'Easiest: use your phone.')) + '<br>' + (pin
      ? `${pinText()}<br>${esc(t('连上后点「让电视登录我的账号」', 'then tap “Sign this TV in”'))}`
      : esc(t('手机打开 tovcore.com/r 连上电视，点「让电视登录我的账号」', 'Open tovcore.com/r on your phone, connect, then tap “Sign this TV in”')));
  const btn = (a: string, label: string) => `<button type="button" data-a="${a}" class="tvx-ch">${esc(label)}</button>`;
  $('.tvx-lgb').innerHTML = (u ? btn('lg-out', t('退出登录', 'Sign out')) : '')
    + btn('lg-close', t('关闭', 'Close'));
  lg().hidden = false;
  clearTimeout(hideTimer);   // 卡开着栏不收
  lg().querySelector<HTMLElement>('button')!.focus();
}
function closeLogin() {
  lg().hidden = true;
  paint();
  showBar(false);
  $('.tvx-bacc').focus();
}

async function tvLogout() {
  if (!getUser()) return;
  await signOutAndClear();
}
