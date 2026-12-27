import { isPlaying } from './player';
import { canRefreshApp } from '../lib/app-update';
import { setKnownDataHashes } from './idbcache';

const version = import.meta.env.PUBLIC_APP_VERSION || '';
let pending = false;
let checking = false;
let dirty = false;
let reloading = false;
let lastCheck = 0;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;

const editing = () =>
  dirty ||
  !!document.activeElement?.matches(
    'input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=true]',
  ) ||
  !!document.querySelector('dialog[open]');

function refreshWhenSafe() {
  clearTimeout(refreshTimer);
  if (!pending || reloading) return;
  refreshTimer = setTimeout(() => {
    if (
      !canRefreshApp({
        pending,
        visible: document.visibilityState === 'visible',
        online: navigator.onLine,
        playing: isPlaying(),
        editing: editing(),
      })
    ) {
      return;
    }
    reloading = true;
    location.reload();
  }, 3000);
}

export async function triggerSilentUpdateCheck(force = false): Promise<'latest' | 'staged' | 'offline'> {
  refreshWhenSafe();
  if (!navigator.onLine) return 'offline';
  if (checking) return pending ? 'staged' : 'latest';
  if (!force && (document.visibilityState !== 'visible' || Date.now() - lastCheck < 60_000)) {
    return pending ? 'staged' : 'latest';
  }
  checking = true;
  lastCheck = Date.now();
  try {
    const response = await fetch('/app-version.json', { cache: 'no-store' });
    if (!response.ok) {
      return pending ? 'staged' : 'latest';
    }
    const data = await response.json();
    if (data?.dataHashes) setKnownDataHashes(data.dataHashes);
    if (
      version &&
      typeof data.version === 'string' &&
      /^[a-f0-9]{40}$/.test(data.version) &&
      data.version !== version
    ) {
      pending = true;
    }
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker
        .getRegistration()
        .then((r) => r?.update())
        .catch(() => {});
    }
    refreshWhenSafe();
    return pending ? 'staged' : 'latest';
  } catch {
    return 'offline';
  } finally {
    checking = false;
  }
}

if (typeof window !== 'undefined' && import.meta.env.PROD && version) {
  document.addEventListener('input', (e) => {
    const target = e.target as HTMLElement;
    if (
      target.matches(
        'textarea, [contenteditable=true], input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=button]):not([type=submit])',
      )
    ) {
      dirty = true;
    }
  });
  document.addEventListener('astro:after-swap', () => {
    dirty = false;
  });
  document.addEventListener('astro:page-load', () => {
    void triggerSilentUpdateCheck(false);
  });
  document.addEventListener('visibilitychange', () => {
    void triggerSilentUpdateCheck(false);
  });
  addEventListener('pageshow', () => {
    void triggerSilentUpdateCheck(false);
  });
  addEventListener('online', () => {
    lastCheck = 0;
    void triggerSilentUpdateCheck(false);
  });
  addEventListener('tovcore:player', refreshWhenSafe);
  document.addEventListener('focusout', refreshWhenSafe);
  setInterval(() => {
    void triggerSilentUpdateCheck(false);
  }, 60_000);
  void triggerSilentUpdateCheck(false);
}
