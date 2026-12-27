export const SEARCH_HISTORY_KEY = 'tovcore:search-history';
export const SEARCH_HISTORY_LIMIT = 8;

export function normalizeSearchHistory(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const items: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const query = entry.trim().replace(/\s+/g, ' ').slice(0, 120);
    const key = query.toLocaleLowerCase();
    if (!query || seen.has(key)) continue;
    seen.add(key);
    items.push(query);
    if (items.length === SEARCH_HISTORY_LIMIT) break;
  }
  return items;
}

export function recordSearch(history: unknown, query: string): string[] {
  const next = query.trim().replace(/\s+/g, ' ').slice(0, 120);
  if (!next) return normalizeSearchHistory(history);
  return normalizeSearchHistory([next, ...normalizeSearchHistory(history)]);
}

export function removeSearch(history: unknown, query: string): string[] {
  const key = query.trim().toLocaleLowerCase();
  return normalizeSearchHistory(history).filter((item) => item.toLocaleLowerCase() !== key);
}
