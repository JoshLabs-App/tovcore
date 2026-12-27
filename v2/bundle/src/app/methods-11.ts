/** app.ts 拆分：TovCoreSpotifyV2 方法第 11 组（纯搬移，经 app.ts 挂到原型上）。 */
import { askbibleHandoffUrl } from '../../../shared/family/email-login/email-login.ts';
import type { ArtistPrefKind } from '../../../shared/protocol.ts';
import { hostBridge } from '../bridge.ts';
import { patchOverlaysSlot, patchToastSlots } from './dom-patch.ts';
import { type CenterRoute, type RightMode, type HomeChip, type LibChip } from './helpers.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';

export class AppMethods11 {

  /** bindActionsIn 的 data-act 分派（第 1 段）；未命中时置 miss.v = true。 */
  async bindActs1(this: TovCoreSpotifyV2, act: string | undefined, el: HTMLElement, ev: MouseEvent, container: HTMLElement, miss: { v: boolean }): Promise<void> {
        switch (act) {
          case 'nav':
            this.createSheetOpen = false;
            this.setFeedOpen(false);
            this.setMobileSheet(false);
            this.navigateTo((el.dataset.route as CenterRoute) || 'home');
            if (this.route === 'account') await this.refreshMetrics();
            this.render();
            document.querySelector('.sp-center-stage')?.scrollTo({ top: 0 });
            break;

          case 'askbible-login':
            await hostBridge.invoke('system.openExternal', { url: askbibleHandoffUrl('tovcore') });
            break;

          case 'open-external-yt': {
            const ytId = (el.dataset.yt || '').trim();
            if (!ytId) break;
            const url = `https://www.youtube.com/watch?v=${encodeURIComponent(ytId)}`;
            if (hostBridge.isNativeShell) {
              await hostBridge.invoke('system.openExternal', { url });
            } else {
              window.open(url, '_blank', 'noopener,noreferrer');
            }
            break;
          }

          case 'open-song-in-feed': {
            const id = (el.dataset.id || '').trim();
            const song = (id ? this.corpus.getSongById(id) : null) || this.nowPlaying;
            if (!song || !song.youtubeId) break;
            this.preferYoutube = true;
            this.feedPrefs.allowVideo = true;
            if (this.corpus.iosYoutubeOnly) this.feedPrefs.allowAudio = false;
            this.feedVideoAspect = 0;
            const radioTail = this.corpus
              .buildSongRadio(song, this.currentWeights(), this.store.state.reactions.skip, 24, {
                blockedArtists: this.store.state.artistPrefs.block,
                lessArtists: this.store.state.artistPrefs.less,
                omitSeed: true,
              })
              .filter((x) => Boolean(x.youtubeId));
            const queue = [song, ...radioTail];
            const title = this.t(`${song.title} 电台`, `${this.songTitle(song)} Radio`);
            this.setFeedOpen(true);
            await this.startContextPlayback(queue, 0, title, true, song.tempo, true);
            this.render();
            break;
          }

          case 'open-feed':
            if (this.corpus.iosYoutubeOnly) {
              this.preferYoutube = true;
              this.feedPrefs.allowVideo = true;
              this.feedPrefs.allowAudio = false;
            }
            await this.launchDouyinFeed(true, false);
            break;

          case 'close-feed':
            this.setFeedOpen(false, 'unspecified');
            this.render();
            break;

          case 'feed-enter-landscape':
            this.feedLandscapeLock = true;
            this.feedLandStyleOpen = false;
            this.feedLandSide = 0;
            this.stageVerseActiveKey = '';
            this.stageVerseFaded = false;
            this.render();
            this.syncNativeSheetBridge(undefined, 'landscape');
            setTimeout(() => this.syncNativeSheetBridge(), 160);
            break;

          case 'feed-exit-landscape':
            this.feedLandscapeLock = false;
            this.feedLandStyleOpen = false;
            this.feedLandSide = 0;
            if (typeof document !== 'undefined' && document.fullscreenElement) {
              void document.exitFullscreen().catch(() => {});
            }
            this.render();
            this.syncNativeSheetBridge(undefined, 'portrait');
            setTimeout(() => this.syncNativeSheetBridge(), 160);
            break;

          case 'land-set-verse':
            this.fullVerseOn = el.dataset.v === '1';
            if (this.fullVerseOn) {
              this.stageVerseActiveKey = '';
              this.stageVerseFaded = false;
            }
            this.saveFeedPrefs();
            this.render();
            break;

          case 'enter-v2-tv-stage':
            await this.enterV2TvStageFromCast();
            break;

          case 'prompt-v2-airplay': {
            const opened = hostBridge.promptAirPlay();
            if (opened) {
              this.tvCastStatus = this.t('已调起 AirPlay 选择器，请选择你的 Apple TV 苹果盒子', 'AirPlay picker opened — choose your Apple TV');
            } else {
              const msg = this.t(
                '苹果盒子连接方法：打开 iPhone / iPad / Mac 控制中心 → 点「屏幕镜像」连 Apple TV，再点「进入大屏歌词+经文模式」即可整屏播放。',
                'On iPhone / iPad / Mac, open Control Center → tap Screen Mirroring to connect Apple TV, then open Big-Screen Lyrics & Scripture.',
              );
              if (this.tvCastModalOpen) this.tvCastStatus = msg;
              else this.toastText = msg;
            }
            this.render();
            break;
          }

          case 'toggle-land-style':
            this.feedLandStyleOpen = !this.feedLandStyleOpen;
            if (this.feedLandStyleOpen) this.feedLandSide = 0;
            this.render();
            break;

          case 'close-land-panel':
            this.feedLandSide = 0;
            this.render();
            break;

          case 'land-set-lrc-size': {
            const v = Math.max(0, Math.min(4, Number(el.dataset.v || '1')));
            this.fullLyricLevel = v;
            this.saveFeedPrefs();
            this.render();
            this.syncNativeSheetBridge();
            break;
          }

          case 'land-set-lrc-pos': {
            const v = Number(el.dataset.v || '2');
            this.fullLyricPos = v === 0 ? 0 : v === 1 ? 1 : 2;
            this.saveFeedPrefs();
            this.render();
            break;
          }

          case 'land-set-lrc-blur': {
            const v = Number(el.dataset.v || '0');
            this.fullLyricBlur = v === 1 ? 1 : v === 2 ? 2 : v === 3 ? 3 : 0;
            this.saveFeedPrefs();
            this.render();
            this.syncNativeSheetBridge();
            break;
          }

          case 'land-set-fill': {
            this.fullVideoFill = el.dataset.v === '1';
            this.saveFeedPrefs();
            this.render();
            this.syncNativeSheetBridge();
            break;
          }

          case 'land-play-artist-song': {
            const id = el.dataset.id || '';
            const s = this.corpus.getSongById(id);
            if (s) {
              this.feedLandSide = 0;
              await this.activateTrack(s, true);
              this.syncNativeSheetBridge();
            }
            break;
          }

          case 'feed-go-search':
            this.setFeedOpen(false);
            this.navigateTo('search');
            this.render();
            break;

          case 'open-feed-drawer':
            this.feedDrawerOpen = true;
            this.syncNativeSheetBridge();
            this.render();
            break;

          case 'close-feed-drawer':
            this.feedDrawerOpen = false;
            this.syncNativeSheetBridge();
            this.render();
            break;

          case 'open-feed-pl-picker':
            this.feedPlaylistPickerOpen = true;
            this.syncNativeSheetBridge();
            this.render();
            break;

          case 'open-feed-stop':
            this.feedStopMenuOpen = true;
            this.syncNativeSheetBridge();
            this.render();
            break;

          case 'open-feed-sleep':
            this.feedSleepMenuOpen = true;
            this.syncNativeSheetBridge();
            this.render();
            break;

          case 'open-feed-queue':
            this.feedQueueOpen = true;
            this.syncNativeSheetBridge();
            this.render();
            break;

          case 'open-feed-from-sheet':
            this.feedVideoAspect = 0;
            this.setFeedOpen(true);
            this.render();
            break;

          case 'open-feed-review':
            this.feedReviewOpen = true;
            this.syncNativeSheetBridge();
            this.render();
            break;

          case 'close-feed-subsheet':
            this.feedPlaylistPickerOpen = false;
            this.feedStopMenuOpen = false;
            this.feedSleepMenuOpen = false;
            this.feedReviewOpen = false;
            this.feedQueueOpen = false;
            this.syncNativeSheetBridge();
            this.render();
            break;

          case 'feed-like': {
            const id = el.dataset.id || '';
            if (id) {
              const on = await this.store.toggleReaction(id, 'more');
              if (on) await this.applyTasteFeedback('BOOST_FEATURE');
              else this.render();
            }
            break;
          }

          case 'feed-toggle-aspect':
            this.feedVideoAspect = ((this.feedVideoAspect + 1) % 3) as 0 | 1 | 2;
            this.render();
            this.syncNativeSheetBridge();
            break;

          case 'feed-toggle-repeat-one':
            this.repeatMode = this.repeatMode === 'one' ? 'off' : 'one';
            this.toastText =
              this.repeatMode === 'one'
                ? this.t('单曲循环已开启', 'Repeat One On')
                : this.t('已恢复电台连续播放', 'Continuous Feed On');
            this.render();
            break;

          case 'feed-open-artist':
            this.setFeedOpen(false);
            this.viewingArtistIdx = Number(el.dataset.idx || '0');
            this.navigateTo('artist');
            this.render();
            break;

          case 'feed-quick-audio':
            await this.applyFeedQuickSource('audio');
            break;

          case 'feed-quick-video':
            await this.applyFeedQuickSource('video');
            break;

          case 'feed-quick-lang': {
            const mode = el.dataset.lang || 'both';
            if (mode === 'zh') this.feedPrefs.langs = new Set(['zh']);
            else if (mode === 'en') this.feedPrefs.langs = new Set(['en']);
            else this.feedPrefs.langs = new Set(['en', 'zh', 'ko', 'ja']);
            this.saveFeedPrefs();
            await this.launchDouyinFeed(true, true);
            break;
          }

          case 'feed-quick-tempo': {
            const t = el.dataset.t || '';
            if (t === 's') {
              if (this.feedPrefs.slow && !this.feedPrefs.fast) {
                this.feedPrefs.slow = true;
                this.feedPrefs.fast = true;
              } else {
                this.feedPrefs.slow = true;
                this.feedPrefs.fast = false;
              }
            } else if (t === 'f') {
              if (this.feedPrefs.fast && !this.feedPrefs.slow) {
                this.feedPrefs.slow = true;
                this.feedPrefs.fast = true;
              } else {
                this.feedPrefs.slow = false;
                this.feedPrefs.fast = true;
              }
            }
            this.saveFeedPrefs();
            await this.launchDouyinFeed(true, true);
            break;
          }

          case 'feed-set-station': {
            const st = (el.dataset.st as 'mine' | 'saved' | 'playlists') || 'mine';
            this.feedPrefs.station = st;
            this.saveFeedPrefs();
            await this.launchDouyinFeed(true, true);
            break;
          }

          case 'feed-toggle-skipsaved':
            this.feedPrefs.skipSaved = !this.feedPrefs.skipSaved;
            this.saveFeedPrefs();
            await this.launchDouyinFeed(this.playback.playing, true);
            break;

          case 'feed-toggle-lane': {
            const ln = el.dataset.lane;
            if (ln === 's') {
              if (this.feedPrefs.slow && this.feedPrefs.fast) this.feedPrefs.slow = false;
              else this.feedPrefs.slow = true;
            } else if (ln === 'f') {
              if (this.feedPrefs.slow && this.feedPrefs.fast) this.feedPrefs.fast = false;
              else this.feedPrefs.fast = true;
            }
            this.saveFeedPrefs();
            await this.launchDouyinFeed(this.playback.playing, true);
            break;
          }

          case 'feed-toggle-src': {
            if (this.corpus.iosYoutubeOnly) {
              this.feedPrefs.allowVideo = true;
              this.feedPrefs.allowAudio = false;
              this.preferYoutube = true;
              break;
            }
            const src = el.dataset.src;
            if (src === 'video') {
              if (this.feedPrefs.allowVideo && this.feedPrefs.allowAudio) {
                this.feedPrefs.allowVideo = false;
                this.preferYoutube = false;
              } else {
                this.feedPrefs.allowVideo = true;
                this.preferYoutube = true;
              }
            } else if (src === 'audio') {
              if (this.feedPrefs.allowAudio && this.feedPrefs.allowVideo) {
                this.feedPrefs.allowAudio = false;
                this.preferYoutube = true;
              } else {
                this.feedPrefs.allowAudio = true;
                this.preferYoutube = false;
              }
            }
            this.saveFeedPrefs();
            await this.launchDouyinFeed(this.playback.playing, true);
            break;
          }

          case 'feed-toggle-lang': {
            const lg = (el.dataset.lang as 'zh' | 'en' | 'ko' | 'ja') || 'zh';
            if (this.feedPrefs.langs.has(lg) && this.feedPrefs.langs.size > 1) {
              this.feedPrefs.langs.delete(lg);
            } else {
              this.feedPrefs.langs.add(lg);
            }
            this.saveFeedPrefs();
            await this.launchDouyinFeed(this.playback.playing, true);
            break;
          }

          case 'feed-toggle-focus': {
            const code = el.dataset.code || '';
            if (code) {
              if (this.feedPrefs.focus.has(code)) this.feedPrefs.focus.delete(code);
              else this.feedPrefs.focus.add(code);
              this.saveFeedPrefs();
              await this.launchDouyinFeed(this.playback.playing, true);
            }
            break;
          }

          case 'feed-set-theo':
            this.feedPrefs.minTheo = Number(el.dataset.v || '7');
            this.saveFeedPrefs();
            await this.launchDouyinFeed(this.playback.playing, true);
            break;

          case 'feed-reset-prefs':
            this.feedPrefs = {
              station: 'mine',
              skipSaved: false,
              slow: true,
              fast: true,
              allowVideo: true,
              allowAudio: true,
              langs: new Set(['en', 'zh', 'ko', 'ja']),
              focus: new Set(),
              minTheo: 7,
              blockedArtists: new Set(),
            };
            this.saveFeedPrefs();
            await this.launchDouyinFeed(this.playback.playing, true);
            break;

          case 'feed-resample-now':
            this.feedDrawerOpen = false;
            await this.launchDouyinFeed(true, true);
            break;

          case 'open-pl-picker': {
            const sid = el.dataset.id || this.nowPlaying?.id || '';
            if (sid) {
              this.actionSheetSongId = null;
              this.playlistPickerSongId = sid;
              this.syncNativeSheetBridge();
              patchOverlaysSlot(this);
            }
            break;
          }

          case 'close-pl-picker':
            this.playlistPickerSongId = null;
            this.feedPlaylistPickerOpen = false;
            this.syncNativeSheetBridge();
            patchOverlaysSlot(this);
            break;

          case 'toggle-pl-search':
            this.playlistAddSearchOpen = !this.playlistAddSearchOpen;
            this.render();
            if (this.playlistAddSearchOpen) {
              requestAnimationFrame(() => document.getElementById('pl-add-search-input')?.focus());
            }
            break;

          case 'clear-pl-search':
            this.playlistAddSearchQuery = '';
            this.render();
            requestAnimationFrame(() => document.getElementById('pl-add-search-input')?.focus());
            break;

          case 'open-import-from-pl-search': {
            const plId = el.dataset.id || this.viewingPlaylistId || '__new__';
            const prefill = this.playlistAddSearchQuery.trim();
            this.playlistAddSearchQuery = '';
            this.openImportModal(plId, prefill);
            break;
          }

          case 'rename-pl': {
            const plId = el.dataset.id || '';
            const pl = this.store.state.playlists.get(plId);
            if (!pl) break;
            const nextName =
              typeof window !== 'undefined' && typeof window.prompt === 'function'
                ? window.prompt(this.t('歌单新名称', 'New playlist name'), pl.name)
                : null;
            if (nextName && nextName.trim()) {
              await this.store.createOrUpdatePlaylist(nextName.trim().slice(0, 60), pl.songIds, pl.playlistId, pl.plan);
              this.refreshViewingPlaylistSongs(pl.playlistId);
              this.toastText = this.t('已修改歌单名称', 'Playlist renamed');
              void this.syncWithGateway();
              this.render();
            }
            break;
          }

          case 'pl-toggle-song':
          case 'feed-toggle-song-in-pl': {
            const plId = el.dataset.pl || '';
            const sid = el.dataset.id || '';
            const pl = this.store.state.playlists.get(plId);
            if (pl && sid) {
              if (pl.songIds.includes(sid)) {
                await this.store.createOrUpdatePlaylist(
                  pl.name,
                  pl.songIds.filter((x) => x !== sid),
                  pl.playlistId,
                  pl.plan,
                );
                this.toastText = this.t(`已从「${pl.name}」移出`, `Removed from "${pl.name}"`);
              } else {
                await this.store.addSongToPlaylist(plId, sid);
                this.toastText = this.t(`已加入「${pl.name}」`, `Added to "${pl.name}"`);
              }
              this.actionSheetSongId = null;
              this.refreshViewingPlaylistSongs(plId);
              void this.syncWithGateway();
              this.render();
            }
            break;
          }

          case 'feed-block-artist': {
            const artist = el.dataset.artist || '';
            this.feedStopMenuOpen = false;
            this.stopChoiceSongId = null;
            if (artist) {
              await this.applyArtistPrefChoice(artist, 'block');
            }
            break;
          }

          case 'open-stop-choice': {
            const sid = el.dataset.id || this.nowPlaying?.id || '';
            if (sid) {
              this.actionSheetSongId = null;
              this.feedStopMenuOpen = false;
              this.stopChoiceSongId = sid;
              this.syncNativeSheetBridge();
              patchOverlaysSlot(this);
            }
            break;
          }

          case 'close-stop-choice':
            this.stopChoiceSongId = null;
            this.syncNativeSheetBridge();
            patchOverlaysSlot(this);
            break;

          case 'artist-pref-toggle': {
            const artist = el.dataset.artist || '';
            const kind = (el.dataset.kind as ArtistPrefKind | 'none') || 'none';
            this.actionSheetSongId = null;
            this.stopChoiceSongId = null;
            this.feedStopMenuOpen = false;
            if (artist) {
              await this.applyArtistPrefChoice(artist, kind);
            } else {
              this.render();
            }
            break;
          }

          case 'feed-set-sleep': {
            const val = el.dataset.min || 'off';
            this.feedSleepMenuOpen = false;
            if (val === 'off') {
              this.sleepTimerEndMs = null;
              this.sleepEndOfSong = false;
              this.toastText = this.t('已关闭睡眠定时', 'Sleep timer off');
            } else if (val === 'song') {
              this.sleepTimerEndMs = null;
              this.sleepEndOfSong = true;
              this.toastText = this.t('将在本曲播完后自动暂停', 'Will pause after current song');
            } else {
              const mins = Number(val);
              this.sleepEndOfSong = false;
              this.sleepTimerEndMs = Date.now() + mins * 60_000;
              this.toastText = this.t(`将在 ${mins} 分钟后自动暂停`, `Sleep timer set for ${mins} min`);
            }
            this.syncNativeSheetBridge();
            this.render();
            break;
          }

          case 'open-create-sheet':
            this.createSheetOpen = true;
            patchOverlaysSlot(this);
            break;

          case 'close-create-sheet':
            this.createSheetOpen = false;
            patchOverlaysSlot(this);
            break;

          case 'create-sunday-set': {
            this.createSheetOpen = false;
            const picks = this.corpus
              .querySongs({
                minScore: 9.0,
                playableOnly: true,
                skipIds: this.store.state.reactions.skip,
                blockedArtists: this.store.state.artistPrefs.block,
                limit: 24,
              })
              .items.slice(0, 4);
            const idx = [...this.store.state.playlists.values()].filter((p) => !p.deleted).length + 1;
            const created = await this.store.createOrUpdatePlaylist(
              this.t(`主日敬拜流程 #${idx}`, `Sunday Worship Set #${idx}`),
              picks.map((s) => s.id),
            );
            if (created.playlist) {
              this.viewingContextTitle = created.playlist.name;
              this.viewingContextSub = `${picks.length} ${this.t('首诗歌', 'songs')}`;
              this.viewingContextSongs = picks;
              this.viewingPlaylistId = created.playlist.playlistId;
              this.navigateTo('context');
              void this.syncWithGateway();
            }
            this.render();
            break;
          }

          case 'go-submit-original':
            this.createSheetOpen = false;
            this.navigateTo('account');
            await this.refreshMetrics();
            this.render();
            break;

          case 'share-song': {
            const s = this.corpus.getSongById(el.dataset.id || '') || this.nowPlaying;
            if (s) {
              const url = `https://tovcore.com/song/${encodeURIComponent(s.id)}`;
              const title = `${this.songTitle(s)} · ${this.songArtist(s)}`;
              try {
                if (hostBridge.isNativeShell) {
                  await hostBridge.invoke('system.share', { title, url, text: `${title}\n${url}` });
                } else if (navigator.share) {
                  await navigator.share({ title, url });
                } else {
                  await navigator.clipboard?.writeText(url);
                  this.toastText = this.t('歌曲链接已复制', 'Song link copied');
                  this.render();
                }
              } catch {}
            }
            break;
          }

          case 'go-back':
            this.route = this.prevRoute || 'home';
            this.render();
            document.querySelector('.sp-center-stage')?.scrollTo({ top: 0 });
            break;

          case 'home-chip':
            this.homeChip = (el.dataset.chip as HomeChip) || 'all';
            this.render();
            break;

          case 'lib-chip':
            this.libChip = (el.dataset.chip as LibChip) || 'playlists';
            this.render();
            break;

          case 'toggle-lang':
            this.uiLang = this.uiLang === 'zh' ? 'en' : 'zh';
            try {
              localStorage.setItem('tov_v2_lang', this.uiLang);
            } catch {}
            this.applyDocumentPrefs();
            this.render();
            break;

          case 'dismiss-toast':
            this.toastText = '';
            patchToastSlots(this);
            break;

          case 'right-mode':
            this.rightMode = (el.dataset.mode as RightMode) || 'review';
            this.render();
            break;

          case 'open-mobile-sheet':
            if (!this.contextIsRadio || this.playback.sourceKind === 'youtube') {
              this.feedVideoAspect = 0;
              this.setFeedOpen(true);
            } else {
              this.setMobileSheet(true);
            }
            this.render();
            break;

          case 'close-mobile-sheet':
            this.setMobileSheet(false);
            this.render();
            break;

          case 'open-mobile-queue':
            this.mobileQueueOpen = true;
            this.render();
            break;

          case 'close-mobile-queue':
            this.mobileQueueOpen = false;
            this.render();
            break;
          default:
            miss.v = true;
        }
  }
}
