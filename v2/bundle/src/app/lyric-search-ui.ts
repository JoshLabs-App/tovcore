/**
 * 搜索页：结果区（歌名 / 歌手 / 经文 / 主题 / 快慢歌）+ 按歌词片段找歌。
 * 歌词检索原理与索引格式见 v2/shared/lyric-search.ts；这里只管界面和状态：
 *   - 歌名搜不到时自动去歌词里找；歌名有结果时，结果下方给「在歌词里找」按钮（不自动下载索引，省流量）
 *   - 结果显示匹配到的那一句歌词；索引没取到（断网）给重试
 */
import { esc } from './helpers.ts';
import { matchSearchRefs, searchEmptyHtml } from './search-refs.ts';
import { LyricSearcher, findLyricSnippet, lyricGrams, lyricNorm, type LyricHit } from '../../../shared/lyric-search.ts';
import { SONG_KEY_NAMES, parseSongKeys, songKeyLabel, type SongKeyTable } from '../../../shared/song-keys.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';

export interface LyricSearchState {
  query: string;
  status: 'loading' | 'ok' | 'short' | 'error';
  hits: LyricHit[];
  total: number;
}

export interface SongKeyState {
  status: 'idle' | 'loading' | 'ok' | 'error';
  table: SongKeyTable | null;
}

let autoTimer: ReturnType<typeof setTimeout> | null = null;

export class AppMethods14 {
  /** 只重画搜索结果区（歌词检索回来时用，不动输入框，免得打字被打断） */
  refreshSearchSlot(this: TovCoreSpotifyV2): void {
    if (this.route !== 'search' && !document.querySelector('#sp-search-results-slot')) return;
    const slot = document.querySelector<HTMLElement>('#sp-search-results-slot');
    if (!slot) return;
    slot.innerHTML = this.renderSearchBodyResults();
    this.bindActionsIn(slot);
  }

  /** 选了调性才下载调性表（一个文件）；失败给重试，不影响别的筛选 */
  async ensureSongKeys(this: TovCoreSpotifyV2): Promise<void> {
    if (this.songKeys.status === 'ok' || this.songKeys.status === 'loading') return;
    this.songKeys = { status: 'loading', table: null };
    this.refreshSearchSlot();
    let table: SongKeyTable | null = null;
    try {
      table = parseSongKeys(await this.corpus.lyricsFetchJson('keys.json'));
    } catch {
      table = null;
    }
    this.songKeys = table ? { status: 'ok', table } : { status: 'error', table: null };
    this.refreshSearchSlot();
  }

  renderSongKeyChips(this: TovCoreSpotifyV2): string {
    const en = this.uiLang === 'en';
    const chips = SONG_KEY_NAMES.map(
      (k) => `<button class="sp-chip ${this.searchKey === k ? 'active' : ''}" data-act="search-key" data-v="${k}">${songKeyLabel(k, en)}</button>`,
    ).join('');
    let note = '';
    if (this.searchKey) {
      const st = this.songKeys.status;
      if (st === 'loading') note = this.t('正在加载调性…', 'Loading keys…');
      else if (st === 'error')
        note = `${this.t('调性表没连上（可能是网络）。', 'Could not load keys (network?). ')}<button class="btn-pill" style="margin-left:8px;" data-act="search-key-retry">${this.t('重试', 'Retry')}</button>`;
      else {
        const n = this.songKeys.table?.total ?? 0;
        note = this.t(
          `调性是按歌词里的调号或录音算出来的估计（含关系小调），不是官方谱面；目前只标注了约 ${n.toLocaleString()} 首，还在陆续增加，没算过或把握不够的歌不会出现在这里`,
          `Keys are estimates from lyric-sheet markings or the recording (relative minors included), not official charts. About ${n.toLocaleString()} songs are labeled so far, more coming; songs not analyzed or too uncertain are left out`,
        );
      }
    }
    return `<div class="search-key" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <span class="lyric-note">${this.t('调性（估算）', 'Key (estimated)')}</span>${chips}
        ${note ? `<span class="lyric-note">${note}</span>` : ''}
      </div>`;
  }

  async runLyricSearch(this: TovCoreSpotifyV2, query: string): Promise<void> {
    const q = query.trim();
    if (!q) return;
    if (!this.lyricSearcher) {
      this.lyricSearcher = new LyricSearcher({
        fetchJson: (path) => this.corpus.lyricsFetchJson(path),
        rank: (id) => {
          const s = this.corpus.getSongById(id);
          return s ? (s.playable ? 100 : 0) + (s.score ?? 0) : -1;
        },
        verify: async (id, text) => {
          if (!this.corpus.getSongById(id)) return null; // 曲库里已经没有这首（下架 / 隐藏）
          const e = await this.corpus.loadStaticLyrics(id);
          if (e.fetchFailed) return undefined;
          const bodies = [...(e.l ?? []).map((x) => x.body), ...(e.t ?? []).map((x) => x.lrc)];
          if (!bodies.length) return undefined;
          for (const b of bodies) {
            const hit = findLyricSnippet(b || '', text);
            if (hit) return hit;
          }
          return null;
        },
      });
    }
    this.lyricSearch = { query: q, status: 'loading', hits: [], total: 0 };
    this.refreshSearchSlot();
    const res = await this.lyricSearcher.search(q);
    if (this.lyricSearch?.query !== q) return; // 期间换了搜索词
    this.lyricSearch =
      res.status === 'ok' ? { query: q, status: 'ok', hits: res.hits, total: res.total } : { query: q, status: res.status, hits: [], total: 0 };
    if (this.searchQuery.trim() === q) this.refreshSearchSlot();
  }

  renderLyricSearchSection(this: TovCoreSpotifyV2, autoWhenEmpty: boolean): string {
    const q = this.searchQuery.trim();
    if (lyricGrams(lyricNorm(q)).length === 0) return '';
    const st = this.lyricSearch?.query === q ? this.lyricSearch : null;
    if (!st) {
      if (autoWhenEmpty) {
        if (autoTimer) clearTimeout(autoTimer);
        autoTimer = setTimeout(() => {
          if (this.searchQuery.trim() === q && this.lyricSearch?.query !== q) void this.runLyricSearch(q);
        }, 450);
        return `<p class="lyric-note">${this.t('正在歌词里找…', 'Searching lyrics…')}</p>`;
      }
      return `<button class="btn-pill" style="align-self:flex-start;" data-act="lyric-search">${this.t(`在歌词里找「${esc(q)}」`, `Search lyrics for "${esc(q)}"`)}</button>`;
    }
    if (st.status === 'loading') return `<p class="lyric-note">${this.t('正在歌词里找…', 'Searching lyrics…')}</p>`;
    if (st.status === 'error') {
      return `<div class="lyric-note">${this.t('歌词检索没连上（可能是网络），不影响按歌名找歌。', 'Lyric search could not connect (network?). Title search still works.')}
        <button class="btn-pill" style="margin-left:8px;" data-act="lyric-search">${this.t('重试', 'Retry')}</button></div>`;
    }
    if (st.status === 'short') return '';
    const rows = st.hits
      .map((h) => ({ h, s: this.corpus.getSongById(h.id) }))
      .filter((x) => x.s)
      .map(({ h, s }) => `<div class="lyric-hit">${this.renderTrackRow(s!, true)}${h.snippet ? `<div class="lyric-snippet">${esc(h.snippet)}</div>` : ''}</div>`)
      .join('');
    if (!rows) return `<p class="lyric-note">${this.t(`歌词里也没有找到「${esc(q)}」。`, `No lyrics contain "${esc(q)}" either.`)}</p>`;
    return `<section class="shelf-sec">
      <div class="sec-header"><h2 class="sec-title" style="font-size:17px;">${this.t('歌词里有这句', 'Found in lyrics')}</h2>
        ${st.total > st.hits.length ? `<span class="lyric-note">${this.t(`共约 ${st.total} 首，显示最相关的 ${st.hits.length} 首`, `~${st.total} songs; showing top ${st.hits.length}`)}</span>` : ''}</div>
      <div class="track-list">${rows}</div>
    </section>`;
  }

  renderSearchBodyResults(this: TovCoreSpotifyV2): string {
    const dicts = this.corpus.index?.dicts;
    const hasFilter = this.selectedArtistIdx != null || this.selectedThemeIdx != null || this.selectedBookIdx != null;
    const hasActiveFilter = Boolean(this.searchQuery.trim()) || hasFilter || this.searchTempo !== 'all' || Boolean(this.searchKey);
    const tempoChips = `<div class="search-tempo" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <button class="sp-chip ${this.searchTempo === 'f' ? 'active' : ''}" data-act="search-tempo" data-v="f">${this.t('快歌', 'Upbeat')}</button>
        <button class="sp-chip ${this.searchTempo === 's' ? 'active' : ''}" data-act="search-tempo" data-v="s">${this.t('慢歌', 'Slow')}</button>
        ${this.searchTempo !== 'all' ? `<span class="lyric-note">${this.t('快 / 慢按「开场 · 赞美 / 敬拜 · 祷告」等聚会环节估算，不是实测速度', 'Upbeat / slow is estimated from service-position tags, not measured tempo')}</span>` : ''}
      </div>`;

    const keyChips = this.renderSongKeyChips();
    if (!hasActiveFilter) return `${tempoChips}${keyChips}${this.renderSearchBrowseSection()}`;
    const keyIds = this.searchKey && this.songKeys.status === 'ok' ? (this.songKeys.table!.byKey.get(this.searchKey) ?? new Set<string>()) : undefined;

    const result = this.corpus.querySongs({
      q: this.searchQuery,
      artistIdx: this.selectedArtistIdx,
      themeIdx: this.selectedThemeIdx,
      bookIdx: this.selectedBookIdx,
      tempo: this.searchTempo,
      onlyIds: keyIds,
      limit: 60,
    });
    const refs = !hasFilter ? matchSearchRefs(this.searchQuery, dicts) : [];
    const pick = (name: { zh: string; en: string } | undefined) => (name ? (this.uiLang === 'en' ? name.en : name.zh) : '');
    const labels: string[] = [];
    if (this.selectedBookIdx != null) labels.push(`${this.t('经文', 'Scripture')}：${pick(dicts?.books[this.selectedBookIdx])}`);
    if (this.selectedThemeIdx != null) labels.push(`${this.t('主题', 'Theme')}：${pick(dicts?.themes[this.selectedThemeIdx])}`);
    if (this.selectedArtistIdx != null) labels.push(`${this.t('歌手', 'Artist')}：${this.corpus.displayArtistName(dicts?.artists[this.selectedArtistIdx] || '', this.uiLang)}`);
    if (this.searchTempo !== 'all') labels.push(this.searchTempo === 'f' ? this.t('快歌', 'Upbeat') : this.t('慢歌', 'Slow'));
    if (this.searchKey) labels.push(`${this.t('调性', 'Key')}：${songKeyLabel(this.searchKey, this.uiLang === 'en')}（${this.t('估算', 'est.')}）`);
    const keyPending = Boolean(this.searchKey) && !keyIds; // 调性表还没到 / 没取到：先不显示「没有结果」
    const lyricAuto = Boolean(this.searchQuery.trim()) && result.items.length === 0 && !keyPending;

    return `
      ${tempoChips}
      ${keyChips}
      ${
        hasFilter || this.searchTempo !== 'all' || Boolean(this.searchKey)
          ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <span style="font-weight:700;color:var(--text-secondary);">${esc(labels.join(' · '))} · ${result.totalMatched.toLocaleString()} ${this.t('首', 'songs')}</span>
              <button class="btn-pill" data-act="reset-search-filters">✕ ${this.t('清除筛选', 'Clear Filter')}</button>
            </div>`
          : ''
      }
      ${
        refs.length > 0
          ? `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
              ${refs
                .map((r) => {
                  const name = this.uiLang === 'en' ? r.en : r.zh;
                  const label = r.kind === 'book' ? this.t(`按经文找：${name}`, `By Scripture: ${name}`) : this.t(`按主题找：${name}`, `By theme: ${name}`);
                  return `<button class="sp-chip" data-act="search-ref" data-kind="${r.kind}" data-idx="${r.idx}">${esc(label)}</button>`;
                })
                .join('')}
            </div>`
          : ''
      }
      ${
        keyPending
          ? ''
          : result.items.length > 0
          ? `<div class="track-list">${result.items.map((s) => this.renderTrackRow(s, true)).join('')}</div>`
          : `${searchEmptyHtml(this.searchQuery, refs.length > 0, this.uiLang === 'en')}`
      }
      ${this.renderLyricSearchSection(lyricAuto)}
      ${result.items.length === 0 ? this.renderSearchBrowseSection() : ''}
    `;
  }
}
