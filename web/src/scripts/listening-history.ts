import { recentTracks, withRecentTrack, type RecentTrack } from '../lib/listening-history';

const KEY = 'tovcore:listening-history';
const CLEAR_KEY = 'tovcore:listening-cleared-at';

let history: RecentTrack[] = [];
let clearedAt = 0;

try {
  history = recentTracks(JSON.parse(localStorage.getItem(KEY) || 'null'));
  clearedAt = Number(localStorage.getItem(CLEAR_KEY) || '0') || 0;
} catch {}

export const listeningHistory = () => history.map((x) => ({ ...x }));
export const listeningClearedAt = () => clearedAt;

function changed(source: 'local' | 'cloud' = 'local') {
  window.dispatchEvent(new CustomEvent('tovcore:history', { detail: { source } }));
}

export function recordListening(track: Pick<RecentTrack, 'id' | 't' | 'a'>) {
  history = withRecentTrack(history, track);
  try { localStorage.setItem(KEY, JSON.stringify(history)); } catch {}
  changed('local');
}

export function clearListeningHistory() {
  history = [];
  clearedAt = Date.now();
  try {
    localStorage.removeItem(KEY);
    localStorage.setItem(CLEAR_KEY, String(clearedAt));
  } catch {}
  changed('local');
}

export function mergeCloudListeningHistory(remote: unknown, remoteClearAt = 0) {
  if (typeof remoteClearAt === 'number' && remoteClearAt > clearedAt) {
    clearedAt = remoteClearAt;
    try { localStorage.setItem(CLEAR_KEY, String(clearedAt)); } catch {}
  }
  const remoteValid = recentTracks(remote);
  const combined = [...history, ...remoteValid]
    .filter((x) => x.at > clearedAt)
    .sort((a, b) => b.at - a.at);
  const next = recentTracks(combined);
  const prevSig = JSON.stringify(history);
  const nextSig = JSON.stringify(next);
  if (prevSig !== nextSig) {
    history = next;
    try {
      if (history.length) localStorage.setItem(KEY, JSON.stringify(history));
      else localStorage.removeItem(KEY);
    } catch {}
    changed('cloud');
  }
}

window.addEventListener('storage', (e) => {
  if (e.key !== KEY && e.key !== CLEAR_KEY && e.key !== null) return;
  try {
    history = recentTracks(JSON.parse(localStorage.getItem(KEY) || 'null'));
    clearedAt = Number(localStorage.getItem(CLEAR_KEY) || '0') || 0;
  } catch {
    history = [];
  }
  changed('cloud');
});
