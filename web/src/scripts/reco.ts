// 个性化听歌频道网站版（D-266）的浏览器这一层：推荐池小文件、本机快照、播放事件、电台挑歌、节期标注、口味学习、上报。
// 规则全在 lib/reco.ts（和安卓 / iOS 同一份、同一批测试）；这里只管接网站的数据和时机。
// 不 import player.ts（player.ts 反过来用这里），免得循环引用。
import { boosts, loadPicks } from './adminpicks';
import { Engine, Reranker, Tracker, Profile, Sync, SkipIntent, SeasonCalendar, seeded, eligible, parseTag, emptySnapshot, newEvent, newSession, intentJson, TAG_NONE,
  SLOW, FAST, BALANCED, HOUR, laneMode, defaultIntent, radioFilterByPrefs, radioFilterOf, radioCandidates, radioTheoOk, radioFilterTheo, RECO_MIN_THEOLOGY, theoOk, RF_YT, RF_AUDIO, type RadioFilter, Learned, type LearnedItem, type RecoTaste, type RecoSong, type RecoSnapshot, type RecoIntent, type RecoSignal, type Season } from '../lib/reco';
import { recoStore, forgetStaleMemory } from './recodb';
import { hasMark, marked, isBlocked, isLabelBlocked, isMoreArtist, onMark } from './store';
import { followedMore, followedSkip } from './follow';
import { getUser, getClient, onAuthChange, accountWriteOwner, checkOwner, withOwnerWrite, withLocalAccountWrite, isAccountDeletionPending, type AccountWriteOwner } from './auth';
import { timedIndex } from './staticlyrics';
import { tempoFix } from './tempo';
import { lang, t } from './i18n';
import { feedback as ruleFeedback, explain as ruleExplain, boostTarget as ruleBoost, contributions, merged, explicitKind, UNDO_SECONDS, type Explanation } from '../lib/reco-rules';
import { themes as THEMES } from '../../../data/taxonomy.json';
import { tagFix, fixedTag, fixedStyles, tagKey } from './tagvote';
import { STYLES, SOUNDS } from '../lib/style-names';
import { audioId, ensureAudioMap, youtubeOf } from './audio-client';
import { fetchCachedJson } from './idbcache';

export { SkipIntent };
export const RADIO = 'RADIO';
const owner = () => getUser()?.id ?? '';
const listener = () => getUser() ? accountWriteOwner() : null;
/** Capture who started a local edit, including offline edits, and finish it before that account is purged. */
async function localEdit<T>(account: AccountWriteOwner | null, work: (uid: string) => Promise<T>): Promise<T> {
  if (account) return withLocalAccountWrite(account, async () => {
    await forgetStaleMemory(account.uid, account.fence);
    return work(account.uid);
  });
  return work('');
}


// ---------------- 推荐池 ----------------
type Row = [string, string, string, string, string, number, number, string, string, string, string, string, string?, string?, string?, string?, string?, string?, string?, string?, string?, (number | null)?, string?, string?];
let pool: RecoSong[] = [];
let byId = new Map<string, RecoSong>();
/** 视频频道的音乐人（D-361）：屏蔽 Bethel Music 也挡 TA 频道里登记成成员个人的歌 */
let chArtist = new Map<string, string>();
/** 发行方 / feat 的歌手（D-399）：推荐池里的歌在行里，池外有的在 tags 里；kinds = 音乐人类别 */
let labelOfId = new Map<string, string>();
let featOfId = new Map<string, string[]>();
let kinds: Record<string, string> = {};
let poolP: Promise<void> | null = null, lowP: Promise<void> | null = null, lowIn = false;
type PoolFile = { songs: Row[]; tags?: Record<string, [string, string]>; kinds?: Record<string, string> };
let remotePatchP: Promise<{ hidden: Set<string>; fix: Awaited<ReturnType<typeof tagFix>> | null }> | null = null;
const fetchRemotePatches = () => (remotePatchP ??= Promise.all([
  getClient().then((c) => c.rpc('tovcore_hidden_songs')).then((r) => new Set(((r.data ?? []) as { song_id: string }[]).map((x) => x.song_id)), () => new Set<string>()),
  tagFix().catch(() => null),
]).then(([hidden, fix]) => ({ hidden, fix })));

/** 同步解析推荐池，不阻塞电台开播；线上隐藏与用户标签票改走后台异步增量刷新 */
function parseRowsSync(o: PoolFile, fromLow = false): { rows: RecoSong[]; leanSrc: Set<string> } {
  const sp = (x: string) => (x ? x.split(',') : []);
  for (const r of o.songs) if (r[14]) chArtist.set(r[0], r[14]);
  const tagRows: [string, string, string][] = [...o.songs.map((r) => [r[0], r[17] ?? '', r[18] ?? ''] as [string, string, string]), ...Object.entries(o.tags ?? {}).map(([id, [l, f]]) => [id, l, f] as [string, string, string])];
  for (const r of tagRows) { if (r[1]) labelOfId.set(r[0], r[1]); if (r[2]) featOfId.set(r[0], r[2].split('|')); }
  kinds = { ...kinds, ...(o.kinds ?? {}) };
  const leanSrc = new Set(o.songs.filter((r) => r[16] === 's').map((r) => r[0])); // 光谱有出处的歌（音乐人），用户票不改（D-376 补 10）
  const rows: RecoSong[] = o.songs.map(([id, title, artist, workKey, season, mp3, yt, themes, tempo, l, scenes, tier, style, era, , lean, , , , vera, focus, theo, forms, sourcePublished]) => ({
    id, sourcePublished, ...(typeof theo === 'number' ? { theo } : { theo: -1, rated: false, ...(fromLow ? { untrustedUnrated: true } : {}) }), title, artist, workKey, season: (season || null) as Season | null, hasMp3: !!mp3, hasYoutube: !!yt, themes: sp(themes), tempo, lang: l, scenes: sp(scenes), ...(tier ? { tier } : {}), ...(style ? { styles: sp(style) } : {}), ...(era ? { era } : {}), lean: lean || 'mid', ...(vera ? { vera } : {}), ...(focus ? { focus } : {}), ...(forms ? { forms: sp(forms) } : {}), // 光谱没定位的音乐人默认中间（D-376 补 14，同安卓 / iOS Spectrum.lean）
  }));
  return { rows, leanSrc };
}

function applyRemotePoolPatches(leanSrc: Set<string>): void {
  void fetchRemotePatches().then(({ hidden, fix }) => {
    let changed = false;
    let next = pool;
    if (hidden.size) {
      const filtered = next.filter((s) => !hidden.has(s.id));
      if (filtered.length !== next.length) {
        next = filtered;
        changed = true;
      }
    }
    if (fix && (fix.one.size || fix.multi.size)) {
      next = next.map((s) => {
        const st = fixedStyles(fix, s.id, s.artist), sd = fixedTag(fix, s.id, s.artist, 'sound');
        const fm = fix.multi.get(tagKey('song', s.id, 'form'))?.values;
        const fc = fix.one.get(tagKey('song', s.id, 'focus'))?.value;
        const ln = leanSrc.has(s.id) ? undefined : fix.one.get(tagKey('artist', s.artist, 'lean'))?.value;
        if (!(st || sd || ln || fc || fm?.length)) return s;
        changed = true;
        return { ...s, ...(st ? { styles: st } : {}), ...(sd ? { sound: sd } : {}), ...(ln ? { lean: ln } : {}), ...(fm ? { forms: fm } : {}), ...(fc ? { focus: fc } : {}) };
      });
    }
    if (changed) {
      pool = next;
      byId = new Map(pool.map((s) => [s.id, s]));
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('tovcore:pool'));
    }
  }).catch(() => {});
}

const allLeanSrc = new Set<string>();
/** 推荐池（浏览器缓存）：第一次用时拉，之后同一页面里不再拉。主文件只有神学分 ≥ 7 和没评的歌（D-465 / D-476） */
export const loadPool = () => (void loadPicks(), poolP ??= Promise.all([
  fetchCachedJson<PoolFile>('/reco-pool.json'),
  ensureAudioMap().catch(() => {}),
]).then(([o]) => {
  const { rows: main, leanSrc } = parseRowsSync(o);
  for (const id of leanSrc) allLeanSrc.add(id);
  pool = lowIn ? [...main, ...pool.filter((s) => !theoOk(s, RECO_MIN_THEOLOGY))] : main;
  byId = new Map(pool.map((s) => [s.id, s]));
  applyRemotePoolPatches(allLeanSrc);
}).catch((e) => { poolP = null; console.warn('[reco] 推荐池没拉到', e); }));
/**
 * 低分那份（D-465，JOSHUA 选「分开拉」）：/reco-pool-low.json 只放神学分 < 7 的（含 -1 没评的），电台神学分选了 6 分以上 / 不限、
 * 或「显示首数」要数那两颗时才拉；拉到并进推荐池，发 tovcore:pool 让电台重算。没拉到前 6 分 / 不限照已有的歌算，不报错
 */
export const lowLoaded = () => lowIn;
export const loadLowPool = () => (lowP ??= loadPool().then(() => fetchCachedJson<PoolFile>('/reco-pool-low.json')).then((o: PoolFile) => {
  if (lowIn) return;
  const { rows: rawLow, leanSrc } = parseRowsSync(o, true);
  for (const id of leanSrc) allLeanSrc.add(id);
  const low = rawLow.filter((s) => !byId.has(s.id));
  lowIn = true;
  pool = [...pool, ...low];
  byId = new Map(pool.map((s) => [s.id, s]));
  applyRemotePoolPatches(allLeanSrc);
  window.dispatchEvent(new CustomEvent('tovcore:pool'));
}).catch((e) => { lowP = null; console.warn('[reco] 低分推荐池没拉到', e); }));
export const poolSong = (id: string) => byId.get(id);
/** 这首算哪些音乐人的（屏蔽用，D-361）：登记的 + 视频频道的；推荐池没拉到时只有 fallback */
export const blockArtists = (id: string, fallback = '') => [byId.get(id)?.artist ?? fallback, chArtist.get(id) ?? ''].filter(Boolean);
/** 音乐人类别（D-399）：label 发行方 / band 乐队 / person 艺人；分不出空串（推荐池没拉到时也是空） */
/** 这首的发行方（D-399，视频在唱片公司频道上才有；推荐池没拉到时空串） */
export const labelOf = (id: string) => labelOfId.get(id) ?? '';
export const artistKindOf = (name: string) => kinds[name] ?? '';
/** 屏蔽了没有（同安卓 Player.blocked，D-399）：登记的 / 频道所属的音乐人在屏蔽名单或发行方名单里、发行方被屏蔽（旧版按音乐人屏蔽过的也算）、feat 里有被屏蔽的人 */
export function songBlocked(id: string, fallback = '') {
  const names = blockArtists(id, fallback);
  if (names.some((a) => isBlocked(a) || isLabelBlocked(a))) return true;
  const l = labelOfId.get(id);
  return isLabelBlocked(l) || isBlocked(l) || (featOfId.get(id) ?? []).some(isBlocked);
}
export type BlockTag = { name: string; kind: string };
/** 这首的标签（「屏蔽…」弹窗用，同安卓 Catalog.blockTags）：登记的音乐人、频道所属乐队、feat 的艺人、发行方，按这个顺序、不重复 */
export function blockTagsOf(id: string, fallback = ''): BlockTag[] {
  const out = new Map<string, BlockTag>();
  const l = labelOfId.get(id) ?? '';
  for (const a of blockArtists(id, fallback)) if (a && a !== l && !out.has(a)) out.set(a, { name: a, kind: kinds[a] ?? '' });
  for (const a of featOfId.get(id) ?? []) if (!out.has(a)) out.set(a, { name: a, kind: kinds[a] && kinds[a] !== 'label' ? kinds[a] : 'person' });
  if (l) { out.delete(l); out.set(l, { name: l, kind: 'label' }); }
  return [...out.values()];
}
export const poolReady = () => pool.length > 0;
export const poolIds = () => pool.map((s) => s.id);

// ---------------- 快照（一小时内不重读）----------------
let snap: RecoSnapshot = emptySnapshot();
export const snapshot = () => snap;
export async function reloadSnap() {
  const uid = owner(), state = await Engine.snapshot(await recoStore(), uid);
  if (uid === owner()) { snap = state; window.dispatchEvent(new CustomEvent('tovcore:reco')); }
}
export function refreshSnap(force = false) { if (force || Date.now() - snap.loadedAt > HOUR) void reloadSnap(); }

export function explicit() {
  const more = new Set(marked('more'));
  return { isMore: (id: string) => more.has(id), isMoreArtist: (a: string) => isMoreArtist(a), followedMore,
    likedArtists: new Set([...more].map((id) => byId.get(id)?.artist).filter((a): a is string => !!a)), adminPick: boosts };
}
/** 不再听、屏蔽的音乐人、跟随的人不听（自己没标多听） */
const skipped = (id: string) => hasMark('skip', id) || songBlocked(id) || (followedSkip(id) && !hasMark('more', id));
const country = () => { try { return new Intl.Locale(navigator.language).maximize().region ?? ''; } catch { return ''; } };
/** 这首此刻能不能进推荐 / 电台（第 1 步）：在推荐池里、神学分过门槛、没不再听 / 屏蔽、节期对得上（含自己的标注）。
 *  minTheo：神学门槛，默认 7（D-225 ④，首页推荐等别的入口照旧）；电台传 null，门槛交给 RadioFilter.theo（D-465，用户自己选） */
export function recoFilter(minTheo: number | null = RECO_MIN_THEOLOGY) {
  const active = SeasonCalendar.active(SeasonCalendar.today(), country()), personal = snap.seasons;
  return (id: string) => { const s = byId.get(id); return !!s && (minTheo == null || theoOk(s, minTheo)) && eligible(s, active, skipped, personal); };
}
/** 推荐池里神学分 ≥ 7 的（= 主文件；低分那份并进来以后，帮标注等原来按推荐池走的地方照旧用这份） */
export const poolIds7 = () => pool.filter((s) => theoOk(s, RECO_MIN_THEOLOGY)).map((s) => s.id);
/** 从 ids 里按推荐挑 n 首（音乐页「推荐听听」）；同一天同一批（按日期定种子，标个多听不会整排乱跳） */
export function recommend(ids: string[], n: number) {
  const ok = recoFilter(), d = new Date();
  // 也过一遍重排：10 首里同一位音乐人最多 2 首（旧版推荐听听就是每人最多 2 首）
  return Reranker.radio(ids.filter(ok).map((id) => byId.get(id)!), n, explicit(), snap, Date.now(), [], defaultIntent(), seeded(d.getFullYear() * 1000 + d.getMonth() * 40 + d.getDate())).map((s) => s.id);
}

// ---------------- 电台挑歌（第 6、8 步；电台状态在 player.ts 的队列里）----------------
let relaxed = false;
export const radioRelaxed = () => relaxed;
// 电台的音源 / 语言多选（D-327）：存在本机，下次开电台照上一次的；没选过每次按设置算
const RF_KEY = 'tovcore:radioFilter';
const savedFilter = () => { try { return radioFilterOf(localStorage.getItem(RF_KEY)); } catch { return null; } };
export const prefsRadioFilter = () => radioFilterByPrefs(!!document.documentElement.dataset.both, lang());
export const radioFilter = (): RadioFilter => guest?.filter ?? savedFilter() ?? prefsRadioFilter();
export function setRadioFilter(f: RadioFilter) {
  const same = JSON.stringify(f) === JSON.stringify(radioFilter());
  if (same && !savedFilter()) return;  // 没改过就继续跟着设置
  try { localStorage.setItem(RF_KEY, JSON.stringify({ ...f, v: 2 })); } catch {}  // v 2：语言按确切语言存（D-359）
}
// ---------------- 歌词（时间轴）清单（D-463 / D-465，同安卓 data/TimedIndex.kt）----------------
// 哪些歌有带时间轴的歌词、是按哪段录音做的：R2 静态文件 lyrics/v1/timed-index.txt（D-475，原线上函数 tovcore_lyrics_timed_index）（每行 歌号 \t 爱赞美 mp3 编号 \t YouTube 视频号）。
// 不进目录、不等部署，开电台页 / 点「歌词」时实时拉，页内缓存 10 分钟内不重拉。时间轴只对那段录音准（D-414 / D-421），所以按录音对，不是按歌
let timedMap = new Map<string, { mp3: Set<string>; yt: Set<string> }>();
let timedAt = 0, timedP: Promise<void> | null = null;
export const timedLoaded = () => timedMap.size > 0;
export function loadTimed(): Promise<void> {
  if (timedP) return timedP;
  if (timedMap.size && Date.now() - timedAt < 600_000) return Promise.resolve();
  return (timedP = (async () => {
    try {
      const data = await timedIndex();
      if (!data) return;
      const m = new Map<string, { mp3: Set<string>; yt: Set<string> }>();
      for (const line of data.split('\n')) {
        const p = line.split('\t');
        if (p.length < 3 || !p[0]) continue;
        const e = m.get(p[0]) ?? m.set(p[0], { mp3: new Set(), yt: new Set() }).get(p[0])!;
        if (p[2]) e.yt.add(p[2]); else if (p[1]) e.mp3.add(p[1]);
      }
      if (!m.size) return;
      timedMap = m; timedAt = Date.now();
      window.dispatchEvent(new CustomEvent('tovcore:timed'));   // 首数跟着重算
    } catch { /* 拉不到就先不筛 */ } finally { timedP = null; }
  })());
}
/** 放视频那条 / 放爱赞美那条有没有按这段录音做的时间轴（按现在选的音源） */
export const timedVideo = (id: string, f: RadioFilter = radioFilter()) => { const y = youtubeOf(id)?.id; return !!y && f.sources.includes(RF_YT) && !!timedMap.get(id)?.yt.has(y); };
export const timedMp3 = (id: string, f: RadioFilter = radioFilter()) => { const z = audioId(id); return !!z && f.sources.includes(RF_AUDIO) && !!timedMap.get(id)?.mp3.has(z); };
/** 这首在电台里能放出带时间轴的歌词 */
export const timedOk = (id: string, f: RadioFilter = radioFilter()) => timedVideo(id, f) || timedMp3(id, f);
/** 兼容旧调用：滚动歌词从不放宽了（D-468），恒为 false */
export const radioTimedRelaxed = () => false;

/**
 * 推荐池里过了和「想听什么」各胶囊无关的硬条件的歌（同安卓 Player.radioEligible，D-468）：不再听 / 屏蔽 / 节期 / 放得了 / 不放收藏 / 听别人电台时 TA 不再听的。
 * 电台池和胶囊上的首数都从它数起（原来首数数整个推荐池，「歌词 135」而池里只有 6 首）
 */
export async function radioEligible(keepOut: Set<string> = new Set()): Promise<RecoSong[]> {
  await loadPool();
  const ok = recoFilter(null);   // 神学门槛在 radioFilterAllows / radioCandidates 里（D-465）
  const g = guest;
  return pool.filter((s) => ok(s.id) && !keepOut.has(s.id) && (!g || !g.skip.has(s.id) || hasMark('more', s.id)));
}
/** 电台现在能从哪些歌里挑（D-463 首数也用它，同安卓 Player.radioCands）；「调整电台」里的焦点、风格这些是加权不是硬条件，不在这里筛 */
async function radioCands(exclude: Set<string>, laneName: string, record = true, keepOut: Set<string> = new Set()) {
  const base = await radioEligible(keepOut);
  const fix = await tempoFix().catch(() => new Map());
  const f = radioFilter();
  if (radioFilterTheo(f) < RECO_MIN_THEOLOGY && !lowIn) void loadLowPool();   // 选了 6 分以上 / 不限：低分那份到了再重算（player.ts 听 tovcore:pool）
  const r = radioCandidates(base, f, laneName, (s) => fix.get(s.id)?.tempo ?? s.tempo, timedLoaded() ? (id) => timedOk(id, f) : null, undefined, exclude);
  if (record) relaxed = r.relaxed;
  return r.cands;
}
/** 焦点 / 风格 / 年代 / 光谱…（加权的选择）对不对得上 */
export function tagsFit(s: RecoSong, i: RecoIntent) {
  const hit = (v: (string | undefined)[], sel: string[] | undefined) => !sel?.length || v.some((x) => x && sel.includes(x));
  return hit([s.era], i.era) && hit(s.styles ?? [], i.style) && hit([s.sound], i.sound) && hit(s.forms ?? [], i.form) && hit([s.focus], i.focus)
    && (!s.vera || hit([s.vera], i.vera));
}
/** 「想听什么」下面那句首数（D-464，同安卓 Player.radioMatchCount）：[电台能挑的（硬条件都过了）, 其中对上焦点 / 风格这些（加权）选择的] */
export async function radioMatchCount(laneName: string, intent: RecoIntent, keepOut: Set<string> = new Set()): Promise<[number, number]> {
  const c = await radioCands(new Set(), laneName, false, keepOut);
  return [c.length, c.filter((s) => tagsFit(s, intent)).length];
}

/** 挑一批：推荐池里此刻能放的、先按语言 / 音源再分快慢（不到 30 首就放宽）、歌词、不在队列里的，按引擎 + 重排 */
/** keepOut = 硬排除（不放收藏，D-459）：重复放时也不放它们；exclude = 已在队列里的 */
export async function radioBatch(n: number, history: string[], exclude: Set<string>, laneName: string, intent: RecoIntent, keepOut: Set<string> = new Set()) {
  intent = { ...intent, mode: laneMode(laneName) }; // 场合倾向跟着路线走（D-312）
  let cands = await radioCands(exclude, laneName, true, keepOut);
  // 滚动歌词开着、对得上的都已排进队列（D-468）：重复放，只避开最近放过的，不改放没时间轴的
  if (!cands.length && radioFilter().timed && timedLoaded() && exclude.size) {
    const all = await radioCands(new Set(), laneName, false, keepOut);
    const recent = new Set(history.slice(-Math.min(Math.max(all.length - 1, 0), Reranker.WINDOW)));
    cands = all.filter((s) => !recent.has(s.id));
  }
  const g = guest;
  const sn: RecoSnapshot = g ? { ...snap, taste: g.taste, session: new Map(), ignored: new Set() } : snap;
  const ex = g ? { isMore: (id: string) => g.more.has(id), isMoreArtist: () => false, followedMore: () => false,
    likedArtists: new Set([...g.more].map((id) => byId.get(id)?.artist).filter((a): a is string => !!a)), adminPick: boosts } : explicit();
  return Reranker.radio(cands, n, ex, sn, Date.now(), history.map((id) => byId.get(id)).filter((s): s is RecoSong => !!s), intent, Math.random, explored);
}
/** 电台页语言 / 音源标签上的数量（同 iOS，JOSHUA 2026-10-11）：推荐池里此刻能推的歌，按音源、按语言各数一遍 */
export async function radioCounts(): Promise<Record<string, number>> {
  await loadPool();
  const f = radioFilter(), ok = recoFilter(null), c: Record<string, number> = {};
  const add = (k: string) => { c[k] = (c[k] ?? 0) + 1; };
  for (const s of pool) {
    if (!ok(s.id) || !radioTheoOk(f, s)) continue;
    if (s.hasYoutube) add('youtube');
    if (s.hasMp3) add('audio');
    add(['zh', 'yue', 'en', 'ko', 'ja'].includes(s.lang) ? s.lang : 'zh');
  }
  return c;
}
export const defaultLane = SLOW;

// ---------------- 别人的电台（D-445，同安卓 Player.GuestRadio）：正在听谁的电台；null = 我自己的 ----------------
export interface GuestRadio { code: string; name: string; filter: RadioFilter | null; taste: Map<string, number>; more: Set<string>; skip: Set<string> }
let guest: GuestRadio | null = null;
export const guestRadio = () => guest;
export function setGuest(g: GuestRadio | null) { guest = g; window.dispatchEvent(new CustomEvent('tovcore:guest')); }

// ---------------- 播放事件（第 3–4、7 步）----------------
let radioSkips = 0;
/** 电台里连跳两首就换方向（player.ts 挂上，换掉后面的歌） */
export let onRadioRedirect: () => void = () => {};
export const setRadioRedirect = (fn: () => void) => { onRadioRedirect = fn; };
let isRadio: () => boolean = () => false;
export const setIsRadio = (fn: () => boolean) => { isRadio = fn; };
function onSignal(s: RecoSignal) {
  if (s === 'SKIP' || s === 'EARLY_SKIP') { if (isRadio() && ++radioSkips >= 2) { radioSkips = 0; void reloadSnap().then(() => onRadioRedirect()); return; } }
  else if (s === 'COMPLETE' || s === 'REPLAY') radioSkips = 0;
  void reloadSnap();
}
let tracker: Tracker | null = null;
let trackerOwner: AccountWriteOwner | null = null;
let chain: Promise<unknown> = Promise.resolve();
// 「这次换歌是谁做的」在换歌那一刻就取走、跟着这一跳排队（不等记录器排到才取，免得中间别的记号把它盖掉）
let queuedId: string | null = null;
let origin: string | null = null;
/** 按调用顺序一个个跑（进度、换歌原因不许乱序） */
function run(op: (tr: Tracker) => Promise<unknown> | void) {
  let account: AccountWriteOwner | null;
  try { account = listener(); } catch { return; }
  chain = chain.then(() => localEdit(account, async uid => {
    if (!tracker || account?.generation !== trackerOwner?.generation || account?.fence !== trackerOwner?.fence) {
      trackerOwner = account;
      tracker = new Tracker({ store: await recoStore(), owner: () => uid, songInfo: (id) => ({ work: byId.get(id)?.workKey ?? '', artist: byId.get(id)?.artist ?? '' }),
        skipOrigin: () => { const o = origin; origin = null; return o; },
        features: (id) => { const s = byId.get(id); return s ? Engine.features(s) : []; }, onSignal,
        log: (m) => { if (localStorage.getItem('tovcore:reco-debug')) console.info('[reco]', m); } });
    }
    await op(tracker);
  })).catch((e) => console.warn('[reco]', e));
}
export function recoTick(id: string | null, playing: boolean, posMs: number, durMs: number, source: string, from: string) {
  const o = id !== queuedId ? SkipIntent.take() : null;
  queuedId = id;
  run((tr) => { origin = o; return tr.tick(id, playing, posMs, durMs, source, from); });
}
export const recoTransition = (reason: string) => run((tr) => tr.transition(reason));
export const recoFlush = () => run((tr) => tr.flushNow());
export const recoSessionId = () => tracker?.sessionId ?? '';

/** 调整电台、标节期这类不经过 tracker 的事件 */
async function recoEvent(uid: string, type: string, songId: string, reason: string, surface = '') {
  await (await recoStore()).addEvent(newEvent({ owner: uid, sessionId: recoSessionId(), type, songId, surface, reason, occurredAt: Date.now() }));
}
export async function radioAdjusted(i: RecoIntent, cur: string) {
  try { await localEdit(listener(), uid => recoEvent(uid, 'RADIO_ADJUST', cur, intentJson(i), RADIO)); } catch { /* Optional playback event. */ }
}

// 点赞沿用 MORE 学相似特征（非 sticky），不加入收藏；收藏仍用 FAVORITE。取消不倒扣，口味靠半衰慢慢淡。
const SIG: Partial<Record<string, RecoSignal>> = { liked: 'MORE', more: 'MORE', saved: 'FAVORITE', skip: 'NOT_INTERESTED', playlist: 'ADD_TO_PLAYLIST' };
onMark((m, song, on) => {
  const sig = SIG[m];
  if (!on || !sig) return;
  let account: AccountWriteOwner | null;
  try { account = listener(); } catch { return; }
  void loadPool().then(() => localEdit(account, async uid => {
    const s = byId.get(song);
    if (!s) return;
    await Profile.learn(await recoStore(), uid, Engine.features(s), sig, Date.now(), { song, session: recoSessionId() }); // 收藏 / 加歌单也记证据（D-279 三档）
    await reloadSnap();
  })).catch(e => console.warn('[reco]', e));
});

// ---------------- 节期用途（第 9 步）----------------
/** 自己标的：Season 名 / TAG_NONE / null（没标） */
export const seasonTag = (id: string) => (snap.seasons.has(id) ? snap.seasons.get(id) ?? TAG_NONE : null);
export const seasonSeed = (id: string) => byId.get(id)?.season ?? null;
/** value = Season 名 / TAG_NONE；null = 清掉。当场改快照，推荐 / 电台马上按新的筛 */
export async function setSeasonTag(id: string, value: string | null) {
  return localEdit(listener(), async o => {
    if (value === null) snap.seasons.delete(id); else snap.seasons.set(id, parseTag(value));
    const now = Date.now(), db = await recoStore();
    await db.putTag({ owner: o, songId: id, tagKey: 'season', value: value ?? '', updatedAt: now, synced: false }); // 撤了也留一行空值，报上去撤票后再删
    await recoEvent(o, 'TAG_OVERRIDE', id, value ?? 'CLEAR');
    window.dispatchEvent(new CustomEvent('tovcore:reco'));
    kickSync();
  });
}

// ---------------- 为什么放这首 + 多推荐 / 少推荐 / 不适合现在（D-279 / D-302，同安卓 Player.explain / feedback）----------------
/** 电台里探索位抽到的歌（只在这个页面会话里记） */
const explored = new Set<string>();
const recoWeights = () => {
  const w = merged(Object.fromEntries(snap.taste), Object.fromEntries(snap.session));
  for (const k of snap.ignored ?? []) delete w[k];
  return w;
};
/** 「为什么放这首」：按真实打分取理由，不编。lane = 电台路线（不在电台里传 ""） */
export function explainSong(id: string, lane: string): Explanation | null {
  const s = byId.get(id);
  return s ? ruleExplain(Engine.features(s), recoWeights(), explicitKind(s, explicit()), explored.has(id), lane) : null;
}
/** 「多推荐这类」改哪个特征（贡献 < 0.05 不提供按钮） */
export const boostTargetOf = (id: string) => { const s = byId.get(id); return s ? ruleBoost(Engine.features(s), recoWeights()) : null; };
/** 「少推荐这类」可勾的：这首歌的主题 / 音乐人 / 语言，贡献大的在前（第一个默认勾上） */
export function downCandidates(id: string) {
  const s = byId.get(id);
  if (!s) return [];
  const f = [...new Set(Engine.features(s))].filter((k) => !snap.ignored?.has(k)), c = contributions(f, recoWeights());
  return f.sort((a, b) => (c.get(b) ?? 0) - (c.get(a) ?? 0));
}
const THEME = new Map(THEMES.map((x) => [x.code, x]));
/** 特征键 → 界面上的名字：「盼望」主题 / 音乐人名 / 中文诗歌 */
export function featureName(key: string) {
  const at = key.indexOf(':'), k = key.slice(0, at), v = key.slice(at + 1);
  if (k === 'theme') { const x = THEME.get(v); return x ? t(`「${x.zh}」主题`, `“${x.en}” songs`) : v; }
  if (k === 'lang') return v === 'en' ? t('英文诗歌', 'English songs') : t('中文诗歌', 'Chinese songs');
  if (k === 'style' || k === 'sound') { const x = (k === 'style' ? STYLES : SOUNDS).find((y) => y.code === v); return x ? t(x.zh, x.en) : v; } // D-306
  return v;
}
/** 理由文案（recommendation/SPEC.md §4 那张表） */
export function reasonText(reason: string, key: string | null, lane: string) {
  const v = key ? key.slice(key.indexOf(':') + 1) : '';
  switch (reason) {
    case 'TASTE_THEME': return t(`与你最近常听的${featureName(key!).replace(/主题$/, '')}相近`, `Close to ${featureName(key!)} you’ve been playing`);
    case 'TASTE_ARTIST': return t(`你最近常听 ${v}`, `You’ve been playing ${v}`);
    case 'TASTE_STYLE': return t(`你最近常听${featureName(key!)}`, `You’ve been playing ${featureName(key!)}`);
    case 'TASTE_SOUND': return t(`你最近常听${featureName(key!)}的歌`, `You’ve been playing ${featureName(key!)} songs`);
    case 'TASTE_LANG': return v === 'en' ? t('你最近常听英文诗歌', 'You’ve been playing English songs') : t('你最近常听中文诗歌', 'You’ve been playing Chinese songs');
    case 'EXPLICIT_MORE_SONG': return t('你收藏了这首', 'You saved this song');
    case 'EXPLICIT_MORE_ARTIST': return t(`你收藏了乐团 ${v}`, `You saved the artist ${v}`);
    case 'FOLLOWED_MORE': return t('你跟随的人收藏了这首', 'Someone you follow saved this');
    case 'LIKED_ARTIST': return t(`你多听过 ${v} 的歌`, `You play more songs by ${v}`);
    case 'EXPLORE': return t('为你探索一首新作品', 'Something new to explore');
    case 'LANE': return lane === FAST ? t('符合你选择的偏快路线', 'Fits your upbeat lane') : lane === BALANCED ? t('符合你选择的平衡路线', 'Fits your balanced lane') : t('符合你选择的偏慢路线', 'Fits your slow lane');
    default: return t('这首歌符合当前电台条件', 'Fits this radio');
  }
}

/** 最近一次反馈改之前的值（撤销用，10 秒内有效） */
let undo: { account: AccountWriteOwner | null; long: Map<string, number | undefined>; session: Map<string, number | undefined>; at: number } | null = null;
/** 把新权重写进长期口味表 / 这一场，重读快照，电台只换后面的歌 */
async function writeTaste(o: string, long: Record<string, number>, session: Record<string, number>, now: number) {
  const db = await recoStore();
  if (Object.keys(long).length) {
    const old = new Map<string, RecoTaste>((await db.taste(o)).map((x) => [`${x.feature}:${x.value}`, x]));
    // 0 也写（不删行）：上报时才能把「改回 0」同步到别的设备
    await db.putTaste(Object.entries(long).map(([k, w]) => { const r = old.get(k), at = k.indexOf(':');
      return r ? { ...r, weight: w, evidence: r.evidence + 1, updatedAt: now } : { owner: o, feature: k.slice(0, at), value: k.slice(at + 1), weight: w, evidence: 1, updatedAt: now, sticky: false }; }));
  }
  const sid = recoSessionId() || 'web', sess = Object.keys(session).length ? (await db.session()) ?? newSession(sid, now) : null; // 还没开始放（没有这一场的行）就现建一行
  if (sess) {
    const m = Profile.parse(sess.weights);
    for (const [k, w] of Object.entries(session)) { if (Math.abs(w) >= 0.01) m.set(k, w); else m.delete(k); }
    await db.putSession({ ...sess, weights: Profile.dump(m), updatedAt: now });
  }
  await reloadSnap();
  if (isRadio()) onRadioRedirect();
  kickSync();
}
/** 解释弹层里的三个动作：BOOST_FEATURE / DOWNWEIGHT_FEATURE（chosen 最多 2 个）/ NOT_NOW。返回提示条文字；没生效返回 null */
export async function recoFeedback(id: string, action: string, chosen: string[] = []): Promise<string | null> {
  const account = listener();
  return localEdit(account, async o => {
    const s = byId.get(id);
    if (!s) return null;
    const feats = Engine.features(s).filter((k) => !snap.ignored?.has(k));
    const long0 = Object.fromEntries(snap.taste), sess0 = Object.fromEntries(snap.session);
    const r = ruleFeedback(long0, sess0, feats, action, chosen);
    if (!r.event) return null;
    const now = Date.now();
    const dl = Object.fromEntries(Object.entries(r.long).filter(([k, v]) => long0[k] !== v));
    const ds = Object.fromEntries(Object.entries(r.session).filter(([k, v]) => sess0[k] !== v));
    undo = { account, long: new Map(Object.keys(dl).map((k) => [k, long0[k]])), session: new Map(Object.keys(ds).map((k) => [k, sess0[k]])), at: now };
    // 证据（三档用）：多推荐只记改的那个特征，少推荐只记勾的；不适合现在不计（SPEC §5）
    const evKeys = action === 'BOOST_FEATURE' ? (r.target ? [r.target] : []) : action === 'DOWNWEIGHT_FEATURE' ? chosen : [];
    const db = await recoStore();
    if (evKeys.length) await Learned.record(db, o, recoSessionId(), id, evKeys, action, now);
    await recoEvent(o, action, id, [...Object.keys(dl), ...Object.keys(ds)].join(','), isRadio() ? RADIO : '');
    await writeTaste(o, dl, ds, now);
    return action === 'BOOST_FEATURE' ? t(`已记住：多推荐${featureName(r.target!)}`, `Got it: more ${featureName(r.target!)}`)
      : action === 'DOWNWEIGHT_FEATURE' ? t(`已记住：少推荐${chosen.map(featureName).join('、')}`, `Got it: less ${chosen.map(featureName).join(', ')}`)
      : t('已记住：这一次先少放这类', 'Got it: less of this for now');
  });
}
/** 撤销最近一次反馈：把改之前的值写回去（算一次新写入，跨设备「谁晚谁赢」）；超过 10 秒不再撤 */
export async function undoFeedback() {
  const u = undo;
  undo = null;
  if (!u || Date.now() - u.at > UNDO_SECONDS * 1000 + 2000) return false; // 提示条消失有一点延迟，多给 2 秒
  await localEdit(u.account, o => writeTaste(o, Object.fromEntries([...u.long].map(([k, v]) => [k, v ?? 0])), Object.fromEntries([...u.session].map(([k, v]) => [k, v ?? 0])), Date.now()));
  return true;
}

// ---------------- 我的电台学到了什么（D-279 / D-302，同安卓 Player.learned / learnedAction）----------------
/** 先重算三档，再取「学到的」和「已删除」两组 */
export async function learned(): Promise<[LearnedItem[], LearnedItem[]]> {
  const uid = owner();
  if (uid && isAccountDeletionPending(uid)) return Learned.items(await recoStore(), uid);
  return localEdit(listener(), async uid => {
    const db = await recoStore();
    await Learned.refresh(db, uid);
    return Learned.items(db, uid);
  });
}
/** 固定 / 取消固定、删除、恢复：写库 → 重读快照 → 电台后面的歌按新口味换 → 报上去 */
export async function learnedAction(key: string, action: 'pin' | 'unpin' | 'remove' | 'restore') {
  return localEdit(listener(), async o => {
    const db = await recoStore();
    if (action === 'pin' || action === 'unpin') await Learned.pin(db, o, key, action === 'pin');
    else if (action === 'remove') await Learned.remove(db, o, key);
    else await Learned.restore(db, o, key);
    await reloadSnap();
    if (isRadio() && (action === 'remove' || action === 'restore')) onRadioRedirect();
    kickSync();
  });
}
/** 这台浏览器的设备号（证据日汇总按设备上报，D-279 §8） */
function deviceId() {
  try {
    let d = localStorage.getItem('tovcore:reco-device');
    if (!d) { d = `web-${crypto.randomUUID()}`; localStorage.setItem('tovcore:reco-device', d); }
    return d;
  } catch { return ''; }
}

// ---------------- 上报 / 拉回（第 10–11 步）----------------
let syncing = false, again = false, lastCheck = 0;
const CURSOR = 'tovcore:reco-taste:';
/** Pin every RPC to the initiating account. Deletion waits for local acknowledgements and merges too. */
export function kickSync() {
  const o = owner();
  if (!o || isAccountDeletionPending(o)) return;
  if (syncing) { again = true; return; }
  let account: AccountWriteOwner;
  try { account = accountWriteOwner(); } catch { return; }
  syncing = true;
  void withOwnerWrite(account, async (sb, token) => {
    await forgetStaleMemory(o, account.fence);
    let since = 0;
    try { since = Number(localStorage.getItem(CURSOR + o)) || 0; } catch {}
    const next = await Sync.run(await recoStore(), o, async (fn, args) => {
      checkOwner(account);
      const { data, error } = await sb.rpc(fn, args).setHeader('Authorization', `Bearer ${token}`);
      checkOwner(account);
      if (error) throw error;
      return data;
    }, { tasteSince: since, device: deviceId() });
    checkOwner(account);
    try { localStorage.setItem(CURSOR + o, String(next)); } catch {}
    await reloadSnap();
  }).catch(e => console.warn('[reco] 上报失败，下次再报', e)).finally(() => {
    syncing = false;
    if (again) { again = false; kickSync(); }
  });
}
/** 报完再返回（听歌统计页打开时用），最多等 10 秒 */
export async function syncNow() { kickSync(); for (let i = 0; i < 50 && syncing; i++) await new Promise((r) => setTimeout(r, 200)); }
/** 放歌时常调，5 分钟才真查一次库 */
export function maybeSync() {
  if (!owner() || Date.now() - lastCheck < 5 * 60_000) return;
  lastCheck = Date.now();
  void recoStore().then((db) => db.pendingCount(owner())).then((n) => { if (n > 0) kickSync(); });
}

// 登录：没登录攒的并进账号再报（D-264 ①）；换了账号重读快照
let lastUid: string | null = null;
onAuthChange((u) => {
  const uid = u?.id ?? '';
  if (uid === lastUid) return;
  lastUid = uid;
  void (async () => {
    if (uid && !isAccountDeletionPending(uid)) {
      const account = accountWriteOwner();
      await localEdit(account, async () => { await (await recoStore()).adoptAnonymous(uid); });
    }
    await reloadSnap();
    kickSync();
  })().catch(e => console.warn('[reco] 登录时读取失败', e));
});
