/** app.ts 拆分：TovCoreSpotifyV2 方法第 4 组（纯搬移，经 app.ts 挂到原型上）。 */
import { coverColors } from '../../../shared/covers.ts';
import { UNDO_SECONDS } from '../../../shared/reco-rules.ts';
import { type SongView } from '../corpus.ts';
import { ICON_PLAY, ICON_PAUSE, ICON_PREV, ICON_NEXT, ICON_SHUFFLE, ICON_REPEAT, ICON_REPEAT_ONE, ICON_QUEUE, ICON_PLUS, ICON_DEVICE_SPEAKER, ICON_PIN, ICON_CAMERA_FINDER, ICON_CAST, svgHome, svgSearch, svgLibrary, svgCuratedTab, ICON_PLAYLIST_ADD, ICON_PLAYLIST_CHECK, ICON_BLOCK_SONG, svgSaveState, LIKED_SONGS_URI, esc, fmtTime } from './helpers.ts';
import { transportRow, scrubRow, playButton, miniProgress } from './player-controls.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';

export class AppMethods04 {

  // ==========================================================================
  // Root Spotify Spatial Renderer
  // ==========================================================================
  renderInlineToastHtml(this: TovCoreSpotifyV2): string {
    if (!this.toastText) return '';
    const canUndo =
      this.undoState && (Date.now() - this.undoState.atMs) / 1000 <= UNDO_SECONDS;
    return `<div class="toast-banner" style="margin-top:8px;">
      <span>${esc(this.toastText)}</span>
      <div style="display:flex;gap:8px;align-items:center;">
        ${canUndo ? `<button class="btn-pill primary" style="min-height:38px;padding:0 10px;font-size:12px;" data-act="reco-undo">${this.t('撤销', 'Undo')}</button>` : ''}
        <button class="icon-44" style="width:40px;height:40px;" data-act="dismiss-toast">✕</button>
      </div>
    </div>`;
  }

  renderFloatingToastHtml(this: TovCoreSpotifyV2): string {
    const canUndo =
      this.undoState && (Date.now() - this.undoState.atMs) / 1000 <= UNDO_SECONDS;
    if (
      !this.toastText ||
      !(this.feedOpen || this.mobileSheetOpen) ||
      this.actionSheetSongId ||
      this.stopChoiceSongId ||
      this.feedDrawerOpen
    ) {
      return '';
    }
    return `<div class="toast-banner toast-floating">
      <span>${esc(this.toastText)}</span>
      <div style="display:flex;gap:8px;align-items:center;flex-shrink:0;">
        ${canUndo ? `<button class="btn-pill primary" style="min-height:38px;padding:0 10px;font-size:12px;" data-act="reco-undo">${this.t('撤销', 'Undo')}</button>` : ''}
        <button class="icon-44" style="width:40px;height:40px;" data-act="dismiss-toast">✕</button>
      </div>
    </div>`;
  }

  renderOverlaysHtml(this: TovCoreSpotifyV2): string {
    return `
      ${this.actionSheetSongId ? this.renderTrackActionSheet() : ''}
      ${this.playlistPickerSongId ? this.renderPlaylistPickerModal() : ''}
      ${this.stopChoiceSongId ? this.renderStopChoiceSheet() : ''}
      ${this.createSheetOpen ? this.renderCreateActionSheet() : ''}
      ${this.importModalOpen ? this.renderImportLinkModal() : ''}
      ${this.pwaInstallGuideOpen ? this.renderPwaInstallGuideModal() : ''}
      ${this.tvCastModalOpen ? this.renderTvCastModal() : ''}
      ${this.groupLive.renderBannerHtml(this.uiLang)}
      ${this.groupLive.renderModalHtml(this.uiLang)}
      ${this.projectorOpen ? this.renderProjectorModal() : ''}
    `;
  }

  render(this: TovCoreSpotifyV2): void {
    const root = document.getElementById('app');
    if (!root) return;

    const cur = this.nowPlaying;
    const totalQueued =
      this.userQueue.length + Math.max(0, this.contextQueue.length - this.contextIdx - 1);
    const miniColors = cur ? coverColors(cur.title, cur.artist) : ['#281E46', '#4A3482'];

    const nextHtml = `
      <div class="sp-shell">
        <div class="sp-workspace">
          <!-- DESKTOP LEFT ISLAND: Navigation + Your Library -->
          <aside class="sp-left-rail" aria-label="Sidebar Library">
            <div class="sp-island" style="display:flex;flex-direction:column;gap:4px;">
              ${
                this.corpus.iosYoutubeOnly
                  ? `<button class="lib-row ${this.route === 'home' && !this.feedOpen ? 'active' : ''}" data-act="nav" data-route="home">
                      ${svgHome(this.route === 'home' && !this.feedOpen)}
                      <strong style="font-size:15px;">${this.t('歌评', 'Reviews')}</strong>
                    </button>
                    <button class="lib-row ${this.route === 'search' && !this.feedOpen ? 'active' : ''}" data-act="nav" data-route="search">
                      ${svgSearch(this.route === 'search' && !this.feedOpen)}
                      <strong style="font-size:15px;">${this.t('选歌', 'Pick')}</strong>
                    </button>
                    <button class="lib-row ${(this.route === 'curated' || this.feedOpen) ? 'active' : ''}" data-act="nav" data-route="curated">
                      ${svgCuratedTab(this.route === 'curated' || this.feedOpen)}
                      <strong style="font-size:15px;">${this.t('探索', 'Explore')}</strong>
                    </button>`
                  : `<button class="lib-row ${this.route === 'home' && !this.feedOpen ? 'active' : ''}" data-act="nav" data-route="home">
                      ${svgHome(this.route === 'home' && !this.feedOpen)}
                      <strong style="font-size:15px;">${this.t('首页', 'Home')}</strong>
                    </button>
                    <button class="lib-row ${this.route === 'search' ? 'active' : ''}" data-act="nav" data-route="search">
                      ${svgSearch(this.route === 'search')}
                      <strong style="font-size:15px;">${this.t('搜索', 'Search')}</strong>
                    </button>
                    <button class="lib-row ${this.feedOpen ? 'active' : ''}" data-act="open-feed">
                      ${svgCuratedTab(this.feedOpen)}
                      <strong style="font-size:15px;">${this.t('沉浸播放流', 'Worship Feed')}</strong>
                    </button>`
              }
            </div>

            <div class="sp-island sp-lib-island">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <div style="display:flex;align-items:center;gap:10px;color:var(--text-secondary);">
                  ${svgLibrary(false)}
                  <strong style="font-size:15px;">${this.t('你的音乐库', 'Your Library')}</strong>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <button class="icon-44" data-act="quick-new-playlist" title="${this.t('新建歌单', 'Create Playlist')}" aria-label="Create Playlist">${ICON_PLUS}</button>
                </div>
              </div>
              <div class="sp-lib-list">
                ${this.renderLibraryItems()}
              </div>
              <div style="border-top:1px solid var(--divider);padding-top:10px;display:flex;align-items:center;gap:8px;">
                <button class="lib-row ${this.route === 'account' ? 'active' : ''}" data-act="nav" data-route="account" style="flex:1;min-width:0;min-height:44px;">
                  <span class="sp-avatar-btn">${esc(this.avatarInitial())}</span>
                  <div style="min-width:0;">
                    <div style="font-weight:700;font-size:13px;">${this.t('设置与离线包', 'Settings & Offline')}</div>
                    <div style="font-size:11px;color:var(--text-secondary);">${this.t('账号、离线包与更新', 'Account, offline & updates')}</div>
                  </div>
                </button>
                <button class="btn-pill" style="min-height:38px;padding:0 10px;font-size:12px;" data-act="check-update">
                  ${this.t('检查更新', 'Check for Updates')}
                </button>
              </div>
            </div>
          </aside>

          <!-- CENTER STAGE -->
          <main class="sp-center-stage">
            <!-- Desktop Top Bar (Hidden on Mobile!) -->
            <header class="sp-desktop-topbar">
              <form id="sp-top-search-form" class="sp-search-pill">
                <span style="color:var(--text-secondary);display:flex;">${svgSearch(false)}</span>
                <input
                  id="sp-search-input"
                  type="search"
                  value="${esc(this.searchQuery)}"
                  placeholder="${this.t('搜歌名、歌手、歌词、经文，或粘贴链接', 'Songs, artists, lyrics, Scripture, or paste URLs')}"
                />
                ${this.searchQuery ? `<button type="button" class="icon-44" style="width:40px;height:40px;" data-act="clear-search" aria-label="Clear">✕</button>` : ''}
              </form>
              <div style="display:flex;align-items:center;gap:8px;">
                <button class="btn-pill" data-act="toggle-lang">${this.uiLang === 'en' ? '中文' : 'EN'}</button>
                <button class="sp-avatar-btn" data-act="nav" data-route="account" title="${this.t('个人与设置', 'Profile & Settings')}">${esc(this.avatarInitial())}</button>
              </div>
            </header>

            <!-- Mobile Home Sticky Filter Chips Header (Spotify Android Exact Top Bar!) -->
            ${
              this.route === 'home'
                ? `<div class="mob-home-topbar">
                    <button class="sp-avatar-btn" data-act="nav" data-route="account" aria-label="Profile & Settings">${esc(this.avatarInitial())}</button>
                    <button class="sp-chip ${this.homeChip === 'all' ? 'active' : ''}" data-act="home-chip" data-chip="all">${this.t('全部', 'All')}</button>
                    <button class="sp-chip ${this.homeChip === 'zh' ? 'active' : ''}" data-act="home-chip" data-chip="zh">${this.t('华语敬拜', 'Chinese Worship')}</button>
                    <button class="sp-chip ${this.homeChip === 'en' ? 'active' : ''}" data-act="home-chip" data-chip="en">${this.t('英文圣诗', 'English Hymns')}</button>
                    <button class="sp-chip ${this.homeChip === 'bible' ? 'active' : ''}" data-act="home-chip" data-chip="bible">${this.t('经文诗歌', 'Scripture Songs')}</button>
                  </div>`
                : ''
            }

            <div class="sp-content">
              <div id="sp-toast-slot">${this.renderInlineToastHtml()}</div>
              ${this.route === 'home' ? this.renderHomeStage() : ''}
              ${this.route === 'search' ? this.renderSearchStage() : ''}
              ${this.route === 'library' ? this.renderMobileLibraryStage() : ''}
              ${this.route === 'curated' ? this.renderCuratedStage() : ''}
              ${this.route === 'context' ? this.renderContextStage() : ''}
              ${this.route === 'artist' ? this.renderArtistStage() : ''}
              ${this.route === 'account' ? this.renderAccountStage() : ''}
            </div>
          </main>

          <!-- DESKTOP RIGHT ISLAND -->
          <aside class="sp-right-rail" aria-label="Now Playing">
            ${this.renderNowPlayingAndQueueContent(totalQueued)}
          </aside>
        </div>

        <!-- DESKTOP BOTTOM TRANSPORT BAR (Hidden in iOS App Store 5.2.3 Review Mode) -->
        ${
          this.corpus.iosYoutubeOnly
            ? ''
            : `<footer class="sp-desktop-bar">
          ${
            cur
              ? `<div style="display:flex;align-items:center;gap:12px;min-width:0;">
                  <img src="${this.coverUri(cur.title, cur.artist, true)}" alt="" class="track-thumb" style="width:56px;height:56px;" />
                  <div style="min-width:0;flex:1;">
                    <div class="track-title">${esc(this.songTitle(cur))}</div>
                    <button class="track-artist-link" data-act="open-artist" data-idx="${cur.artistIdx}">${esc(this.songArtist(cur))}</button>
                  </div>
                  <button class="icon-44" data-act="open-stop-choice" data-id="${esc(cur.id)}" title="${this.t('不再播放 / 少推', 'Never Play / Play Less')}" aria-label="Hide or Less">${ICON_BLOCK_SONG}</button>
                  <button class="icon-44 ${this.countPlaylistsContaining(cur.id) > 0 ? 'fav-active' : ''}" data-act="open-pl-picker" data-id="${esc(cur.id)}" title="${this.t('加入歌单', 'Add to Playlist')}" aria-label="Add to Playlist">${this.countPlaylistsContaining(cur.id) > 0 ? ICON_PLAYLIST_CHECK : ICON_PLAYLIST_ADD}</button>
                  <button class="icon-44" data-act="fav" data-id="${esc(cur.id)}" aria-label="Save">${svgSaveState(this.store.state.reactions.favorite.has(cur.id), 22)}</button>
                </div>`
              : `<div></div>`
          }

          <div class="bar-center">
            <div class="bar-transport">
              ${transportRow({ playing: this.playback.playing, shuffle: this.shuffleOn, repeat: this.repeatMode })}
            </div>
            ${scrubRow({ posSec: this.playback.positionSec, durSec: this.playback.durationSec, sliderId: 'sp-scrub-slider', posId: 'sp-pos-text', durId: 'sp-dur-text', layout: 'inline' })}
          </div>

          <div style="display:flex;justify-content:flex-end;align-items:center;gap:6px;">
            ${
              cur && cur.audioId && cur.youtubeId && !this.corpus.iosYoutubeOnly
                ? `<button class="btn-pill" style="min-height:38px;padding:0 10px;font-size:12px;" data-act="toggle-source">${this.preferYoutube ? 'MP3' : 'MV'}</button>`
                : ''
            }
            <button class="icon-44 ${this.rightMode === 'queue' ? 'fav-active' : ''}" data-act="right-mode" data-mode="${this.rightMode === 'queue' ? 'review' : 'queue'}" title="${this.t('播放队列', 'Queue')}" aria-label="Queue">${ICON_QUEUE}</button>
            <button class="btn-pill" style="min-height:38px;padding:0 12px;font-size:12px;" data-act="open-tv-cast-now">${this.t('电视', 'TV')}</button>
            <button class="icon-44" data-act="open-projector" title="${this.t('全屏投屏', 'Fullscreen Projection')}" aria-label="Projector">${ICON_CAST}</button>
          </div>
        </footer>`
        }

        <!-- MOBILE SPOTIFY FLOATING DYNAMIC-TINTED MINI-PLAYER (Hidden in iOS App Store 5.2.3 Review Mode) -->
        ${
          cur && !this.corpus.iosYoutubeOnly
            ? `<div id="sp-mobile-mini" class="sp-mobile-mini" style="background:linear-gradient(90deg, ${miniColors[0]} 0%, ${miniColors[1]} 100%);">
                <img src="${this.coverUri(cur.title, cur.artist, true)}" alt="" class="track-thumb" style="width:40px;height:40px;border-radius:4px;" data-act="open-mobile-sheet" />
                <button class="track-main" data-act="open-mobile-sheet" style="gap:1px;">
                  <span class="track-title" style="font-size:13.5px;font-weight:700;color:#FFFFFF;">${esc(this.songTitle(cur))}</span>
                  <span class="track-meta" style="font-size:12px;color:rgba(255,255,255,0.78);">${esc(this.songArtist(cur))}</span>
                </button>
                <button class="icon-44" style="width:40px;height:40px;color:#fff;" data-act="open-projector" aria-label="Device & Projector">${ICON_DEVICE_SPEAKER}</button>
                <button class="icon-44" style="width:38px;height:38px;color:#fff;" data-act="fav" data-id="${esc(cur.id)}" aria-label="Save">${svgSaveState(this.store.state.reactions.favorite.has(cur.id), 22)}</button>
                ${playButton(this.playback.playing, 'mini')}
                ${miniProgress(this.playback.positionSec, this.playback.durationSec, 'sp-mini-prog')}
              </div>`
            : ''
        }

        <!-- MOBILE NAVIGATION BAR (iOS 5.2.3: 3 Tabs 歌评 | 选歌 | 探索; Others: 5 Tabs) -->
        <nav class="sp-mobile-tabs" aria-label="Mobile Navigation" ${this.corpus.iosYoutubeOnly ? 'style="grid-template-columns:repeat(3,1fr);"' : ''}>
          ${
            this.corpus.iosYoutubeOnly
              ? `<button class="sp-mob-tab ${this.route === 'home' && !this.feedOpen ? 'active' : ''}" data-act="nav" data-route="home" aria-label="${this.t('歌评', 'Reviews')}" title="${this.t('歌评', 'Reviews')}">
                  ${svgHome(this.route === 'home' && !this.feedOpen)}
                  <span>${this.t('歌评', 'Reviews')}</span>
                </button>
                <button class="sp-mob-tab ${['search', 'library', 'context', 'artist'].includes(this.route) && !this.feedOpen ? 'active' : ''}" data-act="nav" data-route="search" aria-label="${this.t('选歌', 'Pick')}" title="${this.t('选歌', 'Pick')}">
                  ${svgSearch(['search', 'library', 'context', 'artist'].includes(this.route) && !this.feedOpen)}
                  <span>${this.t('选歌', 'Pick')}</span>
                </button>
                <button class="sp-mob-tab ${(this.route === 'curated' || this.feedOpen) ? 'active' : ''}" data-act="nav" data-route="curated" aria-label="${this.t('探索', 'Explore')}" title="${this.t('探索', 'Explore')}">
                  ${svgCuratedTab(this.route === 'curated' || this.feedOpen)}
                  <span>${this.t('探索', 'Explore')}</span>
                </button>`
              : `<button class="sp-mob-tab ${this.route === 'home' && !this.feedOpen ? 'active' : ''}" data-act="nav" data-route="home" aria-label="${this.t('主页', 'Home')}" title="${this.t('主页', 'Home')}">
                  ${svgHome(this.route === 'home' && !this.feedOpen)}
                  <span>${this.t('主页', 'Home')}</span>
                </button>
                <button class="sp-mob-tab ${this.route === 'search' && !this.feedOpen ? 'active' : ''}" data-act="nav" data-route="search" aria-label="${this.t('搜索', 'Search')}" title="${this.t('搜索', 'Search')}">
                  ${svgSearch(this.route === 'search' && !this.feedOpen)}
                  <span>${this.t('搜索', 'Search')}</span>
                </button>
                <button class="sp-mob-tab ${['library', 'context', 'artist'].includes(this.route) && !this.feedOpen ? 'active' : ''}" data-act="nav" data-route="library" aria-label="${this.t('音乐库', 'Your Library')}" title="${this.t('音乐库', 'Your Library')}">
                  ${svgLibrary(['library', 'context', 'artist'].includes(this.route) && !this.feedOpen)}
                  <span>${this.t('音乐库', 'Your Library')}</span>
                </button>
                <button class="sp-mob-tab ${this.feedOpen ? 'active' : ''}" data-act="open-feed" aria-label="${this.t('播放流', 'Feed')}" title="${this.t('播放流', 'Feed')}">
                  ${svgCuratedTab(this.feedOpen)}
                  <span>${this.t('播放流', 'Feed')}</span>
                </button>
                <button class="sp-mob-tab ${this.createSheetOpen ? 'active' : ''}" data-act="open-create-sheet" aria-label="${this.t('创建', 'Create')}" title="${this.t('创建', 'Create')}">
                  ${ICON_PLUS}
                  <span>${this.t('创建', 'Create')}</span>
                </button>`
          }
        </nav>
      </div>

      ${this.feedOpen ? this.renderImmersiveFeedOverlay() : ''}
      ${this.mobileSheetOpen ? `<div id="sp-mobile-sheet" class="sp-fullscreen-sheet" style="${this.mobileSheetGradientStyle()}">${this.renderMobileFullscreenPlayer(totalQueued)}</div>` : ''}
      <div id="sp-overlays-slot">${this.renderOverlaysHtml()}</div>
      <div id="sp-toast-floating-slot">${this.renderFloatingToastHtml()}</div>
    `;

    this.applyRootHtmlPreservingFeedVideo(root, nextHtml);
    this.bindEvents(root);
    if (this.mobileSheetOpen || this.feedOpen) {
      requestAnimationFrame(() => this.syncNativeSheetBridge());
    }
  }

  extractEmbedVid(this: TovCoreSpotifyV2, src: string | null | undefined): string {
    if (!src) return '';
    const m = src.match(/\/embed\/([^?&/"']+)/);
    return m?.[1] || '';
  }

  applyRootHtmlPreservingFeedVideo(this: TovCoreSpotifyV2, root: HTMLElement, html: string): void {
    if (
      typeof document !== 'undefined' &&
      typeof document.createElement === 'function' &&
      typeof root.querySelector === 'function'
    ) {
      const liveFeed = root.querySelector<HTMLElement>('#im-feed-root');
      const liveSlot = liveFeed?.querySelector<HTMLElement>('#im-feed-video-slot') ?? null;
      const liveIfr =
        liveSlot?.querySelector<HTMLIFrameElement>('iframe[src*="youtube-nocookie.com/embed/"]') ?? null;
      const liveVid = this.extractEmbedVid(liveIfr?.getAttribute('src'));
      if (liveFeed && liveSlot && liveIfr && liveVid) {
        const tpl = document.createElement('template');
        if (tpl && 'content' in tpl && tpl.content) {
          tpl.innerHTML = html;
          const nextFeed = tpl.content.querySelector<HTMLElement>('#im-feed-root');
          const nextSlot = nextFeed?.querySelector<HTMLElement>('#im-feed-video-slot') ?? null;
          const nextIfr =
            nextSlot?.querySelector<HTMLIFrameElement>('iframe[src*="youtube-nocookie.com/embed/"]') ?? null;
          const nextVid = this.extractEmbedVid(nextIfr?.getAttribute('src'));
          if (
            nextFeed &&
            nextSlot &&
            nextIfr &&
            nextVid === liveVid &&
            liveFeed.classList.contains('im-land-overlay') === nextFeed.classList.contains('im-land-overlay')
          ) {
            const liveChain: Node[] = [];
            for (let cur: Node | null = liveSlot; cur; cur = cur.parentNode) {
              liveChain.push(cur);
              if (cur === root) break;
            }
            const nextChain: Node[] = [];
            for (let cur: Node | null = nextSlot; cur; cur = cur.parentNode) {
              nextChain.push(cur);
              if (cur === tpl.content) break;
            }
            if (
              liveChain[liveChain.length - 1] === root &&
              nextChain[nextChain.length - 1] === tpl.content &&
              liveChain.length === nextChain.length
            ) {
              for (let i = liveChain.length - 1; i >= 1; i--) {
                const lp = liveChain[i]!;
                const np = nextChain[i]!;
                const lc = liveChain[i - 1]!;
                const nc = nextChain[i - 1]!;
                if (lp !== root && lp instanceof HTMLElement && np instanceof HTMLElement) {
                  lp.className = np.className;
                  const st = np.getAttribute('style');
                  if (st !== null) lp.setAttribute('style', st);
                  else lp.removeAttribute('style');
                }
                while (lp.firstChild && lp.firstChild !== lc) {
                  lp.removeChild(lp.firstChild);
                }
                while (lc.nextSibling) {
                  lp.removeChild(lc.nextSibling);
                }
                while (np.firstChild && np.firstChild !== nc) {
                  lp.insertBefore(np.firstChild, lc);
                }
                while (nc.nextSibling) {
                  lp.appendChild(nc.nextSibling);
                }
              }
              liveSlot.className = nextSlot.className;
              const slotStyle = nextSlot.getAttribute('style');
              if (slotStyle !== null) liveSlot.setAttribute('style', slotStyle);
              else liveSlot.removeAttribute('style');
              return;
            }
          }
        }
      }
    }
    root.innerHTML = html;
  }

  mobileSheetGradientStyle(this: TovCoreSpotifyV2): string {
    if (!this.nowPlaying) return '';
    const [a, b] = coverColors(this.nowPlaying.title, this.nowPlaying.artist);
    return `background:linear-gradient(180deg, ${b} 0%, ${a} 44%, #121212 88%);`;
  }

  renderLibraryItems(this: TovCoreSpotifyV2): string {
    const favCount = this.store.state.reactions.favorite.size;
    const allPlaylists = [...this.store.state.playlists.values()].filter((p) => !p.deleted);
    const filtered = allPlaylists.filter(
      (p) => !this.libFilterQ || p.name.toLowerCase().includes(this.libFilterQ.toLowerCase()),
    );
    if (this.libSort === 'name') {
      filtered.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    } else {
      filtered.sort((a, b) => b.updatedSeq - a.updatedSeq);
    }

    return `
      <button class="lib-row ${this.route === 'context' && this.viewingPlaylistId === '__favorites__' ? 'active' : ''}" data-act="open-favorites">
        <img src="${LIKED_SONGS_URI}" alt="" />
        <div style="min-width:0;">
          <div class="track-title">${this.t('已点赞的诗歌', 'Liked Songs')}</div>
          <div class="track-meta"><span style="color:var(--primary);">${ICON_PIN}</span>${this.t('歌单', 'Playlist')} · ${favCount} ${this.t('首诗歌', 'songs')}</div>
        </div>
      </button>
      ${filtered
        .map((pl) => {
          const sampleSongs = pl.songIds
            .slice(0, 4)
            .map((id) => this.corpus.getSongById(id))
            .filter((x): x is SongView => Boolean(x));
          const art = this.mixCoverUri(pl.name, this.t('唱到', 'TovCore'), sampleSongs, false);
          return `<button class="lib-row ${this.route === 'context' && this.viewingPlaylistId === pl.playlistId ? 'active' : ''}" data-act="open-playlist" data-id="${esc(pl.playlistId)}">
            <img src="${art}" alt="" />
            <div style="min-width:0;">
              <div class="track-title">${esc(pl.name)}</div>
              <div class="track-meta">${this.t('歌单', 'Playlist')} · ${pl.songIds.length} ${this.t('首', 'songs')}</div>
            </div>
          </button>`;
        })
        .join('')}
    `;
  }

  // ==========================================================================
  // 1. HOME SCREEN (Spotify Exact: 2x4 Quick Grid + Horizontal Swipe Shelves)
  // ==========================================================================
  renderHomeStage(this: TovCoreSpotifyV2): string {
    // Build Spotify 2x4 Quick-Access Cards (Liked Songs + Playlists + Recent + Daily Mixes)
    const eightItems: Array<{ label: string; art: string; act: string; id: string }> = [];
    eightItems.push({
      label: this.t('我收藏的诗歌', 'Liked Songs'),
      art: LIKED_SONGS_URI,
      act: 'open-favorites',
      id: '',
    });

    for (const pl of [...this.store.state.playlists.values()].filter((p) => !p.deleted).slice(0, 3)) {
      const sample = pl.songIds
        .slice(0, 4)
        .map((id) => this.corpus.getSongById(id))
        .filter((x): x is SongView => Boolean(x));
      eightItems.push({
        label: pl.name,
        art: this.mixCoverUri(pl.name, '', sample, false),
        act: 'open-playlist',
        id: pl.playlistId,
      });
    }

    for (const rId of this.store.state.recentSongIds.slice(0, 2)) {
      const s = this.corpus.getSongById(rId);
      if (s && eightItems.length < 8) {
        eightItems.push({
          label: this.songTitle(s),
          art: this.coverUri(s.title, s.artist, true),
          act: 'play-single',
          id: s.id,
        });
      }
    }

    for (const m of this.dailyMixes) {
      if (eightItems.length >= 8) break;
      eightItems.push({
        label: this.t(m.titleZh, m.titleEn),
        art: this.mixCoverUri(this.t(m.titleZh, m.titleEn), m.badge, m.songs),
        act: 'open-mix',
        id: m.id,
      });
    }

    if (eightItems.length < 8) {
      for (const s of this.corpus.querySongs({
        minScore: 9.2,
        playableOnly: true,
        skipIds: this.store.state.reactions.skip,
        blockedArtists: this.store.state.artistPrefs.block,
        limit: 8,
      }).items) {
        if (eightItems.length >= 8) break;
        eightItems.push({
          label: this.songTitle(s),
          art: this.coverUri(s.title, s.artist, true),
          act: 'play-single',
          id: s.id,
        });
      }
    }

    // Filter shelves if a Home chip ('zh' | 'en' | 'bible') is active
    if (this.homeChip !== 'all') {
      const chipSongs =
        this.homeChip === 'bible'
          ? this.dailyMixes.find((m) => m.id === 'mix_scripture')?.songs || []
          : this.corpus.querySongs({
              lang: this.homeChip === 'en' ? 'en' : 'zh',
              minScore: 8.2,
              playableOnly: true,
              skipIds: this.store.state.reactions.skip,
              blockedArtists: this.store.state.artistPrefs.block,
              limit: 40,
            }).items;
      const chipTitle =
        this.homeChip === 'zh'
          ? this.t('华语深邃敬拜精选', 'Chinese Worship Picks')
          : this.homeChip === 'en'
            ? this.t('现代英文圣诗精选', 'English Hymns & Worship')
            : this.t('逐字圣经经文诗歌', 'Scripture Songs');

      return `
        <section class="shelf-sec" style="margin-top:4px;">
          <div class="sec-header">
            <h2 class="sec-title">${esc(chipTitle)}</h2>
          </div>
          <div class="track-list">
            ${chipSongs.map((s) => this.renderTrackRow(s)).join('')}
          </div>
        </section>
      `;
    }

    const recentSongs = this.store.state.recentSongIds
      .slice(0, 10)
      .map((id) => this.corpus.getSongById(id))
      .filter((s): s is SongView => Boolean(s));

    const topRated = this.corpus.querySongs({
      minScore: 9.0,
      playableOnly: true,
      skipIds: this.store.state.reactions.skip,
      blockedArtists: this.store.state.artistPrefs.block,
      limit: 12,
    }).items;
    const dicts = this.corpus.index?.dicts;
    const popularArtistIdxs = (this.corpus.index?.popularArtistIdxs || []).slice(0, 10);
    const listenNowPool = [
      ...(this.dailyMixes[0]?.songs.slice(0, 3) || []),
      ...(this.dailyMixes[1]?.songs.slice(0, 3) || []),
      ...(this.dailyMixes[2]?.songs.slice(0, 3) || []),
    ];
    const listenCols: SongView[][] = [];
    for (let i = 0; i + 3 <= listenNowPool.length; i += 3) {
      listenCols.push(listenNowPool.slice(i, i + 3));
    }

    return `
      <!-- Prominent 1-Tap Entry (iOS 5.2.3: Theological Review Intro; Others: Immersive Worship Feed) -->
      ${
        this.corpus.iosYoutubeOnly
          ? `<button class="sp-home-feed-entry" data-act="nav" data-route="curated">
              <div style="display:flex;align-items:center;gap:12px;min-width:0;">
                <span style="width:42px;height:42px;border-radius:10px;background:rgba(255,255,255,0.16);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">
                  ${svgCuratedTab(true)}
                </span>
                <div style="min-width:0;text-align:left;">
                  <div style="font-size:15.5px;font-weight:800;letter-spacing:-0.01em;color:#FFFFFF;">${this.t('唱到 · 基督教诗歌评鉴库', 'TovCore · Christian Song Review Library')}</div>
                  <div style="font-size:12px;color:rgba(255,255,255,0.82);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${this.t('4.28 万首圣诗四维神学评分 · 圣经经文对照 · 敬拜选曲参考', '42,800+ worship song theology reviews · Scripture references')}</div>
                </div>
              </div>
              <span class="sp-home-feed-play" aria-hidden="true">${ICON_NEXT}</span>
            </button>`
          : `<button class="sp-home-feed-entry" data-act="open-feed">
              <div style="display:flex;align-items:center;gap:12px;min-width:0;">
                <span style="width:42px;height:42px;border-radius:10px;background:rgba(255,255,255,0.16);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">
                  ${svgCuratedTab(true)}
                </span>
                <div style="min-width:0;">
                  <div style="font-size:15.5px;font-weight:800;letter-spacing:-0.01em;color:#FFFFFF;">${this.t('沉浸播放流 · 我的电台', 'Immersive Worship Feed')}</div>
                  <div style="font-size:12px;color:rgba(255,255,255,0.82);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${this.t('像抖音一样上下划切歌 · 可设音频/视频 · 中英筛选 · 同步歌词', 'Swipe vertically · Audio/Video · Chinese/English filter · Synced Lyrics')}</div>
                </div>
              </div>
              <span class="sp-home-feed-play" aria-hidden="true">${ICON_PLAY}</span>
            </button>`
      }

      <!-- Spotify Top 2x4 Tight Quick-Resume Cards -->
      <div class="quick-eight-grid">
        ${eightItems
          .map(
            (it) => `<button class="quick-card" data-act="${it.act}" data-id="${esc(it.id)}">
              <img src="${it.art}" alt="" />
              <span class="quick-card-title">${esc(it.label)}</span>
            </button>`,
          )
          .join('')}
      </div>

      ${this.renderNewlyAddedHomeShelf()}

      <!-- Spotify Exact "体验根据你的音乐品味打造的专属歌单 / 开始收听" 3-Row Swipeable Pager! -->
      ${
        listenCols.length > 0
          ? `<section class="shelf-sec" style="gap:8px;">
              <div>
                <div style="font-size:12px;color:#B3B3B3;font-weight:500;">${this.corpus.iosYoutubeOnly ? this.t('按神学维度与经文主题精选的诗歌评鉴', 'Curated theological reviews by Scripture & theme') : this.t('体验根据你的敬拜品味打造的专属歌单', 'Made for your worship taste')}</div>
                <h2 class="sec-title" style="margin-top:2px;">${this.corpus.iosYoutubeOnly ? this.t('精选神学评鉴', 'Featured Reviews') : this.t('开始收听', 'Start listening')}</h2>
              </div>
              <div class="listen-pager-scroll">
                ${listenCols
                  .map(
                    (col) => `<div class="listen-pager-col">
                      ${col.map((s) => this.renderTrackRow(s)).join('')}
                    </div>`,
                  )
                  .join('')}
              </div>
            </section>`
          : ''
      }

      <!-- Shelf 1: Made For You (Horizontal Scrollable 152dp Square Covers) -->
      <section class="shelf-sec">
        <div class="sec-header">
          <h2 class="sec-title">${this.t('为你打造', 'Made For You')}</h2>
        </div>
        <div class="h-shelf">
          ${this.dailyMixes
            .map((mix) => {
              const title = this.t(mix.titleZh, mix.titleEn);
              const sub = this.t(mix.subtitleZh, mix.subtitleEn);
              const art = this.mixCoverUri(title, mix.badge, mix.songs);
              return `<div class="shelf-card" data-act="open-mix" data-id="${esc(mix.id)}" style="cursor:pointer;">
                <div class="shelf-art-wrap">
                  <img src="${art}" alt="${esc(title)}" />
                  <button class="shelf-play-hover" data-act="play-mix" data-id="${esc(mix.id)}" aria-label="Play">${ICON_PLAY}</button>
                </div>
                <div class="shelf-caption-sub">${esc(sub)}</div>
              </div>`;
            })
            .join('')}
        </div>
      </section>

      <!-- Shelf 2: Recently Played (Horizontal Scrollable) -->
      ${
        recentSongs.length > 0
          ? `<section class="shelf-sec">
              <div class="sec-header">
                <h2 class="sec-title">${this.t('最近播放', 'Recently Played')}</h2>
                <button class="sec-link" data-act="clear-recent-plays">${this.t('清除', 'Clear')}</button>
              </div>
              <div class="h-shelf">
                ${recentSongs
                  .map(
                    (s) => `<button class="shelf-card" data-act="play-single" data-id="${esc(s.id)}">
                      <div class="shelf-art-wrap">
                        <img src="${this.coverUri(s.title, s.artist, false)}" alt="${esc(s.title)}" />
                      </div>
                      <div class="shelf-caption-title">${esc(this.songTitle(s))}</div>
                      <div class="shelf-caption-sub">${esc(this.songArtist(s))}</div>
                    </button>`,
                  )
                  .join('')}
              </div>
            </section>`
          : ''
      }

      <!-- Shelf 3: Your Favorite Worship Artists (Spotify Circular Artist Shelf!) -->
      <section class="shelf-sec">
        <div class="sec-header">
          <h2 class="sec-title">${this.t('你喜爱的敬拜音乐人', 'Your Favorite Worship Artists')}</h2>
        </div>
        <div class="h-shelf">
          ${popularArtistIdxs
            .map((aIdx) => {
              const name =
                this.uiLang === 'en' && dicts?.artistsEn[aIdx]
                  ? dicts.artistsEn[aIdx]!
                  : dicts?.artists[aIdx] || '';
              const sample = this.corpus.querySongs({ artistIdx: aIdx, limit: 4 }).items;
              const art = this.mixCoverUri(name, '', sample, true);
              return `<button class="shelf-card" style="align-items:center;text-align:center;" data-act="open-artist" data-idx="${aIdx}">
                <div class="shelf-art-wrap circle">
                  <img src="${art}" alt="${esc(name)}" />
                </div>
                <div class="shelf-caption-title" style="width:100%;text-align:center;">${esc(name)}</div>
                <div class="shelf-caption-sub" style="text-align:center;">${this.t('艺人', 'Artist')}</div>
              </button>`;
            })
            .join('')}
        </div>
      </section>

      <!-- Shelf 4: High-Theology Classics Horizontal Shelf -->
      <section class="shelf-sec">
        <div class="sec-header">
          <h2 class="sec-title">${this.t('神学深邃典藏', 'Theological Classics')}</h2>
        </div>
        <div class="h-shelf">
          ${topRated
            .map(
              (s) => `<button class="shelf-card" data-act="play-single" data-id="${esc(s.id)}">
                <div class="shelf-art-wrap">
                  <img src="${this.coverUri(s.title, s.artist, false)}" alt="${esc(s.title)}" />
                </div>
                <div class="shelf-caption-title">${esc(this.songTitle(s))}</div>
                <div class="shelf-caption-sub">${esc(this.songArtist(s))}</div>
              </button>`,
            )
            .join('')}
        </div>
      </section>
    `;
  }

  // ==========================================================================
  // 2. SEARCH SCREEN (Spotify Exact: Crisp White Search Box + Rotated-Art Tiles)
  // ==========================================================================
  renderSearchStage(this: TovCoreSpotifyV2): string {
    return `
      <div class="mob-screen-header">
        <div style="display:flex;align-items:center;gap:12px;">
          <button class="sp-avatar-btn" data-act="nav" data-route="account">${esc(this.avatarInitial())}</button>
          <h1 class="mob-screen-title">${this.corpus.iosYoutubeOnly ? this.t('选歌', 'Pick Songs') : this.t('搜索', 'Search')}</h1>
        </div>
        ${
          this.corpus.iosYoutubeOnly
            ? `<button class="btn-pill" style="min-height:36px;padding:0 12px;font-size:12.5px;" data-act="nav" data-route="library">${this.t('收藏与歌单', 'Library')}</button>`
            : `<button class="icon-44" style="color:#fff;margin-right:-8px;" data-act="nav" data-route="curated" aria-label="Scripture Finder">${ICON_CAMERA_FINDER}</button>`
        }
      </div>

      <!-- Spotify Iconic High-Contrast White Search Box -->
      <div class="sp-white-search-wrap">
        <form id="mob-search-form" class="sp-white-search-box">
          <span style="color:#121212;display:flex;">${svgSearch(false)}</span>
          <input
            id="mob-search-input"
            type="search"
            value="${esc(this.searchQuery)}"
            placeholder="${this.t('搜歌名、歌手、歌词、经文，或粘贴链接', 'Songs, artists, lyrics, Scripture, or paste URLs')}"
          />
          ${this.searchQuery ? `<button type="button" style="color:#121212;font-weight:800;padding:4px 8px;" data-act="clear-search">✕</button>` : ''}
        </form>
      </div>

      <div id="sp-search-results-slot" style="display:flex;flex-direction:column;gap:22px;">
        ${this.renderSearchBodyResults()}
      </div>
    `;
  }
}
