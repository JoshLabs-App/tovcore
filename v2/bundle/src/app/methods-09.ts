/** app.ts 拆分：TovCoreSpotifyV2 方法第 9 组（纯搬移，经 app.ts 挂到原型上）。 */
import { type SongView } from '../corpus.ts';
import { ICON_CLOSE_X, ICON_BLOCK_SONG, ICON_MOON_TIMER, svgSaveState, esc } from './helpers.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';

export class AppMethods09 {

  renderFeedDrawer(this: TovCoreSpotifyV2): string {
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
    const favCount = this.store.state.reactions.favorite.size;
    const plCount = [...this.store.state.playlists.values()].filter((p) => !p.deleted).length;
    const focusDict = this.corpus.index?.dicts.focus || [];

    return `
      <div class="im-drawer-backdrop" data-act="close-feed-drawer">
        <div class="im-drawer-sheet" onclick="event.stopPropagation()">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong style="font-size:19px;font-weight:800;">${this.t('电台设置', 'Radio Settings')}</strong>
            <button class="btn-pill primary" style="min-height:38px;padding:0 14px;" data-act="close-feed-drawer">${this.t('完成', 'Done')}</button>
          </div>

          <!-- Stations (我的电台 / 收藏电台 / 我的歌单) -->
          <div style="display:flex;flex-direction:column;gap:4px;">
            <div style="font-size:12.5px;font-weight:700;color:var(--text-secondary);">${this.t('播放范围', 'Play From')}</div>
            <div class="im-station-row ${this.feedPrefs.station === 'mine' ? 'on' : ''}">
              <button style="flex:1;text-align:left;" data-act="feed-set-station" data-st="mine">
                <div style="font-size:14.5px;font-weight:700;color:#fff;">${this.t('我的电台', 'My Radio')}</div>
                <div style="font-size:12px;color:var(--text-secondary);">${this.feedPrefs.skipSaved ? this.t('按口味推荐 · 不放已收藏', 'Your taste · skip saved') : this.t('按你的口味一直放下去', 'Plays to your taste')}</div>
              </button>
              <button class="im-qpill ${this.feedPrefs.skipSaved ? 'on' : ''}" data-act="feed-toggle-skipsaved">${this.t('不放收藏', 'No saved')}</button>
            </div>

            <button class="im-station-row ${this.feedPrefs.station === 'saved' ? 'on' : ''}" data-act="feed-set-station" data-st="saved">
              <div style="flex:1;">
                <div style="font-size:14.5px;font-weight:700;color:#fff;">${this.t('收藏电台', 'Saved Songs')}</div>
                <div style="font-size:12px;color:var(--text-secondary);">${this.t(`只放我收藏的 ${favCount} 首诗歌`, `Only your ${favCount} saved songs`)}</div>
              </div>
            </button>

            <button class="im-station-row ${this.feedPrefs.station === 'playlists' ? 'on' : ''}" data-act="feed-set-station" data-st="playlists">
              <div style="flex:1;">
                <div style="font-size:14.5px;font-weight:700;color:#fff;">${this.t('我的歌单', 'My Playlists')}</div>
                <div style="font-size:12px;color:var(--text-secondary);">${this.t(`${plCount} 张歌单连续播放`, `Play across ${plCount} playlists`)}</div>
              </div>
            </button>
          </div>

          <!-- V1 RadioDefine: 想听什么 + Live Song Counts -->
          <div style="display:flex;flex-direction:column;gap:10px;border-top:1px solid var(--divider);padding-top:12px;">
            <div style="display:flex;justify-content:space-between;align-items:baseline;">
              <span style="font-size:12.5px;font-weight:700;color:var(--text-secondary);">${this.t('想听什么', 'What to Play')}</span>
              <span style="font-size:12px;font-weight:700;color:#A78BFA;">${this.t(`当前电台池 ${counts.matched.toLocaleString()} 首`, `${counts.matched.toLocaleString()} songs`)}</span>
            </div>

            <!-- Tempo & Source -->
            <div class="im-def-group">
              <button class="im-qpill ${this.feedPrefs.slow ? 'on' : ''}" data-act="feed-toggle-lane" data-lane="s">${this.t('偏慢歌', 'Slower')} ${counts.slow}</button>
              <button class="im-qpill ${this.feedPrefs.fast ? 'on' : ''}" data-act="feed-toggle-lane" data-lane="f">${this.t('偏快歌', 'Upbeat')} ${counts.fast}</button>
              ${
                this.corpus.iosYoutubeOnly
                  ? ''
                  : `<span style="width:1px;height:14px;background:var(--divider);"></span>
              <button class="im-qpill ${this.feedPrefs.allowVideo ? 'on' : ''}" data-act="feed-toggle-src" data-src="video">${this.t('视频', 'Video')} ${counts.video}</button>
              <button class="im-qpill ${this.feedPrefs.allowAudio ? 'on' : ''}" data-act="feed-toggle-src" data-src="audio">${this.t('音频', 'Audio')} ${counts.audio}</button>`
              }
            </div>

            <!-- Languages (EN / ZH / KO / JA) -->
            <div class="im-def-group">
              <span style="font-size:12px;color:var(--text-secondary);margin-right:2px;">${this.t('语言', 'Lang')}</span>
              <button class="im-qpill ${this.feedPrefs.langs.has('en') ? 'on' : ''}" data-act="feed-toggle-lang" data-lang="en">${this.t('英', 'EN')} ${counts.en}</button>
              <button class="im-qpill ${this.feedPrefs.langs.has('zh') ? 'on' : ''}" data-act="feed-toggle-lang" data-lang="zh">${this.t('中', 'ZH')} ${counts.zh}</button>
              <button class="im-qpill ${this.feedPrefs.langs.has('ko') ? 'on' : ''}" data-act="feed-toggle-lang" data-lang="ko">${this.t('韩', 'KO')} ${counts.ko}</button>
              <button class="im-qpill ${this.feedPrefs.langs.has('ja') ? 'on' : ''}" data-act="feed-toggle-lang" data-lang="ja">${this.t('日', 'JA')} ${counts.ja}</button>
            </div>

            <!-- Lyric Focus -->
            ${
              focusDict.length > 0
                ? `<div class="im-def-group">
                    <span style="font-size:12px;color:var(--text-secondary);margin-right:2px;">${this.t('焦点', 'Focus')}</span>
                    ${focusDict
                      .map(
                        (f) =>
                          `<button class="im-qpill ${this.feedPrefs.focus.has(f.code) ? 'on' : ''}" data-act="feed-toggle-focus" data-code="${esc(f.code)}">${esc(this.uiLang === 'en' ? f.en : f.zh)}</button>`,
                      )
                      .join('')}
                  </div>`
                : ''
            }

            <!-- Theological Floor -->
            <div class="im-def-group">
              <span style="font-size:12px;color:var(--text-secondary);margin-right:2px;">${this.t('神学分', 'Theology Score')}</span>
              ${[7, 8, 9, 0]
                .map((v) => {
                  const cnt = v === 7 ? counts.theo7 : v === 8 ? counts.theo8 : v === 9 ? counts.theo9 : counts.theoAny;
                  return `<button class="im-qpill ${this.feedPrefs.minTheo === v ? 'on' : ''}" data-act="feed-set-theo" data-v="${v}">${v > 0 ? this.t(`${v}分+`, `${v}+`) : this.t('不限', 'Any')} ${cnt}</button>`;
                })
                .join('')}
            </div>

            ${
              this.store.state.artistPrefs.block.size > 0 || this.store.state.artistPrefs.less.size > 0
                ? `<div style="display:flex;flex-direction:column;gap:6px;border-top:1px solid var(--divider);padding-top:10px;">
                    <span style="font-size:12px;color:var(--text-secondary);font-weight:700;">${this.t('歌手过滤与少推（点击恢复）', 'Filtered & Less-Recommended Artists (Tap to restore)')}</span>
                    <div class="im-def-group">
                      ${[...this.store.state.artistPrefs.block]
                        .map(
                          (ar) =>
                            `<button class="im-qpill" style="border-color:var(--danger);color:var(--danger);" data-act="artist-pref-toggle" data-artist="${esc(ar)}" data-kind="none">⊘ ${esc(this.corpus.displayArtistName(ar, this.uiLang))} ✕</button>`,
                        )
                        .join('')}
                      ${[...this.store.state.artistPrefs.less]
                        .map(
                          (ar) =>
                            `<button class="im-qpill" style="border-color:#F6C98B;color:#F6C98B;" data-act="artist-pref-toggle" data-artist="${esc(ar)}" data-kind="none">↓ ${esc(this.corpus.displayArtistName(ar, this.uiLang))} ✕</button>`,
                        )
                        .join('')}
                    </div>
                  </div>`
                : ''
            }

            <div style="display:flex;gap:8px;padding-top:4px;">
              <button class="btn-pill" data-act="feed-reset-prefs">${this.t('恢复默认偏好', 'Reset Defaults')}</button>
              <button class="btn-pill primary" data-act="feed-resample-now">${this.t('按此条件换一批', 'Refresh Stream')}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  renderPlaylistPickerModal(this: TovCoreSpotifyV2): string {
    const s = this.corpus.getSongById(this.playlistPickerSongId || '');
    if (!s) return '';
    return this.renderFeedPlaylistPicker(s, true);
  }

  renderFeedPlaylistPicker(this: TovCoreSpotifyV2, cur: SongView, globalBackdrop = false): string {
    const playlists = [...this.store.state.playlists.values()]
      .filter((p) => !p.deleted)
      .sort((a, b) => {
        const aHas = a.songIds.includes(cur.id) ? 0 : 1;
        const bHas = b.songIds.includes(cur.id) ? 0 : 1;
        if (aHas !== bHas) return aHas - bHas;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      });
    const closeAct = globalBackdrop ? 'close-pl-picker' : 'close-feed-subsheet';
    return `
      <div class="sp-sheet-backdrop" data-act="${closeAct}">
        <div class="sp-action-sheet" style="max-height:82dvh;overflow-y:auto;" onclick="event.stopPropagation()">
          <div class="sp-sheet-handle"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:4px 8px 8px;border-bottom:1px solid var(--divider);">
            <div style="min-width:0;flex:1;">
              <strong style="font-size:16px;display:block;">${this.t('加入或移出歌单', 'Add / Remove from Playlists')}</strong>
              <span style="font-size:12px;color:var(--text-secondary);display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(this.songTitle(cur))} · ${esc(this.songArtist(cur))}</span>
            </div>
            <button class="icon-44" style="width:38px;height:38px;" data-act="${closeAct}" aria-label="Close">✕</button>
          </div>
          <form id="v2-pl-picker-new-form" data-song-id="${esc(cur.id)}" style="display:flex;gap:8px;padding:8px 4px 6px;">
            <input name="name" type="text" maxlength="60" class="field-input" style="flex:1;min-height:40px;" placeholder="${this.t('输入新歌单名（留空自动命名）…', 'New playlist name (optional)…')}" />
            <button type="submit" class="btn-pill primary" style="min-height:40px;padding:0 14px;font-size:12.5px;flex-shrink:0;">＋ ${this.t('新建并加入', 'Create & Add')}</button>
          </form>
          ${
            playlists.length === 0
              ? `<p style="padding:12px 8px;color:var(--text-secondary);font-size:13px;">${this.t('还没有歌单，点上方「新建并加入」即可创建。', 'No playlists yet. Create one above.')}</p>`
              : playlists
                  .map((pl) => {
                    const has = pl.songIds.includes(cur.id);
                    return `<button class="sp-sheet-item" data-act="pl-toggle-song" data-pl="${esc(pl.playlistId)}" data-id="${esc(cur.id)}">
                      ${svgSaveState(has, 22)}
                      <div style="flex:1;min-width:0;">
                        <div style="font-weight:700;">${esc(pl.name)}</div>
                        <div style="font-size:12px;color:var(--text-secondary);">${pl.songIds.length} ${this.t('首', 'songs')} · ${has ? this.t('已在歌单 · 点击移出', 'In playlist · tap to remove') : this.t('点击加入', 'Tap to add')}</div>
                      </div>
                    </button>`;
                  })
                  .join('')
          }
        </div>
      </div>
    `;
  }

  renderFeedStopSheet(this: TovCoreSpotifyV2, cur: SongView): string {
    return `
      <div class="sp-sheet-backdrop" data-act="close-feed-subsheet">
        <div class="sp-action-sheet" onclick="event.stopPropagation()">
          <div class="sp-sheet-handle"></div>
          <strong style="padding:4px 8px 8px;font-size:16px;">${this.t('不再播放', 'Don’t Play')}</strong>
          <button class="sp-sheet-item" data-act="sheet-skip-song" data-id="${esc(cur.id)}">
            ${ICON_BLOCK_SONG}
            <span>${this.t(`不再播放这首歌「${this.songTitle(cur)}」`, `Don’t play "${this.songTitle(cur)}"`)}</span>
          </button>
          <button class="sp-sheet-item" style="color:var(--danger);" data-act="feed-block-artist" data-artist="${esc(cur.artist)}">
            ${ICON_CLOSE_X}
            <span>${this.t(`屏蔽该音乐人「${this.songArtist(cur)}」`, `Block artist "${this.songArtist(cur)}"`)}</span>
          </button>
        </div>
      </div>
    `;
  }

  renderFeedSleepSheet(this: TovCoreSpotifyV2): string {
    return `
      <div class="sp-sheet-backdrop" data-act="close-feed-subsheet">
        <div class="sp-action-sheet" onclick="event.stopPropagation()">
          <div class="sp-sheet-handle"></div>
          <strong style="padding:4px 8px 8px;font-size:16px;">${this.t('睡眠定时关闭', 'Sleep Timer')}</strong>
          ${[15, 30, 45, 60, 90]
            .map(
              (m) =>
                `<button class="sp-sheet-item" data-act="feed-set-sleep" data-min="${m}">${ICON_MOON_TIMER}<span>${this.t(`${m} 分钟后暂停`, `${m} minutes`)}</span></button>`,
            )
            .join('')}
          <button class="sp-sheet-item" data-act="feed-set-sleep" data-min="song">${ICON_MOON_TIMER}<span>${this.t('播完当前这首后暂停', 'End of current song')}</span></button>
          ${
            this.sleepTimerEndMs || this.sleepEndOfSong
              ? `<button class="sp-sheet-item" style="color:var(--danger);" data-act="feed-set-sleep" data-min="off">${ICON_CLOSE_X}<span>${this.t('关闭睡眠定时', 'Turn off sleep timer')}</span></button>`
              : ''
          }
        </div>
      </div>
    `;
  }

  renderFeedQueueSheet(this: TovCoreSpotifyV2, cur: SongView): string {
    return `
      <div class="sp-sheet-backdrop" data-act="close-feed-subsheet">
        <div class="sp-action-sheet" style="max-height:82dvh;" onclick="event.stopPropagation()">
          <div class="sp-sheet-handle"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:2px 4px 10px;border-bottom:1px solid var(--divider);">
            <div style="min-width:0;flex:1;">
              <div style="font-size:16.5px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(this.contextTitle || this.t('播放队列', 'Queue'))}</div>
              <div style="font-size:12.5px;color:var(--text-secondary);">${this.t(`共 ${this.contextQueue.length} 首 · 上下划或点选切歌`, `${this.contextQueue.length} songs · swipe or tap to jump`)}</div>
            </div>
            <button class="im-action-pill gold" data-act="open-tv-cast-now">${this.t('播放到电视', 'Play on TV')}</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:2px;padding-top:6px;">
            ${this.contextQueue
              .map((s, idx) => {
                const active = s.id === cur.id && idx === this.contextIdx;
                return `<button class="sp-sheet-item" style="min-height:46px;${active ? 'background:var(--theology-bg);color:var(--theology-text);' : ''}" data-act="play-ctxq-idx" data-idx="${idx}">
                  <span style="width:24px;text-align:center;font-size:13px;font-weight:700;color:${active ? 'var(--primary)' : 'var(--text-secondary)'};">${active ? '▶' : idx + 1}</span>
                  <div style="flex:1;min-width:0;">
                    <div style="font-weight:${active ? '800' : '600'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(this.songTitle(s))}</div>
                    <div style="font-size:12px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(this.songArtist(s))}</div>
                  </div>
                </button>`;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  renderFeedReviewSheet(this: TovCoreSpotifyV2, cur: SongView): string {
    return `
      <div class="sp-sheet-backdrop" data-act="close-feed-subsheet">
        <div class="sp-action-sheet" style="max-height:82dvh;" onclick="event.stopPropagation()">
          <div class="sp-sheet-handle"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;padding:2px 4px 10px;">
            <div>
              <div style="font-size:17px;font-weight:800;">${esc(this.songTitle(cur))}</div>
              <div style="font-size:13px;color:var(--text-secondary);">${esc(this.songArtist(cur))}</div>
            </div>
            <div style="display:flex;gap:6px;">
              <button class="btn-pill" style="min-height:38px;padding:0 10px;font-size:12px;" data-act="export-pptx">${this.t('导出 PPT', 'Export PPT')}</button>
              <button class="btn-pill" style="min-height:38px;padding:0 10px;font-size:12px;" data-act="share-song" data-id="${esc(cur.id)}">${this.t('分享', 'Share')}</button>
            </div>
          </div>
          ${this.renderTheologyAndTasteHtml(cur)}
        </div>
      </div>
    `;
  }

  /** 歌词投屏翻页（按钮和键盘共用）；到头不再翻 */
  stepProjector(this: TovCoreSpotifyV2, delta: number): void {
    if (!this.projectorOpen) return;
    const total = this.buildSlidePages().length;
    const next = Math.min(Math.max(0, total - 1), Math.max(0, this.projectorSlideIdx + delta));
    if (next === this.projectorSlideIdx) return;
    this.projectorSlideIdx = next;
    this.render();
  }

  renderProjectorModal(this: TovCoreSpotifyV2): string {
    // 每次重绘按「当前这首」现算：切了歌从第一屏开始，歌词后到也会自己补上
    const curId = this.nowPlaying?.id || '';
    if (curId !== this.projectorSongId) {
      this.projectorSongId = curId;
      this.projectorSlideIdx = 0;
    }
    const pages = this.buildSlidePages();
    const total = pages.length;
    if (this.projectorSlideIdx > Math.max(0, total - 1)) this.projectorSlideIdx = Math.max(0, total - 1);
    const page = pages[this.projectorSlideIdx];
    const atStart = this.projectorSlideIdx <= 0;
    const atEnd = this.projectorSlideIdx >= total - 1;

    return `
      <div class="projector-overlay" role="dialog" aria-label="${this.t('歌词投屏', 'Lyrics projector')}">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span style="color:#F6C98B;font-weight:700;">${esc(this.nowPlaying?.title || '')}${total > 0 ? ` · ${this.projectorSlideIdx + 1} / ${total}` : ''}</span>
          <button class="btn-pill" data-act="close-projector">✕ ${this.t('退出投屏', 'Exit')}</button>
        </div>
        <div class="projector-body">
          ${
            page
              ? `${page.label ? `<div class="projector-label">${esc(page.label)}</div>` : ''}
                 ${page.zh
                   .map(
                     (l, i) =>
                       `<div class="projector-line-zh">${esc(l)}</div>${page.en[i] ? `<div class="projector-line-en">${esc(page.en[i]!)}</div>` : ''}`,
                   )
                   .join('')}`
              : `<div class="projector-line-en">${this.t('这首歌还没有歌词（有的歌词稍后才会加载，加载好会自动出现）', 'No lyrics for this song yet (they may still be loading — they will appear automatically)')}</div>`
          }
        </div>
        <div style="display:flex;justify-content:center;gap:12px;">
          <button class="btn-pill" data-act="proj-prev" ${atStart ? 'disabled' : ''}>← ${this.t('上一页', 'Prev')}</button>
          <button class="btn-pill primary" data-act="proj-next" ${atEnd ? 'disabled' : ''}>${this.t('下一页', 'Next')} →</button>
        </div>
      </div>
    `;
  }
}
