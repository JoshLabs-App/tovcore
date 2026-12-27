// tv.ts 拆出的常量与纯函数（纯搬移，无副作用）
import type * as P from '../player';
import { isCustomTrackId, isYtExtId, isUrlExtId, isUploadedMediaUrl, type ExtTrack } from '../../lib/ext-tracks';
import { t } from '../i18n';
import { newTvPin } from '../../lib/tv-pin';
import { transportHTML, seekHTML, playIcon } from '../../lib/player-controls';
export { playIcon };
import { lyricPos, lyricBlur } from '../tvlyrics';

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export const GATE_CSS = `.tvx-gate{position:fixed;inset:0;z-index:12;display:grid;place-items:center;background:rgb(0 0 0 / .68);padding:2rem}
.tvx-gate[hidden]{display:none}
.tvx-gate-btn{font:700 clamp(1.35rem,3.4vw,2.4rem)/1.3 system-ui,-apple-system,sans-serif;color:#111;background:#fff;border:4px solid #fbbf24;border-radius:1rem;padding:1.1rem 2.2rem;box-shadow:0 12px 40px rgb(0 0 0 / .55);cursor:pointer}
.tvx-gate-btn:focus{outline:4px solid #fbbf24;outline-offset:4px;transform:scale(1.03)}`;

export const TV_HTML = `
    <div class="tvx-aud"><div class="tvx-drift"><span class="tvx-cv"></span>
      <div class="tvx-meta"><p class="tvx-t"></p><p class="tvx-a"></p></div></div></div>
    <div class="tvx-verse" hidden><p class="tvx-vref"></p><p class="tvx-vtxt"></p></div>
    <div class="tvx-start"><p class="tvx-logo"></p><div class="tvx-chs"><button type="button" class="tvx-go" data-a="start"></button></div><p class="tvx-tip"></p></div>
    <div class="tvx-gate" hidden><button type="button" class="tvx-gate-btn" data-a="gate-play"></button></div>
    <div class="tvx-bar">
      ${seekHTML({ kind: 'bar', cls: 'tvx-prog' })}
      <div class="tvx-top"><p class="tvx-now"><b class="tvx-bt"></b> <span class="tvx-ba"></span></p><p class="tvx-pin"></p></div>
      <div class="tvx-row">
        ${transportHTML({ base: 'tvx-ic', prev: { hook: 'data-a="prev" data-num="1"' }, play: { cls: 'tvx-pp', hook: 'data-a="toggle" data-num="2"' }, next: { hook: 'data-a="next" data-num="3"' } })}
        <button type="button" data-a="songs" data-num="4" class="tvx-ch tvx-songs"></button>
        <button type="button" data-a="save" data-num="5" class="tvx-ch tvx-save"></button>
        <button type="button" data-a="lyrics" data-num="6" class="tvx-ch tvx-lyrb"></button>
        <button type="button" data-a="lpos" data-num="0" class="tvx-ch tvx-lpos"></button>
        <button type="button" data-a="verse" data-num="7" class="tvx-ch tvx-verse-btn"></button>
        <button type="button" data-a="more" data-num="8" class="tvx-ch tvx-more"></button>
        <button type="button" data-a="exit" data-num="9" class="tvx-ch tvx-exit"></button>
      </div>
    </div>
    <div class="tvx-picker" hidden role="dialog" aria-modal="true" aria-labelledby="tvx-picker-title"><div class="tvx-picker-card"><div class="tvx-picker-hd"><h2 id="tvx-picker-title"></h2><button type="button" data-a="picker-close" class="tvx-ch tvx-picker-close"></button></div><div class="tvx-picker-tabs" hidden></div><p class="tvx-picker-tip"></p><div class="tvx-picker-items"></div></div></div>
    <div class="tvx-lg" hidden><div class="tvx-lgc"><p class="tvx-lgt"></p><p class="tvx-lgd"></p><div class="tvx-lgb"></div></div></div>`;

export const DIGIT_SHORTCUTS: Record<number, [string, string?]> = {
  0: ['lpos'],
  1: ['prev'],
  2: ['toggle'],
  3: ['next'],
  4: ['songs'],
  5: ['save'],
  6: ['lyrics'],
  7: ['verse'],
  8: ['more'],
  9: ['exit'],
};

export function extFromTrack(song: P.Track): ExtTrack | null {
  if (!isCustomTrackId(song.id)) return null;
  return {
    t: song.t,
    ...(song.a ? { a: song.a } : {}),
    ...(song.u ? { u: song.u } : {}),
    ...(song.v ? { v: song.v } : {}),
    ...(song.lyr ? { lyr: song.lyr } : {}),
    k: isYtExtId(song.id) ? 'yt' : isUrlExtId(song.id) ? (isUploadedMediaUrl(song.u) ? 'upload' : 'audio') : 'orig',
  };
}


export const tvName = () => { const ua = navigator.userAgent; return /Tizen/i.test(ua) ? 'Samsung TV' : /Web0S|webOS/i.test(ua) ? 'LG TV' : 'TV'; };

export const posName = () => t(`歌词${['居上', '居中', '居下'][lyricPos()]}`, `Lyrics ${['top', 'middle', 'bottom'][lyricPos()]}`);
export const blurName = () => t(`画面模糊 ${['关', '弱', '中', '强'][lyricBlur()]}`, `Blur ${['off', 'low', 'mid', 'high'][lyricBlur()]}`);
export const theoName = (v: number) => (v > 0 ? t(`神学 ${v} 分以上`, `Theology ${v}+`) : t('神学分不限', 'Any theology score'));

/** 这台电视的遥控码：6 位（旧版是 4 位，4 位只有 9000 种太好猜；重新打开电视页时换成 6 位，已开着的旧页不受影响） */
export function fixedPin() {
  try {
    const old = localStorage.getItem('tovcore:tvpin');
    if (old && /^\d{6}$/.test(old)) return old;
    const p = newTvPin();
    localStorage.setItem('tovcore:tvpin', p);
    return p;
  } catch { return newTvPin(); }
}
