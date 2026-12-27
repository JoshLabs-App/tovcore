import type { D1DatabaseLike } from './types.ts';

export async function computeVoteTotalsD1(db: D1DatabaseLike) {
  const [tempoVotesRes, tempoStateRes, tagVotesRes, verVotesRes] = await Promise.all([
    db.prepare('SELECT song_id, tempo, COUNT(*) AS n FROM tovcore_tempo_votes GROUP BY song_id, tempo').all<{ song_id: string; tempo: string; n: number }>(),
    db.prepare('SELECT song_id, tempo, locked FROM tovcore_tempo_state ORDER BY song_id').all<{ song_id: string; tempo: string; locked: number }>(),
    db.prepare('SELECT target_kind, target, kind, value FROM tovcore_tag_votes').all<{ target_kind: string; target: string; kind: string; value: string }>(),
    db.prepare('SELECT song_id, version, artist, COUNT(*) AS n FROM tovcore_version_votes GROUP BY song_id, version, artist').all<{ song_id: string; version: string; artist: string; n: number }>(),
  ]);

  // tempo overrides: strict winner (no tie)
  const tempoBySong = new Map<string, Array<{ tempo: string; n: number }>>();
  for (const r of tempoVotesRes.results ?? []) {
    const arr = tempoBySong.get(r.song_id) ?? [];
    arr.push({ tempo: r.tempo, n: Number(r.n) });
    tempoBySong.set(r.song_id, arr);
  }
  const tempo: Array<{ song_id: string; tempo: string }> = [];
  for (const [song_id, arr] of tempoBySong) {
    arr.sort((a, b) => b.n - a.n);
    const top = arr[0];
    const second = arr[1];
    if (top && (!second || top.n > second.n)) {
      tempo.push({ song_id, tempo: top.tempo });
    }
  }
  tempo.sort((a, b) => a.song_id.localeCompare(b.song_id));

  // tag overrides (single-value majority) & multi (comma-separated >50% of voters)
  const tagBuckets = new Map<string, { target_kind: string; target: string; kind: string; rows: string[] }>();
  for (const r of tagVotesRes.results ?? []) {
    const k = `${r.target_kind}\0${r.target}\0${r.kind}`;
    let b = tagBuckets.get(k);
    if (!b) {
      b = { target_kind: r.target_kind, target: r.target, kind: r.kind, rows: [] };
      tagBuckets.set(k, b);
    }
    b.rows.push(r.value);
  }
  const tag: Array<{ target_kind: string; target: string; kind: string; value: string }> = [];
  const multi: Array<{ target_kind: string; target: string; kind: string; value: string }> = [];
  for (const b of tagBuckets.values()) {
    if (b.kind === 'style') {
      const counts = new Map<string, number>();
      for (const raw of b.rows) {
        const parts = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
        for (const p of parts) counts.set(p, (counts.get(p) ?? 0) + 1);
      }
      const winners = [...counts.entries()]
        .filter(([, n]) => n * 2 > b.rows.length)
        .sort((a, b2) => b2[1] - a[1] || a[0].localeCompare(b2[0]))
        .map(([v]) => v);
      if (winners.length) multi.push({ target_kind: b.target_kind, target: b.target, kind: b.kind, value: winners.join(',') });
    } else {
      const counts = new Map<string, number>();
      for (const raw of b.rows) counts.set(raw, (counts.get(raw) ?? 0) + 1);
      const arr = [...counts.entries()].sort((a, b2) => b2[1] - a[1]);
      const top = arr[0];
      const second = arr[1];
      if (top && (!second || top[1] > second[1])) {
        tag.push({ target_kind: b.target_kind, target: b.target, kind: b.kind, value: top[0] });
      }
    }
  }

  // version tops
  const verBySong = new Map<string, Array<{ version: string; artist: string; n: number }>>();
  for (const r of verVotesRes.results ?? []) {
    const arr = verBySong.get(r.song_id) ?? [];
    arr.push({ version: r.version, artist: r.artist, n: Number(r.n) });
    verBySong.set(r.song_id, arr);
  }
  const tops: Array<{ song_id: string; version: string; artist: string; n: number }> = [];
  for (const [song_id, arr] of verBySong) {
    arr.sort((a, b) => b.n - a.n);
    const top = arr[0];
    if (top) tops.push({ song_id, version: top.version, artist: top.artist, n: top.n });
  }
  tops.sort((a, b) => a.song_id.localeCompare(b.song_id));

  return {
    tempo,
    tempoState: (tempoStateRes.results ?? []).map((r) => ({ song_id: r.song_id, tempo: r.tempo, locked: Boolean(r.locked) })),
    tag,
    multi,
    tops,
  };
}

export async function computePopularPlaysD1(db: D1DatabaseLike): Promise<Array<{ id: string; plays: number }>> {
  const res = await db
    .prepare('SELECT song_id AS id, SUM(plays) AS plays FROM tovcore_listen_songs GROUP BY song_id HAVING SUM(plays) > 0')
    .all<{ id: string; plays: number }>();
  return (res.results ?? []).map((r) => ({ id: r.id, plays: Number(r.plays) }));
}
