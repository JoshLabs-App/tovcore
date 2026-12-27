// player.ts 拆出的「我的电台 / 收藏电台 / 风格」部分（纯搬移；顶层副作用仍留在 player.ts 原位置执行）
import { BALANCED, FAST, LANES, Profile, RECO_MIN_THEOLOGY, RF_LANGS, type RadioFilter, type RecoIntent, Reranker, SLOW, defaultIntent, intentJson, isDefaultIntent, normIntent, radioFilterAllows, radioFilterOf, radioFilterTheo } from '../../lib/reco';
import { type ExtTrackMap, isOriginalId, isSafeHttpUrl, isUrlExtId, isYtExtId, ytExtVid } from '../../lib/ext-tracks';
import { type GuestRadio, RADIO, SkipIntent, guestRadio, loadLowPool, loadTimed, lowLoaded, poolSong, radioAdjusted, radioBatch, radioEligible, radioFilter, radioMatchCount, radioRelaxed, refreshSnap, setGuest, setRadioFilter, songBlocked, tagsFit, timedLoaded, timedOk } from '../reco';
import { type Tier } from '../../lib/tier';
import { type Track, current, emit, eng, idx, isPlaying, load, mode, playNow, playable, setIdx, st } from '../player';
import { accountWriteOwner, withOwnerWrite } from '../auth';
import { audioId, ensureAudioMap, isBethel, isBethelText, isBethelVid, youtubeOf } from '../audio-client';
import { getCachedCommunitySong } from '../community-songs';
import { hasMark, marked, playlists, songIndex, toast } from '../store';
import { listenerRadio } from '../follow';
import { localPlaylistMeta, tracksFromIds } from './track-ids';
import { t } from '../i18n';
import { tempoFix } from '../tempo';


// ---- 我的电台（第 6、8 步）：剩 2 首往后补；别的队列最后一首剩 20 秒接上电台；只往后加，不打断当前这首 ----
const BATCH = 15, TOPUP = 10;
export const radio = () => ({ on: !!st.radio && !!current(), intent: st.intent ?? defaultIntent(), lane: st.lane ?? SLOW, filter: radioFilter() });
const asTrack = (id: string): Track => { const p = poolSong(id); return { id, t: p?.title ?? id, a: p?.artist ?? '', ...(p?.tier ? { g: p.tier as Tier } : {}), f: RADIO }; };
// ---- 收藏电台（D-448，同安卓 Player.favBatch）：电台里「只放我的收藏」，开关存本机，听别人的电台时不生效 ----
// D-453：右边加歌单（可多选），收藏和歌单可以同时开，合成一池随机放，重复的只算一次
const FAV_KEY = 'tovcore:radioFav', LISTS_KEY = 'tovcore:radioLists', SKIP_KEY = 'tovcore:radioFavSkip';
export const favOnly = () => { try { return localStorage.getItem(FAV_KEY) === '1'; } catch { return false; } };
const setFav = (on: boolean) => { try { if (on) localStorage.setItem(FAV_KEY, '1'); else localStorage.removeItem(FAV_KEY); } catch {} };
/** 不放收藏（D-459，同安卓 favSkip）：照常按口味放，只是收藏的歌不出现；和 favOnly 互斥 */
export const favSkip = () => { try { return localStorage.getItem(SKIP_KEY) === '1'; } catch { return false; } };
const setFavSkip = (on: boolean) => { try { if (on) localStorage.setItem(SKIP_KEY, '1'); else localStorage.removeItem(SKIP_KEY); } catch {} };
/** 电台选中的歌单 id（存本机）；歌单删了就自动不算 */
export const radioLists = (): string[] => { try { const v = JSON.parse(localStorage.getItem(LISTS_KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const setLists = (ids: string[]) => { try { if (ids.length) localStorage.setItem(LISTS_KEY, JSON.stringify(ids)); else localStorage.removeItem(LISTS_KEY); } catch {} };
/** 选中、还在的歌单 */
export const pickLists = () => { const ids = new Set(radioLists()); return playlists().filter((p) => ids.has(p.id)); };
/** 只放我选的（收藏 / 歌单至少开了一个） */
export const pickOn = () => favOnly() || pickLists().length > 0;
const favMode = () => pickOn() && !guestRadio();
/** 选的歌：收藏在前、歌单接后，去重 */
export const pickAll = (fav = favOnly(), lists: string[] = radioLists(), skip = favSkip()) => {
  const ids = new Set(lists), out = [...new Set([...(fav ? marked('saved') : []), ...playlists().filter((p) => ids.has(p.id)).flatMap((p) => p.songs)])];
  if (!skip || fav) return out;
  const sv = new Set(marked('saved'));   // 不放收藏：歌单里的收藏也不放
  return out.filter((id) => !sv.has(id));
};
// 收藏和歌单独立记语言 / 音源，默认全部，不继承推荐电台的门槛。
const PICK_FILTER_KEY = 'tovcore:radioPickFilter';
export const pickFilter = (): RadioFilter => {
  try { const f = radioFilterOf(localStorage.getItem(PICK_FILTER_KEY)); if (f) return { sources: f.sources, langs: f.langs }; } catch {}
  return { sources: ['youtube', 'audio'], langs: [...RF_LANGS] };
};
export const playbackFilter = () => favMode() ? { ...pickFilter(), timed: pickTimed() } : radioFilter();
export const pickMatches = (id: string, f = pickFilter()) => {
  if (isYtExtId(id)) return f.sources.includes('youtube');
  if (isUrlExtId(id) || isOriginalId(id)) return f.sources.includes('audio');
  const row = idx?.get(id) as unknown[] | undefined;
  const language = String(row?.[7] || row?.[6] || poolSong(id)?.lang || 'zh');
  return f.langs.includes(RF_LANGS.includes(language) ? language : 'zh') &&
    ((f.sources.includes('audio') && !!audioId(id)) || (f.sources.includes('youtube') && !!youtubeOf(id)));
};
const pickCanPlay = (id: string, meta?: { ext: ExtTrackMap; vids: Record<string, string> }) => {
  if (hasMark('skip', id) || songBlocked(id)) return false;
  if (isYtExtId(id)) {
    const vid = ytExtVid(id);
    const m = meta?.ext[id];
    return !!vid && !isBethelVid(vid) && !isBethelText(m?.t, m?.a);
  }
  if (isUrlExtId(id)) {
    const m = meta?.ext[id];
    const comm = !m?.u ? getCachedCommunitySong(id) : undefined;
    const u = m?.u || comm?.audio_url || '';
    return !!u && isSafeHttpUrl(u) && !isBethelText(m?.t || comm?.title, m?.a || comm?.artist, u);
  }
  if (isOriginalId(id)) {
    const m = meta?.ext[id];
    return !m?.u || isSafeHttpUrl(m.u);
  }
  const pinned = meta?.vids[id];
  return !isBethel(id) && ((!!pinned && !isBethelVid(pinned)) || playable(id));
};
/** 选的歌里此刻能放的（有音源、没标不再听 / 屏蔽） */
export const pickPlayable = (fav = favOnly(), lists: string[] = radioLists(), skip = favSkip(), timed = pickTimed(), filter = pickFilter()) => {
  const meta = localPlaylistMeta(lists.length ? lists : undefined);
  const all = pickAll(fav, lists, skip);
  const bypassTimed = timed && all.some((id) => isYtExtId(id) || isUrlExtId(id));
  return all.filter((id) => pickCanPlay(id, meta) && pickMatches(id, filter) && (!timed || bypassTimed || !timedLoaded() || timedOk(id, { ...filter, timed: true })));
};
/** 收藏里此刻能放的（电视遥控回 favn 用） */
export const favPlayable = () => pickPlayable(true, [], false, false);
/** 放收藏 / 歌单 / 选歌时只放有滚动歌词的（同安卓 pickTimed，JOSHUA 2026-10-27「可以在播放歌单 选歌中过滤要有滚动歌词的」）；和「想听什么」里的滚动歌词分开记 */
const PICK_TIMED_KEY = 'tovcore:radioPickTimed';
export const pickTimed = () => { try { return localStorage.getItem(PICK_TIMED_KEY) === '1'; } catch { return false; } };
export async function changePickTimed(on: boolean) {
  if (on) await loadTimed();
  if (on && !timedLoaded()) return toast(t('滚动歌词清单还没拉到，等一下再点', 'Lyrics list is still loading'));
  if (on && pickOn() && !pickPlayable(undefined, undefined, undefined, true).length) return toast(t('选的歌里还没有带滚动歌词的', 'None of your picks has synced lyrics yet'));
  try { if (on) localStorage.setItem(PICK_TIMED_KEY, '1'); else localStorage.removeItem(PICK_TIMED_KEY); } catch {}
  if (st.radio && current() && pickOn() && !guestRadio()) { await refreshRadio(); toast(on ? t('只放有滚动歌词的', 'Only songs with synced lyrics') : t('歌单里的歌都放', 'Playing all songs in your picks')); }
  else emit();
}
/** 电台上「只放」的名字：只开收藏 →「我的收藏」，只选一张歌单 → 歌单名，其余「我选的歌」 */
export const pickName = () => {
  const ls = pickLists(), fav = favOnly();
  return fav && !ls.length ? t('我的收藏', 'My saved songs') : !fav && ls.length === 1 ? ls[0].name : t('我选的歌', 'My picks');
};
/** 收藏电台的一批：没进队列的先随机放；都放过一遍就重新洗牌（最近放过的先不排），同一音乐人尽量不挨着 */
async function favBatch(n: number, history: string[], exclude: Set<string>): Promise<Track[]> {
  setIdx(await songIndex());
  const all = pickPlayable();
  if (!all.length) return [];
  let cands = all.filter((id) => !exclude.has(id));
  if (!cands.length) {
    const nRecent = Math.min(Math.max(all.length - 1, 0), Reranker.WINDOW);
    const recent = new Set(nRecent ? history.slice(-nRecent) : []);
    cands = all.filter((id) => !recent.has(id));
    if (!cands.length) cands = all;
  }
  const meta = localPlaylistMeta(radioLists().length ? radioLists() : undefined);
  const tracks = (await tracksFromIds(cands, meta.vids, meta.ext)).map((x) => ({ ...x, f: RADIO }));
  for (let i = tracks.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [tracks[i], tracks[j]] = [tracks[j], tracks[i]]; }
  const out: Track[] = [];
  let last = history.length ? (poolSong(history[history.length - 1])?.artist ?? '') : '';
  while (out.length < n && tracks.length) {
    let i = tracks.findIndex((x) => !x.a || x.a !== last); if (i < 0) i = 0;
    const x = tracks.splice(i, 1)[0]; out.push(x); last = x.a;
  }
  return out;
}
/** 电台挑一批：收藏电台从收藏里挑，否则走推荐 */
async function batch(n: number, history: string[], exclude: Set<string>, lane: string, intent: RecoIntent): Promise<Track[]> {
  if (favMode()) return favBatch(n, history, exclude);
  const keepOut = favSkip() && !guestRadio() ? new Set(marked('saved')) : new Set<string>();   // 不放收藏（D-459）
  return (await radioBatch(n, history, exclude, lane, intent, keepOut)).map((s) => asTrack(s.id));
}
/** 打开 / 关上收藏 */
export const changeFavOnly = (on: boolean) => changePick(on, radioLists(), false);
/** 电台「收藏」块点一下（D-459）：关 → 只放收藏 → 不放收藏 → 关 */
export const changeFavSkip = (on: boolean) => changePick(false, radioLists(), on);
export const cycleFav = () => favOnly() ? changePick(false, radioLists(), true) : favSkip() ? changePick(false, radioLists(), false) : changePick(true, radioLists(), false);
/** 换选中的歌单（D-453 选歌单面板「放这 N 张」、小标签 ×） */
export const changeRadioLists = (ids: string[]) => changePick(favOnly(), ids, favSkip());
/** 电台列表「我的歌单」「我的选歌」一点就放（同安卓 playLists，JOSHUA 2026-10-27「在电台里，需要可以播放我的歌单 我的选歌」）：只放这几张，收藏关掉；已经是这几张、只是没在放就接着放 */
export async function playLists(ids: string[]) {
  if (guestRadio()) await leaveGuest();
  const cur = radioLists();
  if (!favOnly() && !favSkip() && cur.length === ids.length && ids.every((id) => cur.includes(id))) { if (!(st.radio && current())) await playRadio(st.lane ?? SLOW); }
  else await changePick(false, ids, false);
}
/** 全关，回到按口味放（D-452 顶上那行） */
export const leavePick = () => changePick(false, [], false);
/** 电视三种播放模式：直接选定，清掉歌单混入；重复按同一模式不反向切换。 */
export async function selectSavedMode(mode: 'default' | 'skip' | 'only') {
  const fav = mode === 'only', skip = mode === 'skip';
  if (favOnly() !== fav || favSkip() !== skip || radioLists().length) await changePick(fav, [], skip);
  if (favOnly() !== fav || favSkip() !== skip || radioLists().length) return; // 空收藏等校验没通过
  if (guestRadio()) await leaveGuest();
  else if (!(st.radio && current())) await playRadio(st.lane ?? SLOW);
}
/** 收藏 / 歌单变了：在放电台就马上换到新一批的第一首，没在放、又开着就直接开始放 */
async function changePick(fav: boolean, lists: string[], skip: boolean) {
  setIdx(await songIndex());
  const wasOn = pickOn(), wasSkip = favSkip(), ids = new Set(lists);
  const on = fav || playlists().some((p) => ids.has(p.id));
  if (on && !pickPlayable(fav, lists, skip).length) return toast(fav && !lists.length ? t('收藏里还没有能放的歌', 'No playable songs in your saved list yet') : t('选的歌里还没有能放的', 'No playable songs in your picks yet'));
  setFav(fav); setLists(lists); setFavSkip(skip);
  if (st.radio && current() && !guestRadio() && (on || wasOn || skip !== wasSkip)) { await refreshRadio(); toast(on ? t(`只放${pickName()}`, `Playing only ${pickName()}`) : skip ? t('不放收藏的歌', 'Skipping your saved songs') : t('回到按口味放', 'Back to your usual radio')); }
  else if (on && !(st.radio && current())) await playRadio(st.lane ?? SLOW);
  else emit();
}
/** 从收藏电台里点一首：从这首开始放，后面接着随机放收藏 */
export async function playFavFrom(id: string) {
  if (!pickOn()) { setFav(true); setFavSkip(false); }
  setIdx(await songIndex());
  if (!pickPlayable().includes(id)) return toast(t('这首不符合当前语言或音源选择', 'This song does not match your filters'));
  const lane = st.lane ?? SLOW;
  const meta = localPlaylistMeta(radioLists().length ? radioLists() : undefined);
  const [first] = (await tracksFromIds([id], meta.vids, meta.ext)).map((x) => ({ ...x, f: RADIO }));
  if (!first) return toast(t('这首暂时没有音源', 'No audio for this song yet'));
  setGuest(null);
  playNow([first, ...(await favBatch(BATCH - 1, [id], new Set([id])))], 0, { from: RADIO, shuffle: false });
  st.lane = lane;
  emit();
}

let toppingUp = false;
export async function topUp() {
  if (toppingUp || !st.q.length || st.repeat !== 'off') return;
  const left = st.q.length - 1 - st.i;
  if (left > (st.radio ? 2 : 0)) return;
  if (!st.radio && (!isFinite(eng.duration) || eng.duration - eng.currentTime > 20)) return;
  toppingUp = true;
  const queueAtStart = st.q;
  try {
    const lane = st.radio ? st.lane ?? SLOW : SLOW;
    const ids = await batch(TOPUP, st.q.slice(-Reranker.WINDOW).map((x) => x.id), new Set(st.q.map((x) => x.id)), lane, st.radio ? st.intent ?? defaultIntent() : defaultIntent());
    // 拉取期间已切到别的歌单 / 视频专区：旧电台的一批不能混进新队列。
    if (st.q !== queueAtStart) return;
    if (!ids.length) return;
    if (!st.radio) { toast(t('接着放你的电台', 'Continuing with your radio')); st.lane = SLOW; st.intent = defaultIntent(); }
    st.radio = true;
    st.q.push(...ids);
    emit();
  } finally { toppingUp = false; }
}
/** 开电台（首页 / 音乐页的电台卡、电台页「开始播放」） */
export async function playRadio(lane = SLOW, intent: RecoIntent = defaultIntent(), as: GuestRadio | null = null): Promise<boolean> {
  refreshSnap();
  setGuest(as);
  await ensureAudioMap().catch(() => {});
  // 歌词清单（D-463）与低分推荐池（D-465）最多等 900ms 即先起播首曲，晚到后由 applyTimed / tovcore:pool 自动无感替换后续队列
  if (radioFilterTheo(radioFilter()) < RECO_MIN_THEOLOGY && !lowLoaded()) await Promise.race([loadLowPool(), new Promise((ok) => setTimeout(ok, 900))]);
  if (radioFilter().timed && !timedLoaded()) await Promise.race([loadTimed(), new Promise((ok) => setTimeout(ok, 900))]).then(() => { if (!timedLoaded()) void loadTimed().then(applyTimed); });
  const ids = await batch(BATCH, [], new Set(), lane, intent);
  if (!ids.length) { setGuest(null); toast(t('暂时没有能放的推荐歌', 'No recommendations to play right now')); return false; }
  playNow(ids, 0, { from: RADIO, shuffle: false });
  st.lane = lane;
  st.intent = intent; // playNow 会清掉，这次电台照选的放
  setGuest(as);
  emit();
  return true;
}

// ---- 别人的电台（D-445，同安卓 Player）：「听 TA 的电台」临时用 TA 的风格 + 口味；「套用到我的电台」把 TA 的风格照搬成我的 ----
interface RadioStyle { filter: RadioFilter | null; intent: RecoIntent; lane: string }
const RF_KEY = 'tovcore:radioFilter', BK_KEY = 'tovcore:styleBackup', BK_FROM = 'tovcore:styleBackupFrom';
const savedFilterRaw = () => { try { return radioFilterOf(localStorage.getItem(RF_KEY)); } catch { return null; } };
/** 和安卓同一格式：{filter: {sources, langs, v: 2}, intent, lane, t} */
const styleJson = (x: RadioStyle) => ({ intent: JSON.parse(intentJson({ ...x.intent, mode: '' })), lane: x.lane, t: Date.now(), ...(x.filter ? { filter: { ...x.filter, v: 2 } } : {}) });
const styleOf = (o: any): RadioStyle => ({ filter: o?.filter ? radioFilterOf(JSON.stringify(o.filter)) : null, intent: normIntent(o?.intent), lane: LANES.includes(o?.lane) ? o.lane : SLOW });
const myStyle = (): RadioStyle => ({ filter: savedFilterRaw(), intent: st.intent ?? defaultIntent(), lane: st.lane ?? SLOW });
let styleTimer = 0;
/** 改了想听什么 / 快慢，停 3 秒再整块传上去（连着点只传最后一次）；没登录不传 */
function pushStyle() {
  let owner;
  try { owner = accountWriteOwner(); } catch { return; }
  const p_style = styleJson(myStyle());
  clearTimeout(styleTimer);
  styleTimer = window.setTimeout(async () => {
    try {
      await withOwnerWrite(owner, async (sb, token) => {
        await sb.rpc('tovcore_set_radio_style', { p_style }).setHeader('Authorization', `Bearer ${token}`);
      });
    } catch { /* This account was closed, changed, or went offline. */ }
  }, 3000);
}
async function loadRadioOf(code: string) {
  const o = await listenerRadio(code);
  if (!o) { toast(t('TA 的电台暂时打不开', 'Couldn’t load their radio')); return null; }
  return { o, st: styleOf(o.style) };
}
export const guestCode = () => guestRadio()?.code ?? '';
export const guestName = () => guestRadio()?.name ?? '';
let laneBeforeGuest = SLOW;
/** 听 TA 的电台：我的设置不改，「回到我的电台」/ 放别的就回我的 */
export async function playGuestRadio(code: string): Promise<boolean> {
  const r = await loadRadioOf(code);
  if (!r) return false;
  if (!guestRadio()) laneBeforeGuest = st.lane ?? SLOW;
  const now = Date.now();
  const taste = new Map<string, number>((r.o.taste ?? []).map((x: any) => [`${x.f}:${x.v}`,
    Profile.decayed({ owner: '', feature: x.f, value: x.v, weight: Number(x.w) || 0, evidence: Number(x.n) || 0, updatedAt: Number(x.t) || 0, sticky: !!x.s }, now)] as const));
  const ok = await playRadio(r.st.lane, r.st.intent, { code, name: r.o.name ?? '', filter: r.st.filter, taste, more: new Set(r.o.more ?? []), skip: new Set(r.o.skip ?? []) });
  if (ok) toast(t(`正在听 ${r.o.name} 的电台`, `Playing ${r.o.name}’s radio`));
  return ok;
}
export async function leaveGuest() { if (!guestRadio()) return; await playRadio(laneBeforeGuest); toast(t('回到你的电台', 'Back to your radio')); }
/** 套用了谁的风格（「换回我原来的」用）；连着套用几个人，留的还是最早我自己的 */
export const styleBackupFrom = () => { try { return localStorage.getItem(BK_FROM); } catch { return null; } };
export async function applyStyleOf(code: string): Promise<boolean> {
  const r = await loadRadioOf(code);
  if (!r) return false;
  try { if (!styleBackupFrom()) localStorage.setItem(BK_KEY, JSON.stringify(styleJson(myStyle()))); localStorage.setItem(BK_FROM, r.o.name ?? ''); } catch {}
  const ok = await setMyStyle(r.st);
  toast(t(`已套用 ${r.o.name} 的电台风格`, `Using ${r.o.name}’s radio style`));
  return ok;
}
export async function restoreMyStyle() {
  let o: any = null;
  try { o = JSON.parse(localStorage.getItem(BK_KEY) ?? 'null'); } catch {}
  if (!o) return;
  dropStyleBackup();
  await setMyStyle(styleOf(o));
  toast(t('已换回你原来的电台', 'Back to your own radio style'));
}
function dropStyleBackup() { try { localStorage.removeItem(BK_KEY); localStorage.removeItem(BK_FROM); } catch {} window.dispatchEvent(new CustomEvent('tovcore:guest')); }
async function setMyStyle(x: RadioStyle) {
  try { if (x.filter) localStorage.setItem(RF_KEY, JSON.stringify({ ...x.filter, v: 2 })); else localStorage.removeItem(RF_KEY); } catch {}
  const ok = await playRadio(x.lane, x.intent);
  pushStyle();
  return ok;
}
/** 电台页「换一批」：后面的换成新挑的；用户点的（非 quiet）直接切到新一批第一首（D-374），自动换方向的当前这首照放 */
export async function refreshRadio(quiet = false) {
  if (!st.radio || !st.q.length) return;
  await ensureAudioMap().catch(() => {});
  const head = st.q.slice(0, st.i + 1);
  const ids = await batch(BATCH - 1, head.slice(-Reranker.WINDOW).map((x) => x.id), new Set(st.q.map((x) => x.id)), st.lane ?? SLOW, st.intent ?? defaultIntent());
  if (!ids.length) return toast(t('暂时没有更多推荐歌', 'No more recommendations right now'));
  st.q = [...head, ...ids];
  if (quiet) return emit();
  SkipIntent.mark('RADIO_REFRESH'); // 换一批切走的不算主动跳过，不扣分
  load(st.i + 1, true);
  toast(t('换了一批', 'New picks'));
}
/** 电台页「调整电台」：只影响后面的歌，不进长期口味（第 8 步） */
export async function adjustRadio(i: RecoIntent, f?: RadioFilter) {
  if (favMode() && f) {
    setIdx(await songIndex());
    if (!pickPlayable(undefined, undefined, undefined, pickTimed(), f).length) {
      toast(t('收藏／歌单中没有符合这个语言和音源的歌，请换个选择', 'No songs in your favorites or playlist match this language and source'));
      return;
    }
    try { localStorage.setItem(PICK_FILTER_KEY, JSON.stringify({ v: 2, sources: f.sources, langs: f.langs })); } catch {}
    // 重新生成队列并切到符合筛选的音源；不落回推荐歌。
    if (st.radio && current()) await refreshRadio();
    else emit();
    return;
  }
  st.intent = i;
  const g = guestRadio();
  if (g) { if (f) setGuest({ ...g, filter: f }); } // 听别人的电台时调的只管这次，不改我的、也不改 TA 的
  else {
    if (f) setRadioFilter(f);
    pushStyle();
    if (styleBackupFrom()) dropStyleBackup(); // 自己动过就算我的了，不再提示换回
  }
  await refreshRadio(true);
  await skipIfOff();
  toast(radioRelaxed() ? t('选的语言 / 音源能推的歌不多，已放宽', 'Not enough songs for that choice — widened it')
    : isDefaultIntent(i) ? t('已恢复按你的口味放', 'Back to your usual taste') : t('已调整，后面的歌按这个放', 'Adjusted. Coming up next'));
  void radioAdjusted(i, current()?.id ?? '');
}
/** 电台页「慢歌 / 快歌」（D-274）：当前这首照放，后面的换成这条路线 */
export async function switchLane(lane: string) {
  if (lane === (st.lane ?? SLOW)) return;
  st.lane = lane;
  emit();
  if (!guestRadio()) pushStyle();
  if (!st.radio || !current()) return;
  await refreshRadio(true);
  await skipIfOff();
  toast(lane === FAST ? t('后面换成偏快的歌', 'Upbeat songs coming up') : lane === BALANCED ? t('后面快慢搭配着放', 'A balanced mix coming up') : t('后面换成偏慢的歌', 'Slow songs coming up'));
}

// ---- 过滤点了马上生效 + 歌词（D-463 / D-464 / D-465，同安卓 Player.skipIfOff / skipIfNoTimed / applyTimed）----
export const pickMode = () => pickOn() && !guestRadio();
/** 跳到下一首：不算主动跳过、不扣分；在放就接着放，暂停着就停在下一首 */
const skipQuiet = () => { if (st.i + 1 >= st.q.length) return; SkipIntent.mark('RADIO_REFRESH'); load(st.i + 1, isPlaying()); };
/** 这首没有对得上的时间轴（「歌词」开着、清单到了、没放宽过） */
const noTimed = (id: string) => !!radioFilter().timed && timedLoaded() && !timedOk(id);
/**
 * 正在放的这首不符合现在的快慢 / 音源 / 语言 / 歌词 / 神学分 / 调整电台里选的，就跳到下一首（refreshRadio 已把后面换成符合的）。
 * 语言 / 音源歌不够放宽过的不按全部条件跳，歌词是硬条件照样跳；只放收藏 / 歌单时不管
 */
async function skipIfOff() {
  const cur = current();
  if (!st.radio || !cur || cur.f !== RADIO || pickMode() || st.i + 1 >= st.q.length) return;
  const s = poolSong(cur.id);
  if (!s) return;
  let fits: boolean;
  if (radioRelaxed()) fits = !noTimed(cur.id);
  else {
    const lane = st.lane ?? SLOW, tempo = (await tempoFix().catch(() => new Map())).get(s.id)?.tempo ?? s.tempo;
    const f = radioFilter();
    const laneOk = lane === BALANCED || tempo === lane || !tempo;
    fits = laneOk && radioFilterAllows(f, { ...s, hasYoutube: s.hasYoutube || !!youtubeOf(s.id) }) && !noTimed(cur.id) && tagsFit(s, st.intent ?? defaultIntent());
  }
  if (!fits && current() === cur) skipQuiet();
}
/** 每首开播时再查一次：「歌词」开着、这首没有对得上的时间轴就把后面换成有的再跳过（连着最多跳 5 首，免得清单出错时一直跳） */
let timedSkips = 0;
export async function skipIfNoTimed(id: string) {
  if (!st.radio || pickMode() || !noTimed(id)) { timedSkips = 0; return; }
  if (timedSkips >= 5) return;
  timedSkips++;
  await refreshRadio(true);   // 后面排着的也换成有时间轴的（队列可能是刷新页面前排的）
  if (current()?.id === id) skipQuiet();
}
/** 歌词清单刚拉到：开着「歌词」就把后面的歌重新按它换，正在放的不合格也跳过（刷新页面后恢复的队列里会有没筛过的） */
export async function applyTimed() {
  if (!st.radio || !current() || !radioFilter().timed || guestRadio() || pickOn()) return;
  await refreshRadio(true);
  await skipIfOff();
}
/** 电台能放的歌（不再听 / 放得了 / 不放收藏这些扣掉，D-468）：胶囊首数在它里面数，和电台池对得上 */
export const radioEligiblePool = () => radioEligible(favSkip() && !guestRadio() ? new Set(marked('saved')) : new Set<string>());
/** 「想听什么」下面那句首数（D-464）：[电台能挑的, 其中对上焦点 / 风格这些选择的]；只放收藏 / 歌单时数那些歌 */
export async function radioMatch(): Promise<[number, number]> {
  if (pickMode()) { const n = pickPlayable().length; return [n, n]; }
  const ex = favSkip() && !guestRadio() ? new Set(marked('saved')) : new Set<string>();
  return radioMatchCount(st.lane ?? SLOW, st.intent ?? defaultIntent(), ex);
}
