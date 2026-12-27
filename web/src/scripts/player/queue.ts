// player.ts 拆出的「队列操作 / 随机 / 屏蔽 / 循环」部分（纯搬移，无顶层副作用）
import { type BlockTag, RADIO, SkipIntent, artistKindOf, guestRadio, setGuest, songBlocked } from '../reco';
import { SLOW, defaultIntent } from '../../lib/reco';
import { type Track, audio, canPlay, clearAudioStall, current, deckA, deckB, emit, eng, setEng, idx, isPlaying, load, next, queue, setIdx, setLoadedId, setPreloadedSrc, setSt, st, tag, tickReco, toggle, trackYt, yt, ytBox } from '../player';
import { applyVersion } from '../versions';
import { followedMore, followedSkip } from '../follow';
import { hasMark, isBlocked, isLabelBlocked, isMoreArtist, marked, songIndex, toast, toggleMark } from '../store';
import { radio } from './radio';
import { showHint } from './track-ids';
import { t } from '../i18n';

const shuffled = (a: Track[]) => {
  if (!idx) songIndex().then((m) => { setIdx(m); }).catch(() => {});
  const more = new Set(marked('more'));
  const liked = new Set([...a.filter((x) => more.has(x.id)).map((x) => x.a), ...[...more].map((id) => idx?.get(id)?.[3])].filter(Boolean));
  const weight = (x: Track) => more.has(x.id) ? 4 : isMoreArtist(x.a) || followedMore(x.id) ? 2 : x.a && liked.has(x.a) ? 1.5 : 1;
  return a.map((x) => ({ x, k: -Math.log(Math.random() || 1e-9) / weight(x) })).sort((p, q) => p.k - q.k).map((p) => p.x);
};
// 「不再听」的歌不进成批排的队列（自己点的那一首照放）；我跟随的人不听的也不排，除非我自己标了多听；屏蔽的音乐人整个不排（D-161）
const skipped = (x: Track) => hasMark('skip', x.id) || songBlocked(x.id, x.a) || (followedSkip(x.id) && !hasMark('more', x.id));

/** 用这些歌换掉队列，从第 start 首开始放；start = -1（「全部播放」）时第一首也按不再听 / 屏蔽过滤（D-231） */
export function playNow(tracks: Track[], start = 0, opts: { shuffle?: boolean; from?: string } = {}) {
  const keep = tracks.filter((x) => canPlay(x) && (!skipped(x) || (x === tracks[start] && !opts.shuffle)));
  const ok = keep.map((x) => applyVersion(opts.from ? tag(x, opts.from) : x)); // 没传入口就照 data-track 里带的（首页推荐听听带 HOME_PICKS）；演唱版本换成默认的（D-356）
  if (!ok.length) return toast(t('这些歌暂时没有音源', 'No audio for these songs yet'));
  let first = ok[Math.max(0, keep.indexOf(tracks[start]))];
  if (opts.shuffle) { st.q = shuffled(ok); st.shuffle = true; }
  else { st.q = ok; if (opts.shuffle === false) st.shuffle = false; }
  if (opts.shuffle) first = st.q[0];
  st.radio = opts.from === RADIO;
  st.intent = defaultIntent();
  if (guestRadio()) setGuest(null); // 换了队列就不再是别人的电台（playRadio 放完再设回去）
  if (!st.radio) st.lane = SLOW; // 别的队列放完接电台，默认慢歌
  if (!st.radio && first && trackYt(first)) {
    ytBox.classList.remove('sq', 'portrait');
    try { localStorage.setItem('tovcore:videoSquare', '0'); localStorage.removeItem('tovcore:videoAspect'); } catch {}
  }
  setLoadedId('');
  load(st.q.indexOf(first), true);
}
/** 插到正在放的这首后面 */
export function playNext(tracks: Track[]) {
  const ok = tracks.filter((x) => canPlay(x) && (tracks.length === 1 || !skipped(x))).map((x) => applyVersion(tag(x)));
  if (!ok.length) return toast(t('这首暂时没有音源', 'No audio for this song yet'));
  if (!st.q.length) return playNow(ok);
  st.q.splice(st.i + 1, 0, ...ok);
  emit();
  toast(t(ok.length > 1 ? `${ok.length} 首将接着播放` : `「${ok[0].t}」将接着播放`, ok.length > 1 ? `${ok.length} songs will play next` : `“${ok[0].t}” will play next`));
}
/** 加到队列最后 */
export function addToQueue(tracks: Track[]) {
  const ok = tracks.filter((x) => canPlay(x) && (tracks.length === 1 || !skipped(x))).map((x) => applyVersion(tag(x)));
  if (!ok.length) return toast(t('这首暂时没有音源', 'No audio for this song yet'));
  const empty = !st.q.length;
  st.q.push(...ok);
  if (empty) load(0, false); else emit();
  toast(t(ok.length > 1 ? `已加入队列：${ok.length} 首` : `已加入队列：${ok[0].t}`, ok.length > 1 ? `Added ${ok.length} songs to the queue` : `Added to queue: ${ok[0].t}`));
}
export function remove(i: number) {
  if (i < 0 || i >= st.q.length) return;
  const wasCur = i === st.i;
  st.q.splice(i, 1);
  if (i < st.i) st.i--;
  if (!st.q.length) return clear();
  if (wasCur) { st.i = Math.min(st.i, st.q.length - 1); return load(st.i, !eng.paused); }
  emit();
}
export function move(from: number, to: number) {
  if (to < 0 || to >= st.q.length || from === to) return;
  const cur = st.q[st.i];
  const [x] = st.q.splice(from, 1);
  st.q.splice(to, 0, x);
  st.i = st.q.indexOf(cur);
  emit();
}
export function clear() {
  clearAudioStall();
  deckA.pause();
  deckA.removeAttribute('src');
  deckB.pause();
  deckB.removeAttribute('src');
  setPreloadedSrc('');
  yt.stop();
  setEng(audio);
  setLoadedId('');
  setSt({ ...st, q: [], i: 0, pos: 0, radio: false, intent: defaultIntent(), lane: SLOW });
  tickReco();
  emit();
}
export function setShuffle(on: boolean) {
  st.shuffle = on;
  if (on && st.q.length > 1) { // 正在放的不动，后面的打乱
    const cur = st.q[st.i];
    st.q = [cur, ...shuffled(st.q.filter((_, k) => k !== st.i))];
    st.i = 0;
  }
  emit();
}
/** 播放页的「不再听」（D-94）：标这首就把它移出队列、接着放下一首（多听 D-323 并进收藏） */
export function markCurrent(m: 'skip' | 'more') {
  const cur = current();
  if (!cur) return;
  const on = toggleMark(m, cur.id);
  if (m === 'more') return toast(on ? t('会多放这首：随机播放时更常排到它', 'You’ll hear this more often in shuffle') : t('已取消「多听」', 'Removed from “more like this”'));
  if (!on) return toast(t('已恢复，这首会照常播放', 'Restored. This song will play again'));
  toast(t(`不再播放「${cur.t}」，可在「我的歌单」里恢复`, `Won’t play “${cur.t}” again. Undo in My Playlists`));
  const wasPlaying = isPlaying();
  for (let i = st.q.length - 1; i >= 0; i--) if (st.q[i].id === cur.id && i !== st.i) remove(i);
  if (st.q.length === 1) return clear();
  st.q.splice(st.i, 1);
  if (st.i >= st.q.length) st.i = 0;
  setLoadedId('');
  SkipIntent.mark('NOT_INTERESTED');
  load(st.i, wasPlaying);
}
/** 屏蔽 / 解除屏蔽音乐人（D-161）：屏蔽后队列里这人的歌全拿掉；正在放的是 TA 的就接着放下一首 */
export const blockArtist = (artist: string) => blockTags([{ name: artist, kind: artistKindOf(artist) === 'label' ? '' : artistKindOf(artist) }], true);
/** 屏蔽 / 解除屏蔽发行方（D-399）：它发行的歌（视频在它频道上的）全不放 */
export const blockLabel = (label: string) => blockTags([{ name: label, kind: 'label' }], true);
const tagOn = (x: BlockTag) => (x.kind === 'label' ? isLabelBlocked(x.name) : isBlocked(x.name));
/** 一次屏蔽几个标签（D-399「单独屏蔽，或者一起屏蔽」，同安卓 Player.blockTags）。toggle = 只有一个时已屏蔽就解除 */
export function blockTags(tags: BlockTag[], toggle = false) {
  const list = tags.filter((x) => x.name);
  if (!list.length) return;
  const mark = (x: BlockTag) => (x.kind === 'label' ? 'blockLabel' : 'block') as 'blockLabel' | 'block';
  if (toggle && list.length === 1 && tagOn(list[0])) {
    toggleMark(mark(list[0]), list[0].name);
    return toast(t(`已解除屏蔽「${list[0].name}」，相关的歌会照常播放`, `Unblocked ${list[0].name}`));
  }
  for (const x of list) if (!tagOn(x)) toggleMark(mark(x), x.name);
  const names = list.map((x) => x.name).join('、');
  toast(t(`已屏蔽「${names}」：不再播放、不再推荐，可在「我的歌单」里解除`, `Blocked ${names}. Undo in My Playlists`));
  if (!st.q.length) return;
  const hit = (x: Track) => songBlocked(x.id, x.a); // 含频道发的视频（D-361）、feat、发行方（D-399）
  const cur = current()!, curBlocked = hit(cur), wasPlaying = isPlaying();
  const rest = st.q.filter((x, k) => !hit(x) || (k === st.i && !curBlocked));
  if (!rest.length) return clear();
  if (!curBlocked) { st.q = rest; st.i = rest.indexOf(cur); return emit(); }
  // 正在放的被屏蔽：从它后面第一首没屏蔽的接着放
  const after = st.q.slice(st.i + 1).find((x) => !hit(x)) ?? rest[0];
  st.q = rest;
  setLoadedId('');
  SkipIntent.mark('ARTIST_BLOCK');
  load(rest.indexOf(after), wasPlaying);
}
/** 第一下就是单曲循环（D-147）：不循环 → 单曲 → 全部 → 不循环 */
export function cycleRepeat() {
  st.repeat = st.repeat === 'off' ? 'one' : st.repeat === 'one' ? 'all' : 'off';
  emit();
}
/** 底部播放条的循环键（D-394 补 2，同安卓 MiniPlayer）：电台里只在不循环 / 单曲之间切，别的队列照旧 不循环 → 单曲 → 全部 */
export function tapRepeat() {
  if (st.radio) { st.repeat = st.repeat === 'one' ? 'off' : 'one'; showHint(st.repeat === 'one' ? t('单曲循环：一直重复这首', 'Repeating this song') : t('不循环，电台接着往下放', 'Repeat off — radio plays on')); }
  else cycleRepeat();
  emit();
}
