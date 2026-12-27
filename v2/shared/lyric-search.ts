/**
 * 歌词片段找歌（全文检索，纯静态索引，不需要服务器 / 数据库 / 付费服务）。
 *
 * 做法：离线（本机）把每首歌的歌词按「字对」切开：中文每相邻两个字一个词（「我心」「心灵」…），
 * 英文 / 数字每连续三个字母一个词；按词建倒排表，按词的哈希分成 LYRIC_SEARCH_SHARDS 个小文件，传到
 * dl.tovcore.com/lyrics/v1/search/。搜的时候只下载「搜索词用到的那几个分片」，几个分片的交集就是候选歌，
 * 再用歌词原文核实、取出匹配的那一句给人看。词表 / 规范化与曲库搜索共用 normalizeSearchText（繁简通用、忽略标点空格大小写）。
 *
 * 分片文件：{ "词": [差分编码的歌序号…] }；meta.json：{ v, shards, songs, builtAt, ids: [歌号…] }（歌序号 = ids 下标）。
 * 纯函数 + 可注入的取文件函数，构建脚本、App、网页、单测共用，保证两端切词一致。
 */
import { fnv1aShard, normalizeSearchText } from './hash.ts';

export const LYRIC_SEARCH_SHARDS = 256;
export const LYRIC_SEARCH_VERSION = 1;

/** 规范化 + 去掉全角 / 中文标点（曲库搜索的规范化会留下「，」「。」这类 ≥U+00C0 的符号，歌词里到处都是） */
export const lyricNorm = (raw: string): string => normalizeSearchText(raw).replace(/[\p{P}\p{S}\p{Z}]/gu, '');

const isCjk = (c: number) => c >= 0x2e80;
const isAscii = (c: number) => (c >= 97 && c <= 122) || (c >= 48 && c <= 57);

/** 已规范化文本 → 去重的词（中文二字词、英文数字三字词） */
export function lyricGrams(norm: string): string[] {
  const out = new Set<string>();
  for (let i = 0; i + 1 < norm.length; i++) {
    const a = norm.charCodeAt(i);
    const b = norm.charCodeAt(i + 1);
    if (isCjk(a) && isCjk(b)) out.add(norm.slice(i, i + 2));
    else if (i + 2 < norm.length && isAscii(a) && isAscii(b) && isAscii(norm.charCodeAt(i + 2))) out.add(norm.slice(i, i + 3));
  }
  return [...out];
}

export const gramShard = (gram: string): number => fnv1aShard(gram, LYRIC_SEARCH_SHARDS);

/** 差分编码（升序歌序号 → 间隔） */
export function encodePostings(sorted: number[]): number[] {
  const out: number[] = [];
  let prev = 0;
  for (const n of sorted) {
    out.push(n - prev);
    prev = n;
  }
  return out;
}
export function decodePostings(deltas: number[]): number[] {
  const out: number[] = new Array(deltas.length);
  let acc = 0;
  for (let i = 0; i < deltas.length; i++) {
    acc += deltas[i]!;
    out[i] = acc;
  }
  return out;
}

/** 多个升序数组求交集（从最短的开始） */
export function intersectSorted(lists: number[][]): number[] {
  if (lists.length === 0) return [];
  const sorted = [...lists].sort((a, b) => a.length - b.length);
  let cur = sorted[0]!;
  for (let k = 1; k < sorted.length && cur.length > 0; k++) {
    const other = sorted[k]!;
    const next: number[] = [];
    let j = 0;
    for (const v of cur) {
      while (j < other.length && other[j]! < v) j++;
      if (j < other.length && other[j] === v) next.push(v);
    }
    cur = next;
  }
  return cur;
}

const stripTags = (s: string) => s.replace(/\[[0-9:.]+\]/g, '');

/** 在歌词原文里找包含搜索词的那一句（跨相邻两行也算）；没有返回 null。 */
export function findLyricSnippet(body: string, query: string): string | null {
  const q = lyricNorm(query);
  if (!q) return null;
  const lines = stripTags(body)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const norms = lines.map((l) => lyricNorm(l));
  // 先找正文句子；「专辑：」「词曲：」这类信息行放最后（有的歌词开头带这些）
  const meta = /^(专辑|專輯|词曲|詞曲|作词|作詞|作曲|词|曲|演唱|歌手|album|lyrics by|words|music|written by)\s*[:：]/i;
  for (let i = 0; i < lines.length; i++) if (!meta.test(lines[i]!) && norms[i]!.includes(q)) return lines[i]!;
  for (let i = 0; i < lines.length; i++) if (norms[i]!.includes(q)) return lines[i]!;
  for (let i = 0; i + 1 < lines.length; i++) {
    if ((norms[i]! + norms[i + 1]!).includes(q)) return `${lines[i]} ${lines[i + 1]}`;
  }
  return null;
}

export interface LyricSearchMeta {
  v: number;
  shards: number;
  songs: number;
  builtAt: string;
  /** 分片所在目录（相对 lyrics/v1/，带版本号：分片和 meta 同一版，传新版时老客户端不会拿新分片配旧歌号表） */
  base?: string;
  ids: string[];
}
export interface LyricHit {
  id: string;
  /** 匹配到的那一句歌词（核实过的才有） */
  snippet?: string;
}
export type LyricSearchResult =
  | { status: 'ok'; hits: LyricHit[]; total: number }
  | { status: 'short' } // 搜索词太短（中文至少 2 个字，英文至少 3 个字母）
  | { status: 'error' }; // 索引没取到（断网 / 超时），可以重试

export interface LyricSearchOptions {
  /** 取 lyrics/v1/ 下的 JSON（相对路径，如 'search/meta.json'）；失败抛错或返回 null */
  fetchJson: (path: string) => Promise<unknown>;
  /** 候选歌的排序分（越大越靠前，例如神学评分、能不能播） */
  rank?: (songId: string) => number;
  /** 取歌词原文核实；返回匹配的那一句，null = 歌词里其实没有这句（假阳性），undefined = 取不到歌词（保留候选，不带句子） */
  verify?: (songId: string, query: string) => Promise<string | null | undefined>;
  limit?: number;
  maxVerify?: number;
}

export class LyricSearcher {
  private meta: LyricSearchMeta | null = null;
  private metaP: Promise<LyricSearchMeta | null> | null = null;
  private shards = new Map<number, Promise<Record<string, number[]> | null>>();
  private readonly opts: LyricSearchOptions;
  constructor(opts: LyricSearchOptions) {
    this.opts = opts;
  }

  private loadMeta(): Promise<LyricSearchMeta | null> {
    if (this.meta) return Promise.resolve(this.meta);
    this.metaP ??= this.opts
      .fetchJson('search/meta.json')
      .then((m) => {
        const mm = m as Partial<LyricSearchMeta> | null;
        if (!mm || !Array.isArray(mm.ids) || mm.v !== LYRIC_SEARCH_VERSION || mm.shards !== LYRIC_SEARCH_SHARDS) return null;
        this.meta = mm as LyricSearchMeta;
        return this.meta;
      })
      .catch(() => null)
      .then((m) => {
        if (!m) this.metaP = null; // 失败不缓存，下次再试
        return m;
      });
    return this.metaP;
  }

  private loadShard(base: string, n: number): Promise<Record<string, number[]> | null> {
    let p = this.shards.get(n);
    if (!p) {
      p = this.opts
        .fetchJson(`${base}/b/${n}.json`)
        .then((d) => (d && typeof d === 'object' && !Array.isArray(d) && Object.keys(d).length > 0 ? (d as Record<string, number[]>) : null)) // 空对象 = 原生壳取失败时的占位，当失败
        .catch(() => null);
      this.shards.set(n, p);
      void p.then((v) => {
        if (v === null) this.shards.delete(n);
      });
    }
    return p;
  }

  async search(query: string): Promise<LyricSearchResult> {
    const norm = lyricNorm(query);
    const grams = lyricGrams(norm);
    if (grams.length === 0) return { status: 'short' };
    const meta = await this.loadMeta();
    if (!meta) return { status: 'error' };
    // 查询很长时只取均匀分布的 4 个词查索引（少下载分片）；候选再用歌词原文逐句核实，不会因此变松
    const use = grams.length <= 4 ? grams : [0, 1, 2, 3].map((k) => grams[Math.round((k * (grams.length - 1)) / 3)]!);
    const need = [...new Set(use.map(gramShard))];
    const loaded = await Promise.all(need.map((n) => this.loadShard(meta.base || 'search', n)));
    if (loaded.some((s) => s === null)) return { status: 'error' };
    const byShard = new Map(need.map((n, i) => [n, loaded[i]!] as const));
    const lists: number[][] = [];
    for (const g of use) {
      const raw = byShard.get(gramShard(g))![g];
      if (!raw) return { status: 'ok', hits: [], total: 0 }; // 有一个词整个索引里都没有 → 没有歌包含这句
      lists.push(decodePostings(raw));
    }
    const ids = intersectSorted(lists).map((i) => meta.ids[i]!).filter(Boolean);
    const total = ids.length;
    const rank = this.opts.rank;
    if (rank) ids.sort((a, b) => rank(b) - rank(a));
    const limit = this.opts.limit ?? 12;
    const verify = this.opts.verify;
    if (!verify) return { status: 'ok', hits: ids.slice(0, limit).map((id) => ({ id })), total };
    const maxVerify = this.opts.maxVerify ?? 48;
    const hits: LyricHit[] = [];
    let rejected = 0;
    for (let at = 0; at < ids.length && at < maxVerify && hits.length < limit; at += 6) {
      const batch = ids.slice(at, Math.min(at + 6, maxVerify));
      const res = await Promise.all(batch.map((id) => verify(id, query).catch(() => undefined)));
      batch.forEach((id, i) => {
        const r = res[i];
        if (r === null) rejected++;
        else if (hits.length < limit) hits.push(r ? { id, snippet: r } : { id });
      });
    }
    return { status: 'ok', hits, total: Math.max(0, total - rejected) };
  }
}
