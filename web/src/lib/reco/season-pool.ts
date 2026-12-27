// 节期、推荐池歌曲与入池规则（从 reco.ts 原样拆出，reco.ts 照旧全部导出）。
// ---------------- 节期（D-262 / D-264）----------------

export type Season = 'CHRISTMAS' | 'PASSION_EASTER' | 'NEW_YEAR' | 'THANKSGIVING' | 'WEDDING' | 'MEMORIAL' | 'BAPTISM';
export const SEASONS: Season[] = ['CHRISTMAS', 'PASSION_EASTER', 'NEW_YEAR', 'THANKSGIVING', 'WEDDING', 'MEMORIAL', 'BAPTISM'];
/** 婚礼 / 追思 / 洗礼：专用场合的歌，平时一律不推 */
export const alwaysOut = (s: Season) => s === 'WEDDING' || s === 'MEMORIAL' || s === 'BAPTISM';
export const SEASON_NAME: Record<Season, [string, string]> = {
  CHRISTMAS: ['圣诞', 'Christmas'], PASSION_EASTER: ['受难 / 复活节', 'Holy Week / Easter'], NEW_YEAR: ['新年', 'New Year'],
  THANKSGIVING: ['感恩节', 'Thanksgiving'], WEDDING: ['婚礼', 'Wedding'], MEMORIAL: ['追思', 'Memorial'], BAPTISM: ['洗礼', 'Baptism'],
};

/** 节期标签起步值只按歌名关键词（D-264 ①）；「降临」「以马内利」不算（D-262） */
const SEED: [Season, RegExp][] = [
  ['CHRISTMAS', /圣诞|聖誕|平安夜|马槽|馬槽|降生|伯利恒|伯利恆|\bChristmas|\bNoel\b|\bNowell\b|Bethlehem|\bManger\b|Silent Night|Holy Night/i],
  ['NEW_YEAR', /新年|新春|元旦|New Year/i],
  ['PASSION_EASTER', /复活节|復活節|受难节|受難節|受难日|受難日|\bEaster\b|Good Friday/i],
  ['THANKSGIVING', /感恩节|感恩節|Thanksgiving/i],
  ['WEDDING', /婚礼|婚禮|\bWedding\b/i],
  ['MEMORIAL', /追思|安息礼拜|安息禮拜|葬礼|葬禮|\bFuneral\b/i],
  ['BAPTISM', /洗礼|洗禮|受洗|\bBaptism\b/i],
];
export const seasonSeed = (title: string, titleEn = ''): Season | null => SEED.find(([, r]) => r.test(`${title} ${titleEn}`))?.[0] ?? null;

/** 节期时间窗（D-264 ②），按本机日期；感恩节按国家：CA 加拿大，其余按美国。日期用 UTC 的年月日 */
export const SeasonCalendar = {
  day: (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)),
  add: (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000),
  /** 0 = 主日 … 6 = 主日六 */
  weekday: (d: Date) => d.getUTCDay(),
  easter(y: number) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const n = h + l - 7 * m + 114;
    return this.day(y, Math.floor(n / 31), (n % 31) + 1);
  },
  /** 将临期第一主日 = 11/27～12/3 之间那个主日 */
  adventSunday(y: number) { const d = this.day(y, 12, 3); return this.add(d, -this.weekday(d)); },
  thanksgiving(y: number, country: string) {
    if (country.toUpperCase() === 'CA') { const f = this.day(y, 10, 1); return this.add(f, ((8 - this.weekday(f)) % 7) + 7); } // 10 月第二个周一
    const f = this.day(y, 11, 1); return this.add(f, ((11 - this.weekday(f)) % 7) + 21); // 11 月第四个周四
  },
  active(date: Date, country: string): Set<Season> {
    const y = date.getUTCFullYear(), out = new Set<Season>();
    if (date >= this.adventSunday(y) || date <= this.day(y, 1, 6)) out.add('CHRISTMAS');
    if (date >= this.day(y, 12, 26) || date <= this.day(y, 1, 10)) out.add('NEW_YEAR');
    const e = this.easter(y);
    if (date >= this.add(e, -7) && date <= this.add(e, 14)) out.add('PASSION_EASTER');
    const t = this.thanksgiving(y, country);
    if (date >= this.add(t, -7) && date <= t) out.add('THANKSGIVING');
    return out;
  },
  /** 本机今天（年月日） */
  today() { const n = new Date(); return this.day(n.getFullYear(), n.getMonth() + 1, n.getDate()); },
};

// ---------------- 推荐池 / 准入（第 1 步）----------------

/** 推荐池里一首歌要用到的东西。推荐池小文件 /reco-pool.json 一行一首（短键，见 pages/reco-pool.json.ts） */
export interface RecoSong {
  id: string; artist: string;
  /** 同一首作品的不同版本归一组（重排时不连着出） */
  workKey: string;
  season: Season | null;
  hasMp3: boolean; hasYoutube: boolean;
  themes: string[]; tempo: string; lang: string; scenes: string[];
  /** 网站放歌要的：歌名、封面分级 */
  title?: string; tier?: string;
  /** 音乐风格（D-297 / D-319 可多个，第一个是主要的）、年代（D-294）、声音（D-306，用户标的）；没标就没有 */
  styles?: string[]; era?: string; sound?: string;
  /** 音乐人的神学光谱 cha / mid / con（D-376 补 10）；没标就没有 */
  lean?: string;
  /** 歌词焦点 god / dialog / self（D-429，本机模型标）；没标就没有 */
  focus?: string;
  /** 视频类型 lyric / live / mv / still / chord（D-383，只看这首的用户票，可多个）；没标就没有 */
  forms?: string[];
  /** 视频上传年份段 v15 / v10 / v09（D-436）；没视频或查不到就没有 */
  vera?: string;
  /** 神学分（D-465：电台自己选门槛）；没评的官方频道歌用占位分（D-412），其它没评的是 -1；没有这个字段当 10（同安卓 RecoSong.theo） */
  theo?: number;
  /** 真评过神学分（D-476）；false = 没评，theo 只是占位 / -1，门槛不挡；没有这个字段当评过 */
  rated?: boolean;
  /** 新抓未评鉴且该音乐人在库内无已评 ≥7 记录：默认神学门槛下隔离不进自动连播，用户选「不限」照放 */
  untrustedUnrated?: boolean;
  sourcePublished?: string;
}
/** 过神学门槛（D-476）：已立项音乐人的未评歌默认不挡；未知/低分音乐人的新抓未评歌在 min > 0 时隔离，0 = 不限 */
export const theoOk = (s: Pick<RecoSong, 'theo' | 'rated' | 'untrustedUnrated'>, min: number) =>
  min <= 0 || (s.rated === false ? !s.untrustedUnrated : (s.theo ?? 10) >= min);
/** 神学门槛（D-225 ④）：只推 ≥ 7 的。D-465 起推荐池收全部有音源的歌，门槛在 scripts/reco.ts recoFilter（默认这个）/ 电台 RadioFilter.theo（用户自己选）里管 */
export const RECO_MIN_THEOLOGY = 7;

/** 去掉括号里的版本说明（Live / 深情版…）和标点空格；不做繁简转换（同安卓 / iOS） */
export const workKeyOf = (work: string, title: string) =>
  (work.trim() ? work : title).toLowerCase()
    .replace(/\s*[(\[（【][^)\]）】]*[)\]）】]/g, '')
    .replace(/[\s!-/:-@[-`{-~《》「」『』，。、！？：；·—…]+/g, '');

/** 构建推荐池：收至少有一种音源的歌、带上神学分（D-465，原来只收 ≥ 7；屏蔽 / 不再听在浏览器里每次查） */
export interface PoolInput { id: string; title: string; titleEn?: string; artist: string; work?: string; theology?: number | null; added?: string; hasMp3: boolean; hasYoutube: boolean;
  themes?: string[]; tempo?: string; lang?: string; scenes?: string[]; tier?: string; styles?: string[]; era?: string; vera?: string; focus?: string; forms?: string[]; sourcePublished?: string }
function artistRatedAvgs(all: PoolInput[]): Map<string, number> {
  const by = new Map<string, number[]>();
  for (const s of all) if ((s.theology ?? 0) > 0) (by.get(s.artist) ?? by.set(s.artist, []).get(s.artist)!).push(s.theology!);
  const out = new Map<string, number>();
  for (const [k, xs] of by) out.set(k, xs.reduce((a, b) => a + b, 0) / xs.length);
  return out;
}
/** D-412：还没评的官方频道歌（yt-）先用同音乐人已评歌的平均分占位；新抓（added 存在）且音乐人无已评 ≥7 记录的给 -1，避免假高分混入电台 */
export function placeholderScores(all: PoolInput[]): Map<string, number> {
  const rated = all.filter((s) => (s.theology ?? 0) > 0);
  if (!rated.length) return new Map();
  const site = rated.reduce((a, s) => a + s.theology!, 0) / rated.length;
  const avgs = artistRatedAvgs(all);
  const out = new Map<string, number>();
  for (const s of all) {
    if (s.theology != null || !s.id.startsWith('yt-')) continue;
    const aAvg = avgs.get(s.artist);
    if (s.added && (aAvg === undefined || aAvg < RECO_MIN_THEOLOGY)) continue;
    out.set(s.id, aAvg !== undefined ? aAvg : site);
  }
  return out;
}
export const buildPool = (all: PoolInput[]): RecoSong[] => {
  const est = placeholderScores(all);
  const avgs = artistRatedAvgs(all);
  return all
    .filter((s) => s.hasMp3 || s.hasYoutube)
    .map((s) => {
      const isRated = (s.theology ?? 0) > 0;
      const aAvg = avgs.get(s.artist);
      const untrusted = !isRated && Boolean(s.added) && (aAvg === undefined || aAvg < RECO_MIN_THEOLOGY);
      return {
        id: s.id, theo: isRated ? s.theology! : est.get(s.id) ?? -1,
        ...(isRated ? {} : { rated: false }), ...(untrusted ? { untrustedUnrated: true } : {}),
        artist: s.artist, workKey: workKeyOf(s.work ?? '', s.title), season: seasonSeed(s.title, s.titleEn), hasMp3: s.hasMp3, hasYoutube: s.hasYoutube,
        sourcePublished: s.sourcePublished, themes: s.themes ?? [], tempo: s.tempo ?? '', lang: s.lang ?? '', scenes: s.scenes ?? [], title: s.title,
        ...(s.tier ? { tier: s.tier } : {}), ...(s.styles?.length ? { styles: s.styles } : {}), ...(s.era ? { era: s.era } : {}),
        ...(s.vera ? { vera: s.vera } : {}), ...(s.focus ? { focus: s.focus } : {}), ...(s.forms?.length ? { forms: s.forms } : {}),
      };
    });
};

export const TAG_NONE = 'NONE';
/** 个人标注表：歌曲 id → 标的节期；值 null = 标了「平时也能听」（盖过歌名起步值）；没键 = 没标 */
export type Personal = Map<string, Season | null>;
export const parseTag = (v: string): Season | null => (v === TAG_NONE ? null : (SEASONS as string[]).includes(v) ? (v as Season) : null);
export const seasonOf = (s: RecoSong, personal: Personal) => (personal.has(s.id) ? personal.get(s.id)! : s.season);

/** 这首此刻能不能进推荐 / 电台：没不再听 / 屏蔽、节期对得上（能不能放由调用方另查） */
export function eligible(s: RecoSong, active: Set<Season>, skipped: (id: string) => boolean, personal: Personal = new Map()) {
  if (skipped(s.id)) return false;
  const season = seasonOf(s, personal);
  if (!season) return true;
  if (alwaysOut(season)) return false;
  return active.has(season);
}
