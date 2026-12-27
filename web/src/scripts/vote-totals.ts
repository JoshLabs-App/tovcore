// O-257：整站投票汇总走 /api/vote-totals（functions/api/vote-totals.ts，边缘缓存 5 分钟），不再每个访客各调一遍库函数。
// 同一个标签页只取一次（调用方自己有 10 分钟节流）；取不到（本机 astro dev 没有这个接口 / 出错）返回 null，调用方退回直接调库函数。
export type VoteTotals = { at: string; tempo: unknown[]; tempoState: unknown[]; tag: unknown[]; multi: unknown[]; tops: unknown[] };

let cache: { at: number; p: Promise<VoteTotals | null> } | null = null;
export function voteTotals(): Promise<VoteTotals | null> {
  if (cache && Date.now() - cache.at < 300_000) return cache.p;
  const p = fetch('/api/vote-totals')
    .then((r) => (r.ok ? (r.json() as Promise<VoteTotals>) : null))
    .catch(() => null);
  cache = { at: Date.now(), p };
  p.then((v) => { if (!v) cache = null; });
  return p;
}

/** 刚投完票（force）或汇总取不到时直接调库函数：按 cols 排序分页取全（数据库一次最多回 1000 行） */
export async function rpcAll(fn: string, cols: string[]): Promise<unknown[]> {
  const { getClient } = await import('./auth');
  const sb = await getClient();
  const out: unknown[] = [];
  for (let off = 0; off <= 50_000; off += 1000) {
    let q = sb.rpc(fn);
    for (const c of cols) q = q.order(c);
    const { data, error } = await q.range(off, off + 999);
    if (error) throw error;
    out.push(...((data ?? []) as unknown[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}
