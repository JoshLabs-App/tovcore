// 英文歌在底部播放器里放官方 YouTube 视频（D-125）：把 YouTube 官方嵌入播放器包成和 <audio> 一样用
// （paused / currentTime / duration / play() / pause()，发 playing / pause / ended / timeupdate / durationchange / error 事件），
// player.ts 换歌时在两个之间切。YouTube 规定嵌入播放器要看得见、不小于 200×200，所以视频框由 Player.astro 显示出来，不能藏着只放声音。

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global { interface Window { YT?: any; onYouTubeIframeAPIReady?: () => void } }
import { tvModeOn } from '../lib/tvdetect';

let apiP: Promise<any> | null = null;
const api = () => (apiP ??= new Promise((res, rej) => {
  if (window.YT?.Player) return res(window.YT);
  const prev = window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady = () => { prev?.(); res(window.YT); };
  const s = document.createElement('script');
  s.src = 'https://www.youtube.com/iframe_api';
  s.onerror = () => { apiP = null; rej(new Error('yt api')); };
  document.head.appendChild(s);
}));
/** 提前预热 YouTube IFrame API 脚本，避免切到视频曲目时再串行等脚本下载 */
export const warmYtApi = () => { void api().catch(() => {}); };

// 字幕（D-400，JOSHUA 2026-10-12「点一下关闭字幕，默认关的」）：YouTube 有的视频会自己带出字幕，默认一律关掉；
// 电视菜单栏 / 手机遥控点一下打开。记在本机 localStorage（tovcore:cc = 1 才是开）。
// 嵌入播放器没有正式开关，只能 unloadModule / loadModule('captions')；每换一个视频字幕模块会重新加载，所以每首开始放时再套一次。
// 站内无歌词的外部 YouTube 视频（allowNativeCc = true）放开原生 CC 字幕，避免小组唱歌无词可唱。
let ccOn = (() => { try { return localStorage.getItem('tovcore:cc') === '1'; } catch { return false; } })();
export const captionsOn = () => ccOn;

export class YTMedia extends EventTarget {
  paused = true;
  lastError = 0;
  private p: any = null;
  private vid = '';
  private timer: ReturnType<typeof setInterval> | undefined;
  private stallTimer: ReturnType<typeof setTimeout> | undefined;
  private ready = false;
  private wantPlay = false;
  private ccFor = '';   // 已经给哪个视频套过字幕设定
  private allowNativeCc = false; // 站内无歌词的外部 YouTube 视频允许自动打开原生字幕
  private ccOverride: boolean | null = null; // 当前视频若用户手动点过字幕开关，则以用户为准
  constructor(private host: () => HTMLElement) { super(); }

  get currentTime(): number { try { return this.p?.getCurrentTime?.() ?? 0; } catch { return 0; } }
  set currentTime(v: number) { try { this.p?.seekTo?.(v, true); } catch {} }
  get duration(): number { try { return this.p?.getDuration?.() || NaN; } catch { return NaN; } }
  get videoId() { return this.vid; }
  /** 播放速度（电台横屏按住 2 倍速，JOSHUA 2026-10-22） */
  set playbackRate(r: number) { try { this.p?.setPlaybackRate?.(r); } catch {} }

  private effectiveCc(): boolean {
    if (this.ccOverride !== null) return this.ccOverride;
    return ccOn || this.allowNativeCc;
  }

  private fire(type: string) { this.dispatchEvent(new Event(type)); }
  private tick(on: boolean) {
    clearInterval(this.timer);
    if (on) this.timer = setInterval(() => this.fire('timeupdate'), 500);
  }
  private clearStall() {
    clearTimeout(this.stallTimer);
    this.stallTimer = undefined;
  }
  private armStall(snapVid: string) {
    this.clearStall();
    this.stallTimer = setTimeout(() => {
      if (this.vid !== snapVid || !this.wantPlay || !this.paused) return;
      this.lastError = 150;
      this.tick(false);
      this.paused = true;
      this.fire('error');
    }, 8000);
  }

  /** 换成这个视频；play = 马上放，at = 从第几秒开始 */
  async load(id: string, play: boolean, at = 0, opts?: { allowNativeCc?: boolean }) {
    this.wantPlay = play;
    this.lastError = 0;
    const nextAllowCc = !!opts?.allowNativeCc;
    if (this.vid === id && this.p) {
      if (this.allowNativeCc !== nextAllowCc) {
        this.allowNativeCc = nextAllowCc;
        this.applyCc();
      }
      if (at) this.currentTime = at;
      if (play) this.play();
      return;
    }
    this.vid = id;
    this.allowNativeCc = nextAllowCc;
    this.ccOverride = null;
    this.ccFor = '';
    this.paused = true;
    this.clearStall();
    let YT: any;
    try { YT = await api(); } catch { this.fire('error'); return; }
    if (this.vid !== id) return; // 等脚本的时候又换了歌
    const start = Math.floor(at);
    if (!this.p) {
      const el = document.createElement('div');
      this.host().replaceChildren(el);
      this.p = new YT.Player(el, {
        host: 'https://www.youtube-nocookie.com',
        videoId: id,
        width: '100%', height: '100%',
        // 电视上建议 720p（vq 只是建议、YouTube 可能不理，onReady/播放时再 setPlaybackQuality 补一刀）；手机/桌面不带 vq、不降画质
        playerVars: { autoplay: play ? 1 : 0, rel: 0, cc_load_policy: this.effectiveCc() ? 1 : 0, playsinline: 1, modestbranding: 1, start, ...(tvModeOn() ? { vq: 'hd720' } : {}) },
        events: {
          onReady: () => { this.ready = true; this.clearStall(); this.applyCc(); this.capQuality(); this.fire('durationchange'); if (this.wantPlay) this.p.playVideo(); },
          // 字幕模块可能晚于开播 8 秒才加载；关闭状态下按模块事件补关。
          onApiChange: () => {
            if (this.effectiveCc()) return;
            try {
              const modules: string[] = this.p?.getOptions?.() ?? [];
              for (const name of ['captions', 'cc']) if (modules.includes(name)) this.p?.unloadModule?.(name);
            } catch {}
          },
          onStateChange: (e: { data: number }) => this.state(e.data),
          onError: (e: { data?: number }) => { this.clearStall(); this.lastError = Number(e?.data) || 0; this.tick(false); this.paused = true; this.fire('error'); },
        },
      });
      if (play) this.armStall(id);
    } else if (play) this.p.loadVideoById({ videoId: id, startSeconds: start });
    else this.p.cueVideoById({ videoId: id, startSeconds: start });
  }

  /** 电视上把画质建议压到 720p：电视解码/带宽弱，1080p 以上容易卡；setPlaybackQuality 是建议值，YouTube 可能忽略，所以每首开播时都补一次。非电视直接返回 */
  private capQuality() { if (!tvModeOn()) return; try { this.p?.setPlaybackQuality?.('hd720'); } catch {} }

  private state(s: number) {
    // -1 未开始 0 放完 1 播放中 2 暂停 3 缓冲 5 已就绪
    if (s === 1) { this.clearStall(); this.capQuality(); if (this.ccFor !== this.vid) { this.ccFor = this.vid; this.applyCc(); } this.paused = false; this.tick(true); this.fire('durationchange'); this.fire('playing'); }
    else if (s === 3) { if (this.wantPlay) this.armStall(this.vid); }
    else if (s === 2) { this.clearStall(); this.paused = true; this.tick(false); this.fire('pause'); }
    else if (s === 0) { this.clearStall(); this.paused = true; this.tick(false); this.fire('ended'); }
    else if (s === -1 || s === 5) { if (this.ready) this.clearStall(); }
  }

  private applyCc() {
    const p = this.p;
    if (!p?.loadModule) return;
    const want = this.effectiveCc();
    const snapVid = this.vid;
    try {
      if (want) { p.loadModule('captions'); p.setOption?.('captions', 'reload', true); }
      else { p.unloadModule('captions'); p.unloadModule('cc'); }
    } catch {}
    // 有的视频字幕模块在开播后一会儿才装上，再补一次
    // 电视上 YouTube 自带字幕总冒出来（JOSHUA 2026-10-28「默认关 YOUTUBE 字幕」）：1.5 / 4 / 8 秒各补关一次，同安卓
    if (!want) for (const ms of [1500, 4000, 8000]) setTimeout(() => { try { if (this.vid === snapVid && !this.effectiveCc()) { this.p?.unloadModule?.('captions'); this.p?.unloadModule?.('cc'); } } catch {} }, ms);
  }
  /** 字幕开 / 关，马上套到正在放的视频上 */
  setCaptions(on: boolean) {
    ccOn = on;
    this.ccOverride = on;
    try { localStorage.setItem('tovcore:cc', on ? '1' : '0'); } catch {}
    this.ccFor = this.vid;
    this.applyCc();
  }

  play() { this.wantPlay = true; try { this.p?.playVideo?.(); } catch {} return Promise.resolve(); }
  pause() { this.wantPlay = false; this.clearStall(); try { this.p?.pauseVideo?.(); } catch {} }
  /** 换回中文歌 / 清空队列：停下，视频框收起由 Player.astro 管 */
  stop() { this.wantPlay = false; this.paused = true; this.clearStall(); this.tick(false); try { this.p?.stopVideo?.(); } catch {} }
}
