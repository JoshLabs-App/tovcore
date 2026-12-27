// 采集歌词、时间轴歌词不在 Cloudflare D1 了（D-475，同安卓 data/StaticLyrics.kt），在 R2 静态文件 lyrics/v1/s/<分片号>.json，按歌号分 1024 片，每首：
// {"l": [采集歌词 {id, kind, lang, body, note, created_at}], "t": [时间轴 {lang, lrc, zanmei_id, youtube, trans}]}。
// 库里只剩用户发的、和被投票 / 举报 / 修改 / 隐藏过的采集歌词。
// - songLyrics：rpc tovcore_song_lyrics_v2 + 静态里库里没有的，返回和旧 sb.rpc('tovcore_song_lyrics') 一样的 { data, error }。
// - adopt：投票 / 举报 / 维基修改一份只在静态里的采集歌词之前，先按原 id 写进库（rpc tovcore_lyric_adopt）。
import { getClient } from './auth';

export const LYRICS_BASE = 'https://dl.tovcore.com/lyrics/v1/';
type StaticLyric = { id: number; kind: string; lang: string; body: string; note: string | null; created_at: string };
export type TimedRow = { lang: string; lrc: string; zanmei_id: number | string | null; youtube: string | null; trans: string | null };
type File = { l?: StaticLyric[]; t?: TimedRow[] };

const shards = new Map<string, Promise<Record<string, File>>>();
const songOf = new Map<number, string>();   // 静态歌词 id → 歌号

/** 歌号 → 分片号：FNV-1a 32 位 % 1024（同 harvest/lyrics_static.py shard()） */
export function shard(songId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < songId.length; i++) h = Math.imul(h ^ songId.charCodeAt(i), 0x01000193) >>> 0;
  return h % 1024;
}

/** 读一首的静态部分（在它那一片 s/<分片号>.json 里）；没有这首 = 空。出错不记，下次再取。 */
export async function lyricsFile(songId: string): Promise<File> {
  const key = `s/${shard(songId)}`;
  let p = shards.get(key);
  if (!p) {
    p = fetch(LYRICS_BASE + key + '.json').then(async (r) => {
      if (r.status === 404) return {};
      if (!r.ok) throw new Error('lyrics ' + r.status);
      return (await r.json()) as Record<string, File>;
    });
    shards.set(key, p);
    p.catch(() => shards.delete(key));
    if (shards.size > 40) shards.delete(shards.keys().next().value!);
  }
  const f = (await p)[songId] ?? {};
  for (const l of f.l ?? []) songOf.set(l.id, songId);
  return f;
}

/** 时间轴歌词（同旧表 tovcore_lyrics_timed 的 lang,lrc,zanmei_id,youtube,trans） */
export async function timedRows(songId: string): Promise<{ data: TimedRow[] | null; error: unknown }> {
  try { return { data: (await lyricsFile(songId)).t ?? [], error: null }; } catch (e) { return { data: null, error: e }; }
}

/** 一首歌的全部歌词（库里的 + 静态的），同旧 rpc tovcore_song_lyrics：没隐藏的 + 自己的，净支持数降序、发布早的在前 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function songLyrics(songId: string): Promise<{ data: any[] | null; error: unknown }> {
  const st = lyricsFile(songId).catch(() => ({} as File));
  const { data, error } = await (await getClient()).rpc('tovcore_song_lyrics_v2', { p_song_id: songId });
  if (error) return { data: null, error };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = (data ?? []) as any[];
  const inDb = new Set(db.map((r) => Number(r.id)));
  const extra = ((await st).l ?? []).filter((l) => !inDb.has(l.id)).map((l) => ({
    ...l, author_name: '', status: 'visible', updated_at: l.created_at, agrees: 0, disagrees: 0, reports: 0,
    mine: false, my_stance: null, reported: false, editor_name: null, revs: 0,
  }));
  const rows = [...db.filter((r) => r.status !== 'hidden' || r.mine), ...extra];
  const net = (r: { agrees: number; disagrees: number }) => Number(r.agrees) - Number(r.disagrees);
  rows.sort((a, b) => net(b) - net(a) || (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
  return { data: rows, error: null };
}

/** 按 id 取一份静态歌词（库里没有时的后备）；要知道歌号，或者这首之前读过 */
export async function staticLyric(id: number, songId?: string) {
  const sid = songId ?? songOf.get(id);
  if (!sid) return null;
  const l = ((await lyricsFile(sid).catch(() => ({} as File))).l ?? []).find((x) => x.id === id);
  return l ? { ...l, song_id: sid, author_name: '' } : null;
}

/** 这份采集歌词只在静态里时先写进库，之后投票 / 举报 / 修改照旧。库里已有时服务器什么也不做。 */
export async function adopt(id: number, songId?: string): Promise<void> {
  const l = await staticLyric(id, songId);
  if (!l) return;
  const { error } = await (await getClient()).rpc('tovcore_lyric_adopt', {
    p_id: id, p_song_id: l.song_id, p_kind: l.kind, p_lang: l.lang, p_body: l.body, p_note: l.note, p_created_at: l.created_at,
  });
  if (error) throw error;
}

/** 有时间轴的录音清单（替代 rpc tovcore_lyrics_timed_index） */
export async function timedIndex(): Promise<string | null> {
  try {
    const r = await fetch(LYRICS_BASE + 'timed-index.txt');
    return r.ok ? await r.text() : null;
  } catch { return null; }
}
