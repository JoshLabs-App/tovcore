// RadioScreen 客户端脚本（从 RadioScreen.astro 原样拆出）
import { displayLyrics, bilingualChunks } from '../../scripts/bilingual-lyrics';
import { t, h } from '../../scripts/i18n';
import { navigate } from 'astro:transitions/client';
import * as P from '../../scripts/player';
import { lyricsHidden, setLyricsHidden } from '../../scripts/lyric-visibility';
import type { Track } from '../../scripts/player';
import { loadPool, poolSong, poolIds, explainSong, reasonText, loadTimed, timedOk, timedLoaded } from '../../scripts/reco';
import { defaultIntent, isDefaultIntent, isDefaultVera, radioFilterToggle, radioFilterTimed, radioFilterWithTheo, radioFilterTheo, FAST, BALANCED, type RecoIntent, type RecoSong } from '../../lib/reco';
import { startTempoVote } from '../../scripts/tempo';
import { startTagVote } from '../../scripts/tagvote';
import { onPage } from '../../scripts/page';
import { radioFollows } from '../../scripts/follow';
import { openWhy } from '../../scripts/why';
import { mountLangChip } from '../../scripts/songlang';
import { glow } from '../../scripts/lean';
import { getUser } from '../../scripts/auth';
import { listPosts, createPost, postError, postUrl } from '../../scripts/posts';
import { songLyrics, timedRows as staticTimed } from '../../scripts/staticlyrics';
import { hasMark, toggleMark, toast, isMoreArtist, marked, songIndex, setlists, listenLists, playlists, plName } from '../../scripts/store';
import { openBlockDialog } from '../../scripts/blockdialog';
import { lang } from '../../scripts/i18n';
import { lrcLines as rowLines, lrcFocus, pickLrc, lrcForVideo, lrcIndexAt, type LrcLine, type LrcRow } from '../../lib/lrc';
import { excerptChunks } from '../../lib/excerpt';
import { paintCover } from '../../lib/tier';
import { makePaintChipCounts } from './chip-counts';
import { tvModeOn } from '../../lib/tvdetect';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
onPage('[data-page="radio"]', (page, signal) => {
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => page.querySelector<T>(s)!;
  const more = $('.rd-more'), adjBox = $('.rd-adjbox');
  const training = page.hasAttribute('data-training');
  const rail = $('.rd-rail'), feed = $('.rd-feed');
  function paintLyricsPreference() {
    const id = P.current()?.id, hidden = lyricsHidden(id);
    page.classList.toggle('rd-lyrics-hidden', hidden);
    const button = $<HTMLButtonElement>('[data-rd-lyrics]');
    button.hidden = !id;
    button.textContent = hidden ? t('显示这首歌的滚动歌词', 'Show lyrics for this song') : t('隐藏这首歌的滚动歌词', 'Hide lyrics for this song');
    button.setAttribute('aria-pressed', String(hidden));
  }
  $('[data-rd-lyrics]').addEventListener('click', () => {
    const id = P.current()?.id; if (id) setLyricsHidden(id, !lyricsHidden(id));
  }, { signal });
  addEventListener('tovcore:lyric-visibility', () => { paintLyricsPreference(); lrcSync(); ytlSync(); }, { signal });
  $('[data-rd-repeat]').addEventListener('click', () => P.tapRepeat(), { signal });
  let feedbackTimer: ReturnType<typeof setTimeout> | undefined;
  function togglePlayback() {
    clearTimeout(feedbackTimer);
    page.classList.toggle('rd-pause-feedback', P.isPlaying());
    P.toggle();
    feedbackTimer = setTimeout(() => page.classList.remove('rd-pause-feedback'), 500);
  }
  signal.addEventListener('abort', () => clearTimeout(feedbackTimer), { once: true });
  let ignoreTapUntil = 0;
  let tapTimer: ReturnType<typeof setTimeout> | undefined;
  let previousTap: { at: number; x: number; y: number; song: string } | null = null;
  if (!training) {
    rail.prepend($('.rd-icons'));
    $('.rd-pref-tools').append($('.rd-ma'), $('.rd-ctl'));
    rail.append($('[data-rd-tvcast]'), $('[data-rd-sq]'), $('[data-rd-fs]'));
    feed.append($('.rd-cur'));
    feed.append($('.rd-ytl'));
    $('.rd-preferences-body').append(adjBox, $('.rd-stations'), $('.rd-train-entry'));
  }
  feed.addEventListener('click', (e) => {
    if (training || !P.radio().on || Date.now() <= ignoreTapUntil || (e.target as HTMLElement).closest('button, input, a, .rd-rail, .rd-progress')) return;
    const song = P.current()?.id; if (!song) return;
    const now = Date.now();
    if (previousTap && previousTap.song === song && now - previousTap.at < 300 && Math.hypot(e.clientX - previousTap.x, e.clientY - previousTap.y) < 48) {
      clearTimeout(tapTimer); previousTap = null;
      if (!hasMark('liked', song)) toggleMark('liked', song);
      paintFav(); toast(t('已点赞，会多推荐类似的歌', 'Liked. More songs like this')); return;
    }
    previousTap = { at: now, x: e.clientX, y: e.clientY, song };
    clearTimeout(tapTimer);
    tapTimer = setTimeout(() => { previousTap = null; if (P.current()?.id === song && Date.now() > ignoreTapUntil) togglePlayback(); }, 300);
  }, { signal });
  signal.addEventListener('abort', () => clearTimeout(tapTimer), { once: true });
  $('.rd-swipe').addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); togglePlayback(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); P.next(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); P.prev(false); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); void openArtist(); }
  }, { signal });
  const progress = $<HTMLInputElement>('.rd-progress input'), progressTime = $<HTMLOutputElement>('.rd-progress output');
  let seeking = false, holdSeekUntil = 0, progressSong = '';
  const formatTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const progressPaint = () => {
    const song = P.current()?.id ?? '';
    if (song !== progressSong) { progressSong = song; seeking = false; holdSeekUntil = 0; progress.value = '0'; progressTime.hidden = true; }
    const duration = P.media.duration, ready = Number.isFinite(duration) && duration > 0;
    progress.disabled = !ready;
    if (!seeking && performance.now() > holdSeekUntil) progress.value = String(ready ? Math.round(P.media.currentTime / duration * 1000) : 0);
    progress.parentElement!.style.setProperty('--progress', `${Number(progress.value) / 10}%`);
  };
  progress.addEventListener('input', () => {
    seeking = true; progressTime.hidden = false;
    progressTime.textContent = `${formatTime(Number(progress.value) / 1000 * P.media.duration)} / ${formatTime(P.media.duration)}`;
    progressPaint();
  }, { signal });
  progress.addEventListener('change', () => {
    if (Number.isFinite(P.media.duration) && P.media.duration > 0) P.seek(Number(progress.value) / 1000 * P.media.duration);
    seeking = false; holdSeekUntil = performance.now() + 1500; progressTime.hidden = true; progressPaint();
  }, { signal });
  progress.addEventListener('pointercancel', () => { seeking = false; progressTime.hidden = true; progressPaint(); }, { signal });
  P.media.addEventListener('timeupdate', progressPaint, { signal });
  P.media.addEventListener('durationchange', progressPaint, { signal });
  addEventListener('tovcore:player', progressPaint, { signal });
  progressPaint();
  const comments = $<HTMLDialogElement>('.rd-comments'), commentText = $<HTMLTextAreaElement>('.rd-comments textarea'), commentError = $('.rd-comments-error');
  let commentSong = '', posting = false;
  const drafts = new Map<string, string>();
  async function loadComments(song: string) {
    const list = $('.rd-comments-list'); list.textContent = t('载入中…', 'Loading…');
    try {
      const rows = await listPosts(20, song);
      if (signal.aborted || commentSong !== song) return;
      list.innerHTML = rows.filter((p) => !p.deleted && !p.hidden).map((p) => `<article><b>${esc(p.name)}</b><p>${esc(p.body)}</p><a href="${postUrl(p.id)}">${esc(t(`回复 · ${p.replies}`, `Replies · ${p.replies}`))}</a></article>`).join('') || `<p>${esc(t('还没有留言，说说你的感受吧', 'No comments yet. Share your thoughts.'))}</p>`;
    } catch { if (commentSong === song) list.textContent = t('留言暂时无法载入，请稍后再试', 'Could not load comments. Try again later.'); }
  }
  $('.rd-comments form').addEventListener('submit', async (e) => {
    e.preventDefault(); if (posting || !commentText.value.trim()) return;
    drafts.set(commentSong, commentText.value);
    if (!getUser()) { comments.close(); toast(t('先登录，才能留言', 'Sign in to comment')); document.getElementById('auth-btn')?.click(); return; }
    const song = commentSong, body = commentText.value.trim(), button = $<HTMLButtonElement>('.rd-comments [type=submit]');
    posting = true; button.disabled = true; commentError.hidden = true;
    try { await createPost(body, song); drafts.delete(song); if (commentSong === song) { commentText.value = ''; await loadComments(song); } }
    catch (error) { if (commentSong === song) { commentError.textContent = postError(error); commentError.hidden = false; } }
    finally { posting = false; button.disabled = false; }
  }, { signal });
  comments.addEventListener('close', () => { if (commentSong) drafts.set(commentSong, commentText.value); }, { signal });
  async function openArtist() {
    const cur = P.current(); if (!cur?.a) return;
    const urls = await P.artistUrls();
    if (signal.aborted || P.current()?.id !== cur.id) return;
    const url = urls[cur.a];
    if (url) void navigate(url);
    else toast(t('暂时没有这位音乐人的主页', 'This artist has no page yet'));
  }
  function swipeAction(dx: number, dy: number) {
    if (training || !P.radio().on) return;
    const vertical = Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx) * 1.5;
    const left = dx < -60 && Math.abs(dx) > Math.abs(dy) * 1.5;
    if (!vertical && !left) return;
    ignoreTapUntil = Date.now() + 500; clearTimeout(tapTimer); previousTap = null;
    if (left) void openArtist();
    else if (dy < 0) P.next(); else P.prev(false);
  }
  let swipe: { x: number; y: number; at: number } | null = null;
  feed.addEventListener('touchstart', (e) => {
    if ((e.target as HTMLElement).closest('button, input, a, .rd-rail') || e.touches.length !== 1) { swipe = null; return; }
    swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: performance.now() };
  }, { passive: true, signal });
  feed.addEventListener('touchmove', (e) => {
    if (!swipe) return;
    const dx = e.touches[0].clientX - swipe.x, dy = e.touches[0].clientY - swipe.y;
    if ((Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx) * 1.5) || (dx < -12 && Math.abs(dx) > Math.abs(dy) * 1.5)) e.preventDefault();
  }, { passive: false, signal });
  feed.addEventListener('touchend', (e) => {
    if (!swipe || !P.radio().on || training) return;
    const dx = e.changedTouches[0].clientX - swipe.x, dy = e.changedTouches[0].clientY - swipe.y;
    if (performance.now() - swipe.at < 1000) swipeAction(dx, dy);
    swipe = null;
  }, { signal });
  feed.addEventListener('touchcancel', () => { swipe = null; }, { signal });
  let mouseStart: { x: number; y: number } | null = null;
  feed.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || (e.target as HTMLElement).closest('button, input, a, .rd-rail')) return;
    mouseStart = { x: e.clientX, y: e.clientY };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }, { signal });
  feed.addEventListener('pointerup', (e) => {
    if (!mouseStart) return;
    const dx = e.clientX - mouseStart.x, dy = e.clientY - mouseStart.y;
    mouseStart = null;
    swipeAction(dx, dy);
  }, { signal });
  feed.addEventListener('pointercancel', () => { mouseStart = null; }, { signal });
  // 选中的歌单和歌曲列表放在电台列表下面，继续复用原来的选歌单弹窗。
  $('.rd-station-songs').append($('.rd-sv-timed'), $('.rd-sv-pls'), $('.rd-sv-list'), $('.rd-sv-all'));
  function paintStations() {
    const guest = P.guestCode(), mine = !guest && !P.pickOn();
    const saved = marked('saved'), lists = P.pickLists();
    const grp = (k?: string) => k === 'sets' ? setlists() : listenLists();
    const chosen = (k?: string) => { const ids = new Set(grp(k).map((p) => p.id)); return lists.filter((p) => ids.has(p.id)); };
    page.querySelectorAll<HTMLElement>('[data-rd-station]').forEach((b) => b.setAttribute('aria-pressed', String(
      b.dataset.rdStation === 'mine' ? mine : b.dataset.rdStation === 'saved' ? !guest && P.favOnly() : !guest && !P.favOnly() && chosen(b.dataset.rdStation).length > 0)));
    for (const k of ['listen', 'sets']) {
      const g = grp(k), c = chosen(k), n = new Set(g.flatMap((p) => p.songs)).size;
      $(`.rd-${k}-sub`).textContent = !g.length ? (k === 'sets' ? t('还没有选歌单，在选歌页建一张', 'No setlists yet') : t('还没有歌单，在「歌单」页新建', 'No playlists yet'))
        : c.length && c.length < g.length ? c.map((p) => plName(p.name)).join('、') : t(`${g.length} 张 · ${n} 首，一首接一首放`, `${g.length} lists · ${n} songs`);
      ($(`[data-rd-station="${k}"]`).nextElementSibling as HTMLElement).hidden = !g.length;
    }
    $('.rd-nosaved').setAttribute('aria-pressed', String(P.favSkip()));
    $('.rd-saved-sub').textContent = saved.length ? t(`只放我收藏的 ${saved.length} 首`, `Only your ${saved.length} saved songs`) : t('在歌曲页或电台点「收藏」，就能在这里只放它们', 'Save songs to play only them');
    const others = radioFollows().map((f) => ({ code: f.code, name: f.name }));
    if (guest && !others.some((f) => f.code === guest)) others.unshift({ code: guest, name: P.guestName() });
    $('.rd-other-stations').innerHTML = others.map((f) => `<button type="button" class="rd-station" data-rd-guest="${esc(f.code)}" aria-pressed="${guest === f.code}"><i class="i-person" aria-hidden="true"></i><span><b>${esc(t(`${f.name} 的电台`, `${f.name}'s radio`))}</b><small>${h('听 TA 的电台，你的设置不变', 'Your settings stay the same')}</small></span><span class="rd-selected" aria-hidden="true">✓</span></button>`).join('');
    $('.rd-station-songs').hidden = !!guest || !P.pickOn();
  }
  addEventListener('tovcore:follows', paintStations, { signal });

  const langChip = mountLangChip($('.rd-lang'), signal);   // D-352
  // 听别人的电台 / 套用了别人的风格（D-445）：标题照旧「我的电台」（D-445 补），上面一行提示 + 回去的键
  const ofBox = $('.rd-of'), ofBtn = ofBox.querySelector('button')!;
  const paintOf = () => {
    const g = P.radio().on ? P.guestName() : '', from = P.styleBackupFrom();
    const fav = !P.guestName() && P.pickOn();   // 只放收藏 / 歌单（D-452、D-453）：一眼能回去
    ofBox.hidden = !g && !fav && !from;
    if (g) { ofBox.querySelector('span')!.textContent = t(`正在听 ${g} 的电台，你的设置没变`, `Playing ${g}’s radio — yours is unchanged`); ofBtn.textContent = t('回到我的电台', 'Back to mine'); ofBtn.onclick = () => void P.leaveGuest(); }
    else if (fav) { ofBox.querySelector('span')!.textContent = t('现在只放你选的歌', 'Playing only your picks'); ofBtn.textContent = t('回到我的电台', 'Back to my radio'); ofBtn.onclick = () => void P.leavePick().then(() => dispatchEvent(new Event('tovcore:player'))); }
    else if (from) { ofBox.querySelector('span')!.textContent = t(`用的是 ${from} 的电台风格`, `Using ${from}’s radio style`); ofBtn.textContent = t('换回我原来的', 'Restore mine'); ofBtn.onclick = () => void P.restoreMyStyle(); }
  };
  paintOf();
  for (const ev of ['tovcore:guest', 'tovcore:player', 'tovcore:lang']) addEventListener(ev, paintOf, { signal });
  let draft: RecoIntent = defaultIntent();
  let tempoFor = '', tempoAbort: AbortController | null = null;

  // 歌词（JOSHUA 2026-10-12）：点开才取，同歌词本取票最多那份（rpc 已按净支持数排好）
  let lyFor = '';
  $<HTMLDetailsElement>('.rd-ly').addEventListener('toggle', async (e) => {
    const id = P.current()?.id, el = e.currentTarget as HTMLDetailsElement;
    if (!el.open || !id || lyFor === id) return;
    lyFor = id; const b = $('.rd-ly-b'); b.textContent = t('载入中…', 'Loading…');
    const { data } = await songLyrics(id);
    if (lyFor !== id) return;
    const rows = ((data ?? []) as { body?: string; status?: string; lang?: string }[]).filter((r) => r.status !== 'hidden' && r.body?.trim());
    const body = displayLyrics(rows, rows.find((r) => base(r.lang ?? '') === base(lang())) ?? rows[0]).trim();   // 界面语言那份优先，再按票（D-447，同安卓）
    b.innerHTML = body ? `<p class="rd-ly-t">${esc(body)}</p>` : `<span class="small muted">${t('这首歌还没有歌词，可以在歌曲页发布', 'No lyrics yet — you can post them on the song page')}</span>`;
  }, { signal });
  const paintFav = () => {
    const cur = P.current(), id = cur?.id ?? '', on = !!id && hasMark('saved', id);
    const liked = !!id && hasMark('liked', id);
    $('.rd-like').setAttribute('aria-pressed', String(liked));
    $('.rd-like svg').setAttribute('fill', liked ? 'currentColor' : 'none');
    $('.rd-fav').setAttribute('aria-pressed', String(on));
    $('.rd-fav').innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="${on ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4Z"/></svg>`;
    $('.rd-fav2').innerHTML = `<i class="${on ? 'i-fav-on' : 'i-fav'}" aria-hidden="true"></i> ${on ? h('已收藏', 'Saved') : h('收藏', 'Save')}`;
    $('.rd-ma').hidden = !cur?.a || P.isOriginal(id);
    $('.rd-ma').setAttribute('aria-pressed', String(!!cur?.a && isMoreArtist(cur.a)));
    $('.rd-skip').setAttribute('aria-pressed', String(!!id && hasMark('skip', id)));
    $('.rd-stag').dataset.seasonTag = id;
    $('.rd-stag').hidden = !poolSong(id);
  };
  const moreM = $('.rd-more-m'), moreB = $('.rd-more-b');
  const closeMore = () => { moreM.hidden = true; moreB.setAttribute('aria-expanded', 'false'); };
  const handleIcons = (e: Event) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button'), cur = P.current();
    if (!b || !cur) return;
    if (b === moreB) { moreM.hidden = !moreM.hidden; moreB.setAttribute('aria-expanded', String(!moreM.hidden)); return; }
    if (b.matches('.rd-like')) toast(toggleMark('liked', cur.id) ? t('已点赞，会多推荐类似的歌', 'Liked. More songs like this') : t('已取消点赞', 'Like removed'));
    else if (b.matches('.rd-fav')) toast(toggleMark('saved', cur.id) ? t('已收藏，随机播放时会更常排到它', 'Saved. You’ll hear it more often in shuffle') : t('已取消收藏', 'Removed from saved'));
    else if (b.matches('.rd-ma') && cur.a) toast(toggleMark('moreArtist', cur.a) ? t(`已收藏「${cur.a}」：电台和随机会多放 Ta 的歌`, `Saved ${cur.a} — played more on radio and shuffle`) : t(`已取消收藏「${cur.a}」`, `Removed ${cur.a} from saved artists`));
    else if (b.matches('.rd-skip')) P.markCurrent('skip');
    else if (b.matches('[data-rd-copy]')) {
      const url = `${location.origin}/song/${encodeURIComponent(cur.id)}/?play=1`;
      navigator.clipboard.writeText(url).then(() => toast(t('链接已复制，发给别人打开就能放这首', 'Link copied — anyone can open it to play this song')), () => prompt(t('复制这个链接：', 'Copy this link:'), url));
    } else if (b.matches('[data-rd-block]') && cur.a) void openBlockDialog(cur.id, cur.a);
    if (b.closest('.rd-more-m')) closeMore();
    paintFav();
  };
  $('.rd-icons').addEventListener('click', handleIcons, { signal });
  $('.rd-pref-tools').addEventListener('click', handleIcons, { signal });
  document.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('.rd-icm')) closeMore(); }, { signal });
  window.addEventListener('tovcore:store', paintFav, { signal });
  window.addEventListener('tovcore:store', paintSv, { signal });
  // 「这首歌」下面的收藏（D-447，同安卓 RadioSongBlock）；选入歌单靠 data-add（PlaylistPicker）
  $('.rd-fav2').addEventListener('click', () => {
    const cur = P.current(); if (!cur) return;
    toast(toggleMark('saved', cur.id) ? t('已收藏，随机播放时会更常排到它', 'Saved. You’ll hear it more often in shuffle') : t('已取消收藏', 'Removed from saved'));
    paintFav();
  }, { signal });
  // 点当前这首 = 打开正在播放（同安卓 Nav.push(NowPlaying)）
  $('[data-rd-now]').addEventListener('click', () => document.querySelector<HTMLElement>('[data-pl-open]')?.click(), { signal });
  // 栏里那行小字点了弹「为什么放这首」（D-442）
  $('.rd-bw').addEventListener('click', () => { const id = P.current()?.id; if (id && $('.rd-bw').dataset.why) openWhy(id); }, { signal });

  // 节奏投票（D-222 / D-274）：同播放页，取歌曲页的「节奏」卡外壳再接上投票
  function tempo(id: string) {
    if (id === tempoFor) return;
    tempoFor = id; tempoAbort?.abort(); tempoAbort = new AbortController();
    const box = $('.rd-tempo'), ac = tempoAbort;
    box.innerHTML = ''; $('.rd-this').hidden = true; $('.rd-th').hidden = true;
    $<HTMLDetailsElement>('.rd-rev').open = false; $<HTMLDetailsElement>('.rd-ly').open = false; $('.rd-ly-b').innerHTML = ''; lyFor = '';
    fetch(`/song/${id}/`, { signal: ac.signal }).then((r) => (r.ok ? r.text() : '')).then((html) => {
      if (ac.signal.aborted) return;
      const d = new DOMParser().parseFromString(html, 'text/html'), el = d.querySelector('[data-tempo-song]');
      // 这首歌的评分评论（同播放页 Player.astro review()）：没评的显示「还没有评鉴」
      const v = d.querySelector('.theo .verdict')?.innerHTML ?? '';
      const more = $<HTMLAnchorElement>('.rd-rev-more'); more.href = `/song/${id}#r-h`; more.hidden = !v;
      // 那行右边是分数 + 星（stars() 自带分数，没评写「未评」）；没评鉴写一句（D-447，同安卓 RadioSongBlock）
      const st = d.querySelector('.theo .r-row .stars');
      $('.rd-rev-b').innerHTML = v || (d.querySelector('.theo') ? t('还没有评鉴', 'Not reviewed yet') : t('这首歌还没有做神学评鉴。', 'This song hasn’t been reviewed for theology yet.'));
      $('.rd-rev-s').innerHTML = st?.outerHTML.replace('stars--lg', 'stars--sm') ?? `<span class="muted">${h('未评', 'Not rated')}</span>`;
      // 当前这首的神学评分浅紫胶囊（D-392 / D-447，同安卓）：真实分数，没评不出
      const th = parseFloat(st?.querySelector('.num:not(.empty)')?.firstChild?.textContent ?? ''), thEl = $('.rd-th');
      thEl.hidden = !(th >= 0); thEl.textContent = th >= 0 ? t(`歌词神学评分 ${th.toFixed(1)}`, `Lyrics theology ${th.toFixed(1)}`) : '';
      $('.rd-this').hidden = false;
      if (!el) return;
      box.innerHTML = el.outerHTML + (d.querySelector('[data-tv-target]')?.outerHTML ?? '');  // + 风格 / 声音，边听边标（D-306）
      startTempoVote(box, ac.signal);
      startTagVote(box, ac.signal);
    }).catch(() => {});
  }

  // 音频框里的内容（D-416，同安卓 TimedLyrics.kt AudioStage）：在放电台、放音频时三选一，整首歌期间不变——
  // ①有对得上的 LRC（爱赞美 mp3 且 zanmei_id = 这段 mp3 编号）→ 滚动歌词（D-414，样式 D-415）；
  // ②没有但有纯歌词 → 一段静态诗句（lib/excerpt.ts，不滚动、不假装同步）；③都没有 → 封面 + 宋体歌名 + 音乐人。
  // 动效：第一次出现 420ms；切歌旧的 160ms 淡出、新的 260ms 从下方轻移淡入。
  // 歌词只画有字的行，按离当前行的距离分三层（d0 当前 / d1 相邻 / d2 远一行，再远不显示）；间奏焦点停在上一句，2 秒后变淡、4 秒后整块淡出
  const afv = $('.rd-afv'), lrcBox = $('.rd-lrc'), stageBox = $('.rd-stage'), lrcRows = new Map<string, LrcRow[]>(), plain = new Map<string, string>();
  let lrcKey = '', lrcLines: LrcLine[] = [], lrcDom: number[] = [], lrcNow = -2, shown = false, outAt = 0;
  const base = (l: string) => l.split('-')[0];
  async function timedRows(id: string): Promise<LrcRow[]> {
    const have = lrcRows.get(id);
    if (have) return have;
    const { data, error } = await staticTimed(id);
    if (error) return [];
    const rows: LrcRow[] = (data ?? []).map((r: { lang: string; lrc: string; zanmei_id: unknown; youtube: string | null; trans: string | null }) =>
      ({ lang: r.lang, lrc: r.lrc, zanmei_id: String(r.zanmei_id ?? ''), youtube: r.youtube ?? '', trans: r.trans ?? '' }));
    lrcRows.set(id, rows);
    return rows;
  }
  // 纯歌词：同歌词本取票最多那份（rpc 已按净支持数排好），界面语言那份优先；空串 = 没有
  async function plainBody(id: string): Promise<string> {
    const have = plain.get(id);
    if (have !== undefined) return have;
    const { data, error } = await songLyrics(id);
    if (error) return '';
    const rows = ((data ?? []) as { body?: string; status?: string; lang?: string }[]).filter((r) => r.status !== 'hidden' && r.body?.trim());
    const body = displayLyrics(rows, rows.find((r) => base(r.lang ?? '') === base(lang())) ?? rows[0]);
    plain.set(id, body);
    return body;
  }
  function stageClear(out: boolean) {
    lrcLines = []; lrcDom = []; lrcNow = -2;
    if (out && shown) { afv.classList.add('out'); outAt = Date.now(); return; }   // 先淡出，新的来了再换
    afv.classList.remove('out');
    lrcBox.hidden = true; lrcBox.className = 'rd-lrc'; lrcBox.replaceChildren();
    stageBox.hidden = true; stageBox.replaceChildren(); exChunks = [];
    if (!out) shown = false;
  }
  function stageShow(key: string, fill: () => void) {
    const wait = Math.max(0, outAt + 160 - Date.now());
    setTimeout(() => {
      if (signal.aborted || lrcKey !== key) return;
      afv.classList.remove('out');
      lrcBox.hidden = true; lrcBox.className = 'rd-lrc'; lrcBox.replaceChildren();
      stageBox.hidden = true; stageBox.replaceChildren(); exChunks = [];
      afv.style.setProperty('--rd-in', shown ? '260ms' : '420ms');
      shown = true;
      fill();
    }, wait);
  }
  function lrcSync() {
    if (training) return;
    const cur = P.radio().on && !lyricsHidden(P.current()?.id) ? P.current() : null, id = cur?.id ?? '', z = id ? P.mp3Id() : '', key = id && `${id}|${z}|${lang()}`;
    if (key === lrcKey) return;
    lrcKey = key;
    stageClear(!!key);
    if (!key || !cur) return;
    void (async () => {
      const row = z ? pickLrc(await timedRows(id).catch(() => []), z, lang()) : null;
      const lines = row ? rowLines(row) : [];   // 带中文翻译（D-476 补）
      if (lines.some((l) => l.text)) return stageShow(key, () => {
        lrcLines = lines;
        const inner = document.createElement('div');
        inner.className = 'rd-lrc-in';
        let n = 0;
        lrcDom = lrcLines.map((l) => {
          if (!l.text) return -1;
          const p = document.createElement('p');
          p.textContent = l.text;
          if (!/[\u3400-\u9fff]/.test(l.text)) p.className = 'en';
          if (l.tr) { const s = document.createElement('span'); s.className = 'tr'; s.textContent = l.tr; p.append(s); p.classList.add('has-tr'); }
          inner.append(p);
          return n++;
        });
        lrcBox.append(inner); lrcBox.hidden = false; lrcTick();
      });
      if (signal.aborted || lrcKey !== key) return;
      const body = await plainBody(id).catch(() => '');
      const ex = bilingualChunks(body) ?? excerptChunks(body);
      stageShow(key, () => {
        if (ex) {
          stageBox.className = 'rd-stage rd-ex';
          exChunks = ex; exK = 0; exAt = Date.now(); paintChunk();
        } else {
          stageBox.className = 'rd-stage rd-id';
          stageBox.innerHTML = `<div class="rd-id-cv"></div><p class="m">${esc(cur.t)}</p>${cur.a ? `<p class="a">${esc(cur.a)}</p>` : ''}`;
          paintCover(stageBox.querySelector<HTMLElement>('.rd-id-cv')!, cur.t, cur.g, true);
        }
        stageBox.hidden = false;
      });
    })();
  }
  // 没时间轴：纯歌词两行一组轮着显示（D-419，同安卓 ExcerptView）：播放中每 6 秒淡入下一组，暂停就停；不假装同步
  let exChunks: string[][] = [], exK = 0, exAt = 0;
  const latin = (x: string) => !/[\u2e80-\u9fff\uac00-\ud7af]/.test(x);
  function paintChunk() {
    const c = exChunks[exK]; if (!c) return;
    const before = exChunks.slice(Math.max(0, exK - 2), exK).flat().slice(-3), after = exChunks.slice(exK + 1, exK + 3).flat().slice(0, 3);
    const context = (lines: string[]) => lines.map((l) => `<p class="context">${esc(l)}</p>`).join('');
    stageBox.innerHTML = `<div class="rd-exc">${context(before)}${c.map((l, n) => `<p class="${n ? 's' : 'm'}${latin(l) ? ' en' : ''}">${esc(l)}</p>`).join('')}${context(after)}</div>`;
  }
  const exTimer = setInterval(() => {
    if (tvModeOn() || exChunks.length < 2 || !P.isPlaying()) { exAt = Date.now(); return; }   // TV 全屏层盖着底层电台页，歌词不用画；exAt 照常刷新，退出 TV 后等满 6 秒才换组，不跳组
    if (Date.now() - exAt < 6000) return;
    exAt = Date.now(); exK = (exK + 1) % exChunks.length;
    const el = stageBox.querySelector<HTMLElement>('.rd-exc');
    if (!el) return paintChunk();
    el.classList.add('out');
    setTimeout(() => { if (exChunks.length) paintChunk(); }, 320);
  }, 500);
  signal.addEventListener('abort', () => clearInterval(exTimer));

  // 放 YouTube 时视频下面的歌词带（D-421，同安卓 YouTubeLyricsStrip）：当前英文一行 + 中文翻译一行，换句时淡入；间奏 4 秒后两行淡出（位置留着）
  const ytl = $('.rd-ytl'), ytlM = ytl.querySelector<HTMLElement>('.m')!, ytlT = ytl.querySelector<HTMLElement>('.tr')!;
  let ytlKey = '', ytlLines: LrcLine[] = [], ytlCur = -2;
  function ytlSync() {
    if (training) return;
    const cur = P.radio().on && !lyricsHidden(P.current()?.id) ? P.current() : null, v = cur ? P.currentVideo() : '', key = v && `${cur!.id}|${v}`;
    if (key === ytlKey) return;
    ytlKey = key; ytlLines = []; ytlCur = -2; ytl.hidden = true;
    if (!key) return;
    void timedRows(cur!.id).catch(() => [] as LrcRow[]).then((rows) => {
      if (signal.aborted || ytlKey !== key) return;
      ytlLines = lrcForVideo(rows, v);
      ytl.hidden = !ytlLines.some((l) => l.text);
      ytlTick();
    });
  }
  // 一行放不下就按比例缩小字号（最小 12px），再放不下才省略号（D-443，同安卓 FitLine）
  function ytlFit(el: HTMLElement, base: number) {
    el.style.fontSize = el.style.lineHeight = '';
    const w = el.scrollWidth, max = ytl.clientWidth - 24;
    if (!w || w <= max) return;
    const px = Math.max(12, base * max / w * 0.98);
    el.style.fontSize = `${px}px`; el.style.lineHeight = `${Math.round(px * 1.35)}px`;
  }
  function ytlTick() {
    if (!ytlLines.length) return;
    const pos = (P.media.currentTime || 0) * 1000, i = lrcIndexAt(ytlLines, pos), l = ytlLines[i];
    let k = -1;
    if (l?.text) k = i;
    else if (l && pos - l.ms < 4000) { for (let j = i - 1; j >= 0; j--) if (ytlLines[j].text) { k = j; break; } }
    if (k === ytlCur) return;
    ytlCur = k;
    ytl.classList.add('out');
    setTimeout(() => {
      if (ytlCur !== k) return;
      const x = ytlLines[k];
      ytlM.textContent = x?.text ?? ''; ytlT.textContent = x?.tr ?? '';
      ytlFit(ytlM, 19); ytlFit(ytlT, 18);
      ytl.classList.remove('out');
    }, 160);
  }
  const ytlTimer = setInterval(() => { if (!tvModeOn() && ytlLines.length && P.isPlaying()) ytlTick(); }, 150);   // TV 时停画底层歌词带（状态保留，退出后下一拍按当前进度补画）
  signal.addEventListener('abort', () => clearInterval(ytlTimer));
  for (const ev of ['tovcore:player', 'tovcore:lang']) window.addEventListener(ev, ytlSync, { signal });
  // 横屏 / 全屏的字幕、手势、侧栏挪到全站共用的 FullLayer（电台和音乐页一套）；这里只留电台设置对话框收起时去掉半屏样式
  $<HTMLDialogElement>('.rd-preferences').addEventListener('close', (e) => (e.currentTarget as HTMLElement).classList.remove('rd-side'), { signal });
  function lrcTick() {
    if (tvModeOn() || !lrcLines.length) return;   // 同上：TV 时不画底层滚动歌词，退出后 timeupdate 自然补画到当前句
    const inner = lrcBox.firstElementChild as HTMLElement | null;
    if (!inner) return;
    const f = lrcFocus(lrcLines, (P.media.currentTime || 0) * 1000);
    lrcBox.classList.toggle('dim', f.gap > 2000);
    lrcBox.classList.toggle('gone', f.gap > 4000);
    const k = f.idx < 0 ? -1 : lrcDom[f.idx];
    if (k === lrcNow) return;
    lrcNow = k;
    const ps = inner.children, c = Math.max(0, k);
    for (let j = 0; j < ps.length; j++) {
      const d = k < 0 ? (j === 0 ? 1 : j === 1 ? 2 : 9) : Math.abs(j - c);
      ps[j].className = (ps[j].classList.contains('en') ? 'en ' : '') + (ps[j].classList.contains('has-tr') ? 'has-tr ' : '') + (d <= 4 ? `d${d}` : '');
    }
    const el = ps[c] as HTMLElement | undefined;
    // 字号有过渡，等它定下来再量位置（280ms），整组平移到框中间
    if (el) setTimeout(() => { if (lrcNow === k) inner.style.transform = `translateY(${lrcBox.clientHeight / 2 - el.offsetTop - el.offsetHeight / 2}px)`; }, 280);
  }
  P.media.addEventListener('timeupdate', lrcTick, { signal });

  // 收藏电台（D-448 / D-453）：左收藏开关、右歌单（弹框多选）、选的歌列表（先 8 首，「全部 N 首」展开），开着时「想听什么」收起来
  let svAll = false;
  const SV_PREVIEW = 8;
  function paintSv() {
    const g = !!P.guestName() && P.radio().on, saved = marked('saved'), lists = P.pickLists(), on = P.pickOn() && !g, cur = P.current()?.id, radioOn = P.radio().on;
    $('.rd-sv').hidden = g;
    adjBox.classList.toggle('fav', on);
    const fb = $('[data-rd-favonly]'), lb = $('[data-rd-lists]');
    // D-459：点一下循环 关 → 只放收藏 → 不放收藏 → 关
    const fo = P.favOnly(), fs = P.favSkip();
    fb.setAttribute('aria-pressed', String(fo || fs));
    fb.innerHTML = `<span aria-hidden="true">${fs ? '⊘' : '♥'}</span> ` + esc(fo ? t(`只放收藏 · ${saved.length}`, `Only saved · ${saved.length}`) : fs ? t(`不放收藏 · ${saved.length}`, `No saved · ${saved.length}`) : t(`收藏 · ${saved.length}`, `Saved · ${saved.length}`));
    lb.setAttribute('aria-pressed', String(lists.length > 0));
    lb.innerHTML = '<span aria-hidden="true">☰</span> ' + esc(lists.length ? t(`歌单 · 已选 ${lists.length} 张`, `Playlists · ${lists.length} selected`) : t('歌单', 'Playlists'));
    const pls = $('.rd-sv-pls');
    pls.hidden = !lists.length;
    pls.innerHTML = lists.map((l) => `<button type="button" data-rd-unlist="${esc(l.id)}" aria-label="${esc(t(`去掉「${l.name}」`, `Remove ${l.name}`))}">${esc(l.name)} · ${l.songs.length} <span aria-hidden="true">✕</span></button>`).join('');
    $('.rd-sv-empty').hidden = saved.length > 0 || playlists().length > 0;
    // 只放有滚动歌词的（JOSHUA 2026-10-27，同安卓）：开着时下面的列表也只列有的
    const tm = $<HTMLButtonElement>('.rd-sv-timed'), tOn = P.pickTimed();
    tm.hidden = !on;
    tm.setAttribute('aria-pressed', String(tOn));
    tm.textContent = t(`只放有滚动歌词的 · ${P.pickPlayable(undefined, undefined, undefined, true).length} 首`, `Synced lyrics only · ${P.pickPlayable(undefined, undefined, undefined, true).length}`);
    const songs = on ? P.pickAll().filter((id) => P.pickMatches(id) && (!tOn || !timedLoaded() || timedOk(id, P.playbackFilter()))) : [], playableSet = new Set(on ? P.pickPlayable() : []);
    const list = $('.rd-sv-list'), all = $<HTMLButtonElement>('.rd-sv-all');
    list.hidden = !on; all.hidden = !on || songs.length <= SV_PREVIEW;
    all.textContent = svAll ? t('收起', 'Show less') : t(`全部 ${songs.length} 首 ›`, `All ${songs.length} ›`);
    if (!on) return;
    const savedSet = new Set(saved);
    list.innerHTML = (svAll ? songs : songs.slice(0, SV_PREVIEW)).map((id) => {
      const ok = playableSet.has(id), s = poolSong(id), isCur = radioOn && cur === id;
      return `<li><button type="button" data-rd-favplay="${esc(id)}"${ok ? '' : ' disabled'} class="${isCur ? 'cur' : ''}" title="${esc(t('从这首开始放', 'Play from here'))}"><span class="rd-sv-i" aria-hidden="true">${isCur ? '▶︎' : savedSet.has(id) ? '♥' : '♪'}</span><span class="rd-sv-tx"><b data-sid="${esc(id)}">${esc(s?.title ?? id)}</b><span class="small muted">${ok ? esc(s?.artist ?? '') : esc(t('暂时没有音源', 'No audio yet'))}</span></span></button></li>`;
    }).join('');
    // 推荐池外的收藏（神学分 < 7 等）池里没歌名：从搜索索引补
    const miss = [...list.querySelectorAll<HTMLElement>('b[data-sid]')].filter((x) => x.textContent === x.dataset.sid);
    if (miss.length) songIndex().then((idx) => miss.forEach((x) => { const r = idx.get(x.dataset.sid!); if (r) { x.textContent = r[1]; const a = x.nextElementSibling as HTMLElement; if (a && !a.textContent) a.textContent = r[3] ?? ''; } }));
  }
  // 选歌单的框（D-453，同安卓 RadioListsSheet）：两组勾选，全选 / 全不选，底部「放这 N 张 · 共 M 首」；上次选的还勾着
  const lsDlg = $<HTMLDialogElement>('.rd-ls-dlg');
  let lsSel = new Set<string>();
  function paintLs() {
    const every = playlists().map((p) => p.id), allOn = every.length > 0 && every.every((id) => lsSel.has(id));
    const sel = $<HTMLButtonElement>('.rd-ls-allsel');
    sel.hidden = !every.length;
    sel.textContent = allOn ? t('全不选', 'Select none') : t('全选', 'Select all');
    const group = (title: string, ls: ReturnType<typeof playlists>) => !ls.length ? '' : `<p class="rd-ls-g">${esc(title)}</p>` + ls.map((l) =>
      `<label class="rd-ls-row"><input type="checkbox" value="${esc(l.id)}"${lsSel.has(l.id) ? ' checked' : ''} /><span>${esc(plName(l.name))}</span><span class="small muted">${esc(t(`${l.songs.length} 首`, `${l.songs.length} songs`))}</span></label>`).join('');
    $('.rd-ls-body').innerHTML = every.length ? group(t('选歌单 · 聚会用', 'Setlists · for services'), setlists()) + group(t('听歌歌单', 'Listening playlists'), listenLists())
      : `<p class="small muted">${esc(t('还没有歌单。在歌单页新建，或在收藏里多选「导入歌单」', 'No playlists yet. Make one on the Playlists page'))}</p>`;
    const n = P.pickPlayable(false, [...lsSel]).length, go = $<HTMLButtonElement>('.rd-ls-go');
    go.textContent = !lsSel.size ? t('不放歌单', 'No playlists') : !n ? t('选的歌单里还没有能放的歌', 'No playable songs') : t(`放这 ${lsSel.size} 张 · 共 ${n} 首`, `Play ${lsSel.size} · ${n} songs`);
    go.disabled = lsSel.size > 0 && !n;
  }
  function openLs() { const every = new Set(playlists().map((p) => p.id)); lsSel = new Set(P.radioLists().filter((id) => every.has(id))); paintLs(); lsDlg.showModal(); }
  lsDlg.addEventListener('change', (e) => { const x = e.target as HTMLInputElement; if (x.type !== 'checkbox') return; if (x.checked) lsSel.add(x.value); else lsSel.delete(x.value); paintLs(); }, { signal });
  lsDlg.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (e.target === lsDlg || b?.closest('.rd-ls-cancel')) return lsDlg.close();
    if (b?.matches('.rd-ls-allsel')) { const every = playlists().map((p) => p.id); lsSel = every.every((id) => lsSel.has(id)) ? new Set() : new Set(every); return paintLs(); }
    if (b?.matches('.rd-ls-go')) { lsDlg.close(); void P.changeRadioLists([...lsSel]).then(() => { paint(); paintOf(); }); }
  }, { signal });

  // 「显示首数」（JOSHUA 2026-10-14 先给管理员，D-465 起所有人都有、默认开；同安卓 RadioCounts）：base = 推荐池里过了音源 / 语言 / 神学分、在当前快慢路线里的歌；
  // 快慢 / 音源 / 语言 / 神学分各组不受自己那组限制；歌词 = base 里有时间轴的
  let admCnt = true;
  try { admCnt = localStorage.getItem('tovcore:adminCounts') !== '0'; } catch {}
  $<HTMLInputElement>('.rd-adm input').checked = admCnt;
  let cntRun = 0;
  function paintCounts2() {
    // 先让点的那一下画出来再数（D-471，同安卓 / iOS 改后台算：网页只有一个线程，排到下一轮再数）；连着点只数最后一次
    const run = ++cntRun;
    setTimeout(() => { if (run === cntRun) paintCountsNow(run); }, 0);
  }
  function paintCountsNow(run: number) {
    page.querySelectorAll('.rd-n2').forEach((x) => x.remove());
    const r = P.radio(), pool = poolIds().map((id) => poolSong(id)).filter(Boolean) as RecoSong[];
    // 最上面一行（D-464，所有人都看得到）：电台能挑的（硬条件都过了）里，对上焦点 / 风格这些（加权）选择的有几首
    const box = $('.rd-cnt'), fav = P.pickOn() && !P.guestName();
    if (pool.length || fav) void P.radioMatch().then(([canPlay, fit]) => {
      if (run !== cntRun) return;
      box.hidden = false;
      box.textContent = (isDefaultIntent(P.radio().intent) || fav ? t(`现在电台池里有 ${canPlay} 首`, `${canPlay} songs in the radio pool`) : t(`现在电台池里有 ${canPlay} 首，${fit} 首对上你选的`, `${canPlay} songs in the pool, ${fit} match your picks`))
        + (admCnt && pool.length ? t(`（推荐池 ${pool.length} 首）`, ` (pool ${pool.length})`) : '');
    });
    if (!admCnt || !pool.length) return;
    // 胶囊首数在「电台能放的」里数（D-468：不再听 / 放得了 / 不放收藏先扣掉，原来数整个推荐池，「歌词 135」而池里只有 6 首）
    void P.radioEligiblePool().then((pool) => { if (run === cntRun) paintChipCounts(r, pool); });
  }
  const paintChipCounts = makePaintChipCounts(page);
  $('.rd-adm input').addEventListener('change', (e) => {
    admCnt = (e.target as HTMLInputElement).checked;
    try { localStorage.setItem('tovcore:adminCounts', admCnt ? '1' : '0'); } catch {}
    paintCounts2();
  }, { signal });
  // 歌词清单（D-463）开电台页就实时拉一次（10 分钟内不重拉）；到了把后面的歌按它换、首数重数
  void loadTimed().then(() => P.applyTimed());
  addEventListener('tovcore:timed', () => paintCounts2(), { signal });
  addEventListener('tovcore:pool', () => paint(), { signal });   // 低分那份推荐池并进来了（D-465）

  function paint() {
    page.classList.toggle('rd-paused', !!P.current() && !P.isPlaying());
    paintSv(); paintStations();
    $('[data-rd-repeat]').setAttribute('aria-pressed', String(P.mode().repeat === 'one'));
    void loadPool().then(() => {
      paintCounts2();   // 首数
    });
    const r = P.radio(), cur = P.current();
    $('.rd-side-song b').textContent = cur?.t ?? '';
    $('.rd-side-song [data-add]').dataset.add = cur?.id ?? '';
    page.querySelectorAll<HTMLElement>('[data-lane]').forEach((b) => b.setAttribute('aria-pressed', String(r.lane === 'm' || b.dataset.lane === r.lane)));
    page.querySelectorAll<HTMLElement>('.rd-filt .rd-chips:not([data-k="lane"]):not([data-k="lean"]):not([data-k="focus"]):not([data-k="theo"]):not([data-k="timed"])').forEach((g) => g.querySelectorAll<HTMLElement>('[data-v]').forEach((b) => {
      b.setAttribute('aria-pressed', String(P.playbackFilter()[g.dataset.k as 'sources' | 'langs'].includes(b.dataset.v!)));
    }));
    $('[data-rd-timed]').setAttribute('aria-pressed', String(!!r.filter.timed));   // 歌词（D-463）
    const theo = radioFilterTheo(r.filter);   // 神学分门槛（D-465）
    page.querySelectorAll<HTMLElement>('.rd-chips[data-k="theo"] [data-v]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.v) === theo)));
    // 调整框：在放时挪到图标排下面，没在放时挪到「开始播放」上面；遥控电视在放时在这首歌标签下面，没在放时在最下面（D-447，同安卓）
    if (training) $('.rd-cur').after(adjBox);
    page.classList.toggle('rd-live', !training && r.on);
    paintLyricsPreference();
    if (!training) $('.rd-cur').hidden = !r.on;
    rail.hidden = training || !r.on;
    const picked = r.intent.era.length + r.intent.style.length + r.intent.sound.length + (r.intent.form ?? []).length + (isDefaultVera(r.intent.vera) ? 0 : (r.intent.vera ?? []).length), mt = $('.rd-filt [data-rd-adjust]');
    mt.textContent = !more.hidden ? t('收起', 'Less') : picked ? t(`更多 · ${picked}`, `More · ${picked}`) : t('更多', 'More');
    mt.classList.toggle('hint', picked > 0);
    ($('[data-rd-reset]') as HTMLButtonElement).disabled = !picked;
    draft = structuredClone(r.intent); paintDraft();
    const fav = P.pickOn() && !P.guestName();
    page.querySelectorAll<HTMLElement>('[data-rd-start]').forEach((x) => { x.innerHTML = '<i class="i-play" aria-hidden="true"></i> ' + esc(fav ? t(`开始播放${P.pickName()}`, `Play ${P.pickName()}`) : t('开始播放我的电台', 'Start my radio')); });
    $('.rd-off').hidden = r.on;
    $('.rd-on').hidden = training ? !cur : !r.on;
    $('.rd-training').hidden = !training;
    $('.rd-song').hidden = !cur;
    if (training) $('.rd-train-empty').hidden = !!cur;
    // 副标题跟着状态（同安卓 RadioHeader）：在放才说「只放 N 分以上」（D-302；D-465 门槛按用户选的，不限就不说）
    $('.rd-sub').textContent = r.on && theo > 0 ? t(`按你的口味一直放下去：只放神学分 ${theo} 分以上的歌，越听越懂你`, `Plays on to your taste — only songs rated ${theo}+ for theology`) : t('按你的口味一直放下去，越听越懂你', 'Plays on to your taste and learns as you listen');
    const playing = P.isPlaying();
    $('.rd-hb').innerHTML = `<i class="${playing ? 'i-pause' : 'i-play'}" aria-hidden="true"></i>`;
    $('.rd-hb').setAttribute('aria-label', playing ? t('暂停', 'Pause') : cur ? t('继续播放', 'Resume') : t('播放第一首', 'Play the first song'));
    const big = page.querySelector<HTMLElement>('[data-rd-bigplay]'); if (big) { big.innerHTML = `<i class="${playing ? 'i-pause' : 'i-play'}" aria-hidden="true"></i><span>${esc(playing ? t('暂停', 'Pause') : cur ? t('继续播放', 'Resume') : t('播放', 'Play'))}</span>`; big.setAttribute('aria-label', playing ? t('暂停', 'Pause') : t('播放', 'Play')); }
    const sq = P.videoSquare(), sqB = $('[data-rd-sq]');
    $('.rd-afr').classList.toggle('sq', sq);
    const aspect = P.videoAspect();
    $('.rd-afr').classList.toggle('portrait', aspect === 'portrait');
    feed.classList.toggle('portrait', aspect === 'portrait');
    sqB.classList.toggle('sq', sq);
    const ratioLabel = aspect === 'portrait' ? '9:16' : sq ? '1:1' : t('原始', 'Original');
    const ratioRect = aspect === 'portrait' ? 'x="7" y="3" width="10" height="18"' : sq ? 'x="4" y="4" width="16" height="16"' : 'x="3" y="7" width="18" height="10"';
    sqB.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect ${ratioRect} rx="2"/></svg><span class="rd-ratio-label">${ratioLabel}</span>`;
    sqB.setAttribute('aria-label', t('切换比例：原始、1:1、竖屏 9:16', 'Cycle aspect: original, square, portrait 9:16'));
    // 栏里那行小字（D-442 / D-447，同安卓 HeroBar）：为什么放这首（点了弹解释）；算不出时音频写「音频 · 路线 · 神学分 ≥ 7」，视频写「按你的口味一直放，越听越懂你」
    const why = r.on && cur && !fav ? explainSong(cur.id, r.lane) : null, bw = $<HTMLButtonElement>('.rd-bw');
    bw.textContent = r.on && fav ? t(`只放${P.pickName()} · ${P.pickPlayable().length} 首`, `Only ${P.pickName()} · ${P.pickPlayable().length}`)
      : why ? reasonText(why.reason, why.key, r.lane)
      : document.documentElement.classList.contains('yt-on') ? t('按你的口味一直放，越听越懂你', 'Learns your taste as you listen')
      : t('音频', 'Audio') + (r.on ? ' · ' + (r.lane === FAST ? t('偏快', 'Fast') : r.lane === BALANCED ? t('平衡', 'Balanced') : t('偏慢', 'Slow')) + (theo > 0 ? t(` · 神学分 ≥ ${theo}`, ` · Theology ≥ ${theo}`) : '') : '');
    bw.dataset.why = why ? '1' : '';
    bw.disabled = !why;
    if (why) bw.setAttribute('aria-label', t('为什么放这首', 'Why this song') + '：' + bw.textContent); else bw.removeAttribute('aria-label');
    if (!r.on || !cur) $('[data-rd-hero]').classList.remove('has-lean');
    else glow($('[data-rd-hero]'), P.isOriginal(cur.id) ? '' : cur.a, () => P.current()?.id !== cur.id);
    lrcSync();
    if (!cur || (!training && !r.on)) return;
    $('.rd-t').textContent = cur.t;
    $('.rd-add').dataset.add = cur.id; $('.rd-add2').dataset.add = cur.id;

    paintFav();
    $('.rd-a').textContent = cur.a;
    glow($('.rd-cur'), P.isOriginal(cur.id) ? '' : cur.a, () => P.current()?.id !== cur.id); // 光谱色光边（D-376 补 11），不写字
    langChip.paint(P.isOriginal(cur.id) ? undefined : cur.id);
    if (training) tempo(cur.id);
    else void P.ratings().then((scores) => {
      if (signal.aborted || P.current()?.id !== cur.id) return;
      const score = scores[cur.id], el = $('.rd-th');
      el.hidden = !(score >= 0);
      el.textContent = score >= 0 ? t(`歌词神学评分 ${score.toFixed(1)}`, `Lyrics theology ${score.toFixed(1)}`) : '';
    });
  }

  function paintDraft() {
    [...more.querySelectorAll<HTMLElement>('.rd-chips'), ...page.querySelectorAll<HTMLElement>('.rd-chips[data-k="lean"], .rd-chips[data-k="focus"]')].forEach((g) => g.querySelectorAll<HTMLElement>('[data-v]').forEach((b) => {
      const k = g.dataset.k as 'era' | 'style' | 'sound' | 'lean' | 'form' | 'vera' | 'focus', v = b.dataset.v!;
      const cur = draft[k] ?? [];
      b.setAttribute('aria-pressed', String(cur.includes(v)));
    }));
  }

  page.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (b?.matches('[data-rd-comments]')) {
      const cur = P.current(); if (!cur) return;
      if (commentSong) drafts.set(commentSong, commentText.value);
      commentSong = cur.id; commentText.value = drafts.get(cur.id) ?? ''; commentError.hidden = true;
      $('.rd-comments-song').textContent = cur.t;
      comments.showModal(); void loadComments(cur.id); return;
    }
    if (b?.matches('[data-rd-comments-close]')) return comments.close();
    if (b?.matches('[data-rd-preferences]')) {
      // 竖屏电台设置最上面也有当前歌名 +「加入歌单 / 选歌单」，同横屏（JOSHUA 2026-10-25）
      const d = $<HTMLDialogElement>('.rd-preferences'), cur = P.current();
      d.querySelector<HTMLElement>('.rd-side-song b')!.textContent = cur?.t ?? '';
      d.querySelector<HTMLElement>('.rd-side-song [data-add]')!.dataset.add = cur?.id ?? '';
      d.classList.toggle('has-song', !!cur);
      return d.showModal();
    }
    if (b?.matches('[data-rd-close]')) return $<HTMLDialogElement>('.rd-preferences').close();
    if (b?.matches('[data-rd-tvcast]')) return P.castCurrentToTv(t('我的电台', 'My radio'));
    if (b?.matches('[data-rd-sq]')) return P.cycleVideoAspect();
    if (b?.matches('[data-rd-fs]')) return P.enterFull();
    if (b?.matches('[data-rd-toggle]')) return P.toggle();
    if (b?.matches('[data-rd-prev]')) return P.prev(false);
    if (b?.matches('[data-rd-next]')) return P.next();
    // 常显大播放键（用户体验 P0）：有当前歌就播放/暂停；新用户没当前歌，点一下播首屏列表第一首
    if (b?.matches('.rd-hb, [data-rd-bigplay]')) { if (P.current()) return P.toggle(); const first = page.querySelector<HTMLElement>('.rd-home-song[data-play]'); return first ? first.click() : void P.playRadio(P.radio().lane); }
    if (!b) return;
    if (b.dataset.rdGuest) return void P.playGuestRadio(b.dataset.rdGuest);
    if (b.matches('.rd-nosaved')) {
      if (P.guestCode()) await P.leaveGuest();
      return void P.changeFavSkip(!P.favSkip());
    }
    if (b.matches('[data-rd-choose]')) return openLs();
    if (b.dataset.rdStation === 'listen' || b.dataset.rdStation === 'sets') {
      const g = b.dataset.rdStation === 'sets' ? setlists() : listenLists();
      if (!g.length) return openLs();
      const ids = new Set(g.map((p) => p.id)), c = P.pickLists().filter((p) => ids.has(p.id));
      return void P.playLists(c.length && !P.favOnly() ? c.map((p) => p.id) : [...ids]);
    }
    if (b.dataset.rdStation) {
      if (P.guestCode()) await P.leaveGuest();
      if (b.dataset.rdStation === 'mine') { if (P.pickOn()) await P.leavePick(); if (!P.radio().on) await P.playRadio(P.radio().lane); }
      else if (!P.favOnly()) await P.changeFavOnly(true);
      else if (!P.radio().on) await P.playRadio(P.radio().lane);
      return;
    }
    // 慢 / 快多选：两个都选 = 平衡（m）；至少留一个
    if (b.dataset.lane) {
      const l = P.radio().lane, slow = l !== 'f', fast = l !== 's', mine = b.dataset.lane === 's' ? slow : fast;
      const next = mine ? (slow && fast ? (b.dataset.lane === 's' ? 'f' : 's') : l) : 'm';
      return void (next !== l && P.switchLane(next));
    }
    if (b.matches('[data-rd-start]')) return void P.playRadio(P.radio().lane);
    if (b.matches('[data-rd-favonly]')) return void P.cycleFav().then(() => { paint(); paintOf(); });
    if (b.matches('[data-rd-lists]')) return openLs();
    if (b.dataset.rdUnlist) return void P.changeRadioLists(P.radioLists().filter((id) => id !== b.dataset.rdUnlist)).then(() => { paint(); paintOf(); });
    if (b.dataset.rdFavplay) return void P.playFavFrom(b.dataset.rdFavplay);
    if (b.matches('.rd-sv-all')) { svAll = !svAll; return paintSv(); }
    if (b.matches('.rd-sv-timed')) { await P.changePickTimed(!P.pickTimed()); return paintSv(); }
    if (b.matches('[data-rd-adjust]')) { more.hidden = !more.hidden; b.setAttribute('aria-expanded', String(!more.hidden)); return paint(); }
    // 歌词（D-463）：清单先拉到再换歌；神学分（D-465）单选。点了马上生效，正在放的不符合就跳到下一首（adjustRadio 里）
    if (b.matches('[data-rd-timed]')) { await loadTimed(); await P.adjustRadio(P.radio().intent, radioFilterTimed(P.radio().filter)); return paint(); }
    const g = b.closest<HTMLElement>('.rd-chips');
    if (g?.dataset.k === 'theo' && b.dataset.v !== undefined) {
      const f = radioFilterWithTheo(P.radio().filter, Number(b.dataset.v));
      if (JSON.stringify(f) !== JSON.stringify(P.radio().filter)) { await P.adjustRadio(P.radio().intent, f); paint(); }
      return;
    }
    if (g && b.dataset.v !== undefined) {
      const k = g.dataset.k as 'sources' | 'langs' | 'era' | 'style' | 'sound' | 'lean' | 'form' | 'vera' | 'focus', v = b.dataset.v;
      // 页上的音源 / 语言：多选、每组至少留一个（D-327），点了马上生效（D-335）
      if (k === 'sources' || k === 'langs') {
        const f = radioFilterToggle(P.playbackFilter(), k, v);
        if (JSON.stringify(f) !== JSON.stringify(P.playbackFilter())) { await P.adjustRadio(P.radio().intent, f); paint(); }
        return;
      }
      // 展开区里年代 / 风格 / 声音多选（D-312）；改一项就生效，没有「应用」（D-335）
      const cur = draft[k] ?? [];
      draft[k] = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
      paintDraft();
      return void P.adjustRadio(structuredClone(draft));
    }
    if (b.matches('[data-rd-reset]')) { draft = defaultIntent(); paintDraft(); return void P.adjustRadio(structuredClone(draft)); }
  }, { signal });

  for (const ev of ['tovcore:player', 'tovcore:reco', 'tovcore:lang']) addEventListener(ev, paint, { signal });
  // 定时关闭（D-351 补）：和播放页的月亮共用 P.sleep()，剩余时间每秒刷
  const slB = $('.rd-sl-b'), slMenu = $('.rd-sl-menu');
  const paintSleep = () => {
    const z = P.sleep(), on = !!z.at || z.afterSong;
    const left = z.at ? Math.max(0, Math.round((z.at - Date.now()) / 1000)) : 0;
    slB.classList.toggle('on', on);
    $('.rd-sl-left').textContent = z.at ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : z.afterSong ? t('这首完', 'After this song') : '';
    $('.rd-sl-off').hidden = !on;
  };
  const slTick = setInterval(() => { if (P.sleep().at) paintSleep(); }, 1000);
  signal.addEventListener('abort', () => clearInterval(slTick));
  addEventListener('tovcore:player', paintSleep, { signal });
  slB.addEventListener('click', () => { slMenu.hidden = !slMenu.hidden; slB.setAttribute('aria-expanded', String(!slMenu.hidden)); }, { signal });
  slMenu.addEventListener('click', (e) => {
    const v = (e.target as HTMLElement).closest<HTMLElement>('[data-rd-sleep]')?.dataset.rdSleep;
    if (!v) return;
    if (v === 'song') P.setSleepAfterSong(); else P.setSleep(v === 'off' ? null : +v);
    slMenu.hidden = true; slB.setAttribute('aria-expanded', 'false');
    paintSleep();
  }, { signal });
  paintSleep();
  signal.addEventListener('abort', () => tempoAbort?.abort());
  // 「更多」里视频类型 / 声音带首数（D-447，同安卓）：按推荐池（含大家标的）算，视频类型只列有歌的
  const paintCounts = () => {
    const n: Record<string, number> = {};
    for (const id of poolIds()) { const s = poolSong(id) as { sound?: string; forms?: string[] } | undefined; if (s?.sound) n[`sound:${s.sound}`] = (n[`sound:${s.sound}`] ?? 0) + 1; for (const f of s?.forms ?? []) n[`form:${f}`] = (n[`form:${f}`] ?? 0) + 1; }
    for (const k of ['form', 'sound']) {
      const g = more.querySelector<HTMLElement>(`.rd-chips[data-k="${k}"]`); if (!g) continue;
      let any = false;
      g.querySelectorAll<HTMLElement>('[data-v]').forEach((b) => { const c = n[`${k}:${b.dataset.v}`] ?? 0; b.querySelector('.rd-n')!.textContent = c ? ` ${c}` : ''; if (k === 'form') b.hidden = !c && b.getAttribute('aria-pressed') !== 'true'; any ||= !b.hidden; });
      if (k === 'form') g.closest<HTMLElement>('.rd-mrow')!.hidden = !any;
    }
  };
  void loadPool().then(() => { paint(); paintCounts(); });
  addEventListener('tovcore:reco', paintCounts, { signal });
  paint();
});
