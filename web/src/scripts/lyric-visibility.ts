/** Per-song overlay preference; embedded video captions are never changed here. */
const PREFIX = 'tovcore:lyrics-hidden:';
// Requested default for CityAlight's bilingual video; listeners can restore it.
const DEFAULT_HIDDEN = new Set(['yt-ef4cp_6yE2Y']);
const overrides = new Map<string, boolean>();
export function lyricsHidden(id?: string | null): boolean {
  if (!id) return false;
  if (overrides.has(id)) return overrides.get(id)!;
  try {
    const saved = localStorage.getItem(PREFIX + id);
    if (saved === '1' || saved === '0') return saved === '1';
  } catch {}
  return DEFAULT_HIDDEN.has(id);
}
export function setLyricsHidden(id: string, hidden: boolean) {
  if (!id) return;
  overrides.set(id, hidden);
  try { localStorage.setItem(PREFIX + id, hidden ? '1' : '0'); } catch {}
  globalThis.dispatchEvent?.(new Event('tovcore:lyric-visibility'));
}
if (typeof window !== 'undefined') window.addEventListener('storage', (event) => {
  if (event.key === null || event.key.startsWith(PREFIX)) {
    overrides.clear();
    window.dispatchEvent(new Event('tovcore:lyric-visibility'));
  }
});
