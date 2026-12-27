// 「跟着 TA 听」「大家在听」动态流（D-96 / D-130）：音乐页、首页（对齐安卓首页）共用，原来写在 music.astro 里
import { h, t, lang } from './i18n';
import { radioFollows, getListener } from './follow';
import { listFeed, ago, type FeedItem } from './feed';
import { songIndex } from './store';
import { songBlocked } from './reco';
import * as P from './player';
import { ICON_PAUSE } from '../lib/icons';
import { youtubeOf } from './audio-client';
import { isBlockedUser } from './blocks';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const playableIds = (ids: string[]) => ids.filter(P.playable);

/** 跟着 TA 听：你跟随的人，随机播放 TA 标了「多听」的歌；没跟随任何人整节藏起来 */
export function mountFollows(sec: HTMLElement, list: HTMLElement, signal: AbortSignal) {
  const shuffleBtn = (ids: string[]) => {
    const ok = playableIds(ids);
    return ok.length ? `<button type="button" class="pbtn" data-play-ids="${ok.join(',')}" data-shuffle aria-label="${esc(t('随机播放', 'Shuffle'))}"><i class="i-play" aria-hidden="true"></i></button>` : '';
  };
  const draw = () => {
    const fs = radioFollows();   // 只算跟随电台的人（D-445），只关注的不在这
    sec.hidden = !fs.length;
    list.innerHTML = fs.map((f) => `<li><a class="nm" href="/u/${f.code}">${esc(t(`跟着 ${f.name} 听`, `Listen with ${f.name}`))}</a><span class="small muted">${h(`${f.more.length} 首收藏`, `${f.more.length} songs`)}</span>${shuffleBtn(f.more)}</li>`).join('');
  };
  draw();
  window.addEventListener('tovcore:follows', draw, { signal });
  window.addEventListener('tovcore:lang', draw, { signal });
}

/** 大家在听：谁在听、收藏、点赞了什么；一分钟刷一次，「更早的动态」往下翻，「跟听」先放这条再接 TA 的多听 */
/** auto（社区页，同安卓 CommunityScreen）：翻到底自动接更早的，停在这页时每 30 秒把新的接到最上面（不打乱已经翻出来的） */
export function mountFeed(list: HTMLElement, moreBtn: HTMLButtonElement | null, reload: HTMLElement | null, signal: AbortSignal, n = 30, auto = false) {
  let items: FeedItem[] = [];
  let idx: Awaited<ReturnType<typeof songIndex>> | null = null;
  const VERB: Record<string, [string, string]> = {
    now: ['正在听', 'is playing'], favorite: ['收藏了', 'saved'], more: ['标了多听', 'plays more'], like: ['赞了', 'liked'],
    playlist: ['公开了歌单', 'shared a playlist'], add: ['往歌单加了', 'added to a playlist'], lyrics: ['发布了歌词', 'posted lyrics for'],
    // v2（D-380）；原创诗歌的短码 / 标题放在 playlistId / playlistName
    lyrics_edit: ['修订了歌词', 'edited lyrics for'], objection: ['对评鉴提了异议', 'questioned the review of'], original: ['发布了原创诗歌', 'shared an original song'], link: ['补了视频链接', 'added a video for'], post: ['发帖', 'posted'], reply: ['回复了', 'replied to'],
    tag: ['帮忙标了', 'helped tag'], version: ['选了喜欢的版本', 'picked a favorite version of'], // v4（D-389）
    join: ['加入了社区', 'joined the community'], // v5（D-417）：新人注册一人一条
  };
  // 版本 ♡（D-389）：▶ 放 TA 选的那个版本（YouTube 版本走歌单指定视频那条路 data-play-vids；爱赞美 mp3 版本放默认的）
  const vids = (x: FeedItem) => {
    const id = x.kind === 'version' ? idx?.get(x.songs[0] ?? '')?.[0] : undefined, y = id && x.playlistId ? youtubeOf(x.playlistId) : null;
    return id && y ? ` data-play-vids='${JSON.stringify({ [id]: y.id })}'` : '';
  };
  const songLink = (id: string) => { const r = idx?.get(id); return r ? `<a href="/song/${r[0]}">${esc(r[1])}</a>` : ''; };
  const blockedId = (id: string) => songBlocked(id, idx?.get(id)?.[3] ?? ''); // 屏蔽的音乐人（D-161）/ 发行方、feat（D-399）：动态里不出现
  const draw = () => {
    const zh = lang() === 'zh';
    list.innerHTML = items.map((x0, k) => {
      if (isBlockedUser(x0.code)) return ''; // 屏蔽的人（O-133）
      const x = { ...x0, songs: x0.songs.filter((id) => !blockedId(id)) };
      if (x0.songs.length && !x.songs.length) return '';
      const songs = x.songs.map(songLink).filter(Boolean);
      const pl = x.playlistId && x.kind !== 'version' ? `<a href="/${x.kind === 'original' ? 'o' : 'p'}/${x.playlistId}">《${esc(x.playlistName || '')}》</a>` : '';
      const isPost = x.kind === 'post' || x.kind === 'reply'; // 帖子 id / 开头一段在 playlistId / playlistName（D-381）
      const what = x.kind === 'join' ? `<a href="/u/${x.code}">${h('欢迎新朋友，看看 TA 的主页', 'Say welcome — see their page')}</a>`
        : isPost ? `<a href="/t/${x.playlistId}">「${esc(x.playlistName || '')}」</a>${x.kind === 'post' && x.n > 0 ? h(` · ${x.n} 回复`, ` · ${x.n} replies`) : ''}`
        : x.kind === 'version' ? `${songs[0] ?? ''}${x.playlistName ? ` · ${esc(x.playlistName)}` : ''}` // 版本 ♡：编号 / 音乐人在 playlistId / playlistName（D-389）
        : x.kind === 'playlist' || x.kind === 'original' ? `${pl}${songs.length ? ` · ${songs.slice(0, 2).join('、')}` : ''}`
        : `${x.kind === 'add' ? `${pl} ` : ''}${songs.slice(0, 3).join('、')}${x.n > 3 ? h(` 等 ${x.n} 首`, ` +${x.n - 3}`) : ''}`;
      const ok = playableIds(x.songs.map((id) => idx?.get(id)?.[0] ?? id));
      const who = x.mine ? esc(x.name) : `<a href="/u/${x.code}">${esc(x.name)}</a>`;
      return `<li class="${x.kind === 'now' ? 'live' : ''}"><span class="ev">${x.kind === 'now' ? '<i class="dot" aria-hidden="true"></i>' : ''}${who} <span class="muted">${h(...(VERB[x.kind] ?? ['有新动态', 'has an update']))}</span> ${what} <span class="small muted">· ${ago(x.at, zh)}</span></span>${
        ok.length ? `<button type="button" class="pbtn" data-play-ids="${ok.join(',')}"${vids(x)} aria-label="${esc(t('播放', 'Play'))}"><i class="i-play" aria-hidden="true"></i></button>` : ''}${
        x.mine || x.kind === 'join' ? '' : `<button type="button" class="btn btn--ghost sm fbtn" data-along="${k}">${h('跟听', 'Listen along')}</button>`}</li>`;
    }).join('') || `<li class="muted">${h('还没有动态。登录后放歌、收藏、点赞，你的动态也会出现在这里。', 'Nothing yet. Sign in and play, save or like songs and yours will show up here.')}</li>`;
  };
  const key = (x: FeedItem) => x.kind + x.code + x.at;
  let busy = false, end = false;
  const load = async (older = false, merge = false) => {
    if (older && (busy || end)) return;
    busy = older;
    try {
      const last = items.filter((x) => x.kind !== 'now').at(-1)?.at;
      const [rows, ix] = await Promise.all([listFeed(n, older ? last : undefined), songIndex()]);
      if (signal.aborted) return;
      idx = ix;
      if (older) { const seen = new Set(items.map(key)); items = [...items, ...rows.filter((x) => !seen.has(key(x)))]; end = rows.length < n; }
      else if (merge && items.length) {
        // 新的接到最上面；「正在听」每次整批换（只活 10 分钟）
        const seen = new Set(rows.map(key)), oldest = rows.at(-1)?.at;
        items = [...rows, ...items.filter((x) => x.kind !== 'now' && !seen.has(key(x)) && (!oldest || x.at < oldest))];
      } else { items = rows; end = rows.length < n; }
      if (moreBtn) moreBtn.hidden = end;
      draw();
    } catch { if (!items.length) list.innerHTML = `<li class="muted">${h('暂时读不到，稍后再试', 'Couldn’t load right now')}</li>`; }
    busy = false;
  };
  load();
  const timer = setInterval(() => { if (!document.hidden) load(false, auto); }, auto ? 30_000 : 60_000); // 刷新，「正在听」跟得上
  if (auto && moreBtn) {
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting) && !moreBtn.hidden) load(true); }, { rootMargin: '600px 0px' });
    io.observe(moreBtn);
    signal.addEventListener('abort', () => io.disconnect());
  }
  signal.addEventListener('abort', () => clearInterval(timer));
  moreBtn?.addEventListener('click', () => load(true), { signal });
  reload?.addEventListener('click', (e) => { e.preventDefault(); load(); }, { signal });
  window.addEventListener('tovcore:lang', draw, { signal });
  window.addEventListener('tovcore:store', draw, { signal });
  window.addEventListener('tovcore:blocks', draw, { signal });
  // 跟听：先放这条里的歌，后面接 TA 的多听（随机）
  list.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-along]');
    const x = b && items[Number(b.dataset.along)];
    if (!b || !x) return;
    b.disabled = true;
    const more = await getListener(x.code).then((l) => l?.more ?? [], () => []);
    b.disabled = false;
    const head = await P.tracksFromIds(x.songs);
    const tail = (await P.tracksFromIds(more)).filter((tr) => !head.some((y) => y.id === tr.id)).sort(() => Math.random() - 0.5);
    const all = [...head, ...tail];
    if (!all.length) return;
    P.playNow(all, 0, { shuffle: false });
  }, { signal });
}

/** 我的电台卡右边的键：在放电台就暂停 / 继续，没在放就开 */
export function mountRadioButton(btn: HTMLElement, signal: AbortSignal) {
  btn.addEventListener('click', () => { if (P.radio().on) P.toggle(); else void P.playRadio(P.radio().lane); }, { signal });
  // 卡片副标题跟着状态变，同安卓首页电台卡（D-302）
  const sub = btn.parentElement?.querySelector<HTMLElement>('.radio-s, .mu-radio-s'), base = sub?.innerHTML ?? '';
  const paint = () => {
    const r = P.radio(), playing = r.on && P.isPlaying();
    btn.innerHTML = playing ? ICON_PAUSE : '<i class="i-play" aria-hidden="true"></i>';
    if (sub) {
      if (playing) sub.textContent = r.lane === 'f' ? t('电台播放中 · 偏快', 'Radio is on · Upbeat') : r.lane === 'm' ? t('电台播放中 · 平衡', 'Radio is on · Balanced') : t('电台播放中 · 偏慢', 'Radio is on · Slow');
      else if (r.on) sub.textContent = t('电台已暂停，点播放键继续', 'Radio paused');
      else sub.innerHTML = base;
    }
  };
  window.addEventListener('tovcore:player', paint, { signal });
  paint();
}
