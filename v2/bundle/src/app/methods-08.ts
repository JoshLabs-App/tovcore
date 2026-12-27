/** app.ts 拆分：TovCoreSpotifyV2 方法第 8 组（纯搬移，经 app.ts 挂到原型上）。 */
import { type SongView } from '../corpus.ts';
import { TOV_LOGO_DATA_URI } from '../tov-logo-asset.ts';
import { ICON_PLAY, ICON_PAUSE, ICON_SHUFFLE, ICON_CLOSE_X, ICON_BACK, ICON_QUEUE, ICON_CAST, svgSearch, svgLibrary, ICON_STAR_FILL, ICON_BOOKMARK_FILL, ICON_PLAYLIST_ADD, ICON_PLAYLIST_CHECK, ICON_DND_ON, ICON_CHAT_BUBBLE_FILL, ICON_MORE_HORIZ_FILL, ICON_BEDTIME_FILL, ICON_ASPECT_RATIO_FILL, ICON_SQUARE_FILL, ICON_REPEAT_FILL, ICON_REPEAT_ONE_FILL, ICON_SLIDERS, svgSaveState, esc, fmtTime } from './helpers.ts';
import { scrubRow } from './player-controls.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';

export class AppMethods08 {

  renderTrackActionSheet(this: TovCoreSpotifyV2): string {
    const s = this.corpus.getSongById(this.actionSheetSongId || '');
    if (!s) return '';
    const isFav = this.store.state.reactions.favorite.has(s.id);
    const isSkipped = this.store.state.reactions.skip.has(s.id);
    const artistPref = this.store.getArtistPref(s.artist);
    const artistDisp = this.songArtist(s);
    const inPlCount = this.countPlaylistsContaining(s.id);
    const viewingPl =
      this.route === 'context' &&
      this.viewingPlaylistId &&
      this.viewingPlaylistId !== '__favorites__'
        ? this.store.state.playlists.get(this.viewingPlaylistId)
        : null;
    const inViewingPl = Boolean(viewingPl && viewingPl.songIds.includes(s.id));

    return `
      <div class="sp-sheet-backdrop" data-act="close-track-menu">
        <div class="sp-action-sheet" onclick="event.stopPropagation()">
          <div class="sp-sheet-handle"></div>
          <div style="display:flex;align-items:center;gap:12px;padding:4px 8px 14px;border-bottom:1px solid var(--divider);">
            <img src="${this.coverUri(s.title, s.artist, true)}" alt="" class="track-thumb" style="width:48px;height:48px;" />
            <div style="min-width:0;flex:1;">
              <div class="track-title" style="font-size:16px;">${esc(this.songTitle(s))}</div>
              <div class="track-meta">${esc(artistDisp)}${s.score != null ? ` · ${this.t('神学', 'Theology')} ${s.score.toFixed(1)}` : ''}</div>
            </div>
          </div>

          <button class="sp-sheet-item" data-act="open-pl-picker" data-id="${esc(s.id)}">${inPlCount > 0 ? ICON_PLAYLIST_CHECK : ICON_PLAYLIST_ADD}<span>${inPlCount > 0 ? this.t(`加入 / 移出歌单（已在 ${inPlCount} 张）`, `Add / Remove from Playlists (in ${inPlCount})`) : this.t('加入歌单', 'Add to Playlist')}</span></button>
          ${
            inViewingPl && viewingPl
              ? `<button class="sp-sheet-item" style="color:var(--danger);" data-act="pl-toggle-song" data-pl="${esc(viewingPl.playlistId)}" data-id="${esc(s.id)}">${ICON_CLOSE_X}<span>${this.t(`从「${viewingPl.name}」移出`, `Remove from "${viewingPl.name}"`)}</span></button>`
              : ''
          }
          <button class="sp-sheet-item" data-act="sheet-fav" data-id="${esc(s.id)}">${svgSaveState(isFav, 22)}<span>${isFav ? this.t('已加入我收藏的诗歌', 'Saved in Liked Songs') : this.t('加入我收藏的诗歌', 'Save to Liked Songs')}</span></button>
          ${s.playable ? `<button class="sp-sheet-item" data-act="sheet-queue-add" data-id="${esc(s.id)}">${ICON_QUEUE}<span>${this.t('加入播放队列', 'Add to Queue')}</span></button>` : ''}
          <button class="sp-sheet-item" data-act="sheet-song-radio" data-id="${esc(s.id)}">${ICON_SHUFFLE}<span>${this.t('前往歌曲电台', 'Go to Song Radio')}</span></button>
          <button class="sp-sheet-item" data-act="sheet-open-artist" data-idx="${s.artistIdx}">${svgLibrary(false)}<span>${this.t(`前往艺人：${artistDisp}`, `Go to Artist: ${artistDisp}`)}</span></button>
          <div style="border-top:1px solid var(--divider);margin-top:4px;padding-top:4px;display:flex;flex-direction:column;gap:2px;">
            <button class="sp-sheet-item" data-act="${isSkipped ? 'sheet-unskip-song' : 'sheet-skip-song'}" data-id="${esc(s.id)}">
              <span style="width:22px;text-align:center;font-weight:800;">⊘</span>
              <span>${isSkipped ? this.t('恢复推荐此歌曲', 'Restore song') : this.t('隐藏此歌曲（不再推荐）', 'Hide this song')}</span>
            </button>
            ${
              s.artist
                ? `<button class="sp-sheet-item" style="${artistPref === 'less' ? 'color:#F6C98B;' : ''}" data-act="artist-pref-toggle" data-artist="${esc(s.artist)}" data-kind="less">
                    <span style="width:22px;text-align:center;font-weight:800;">↓</span>
                    <span>${artistPref === 'less' ? this.t(`✓ 已设少推「${artistDisp}」（点击恢复）`, `✓ Less "${artistDisp}" (Tap to restore)`) : this.t(`少推这位歌手：${artistDisp}`, `Recommend less of ${artistDisp}`)}</span>
                  </button>
                  <button class="sp-sheet-item" style="color:var(--danger);" data-act="artist-pref-toggle" data-artist="${esc(s.artist)}" data-kind="block">
                    <span style="width:22px;text-align:center;font-weight:800;">⊘</span>
                    <span>${artistPref === 'block' ? this.t(`↺ 解除屏蔽歌手：${artistDisp}`, `↺ Unblock artist: ${artistDisp}`) : this.t(`不播放这位歌手：${artistDisp}`, `Don’t play this artist: ${artistDisp}`)}</span>
                  </button>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
  }

  renderImmersiveFeedOverlay(this: TovCoreSpotifyV2): string {
    const cur = this.nowPlaying;
    if (!cur) return '';

    const isVideoMode =
      this.playback.sourceKind === 'youtube' ||
      Boolean(this.corpus.iosYoutubeOnly && cur.youtubeId) ||
      (this.contextIsRadio && !this.feedPrefs.allowAudio && this.feedPrefs.allowVideo && Boolean(cur.youtubeId));
    const webVideoEmbed =
      isVideoMode && !this.hasNativeYoutubeHost() && Boolean(cur.youtubeId);

    if (this.isFeedLandscapeFullscreen()) {
      return this.renderImmersiveLandscapeOverlay(cur, isVideoMode, webVideoEmbed);
    }

    const isLiked = this.store.state.reactions.more.has(cur.id) || this.store.state.reactions.like.has(cur.id);
    const isFav = this.store.state.reactions.favorite.has(cur.id);
    const allPlaylists = [...this.store.state.playlists.values()].filter((p) => !p.deleted);
    const inListCount = allPlaylists.filter((p) => p.songIds.includes(cur.id)).length;
    const pct =
      this.playback.durationSec > 0
        ? Math.min(100, (this.playback.positionSec / this.playback.durationSec) * 100)
        : 0;

    // Determine center lyric stage (1:1 V1 TimedLyrics.kt AudioStage: Timed -> Excerpt -> Identity)
    let stageHtml = '';
    const focus = Math.max(0, this.activeLrcIdx);
    const activeLrcLine = this.parsedLrc[focus];

    if (isVideoMode) {
      stageHtml = `
        <div class="im-video-center-wrap aspect-${this.feedVideoAspect}">
          <div id="im-feed-video-slot" class="im-video-frame aspect-${this.feedVideoAspect}">
            ${
              webVideoEmbed
                ? `<iframe src="${this.playback.playing ? `https://www.youtube-nocookie.com/embed/${esc(cur.youtubeId)}?autoplay=1&playsinline=1&enablejsapi=1` : `https://www.youtube-nocookie.com/embed/${esc(cur.youtubeId)}?autoplay=0&playsinline=1&enablejsapi=1`}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen title="YouTube"></iframe><div class="im-video-wheel-shield" aria-hidden="true"></div>`
                : ''
            }
          </div>
          <div class="im-yt-lyric-strip">
            <div id="im-yt-strip-main" style="font-size:17px;font-weight:800;color:#FBF8FF;line-height:1.36;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(activeLrcLine?.text || this.songTitle(cur))}</div>
            <div id="im-yt-strip-sub" style="font-size:13.5px;font-weight:700;color:${activeLrcLine?.trans ? '#FFFFFF' : '#B8B0C9'};line-height:1.32;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(activeLrcLine?.trans || this.explainCurrentSong(cur))}</div>
          </div>
        </div>
      `;
    } else if (this.parsedLrc.length > 0) {
      const start = Math.max(0, focus - 2);
      const end = Math.min(this.parsedLrc.length - 1, focus + 2);
      const rows: string[] = [];
      for (let k = start; k <= end; k++) {
        const d = Math.min(3, Math.abs(k - focus));
        const item = this.parsedLrc[k]!;
        rows.push(
          `<div class="im-lrc-item d${d}">${esc(item.text)}${item.trans ? `<span class="im-lrc-sub">${esc(item.trans)}</span>` : ''}</div>`,
        );
      }
      stageHtml = `<div class="im-lrc-viewport"><div id="im-lrc-window" class="im-lrc-window">${rows.join('')}</div></div>`;
    } else {
      const couplets = this.getFeedStaticCouplets();
      if (couplets.length > 1) {
        const cIdx = this.feedExcerptIdx % couplets.length;
        const rows: string[] = [];
        for (let c = Math.max(0, cIdx - 1); c <= Math.min(couplets.length - 1, cIdx + 1); c++) {
          const cls = c === cIdx ? 'd0' : 'd2';
          for (const line of couplets[c]!) {
            rows.push(`<div class="im-lrc-item ${cls}">${esc(line)}</div>`);
          }
        }
        stageHtml = `<div class="im-lrc-viewport"><div class="im-excerpt-rule"></div><div id="im-excerpt-window" class="im-lrc-window">${rows.join('')}</div></div>`;
      } else {
        stageHtml = `
          <div style="display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center;padding:0 16px;">
            <img src="${this.coverUri(cur.title, cur.artist, false)}" alt="" style="width:92px;height:92px;border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,0.45);" />
            <div style="font-size:22px;font-weight:700;color:#FBF8FF;">${esc(this.songTitle(cur))}</div>
            <div style="font-size:14px;color:#B8B0C9;">${esc(this.songArtist(cur))}</div>
          </div>
        `;
      }
    }

    const sleepLeftMin =
      this.sleepTimerEndMs && this.sleepTimerEndMs > Date.now()
        ? Math.max(1, Math.ceil((this.sleepTimerEndMs - Date.now()) / 60000))
        : 0;

    const srcModeLabel =
      this.feedPrefs.allowAudio && this.feedPrefs.allowVideo
        ? this.preferYoutube
          ? this.t('视频优先', 'Video first')
          : this.t('音频优先', 'Audio first')
        : this.feedPrefs.allowVideo
          ? this.t('仅视频', 'Video only')
          : this.t('仅音频', 'Audio only');

    return `
      <div id="im-feed-root" class="im-feed-overlay ${isVideoMode ? 'video-bg' : 'audio-bg'}">
        <!-- Top Header (Playlist / Group Setlist Widescreen Mode OR Radio Feed Mode) -->
        <div class="im-top-zone">
          <div class="im-topbar">
            <div style="display:flex;align-items:center;gap:2px;">
              <button class="icon-44" style="color:var(--text-primary);" data-act="close-feed" aria-label="Back to Home">${ICON_BACK}</button>
              ${
                this.contextIsRadio
                  ? `<button class="icon-44" style="color:var(--text-primary);" data-act="open-feed-drawer" aria-label="Radio Settings">${ICON_SLIDERS}</button>`
                  : `<button class="icon-44" style="color:var(--text-primary);" data-act="open-feed-queue" aria-label="Playlist Queue">${ICON_QUEUE}</button>`
              }
            </div>
            ${
              this.contextIsRadio
                ? `<div style="display:flex;align-items:center;gap:20px;">
                    <span style="font-size:16.5px;font-weight:800;color:var(--text-primary);border-bottom:2px solid var(--text-primary);padding-bottom:3px;">${this.t('推荐流', 'For You')}</span>
                    <button style="font-size:15.5px;font-weight:600;color:var(--text-secondary);padding-bottom:3px;" data-act="open-feed-drawer">${this.t('电台设置', 'Preferences')}</button>
                  </div>`
                : `<div style="display:flex;align-items:center;gap:10px;min-width:0;">
                    <button class="im-playlist-pill" data-act="open-feed-queue" title="${esc(this.contextTitle)}">
                      <span class="im-playlist-pill-label">${esc(this.contextTitle || this.t('小组歌单', 'Group Setlist'))} · ${this.contextIdx + 1}/${Math.max(1, this.contextQueue.length)}</span>
                      <span aria-hidden="true">▾</span>
                    </button>
                    <button style="font-size:13px;font-weight:700;color:var(--text-secondary);white-space:nowrap;" data-act="open-feed">${this.t('推荐流', 'For You')}</button>
                  </div>`
            }
            <div style="display:flex;align-items:center;gap:2px;">
              <button class="icon-44" style="color:var(--text-primary);" data-act="feed-enter-landscape" aria-label="Landscape Fullscreen" title="${this.t('横屏全屏字幕', 'Landscape Subtitles')}">
                <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
              </button>
              <button class="icon-44" style="color:var(--text-primary);" data-act="feed-go-search" aria-label="Search">${svgSearch(false)}</button>
            </div>
          </div>

          ${
            this.contextIsRadio
              ? `<!-- 1-Tap Quick Stream Pills: Audio/Video | ZH / EN | Slow / Fast | TV -->
                <div class="im-quick-pills">
                  ${
                    this.corpus.iosYoutubeOnly
                      ? ''
                      : `<button class="im-qpill ${!this.preferYoutube && this.feedPrefs.allowAudio ? 'on' : ''}" data-act="feed-quick-audio">${this.t('音频', 'Audio')}</button>
                  <button class="im-qpill ${this.preferYoutube || (!this.feedPrefs.allowAudio && this.feedPrefs.allowVideo) ? 'on' : ''}" data-act="feed-quick-video">${this.t('视频', 'Video')}</button>`
                  }
                  <button class="im-qpill" data-act="open-tv-cast-now">${this.t('播放到电视', 'Play on TV')}</button>
                  <span style="width:1px;height:14px;background:var(--divider);flex-shrink:0;"></span>
                  <button class="im-qpill ${this.feedPrefs.langs.has('zh') && !this.feedPrefs.langs.has('en') ? 'on' : ''}" data-act="feed-quick-lang" data-lang="zh">${this.t('中文', 'ZH')}</button>
                  <button class="im-qpill ${this.feedPrefs.langs.has('en') && !this.feedPrefs.langs.has('zh') ? 'on' : ''}" data-act="feed-quick-lang" data-lang="en">${this.t('英文', 'EN')}</button>
                  <button class="im-qpill ${this.feedPrefs.langs.has('zh') && this.feedPrefs.langs.has('en') ? 'on' : ''}" data-act="feed-quick-lang" data-lang="both">${this.t('中英', 'ZH+EN')}</button>
                  <span style="width:1px;height:14px;background:var(--divider);flex-shrink:0;"></span>
                  <button class="im-qpill ${this.feedPrefs.slow && !this.feedPrefs.fast ? 'on' : ''}" data-act="feed-quick-tempo" data-t="s">${this.t('慢歌', 'Slow')}</button>
                  <button class="im-qpill ${this.feedPrefs.fast && !this.feedPrefs.slow ? 'on' : ''}" data-act="feed-quick-tempo" data-t="f">${this.t('快歌', 'Upbeat')}</button>
                  <button class="im-qpill" data-act="open-feed-drawer">⚙ ${esc(srcModeLabel)}</button>
                </div>`
              : `<!-- Group Setlist Widescreen & TV Cast Action Bar -->
                <div class="im-group-bar">
                  <button class="im-action-pill primary" data-act="feed-enter-landscape" aria-label="${this.t('宽屏全屏', 'Widescreen')}">⛶ ${this.t('全屏', 'Full')}</button>
                  <button class="im-action-pill gold" data-act="open-tv-cast-now" aria-label="${this.t('播放到电视', 'Play on TV')}">${this.t('投电视', 'TV')}</button>
                  <button class="im-action-pill ${this.groupLive.isActive ? 'primary' : ''}" data-act="open-group-sync-now">${this.groupLive.isActive ? this.t('● 同屏·' + this.groupLive.memberCount, '● Sync·' + this.groupLive.memberCount) : this.t('同屏', 'Sync')}</button>
                  <button class="im-action-pill" data-act="open-feed-queue">☰ ${this.t(`选歌 ${this.contextIdx + 1}/${Math.max(1, this.contextQueue.length)}`, `Queue ${this.contextIdx + 1}/${Math.max(1, this.contextQueue.length)}`)}</button>
                  ${
                    cur.audioId && cur.youtubeId && !this.corpus.iosYoutubeOnly
                      ? `<button class="im-action-pill" data-act="toggle-source">${this.playback.sourceKind === 'youtube' ? this.t('切音频', 'Audio') : this.t('切视频', 'Video')}</button>`
                      : ''
                  }
                </div>`
          }
        </div>

        <!-- Center Gesture & Lyric / Video Stage (Strictly Centered, Right Rail Floats Over With 0 Width!) -->
        <div id="im-stage-gesture" class="im-stage-gesture ${isVideoMode ? 'video-mode' : ''}">
          ${stageHtml}
          ${
            !this.playback.playing || this.feedPauseHint
              ? `<div class="im-pause-badge">${this.playback.playing ? ICON_PAUSE : ICON_PLAY}</div>`
              : ''
          }
        </div>

        <!-- Right Vertical Douyin Action Rail — 1:1 Original V1 ImmersiveRadio.kt:162-211 Icons & Order! -->
        <div class="im-right-rail">
          <button class="im-rail-btn ${isLiked ? 'on' : ''}" data-act="feed-like" data-id="${esc(cur.id)}">
            ${ICON_STAR_FILL}
            <span>${this.t('点赞', 'Like')}</span>
          </button>
          <button class="im-rail-btn ${isFav ? 'on' : ''}" data-act="fav" data-id="${esc(cur.id)}">
            ${ICON_BOOKMARK_FILL}
            <span>${this.t('收藏', 'Save')}</span>
          </button>
          <button class="im-rail-btn ${inListCount > 0 ? 'on' : ''}" data-act="open-feed-pl-picker">
            ${inListCount > 0 ? ICON_PLAYLIST_CHECK : ICON_PLAYLIST_ADD}
            <span>${inListCount > 0 ? this.t(`已在 ${inListCount} 张`, `In ${inListCount}`) : this.t('歌单', 'Playlist')}</span>
          </button>
          <button class="im-rail-btn" data-act="open-stop-choice" data-id="${esc(cur.id)}">
            ${ICON_DND_ON}
            <span>${this.t('不再播放', 'Don’t play')}</span>
          </button>
          <button class="im-rail-btn" data-act="open-feed-review">
            ${ICON_CHAT_BUBBLE_FILL}
            <span>${this.t('留言', 'Comments')}</span>
          </button>
          <button class="im-rail-btn" data-act="open-track-menu" data-id="${esc(cur.id)}">
            ${ICON_MORE_HORIZ_FILL}
            <span>${this.t('更多', 'More')}</span>
          </button>
          <button class="im-rail-btn ${sleepLeftMin > 0 || this.sleepEndOfSong ? 'on' : ''}" data-act="open-feed-sleep">
            ${ICON_BEDTIME_FILL}
            <span>${sleepLeftMin > 0 ? `${sleepLeftMin}m` : this.sleepEndOfSong ? this.t('本首完', '1 song') : this.t('定时', 'Timer')}</span>
          </button>
          <button class="im-rail-btn" data-act="open-tv-cast-now">
            ${ICON_CAST}
            <span>${this.t('电视', 'TV')}</span>
          </button>
          <button class="im-rail-btn" data-act="feed-toggle-aspect">
            ${this.feedVideoAspect === 1 ? ICON_SQUARE_FILL : ICON_ASPECT_RATIO_FILL}
            <span>${this.feedVideoAspect === 1 ? '1:1' : this.feedVideoAspect === 2 ? '9:16' : '16:9'}</span>
          </button>
          <button class="im-rail-btn ${this.repeatMode === 'one' ? 'on' : ''}" data-act="feed-toggle-repeat-one">
            ${this.repeatMode === 'one' ? ICON_REPEAT_ONE_FILL : ICON_REPEAT_FILL}
            <span>${this.t('循环', 'Repeat')}</span>
          </button>
        </div>

        <!-- Bottom Song Info + Scrub Bar (1:1 V1 ImmersiveRadio.kt:212-255) -->
        <div class="im-bottom-zone">
          <div class="im-song-info">
            <div style="display:flex;align-items:center;gap:8px;min-width:0;">
              <button style="font-size:21px;font-weight:800;color:#FFFFFF;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:74%;" data-act="open-feed-review">${esc(this.songTitle(cur))}</button>
              ${
                cur.score != null
                  ? `<button class="sp-score-tag" style="font-size:12px;padding:2px 7px;" data-act="open-feed-review">${this.t(`神学 ${cur.score.toFixed(1)} 分`, `Theo ${cur.score.toFixed(1)}`)}</button>`
                  : ''
              }
            </div>
            <div style="display:flex;align-items:center;gap:8px;min-width:0;">
              <button style="font-size:14px;color:#D8D1E8;font-weight:600;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-act="feed-open-artist" data-idx="${cur.artistIdx}">@${esc(this.songArtist(cur))}</button>
              <span style="font-size:11.5px;color:rgba(216,209,232,0.68);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">· ${esc(this.explainCurrentSong(cur))}</span>
            </div>
          </div>

          ${scrubRow({ posSec: this.playback.positionSec, durSec: this.playback.durationSec, sliderId: 'im-feed-slider', posId: 'im-feed-pos', durId: 'im-feed-dur', layout: 'stacked', timesStyle: 'color:#D8D1E8;', hint: this.t('↑↓ 上下划切歌 · 双击点赞 · 横屏全屏字幕', 'Swipe ↑↓ to switch · Double-tap to like · Rotate for subtitles') })}
        </div>
      </div>

      ${this.feedDrawerOpen ? this.renderFeedDrawer() : ''}
      ${this.feedQueueOpen ? this.renderFeedQueueSheet(cur) : ''}
      ${this.feedPlaylistPickerOpen ? this.renderFeedPlaylistPicker(cur) : ''}
      ${this.feedStopMenuOpen ? this.renderFeedStopSheet(cur) : ''}
      ${this.feedSleepMenuOpen ? this.renderFeedSleepSheet() : ''}
      ${this.feedReviewOpen ? this.renderFeedReviewSheet(cur) : ''}
    `;
  }

  /**
   * 1:1 V1 FullScreenVideo + TvLyrics (Music.kt:427-732 & TimedLyrics.kt:439-504):
   * - Full-bleed edge-to-edge video (`fill` no black bars or `fit` 16:9)
   * - Synchronized bilingual video subtitles (`TvLyrics`: white bold sans + strong black drop shadow, no background box;
   *   Chinese translation 100% opaque white + bold)
   * - Top-right shadowed `Tov` button opening in-frame subtitle settings (`字幕大小: 关 + 4 档`, `字幕位置: 居上/居中/居下`, `画面模糊: 关/弱/中/强`, `画面铺满`)
   * - Full Douyin gestures + double-tap star/save + left half-screen 电台设置 + right half-screen 音乐人 song list
   */
  renderImmersiveLandscapeOverlay(this: TovCoreSpotifyV2, 
    cur: SongView,
    isVideoMode: boolean,
    webVideoEmbed: boolean,
  ): string {
    const hasSubtitles = this.hasAnyFeedSubtitles();
    const showSubtitles = this.fullLyricLevel > 0 && hasSubtitles;
    const effBlur = this.getEffectiveLandscapeBlur();
    const blurPx = [0, 10, 22, 38][effBlur] || 0;
    const scrimAlpha = [0, 0.30, 0.45, 0.60][effBlur] || 0;

    // V1 FULL_LYRIC_SCALE: 4 steps for main line & sub line
    const mainFontPx = [0, 22, 29, 37, 46][this.fullLyricLevel] || 29;
    const subFontPx = [0, 17, 22, 28, 35][this.fullLyricLevel] || 22;
    const tvPair = this.computeTvSubtitlePair();
    const stageVerse = this.computeCurrentStageVerse();
    if (stageVerse) {
      this.scheduleStageVerseFade(`${cur.id}|${stageVerse.ref}`);
    } else {
      this.scheduleStageVerseFade('');
    }
    const isFav = this.store.state.reactions.favorite.has(cur.id);

    // Left Half-Screen (歌单队列 in Playlist Mode / 电台设置 in Radio Mode) or Right Half-Screen 音乐人
    let halfPanelHtml = '';
    if (this.feedLandSide === 1 && !this.contextIsRadio) {
      halfPanelHtml = `
        <div class="im-land-half-panel left" onclick="event.stopPropagation()">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <strong style="font-size:17px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(this.contextTitle || this.t('当前歌单', 'Current Setlist'))}</strong>
            <div style="display:flex;gap:6px;flex-shrink:0;">
              <button class="im-action-pill gold" data-act="open-tv-cast-now">${this.t('投电视', 'TV')}</button>
              <button class="btn-pill" style="min-height:38px;padding:0 12px;" data-act="close-land-panel">${this.t('完成', 'Done')}</button>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:2px;">
            ${this.contextQueue
              .map((s: SongView, idx: number) => {
                const active = idx === this.contextIdx;
                return `<button class="sp-sheet-item" style="padding:8px 10px;border-radius:8px;${active ? 'background:var(--theology-bg);color:var(--theology-text);' : ''}" data-act="play-ctxq-idx" data-idx="${idx}">
                  <span style="width:22px;font-size:12px;color:var(--text-secondary);">${active ? '▶' : idx + 1}</span>
                  <div style="flex:1;min-width:0;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:${active ? '800' : '600'};">${esc(this.songTitle(s))}</div>
                </button>`;
              })
              .join('')}
          </div>
        </div>
      `;
    } else if (this.feedLandSide === 1) {
      const { counts } = this.corpus.inspectAndSampleFeed({
        prefs: this.feedPrefs,
        favIds: this.store.state.reactions.favorite,
        playlistSongIds: this.collectAllPlaylistSongIds(),
        moreIds: this.store.state.reactions.more,
        skipIds: this.store.state.reactions.skip,
        blockedArtists: this.store.state.artistPrefs.block,
        lessArtists: this.store.state.artistPrefs.less,
        weights: this.currentWeights(),
        sampleSize: 0,
      });
      halfPanelHtml = `
        <div class="im-land-half-panel left" onclick="event.stopPropagation()">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong style="font-size:18px;font-weight:800;">${this.t('电台设置', 'Radio Settings')}</strong>
            <button class="btn-pill" style="min-height:38px;padding:0 12px;" data-act="close-land-panel">${this.t('完成', 'Done')}</button>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.1);">
            <span style="font-size:14px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:62%;">${esc(this.songTitle(cur))}</span>
            <button class="im-qpill" data-act="open-feed-pl-picker">＋ ${this.t('加入歌单 / 选歌单', 'Add to Playlist')}</button>
          </div>
          <div class="im-def-group">
            <button class="im-qpill ${this.feedPrefs.station === 'mine' ? 'on' : ''}" data-act="feed-set-station" data-st="mine">${this.t('我的电台', 'My Radio')}</button>
            <button class="im-qpill ${this.feedPrefs.station === 'saved' ? 'on' : ''}" data-act="feed-set-station" data-st="saved">${this.t('收藏电台', 'Saved')}</button>
            <button class="im-qpill ${this.feedPrefs.station === 'playlists' ? 'on' : ''}" data-act="feed-set-station" data-st="playlists">${this.t('我的歌单', 'Playlists')}</button>
          </div>
          <div class="im-def-group">
            <button class="im-qpill ${this.feedPrefs.slow ? 'on' : ''}" data-act="feed-toggle-lane" data-lane="s">${this.t('偏慢歌', 'Slow')} ${counts.slow}</button>
            <button class="im-qpill ${this.feedPrefs.fast ? 'on' : ''}" data-act="feed-toggle-lane" data-lane="f">${this.t('偏快歌', 'Upbeat')} ${counts.fast}</button>
            ${
              this.corpus.iosYoutubeOnly
                ? ''
                : `<button class="im-qpill ${this.feedPrefs.allowVideo ? 'on' : ''}" data-act="feed-toggle-src" data-src="video">${this.t('视频', 'Video')} ${counts.video}</button>
            <button class="im-qpill ${this.feedPrefs.allowAudio ? 'on' : ''}" data-act="feed-toggle-src" data-src="audio">${this.t('音频', 'Audio')} ${counts.audio}</button>`
            }
          </div>
          <div class="im-def-group">
            <button class="im-qpill ${this.feedPrefs.langs.has('en') ? 'on' : ''}" data-act="feed-toggle-lang" data-lang="en">${this.t('英', 'EN')} ${counts.en}</button>
            <button class="im-qpill ${this.feedPrefs.langs.has('zh') ? 'on' : ''}" data-act="feed-toggle-lang" data-lang="zh">${this.t('中', 'ZH')} ${counts.zh}</button>
            <button class="im-qpill ${this.feedPrefs.langs.has('ko') ? 'on' : ''}" data-act="feed-toggle-lang" data-lang="ko">${this.t('韩', 'KO')} ${counts.ko}</button>
            <button class="im-qpill ${this.feedPrefs.langs.has('ja') ? 'on' : ''}" data-act="feed-toggle-lang" data-lang="ja">${this.t('日', 'JA')} ${counts.ja}</button>
          </div>
          <div class="im-def-group">
            ${[7, 8, 9, 0]
              .map((v) => {
                const cnt = v === 7 ? counts.theo7 : v === 8 ? counts.theo8 : v === 9 ? counts.theo9 : counts.theoAny;
                return `<button class="im-qpill ${this.feedPrefs.minTheo === v ? 'on' : ''}" data-act="feed-set-theo" data-v="${v}">${v > 0 ? this.t(`${v}分+`, `${v}+`) : this.t('不限', 'Any')} ${cnt}</button>`;
              })
              .join('')}
          </div>
        </div>
      `;
    } else if (this.feedLandSide === 2) {
      const artistSongs = this.corpus
        .querySongs({ artistIdx: cur.artistIdx, limit: 60 })
        .items.filter((s: SongView) => s.playable);
      halfPanelHtml = `
        <div class="im-land-half-panel right" onclick="event.stopPropagation()">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div>
              <strong style="font-size:18px;font-weight:800;">${esc(this.songArtist(cur))}</strong>
              <div style="font-size:12px;color:var(--text-secondary);">${artistSongs.length} ${this.t('首可播 · 点歌即刻切换', 'songs · tap to play')}</div>
            </div>
            <button class="btn-pill" style="min-height:38px;padding:0 12px;" data-act="close-land-panel">${this.t('完成', 'Done')}</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:2px;">
            ${artistSongs
              .map((s: SongView) => {
                const active = s.id === cur.id;
                return `<button class="sp-sheet-item" style="padding:8px 10px;border-radius:8px;${active ? 'background:rgba(139,92,246,0.22);color:#A78BFA;' : ''}" data-act="land-play-artist-song" data-id="${esc(s.id)}">
                  <div style="flex:1;min-width:0;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:${active ? '800' : '600'};">${esc(this.songTitle(s))}</div>
                  ${s.score != null ? `<span style="font-size:12px;color:var(--text-secondary);">${s.score.toFixed(1)}</span>` : ''}
                </button>`;
              })
              .join('')}
          </div>
        </div>
      `;
    }

    return `
      <div id="im-feed-root" class="im-land-overlay ${isVideoMode ? 'video-bg' : 'audio-bg'}">
        ${
          isVideoMode
            ? `<div id="im-feed-video-slot" class="im-land-video-slot ${this.fullVideoFill ? 'fill' : 'fit'}" style="${webVideoEmbed && blurPx > 0 ? `filter:blur(${blurPx}px);` : ''}">
                ${
                  webVideoEmbed
                    ? `<iframe src="https://www.youtube-nocookie.com/embed/${esc(cur.youtubeId)}?autoplay=1&playsinline=1&enablejsapi=1" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen title="YouTube"></iframe>`
                    : ''
                }
              </div>`
            : `<div style="position:absolute;top:max(16px,env(safe-area-inset-top,14px));left:max(24px,env(safe-area-inset-left,24px));z-index:10;pointer-events:none;">
                <div style="font-size:18px;font-weight:800;color:#FFFFFF;">${esc(this.songTitle(cur))}</div>
                <div style="font-size:13px;color:rgba(255,255,255,0.76);">${esc(this.songArtist(cur))}</div>
              </div>`
        }

        ${
          scrimAlpha > 0
            ? `<div class="im-land-blur-scrim" style="background:rgba(0,0,0,${scrimAlpha});"></div>`
            : ''
        }

        <!-- Full-Screen Gesture Shield (Tap=Play/Pause, DoubleTap=Star+Save, Up/Down=Next/Prev, Right=Settings, Left=Artist) -->
        <div id="im-stage-gesture" class="im-land-gesture-shield"></div>

        ${
          stageVerse
            ? `<div id="im-tv-verse" class="im-tv-verse ${!isVideoMode && this.fullLyricPos !== 0 ? 'under-meta' : ''} ${this.fullLyricPos === 0 ? 'avoid-top' : ''} ${this.stageVerseFaded ? 'faded' : ''}">
                <div class="im-tv-vref">${esc(stageVerse.ref)}</div>
                ${stageVerse.text ? `<div class="im-tv-vtxt">${esc(stageVerse.text)}</div>` : ''}
              </div>`
            : ''
        }

        <!-- V1 TvLyrics Video Subtitles (No Background Box, White Bold Sans + Drop Shadow) -->
        ${
          showSubtitles
            ? `<div id="im-tv-lyrics" class="im-tv-lyrics pos-${this.fullLyricPos}">
                <div id="im-tv-lrc-main" class="im-tv-main" style="font-size:${mainFontPx}px;">${esc(tvPair.main)}</div>
                <div id="im-tv-lrc-sub" class="im-tv-sub ${tvPair.toneNext ? 'tone-next' : ''}" style="font-size:${subFontPx}px;">${esc(tvPair.sub)}</div>
              </div>`
            : ''
        }

        ${
          !this.playback.playing || this.feedPauseHint
            ? `<div class="im-pause-badge">${this.playback.playing ? ICON_PAUSE : ICON_PLAY}</div>`
            : ''
        }

        ${
          this.feedDblTapStar || this.feedDblTapSave
            ? `<div class="im-dbltap-center">
                ${this.feedDblTapStar ? `<div style="color:#8B5CF6;transform:scale(2.4);margin-bottom:14px;">${ICON_STAR_FILL}</div>` : ''}
                ${
                  this.feedDblTapSave
                    ? `<button class="btn-pill" style="background:rgba(0,0,0,0.62);color:${isFav ? '#A78BFA' : '#FFFFFF'};border:1px solid rgba(255,255,255,0.22);padding:8px 16px;gap:6px;" data-act="fav" data-id="${esc(cur.id)}">
                        ${ICON_BOOKMARK_FILL}
                        <span>${isFav ? this.t('已收藏', 'Saved') : this.t('收藏', 'Save')}</span>
                      </button>`
                    : ''
                }
              </div>`
            : ''
        }

        <!-- Top-Right TOV Logo Control (opens Subtitle, Scaling & TV Cast popover) -->
        <div class="im-land-top-actions">
          <button class="im-land-shadow-btn im-land-tov-btn" data-act="toggle-land-style" aria-label="Tov" title="${this.t('Tov 设置与电视', 'Tov Settings & TV')}">
            <img class="im-land-tov-logo" src="${TOV_LOGO_DATA_URI}" alt="Tov" draggable="false" />
          </button>
        </div>

        <!-- V1 In-Frame Subtitle, Scaling & TV Cast Popover (Simplified) -->
        ${
          this.feedLandStyleOpen
            ? `<div class="im-land-style-popover" onclick="event.stopPropagation()">
                <div style="font-size:12px;font-weight:700;color:var(--theology-text);">${this.t('歌词字号', 'Lyrics Size')}</div>
                <div class="im-land-style-row">
                  <button class="im-land-chip ${this.fullLyricLevel === 0 ? 'on' : ''}" data-act="land-set-lrc-size" data-v="0">${this.t('关', 'Off')}</button>
                  <button class="im-land-chip ${this.fullLyricLevel === 1 ? 'on' : ''}" style="font-size:14px;" data-act="land-set-lrc-size" data-v="1">A</button>
                  <button class="im-land-chip ${this.fullLyricLevel === 2 ? 'on' : ''}" style="font-size:17px;" data-act="land-set-lrc-size" data-v="2">A</button>
                  <button class="im-land-chip ${this.fullLyricLevel === 3 ? 'on' : ''}" style="font-size:20px;" data-act="land-set-lrc-size" data-v="3">A</button>
                  <button class="im-land-chip ${this.fullLyricLevel === 4 ? 'on' : ''}" style="font-size:23px;" data-act="land-set-lrc-size" data-v="4">A</button>
                </div>

                <div style="font-size:12px;font-weight:700;color:var(--theology-text);">${this.t('画面显示', 'Display')}</div>
                <div class="im-land-style-row">
                  <button class="im-land-chip ${this.fullVerseOn ? 'on' : ''}" data-act="land-set-verse" data-v="${this.fullVerseOn ? '0' : '1'}">${this.t('经文', 'Scripture')}</button>
                  <button class="im-land-chip" data-act="land-set-lrc-pos" data-v="${(this.fullLyricPos + 2) % 3}">${[this.t('居上', 'Top'), this.t('居中', 'Mid'), this.t('居下', 'Bot')][this.fullLyricPos]}</button>
                  <button class="im-land-chip ${this.fullLyricBlur > 0 ? 'on' : ''}" data-act="land-set-lrc-blur" data-v="${(this.fullLyricBlur + 1) % 4}">${this.t('模糊', 'Blur')}:${[this.t('关', 'Off'), this.t('弱', '1'), this.t('中', '2'), this.t('强', '3')][this.fullLyricBlur]}</button>
                  ${
                    isVideoMode
                      ? `<button class="im-land-chip ${this.fullVideoFill ? 'on' : ''}" data-act="land-set-fill" data-v="${this.fullVideoFill ? '0' : '1'}">${this.fullVideoFill ? this.t('铺满', 'Fill') : '16:9'}</button>`
                      : ''
                  }
                </div>

                <div class="im-land-style-divider"></div>
                <div class="im-land-style-row">
                  <button class="im-land-chip im-land-tv-btn" data-act="open-tv-cast-now">${this.t('播放到电视', 'Play on TV')}</button>
                  ${
                    this.feedLandscapeLock
                      ? `<button class="im-land-chip" data-act="feed-exit-landscape">${this.t('退出大屏', 'Exit Stage')}</button>`
                      : ''
                  }
                </div>
              </div>`
            : ''
        }

        ${halfPanelHtml}
      </div>
      ${this.feedPlaylistPickerOpen ? this.renderFeedPlaylistPicker(cur) : ''}
    `;
  }
}
