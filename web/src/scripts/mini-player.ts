import * as P from './player';
import { t } from './i18n';
import { toast } from './store';

type PictureWindowAPI = { requestWindow(options: { width: number; height: number }): Promise<Window> };
const api = (window as Window & { documentPictureInPicture?: PictureWindowAPI }).documentPictureInPicture;
let floating: Window | null = null;
let opening = false;
let render: (() => void) | null = null;

function paint() {
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-mini-player]')) {
    button.hidden = !api;
    button.disabled = opening || !P.current();
    button.setAttribute('aria-pressed', String(!!floating && !floating.closed));
  }
  render?.();
}

async function open() {
  if (!api || opening || !P.current()) return;
  if (floating && !floating.closed) { floating.focus(); return; }
  opening = true;
  try {
    // Request synchronously in the click gesture; never restart or move the media engine.
    const pending = api.requestWindow({ width: 300, height: 112 });
    paint();
    const win = await pending;
    floating = win;
    const doc = win.document;
    doc.title = t('唱到 - 基督教诗歌', 'TovCore');
    const style = doc.createElement('style');
    style.textContent = `
      :root{color-scheme:light dark;font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:light-dark(#24232b,#f5f3fa);background:light-dark(#faf9fc,#19171f)}
      *{box-sizing:border-box}body{margin:0;padding:10px 12px;min-width:180px}main{display:flex;align-items:center;gap:10px;min-height:80px}
      .info{flex:1;min-width:0}.title,.artist{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.title{font-size:14px;font-weight:600}.artist{margin-top:5px;opacity:.65;font-size:12px}
      nav{display:flex;align-items:center;gap:2px}button{display:grid;place-items:center;width:34px;height:38px;padding:7px;border:0;border-radius:50%;background:transparent;color:inherit;cursor:pointer}
      button:hover{background:light-dark(#e9e6ef,#37313f)}button:focus-visible{outline:2px solid currentColor}button:disabled{opacity:.35;cursor:default}.play{width:42px;height:42px;background:light-dark(#e9e6ef,#37313f)}svg{width:20px;height:20px;fill:currentColor}
      @media(max-width:250px){main{flex-wrap:wrap;gap:4px}.info{flex-basis:100%}nav{margin:auto}body{padding:6px 10px}}
    `;
    doc.head.append(style);
    doc.body.innerHTML = '<main><div class="info"><div class="title"></div><div class="artist"></div></div><nav><button class="play"></button><button class="next"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4v16l11-8zM17 4h3v16h-3z"/></svg></button></nav></main>';
    const title = doc.querySelector<HTMLElement>('.title')!;
    const artist = doc.querySelector<HTMLElement>('.artist')!;
    const play = doc.querySelector<HTMLButtonElement>('.play')!;
    const next = doc.querySelector<HTMLButtonElement>('.next')!;
    play.onclick = () => P.toggle();
    next.onclick = () => P.next();
    render = () => {
      const track = P.current();
      doc.documentElement.lang = document.documentElement.dataset.lang === 'en' ? 'en' : document.documentElement.dataset.hant === '1' ? 'zh-Hant' : 'zh-Hans';
      title.textContent = track?.t || t('暂无歌曲', 'No songs yet');
      artist.textContent = track?.a || t('唱到', 'TovCore');
      title.title = title.textContent;
      artist.title = artist.textContent;
      doc.title = track ? `${track.t} · ${t('唱到', 'TovCore')}` : t('唱到 - 基督教诗歌', 'TovCore');
      play.disabled = next.disabled = !track;
      play.setAttribute('aria-label', P.isPlaying() ? t('暂停', 'Pause') : t('播放', 'Play'));
      play.title = play.getAttribute('aria-label')!;
      next.title = t('下一首', 'Next');
      next.setAttribute('aria-label', next.title);
      play.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${P.isPlaying() ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 3v18l15-9z'}"/></svg>`;
    };
    win.addEventListener('pagehide', () => {
      if (floating !== win) return;
      floating = null;
      render = null;
      paint();
    }, { once: true });
    doc.addEventListener('keydown', (event) => {
      if (event.code !== 'Space' || (event.target as HTMLElement).closest('button')) return;
      event.preventDefault();
      P.toggle();
    });
  } catch {
    floating?.close();
    floating = null;
    render = null;
    toast(t('暂时无法打开悬浮播放器，请再点一次。', 'Could not open the floating player. Please try again.'));
  } finally {
    opening = false;
    paint();
  }
}

document.addEventListener('click', (event) => {
  if (!(event.target as HTMLElement).closest('[data-mini-player]')) return;
  void open();
});
for (const event of ['tovcore:player', 'tovcore:lang']) window.addEventListener(event, paint);
document.addEventListener('astro:page-load', paint);
paint();
