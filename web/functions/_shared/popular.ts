export type PopularArtist = { name: string; en: string; url: string; count: number; plays: number; avatar?: string };
export function rankArtists(rows: { id: string; plays: number }[], index: { songs: Record<string, string>; artists: Record<string, Omit<PopularArtist, 'plays'>> }): PopularArtist[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const artist = index.songs[row.id];
    if (artist && index.artists[artist] && Number.isFinite(row.plays) && row.plays > 0)
      totals.set(artist, (totals.get(artist) ?? 0) + row.plays);
  }
  return [...totals].map(([name, plays]) => ({ ...index.artists[name], plays }))
    .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name, 'en')).slice(0, 50);
}
