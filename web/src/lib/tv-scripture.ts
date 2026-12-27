/**
 * 电视大屏 / AirPlay 投屏舞台 · 关联圣经经文按需分片加载器
 * 直接复用同源边缘 `/corpus/shards/<bucket>.json`（单桶 ~15 KB，本地静态预览自动回退 `https://tovcore.com/corpus`）
 * 与 TOVPACK2 #1024 去重经文字典桶 / `catalog-delta.json` 增量兜底。
 */

export interface TvVerseCard {
  ref: string;
  zhText: string;
  enText: string;
  extraCount: number;
}

interface ShardVerseEntry {
  ref: string;
  zh?: Array<[string, string]>;
  en?: Array<[string, string]>;
}

interface ShardSongEntry {
  meta?: {
    scripture?: string[];
    bibleText?: { cov: number; refs: string[] };
  };
  eval?: {
    scriptureRefs?: string[];
  };
}

interface ShardDoc {
  songs?: Record<string, ShardSongEntry>;
  verses?: Record<string, ShardVerseEntry>;
}

interface DeltaDoc {
  details?: Record<string, ShardSongEntry>;
  verses?: Record<string, ShardVerseEntry>;
}

export function fnv1aBucket(songId: string, buckets = 1024): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < songId.length; i++) {
    h = Math.imul(h ^ songId.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h % buckets;
}

function compactVerseLines(lines?: Array<[string, string]>, maxChars = 110): string {
  if (!Array.isArray(lines) || !lines.length) return '';
  const joined = lines
    .map((pair) => (Array.isArray(pair) ? String(pair[1] ?? '').trim() : ''))
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!joined) return '';
  return joined.length > maxChars ? `${joined.slice(0, maxChars - 1).trimEnd()}…` : joined;
}

/**
 * 从单曲评鉴/元数据与经文表中挑选最核心的一处圣经经文（优先逐字经文出处 → 歌曲显式经文 → 评鉴核心经文）
 */
export function pickPrimaryVerse(
  songEntry: ShardSongEntry | null | undefined,
  versesMap?: Record<string, ShardVerseEntry> | null,
): TvVerseCard | null {
  if (!songEntry) return null;
  const orderedRefs: string[] = [];
  const seen = new Set<string>();
  const pushAll = (arr?: string[]) => {
    if (!Array.isArray(arr)) return;
    for (const r of arr) {
      const clean = String(r ?? '').trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        orderedRefs.push(clean);
      }
    }
  };
  pushAll(songEntry.meta?.bibleText?.refs);
  pushAll(songEntry.meta?.scripture);
  pushAll(songEntry.eval?.scriptureRefs);

  if (!orderedRefs.length) return null;

  let chosenRef = orderedRefs[0]!;
  let chosenVerse: ShardVerseEntry | undefined;
  if (versesMap) {
    for (const ref of orderedRefs) {
      const hit = versesMap[ref];
      if (hit && ((hit.zh && hit.zh.length > 0) || (hit.en && hit.en.length > 0))) {
        chosenRef = ref;
        chosenVerse = hit;
        break;
      }
    }
    if (!chosenVerse) chosenVerse = versesMap[chosenRef];
  }

  return {
    ref: chosenVerse?.ref || chosenRef,
    zhText: compactVerseLines(chosenVerse?.zh, 108),
    enText: compactVerseLines(chosenVerse?.en, 150),
    extraCount: Math.max(0, orderedRefs.length - 1),
  };
}

const REMOTE_CORPUS_FALLBACK = 'https://tovcore.com/corpus';
const shardCache = new Map<number, Promise<ShardDoc | null>>();
let versesDictPromise: Promise<Record<string, ShardVerseEntry> | null> | null = null;
let deltaPromise: Promise<DeltaDoc | null> | null = null;

async function fetchCorpusJson<T>(relPath: string): Promise<T | null> {
  try {
    const localRes = await fetch(`/corpus/${relPath}`);
    if (localRes.ok) return (await localRes.json()) as T;
  } catch {}
  try {
    const remoteRes = await fetch(`${REMOTE_CORPUS_FALLBACK}/${relPath}`);
    if (remoteRes.ok) return (await remoteRes.json()) as T;
  } catch {}
  return null;
}

function fetchShard(bucket: number): Promise<ShardDoc | null> {
  let p = shardCache.get(bucket);
  if (!p) {
    p = fetchCorpusJson<ShardDoc>(`shards/${bucket}.json`);
    shardCache.set(bucket, p);
    if (shardCache.size > 40) {
      const first = shardCache.keys().next().value;
      if (first !== undefined) shardCache.delete(first);
    }
  }
  return p;
}

function fetchVersesDict(): Promise<Record<string, ShardVerseEntry> | null> {
  if (!versesDictPromise) {
    versesDictPromise = fetchCorpusJson<Record<string, ShardVerseEntry>>('shards/1024.json');
  }
  return versesDictPromise;
}

function fetchDelta(): Promise<DeltaDoc | null> {
  if (!deltaPromise) {
    deltaPromise = fetchCorpusJson<DeltaDoc>('catalog-delta.json');
  }
  return deltaPromise;
}

export async function loadTvSongVerse(songId: string): Promise<TvVerseCard | null> {
  const clean = String(songId || '').trim();
  if (!clean || clean.includes(':') || clean.startsWith('o-')) return null;
  const bucket = fnv1aBucket(clean);
  const shard = await fetchShard(bucket);
  const entry = shard?.songs?.[clean];
  if (entry) {
    let verses = shard?.verses;
    const quick = pickPrimaryVerse(entry, verses);
    if (quick && !quick.zhText && !quick.enText) {
      const fullDict = await fetchVersesDict();
      if (fullDict) verses = { ...(verses ?? {}), ...fullDict };
      return pickPrimaryVerse(entry, verses);
    }
    if (quick) return quick;
  }

  const delta = await fetchDelta();
  return pickPrimaryVerse(delta?.details?.[clean], delta?.verses);
}
