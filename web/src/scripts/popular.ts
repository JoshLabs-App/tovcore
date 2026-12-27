import type { PopularArtist } from '../../functions/_shared/popular';
export function loadPopular(root: HTMLElement, signal: AbortSignal) {
  const list = root.querySelector<HTMLElement>('[data-popular-list]');
  const status = root.querySelector<HTMLElement>('[data-popular-status]');
  const en = () => document.documentElement.dataset.lang === 'en';
  const refresh = async () => {
    if (document.hidden || signal.aborted) return;
    try {
      const response = await fetch('/api/popular', { signal });
      if (!response.ok) throw new Error('popular');
      const { artists } = await response.json() as { artists: PopularArtist[] };
      if (signal.aborted || !list || !status) return;
      list.replaceChildren(...artists.map(a => {
        const li = document.createElement('li'), link = document.createElement('a'), count = document.createElement('span');
        link.className = 'tag chip'; link.href = a.url;
        const zh = document.createElement('span'), english = document.createElement('span');
        zh.className = 'i-zh'; zh.lang = 'zh-Hans'; zh.textContent = a.name; english.className = 'i-en'; english.lang = 'en'; english.textContent = a.en;
        count.textContent = String(a.plays);
        if (a.avatar) {
          const img = document.createElement('img');
          img.className = 'av-xs'; img.src = a.avatar; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.width = 22; img.height = 22;
          link.append(img);
        }
        link.append(zh, english, ' ', count); li.append(link); return li;
      }));
      status.hidden = artists.length > 0;
      status.textContent = en() ? 'No plays yet.' : '暂无有效播放记录。';
    } catch {
      if (!signal.aborted && status && !list?.children.length) status.textContent = en() ? 'Unable to load. Please try again later.' : '暂时无法读取，请稍后重试。';
    }
  };
  void refresh();
  const timer = window.setInterval(() => void refresh(), 60_000);
  document.addEventListener('visibilitychange', () => void refresh(), { signal });
  signal.addEventListener('abort', () => clearInterval(timer), { once: true });
}
