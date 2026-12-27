/** app.ts 拆分：TovCoreSpotifyV2 方法第 7 组（纯搬移，经 app.ts 挂到原型上）。 */
import { coverColors } from '../../../shared/covers.ts';
import { explain } from '../../../shared/reco-rules.ts';
import { type SongView } from '../corpus.ts';
import { ICON_PLAY, ICON_PAUSE, ICON_PREV, ICON_NEXT, ICON_SHUFFLE, ICON_REPEAT, ICON_REPEAT_ONE, ICON_DOTS, ICON_CLOSE_X, ICON_BACK, ICON_CHEVRON_DOWN, ICON_QUEUE, ICON_SHARE_NODES, ICON_PLAYLIST_ADD, ICON_PLAYLIST_CHECK, ICON_BLOCK_SONG, ICON_ARROW_DOWN_SOFT, svgSaveState, esc, fmtTime } from './helpers.ts';
import { playButton, transportRow, scrubRow, miniProgress } from './player-controls.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';

export class AppMethods07 {

  renderTvCastModal(this: TovCoreSpotifyV2): string {
    const tgt = this.tvCastTarget;
    return `
      <div class="sp-sheet-backdrop" data-act="close-tv-cast">
        <div class="sp-action-sheet" style="max-width:460px;margin:auto;border-radius:18px;padding:18px;gap:12px;" onclick="event.stopPropagation()">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div>
              <strong style="font-size:17px;">${this.t('投到电视播放', 'Play on TV')}</strong>
              <div style="font-size:12px;color:var(--text-secondary);">${esc(tgt ? `${tgt.name} · ${tgt.songIds.length} ${this.t('首', 'songs')}` : '')}</div>
            </div>
            <button class="icon-44" data-act="close-tv-cast" aria-label="Close">✕</button>
          </div>
          <div class="im-apple-cast-card">
            <div class="im-apple-cast-title">${this.t('苹果盒子 / 镜像大屏', 'Apple TV / Screen Mirroring')}</div>
            <div class="im-apple-cast-desc">${this.t('整屏大字歌词与经文，iPhone / iPad / Mac 屏幕镜像即可上电视。', 'Full-screen lyrics & Scripture — mirror from iPhone, iPad, or Mac.')}</div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <button type="button" class="btn-pill primary" data-act="enter-v2-tv-stage">${this.t('进入大屏模式', 'Big-Screen Stage')}</button>
              <button type="button" class="btn-pill" data-act="prompt-v2-airplay">AirPlay</button>
            </div>
          </div>
          ${
            this.tvCastDevices.length > 0
              ? `<div style="display:flex;flex-wrap:wrap;gap:8px;">
                   ${this.tvCastDevices.map((d) => `<button type="button" class="btn-pill primary" data-act="tv-cast-device" data-pin="${esc(d.pin)}">${esc(d.label)} (${esc(d.pin)})</button>`).join('')}
                 </div>`
              : ''
          }
          <form id="v2-tv-cast-form" style="display:flex;gap:8px;">
            <input name="pin" class="field-input" inputmode="numeric" maxlength="6" value="${esc(this.tvCastPin)}" placeholder="000000" style="flex:1;text-align:center;font-size:18px;letter-spacing:0.25em;font-weight:700;" required />
            <button type="submit" class="btn-pill primary">${this.t('立即投放', 'Cast')}</button>
          </form>
          ${this.tvCastStatus ? `<p style="font-size:12.5px;color:var(--text-secondary);">${esc(this.tvCastStatus)}</p>` : ''}
          ${
            this.tvCastState
              ? `<div class="theology-card" style="padding:12px;gap:8px;">
                   <div style="font-weight:700;font-size:14px;">${esc(this.tvCastState.title || this.t('正在加载歌单…', 'Loading…'))}</div>
                   <div style="font-size:12px;color:var(--text-secondary);">${esc(this.tvCastState.artist)}</div>
                   <div style="display:flex;gap:8px;flex-wrap:wrap;">
                     <button type="button" class="btn-pill" data-act="tv-cast-cmd" data-cmd="prev" aria-label="Previous">${ICON_PREV}</button>
                     <button type="button" class="btn-pill primary" data-act="tv-cast-cmd" data-cmd="toggle" aria-label="Play or Pause">${this.tvCastState.playing ? ICON_PAUSE : ICON_PLAY}</button>
                     <button type="button" class="btn-pill" data-act="tv-cast-cmd" data-cmd="next" aria-label="Next">${ICON_NEXT}</button>
                     <button type="button" class="btn-pill" data-act="tv-cast-cmd" data-cmd="cc">CC</button>
                   </div>
                 </div>`
              : ''
          }
          <p style="font-size:11.5px;color:var(--text-secondary);line-height:1.45;">
            ${this.t('电视浏览器打开 tovcore.com/tv，屏幕角落会显示数字码（4 位或 6 位）。支持 YouTube 与外部收录曲目。', 'Open tovcore.com/tv in your TV browser and enter the numeric code shown on screen.')}
          </p>
        </div>
      </div>
    `;
  }

  renderTrackRow(this: TovCoreSpotifyV2, 
    s: SongView,
    recordSearchOnClick = false,
    contextIndex?: number,
    removeFromPlId?: string,
  ): string {
    const isPlaying = this.nowPlaying?.id === s.id;
    const isFav = this.store.state.reactions.favorite.has(s.id);
    const playAct = contextIndex !== undefined ? 'play-context-idx' : 'play-single';
    const eqHtml =
      isPlaying && this.playback.playing
        ? `<span class="sp-eq-bars" aria-hidden="true"><i></i><i></i><i></i></span>`
        : '';

    return `
      <div class="track-row ${isPlaying ? 'playing' : ''}">
        <img src="${this.coverUri(s.title, s.artist, true)}" alt="" class="track-thumb" style="width:48px;height:48px;" data-act="${playAct}" data-id="${esc(s.id)}" data-idx="${contextIndex ?? 0}" data-recsearch="${recordSearchOnClick ? '1' : ''}" />
        <div class="track-main">
          <button style="text-align:left;padding:0;" data-act="${playAct}" data-id="${esc(s.id)}" data-idx="${contextIndex ?? 0}" data-recsearch="${recordSearchOnClick ? '1' : ''}">
            <span class="track-title">${eqHtml}${esc(this.songTitle(s))}</span>
          </button>
          <div style="display:flex;align-items:center;gap:6px;min-width:0;">
            ${
              s.score != null
                ? `<span class="sp-score-tag">${s.score.toFixed(1)}</span>`
                : !s.hasEval
                  ? `<span style="font-size:10.5px;padding:1px 6px;border-radius:999px;background:var(--surface-elevated);color:var(--text-secondary);flex-shrink:0;">${this.t('待评鉴', 'Unreviewed')}</span>`
                  : ''
            }
            ${
              s.artistIdx >= 0
                ? `<button class="track-artist-link" data-act="open-artist" data-idx="${s.artistIdx}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(this.songArtist(s))}</button>`
                : `<span class="track-meta" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(this.songArtist(s))}</span>`
            }
          </div>
        </div>
        <div class="track-actions">
          ${
            removeFromPlId
              ? `<button class="icon-44" style="width:38px;height:38px;color:var(--text-secondary);" data-act="pl-toggle-song" data-pl="${esc(removeFromPlId)}" data-id="${esc(s.id)}" title="${this.t('移出歌单', 'Remove from playlist')}" aria-label="Remove from playlist">✕</button>`
              : isFav
                ? `<button class="icon-44" style="width:40px;height:40px;" data-act="fav" data-id="${esc(s.id)}" aria-label="Saved">${svgSaveState(true, 18)}</button>`
                : ''
          }
          <button class="icon-44" style="width:38px;height:38px;" data-act="open-track-menu" data-id="${esc(s.id)}" aria-label="More Options">${ICON_DOTS}</button>
        </div>
      </div>
    `;
  }

  // ==========================================================================
  // 6. NOW PLAYING, LYRICS, THEOLOGY & TWO-LAYER QUEUE
  // ==========================================================================
  renderNowPlayingAndQueueContent(this: TovCoreSpotifyV2, totalQueued: number): string {
    const s = this.nowPlaying;
    if (this.corpus.iosYoutubeOnly) {
      return `
        <div style="position:sticky;top:0;z-index:10;background:var(--surface);padding:12px 14px;border-bottom:1px solid var(--divider);display:flex;align-items:center;justify-content:space-between;">
          <strong style="font-size:14.5px;font-weight:800;">${this.t('神学评鉴与经文', 'Theological Review & Scripture')}</strong>
          ${s?.score != null ? `<span class="badge-theology">${this.t('神学', 'Theology')} ${s.score.toFixed(1)}</span>` : ''}
        </div>
        <div class="np-panel-inner">
          ${
            !s
              ? `<p style="color:var(--text-secondary);">${this.t('选择任意诗歌查看神学评鉴与经文对照', 'Select any song to read its theological review and Scripture references')}</p>`
              : this.renderNowPlayingReviewAndLyrics(s)
          }
        </div>
      `;
    }
    return `
      <div style="position:sticky;top:0;z-index:10;background:var(--surface);padding:10px 14px;border-bottom:1px solid var(--divider);display:flex;gap:6px;">
        <button class="sp-chip ${this.rightMode === 'review' ? 'active' : ''}" style="flex:1;" data-act="right-mode" data-mode="review">
          ${this.t('正在播放', 'Now Playing')}
        </button>
        <button class="sp-chip ${this.rightMode === 'queue' ? 'active' : ''}" style="flex:1;" data-act="right-mode" data-mode="queue">
          ${this.t('队列', 'Queue')} (${totalQueued})
        </button>
      </div>
      <div class="np-panel-inner">
        ${
          !s
            ? `<p style="color:var(--text-secondary);">${this.t('选择任意诗歌开始播放', 'Select a song to play')}</p>`
            : this.rightMode === 'queue'
              ? this.renderTwoLayerQueue(s)
              : this.renderNowPlayingReviewAndLyrics(s)
        }
      </div>
    `;
  }

  renderLyricsCardHtml(this: TovCoreSpotifyV2, cardTintHex?: string): string {
    const { zh: plainLyrics, en: plainTrans } = this.extractPlainLyricsLines();
    let activeIdx = -1;
    if (this.parsedLrc.length > 0) {
      for (let i = 0; i < this.parsedLrc.length; i++) {
        if (this.parsedLrc[i]!.sec <= this.playback.positionSec + 0.25) activeIdx = i;
        else break;
      }
    }
    this.activeLrcIdx = activeIdx;
    const bgStyle = cardTintHex
      ? `background:linear-gradient(165deg, ${cardTintHex} 0%, #28195E 100%);`
      : '';
    const hasAlignedTrans =
      plainTrans.length > 0 &&
      plainTrans.length === plainLyrics.length &&
      plainTrans.some((t, i) => t && t !== plainLyrics[i]);

    return `
      <div class="lyrics-card" style="${bgStyle}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong style="font-size:16px;font-weight:800;">${this.t('歌词预览', 'Lyrics preview')}</strong>
          <div style="display:flex;gap:6px;">
            <button class="btn-pill" style="min-height:38px;padding:0 12px;font-size:12px;background:#FFFFFF;color:#000000;font-weight:800;" data-act="open-projector">${this.t('显示歌词', 'Show lyrics')}</button>
            <button class="btn-pill" style="min-height:38px;padding:0 10px;font-size:12px;background:rgba(0,0,0,0.28);" data-act="export-pptx">${this.t('导出 PPT', 'Export PPT')}</button>
          </div>
        </div>
        ${
          this.parsedLrc.length > 0
            ? `<div class="lyrics-scroll lrc-list">
                ${this.parsedLrc
                  .map(
                    (l, idx) => `<button class="lrc-line ${idx === activeIdx ? 'active' : ''}" data-act="seek-lrc" data-sec="${l.sec}" data-lrc-idx="${idx}">
                      ${esc(l.text)}
                      ${l.trans ? `<span class="lrc-trans">${esc(l.trans)}</span>` : ''}
                    </button>`,
                  )
                  .join('')}
              </div>`
            : hasAlignedTrans
              ? `<div class="lyrics-scroll lrc-list">
                  ${plainLyrics
                    .map((line, idx) => {
                      const tr = plainTrans[idx];
                      return `<div class="lrc-line" style="cursor:default;">${esc(line)}${tr && tr !== line ? `<span class="lrc-trans">${esc(tr)}</span>` : ''}</div>`;
                    })
                    .join('')}
                </div>`
              : `<div class="lyrics-scroll">${esc(plainLyrics.join('\n'))}</div>`
        }
      </div>
    `;
  }

  renderTheologyAndTasteHtml(this: TovCoreSpotifyV2, s: SongView): string {
    const ev = this.activeDetail?.eval;
    const meta = this.activeDetail?.meta;
    const isEn = this.uiLang === 'en';

    return `
      <div class="theology-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:15px;font-weight:800;">${this.t('神学评鉴', 'Theological Review')}</strong>
          ${s.score != null ? `<span class="badge-theology">${this.t('神学', 'Theology')} ${s.score.toFixed(1)}</span>` : ''}
        </div>
        ${
          ev
            ? `${
                ev.sub
                  ? `<div class="sub-bars">
                      <div class="sub-cell"><div class="sub-cell-k">${this.t('圣经 B', 'Biblical')}</div><div class="sub-cell-v">${ev.sub.B}</div></div>
                      <div class="sub-cell"><div class="sub-cell-k">${this.t('焦点 F', 'Focus')}</div><div class="sub-cell-v">${ev.sub.F}</div></div>
                      <div class="sub-cell"><div class="sub-cell-k">${this.t('清晰 C', 'Clarity')}</div><div class="sub-cell-v">${ev.sub.C}</div></div>
                      <div class="sub-cell"><div class="sub-cell-k">${ev.sub.U != null ? this.t('单元 U', 'Units U') : 'R'}</div><div class="sub-cell-v">${ev.sub.U ?? ev.sub.R ?? 0}</div></div>
                    </div>`
                  : ''
              }
              <p style="font-size:13.5px;font-weight:600;line-height:1.5;">${esc(isEn && ev.en?.summary ? ev.en.summary : ev.summary)}</p>
              ${
                ev.hits?.length
                  ? `<div style="display:flex;flex-direction:column;gap:6px;">
                      ${ev.hits
                        .slice(0, 5)
                        .map((h, idx) => {
                          const why = isEn && ev.en?.hits?.[idx]?.why ? ev.en.hits[idx]!.why : h.why;
                          return `<div class="hit-pill">
                            <span class="sp-score-tag" style="margin-right:6px;">${esc(h.code)}</span>
                            ${h.line ? `<strong>「${esc(h.line)}」</strong> ` : ''}
                            <span style="color:var(--text-secondary);">${esc(why)}</span>
                          </div>`;
                        })
                        .join('')}
                    </div>`
                  : ''
              }`
            : `<p style="font-size:13px;color:var(--text-secondary);">${this.t('该曲目暂无详细文字评鉴。', 'Detailed review not yet available.')}</p>`
        }
        ${Object.values(this.activeVerses)
          .slice(0, 2)
          .map((v) => {
            const lines = (isEn && v.en?.length ? v.en : v.zh) || [];
            return `<div class="hit-pill" style="border-left:3px solid var(--primary);">
              <strong>${esc(v.ref)}</strong>
              <div style="color:var(--text-secondary);margin-top:2px;">${lines.map((p) => `${esc(p[0])} ${esc(p[1])}`).join(' ')}</div>
            </div>`;
          })
          .join('')}
      </div>

      ${
        meta?.bethel || s.isBethel
          ? `<div class="theology-card" style="border-left:3px solid var(--primary);">
              <strong>${this.t('伯特利体系', 'Bethel Movement')}</strong>
              <div style="font-size:13px;color:var(--text-secondary);">${esc(isEn && meta?.bethelEn ? meta.bethelEn : meta?.bethel || '')}</div>
            </div>`
          : ''
      }

      <div class="explain-box">
        <div style="font-size:13px;font-weight:700;color:#D8C8FF;">✦ ${esc(this.explainCurrentSong(s))}</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          <button class="sp-chip" data-act="reco-boost">${this.t('多推荐这类', 'More like this')}</button>
          <button class="sp-chip ${this.store.getArtistPref(s.artist) === 'less' ? 'active' : ''}" data-act="artist-pref-toggle" data-artist="${esc(s.artist)}" data-kind="less">${this.store.getArtistPref(s.artist) === 'less' ? `✓ ${this.t('已少推歌手', 'Less from artist')}` : `↓ ${this.t('少推此歌手', 'Less from this artist')}`}</button>
          <button class="sp-chip" data-act="open-stop-choice" data-id="${esc(s.id)}">⊘ ${this.t('不听歌/歌手…', 'Don’t play…')}</button>
          <button class="sp-chip" data-act="reco-notnow">${this.t('换个口味', 'Not now')}</button>
          <button class="sp-chip" data-act="song-radio" data-id="${esc(s.id)}">${this.t('单曲电台', 'Song Radio')}</button>
        </div>
      </div>
    `;
  }

  renderNowPlayingReviewAndLyrics(this: TovCoreSpotifyV2, s: SongView): string {
    const showYt =
      !this.corpus.iosYoutubeOnly &&
      !this.hasNativeYoutubeHost() &&
      !this.feedOpen &&
      !this.isMobileViewport() &&
      s.youtubeId &&
      (this.preferYoutube || !s.audioId) &&
      this.playback.playing;

    if (this.corpus.iosYoutubeOnly) {
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <div style="min-width:0;">
            <h2 style="font-size:20px;font-weight:800;line-height:1.25;">${esc(this.songTitle(s))}</h2>
            <button class="track-artist-link" style="font-size:14px;margin-top:2px;" data-act="open-artist" data-idx="${s.artistIdx}">${esc(this.songArtist(s))}</button>
          </div>
          <div style="display:flex;align-items:center;gap:2px;flex-shrink:0;">
            <button class="icon-44 ${this.countPlaylistsContaining(s.id) > 0 ? 'fav-active' : ''}" style="width:38px;height:38px;" data-act="open-pl-picker" data-id="${esc(s.id)}" title="${this.t('加入选曲清单', 'Add to Setlist')}" aria-label="Add to Setlist">${this.countPlaylistsContaining(s.id) > 0 ? ICON_PLAYLIST_CHECK : ICON_PLAYLIST_ADD}</button>
            <button class="icon-44" data-act="fav" data-id="${esc(s.id)}" aria-label="Save">${svgSaveState(this.store.state.reactions.favorite.has(s.id), 24)}</button>
            <button class="icon-44" style="width:38px;height:38px;" data-act="share-song" data-id="${esc(s.id)}" aria-label="Share">${ICON_SHARE_NODES}</button>
          </div>
        </div>
        ${
          s.youtubeId
            ? `<button class="btn-pill primary" style="width:100%;justify-content:center;font-weight:700;" data-act="open-song-in-feed" data-id="${esc(s.id)}">
                ${this.t('进入电台播放视频', 'Watch in Radio Feed')}
              </button>`
            : ''
        }
        ${this.renderTheologyAndTasteHtml(s)}
        ${this.renderLyricsCardHtml()}
      `;
    }

    return `
      <div class="np-art-box">
        ${
          showYt
            ? `<iframe src="https://www.youtube-nocookie.com/embed/${esc(s.youtubeId)}?autoplay=1&playsinline=1&enablejsapi=1" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen title="YouTube"></iframe>`
            : `<img src="${this.coverUri(s.title, s.artist, false)}" alt="${esc(s.title)}" />`
        }
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <div style="min-width:0;">
          <h2 style="font-size:19px;font-weight:800;line-height:1.25;">${esc(this.songTitle(s))}</h2>
          <button class="track-artist-link" style="font-size:14px;margin-top:2px;" data-act="open-artist" data-idx="${s.artistIdx}">${esc(this.songArtist(s))}</button>
        </div>
        <div style="display:flex;align-items:center;gap:2px;flex-shrink:0;">
          <button class="icon-44" style="width:38px;height:38px;" data-act="open-stop-choice" data-id="${esc(s.id)}" title="${this.t('不再播放 / 少推', 'Never Play / Play Less')}" aria-label="Hide or Less">${ICON_BLOCK_SONG}</button>
          <button class="icon-44 ${this.countPlaylistsContaining(s.id) > 0 ? 'fav-active' : ''}" style="width:38px;height:38px;" data-act="open-pl-picker" data-id="${esc(s.id)}" title="${this.t('加入歌单', 'Add to Playlist')}" aria-label="Add to Playlist">${this.countPlaylistsContaining(s.id) > 0 ? ICON_PLAYLIST_CHECK : ICON_PLAYLIST_ADD}</button>
          <button class="icon-44" data-act="fav" data-id="${esc(s.id)}">${svgSaveState(this.store.state.reactions.favorite.has(s.id), 24)}</button>
        </div>
      </div>

      ${this.renderLyricsCardHtml()}
      ${this.renderTheologyAndTasteHtml(s)}
    `;
  }

  renderTwoLayerQueue(this: TovCoreSpotifyV2, cur: SongView): string {
    const upcomingContext = this.contextQueue.slice(this.contextIdx + 1, this.contextIdx + 21);

    return `
      <div>
        <div style="font-size:13px;font-weight:800;color:#FFFFFF;margin-bottom:8px;">${this.t('正在播放', 'Now Playing')}</div>
        <div class="track-row playing">
          <img src="${this.coverUri(cur.title, cur.artist, true)}" alt="" class="track-thumb" />
          <div class="track-main">
            <span class="track-title">${esc(this.songTitle(cur))}</span>
            <span class="track-meta">${esc(this.songArtist(cur))}</span>
          </div>
        </div>
      </div>

      ${
        this.userQueue.length > 0
          ? `<div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                <span style="font-size:13px;font-weight:800;color:var(--gold-text);">${this.t('接下来插播', 'Play Next')} (${this.userQueue.length})</span>
                <button class="sec-link" data-act="clear-user-queue">${this.t('清空', 'Clear')}</button>
              </div>
              <div class="track-list">
                ${this.userQueue
                  .map(
                    (s, idx) => `<div class="track-row">
                      <button class="track-main" data-act="play-userq-idx" data-idx="${idx}">
                        <span class="track-title">${esc(this.songTitle(s))}</span>
                        <span class="track-meta">${esc(this.songArtist(s))}</span>
                      </button>
                      <div class="track-actions">
                        ${idx > 0 ? `<button class="icon-44" style="width:40px;height:40px;" data-act="uq-up" data-idx="${idx}">↑</button>` : ''}
                        <button class="icon-44" style="width:40px;height:40px;" data-act="uq-del" data-idx="${idx}">✕</button>
                      </div>
                    </div>`,
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }

      <div>
        <div style="font-size:13px;font-weight:800;color:#FFFFFF;margin-bottom:6px;">
          ${this.t(`接下来播放自：${this.contextTitle}`, `Next from: ${this.contextTitle}`)}
        </div>
        <div class="track-list">
          ${upcomingContext
            .map((s, relIdx) => {
              const absIdx = this.contextIdx + 1 + relIdx;
              return `<div class="track-row">
                <button class="track-main" data-act="play-ctxq-idx" data-idx="${absIdx}">
                  <span class="track-title">${esc(this.songTitle(s))}</span>
                  <span class="track-meta">${esc(this.songArtist(s))}</span>
                </button>
                <div class="track-actions">
                  ${relIdx > 0 ? `<button class="icon-44" style="width:40px;height:40px;" data-act="ctxq-up" data-idx="${absIdx}">↑</button>` : ''}
                  <button class="icon-44" style="width:40px;height:40px;" data-act="ctxq-del" data-idx="${absIdx}">✕</button>
                </div>
              </div>`;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  // ==========================================================================
  // 7. SPOTIFY ANDROID EXACT FULLSCREEN NOW-PLAYING & QUEUE SHEET
  // ==========================================================================
  renderMobileFullscreenPlayer(this: TovCoreSpotifyV2, totalQueued: number): string {
    const cur = this.nowPlaying;
    if (!cur) return '';

    // D-517 (Guideline 5.2.3): iOS App Store edition renders a pure Theological Review & Scripture sheet (zero media player UI).
    if (this.corpus.iosYoutubeOnly) {
      const isFav = this.store.state.reactions.favorite.has(cur.id);
      const [, colMid] = coverColors(cur.title, cur.artist);
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;height:48px;flex-shrink:0;">
          <button class="icon-44" style="color:#fff;margin-left:-12px;" data-act="close-mobile-sheet" aria-label="Collapse">${ICON_CHEVRON_DOWN}</button>
          <div style="text-align:center;min-width:0;flex:1;padding:0 6px;">
            <div style="font-size:12px;font-weight:700;color:rgba(255,255,255,0.9);">${this.t('神学评鉴详情', 'Theological Review')}</div>
          </div>
          <button class="icon-44" style="color:#fff;margin-right:-12px;" data-act="open-track-menu" data-id="${esc(cur.id)}" aria-label="Options">${ICON_DOTS}</button>
        </div>

        <div style="display:flex;align-items:center;gap:14px;padding:8px 0 12px;">
          <img src="${this.coverUri(cur.title, cur.artist, true)}" alt="${esc(cur.title)}" style="width:68px;height:68px;border-radius:10px;flex-shrink:0;object-fit:cover;" />
          <div style="min-width:0;flex:1;">
            <h2 style="font-size:21px;font-weight:800;letter-spacing:-0.02em;line-height:1.25;color:#FFFFFF;">${esc(this.songTitle(cur))}</h2>
            <button class="track-artist-link" style="font-size:14.5px;color:rgba(255,255,255,0.78);margin-top:2px;display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-act="open-artist" data-idx="${cur.artistIdx}">${esc(this.songArtist(cur))}</button>
            ${cur.score != null ? `<span class="sp-score-tag" style="display:inline-block;margin-top:6px;">${this.t(`神学 ${cur.score.toFixed(1)} 分`, `Theology ${cur.score.toFixed(1)}`)}</span>` : ''}
          </div>
        </div>

        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding-bottom:14px;">
          ${
            cur.youtubeId
              ? `<button class="btn-pill primary" style="flex:1;min-width:180px;justify-content:center;font-weight:800;" data-act="open-song-in-feed" data-id="${esc(cur.id)}">
                  ${this.t('进入电台播放视频', 'Watch in Radio Feed')}
                </button>`
              : ''
          }
          <button class="icon-44" style="width:42px;height:42px;color:#fff;background:rgba(255,255,255,0.12);border-radius:999px;" data-act="fav" data-id="${esc(cur.id)}" aria-label="Save">${svgSaveState(isFav, 22)}</button>
          <button class="icon-44 ${this.countPlaylistsContaining(cur.id) > 0 ? 'fav-active' : ''}" style="width:42px;height:42px;color:#fff;background:rgba(255,255,255,0.12);border-radius:999px;" data-act="open-pl-picker" data-id="${esc(cur.id)}" title="${this.t('加入选曲清单', 'Add to Setlist')}" aria-label="Add to Setlist">${this.countPlaylistsContaining(cur.id) > 0 ? ICON_PLAYLIST_CHECK : ICON_PLAYLIST_ADD}</button>
          <button class="icon-44" style="width:42px;height:42px;color:#fff;background:rgba(255,255,255,0.12);border-radius:999px;" data-act="share-song" data-id="${esc(cur.id)}" aria-label="Share">${ICON_SHARE_NODES}</button>
        </div>

        <div style="display:flex;flex-direction:column;gap:16px;background:transparent;padding-bottom:28px;" data-mid="${colMid}">
          ${this.renderTheologyAndTasteHtml(cur)}
          ${this.renderLyricsCardHtml(colMid)}
        </div>
      `;
    }

    if (this.mobileQueueOpen) {
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;padding-top:8px;">
          <button class="icon-44" style="color:#fff;margin-left:-12px;" data-act="close-mobile-queue" aria-label="Back to Player">${ICON_BACK}</button>
          <strong style="font-size:15px;">${this.t('播放队列', 'Queue')} (${totalQueued})</strong>
          <div style="width:44px;"></div>
        </div>
        <div style="display:flex;flex-direction:column;gap:14px;padding-top:8px;">
          ${this.renderTwoLayerQueue(cur)}
        </div>
      `;
    }

    const isFav = this.store.state.reactions.favorite.has(cur.id);
    const [colDark, colMid] = coverColors(cur.title, cur.artist);
    const pct =
      this.playback.durationSec > 0
        ? Math.min(100, (this.playback.positionSec / this.playback.durationSec) * 100)
        : 0;

    return `
      <!-- Sticky Mini Header When Scrolled Down to Lyrics / Theology (Exact Spotify Android Behavior!) -->
      <div id="sp-np-sticky-hdr" class="np-sticky-mini" style="background:${colDark};">
        <div style="min-width:0;flex:1;">
          <div style="font-size:14px;font-weight:700;color:#FFFFFF;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(this.songTitle(cur))}</div>
          <div style="font-size:12px;color:rgba(255,255,255,0.75);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(this.songArtist(cur))}</div>
        </div>
        <div style="display:flex;align-items:center;gap:4px;">
          <button class="icon-44" style="width:38px;height:38px;color:#fff;" data-act="fav" data-id="${esc(cur.id)}">${svgSaveState(isFav, 22)}</button>
          ${playButton(this.playback.playing, 'plain')}
        </div>
        ${miniProgress(this.playback.positionSec, this.playback.durationSec, 'sp-np-sticky-prog', 'left:0;right:0;bottom:0;height:2px;border-radius:0;')}
      </div>

      <!-- First Viewport: Exact 1:1 Spotify Android Proportions (336x336 Cover + Peeking Lyrics Card Below!) -->
      <div class="np-first-viewport">
        <!-- Row 1: ⌄ | 播放自“歌单” + Title | ⋮ -->
        <div style="display:flex;justify-content:space-between;align-items:center;height:48px;flex-shrink:0;">
          <button class="icon-44" style="color:#fff;margin-left:-12px;" data-act="close-mobile-sheet" aria-label="Collapse">${ICON_CHEVRON_DOWN}</button>
          <div style="text-align:center;min-width:0;flex:1;padding:0 6px;">
            <div style="font-size:11px;color:rgba(255,255,255,0.85);font-weight:500;">${this.contextIsRadio ? this.t('播放自“电台”', 'Playing from Radio') : this.t('播放自“歌单”', 'Playing from Playlist')}</div>
            <div style="font-size:12.5px;font-weight:800;color:#FFFFFF;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(this.contextTitle)}</div>
          </div>
          <button class="icon-44" style="color:#fff;margin-right:-12px;" data-act="open-track-menu" data-id="${esc(cur.id)}" aria-label="Options">${ICON_DOTS}</button>
        </div>

        <!-- Row 2: Giant 336x336dp Square Cover Art (24dp side margin, 8dp corner radius) -->
        <div id="sp-np-cover-slot" class="np-art-box" style="margin:6px 0 10px;">
          <img src="${this.coverUri(cur.title, cur.artist, false)}" alt="${esc(cur.title)}" />
        </div>

        <!-- Row 3: Song Title + Artist | Spotify ✕ (Hide/Skip) + ⊕ (Save) -->
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:4px;flex-shrink:0;">
          <div style="min-width:0;flex:1;">
            <h2 style="font-size:22px;font-weight:800;letter-spacing:-0.02em;line-height:1.22;color:#FFFFFF;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(this.songTitle(cur))}</h2>
            <button class="track-artist-link" style="font-size:15.5px;color:rgba(255,255,255,0.74);margin-top:2px;display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-act="open-artist" data-idx="${cur.artistIdx}">${esc(this.songArtist(cur))}</button>
          </div>
          <div style="display:flex;align-items:center;gap:4px;margin-right:-8px;flex-shrink:0;">
            <button class="icon-44" style="width:40px;height:40px;color:#fff;" data-act="open-stop-choice" data-id="${esc(cur.id)}" aria-label="Hide Song or Artist">${ICON_CLOSE_X}</button>
            <button class="icon-44 ${this.countPlaylistsContaining(cur.id) > 0 ? 'fav-active' : ''}" style="width:40px;height:40px;color:#fff;" data-act="open-pl-picker" data-id="${esc(cur.id)}" title="${this.t('加入歌单', 'Add to Playlist')}" aria-label="Add to Playlist">${this.countPlaylistsContaining(cur.id) > 0 ? ICON_PLAYLIST_CHECK : ICON_PLAYLIST_ADD}</button>
            <button class="icon-44" style="width:42px;height:42px;color:#fff;" data-act="fav" data-id="${esc(cur.id)}" aria-label="Save">${svgSaveState(isFav, 28)}</button>
          </div>
        </div>

        <!-- Row 4: White Scrub Bar with 12dp Thumb + Flush Timestamps Underneath -->
        ${scrubRow({ posSec: this.playback.positionSec, durSec: this.playback.durationSec, sliderId: 'sp-mob-scrub-slider', posId: 'sp-mob-pos-text', durId: 'sp-mob-dur-text', layout: 'stacked', rowStyle: 'margin-top:8px;flex-shrink:0;', timesStyle: 'margin-top:4px;' })}

        <!-- Row 5: Exact 5-Icon Spotify Transport (Shuffle | Prev | 64dp White Circle | Next | Repeat) -->
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:2px;flex-shrink:0;">
          ${transportRow({ playing: this.playback.playing, shuffle: this.shuffleOn, repeat: this.repeatMode, size: 'xl', bleed: true })}
        </div>

        <!-- Row 6: Spotify Bottom Utility Row (TV Cast + Widescreen + MV Switch Left | Share + Queue Right) -->
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px;flex-shrink:0;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <button class="sp-chip" style="min-height:38px;padding:0 12px;font-size:11.5px;" data-act="open-tv-cast-now">${this.t('播放到电视', 'Play on TV')}</button>
            <button class="sp-chip" style="min-height:38px;padding:0 10px;font-size:11.5px;" data-act="open-feed-from-sheet">⛶ ${this.t('宽屏视频', 'Widescreen')}</button>
            ${
              cur.audioId && cur.youtubeId && !this.corpus.iosYoutubeOnly
                ? `<button class="sp-chip" style="height:38px;padding:0 10px;font-size:11.5px;background:rgba(255,255,255,0.14);" data-act="toggle-source">${this.playback.sourceKind === 'youtube' ? this.t('纯音频', 'Audio') : this.t('官方视频', 'Video')}</button>`
                : ''
            }
          </div>
          <div style="display:flex;align-items:center;gap:2px;margin-right:-12px;">
            <button class="icon-44" style="width:40px;height:40px;color:#FFFFFF;" data-act="share-song" data-id="${esc(cur.id)}" aria-label="Share">${ICON_SHARE_NODES}</button>
            <button class="icon-44" style="width:40px;height:40px;color:#FFFFFF;" data-act="open-mobile-queue" aria-label="Open Queue">${ICON_QUEUE}</button>
          </div>
        </div>
      </div>

      <!-- Peeking Bottom Cards: Saturated "歌词预览 / 歌词" Card + Theological Review + Artist Card -->
      <div style="display:flex;flex-direction:column;gap:16px;background:transparent;" data-mid="${colMid}">
        ${this.renderLyricsCardHtml(colMid)}
        ${this.renderTheologyAndTasteHtml(cur)}
      </div>
    `;
  }

  renderPreferencesManagementList(this: TovCoreSpotifyV2): string {
    const blocked = [...this.store.state.artistPrefs.block];
    const less = [...this.store.state.artistPrefs.less];
    const skippedIds = [...this.store.state.reactions.skip];

    if (blocked.length === 0 && less.length === 0 && skippedIds.length === 0) {
      return `<p style="font-size:12.5px;color:var(--text-secondary);">${this.t('当前暂无过滤或少推记录。在任意歌曲点 ⋯ 或播放页 ⊘ 即可按单曲或歌手设置。', 'No blocked/downweighted artists or hidden songs yet.')}</p>`;
    }

    const renderArtistChipRow = (ar: string, kind: 'block' | 'less') => {
      const disp = this.corpus.displayArtistName(ar, this.uiLang);
      const aIdx = this.corpus.findArtistIdxByName(ar);
      return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 10px;border-radius:8px;background:rgba(255,255,255,0.05);">
        <div style="min-width:0;display:flex;align-items:center;gap:8px;">
          <span style="font-size:12px;font-weight:700;color:${kind === 'block' ? 'var(--danger)' : '#F6C98B'};">${kind === 'block' ? '⊘' : '↓'}</span>
          ${
            aIdx >= 0
              ? `<button style="font-size:13.5px;font-weight:700;color:#fff;text-align:left;" data-act="open-artist" data-idx="${aIdx}">${esc(disp)}</button>`
              : `<span style="font-size:13.5px;font-weight:700;color:#fff;">${esc(disp)}</span>`
          }
          <span style="font-size:11.5px;color:var(--text-secondary);">${kind === 'block' ? this.t('不播放', 'Blocked') : this.t('少推', 'Less')}</span>
        </div>
        <button class="btn-pill" style="min-height:38px;padding:0 10px;font-size:12px;" data-act="artist-pref-toggle" data-artist="${esc(ar)}" data-kind="none">${this.t('恢复', 'Restore')}</button>
      </div>`;
    };

    const skippedSongs = skippedIds
      .slice(0, 20)
      .map((id) => this.corpus.getSongById(id))
      .filter((s): s is SongView => Boolean(s));

    return `
      <div style="display:flex;flex-direction:column;gap:6px;">
        ${blocked.map((a) => renderArtistChipRow(a, 'block')).join('')}
        ${less.map((a) => renderArtistChipRow(a, 'less')).join('')}
        ${skippedSongs
          .map(
            (s) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 10px;border-radius:8px;background:rgba(255,255,255,0.04);">
              <div style="min-width:0;">
                <div style="font-size:13px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">《${esc(this.songTitle(s))}》</div>
                <div style="font-size:11.5px;color:var(--text-secondary);">${esc(this.songArtist(s))} · ${this.t('已隐藏单曲', 'Hidden song')}</div>
              </div>
              <button class="btn-pill" style="min-height:38px;padding:0 10px;font-size:12px;flex-shrink:0;" data-act="sheet-unskip-song" data-id="${esc(s.id)}">${this.t('恢复', 'Restore')}</button>
            </div>`,
          )
          .join('')}
      </div>
    `;
  }

  renderStopChoiceSheet(this: TovCoreSpotifyV2): string {
    const s = this.corpus.getSongById(this.stopChoiceSongId || '');
    if (!s) return '';
    const isSkipped = this.store.state.reactions.skip.has(s.id);
    const artistPref = this.store.getArtistPref(s.artist);
    const artistDisp = this.songArtist(s);
    const chArtist = this.corpus.channelArtistOf(s);
    const chPref = chArtist ? this.store.getArtistPref(chArtist) : 'none';
    const chDisp = chArtist ? this.corpus.displayArtistName(chArtist, this.uiLang) : '';

    return `
      <div class="sp-sheet-backdrop" data-act="close-stop-choice">
        <div class="sp-action-sheet" onclick="event.stopPropagation()">
          <div class="sp-sheet-handle"></div>
          <div style="display:flex;align-items:center;gap:12px;padding:4px 8px 12px;border-bottom:1px solid var(--divider);">
            <img src="${this.coverUri(s.title, s.artist, true)}" alt="" class="track-thumb" style="width:44px;height:44px;" />
            <div style="min-width:0;flex:1;">
              <div style="font-size:15.5px;font-weight:800;color:#fff;">${this.t('选择过滤对象：这首歌还是歌手？', 'Filter song or artist?')}</div>
              <div style="font-size:12.5px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(this.songTitle(s))} · ${esc(artistDisp)}</div>
            </div>
          </div>

          <button class="sp-sheet-item" data-act="${isSkipped ? 'sheet-unskip-song' : 'sheet-skip-song'}" data-id="${esc(s.id)}">
            ${ICON_BLOCK_SONG}
            <div style="flex:1;min-width:0;">
              <div style="font-weight:700;">${isSkipped ? this.t(`恢复推荐这首歌《${this.songTitle(s)}》`, `Restore "${this.songTitle(s)}"`) : this.t(`只隐藏这首歌《${this.songTitle(s)}》`, `Hide this song "${this.songTitle(s)}"`)}</div>
              <div style="font-size:12px;color:var(--text-secondary);">${this.t('仅不再推荐此单曲，保留该歌手其他作品', 'Only skip this track; keep other songs by this artist')}</div>
            </div>
          </button>

          ${
            s.artist
              ? `<button class="sp-sheet-item" style="${artistPref === 'less' ? 'color:#F6C98B;' : ''}" data-act="artist-pref-toggle" data-artist="${esc(s.artist)}" data-kind="less">
                  ${ICON_ARROW_DOWN_SOFT}
                  <div style="flex:1;min-width:0;">
                    <div style="font-weight:700;">${artistPref === 'less' ? this.t(`✓ 已设少推「${artistDisp}」· 点击恢复`, `✓ Less "${artistDisp}" · Tap to restore`) : this.t(`少推这位歌手：${artistDisp}`, `Recommend less of ${artistDisp}`)}</div>
                    <div style="font-size:12px;color:var(--text-secondary);">${this.t('推荐权重降为 ~12% 并移出新歌探索，偶尔才推代表作', 'Cut frequency by ~88% and exclude from new-song discovery')}</div>
                  </div>
                </button>

                <button class="sp-sheet-item" style="color:var(--danger);" data-act="artist-pref-toggle" data-artist="${esc(s.artist)}" data-kind="block">
                  ${ICON_CLOSE_X}
                  <div style="flex:1;min-width:0;">
                    <div style="font-weight:700;">${artistPref === 'block' ? this.t(`↺ 解除屏蔽歌手：${artistDisp}`, `↺ Unblock artist: ${artistDisp}`) : this.t(`不播放这位歌手：${artistDisp}`, `Don’t play this artist: ${artistDisp}`)}</div>
                    <div style="font-size:12px;color:rgba(255,255,255,0.65);">${this.t('电台、每日歌单与相似推荐 100% 过滤该歌手', '100% filtered out of radio, mixes, and autoplay')}</div>
                  </div>
                </button>`
              : ''
          }

          ${
            chArtist
              ? `<div style="border-top:1px solid var(--divider);margin-top:4px;padding-top:4px;">
                  <button class="sp-sheet-item" style="color:var(--danger);" data-act="artist-pref-toggle" data-artist="${esc(chArtist)}" data-kind="block">
                    ${ICON_CLOSE_X}
                    <div style="flex:1;min-width:0;">
                      <div style="font-weight:700;">${chPref === 'block' ? this.t(`↺ 解除屏蔽频道乐团：${chDisp}`, `↺ Unblock channel: ${chDisp}`) : this.t(`不播放所属频道乐团：${chDisp}`, `Don’t play channel group: ${chDisp}`)}</div>
                      <div style="font-size:12px;color:rgba(255,255,255,0.65);">${this.t('连同该官方频道发布的其他合作单曲一并过滤', 'Filter all releases from this official channel')}</div>
                    </div>
                  </button>
                </div>`
              : ''
          }
        </div>
      </div>
    `;
  }
}
