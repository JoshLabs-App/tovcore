/** app.ts 拆分：TovCoreSpotifyV2 方法第 5 组（纯搬移，经 app.ts 挂到原型上）。 */
import { hostBridge } from '../bridge.ts';
import { coverColors } from '../../../shared/covers.ts';
import { type SongView } from '../corpus.ts';
import { cleanImportedMetadata, parseImportInput } from '../../../../web/src/lib/ext-tracks.ts';
import { renderMcpAccountCard } from '../mcp-inbox.ts';
import { ICON_PLAY, ICON_PAUSE, ICON_SHUFFLE, ICON_BACK, ICON_PLUS, ICON_GRID_TOGGLE, svgSearch, svgCuratedTab, LIKED_SONGS_URI, esc, TILE_COLORS } from './helpers.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';
import { releaseLabel } from '../release-info.ts';

export class AppMethods05 {

  /** 搜索页默认内容：最近搜索 + 按主题 / 经文浏览（没输入、或搜不到时都显示） */
  renderSearchBrowseSection(this: TovCoreSpotifyV2): string {
    const dicts = this.corpus.index?.dicts;
    return `
      ${
        this.store.state.recentSearches.length > 0
          ? `<section class="shelf-sec">
              <div class="sec-header">
                <h2 class="sec-title" style="font-size:17px;">${this.t('最近搜索', 'Recent searches')}</h2>
                <button class="sec-link" data-act="clear-recent-searches">${this.t('清除', 'Clear')}</button>
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:8px;">
                ${this.store.state.recentSearches
                  .map(
                    (q) =>
                      `<button class="sp-chip" data-act="apply-recent-search" data-q="${esc(q)}">${esc(q)}</button>`,
                  )
                  .join('')}
              </div>
            </section>`
          : ''
      }

      <section class="shelf-sec">
        <div class="sec-header">
          <h2 class="sec-title" style="font-size:17px;">${this.t('浏览全部', 'Browse all')}</h2>
        </div>
        <div class="browse-tile-grid">
          ${(dicts?.themes || [])
            .slice(0, 12)
            .map((th, idx) => {
              const title = this.uiLang === 'en' ? th.en : th.zh;
              const cornerArt = this.coverUri(title, this.t('唱到', 'TovCore'), true);
              return `<button class="browse-tile" style="background:${TILE_COLORS[idx % TILE_COLORS.length]};" data-act="filter-theme" data-idx="${idx}">
                <span style="max-width:72%;">${esc(title)}</span>
                <img src="${cornerArt}" alt="" class="browse-tile-art" />
              </button>`;
            })
            .join('')}
          ${(dicts?.books || [])
            .slice(0, 8)
            .map((bk, idx) => {
              const title = this.uiLang === 'en' ? bk.en : bk.zh;
              const cornerArt = this.coverUri(title, 'Scripture', true);
              return `<button class="browse-tile" style="background:${TILE_COLORS[(idx + 4) % TILE_COLORS.length]};" data-act="filter-book" data-idx="${idx}">
                <span style="max-width:72%;">${esc(title)}</span>
                <img src="${cornerArt}" alt="" class="browse-tile-art" />
              </button>`;
            })
            .join('')}
        </div>
      </section>
    `;
  }


  // ==========================================================================
  // 3. YOUR LIBRARY SCREEN (Spotify Exact Header + Chips + Pinned Liked Songs)
  // ==========================================================================
  renderMobileLibraryStage(this: TovCoreSpotifyV2): string {
    const dicts = this.corpus.index?.dicts;
    const popularArtists = (this.corpus.index?.popularArtistIdxs || []).slice(0, 16);

    return `
      <div class="mob-screen-header">
        <div style="display:flex;align-items:center;gap:12px;">
          <button class="sp-avatar-btn" data-act="nav" data-route="account">${esc(this.avatarInitial())}</button>
          <h1 class="mob-screen-title">${this.t('音乐库', 'Your Library')}</h1>
        </div>
        <div style="display:flex;align-items:center;gap:4px;">
          <button class="icon-44" style="color:#fff;" data-act="nav" data-route="search" aria-label="Search">${svgSearch(false)}</button>
          <button class="icon-44" style="color:#fff;" data-act="open-create-sheet" aria-label="New Playlist">${ICON_PLUS}</button>
        </div>
      </div>

      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <button class="sp-chip ${this.libChip === 'playlists' ? 'active' : ''}" data-act="lib-chip" data-chip="playlists">${this.t('歌单', 'Playlists')}</button>
        <button class="sp-chip ${this.libChip === 'artists' ? 'active' : ''}" data-act="lib-chip" data-chip="artists">${this.t('艺人', 'Artists')}</button>
        <button class="btn-pill primary" style="min-height:38px;padding:0 12px;font-size:12.5px;margin-left:auto;" data-act="quick-new-playlist">＋ ${this.t('新建歌单', 'New Playlist')}</button>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:-6px;padding-bottom:6px;border-bottom:1px solid var(--divider);">
        <button class="sec-link" style="color:#fff;display:flex;align-items:center;gap:6px;" data-act="toggle-lib-sort">
          ⇅ ${this.libSort === 'recent' ? this.t('最近播放', 'Recents') : this.t('按名称排序', 'Alphabetical')}
        </button>
        <span style="color:#fff;display:inline-flex;">${ICON_GRID_TOGGLE}</span>
      </div>

      <div style="display:flex;flex-direction:column;gap:4px;margin-top:-10px;">
        ${
          this.libChip === 'playlists'
            ? this.renderLibraryItems()
            : popularArtists
                .map((aIdx) => {
                  const rawZh = dicts?.artists[aIdx] || '';
                  const name =
                    this.uiLang === 'en' && dicts?.artistsEn[aIdx]
                      ? dicts.artistsEn[aIdx]!
                      : rawZh;
                  const pref = this.store.getArtistPref(rawZh);
                  const prefBadge =
                    pref === 'block'
                      ? ` · <span style="color:var(--danger);">${this.t('已设为不播放', 'Blocked')}</span>`
                      : pref === 'less'
                        ? ` · <span style="color:#F6C98B;">${this.t('已设少推', 'Less')}</span>`
                        : '';
                  const sample = this.corpus.querySongs({ artistIdx: aIdx, limit: 4 }).items;
                  const art = this.mixCoverUri(name, '', sample, true);
                  return `<button class="lib-row" data-act="open-artist" data-idx="${aIdx}">
                    <img src="${art}" alt="" style="border-radius:50%;" />
                    <div>
                      <div class="track-title">${esc(name)}</div>
                      <div class="track-meta">${this.t('艺人', 'Artist')}${prefBadge}</div>
                    </div>
                  </button>`;
                })
                .join('')
        }
      </div>
    `;
  }

  // ==========================================================================
  // 4. PLAYLIST / MIX / ARTIST FULL-BLEED GRADIENT HERO SCREENS
  // ==========================================================================
  countPlaylistsContaining(this: TovCoreSpotifyV2, songId: string): number {
    if (!songId) return 0;
    let count = 0;
    for (const pl of this.store.state.playlists.values()) {
      if (!pl.deleted && pl.songIds.includes(songId)) count++;
    }
    return count;
  }

  refreshViewingPlaylistSongs(this: TovCoreSpotifyV2, plId: string): void {
    if (this.viewingPlaylistId !== plId) return;
    const pl = this.store.state.playlists.get(plId);
    if (!pl || pl.deleted) return;
    this.viewingContextTitle = pl.name;
    this.viewingContextSongs = pl.songIds
      .map((id) => this.corpus.getSongById(id, pl.plan?.ext))
      .filter((s): s is SongView => Boolean(s));
    this.viewingContextSub = `${this.t('歌单', 'Playlist')} · ${this.viewingContextSongs.length} ${this.t('首歌曲', 'songs')}`;
  }

  renderPlaylistAddSearchResults(this: TovCoreSpotifyV2, plId: string): string {
    const pl = this.store.state.playlists.get(plId);
    if (!pl) return '';
    const q = this.playlistAddSearchQuery.trim();
    if (!q) {
      return `<p style="font-size:12.5px;color:var(--text-secondary);padding:6px 2px 2px;">${this.t('输入歌名、音乐人或经文即可搜索添加；也可以直接粘贴 YouTube / 音频链接。', 'Search by title, artist, or Scripture — or paste YouTube / audio URLs.')}</p>`;
    }
    const parsed = parseImportInput(q);
    if (parsed.items.length > 0) {
      return `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;background:rgba(167,139,250,0.14);border:1px solid rgba(167,139,250,0.35);">
          <span style="font-size:13px;color:#fff;">${this.t(`识别到 ${parsed.items.length} 条链接，可直接添加到「${pl.name}」`, `Detected ${parsed.items.length} link(s) to add to "${pl.name}"`)}</span>
          <button type="button" class="btn-pill primary" style="min-height:38px;padding:0 12px;font-size:12.5px;flex-shrink:0;" data-act="open-import-from-pl-search" data-id="${esc(plId)}">${this.t('粘贴添加', 'Import')}</button>
        </div>
      `;
    }
    const res = this.corpus.querySongs({
      q,
      limit: 20,
      blockedArtists: this.store.state.artistPrefs.block,
    });
    if (res.items.length === 0) {
      return `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 2px 2px;">
          <span style="font-size:12.5px;color:var(--text-secondary);">${this.t('曲库里没搜到？可以直接粘贴 YouTube 链接加入本歌单。', 'Not found? Paste a YouTube link to add it directly.')}</span>
          <button type="button" class="btn-pill" style="min-height:38px;padding:0 12px;font-size:12px;" data-act="open-import-modal" data-id="${esc(plId)}">＋ ${this.t('粘贴链接', 'Paste Link')}</button>
        </div>
      `;
    }
    return `
      <div class="track-list" style="margin-top:4px;">
        ${res.items
          .map((s) => {
            const added = pl.songIds.includes(s.id);
            return `
              <div class="track-row">
                <img src="${this.coverUri(s.title, s.artist, true)}" alt="" class="track-thumb" style="width:42px;height:42px;" data-act="play-single" data-id="${esc(s.id)}" />
                <div class="track-main">
                  <button style="text-align:left;padding:0;" data-act="play-single" data-id="${esc(s.id)}">
                    <span class="track-title" style="font-size:14px;">${esc(this.songTitle(s))}</span>
                  </button>
                  <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                    ${s.score != null ? `<span class="sp-score-tag">${s.score.toFixed(1)}</span>` : ''}
                    <span class="track-meta" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(this.songArtist(s))}</span>
                  </div>
                </div>
                <button type="button" class="btn-pill ${added ? '' : 'primary'}" style="min-height:38px;padding:0 12px;font-size:12px;flex-shrink:0;" data-act="pl-toggle-song" data-pl="${esc(plId)}" data-id="${esc(s.id)}">
                  ${added ? `✓ ${this.t('已加入', 'Added')}` : `＋ ${this.t('加入', 'Add')}`}
                </button>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  renderContextStage(this: TovCoreSpotifyV2): string {
    const isFavList = this.viewingPlaylistId === '__favorites__';
    const art = isFavList
      ? LIKED_SONGS_URI
      : this.mixCoverUri(this.viewingContextTitle, this.t('唱到', 'TOVCORE'), this.viewingContextSongs);
    const activePl =
      this.viewingPlaylistId && !isFavList
        ? this.store.state.playlists.get(this.viewingPlaylistId)
        : null;
    const isPlayingThisContext =
      this.playback.playing && this.contextTitle === this.viewingContextTitle;
    const heroCol = isFavList
      ? '#450AF5'
      : coverColors(this.viewingContextTitle, this.viewingContextSongs[0]?.artist || 'TovCore')[1];
    const showSearchBox = Boolean(activePl && (this.playlistAddSearchOpen || this.viewingContextSongs.length === 0));
    const canQuickAddCurrent = Boolean(
      activePl && this.nowPlaying && !activePl.songIds.includes(this.nowPlaying.id),
    );

    return `
      <section class="sp-fullbleed-hero" style="background:linear-gradient(180deg, ${heroCol} 0%, #1F183B 62%, #121212 100%);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <button class="icon-44" style="color:#fff;margin-left:-8px;" data-act="go-back" aria-label="Back">${ICON_BACK}</button>
          ${
            activePl
              ? `<div style="display:flex;align-items:center;gap:6px;">
                   <button class="btn-pill" style="min-height:38px;padding:0 12px;font-size:12px;" data-act="rename-pl" data-id="${esc(activePl.playlistId)}">${this.t('改名', 'Rename')}</button>
                   <button class="btn-pill danger" style="min-height:38px;padding:0 12px;font-size:12px;" data-act="delete-pl" data-id="${esc(activePl.playlistId)}">${this.t('删除', 'Delete')}</button>
                 </div>`
              : ''
          }
        </div>
        <img src="${art}" alt="" class="sp-hero-art" />
        <div style="display:flex;flex-direction:column;gap:4px;">
          <h1 style="font-size:24px;font-weight:800;line-height:1.2;">${esc(this.viewingContextTitle)}</h1>
          <p style="font-size:13px;color:var(--text-secondary);">${esc(this.viewingContextSub)}</p>
        </div>

        <div class="sp-hero-actions">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            ${
              activePl
                ? `<button class="btn-pill primary" style="min-height:38px;font-size:12.5px;" data-act="toggle-pl-search">＋ ${this.t('搜索加歌', 'Search & Add')}</button>
                   <button class="btn-pill" style="min-height:38px;font-size:12.5px;" data-act="open-import-modal" data-id="${esc(activePl.playlistId)}">＋ ${this.t('粘贴链接', 'Paste Link')}</button>`
                : ''
            }
            ${
              canQuickAddCurrent && activePl
                ? `<button class="btn-pill" style="min-height:38px;font-size:12.5px;" data-act="add-current-to-pl" data-id="${esc(activePl.playlistId)}">＋ ${this.t('加入当前播放', 'Add Now Playing')}</button>`
                : ''
            }
            ${
              this.viewingPlaylistId !== null && this.viewingContextSongs.length > 0
                ? `<button class="btn-pill" style="min-height:38px;font-size:12.5px;" data-act="open-context-feed">⛶ ${this.t('宽屏连播', 'Widescreen Autoplay')}</button>`
                : ''
            }
            ${
              this.viewingContextSongs.length > 0
                ? `<button class="btn-pill primary" style="min-height:38px;font-size:12.5px;" data-act="open-group-sync-context">${this.t('分享给小组', 'Share to Group')}</button>
                   <button class="btn-pill" style="min-height:38px;font-size:12.5px;" data-act="open-tv-cast-context">${this.t('电视播放', 'Play on TV')}</button>`
                : ''
            }
          </div>
          <div style="display:flex;align-items:center;gap:12px;">
            <button class="sp-ctrl-btn ${this.shuffleOn ? 'active' : ''}" data-act="shuffle-viewing-context" aria-label="Shuffle">${ICON_SHUFFLE}</button>
            <button class="sp-play-fab-lg" data-act="play-viewing-context" aria-label="Play All">${isPlayingThisContext ? ICON_PAUSE : ICON_PLAY}</button>
          </div>
        </div>
      </section>

      ${
        showSearchBox && activePl
          ? `<section id="pl-add-search-wrap" style="background:var(--surface);border:1px solid var(--divider);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:8px;">
               <div style="display:flex;align-items:center;gap:8px;">
                 <input
                   id="pl-add-search-input"
                   type="search"
                   class="field-input"
                   style="flex:1;min-height:40px;"
                   data-pl="${esc(activePl.playlistId)}"
                   value="${esc(this.playlistAddSearchQuery)}"
                   placeholder="${this.t('搜歌名、音乐人、经文添加到此歌单，或粘贴链接…', 'Search songs to add, or paste a link…')}"
                 />
                 ${
                   this.playlistAddSearchQuery
                     ? `<button type="button" class="icon-44" style="width:38px;height:38px;" data-act="clear-pl-search" aria-label="Clear">✕</button>`
                     : ''
                 }
               </div>
               <div id="pl-add-search-results">${this.renderPlaylistAddSearchResults(activePl.playlistId)}</div>
             </section>`
          : ''
      }

      <section class="track-list" style="margin-top:-8px;">
        ${
          this.viewingContextSongs.length > 0
            ? this.viewingContextSongs.map((s, idx) => this.renderTrackRow(s, false, idx, activePl?.playlistId)).join('')
            : `<p style="color:var(--text-secondary);padding:12px 2px;">${this.t('歌单里还没有歌：可在上方搜索添加、粘贴链接添加，或在电台/播放页随时点歌单图标加入。', 'No songs yet. Search above, paste a link, or add from Radio and any player.')}</p>`
        }
      </section>
    `;
  }

  renderArtistStage(this: TovCoreSpotifyV2): string {
    const aIdx = this.viewingArtistIdx ?? 0;
    const dicts = this.corpus.index?.dicts;
    const zhName = dicts?.artists[aIdx] || '敬拜音乐人';
    const enName = dicts?.artistsEn[aIdx] || '';
    const displayName = this.uiLang === 'en' && enName ? enName : zhName;
    const res = this.corpus.querySongs({ artistIdx: aIdx, limit: 120 });
    const rated = res.items.filter((s) => s.score != null);
    const avgScore =
      rated.length > 0
        ? (rated.reduce((acc, s) => acc + (s.score || 0), 0) / rated.length).toFixed(1)
        : null;
    const art = this.mixCoverUri(displayName, 'ARTIST', res.items, true);
    const isPlayingArtist = this.playback.playing && this.contextTitle === displayName;
    const heroCol = coverColors(displayName, displayName)[1];
    const pref = this.store.getArtistPref(zhName);

    return `
      <section class="sp-fullbleed-hero" style="background:linear-gradient(180deg, ${heroCol} 0%, #1C1635 64%, #121212 100%);">
        <div>
          <button class="icon-44" style="color:#fff;margin-left:-8px;" data-act="go-back" aria-label="Back">${ICON_BACK}</button>
        </div>
        <img src="${art}" alt="" class="sp-hero-art circle" />
        <div style="display:flex;flex-direction:column;gap:4px;">
          <h1 style="font-size:30px;font-weight:900;line-height:1.12;letter-spacing:-0.02em;">${esc(displayName)}</h1>
          <p style="font-size:13px;color:var(--text-secondary);">
            ${res.totalMatched} ${this.t('首收录作品', 'songs')}${avgScore ? ` · ${this.t('神学均分', 'Avg Theology')} ${avgScore}` : ''}
          </p>
        </div>

        <div class="sp-hero-actions" style="flex-wrap:wrap;gap:10px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <button class="btn-pill" style="min-height:38px;font-size:12.5px;" data-act="song-radio" data-id="${esc(res.items[0]?.id || '')}">${this.t('艺人相似电台', 'Artist Radio')}</button>
            <button class="btn-pill ${pref === 'less' ? 'less-active' : ''}" style="min-height:38px;font-size:12.5px;" data-act="artist-pref-toggle" data-artist="${esc(zhName)}" data-kind="less">
              ${pref === 'less' ? `✓ ${this.t('已设少推', 'Less On')}` : `↓ ${this.t('少推', 'Less')}`}
            </button>
            <button class="btn-pill ${pref === 'block' ? 'danger' : ''}" style="min-height:38px;font-size:12.5px;" data-act="artist-pref-toggle" data-artist="${esc(zhName)}" data-kind="block">
              ${pref === 'block' ? `⊘ ${this.t('已设为不播放', 'Blocked')}` : `⊘ ${this.t('不播放', 'Don’t Play')}`}
            </button>
          </div>
          <div style="display:flex;align-items:center;gap:12px;margin-left:auto;">
            <button class="sp-ctrl-btn ${this.shuffleOn ? 'active' : ''}" data-act="shuffle-artist" data-idx="${aIdx}" aria-label="Shuffle Artist">${ICON_SHUFFLE}</button>
            <button class="sp-play-fab-lg" data-act="play-artist" data-idx="${aIdx}" aria-label="Play Artist">${isPlayingArtist ? ICON_PAUSE : ICON_PLAY}</button>
          </div>
        </div>
        ${
          pref === 'block'
            ? `<div class="hit-pill" style="border-left:3px solid var(--danger);font-size:12.5px;">
                ${this.t('已过滤该歌手的电台与自动推荐；在此页手动点播单曲仍可正常收听。', 'Filtered from radio and auto-recommendations. Manual track taps still play.')}
              </div>`
            : pref === 'less'
              ? `<div class="hit-pill" style="border-left:3px solid #F6C98B;font-size:12.5px;">
                  ${this.t('已降低该歌手的个人推荐权重并移出新歌探索；点击上方「已设少推」可恢复。', 'Downweighted in radio and excluded from discovery. Tap "Less On" to restore.')}
                </div>`
              : ''
        }
      </section>

      <section class="shelf-sec" style="margin-top:-6px;">
        <h2 class="sec-title" style="font-size:18px;">${this.t('热门曲目', 'Popular')}</h2>
        <div class="track-list">
          ${res.items.map((s) => this.renderTrackRow(s)).join('')}
        </div>
      </section>
    `;
  }

  // ==========================================================================
  // 5. SETTINGS / UPDATE / OFFLINE PACK / ACCOUNT SCREEN
  // ==========================================================================
  renderAccountStage(this: TovCoreSpotifyV2): string {
    const packReady = this.corpus.offlinePackReady;
    const packMB = this.corpus.offlinePackBytes
      ? (this.corpus.offlinePackBytes / 1048576).toFixed(2)
      : '9.86';

    const showDesktopMcp =
      !this.corpus.iosYoutubeOnly && this.corpus.platform !== 'android' && !this.isMobileViewport();

    return `
      <div class="mob-screen-header">
        <div style="display:flex;align-items:center;gap:8px;">
          <button class="icon-44" style="color:#fff;margin-left:-8px;" data-act="go-back" aria-label="Back">${ICON_BACK}</button>
          <h1 class="mob-screen-title">${this.t('设置与离线库', 'Settings & Offline')}</h1>
        </div>
        <button class="btn-pill" data-act="toggle-lang">${this.uiLang === 'en' ? '切换中文' : 'English'}</button>
      </div>

      <section class="theology-card">
        <strong style="font-size:16px;">${this.t('账号与云同步', 'Account & Cloud Sync')}</strong>
        ${
          this.authEmail
            ? `<p style="color:var(--text-secondary);">${esc(this.authEmail)}</p>
               <div style="display:flex;gap:8px;flex-wrap:wrap;">
                 <button class="btn-pill primary" data-act="sync-now">${this.t('立即同步', 'Sync Now')}</button>
                 <button class="btn-pill" data-act="logout">${this.t('退出登录', 'Sign Out')}</button>
                 <button class="btn-pill danger" data-act="delete-account">${this.t('注销删除账号', 'Delete Account')}</button>
               </div>`
            : `${
                 hostBridge.isNativeShell && this.corpus.platform === 'android'
                   ? `<button class="btn-pill primary" data-act="askbible-login">${this.t('用「寻到」登录', 'Sign in with AskBible')}</button>
               <p style="color:var(--text-secondary);margin:6px 0 12px;">${this.t('寻到已登录的话，点一下就好，不用收邮件。', 'Already signed in to AskBible? One tap, no email needed.')}</p>`
                   : ''
               }
               <form id="otp-request-form" style="display:flex;gap:8px;flex-wrap:wrap;">
                 <input name="email" type="email" class="field-input" style="flex:1;min-width:190px;" value="${esc(this.pendingOtpEmail)}" placeholder="${this.t('输入邮箱', 'Email address')}" required />
                 <button type="submit" class="btn-pill primary">${this.t('发送登录邮件', 'Send sign-in email')}</button>
               </form>
               ${
                 this.pendingOtpEmail
                   ? `<p style="margin:10px 0 0;">${this.t('登录邮件已发到 ', 'Sign-in email sent to ')}${esc(this.pendingOtpEmail)}</p>
                      ${this.linkPick && !this.linkGone ? `<p style="font-size:44px;font-weight:700;text-align:center;margin:6px 0 0;">${this.linkPick}</p>
                      <p style="text-align:center;color:var(--text-secondary);margin:0 0 6px;">${this.t('在邮件里点「确认登录」，再点这个数字。这里会自动登进。', 'Tap “Confirm sign-in” in the email, then tap this number. You’ll be signed in here automatically.')}</p>` : ''}
                      ${
                        this.linkGone
                          ? `<p style="color:var(--text-secondary);">${
                              this.linkOnly
                                ? this.t('确认链接已失效，请重新发送登录邮件。', 'The confirm link has expired. Please resend the sign-in email.')
                                : this.t('确认链接已失效，请输入验证码或重发。', 'The confirm link has expired. Enter the code or resend.')
                            }</p>`
                          : ''
                      }
                      ${
                        !this.linkOnly
                          ? `<form id="otp-verify-form" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
                        <input name="code" class="field-input" style="flex:1;" maxlength="8" value="${esc(this.devCodeHint)}" placeholder="${this.t('或输入 6 位验证码', 'Or enter the 6-digit code')}" required />
                        <button type="submit" class="btn-pill primary">${this.t('验证登录', 'Verify')}</button>
                      </form>`
                          : ''
                      }`
                   : ''
               }
               <p style="font-size:12px;color:var(--text-muted);margin:8px 0 0;">
                 ${this.t(
                   '登录即同意 <a href="https://tovcore.com/terms/" target="_blank" rel="noopener">使用条款</a> 与 <a href="https://tovcore.com/privacy/" target="_blank" rel="noopener">隐私政策</a>。',
                   'By signing in you agree to our <a href="https://tovcore.com/terms/" target="_blank" rel="noopener">Terms of Use</a> and <a href="https://tovcore.com/privacy/" target="_blank" rel="noopener">Privacy Policy</a>.'
                 )}
               </p>
`
        }
      </section>

      <section class="theology-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:16px;">${this.t('全量离线评鉴与经文包', 'Full Offline Reviews & Bible Pack')}</strong>
          <span class="badge-theology">${packReady ? this.t('已就绪', 'Ready') : '9.86 MB'}</span>
        </div>
        <p style="font-size:13px;color:var(--text-secondary);">
          ${this.t('下载 9.86 MB 压缩词典包后，完全断网也能秒开全部 4.28 万首诗歌评鉴与圣经经文。', 'Download once (9.86 MB) for instant offline access to all reviews and Bible verses.')}
        </p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${
            packReady
              ? `<span class="badge-gold" style="padding:8px 12px;">✓ ${this.t(`已启用（${packMB} MB）`, `Active (${packMB} MB)`)}</span>
                 <button class="btn-pill danger" data-act="remove-offline-pack">${this.t('移除离线包', 'Remove')}</button>`
              : `<button class="btn-pill primary" data-act="download-offline-pack" ${this.offlineDownloading ? 'disabled' : ''}>
                  ${this.offlineDownloading ? esc(this.offlineProgressText || '下载中…') : this.t('一键下载全量离线包（9.86 MB）', 'Download Offline Pack (9.86 MB)')}
                </button>`
          }
        </div>
      </section>

      <section class="theology-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:16px;">${this.t('电台过滤与少推管理', 'Filtered & Less-Recommended')}</strong>
          <span class="badge-theology">${this.store.state.artistPrefs.block.size + this.store.state.artistPrefs.less.size + this.store.state.reactions.skip.size}</span>
        </div>
        <p style="font-size:13px;color:var(--text-secondary);">
          ${this.t('管理你设为「不播放」的歌手、「少推」的歌手，以及隐藏的单曲（登录账号后自动跨端同步）。', 'Manage blocked artists, less-recommended artists, and hidden songs.')}
        </p>
        ${this.renderPreferencesManagementList()}
      </section>

      <section class="theology-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:16px;">${this.t('软件更新', 'App Update')}</strong>
          <span class="badge-theology">${esc(releaseLabel() ?? this.t('网页版 · 本机开发', 'Web · Local Dev Build'))}</span>
        </div>
        <p style="font-size:13px;color:var(--text-secondary);">
          ${this.t('点击下方按钮立即检查新版本并应用内一键覆盖安装（收藏与歌单自动保留）。', 'Check for updates and install in-place while keeping your library.')}
        </p>
        <div>
          <button class="btn-pill primary" data-act="check-update" ${this.checkingUpdate ? 'disabled' : ''}>
            ${this.checkingUpdate ? this.t('正在检查更新…', 'Checking…') : this.t('检查更新', 'Check for Updates')}
          </button>
        </div>
      </section>

      ${
        this.corpus.iosYoutubeOnly
          ? ''
          : `<section class="theology-card">
        <strong style="font-size:16px;">${this.t('提交原创诗歌', 'Submit Original Song')}</strong>
        <form id="original-submit-form" style="display:flex;flex-direction:column;gap:8px;">
          <input name="title" class="field-input" placeholder="${this.t('诗歌标题', 'Song Title')}" required />
          <input name="credits" class="field-input" placeholder="${this.t('词曲作者', 'Credits')}" />
          <textarea name="lyrics" class="field-input" style="min-height:80px;" placeholder="${this.t('歌词正文…', 'Lyrics…')}" required></textarea>
          <button type="submit" class="btn-pill primary" style="align-self:flex-start;">${this.t('提交原创作品', 'Submit')}</button>
        </form>
      </section>`
      }

      ${
        showDesktopMcp
          ? renderMcpAccountCard({
              lang: this.uiLang,
              signedIn: Boolean(this.authToken),
              proposals: this.mcpProposals,
              loading: this.mcpInboxLoading,
              tokens: this.mcpTokens,
              latestToken: this.latestMcpToken,
            })
          : ''
      }
    `;
  }

  renderCuratedStage(this: TovCoreSpotifyV2): string {
    const highGems = this.corpus.querySongs({ minScore: 9.2, limit: 30 }).items;
    const packReady = this.corpus.offlinePackReady;
    return `
      <section class="sp-fullbleed-hero" style="background:linear-gradient(180deg, #5428B8 0%, #24154A 64%, #121212 100%);">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div style="display:flex;align-items:center;gap:10px;">
            <button class="sp-avatar-btn" data-act="nav" data-route="account">${esc(this.avatarInitial())}</button>
            <span style="font-size:13px;font-weight:800;letter-spacing:0.04em;">${this.t('唱到 · 基督教诗歌', 'TOVCORE SANCTUARY')}</span>
          </div>
          <button class="btn-pill" style="min-height:38px;padding:0 12px;font-size:12px;" data-act="check-update">${this.t('检查更新', 'Check for Updates')}</button>
        </div>
        <h1 style="font-size:26px;font-weight:900;line-height:1.22;margin-top:4px;">${this.corpus.iosYoutubeOnly ? this.t('探索 · 神学评鉴电台与 9.2+ 典藏', 'Explore · Theology Radio & 9.2+ Vault') : this.t('神学严选 9.2+ 圣诗典藏与全量离线曲库', '9.2+ Theological Classics & Offline Vault')}</h1>
        <p style="font-size:13.5px;color:rgba(255,255,255,0.82);line-height:1.45;">
          ${this.t('逐首通过圣经根基（B）、敬拜焦点（F）、福音清晰度（C）四维评鉴，无商业广告打断敬拜。', 'Each song is reviewed on Biblical foundation, worship focus, and Gospel clarity — no ads to interrupt worship.')}
        </p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          ${
            this.corpus.iosYoutubeOnly
              ? `<button class="btn-pill primary" style="background:#FFFFFF;color:#000000;font-weight:800;" data-act="open-feed">
                  ${this.t('进入电台', 'Open Radio')}
                </button>
                <button class="btn-pill" data-act="nav" data-route="library">
                  ${this.t('我的收藏与选曲清单', 'Saved & Setlists')}
                </button>`
              : ''
          }
          <button class="btn-pill ${this.corpus.iosYoutubeOnly ? '' : 'primary'}" ${this.corpus.iosYoutubeOnly ? '' : 'style="background:#FFFFFF;color:#000000;font-weight:800;"'} data-act="nav" data-route="account">
            ${packReady ? this.t('离线词典已启用 · 设置', 'Offline Ready · Settings') : this.t('启用 9.86 MB 全量离线包', 'Enable 9.86 MB Offline Pack')}
          </button>
        </div>
      </section>

      <section class="shelf-sec" style="margin-top:-4px;">
        <h2 class="sec-title" style="font-size:19px;">${this.t('神学 9.2+ 殿堂级圣诗', 'Theology 9.2+ Masterpieces')}</h2>
        <div class="track-list">
          ${highGems.map((s) => this.renderTrackRow(s)).join('')}
        </div>
      </section>
    `;
  }

  renderCreateActionSheet(this: TovCoreSpotifyV2): string {
    return `
      <div class="sp-sheet-backdrop" data-act="close-create-sheet">
        <div class="sp-action-sheet" onclick="event.stopPropagation()">
          <div class="sp-sheet-handle"></div>
          <button class="sp-sheet-item" data-act="quick-new-playlist">
            <span style="width:44px;height:44px;border-radius:50%;background:var(--theology-bg);color:var(--theology-text);display:inline-flex;align-items:center;justify-content:center;">${ICON_PLUS}</span>
            <div>
              <div style="font-size:16px;font-weight:700;">${this.t('新建歌单', 'New Playlist')}</div>
              <div style="font-size:12.5px;color:var(--text-secondary);">${this.t('建好后可在歌单里搜歌、粘贴链接，或在电台与播放页随时加入', 'Search songs, paste links, or add from Radio and any player')}</div>
            </div>
          </button>
          <button class="sp-sheet-item" data-act="go-submit-original">
            <span style="width:44px;height:44px;border-radius:50%;background:#2E2E38;display:inline-flex;align-items:center;justify-content:center;">${svgCuratedTab(true)}</span>
            <div>
              <div style="font-size:16px;font-weight:700;">${this.corpus.iosYoutubeOnly ? this.t('账号与设置', 'Account & Settings') : this.t('提交原创诗歌与检查更新', 'Submit Originals & Check for Updates')}</div>
              <div style="font-size:12.5px;color:var(--text-secondary);">${this.corpus.iosYoutubeOnly ? this.t('账号云同步、离线曲库管理与检查更新', 'Cloud sync, offline library & update checks') : this.t('上传原创敬拜作品、离线包管理与检查更新', 'Upload original worship songs, manage offline packs & check for updates')}</div>
            </div>
          </button>
        </div>
      </div>
    `;
  }

  renderNewlyAddedHomeShelf(this: TovCoreSpotifyV2): string {
    let shown = this.corpus.getNewlyAddedSongs({
      ratedOnly: this.newShelfRatedOnly,
      skipIds: this.store.state.reactions.skip,
      blockedArtists: this.store.state.artistPrefs.block,
      limit: 8,
      maxPerArtist: 2,
    });
    if (shown.length === 0) {
      shown = this.corpus.querySongs({
        minScore: 8.5,
        playableOnly: true,
        skipIds: this.store.state.reactions.skip,
        blockedArtists: this.store.state.artistPrefs.block,
        limit: 6,
      }).items;
    }
    return `
      <section class="shelf-sec" style="gap:10px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <h2 class="sec-title">${this.t('最新收录', 'Newly Added')}</h2>
            <div style="font-size:12px;color:var(--text-secondary);">${this.t('刚添加的新诗歌，评鉴前即可搜索播放与投电视', 'Freshly added worship songs, playable & castable immediately')}</div>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            <button class="sp-chip ${!this.newShelfRatedOnly ? 'active' : ''}" data-act="new-shelf-filter" data-mode="all">${this.t('全部', 'All')}</button>
            <button class="sp-chip ${this.newShelfRatedOnly ? 'active' : ''}" data-act="new-shelf-filter" data-mode="rated">${this.t('只看已评鉴', 'Reviewed')}</button>
          </div>
        </div>
        <div class="track-list">
          ${shown.map((s) => this.renderTrackRow(s)).join('')}
        </div>
      </section>
    `;
  }

  defaultGroupPlaylistName(this: TovCoreSpotifyV2): string {
    const d = new Date();
    const base = this.t(
      `小组歌单 ${d.getMonth() + 1}/${d.getDate()}`,
      `Group Set ${d.getMonth() + 1}/${d.getDate()}`,
    );
    const existingNames = new Set(
      [...this.store.state.playlists.values()]
        .filter((p) => !p.deleted)
        .map((p) => p.name.trim()),
    );
    if (!existingNames.has(base)) return base;
    let n = 2;
    while (existingNames.has(`${base} · ${n}`)) n++;
    return `${base} · ${n}`;
  }

  openImportModal(this: TovCoreSpotifyV2, targetPlaylistId?: string | null, prefillText?: string): void {
    this.createSheetOpen = false;
    this.feedPlaylistPickerOpen = false;
    this.feedStopMenuOpen = false;
    this.feedSleepMenuOpen = false;
    this.feedReviewOpen = false;
    this.feedQueueOpen = false;
    const explicitId =
      targetPlaylistId && targetPlaylistId !== '__new__' && this.store.state.playlists.has(targetPlaylistId)
        ? targetPlaylistId
        : '__new__';
    this.importTargetPlaylistId = explicitId;
    if (!this.importNewPlaylistName.trim()) {
      this.importNewPlaylistName = this.defaultGroupPlaylistName();
    }
    if (prefillText !== undefined) {
      this.importInputText = prefillText;
    }
    this.importSubmitMode = 'play';
    this.importStatus = '';
    this.importStatusError = false;
    this.importModalOpen = true;
    this.syncNativeSheetBridge();
    if (this.importInputText.trim()) {
      void this.prefetchImportOembed(this.importInputText);
    }
    this.render();
  }

  handleSearchQueryOrImport(this: TovCoreSpotifyV2, rawVal: string): boolean {
    const trimmed = rawVal.trim();
    if (!trimmed) return false;
    const parsed = parseImportInput(trimmed);
    if (parsed.items.length === 0) return false;
    this.searchQuery = '';
    this.openImportModal('__new__', trimmed);
    return true;
  }

  async fetchSingleYoutubeOembed(this: TovCoreSpotifyV2, vid: string): Promise<{ title: string; artist: string } | null> {
    const cached = this.importMetaCache.get(vid);
    if (cached && !cached.loading && (cached.title || cached.artist)) {
      return { title: cached.title, artist: cached.artist };
    }
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3200);
      const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${vid}`)}&format=json`;
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) {
        this.importMetaCache.set(vid, { title: '', artist: '', loading: false });
        return null;
      }
      const data = (await res.json().catch(() => ({}))) as { title?: unknown; author_name?: unknown };
      const rawTitle = typeof data.title === 'string' ? data.title.trim() : '';
      const rawAuthor = typeof data.author_name === 'string' ? data.author_name.trim() : '';
      const cleaned = cleanImportedMetadata(rawTitle, rawAuthor);
      const entry = {
        title: cleaned.title || rawTitle,
        artist: cleaned.artist || rawAuthor,
        loading: false,
      };
      this.importMetaCache.set(vid, entry);
      return { title: entry.title, artist: entry.artist };
    } catch {
      this.importMetaCache.set(vid, { title: '', artist: '', loading: false });
      return null;
    }
  }
}
