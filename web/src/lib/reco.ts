// 个性化听歌频道网站版（D-266，同安卓 data/Reco*.kt、iOS Model/Reco*.swift，同一份规则、同一批测试用例）。
// 纯逻辑，不碰 DOM：构建时（推荐池小文件 reco-pool.json）和浏览器里（scripts/reco.ts）都用它。
// 本机数据走 RecoStore 接口：浏览器里是 IndexedDB（scripts/recodb.ts），测试里是 MemStore。
// 测试：cd web && node --test tests/
import { ADMIN_PICK_BOOST, EVIDENCE, STRONG, SOURCE_BONUS, SOURCE_FULL_DAYS, SOURCE_END_DAYS, RULES_VERSION, WINDOW_DAYS, OBSERVE_MIN_ABS, FORMED_MIN_ABS, SKIP_FLOOR, tier as tierOf, type EvidenceDay } from './reco-rules.ts';

import { theoOk, RECO_MIN_THEOLOGY, parseTag } from './reco/season-pool.ts';
import type { RecoSong, Personal } from './reco/season-pool.ts';
export { SEASONS, alwaysOut, SEASON_NAME, seasonSeed, SeasonCalendar, theoOk, RECO_MIN_THEOLOGY, workKeyOf, placeholderScores, buildPool, TAG_NONE, parseTag, seasonOf, eligible } from './reco/season-pool.ts';
export type { Season, RecoSong, PoolInput, Personal } from './reco/season-pool.ts';


// ---------------- 本机数据（第 2 步，字段同安卓 RecoDb / iOS RecoStore）----------------

export interface RecoEvent {
  eventId: string; owner: string; sessionId: string;
  /** PLAY_START / LISTEN_PROGRESS / PLAY_COMPLETE / USER_SKIP / PLAY_END / REPLAY / RADIO_ADJUST / TAG_OVERRIDE */
  type: string; songId: string; workKey: string; artist: string;
  /** 从哪个入口放的：RADIO / HOME_PICKS …；空 = 用户自己点的。只有推荐入口里的跳过算「推错」 */
  surface: string;
  /** MP3 / YOUTUBE */
  sourceType: string; positionMs: number; durationMs: number;
  /** 跳过 / 切走的原因；LISTEN_PROGRESS 时放增量秒数（放满 30 秒那段带 ;play） */
  reason: string;
  occurredAt: number; schemaVersion: number; synced: boolean;
}
export interface RecoSongStat { owner: string; songId: string; plays: number; completes: number; recoSkips: number; listenSec: number; lastPlayedAt: number; lastRecoSkipAt: number }
/** tier / pinned / ignored：「我的电台学到了什么」（D-279 SPEC §5）——三档、用户固定、用户删除（删除后不再学、推荐不再用） */
export interface RecoTaste { owner: string; feature: string; value: string; weight: number; evidence: number; updatedAt: number; sticky: boolean; tier?: string; pinned?: boolean; ignored?: boolean }
/** 特征证据日汇总（D-279 SPEC §8）：device "" = 这台浏览器的（要上报），"d:<设备>" = 别的设备拉回来的 */
export interface RecoEvidence { owner: string; device: string; feature: string; day: string; pos: number; posN: number; posStrong: number; posSessions: number;
  neg: number; negN: number; negStrong: number; negSessions: number; updatedAt: number; synced: boolean }
/** 「同一首歌、同一场里同一种行为只算一次」的记号 */
export interface RecoEvidenceMark { owner: string; day: string; feature: string; sessionId: string; kind: string; songId: string; dir: number }
export interface RecoSession { sessionId: string; startedAt: number; updatedAt: number; intent: string; weights: string; recent: string }
export interface RecoSongTag { owner: string; songId: string; tagKey: string; value: string; updatedAt: number; synced: boolean }

export const newStat = (owner: string, songId: string): RecoSongStat => ({ owner, songId, plays: 0, completes: 0, recoSkips: 0, listenSec: 0, lastPlayedAt: 0, lastRecoSkipAt: 0 });
export const newSession = (sessionId: string, t: number): RecoSession => ({ sessionId, startedAt: t, updatedAt: t, intent: '{}', weights: '{}', recent: '[]' });
export const newEvent = (e: Partial<RecoEvent> & Pick<RecoEvent, 'owner' | 'sessionId' | 'type' | 'songId' | 'occurredAt'>): RecoEvent => ({
  eventId: uuid(), workKey: '', artist: '', surface: '', sourceType: '', positionMs: 0, durationMs: 0, reason: '', schemaVersion: 1, synced: false, ...e,
});
export const uuid = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`).toLowerCase();

/** 读写入口（同安卓 RecoDao / iOS RecoStore）。浏览器里 IndexedDB，测试里 MemStore */
export interface RecoStore {
  addEvent(e: RecoEvent): Promise<boolean>;
  pendingEvents(owner: string, limit?: number): Promise<RecoEvent[]>;
  pendingCount(owner?: string): Promise<number>;
  markSynced(ids: string[]): Promise<void>;
  prune(syncedBefore: number, anyBefore: number): Promise<void>;
  stat(owner: string, songId: string): Promise<RecoSongStat | null>;
  putStat(s: RecoSongStat): Promise<void>;
  stats(owner: string): Promise<RecoSongStat[]>;
  playedSince(owner: string, since: number): Promise<string[]>;
  taste(owner: string): Promise<RecoTaste[]>;
  putTaste(rows: RecoTaste[]): Promise<void>;
  tasteSince(owner: string, since: number, limit?: number): Promise<RecoTaste[]>;
  session(): Promise<RecoSession | null>;
  putSession(s: RecoSession): Promise<void>;
  tags(owner: string, tagKey?: string): Promise<RecoSongTag[]>;
  putTag(t: RecoSongTag): Promise<void>;
  dropTag(owner: string, songId: string, tagKey?: string): Promise<void>;
  pendingTags(owner: string): Promise<RecoSongTag[]>;
  markTagSynced(owner: string, songId: string, tagKey: string, updatedAt: number): Promise<void>;
  pruneClearedTags(): Promise<void>;
  adoptAnonymous(owner: string): Promise<void>;
  forget(owner: string): Promise<void>;
  evidenceSince(owner: string, sinceDay: string): Promise<RecoEvidence[]>;
  putEvidence(rows: RecoEvidence[]): Promise<void>;
  pendingEvidence(owner: string, limit?: number): Promise<RecoEvidence[]>;
  markEvidenceSynced(owner: string, feature: string, day: string, updatedAt: number): Promise<void>;
  /** 新记号返回 true；同一个记号已经有了返回 false */
  addMark(m: RecoEvidenceMark): Promise<boolean>;
  marksInSession(owner: string, day: string, feature: string, sessionId: string, dir: number): Promise<number>;
  pruneEvidence(beforeDay: string, marksBeforeDay: string): Promise<void>;
}

export const k2 = (...p: string[]) => p.join('|');

/** 只存内存的实现（测试用；IndexedDB 打不开时也退回它） */
export class MemStore implements RecoStore {
  events = new Map<string, RecoEvent>();
  statsM = new Map<string, RecoSongStat>();
  tasteM = new Map<string, RecoTaste>();
  sess: RecoSession | null = null;
  tagsM = new Map<string, RecoSongTag>();
  evM = new Map<string, RecoEvidence>();
  marksM = new Map<string, RecoEvidenceMark>();
  async addEvent(e: RecoEvent) { if (this.events.has(e.eventId)) return false; this.events.set(e.eventId, { ...e }); return true; }
  async pendingEvents(owner: string, limit = 200) { return [...this.events.values()].filter((e) => !e.synced && e.owner === owner).sort((a, b) => a.occurredAt - b.occurredAt).slice(0, limit); }
  async pendingCount(owner?: string) { return [...this.events.values()].filter((e) => !e.synced && (owner === undefined || e.owner === owner)).length; }
  async markSynced(ids: string[]) { for (const id of ids) { const e = this.events.get(id); if (e) e.synced = true; } }
  async prune(syncedBefore: number, anyBefore: number) { for (const [k, e] of this.events) if ((e.synced && e.occurredAt < syncedBefore) || e.occurredAt < anyBefore) this.events.delete(k); }
  async stat(owner: string, songId: string) { const s = this.statsM.get(k2(owner, songId)); return s ? { ...s } : null; }
  async putStat(s: RecoSongStat) { this.statsM.set(k2(s.owner, s.songId), { ...s }); }
  async stats(owner: string) { return [...this.statsM.values()].filter((s) => s.owner === owner).map((s) => ({ ...s })); }
  async playedSince(owner: string, since: number) { return [...this.statsM.values()].filter((s) => s.owner === owner && s.lastPlayedAt > since).map((s) => s.songId); }
  async taste(owner: string) { return [...this.tasteM.values()].filter((t) => t.owner === owner).map((t) => ({ ...t })); }
  async putTaste(rows: RecoTaste[]) { for (const t of rows) this.tasteM.set(k2(t.owner, t.feature, t.value), { ...t }); }
  async tasteSince(owner: string, since: number, limit = 2000) { return (await this.taste(owner)).filter((t) => t.updatedAt >= since).slice(0, limit); }
  async session() { return this.sess ? { ...this.sess } : null; }
  async putSession(s: RecoSession) { this.sess = { ...s }; }
  async tags(owner: string, tagKey = 'season') { return [...this.tagsM.values()].filter((t) => t.owner === owner && t.tagKey === tagKey).map((t) => ({ ...t })); }
  async putTag(t: RecoSongTag) { this.tagsM.set(k2(t.owner, t.songId, t.tagKey), { ...t }); }
  async dropTag(owner: string, songId: string, tagKey = 'season') { this.tagsM.delete(k2(owner, songId, tagKey)); }
  async pendingTags(owner: string) { return [...this.tagsM.values()].filter((t) => t.owner === owner && !t.synced).slice(0, 500).map((t) => ({ ...t })); }
  async markTagSynced(owner: string, songId: string, tagKey: string, updatedAt: number) { const t = this.tagsM.get(k2(owner, songId, tagKey)); if (t && t.updatedAt === updatedAt) t.synced = true; }
  async pruneClearedTags() { for (const [k, t] of this.tagsM) if (t.synced && t.value === '') this.tagsM.delete(k); }
  async adoptAnonymous(owner: string) {
    if (!owner) return;
    for (const e of this.events.values()) if (e.owner === '') e.owner = owner;
    for (const [k, s] of [...this.statsM]) if (s.owner === '') { if (!this.statsM.has(k2(owner, s.songId))) this.statsM.set(k2(owner, s.songId), { ...s, owner }); this.statsM.delete(k); }
    for (const [k, t] of [...this.tasteM]) if (t.owner === '') { if (!this.tasteM.has(k2(owner, t.feature, t.value))) this.tasteM.set(k2(owner, t.feature, t.value), { ...t, owner }); this.tasteM.delete(k); }
    for (const [k, t] of [...this.tagsM]) if (t.owner === '') { if (!this.tagsM.has(k2(owner, t.songId, t.tagKey))) this.tagsM.set(k2(owner, t.songId, t.tagKey), { ...t, owner, synced: false }); this.tagsM.delete(k); }
  }
  async forget(owner: string) {
    for (const [k, e] of this.events) if (e.owner === owner) this.events.delete(k);
    for (const m of [this.statsM, this.tasteM, this.tagsM, this.evM, this.marksM] as Map<string, { owner: string }>[]) for (const [k, v] of m) if (v.owner === owner) m.delete(k);
  }
  async evidenceSince(owner: string, sinceDay: string) { return [...this.evM.values()].filter((e) => e.owner === owner && e.day >= sinceDay).map((e) => ({ ...e })); }
  async putEvidence(rows: RecoEvidence[]) { for (const e of rows) this.evM.set(k2(e.owner, e.device, e.feature, e.day), { ...e }); }
  async pendingEvidence(owner: string, limit = 1000) { return [...this.evM.values()].filter((e) => e.owner === owner && e.device === '' && !e.synced).slice(0, limit).map((e) => ({ ...e })); }
  async markEvidenceSynced(owner: string, feature: string, day: string, updatedAt: number) { const e = this.evM.get(k2(owner, '', feature, day)); if (e && e.updatedAt === updatedAt) e.synced = true; }
  async addMark(m: RecoEvidenceMark) { const k = markKey(m); if (this.marksM.has(k)) return false; this.marksM.set(k, { ...m }); return true; }
  async marksInSession(owner: string, day: string, feature: string, sessionId: string, dir: number) {
    return [...this.marksM.values()].filter((m) => m.owner === owner && m.day === day && m.feature === feature && m.sessionId === sessionId && m.dir === dir).length;
  }
  async pruneEvidence(beforeDay: string, marksBeforeDay: string) {
    for (const [k, e] of this.evM) if (e.day < beforeDay) this.evM.delete(k);
    for (const [k, m] of this.marksM) if (m.day < marksBeforeDay) this.marksM.delete(k);
  }
}
export const markKey = (m: RecoEvidenceMark) => k2(m.owner, m.day, m.feature, m.sessionId, m.kind, m.songId);

// ---------------- 引擎（第 5 步）----------------

export interface RecoExplicit {
  isMore: (id: string) => boolean;
  isMoreArtist: (a: string) => boolean;
  followedMore: (id: string) => boolean;
  /** 我标了多听的歌的音乐人 */
  likedArtists: Set<string>;
  /** 管理员推荐的音乐人或单首歌（scripts/adminpicks boosts(歌, 音乐人)） */
  adminPick?: (id: string, artist: string) => boolean;
}
export const noExplicit = (): RecoExplicit => ({ isMore: () => false, isMoreArtist: () => false, followedMore: () => false, likedArtists: new Set() });

export interface RecoSnapshot {
  stats: Map<string, RecoSongStat>;
  /** 长期口味，键 "theme:xxx" / "artist:xxx" / "lang:zh"，值 −1～+1 */
  taste: Map<string, number>;
  /** 这一次的临时口味 */
  session: Map<string, number>;
  /** 自己标的节期用途（第 9 步） */
  seasons: Personal;
  loadedAt: number;
  /** 用户在「学到了什么」里删掉的特征（D-279）：推荐不用、也不再学 */
  ignored?: Set<string>;
}
export const emptySnapshot = (): RecoSnapshot => ({ stats: new Map(), taste: new Map(), session: new Map(), seasons: new Map(), loadedAt: 0, ignored: new Set() });

/** 「调整当前电台」选的（第 8 步）。mode：""按口味 / quiet / lead——D-312 起不在弹层里选，由电台路线带出（laneMode）；
 *  lang：""跟界面 / zh / en / both；era 年代（D-294）/ style 音乐风格（D-297）/ sound 声音（D-306）可多选（D-312），空 = 不限。
 *  themes 已不再生效（D-295），只为读旧存档留着 */
/**
 * 电台的音源 / 语言多选（D-327，同 iOS / 安卓 RadioFilter）：YouTube / 音频、中文 / 粤语 / 英文 / 韩文 / 日文（D-359 起按确切语言），选中的才放（硬条件），每组至少留一个。
 * 存在本机：没选过 = 按设置（界面语言 + 双语开关，音源全选；中文界面 = 中文 + 粤语 + 韩文 + 日文）；选过以后每次开电台都照上一次的。
 * 旧存档（没有 v: 2）里的「中文」当时包括粤语 / 韩文 / 日文，读的时候补上
 */
/** timed：只放带时间轴歌词的（D-463，页上叫「歌词」，D-465），按要放的那段录音算（scripts/reco.ts timedOk）；没有 = 关。
 *  theo：神学分门槛（D-465）9 / 8 / 7 / 6，0 = 不限；没评的哪档都放（D-476）；没有 = 默认 7。两项只在不是默认时才带，存档 / 上传格式同安卓 RadioFilter.toJson */
export interface RadioFilter { sources: string[]; langs: string[]; timed?: boolean; theo?: number }
export const RF_YT = 'youtube', RF_AUDIO = 'audio';
/** 神学分可选的门槛（页上胶囊顺序），0 = 不限；默认 7（原来写死的 RECO_MIN_THEOLOGY） */
export const RF_THEO_STEPS = [9, 8, 7, 6, 0];
export const RF_DEFAULT_THEO = 7;
export const radioFilterTheo = (f: RadioFilter) => f.theo ?? RF_DEFAULT_THEO;
/** 开 / 关「歌词」；换神学分门槛。默认值不带字段，比较 / 存档和旧格式一致 */
const rfNorm = (f: RadioFilter, timed: boolean, theo: number): RadioFilter => {
  const { timed: _t, theo: _h, ...rest } = f;
  return { ...rest, ...(timed ? { timed: true } : {}), ...(theo !== RF_DEFAULT_THEO ? { theo } : {}) };
};
export const radioFilterTimed = (f: RadioFilter, on = !f.timed) => rfNorm(f, on, radioFilterTheo(f));
export const radioFilterWithTheo = (f: RadioFilter, v: number) => rfNorm(f, !!f.timed, RF_THEO_STEPS.includes(v) ? v : RF_DEFAULT_THEO);
/**
 * 电台现在能从哪些歌里挑（D-463 / D-464 / D-468，同安卓 Player.radioCands）：base 是已过了不再听 / 屏蔽 / 节期 / 不放收藏的推荐池歌（不扣队列），exclude = 已在队列里的。
 * 「滚动歌词」开着、清单到了（timedOk 不是 null）先只留有时间轴的（硬条件，从不放宽，D-468），再按音源 / 语言 / 神学分筛、再分快慢
 * （D-464：原来先分快慢，中文慢歌够 30 首就把没标快慢的全去掉，英文歌大多没标，一起没了）。
 * 选的语言 / 音源不到 30 首就放宽语言音源（神学分门槛照旧是硬条件）；滚动歌词开着时不这样放宽（歌少就重复放，见 radioBatch），只有选的语言里一首有时间轴的都没有才放宽。
 * timedRelaxed 留着兼容，恒为 false
 */
export function radioCandidates(base: RecoSong[], f: RadioFilter, lane: string, tempoOf: (s: RecoSong) => string = (s) => s.tempo,
  timedOk: ((id: string) => boolean) | null = null, allows: (s: RecoSong) => boolean = (s) => radioFilterAllows(f, s), exclude: Set<string> = new Set()) {
  const timedOn = !!f.timed && !!timedOk;
  const all = base.filter((s) => radioTheoOk(f, s) && (!timedOn || timedOk!(s.id)));
  const theoBase = exclude.size ? all.filter((s) => !exclude.has(s.id)) : all;
  const byLang = Engine.inLane(theoBase.filter(allows), lane, tempoOf);
  const relaxed = timedOn ? all.length > 0 && !all.some(allows) : byLang.length < 30 && byLang.length < theoBase.length;
  const cands = relaxed ? Engine.inLane(theoBase, lane, tempoOf) : byLang;
  return { cands, relaxed, timedRelaxed: false };
}
/** 电视神学分键按一下换到下一档：7 → 8 → 9 → 不限 → 6 → 7（同安卓 TvKeys.nextTheo） */
export const nextTheo = (v: number) => (v === 7 ? 8 : v === 8 ? 9 : v === 9 ? 0 : v === 0 ? 6 : 7);
export const RF_LANGS = ['zh', 'yue', 'en', 'ko', 'ja'];
const RF_ZH_GROUP = ['zh', 'yue', 'ko', 'ja'];
export const radioFilterByPrefs = (both: boolean, songLang: string): RadioFilter => ({ sources: [RF_YT, RF_AUDIO], langs: both ? [...RF_LANGS] : songLang === 'en' ? ['en'] : [...RF_ZH_GROUP] });
export const radioFilterAllows = (f: RadioFilter, s: Pick<RecoSong, 'hasMp3' | 'hasYoutube' | 'lang' | 'theo' | 'rated'>) =>
  ((f.sources.includes(RF_YT) && s.hasYoutube) || (f.sources.includes(RF_AUDIO) && s.hasMp3)) && f.langs.includes(RF_LANGS.includes(s.lang) ? s.lang : 'zh') &&
  radioTheoOk(f, s);
/** 过了神学分门槛（D-465）：不限 = 都过；没评的哪档都过（D-476） */
export const radioTheoOk = (f: RadioFilter, s: Pick<RecoSong, 'theo' | 'rated'>) => theoOk(s, radioFilterTheo(f));
/** 点一下勾 / 取消；要取消一组里最后一个就不动 */
export const radioFilterToggle = (f: RadioFilter, k: 'sources' | 'langs', v: string): RadioFilter =>
  f[k].includes(v) ? (f[k].length > 1 ? { ...f, [k]: f[k].filter((x) => x !== v) } : f)
    : { ...f, [k]: k === 'langs' ? RF_LANGS.filter((x) => x === v || f.langs.includes(x)) : [...f[k], v] };
/** 读存的：每组都非空才算（null = 没选过，按设置） */
export function radioFilterOf(json: string | null): RadioFilter | null {
  try {
    const o = JSON.parse(json ?? 'null');
    let langs = intentList(o?.langs).filter((x) => RF_LANGS.includes(x));
    if (o?.v !== 2 && langs.includes('zh')) langs = [...new Set([...langs, ...RF_ZH_GROUP])];
    const f = { sources: intentList(o?.sources).filter((x) => x === RF_YT || x === RF_AUDIO), langs: RF_LANGS.filter((x) => langs.includes(x)) };
    return f.sources.length && f.langs.length ? rfNorm(f, o?.timed === true, RF_THEO_STEPS.includes(o?.theo) ? o.theo : RF_DEFAULT_THEO) : null;
  } catch { return null; }
}

/** lang：旧存档的语言，D-327 起改由 RadioFilter 管，不再生效 */
/** lean：神学光谱「偏保守 / 偏灵恩」多选（D-376 补 10），只选一边时多放这一边、几乎不放另一边；两个都选 = 不限 */
/** focus：歌词焦点 god / dialog / self 多选（D-429），同风格：对上 ×3、对不上 ×0.6，空 = 不限 */
export interface RecoIntent { mode: string; lang: string; themes: string[]; era: string[]; style: string[]; sound: string[]; lean?: string[]; form?: string[]; vera?: string[]; focus?: string[] }
/** 视频年份默认只选 2015 年后（D-436 补，JOSHUA）；没存过这项的旧存档也按默认 */
export const DEFAULT_VERA = ['v15'];
export const isDefaultVera = (v: string[] | undefined) => (v ?? DEFAULT_VERA).join() === DEFAULT_VERA.join();
export const defaultIntent = (): RecoIntent => ({ mode: '', lang: '', themes: [], era: [], style: [], sound: [], vera: [...DEFAULT_VERA] });
/** 弹层里有没有选东西（mode 由路线带出，不算） */
export const isDefaultIntent = (i: RecoIntent) => !i.era.length && !i.style.length && !i.sound.length && !(i.form ?? []).length && !(i.focus ?? []).length && isDefaultVera(i.vera);
export const intentJson = (i: RecoIntent) => JSON.stringify({ mode: i.mode, lang: i.lang, themes: [...i.themes].sort(), ...(i.era.length ? { era: [...i.era].sort() } : {}), ...(i.style.length ? { style: [...i.style].sort() } : {}), ...(i.sound.length ? { sound: [...i.sound].sort() } : {}), ...(i.lean?.length ? { lean: [...i.lean].sort() } : {}), ...(i.form?.length ? { form: [...i.form].sort() } : {}), ...(i.focus?.length ? { focus: [...i.focus].sort() } : {}) , vera: [...(i.vera ?? DEFAULT_VERA)].sort() }); // vera 一直写：全取消（空）和没存过（= 默认）要分得开
/** 旧存档里 era / style / sound 是单个字符串，照样读成一项 */
export const intentList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' && v ? [v] : []);
export const normIntent = (o: Partial<Record<keyof RecoIntent, unknown>> | null | undefined): RecoIntent => {
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return { mode: str(o?.mode), lang: str(o?.lang), themes: intentList(o?.themes), era: intentList(o?.era), style: intentList(o?.style), sound: intentList(o?.sound), ...lean(o?.lean), ...form(o?.form), ...focus(o?.focus), ...vera(o?.vera) };
};
/** 光谱选了才带（没选的旧存档、iOS / 安卓存的照旧相等） */
const lean = (v: unknown): { lean?: string[] } => { const l = intentList(v).filter((x) => x === 'cha' || x === 'mid' || x === 'con' || x === 'none'); return l.length ? { lean: l } : {}; };
/** 光谱四格（D-458，同安卓 / iOS leanBoost）：cha / mid / con / none（没标），可多选，空 = 不限。选中 ×3、没选 ×0.3；只选偏灵恩、偏保守其中一边时另一边 ×0.03 */
export const leanBoost = (songLean: string | undefined, sel: string[]) => {
  if (!sel.length) return 1;
  const band = songLean || 'none';
  if (sel.includes(band)) return 3;
  const other = band === 'cha' ? 'con' : band === 'con' ? 'cha' : '';
  return other && sel.includes(other) ? 0.03 : 0.3;
};
/** 视频类型（D-383）选了才带，同光谱 */
const form = (v: unknown): { form?: string[] } => { const l = intentList(v).filter((x) => x === 'lyric' || x === 'live' || x === 'mv' || x === 'still' || x === 'chord'); return l.length ? { form: l } : {}; };
/** 歌词焦点（D-429）选了才带，同光谱 */
const focus = (v: unknown): { focus?: string[] } => { const l = intentList(v).filter((x) => x === 'god' || x === 'dialog' || x === 'self'); return l.length ? { focus: l } : {}; };
/** 视频上传年份（D-436）选了才带，同光谱 */
const vera = (v: unknown): { vera: string[] } => (v === undefined ? { vera: [...DEFAULT_VERA] } : { vera: intentList(v).filter((x) => x === 'v15' || x === 'v10' || x === 'v09') });
export function intentOf(json: string | null | undefined): RecoIntent {
  try { return normIntent(JSON.parse(json || '{}')); }
  catch { return defaultIntent(); }
}
export const QUIET_SCENES = new Set(['prayer', 'worship', 'confession', 'response']);
export const LEAD_SCENES = new Set(['opening', 'praise', 'worship', 'response', 'sending', 'commitment']);

/** 能给定种子的随机数（测试、「同一天同一批」用）：mulberry32，返回 [0,1) */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export type Rnd = () => number;

export const HOUR = 3_600_000, DAY = 24 * HOUR;
/** 约 15% 的位置留给没听过的歌，不看口味（D-260 ④） */
export const EXPLORE = 0.15;
/** 电台路线（D-274 / D-312）：慢歌（默认）/ 平衡 / 快歌 */
export const SLOW = 's', BALANCED = 'm', FAST = 'f';
export const LANES = [SLOW, BALANCED, FAST];
/** 路线带出的场合倾向：慢歌 = 安静、平衡 = 预备带敬拜（D-312，原「聆听方式」并进路线） */
export const laneMode = (lane: string) => (lane === SLOW ? 'quiet' : lane === BALANCED ? 'lead' : '');

export const Engine = {
  /** 管理员推荐的音乐人 ×ADMIN_PICK_BOOST（JOSHUA 2026-10-22） */
  pickBoost(s: Pick<RecoSong, 'id' | 'artist'>, e: RecoExplicit) { return e.adminPick?.(s.id, s.artist) ? ADMIN_PICK_BOOST : 1; },
  /** 显式偏好的倍数（D-255，取最大）——随机播放也用它 */
  explicit(s: Pick<RecoSong, 'id' | 'artist'>, e: RecoExplicit) {
    if (e.isMore(s.id)) return 4;
    if (e.isMoreArtist(s.artist) || e.followedMore(s.id)) return 2;
    if (s.artist && e.likedArtists.has(s.artist)) return 1.5;
    return 1;
  },
  /** 特征键，和口味表的键一致。不含快慢（D-274） */
  features(s: RecoSong) {
    const f = s.themes.map((x) => `theme:${x}`);
    if (s.artist) f.push(`artist:${s.artist}`);
    if (s.lang) f.push(`lang:${s.lang}`);
    // 风格、声音（D-306）进口味：听得多的风格 / 声音以后多放（「训练我的音乐」）
    for (const x of s.styles ?? []) if (x) f.push(`style:${x}`); // 多个风格各一个特征（D-319）
    if (s.sound) f.push(`sound:${s.sound}`);
    return f;
  },
  /** 电台路线（D-274）：慢 / 快硬切分，这条路线的歌不够 30 首才加上没标快慢的；平衡（D-312）不分快慢 */
  inLane(cands: RecoSong[], lane: string, tempoOf: (s: RecoSong) => string = (s) => s.tempo) {
    if (lane === BALANCED) return cands;
    const hit = cands.filter((s) => tempoOf(s) === lane);
    return hit.length >= 30 ? hit : [...hit, ...cands.filter((s) => !tempoOf(s))];
  },
  tasteMatch(s: RecoSong, snap: RecoSnapshot) {
    if (!snap.taste.size && !snap.session.size) return 0;
    let sum = 0, n = 0;
    for (const k of Engine.features(s)) { const w = (snap.taste.get(k) ?? 0) + (snap.session.get(k) ?? 0); if (w) { sum += w; n++; } }
    return n ? Math.min(1, Math.max(-1, sum / n)) : 0;
  },
  /** 刚放过的隔一阵再放：2 小时内 ×0.05，一天内 ×0.3，三天内 ×0.7；多听的不冷却 */
  cooldown(stat: RecoSongStat | undefined, more: boolean, now: number) {
    const last = stat?.lastPlayedAt ?? 0;
    if (more || last <= 0) return 1;
    const ago = now - last;
    return ago < 2 * HOUR ? 0.05 : ago < DAY ? 0.3 : ago < 3 * DAY ? 0.7 : 1;
  },
  /** 推荐里被主动跳过：每次 ×0.6；最后一次跳过超过 30 天，扣分减半 */
  skipPenalty(stat: RecoSongStat | undefined, now: number) {
    if (!stat?.recoSkips) return 1;
    const p = Math.max(SKIP_FLOOR, 0.6 ** stat.recoSkips); // 下限 0.1（SPEC §2，防无限累乘）
    return now - stat.lastRecoSkipAt > 30 * DAY ? Math.sqrt(p) : p;
  },
  // 平台发布后 30 天内 +20%；31–90 天线性递减，未知 / 无效 / 未来日期无加权。
  freshness(date: string | undefined, now: number) {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return 1;
    const t = Date.parse(date + 'T00:00:00Z');
    if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== date) return 1;
    const age = (now - t) / DAY;
    return age < 0 || age >= SOURCE_END_DAYS ? 1 : 1 + SOURCE_BONUS * Math.min(1, (SOURCE_END_DAYS - age) / (SOURCE_END_DAYS - SOURCE_FULL_DAYS));
  },
  score(s: RecoSong, e: RecoExplicit, snap: RecoSnapshot, now: number) {
    const st = snap.stats.get(s.id);
    const done = (st?.completes ?? 0) > 0 && (st?.recoSkips ?? 0) === 0 ? 1.2 : 1;
    return Engine.explicit(s, e) * Math.exp(1.5 * Engine.tasteMatch(s, snap)) * Engine.cooldown(st, e.isMore(s.id), now) * Engine.skipPenalty(st, now) * done * Engine.freshness(s.sourcePublished, now) * Engine.pickBoost(s, e);
  },
  /** 「调整电台」的倍数：都是软条件 */
  intentBoost(s: RecoSong, i: RecoIntent) {
    if (isDefaultIntent(i) && !i.mode && !(i.vera ?? DEFAULT_VERA).length) return 1;
    let b = 1;
    if (i.mode === 'quiet') {
      if (s.scenes.some((x) => QUIET_SCENES.has(x))) b *= 2;
      if (s.tempo === 's') b *= 2; else if (s.tempo === 'f') b *= 0.5; // D-304：安静也偏慢歌，没标节奏的不动
    }
    if (i.mode === 'lead') b *= s.scenes.some((x) => LEAD_SCENES.has(x)) ? 2.5 : 0.5;
    // 年代 / 风格（D-297）：软条件，对上选中的任一项 ×3，对不上 ×0.6；没标的歌当对不上。可多选（D-312）；歌的风格也多个，有交集就算对上（D-319）
    const hit = (v: (string | undefined)[], sel: string[]) => (!sel.length ? 1 : v.some((x) => x && sel.includes(x)) ? 3 : 0.6);
    b *= hit([s.era], i.era) * hit(s.styles ?? [], i.style) * hit([s.sound], i.sound); // 声音（D-306）同风格
    if (i.form?.length) b *= hit(s.forms ?? [], i.form); // 视频类型（D-383）同风格：没人标过的当对不上
    if (i.focus?.length) b *= hit([s.focus], i.focus); // 歌词焦点（D-429）同风格：没标的当对不上
    const vs = i.vera ?? DEFAULT_VERA;
    if (vs.length && s.vera) b *= hit([s.vera], vs); // 视频上传年份（D-436）同年代；没视频（只有音频）的不管
    // 光谱选项已移除；旧存档的选择不再影响推荐。
    return b;
  },
  /** 按权重抽样排顺序（Efraimidis–Spirakis：key = −ln(u) / w，越小越靠前） */
  weightedOrder<T>(items: T[], weight: (x: T) => number, rnd: Rnd = Math.random): T[] {
    return items.map((x) => ({ x, k: -Math.log(Math.max(rnd(), 1e-9)) / Math.max(weight(x), 1e-6) })).sort((a, b) => a.k - b.k).map((p) => p.x);
  },
  /** 挑 n 首：多听的排最前；每个位置约 15% 从没听过的歌里抽（探索），其余按 score 加权抽 */
  /** explored 收集探索位抽到的（「为什么放这首」要说「为你探索一首新作品」，D-279） */
  pick(cands: RecoSong[], n: number, e: RecoExplicit, snap: RecoSnapshot, now: number, rnd: Rnd = Math.random, intent: RecoIntent = defaultIntent(), explored?: Set<string>): RecoSong[] {
    if (!cands.length || n <= 0) return [];
    const ranked = Engine.weightedOrder(cands, (s) => Engine.score(s, e, snap, now) * Engine.intentBoost(s, intent), rnd);
    const fresh = Engine.weightedOrder(cands.filter((s) => !(snap.stats.get(s.id)?.plays) && !e.isMore(s.id)), (s) => Engine.intentBoost(s, intent) * Engine.freshness(s.sourcePublished, now) * Engine.pickBoost(s, e), rnd);
    const out: RecoSong[] = [], seen = new Set<string>();
    const add = (s: RecoSong) => { if (!seen.has(s.id)) { seen.add(s.id); out.push(s); } };
    for (const s of Engine.weightedOrder(cands.filter((s) => e.isMore(s.id) && Engine.intentBoost(s, intent) >= 1), (s) => Engine.score(s, e, snap, now), rnd)) if (out.length < n) add(s);
    let ri = 0, fi = 0;
    while (out.length < n && (ri < ranked.length || fi < fresh.length)) {
      const ex = fi < fresh.length && (ri >= ranked.length || rnd() < EXPLORE);
      if (ex) { const f = fresh[fi++]; if (!seen.has(f.id)) explored?.add(f.id); add(f); } else add(ranked[ri++]);
    }
    return out;
  },
  async snapshot(store: RecoStore, owner: string, now = Date.now()): Promise<RecoSnapshot> {
    const stats = new Map((await store.stats(owner)).map((s) => [s.songId, s] as const));
    const rows = await store.taste(owner);
    const ignored = new Set(rows.filter((t) => t.ignored).map((t) => `${t.feature}:${t.value}`));
    const taste = new Map(rows.filter((t) => !t.ignored).map((t) => [`${t.feature}:${t.value}`, Profile.decayed(t, now)] as const));
    const session = Profile.parse((await store.session())?.weights);
    for (const k of ignored) session.delete(k);
    const seasons: Personal = new Map();
    for (const t of await store.tags(owner)) if (t.value) seasons.set(t.songId, parseTag(t.value));
    return { stats, taste, session, seasons, loadedAt: now, ignored };
  },
};

// ---------------- 重排（第 6 步）----------------

export const Reranker = {
  WINDOW: 10, MAX_ARTIST: 2, LOOKAHEAD: 200,
  /** 连着 10 首里同一位音乐人最多 2 首；同一首作品 10 首内不重复。歌不够时逐级放宽，不让电台断 */
  rerank(ranked: RecoSong[], n: number, history: RecoSong[] = []): RecoSong[] {
    const left = [...ranked], seq = history.slice(-Reranker.WINDOW), out: RecoSong[] = [];
    while (out.length < n && left.length) {
      const recent = seq.slice(-(Reranker.WINDOW - 1)), prevWork = seq[seq.length - 1]?.workKey;
      const artistOk = (s: RecoSong) => !s.artist || recent.filter((x) => x.artist === s.artist).length < Reranker.MAX_ARTIST;
      const workOk = (s: RecoSong) => !s.workKey || !recent.some((x) => x.workKey === s.workKey);
      const head = left.slice(0, Reranker.LOOKAHEAD);
      let i = head.findIndex((s) => artistOk(s) && workOk(s));
      if (i < 0) i = head.findIndex(workOk);
      if (i < 0) i = head.findIndex((s) => !s.workKey || s.workKey !== prevWork);
      if (i < 0) i = 0;
      const [s] = left.splice(i, 1);
      out.push(s); seq.push(s);
    }
    return out;
  },
  /**
   * 挑一批电台歌：引擎按分数排一份比要的多几倍的候选，再重排成 n 首。
   * 打乱（D-464，同安卓 RecoReranker.radio）：分数差距大时加权抽样几乎每次同一个顺序、多听的又固定排最前；
   * 所以排在前面的 2n 首（选哪些歌照分数）整个洗牌，再按音乐人 / 作品间隔重排
   */
  radio(cands: RecoSong[], n: number, e: RecoExplicit, snap: RecoSnapshot, now: number, history: RecoSong[] = [], intent: RecoIntent = defaultIntent(), rnd: Rnd = Math.random, explored?: Set<string>) {
    const picked = Engine.pick(cands, n * 4, e, snap, now, rnd, intent, explored), head = picked.slice(0, n * 2);
    for (let i = head.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [head[i], head[j]] = [head[j], head[i]]; }
    return Reranker.rerank([...head, ...picked.slice(n * 2)], n, history);
  },
};

// ---------------- 口味（第 7 步）----------------

/** [长期, 会话, sticky] */
export const SIGNALS = {
  COMPLETE: [0.04, 0.15, false], REPLAY: [0.15, 0.2, false], MORE: [0.3, 0.3, false], FAVORITE: [0.3, 0.2, true],
  ADD_TO_PLAYLIST: [0.2, 0.15, false], NOT_INTERESTED: [-0.35, -0.5, true], SKIP: [0, -0.25, false], EARLY_SKIP: [0, -0.5, false],
  // 解释弹层的三个动作（D-279）：只改指定特征，由 reco-rules.ts feedback() 算，这里只登记数字
  BOOST_FEATURE: [0.2, 0, false], DOWNWEIGHT_FEATURE: [-0.2, 0, false], NOT_NOW: [0, -0.3, false],
} as const;
export type RecoSignal = keyof typeof SIGNALS;

export const Profile = {
  HALF_LIFE: 14 * DAY,
  nudge: (w: number, d: number) => (d === 0 ? w : Math.min(1, Math.max(-1, w + d * (1 - w * Math.sign(d))))),
  decayed: (t: RecoTaste, now: number) => (t.sticky || t.pinned || now <= t.updatedAt ? t.weight : t.weight * 0.5 ** ((now - t.updatedAt) / Profile.HALF_LIFE)),
  applyLong(old: Map<string, RecoTaste>, owner: string, features: string[], s: RecoSignal, now: number): RecoTaste[] {
    const [long, , sticky] = SIGNALS[s];
    if (!long) return [];
    return [...new Set(features)].map((k) => {
      const at = k.indexOf(':'), o = old.get(k);
      return { ...o, owner, feature: k.slice(0, at), value: k.slice(at + 1), weight: Profile.nudge(o ? Profile.decayed(o, now) : 0, long),
        evidence: (o?.evidence ?? 0) + 1, updatedAt: now, sticky: (o?.sticky ?? false) || sticky };
    });
  },
  applySession(w: Map<string, number>, features: string[], s: RecoSignal) {
    const d = SIGNALS[s][1];
    if (!d) return w;
    const m = new Map(w);
    for (const k of new Set(features)) m.set(k, Profile.nudge(m.get(k) ?? 0, d));
    for (const [k, v] of m) if (Math.abs(v) < 0.01) m.delete(k);
    return m;
  },
  parse(json: string | null | undefined) {
    try { const o = JSON.parse(json || '{}'); return new Map(Object.entries(o).filter(([, v]) => typeof v === 'number') as [string, number][]); } catch { return new Map<string, number>(); }
  },
  dump: (m: Map<string, number>) => JSON.stringify(Object.fromEntries([...m].sort(([a], [b]) => (a < b ? -1 : 1)))),
  /** 记一个信号：长期、会话各改各的；用户删掉的特征（ignored）不再学。ev 给了就同时记证据（D-279 三档） */
  async learn(store: RecoStore, owner: string, features0: string[], s: RecoSignal, now = Date.now(), ev?: { song: string; session: string }) {
    const old = new Map<string, RecoTaste>((await store.taste(owner)).map((t) => [`${t.feature}:${t.value}`, t]));
    const features = features0.filter((k) => !old.get(k)?.ignored);
    if (!features.length) return;
    if (SIGNALS[s][0]) await store.putTaste(Profile.applyLong(old, owner, features, s, now));
    if (ev) await Learned.record(store, owner, ev.session, ev.song, features, s, now);
    const sess = SIGNALS[s][1] ? await store.session() : null;
    if (sess) await store.putSession({ ...sess, weights: Profile.dump(Profile.applySession(Profile.parse(sess.weights), features, s)), updatedAt: now });
  },
};

// ---------------- 播放事件（第 3–4 步）----------------

/** 这次换歌是谁做的：换歌前打记号，结算上一首时取走（5 秒内有效）。只有 IN_APP / MEDIA_SESSION（锁屏 / 耳机）算主动跳过 */
export const SkipIntent = {
  origin: '', at: 0,
  mark(o: string, now = Date.now()) { this.origin = o; this.at = now; },
  /** 锁屏 / 耳机：App 自己 2 秒内刚打过记号就不盖 */
  markExternal(o: string, now = Date.now()) { if (now - this.at > 2000) this.mark(o, now); },
  take(now = Date.now()) { const o = this.origin && now - this.at <= 5000 ? this.origin : null; this.origin = ''; return o; },
  USER: new Set(['IN_APP', 'MEDIA_SESSION']),
};

export interface TrackerDeps {
  store: RecoStore;
  owner: () => string;
  songInfo: (id: string) => { work: string; artist: string };
  now?: () => number;
  skipOrigin?: (t: number) => string | null;
  features?: (id: string) => string[];
  onSignal?: (s: RecoSignal) => void;
  log?: (msg: string) => void;
}

/** 由播放器的进度事件喂进来（tick）。只算真的在放的秒数：进度往前走、且不比真实时间快。调用方要按顺序一个个 await */
export class Tracker {
  private cur: string | null = null; private started = false; private surface = ''; private source = '';
  private lastPos = 0; private lastDur = 0; private lastTickAt = 0; private lastPlaying = false;
  private unflushedMs = 0; private lastActive = 0; private lastFinished: string | null = null;
  private pendingReason = ''; private playSec = 0;
  sessionId = '';
  private d: TrackerDeps;
  constructor(d: TrackerDeps) { this.d = d; }
  private now() { return this.d.now ? this.d.now() : Date.now(); }

  /** 换歌前调：AUTO = 自然放完接下一首 */
  transition(reason: string) { this.pendingReason = reason; }

  async tick(id: string | null, playing: boolean, posMs: number, durMs: number, sourceType: string, from: string) {
    const t = this.now();
    if (id && id === this.cur && this.started && posMs + 5000 < this.lastPos && this.lastDur > 0 && this.lastPos >= this.lastDur - 5000) {
      await this.finish(t, true); this.begin(id, t, sourceType, from);
    }
    if (id !== this.cur) {
      if (this.cur) await this.finish(t);
      if (id) this.begin(id, t, sourceType, from);
    }
    if (!id) { this.lastTickAt = t; return; }
    if (playing && !this.started) await this.start(id, t);
    if (playing || this.lastPlaying) {
      const dWall = t - this.lastTickAt, dPos = posMs - this.lastPos;
      if (this.lastTickAt > 0 && dPos >= 1 && dPos <= dWall + 1500) this.unflushedMs += dPos;
      this.lastActive = t;
    }
    if (this.unflushedMs >= 30_000 || (!playing && this.unflushedMs > 0)) await this.flush(t);
    this.lastPos = posMs; if (durMs > 0) this.lastDur = durMs;
    this.lastTickAt = t; this.lastPlaying = playing;
  }

  async flushNow() { if (this.unflushedMs > 0) await this.flush(this.now()); }

  private begin(id: string, t: number, sourceType: string, from: string) {
    this.cur = id; this.started = false; this.source = sourceType; this.surface = from; this.playSec = 0;
    this.pendingReason = '';
    this.lastPos = 0; this.lastDur = 0; this.unflushedMs = 0; this.lastTickAt = 0; this.lastPlaying = false;
    if (!this.sessionId || t - this.lastActive > 30 * 60_000) { this.sessionId = uuid(); this.lastFinished = null; }
  }

  private async start(id: string, t: number) {
    this.started = true;
    const o = this.d.owner(), replay = id === this.lastFinished;
    await this.event(replay ? 'REPLAY' : 'PLAY_START', id, t);
    if (replay) await this.learn(id, 'REPLAY', t);
    const s = (await this.d.store.stat(o, id)) ?? newStat(o, id);
    await this.d.store.putStat({ ...s, plays: s.plays + 1, lastPlayedAt: t });
    if ((await this.d.store.session())?.sessionId !== this.sessionId) await this.d.store.putSession(newSession(this.sessionId, t));
  }

  private async finish(t: number, completed = false) {
    const id = this.cur;
    if (!id) return;
    if (this.unflushedMs > 0) await this.flush(t);
    const origin = this.d.skipOrigin ? this.d.skipOrigin(t) : SkipIntent.take(t);
    if (this.started) {
      const done = completed || origin === 'VIDEO_ENDED' || (origin === null && this.pendingReason === 'AUTO') || (this.lastDur > 0 && this.lastPos >= this.lastDur - 5000);
      const userSkip = !done && origin !== null && SkipIntent.USER.has(origin);
      await this.event(done ? 'PLAY_COMPLETE' : userSkip ? 'USER_SKIP' : 'PLAY_END', id, t, done ? '' : origin ?? (this.pendingReason || 'UNKNOWN'));
      const o = this.d.owner(), st = await this.d.store.stat(o, id);
      if (st) {
        if (done) await this.d.store.putStat({ ...st, completes: st.completes + 1 });
        else if (userSkip && this.surface) await this.d.store.putStat({ ...st, recoSkips: st.recoSkips + 1, lastRecoSkipAt: t });
      }
      if (done) await this.learn(id, 'COMPLETE', t);
      else if (userSkip && this.surface) await this.learn(id, this.lastPos < 30_000 ? 'EARLY_SKIP' : 'SKIP', t);
      this.lastFinished = id;
    }
    this.cur = null; this.started = false; this.pendingReason = '';
  }

  private async learn(id: string, s: RecoSignal, t: number) {
    await Profile.learn(this.d.store, this.d.owner(), this.d.features?.(id) ?? [], s, t, { song: id, session: this.sessionId });
    this.d.onSignal?.(s);
  }

  private async flush(t: number) {
    const id = this.cur;
    if (!id) return;
    const sec = Math.floor(this.unflushedMs / 1000);
    if (sec <= 0) return;
    this.unflushedMs -= sec * 1000;
    const crossed = this.playSec < 30 && this.playSec + sec >= 30;
    this.playSec += sec;
    await this.event('LISTEN_PROGRESS', id, t, crossed ? `${sec};play` : `${sec}`);
    const o = this.d.owner(), s = (await this.d.store.stat(o, id)) ?? newStat(o, id);
    await this.d.store.putStat({ ...s, listenSec: s.listenSec + sec });
  }

  private async event(type: string, id: string, t: number, reason = '') {
    const info = this.d.songInfo(id);
    this.d.log?.(`${type} ${id} ${reason || '-'} ${this.surface}`);
    await this.d.store.addEvent(newEvent({ owner: this.d.owner(), sessionId: this.sessionId, type, songId: id, workKey: info.work, artist: info.artist,
      surface: this.surface, sourceType: this.source, positionMs: this.lastPos, durationMs: this.lastDur, reason, occurredAt: t }));
  }
}

// ---------------- 上报 / 拉回（第 10–11 步，同一批 RPC）----------------

export type RpcCall = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

export const Sync = {
  BATCH: 200, MAX_BATCHES: 20, TASTE_BATCH: 1000,
  /** 事件里的「哪一天」按用户所在时区（听歌统计按天汇总） */
  localDay(ms: number, timeZone?: string) {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  },
  eventsJson: (events: RecoEvent[], timeZone?: string) => events.map((e) => ({
    id: e.eventId, type: e.type, song: e.songId, surface: e.surface, reason: e.reason, session: e.sessionId, at: e.occurredAt, day: Sync.localDay(e.occurredAt, timeZone),
  })),
  /** 报到没剩为止，再同步口味和节期票；网络 / 服务器错误抛出去。返回这次的口味游标 */
  async run(store: RecoStore, owner: string, call: RpcCall, opts: { timeZone?: string; tasteSince?: number; now?: number; device?: string } = {}) {
    const tasteSince = opts.tasteSince ?? 0, now = opts.now ?? Date.now();
    if (!owner) return tasteSince;
    for (let i = 0; i < Sync.MAX_BATCHES; i++) {
      const b = await store.pendingEvents(owner, Sync.BATCH);
      if (!b.length) break;
      await call('tovcore_reco_ingest', { p_events: Sync.eventsJson(b, opts.timeZone) });
      await store.markSynced(b.map((e) => e.eventId));
      if (b.length < Sync.BATCH) break;
    }
    const tags = await store.pendingTags(owner);
    if (tags.length) {
      await call('tovcore_season_vote', { p_votes: tags.map((t) => ({ song: t.songId, value: t.value })) });
      for (const t of tags) await store.markTagSynced(owner, t.songId, t.tagKey, t.updatedAt);
      await store.pruneClearedTags();
    }
    let since = tasteSince;
    for (;;) {
      const rows = await store.tasteSince(owner, since, Sync.TASTE_BATCH);
      if (!rows.length) break;
      await call('tovcore_reco_taste_put', { p_rows: rows.map((t) => ({ f: t.feature, v: t.value, w: t.weight, n: t.evidence, t: t.updatedAt, s: t.sticky,
        tier: t.tier || 'OBSERVE', pin: !!t.pinned, ign: !!t.ignored })) });
      if (rows.length < Sync.TASTE_BATCH) break;
      const last = Math.max(...rows.map((r) => r.updatedAt));
      if (last === since || last >= now) break;
      since = last;
    }
    // 证据日汇总（D-279）：这台浏览器的，整行上传（当天累计）
    if (opts.device) for (;;) {
      const ev = await store.pendingEvidence(owner, Sync.TASTE_BATCH);
      if (!ev.length) break;
      await call('tovcore_reco_evidence_put', { p_device: opts.device, p_rules: RULES_VERSION, p_rows: ev.map((e) => ({ k: e.feature, d: e.day, p: e.pos, pn: e.posN, ps: e.posStrong, pss: e.posSessions,
        n: e.neg, nn: e.negN, ns: e.negStrong, nss: e.negSessions, t: e.updatedAt })) });
      for (const e of ev) await store.markEvidenceSynced(owner, e.feature, e.day, e.updatedAt);
      if (ev.length < Sync.TASTE_BATCH) break;
    }
    const o = await call('tovcore_reco_pull', { p_since: 0 });
    if (o && typeof o === 'object') await Sync.merge(store, owner, o as Record<string, unknown>, opts.device ?? '');
    await Learned.refresh(store, owner, now, opts.timeZone);
    await store.prune(now - 30 * DAY, now - 90 * DAY);
    return now;
  },
  /** 口味按特征「谁改得晚谁赢」；节期票本机还没报上去的以本机为准，报过的以库里为准。返回本机有没有变 */
  async merge(store: RecoStore, owner: string, o: Record<string, unknown>, device = '') {
    let changed = false;
    const local = new Map((await store.taste(owner)).map((t) => [`${t.feature}:${t.value}`, t] as const));
    const newer: RecoTaste[] = [];
    for (const r of (Array.isArray(o.taste) ? o.taste : []) as Record<string, unknown>[]) {
      const f = String(r.f ?? ''), v = String(r.v ?? ''), t = Number(r.t) || 0;
      if (!f || !v || (local.get(`${f}:${v}`)?.updatedAt ?? -1) >= t) continue;
      newer.push({ owner, feature: f, value: v, weight: Math.min(1, Math.max(-1, Number(r.w) || 0)), evidence: Number(r.n) || 0, updatedAt: t, sticky: r.s === true,
        tier: String(r.tier || 'OBSERVE'), pinned: r.pin === true, ignored: r.ign === true });
    }
    if (newer.length) { await store.putTaste(newer); changed = true; }
    // 别的设备的证据（本机那份跳过），按 设备 × 特征 × 天 整行替换
    const ev: RecoEvidence[] = [];
    for (const r of (Array.isArray(o.evidence) ? o.evidence : []) as Record<string, unknown>[]) {
      const dev = String(r.dev ?? ''), k = String(r.k ?? ''), d = String(r.d ?? '');
      if (!dev || dev === device || !k || !d) continue;
      ev.push({ owner, device: `d:${dev}`, feature: k, day: d, pos: Number(r.p) || 0, posN: Number(r.pn) || 0, posStrong: Number(r.ps) || 0, posSessions: Number(r.pss) || 0,
        neg: Number(r.n) || 0, negN: Number(r.nn) || 0, negStrong: Number(r.ns) || 0, negSessions: Number(r.nss) || 0, updatedAt: Number(r.t) || 0, synced: true });
    }
    if (ev.length) { await store.putEvidence(ev); changed = true; }
    if (!Array.isArray(o.votes)) return changed;
    const votes = new Map<string, Record<string, unknown>>();
    for (const v of o.votes as Record<string, unknown>[]) if (typeof v.song === 'string' && v.song) votes.set(v.song, v);
    const tags = new Map((await store.tags(owner)).map((t) => [t.songId, t] as const));
    for (const [song, v] of votes) {
      const mine = tags.get(song), value = String(v.value ?? '');
      if (!mine || (mine.synced && mine.value !== value)) { await store.putTag({ owner, songId: song, tagKey: 'season', value, updatedAt: Number(v.t) || 0, synced: true }); changed = true; }
    }
    for (const t of tags.values()) if (t.synced && t.value && !votes.has(t.songId)) { await store.dropTag(owner, t.songId); changed = true; }
    return changed;
  },
};

// ---------------- 我的电台学到了什么（D-279 SPEC §5，同安卓 data/RecoLearned.kt）----------------

const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);

export interface LearnedItem { key: string; weight: number; tier: string; pinned: boolean; ignored: boolean }
/** 管多大：0 较小 / 1 中等 / 2 较大 */
export const influence = (w: number) => (Math.abs(w) >= 0.6 ? 2 : Math.abs(w) >= FORMED_MIN_ABS ? 1 : 0);

export const Learned = {
  /** 一个行为记成特征证据（按天汇总；同一首歌、同一场里同一种行为只算一次）。kind 不在证据表里的（多听、不再推荐、不适合现在）不记 */
  async record(store: RecoStore, owner: string, sessionId: string, songId: string, features: string[], kind: string, now = Date.now(), timeZone?: string) {
    const score = EVIDENCE[kind];
    if (score == null) return;
    const dir = score > 0 ? 1 : -1, d = Sync.localDay(now, timeZone), strong = STRONG.has(kind) ? 1 : 0;
    const ignored = new Set((await store.taste(owner)).filter((t) => t.ignored).map((t) => `${t.feature}:${t.value}`));
    const have = new Map((await store.evidenceSince(owner, d)).filter((e) => e.device === '' && e.day === d).map((e) => [e.feature, e] as const));
    const out: RecoEvidence[] = [];
    for (const f of new Set(features)) {
      if (ignored.has(f)) continue;
      const newSession = (await store.marksInSession(owner, d, f, sessionId, dir)) === 0 ? 1 : 0;
      if (!(await store.addMark({ owner, day: d, feature: f, sessionId, kind, songId, dir }))) continue; // 这一场这首歌已经算过
      const e = have.get(f) ?? { owner, device: '', feature: f, day: d, pos: 0, posN: 0, posStrong: 0, posSessions: 0, neg: 0, negN: 0, negStrong: 0, negSessions: 0, updatedAt: 0, synced: false };
      out.push(dir > 0 ? { ...e, pos: e.pos + score, posN: e.posN + 1, posStrong: e.posStrong + strong, posSessions: e.posSessions + newSession, updatedAt: now, synced: false }
        : { ...e, neg: e.neg - score, negN: e.negN + 1, negStrong: e.negStrong + strong, negSessions: e.negSessions + newSession, updatedAt: now, synced: false });
    }
    if (out.length) await store.putEvidence(out);
  },
  /** 最近 28 天的证据，按特征 → 按天（各设备加起来） */
  async evidenceByFeature(store: RecoStore, owner: string, now: number, timeZone?: string) {
    const today = Sync.localDay(now, timeZone);
    const byF = new Map<string, Map<string, EvidenceDay>>();
    for (const e of await store.evidenceSince(owner, addDays(today, -WINDOW_DAYS))) {
      const m = byF.get(e.feature) ?? byF.set(e.feature, new Map()).get(e.feature)!;
      const x = m.get(e.day) ?? { age: dayDiff(e.day, today), pos: 0, posN: 0, posStrong: 0, posSessions: 0, neg: 0, negN: 0, negStrong: 0, negSessions: 0 };
      m.set(e.day, { ...x, pos: x.pos + e.pos, posN: x.posN + e.posN, posStrong: x.posStrong + e.posStrong, posSessions: x.posSessions + e.posSessions,
        neg: x.neg + e.neg, negN: x.negN + e.negN, negStrong: x.negStrong + e.negStrong, negSessions: x.negSessions + e.negSessions });
    }
    return new Map<string, EvidenceDay[]>([...byF].map(([f, m]) => [f, [...m.values()]]));
  },
  /** 重算三档，只改变了的行；不动 updatedAt（档位是算出来的，不算用户改动） */
  async refresh(store: RecoStore, owner: string, now = Date.now(), timeZone?: string) {
    const ev = await Learned.evidenceByFeature(store, owner, now, timeZone);
    const changed = (await store.taste(owner)).filter((t) => !t.ignored).flatMap((t) => {
      const k = `${t.feature}:${t.value}`, nt = tierOf(Profile.decayed(t, now), t.tier ?? 'OBSERVE', !!t.pinned, ev.get(k) ?? []).tier;
      return nt !== (t.tier ?? 'OBSERVE') ? [{ ...t, tier: nt }] : [];
    });
    if (changed.length) await store.putTaste(changed);
    const today = Sync.localDay(now, timeZone);
    await store.pruneEvidence(addDays(today, -60), addDays(today, -(WINDOW_DAYS + 1)));
  },
  async row(store: RecoStore, owner: string, key: string, now: number): Promise<RecoTaste> {
    const at = key.indexOf(':'), f = key.slice(0, at), v = key.slice(at + 1);
    const old = (await store.taste(owner)).find((t) => t.feature === f && t.value === v);
    // 先把半衰折算进去再换 updatedAt，权重不会因为点了按钮突然变回原值
    return old ? { ...old, weight: Profile.decayed(old, now) } : { owner, feature: f, value: v, weight: 0, evidence: 0, updatedAt: now, sticky: false };
  },
  /** 「固定」：我已确认，不自动降档、不再衰减；取消固定后重算档位 */
  async pin(store: RecoStore, owner: string, key: string, on: boolean, now = Date.now()) {
    const r = await Learned.row(store, owner, key, now);
    await store.putTaste([{ ...r, pinned: on, tier: on ? 'CONFIRMED' : 'OBSERVE', updatedAt: now }]);
    if (!on) await Learned.refresh(store, owner, now);
  },
  /** 「删除」：权重写 0、之后不再学这个特征；这一场里的也清掉 */
  async remove(store: RecoStore, owner: string, key: string, now = Date.now()) {
    const r = await Learned.row(store, owner, key, now);
    await store.putTaste([{ ...r, weight: 0, pinned: false, ignored: true, tier: 'OBSERVE', updatedAt: now }]);
    const s = await store.session();
    if (s) { const m = Profile.parse(s.weights); if (m.delete(key)) await store.putSession({ ...s, weights: Profile.dump(m), updatedAt: now }); }
  },
  /** 「恢复」：重新开始学（从 0 开始） */
  async restore(store: RecoStore, owner: string, key: string, now = Date.now()) {
    const r = await Learned.row(store, owner, key, now);
    await store.putTaste([{ ...r, ignored: false, updatedAt: now }]);
  },
  /** 「从收听里学到的」（含固定的）和「已删除」两组。|w| < 0.15 的不列；最多 limit 条，影响大的在前 */
  async items(store: RecoStore, owner: string, now = Date.now(), limit = 12): Promise<[LearnedItem[], LearnedItem[]]> {
    const all = (await store.taste(owner)).filter((t) => ['theme', 'artist', 'lang'].includes(t.feature))
      .map((t) => ({ key: `${t.feature}:${t.value}`, weight: Profile.decayed(t, now), tier: t.tier ?? 'OBSERVE', pinned: !!t.pinned, ignored: !!t.ignored }));
    const learned = all.filter((x) => !x.ignored && (x.pinned || Math.abs(x.weight) >= OBSERVE_MIN_ABS))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || Math.abs(b.weight) - Math.abs(a.weight)).slice(0, limit);
    return [learned, all.filter((x) => x.ignored)];
  },
};
