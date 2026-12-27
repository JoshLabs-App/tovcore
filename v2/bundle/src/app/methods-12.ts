/** app.ts 拆分：TovCoreSpotifyV2 方法第 12 组（纯搬移，经 app.ts 挂到原型上）。 */
import { feedback } from '../../../shared/reco-rules.ts';
import { hostBridge } from '../bridge.ts';
import { patchOverlaysSlot } from './dom-patch.ts';
import { type SongView } from '../corpus.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';

export class AppMethods12 {

  /** bindActionsIn 的 data-act 分派（第 2 段）；未命中时置 miss.v = true。 */
  async bindActs2(this: TovCoreSpotifyV2, act: string | undefined, el: HTMLElement, ev: MouseEvent, container: HTMLElement, miss: { v: boolean }): Promise<void> {
        switch (act) {

          case 'player-toggle':
            await hostBridge.invoke('player.control', { cmd: 'toggle' });
            this.render();
            break;

          case 'player-next':
            await this.skipNext(true);
            break;

          case 'player-prev':
            await this.skipPrev();
            break;

          case 'toggle-shuffle':
            this.toggleShuffle();
            break;

          case 'cycle-repeat':
            this.cycleRepeat();
            break;

          case 'seek-lrc': {
            const sec = Number(el.dataset.sec || '0');
            await hostBridge.invoke('player.control', { cmd: 'seek', positionSec: sec });
            if (!this.playback.playing) {
              await hostBridge.invoke('player.control', { cmd: 'play' });
            }
            break;
          }

          case 'open-track-menu':
            this.actionSheetSongId = el.dataset.id || null;
            patchOverlaysSlot(this);
            break;

          case 'close-track-menu':
            this.actionSheetSongId = null;
            patchOverlaysSlot(this);
            break;

          case 'sheet-queue-add': {
            const s = this.corpus.getSongById(el.dataset.id || '');
            this.actionSheetSongId = null;
            if (s) await this.addToUserQueue(s);
            else this.render();
            break;
          }

          case 'sheet-song-radio': {
            const s = this.corpus.getSongById(el.dataset.id || '');
            this.actionSheetSongId = null;
            this.setMobileSheet(false);
            if (s) await this.startSongRadio(s);
            else this.render();
            break;
          }

          case 'sheet-fav': {
            const id = el.dataset.id || '';
            this.actionSheetSongId = null;
            if (id) {
              const favOn = await this.store.toggleReaction(id, 'favorite');
              const song = this.corpus.getSongById(id);
              if (favOn && song) {
                const fb = feedback(
                  this.store.state.recoLong,
                  this.store.state.recoSession,
                  this.corpus.featuresOf(song),
                  'FAVORITE',
                );
                await this.store.updateRecoWeights(fb.long, fb.session);
              }
              void this.syncWithGateway();
            }
            this.render();
            break;
          }

          case 'open-artist':
          case 'sheet-open-artist': {
            this.actionSheetSongId = null;
            this.setMobileSheet(false);
            this.viewingArtistIdx = Number(el.dataset.idx || '0');
            this.navigateTo('artist');
            this.render();
            document.querySelector('.sp-center-stage')?.scrollTo({ top: 0 });
            break;
          }

          case 'play-artist':
          case 'shuffle-artist': {
            const aIdx = Number(el.dataset.idx || '0');
            const dicts = this.corpus.index?.dicts;
            const name =
              this.uiLang === 'en' && dicts?.artistsEn[aIdx]
                ? dicts.artistsEn[aIdx]!
                : dicts?.artists[aIdx] || 'Artist';
            const res = this.corpus.querySongs({ artistIdx: aIdx, limit: 120 });
            if (act === 'play-artist' && this.playback.playing && this.contextTitle === name) {
              await hostBridge.invoke('player.control', { cmd: 'pause' });
            } else if (res.items.length > 0) {
              await this.startContextPlayback(
                res.items,
                0,
                name,
                false,
                '',
                true,
                act === 'shuffle-artist',
                true,
              );
            }
            this.render();
            break;
          }

          case 'sheet-add-to-pl': {
            const plId = el.dataset.pl || '';
            const sid = el.dataset.id || '';
            this.actionSheetSongId = null;
            if (plId && sid) {
              const res = await this.store.addSongToPlaylist(plId, sid);
              this.toastText = res.ok
                ? this.t('已加入歌单', 'Added to playlist')
                : res.reason || '加入失败';
              void this.syncWithGateway();
            }
            this.render();
            break;
          }

          case 'sheet-new-pl-with-song': {
            const sid = el.dataset.id || '';
            this.actionSheetSongId = null;
            const idx = [...this.store.state.playlists.values()].filter((p) => !p.deleted).length + 1;
            await this.store.createOrUpdatePlaylist(
              this.t(`主日敬拜歌单 #${idx}`, `Worship Set #${idx}`),
              sid ? [sid] : [],
            );
            this.toastText = this.t('已新建歌单并加入此曲', 'Playlist created and song added');
            void this.syncWithGateway();
            this.render();
            break;
          }

          case 'sheet-skip-song': {
            const sid = el.dataset.id || '';
            this.actionSheetSongId = null;
            this.stopChoiceSongId = null;
            this.feedStopMenuOpen = false;
            await this.applySongSkipToggle(sid, true);
            break;
          }

          case 'sheet-unskip-song': {
            const sid = el.dataset.id || '';
            this.actionSheetSongId = null;
            this.stopChoiceSongId = null;
            if (sid) {
              await this.store.setReaction(sid, 'skip', false);
              this.rebuildDailyMixes();
              const song = this.corpus.getSongById(sid);
              this.toastText = this.t(
                `已恢复推荐${song ? `《${this.songTitle(song)}》` : '此歌曲'}`,
                `Restored ${song ? `"${this.songTitle(song)}"` : 'song'}`,
              );
              void this.syncWithGateway();
            }
            this.render();
            break;
          }

          case 'toggle-source':
            this.preferYoutube = !this.preferYoutube;
            if (this.nowPlaying) {
              await this.activateTrack(this.nowPlaying, this.playback.playing);
            }
            this.render();
            break;

          case 'open-mix':
          case 'play-mix': {
            const mix = this.dailyMixes.find((m) => m.id === el.dataset.id);
            if (!mix) break;
            const title = this.t(mix.titleZh, mix.titleEn);
            this.viewingContextTitle = title;
            this.viewingContextSub = this.t(mix.subtitleZh, mix.subtitleEn);
            this.viewingContextSongs = mix.songs;
            this.viewingPlaylistId = null;
            if (act === 'open-mix') this.navigateTo('context');
            await this.startContextPlayback(mix.songs, 0, title, true, mix.lane, act === 'play-mix');
            this.render();
            document.querySelector('.sp-center-stage')?.scrollTo({ top: 0 });
            break;
          }

          case 'open-favorites': {
            const favSongs = [...this.store.state.reactions.favorite]
              .map((id) => this.corpus.getSongById(id))
              .filter((s): s is SongView => Boolean(s));
            this.viewingContextTitle = this.t('我收藏的诗歌', 'Liked Songs');
            this.viewingContextSub = `${favSongs.length} ${this.t('首已收藏歌曲', 'saved songs')}`;
            this.viewingContextSongs = favSongs;
            this.viewingPlaylistId = '__favorites__';
            this.navigateTo('context');
            this.render();
            document.querySelector('.sp-center-stage')?.scrollTo({ top: 0 });
            break;
          }

          case 'open-playlist': {
            const pl = this.store.state.playlists.get(el.dataset.id || '');
            if (!pl) break;
            const songs = pl.songIds
              .map((id) => this.corpus.getSongById(id, pl.plan?.ext))
              .filter((s): s is SongView => Boolean(s));
            this.viewingContextTitle = pl.name;
            this.viewingContextSub = `${this.t('歌单', 'Playlist')} · ${songs.length} ${this.t('首歌曲', 'songs')}`;
            this.viewingContextSongs = songs;
            this.viewingPlaylistId = pl.playlistId;
            this.playlistAddSearchQuery = '';
            this.playlistAddSearchOpen = songs.length === 0;
            this.navigateTo('context');
            this.render();
            document.querySelector('.sp-center-stage')?.scrollTo({ top: 0 });
            break;
          }

          case 'quick-new-playlist': {
            this.createSheetOpen = false;
            const idx = [...this.store.state.playlists.values()].filter((p) => !p.deleted).length + 1;
            const defaultName = this.t(`我的歌单 #${idx}`, `My Playlist #${idx}`);
            const created = await this.store.createOrUpdatePlaylist(defaultName, []);
            if (created.playlist) {
              this.viewingContextTitle = created.playlist.name;
              this.viewingContextSub = `${this.t('歌单', 'Playlist')} · 0 ${this.t('首歌曲', 'songs')}`;
              this.viewingContextSongs = [];
              this.viewingPlaylistId = created.playlist.playlistId;
              this.playlistAddSearchQuery = '';
              this.playlistAddSearchOpen = true;
              this.navigateTo('context');
              void this.syncWithGateway();
            }
            this.render();
            requestAnimationFrame(() => document.getElementById('pl-add-search-input')?.focus());
            break;
          }

          case 'toggle-lib-sort':
            this.libSort = this.libSort === 'recent' ? 'name' : 'recent';
            this.render();
            break;

          case 'open-context-feed': {
            if (this.viewingContextSongs.length > 0) {
              const isPlaylist = this.viewingPlaylistId !== null;
              const targetPlId =
                isPlaylist && this.viewingPlaylistId !== '__favorites__' ? this.viewingPlaylistId : null;
              if (isPlaylist) {
                this.preparePlaylistFeedPlayback(this.viewingContextSongs);
              }
              if (this.contextTitle !== this.viewingContextTitle || !this.nowPlaying) {
                await this.startContextPlayback(
                  this.viewingContextSongs,
                  0,
                  this.viewingContextTitle,
                  !isPlaylist,
                  '',
                  true,
                  false,
                  false,
                  targetPlId,
                );
              } else {
                if (targetPlId) this.playingPlaylistId = targetPlId;
                if (!this.playback.playing) {
                  await hostBridge.invoke('player.control', { cmd: 'play' });
                }
              }
              this.setFeedOpen(true);
              this.render();
            }
            break;
          }

          case 'play-viewing-context':
          case 'shuffle-viewing-context':
            if (
              act === 'play-viewing-context' &&
              this.playback.playing &&
              this.contextTitle === this.viewingContextTitle
            ) {
              await hostBridge.invoke('player.control', { cmd: 'pause' });
              this.render();
            } else if (this.viewingContextSongs.length > 0) {
              const isPlaylist = this.viewingPlaylistId !== null;
              const targetPlId =
                isPlaylist && this.viewingPlaylistId !== '__favorites__' ? this.viewingPlaylistId : null;
              if (isPlaylist) {
                this.preparePlaylistFeedPlayback(this.viewingContextSongs);
              }
              await this.startContextPlayback(
                this.viewingContextSongs,
                0,
                this.viewingContextTitle,
                !isPlaylist,
                '',
                true,
                act === 'shuffle-viewing-context',
                false,
                targetPlId,
              );
              if (isPlaylist) {
                this.setFeedOpen(true);
              }
              this.render();
            }
            break;

          case 'play-context-idx': {
            const idx = Number(el.dataset.idx || '0');
            const isPlaylist = this.viewingPlaylistId !== null;
            const targetPlId =
              isPlaylist && this.viewingPlaylistId !== '__favorites__' ? this.viewingPlaylistId : null;
            if (isPlaylist) {
              this.preparePlaylistFeedPlayback(this.viewingContextSongs);
            }
            await this.startContextPlayback(
              this.viewingContextSongs,
              idx,
              this.viewingContextTitle,
              !isPlaylist,
              '',
              true,
              undefined,
              false,
              targetPlId,
            );
            if (isPlaylist) {
              this.setFeedOpen(true);
            } else if (this.isMobileViewport()) {
              this.setMobileSheet(true);
            }
            this.render();
            break;
          }

          case 'play-single': {
            const s = this.corpus.getSongById(el.dataset.id || '');
            if (!s) break;
            if (el.dataset.recsearch === '1' && this.searchQuery.trim()) {
              await this.store.recordRecentSearch(this.searchQuery);
            }
            if (this.corpus.iosYoutubeOnly) {
              this.nowPlaying = s;
              this.markSongSeen(s.id);
              void this.loadRightRailDetail(s);
              if (this.isMobileViewport()) this.setMobileSheet(true);
              this.render();
              break;
            }
            if (s.playable) {
              const radioTail = this.corpus.buildSongRadio(
                s,
                this.currentWeights(),
                this.store.state.reactions.skip,
                20,
                {
                  blockedArtists: this.store.state.artistPrefs.block,
                  lessArtists: this.store.state.artistPrefs.less,
                  omitSeed: true,
                },
              );
              await this.startContextPlayback(
                [s, ...radioTail],
                0,
                this.t(`${s.title} 电台`, `${this.songTitle(s)} Radio`),
                true,
                s.tempo,
                true,
              );
              if (this.isMobileViewport()) this.setMobileSheet(true);
            } else {
              this.nowPlaying = s;
              void this.loadRightRailDetail(s);
            }
            this.render();
            break;
          }

          case 'queue-add': {
            const s = this.corpus.getSongById(el.dataset.id || '');
            if (s) await this.addToUserQueue(s);
            break;
          }

          case 'song-radio': {
            const s = this.corpus.getSongById(el.dataset.id || '');
            if (s) {
              this.setMobileSheet(false);
              await this.startSongRadio(s);
            }
            break;
          }

          case 'fav': {
            const id = el.dataset.id || '';
            if (!id) break;
            const favOn = await this.store.toggleReaction(id, 'favorite');
            const song = this.corpus.getSongById(id);
            if (favOn && song) {
              const fb = feedback(
                this.store.state.recoLong,
                this.store.state.recoSession,
                this.corpus.featuresOf(song),
                'FAVORITE',
              );
              await this.store.updateRecoWeights(fb.long, fb.session);
            }
            void this.syncWithGateway();
            this.render();
            break;
          }

          case 'reco-boost':
            await this.applyTasteFeedback('BOOST_FEATURE');
            break;

          case 'reco-down':
            await this.applyTasteFeedback('DOWNWEIGHT_FEATURE');
            break;

          case 'reco-notnow':
            await this.applyTasteFeedback('NOT_NOW');
            break;

          case 'reco-undo':
            await this.performUndoAction();
            break;

          case 'clear-user-queue':
            this.userQueue = [];
            this.preloadUpcomingTrack();
            this.render();
            break;

          case 'play-userq-idx': {
            const idx = Number(el.dataset.idx || '0');
            const target = this.userQueue[idx];
            if (target) {
              this.userQueue.splice(idx, 1);
              await this.activateTrack(target, true);
              this.render();
            }
            break;
          }

          case 'uq-up': {
            const idx = Number(el.dataset.idx || '0');
            if (idx > 0 && this.userQueue[idx]) {
              const tmp = this.userQueue[idx - 1]!;
              this.userQueue[idx - 1] = this.userQueue[idx]!;
              this.userQueue[idx] = tmp;
              this.preloadUpcomingTrack();
              this.render();
            }
            break;
          }

          case 'uq-del': {
            const idx = Number(el.dataset.idx || '0');
            this.userQueue.splice(idx, 1);
            this.preloadUpcomingTrack();
            this.render();
            break;
          }

          case 'play-ctxq-idx': {
            const idx = Number(el.dataset.idx || '0');
            if (this.contextQueue[idx]) {
              this.contextIdx = idx;
              this.feedQueueOpen = false;
              this.feedLandSide = 0;
              await this.activateTrack(this.contextQueue[idx]!, true);
              this.syncNativeSheetBridge();
              this.render();
            }
            break;
          }

          case 'ctxq-up': {
            const idx = Number(el.dataset.idx || '0');
            if (idx > this.contextIdx + 1 && this.contextQueue[idx]) {
              const tmp = this.contextQueue[idx - 1]!;
              this.contextQueue[idx - 1] = this.contextQueue[idx]!;
              this.contextQueue[idx] = tmp;
              this.preloadUpcomingTrack();
              this.render();
            }
            break;
          }

          case 'ctxq-del': {
            const idx = Number(el.dataset.idx || '0');
            if (idx > this.contextIdx) {
              this.contextQueue.splice(idx, 1);
              this.preloadUpcomingTrack();
              this.render();
            }
            break;
          }

          case 'clear-search':
            this.searchQuery = '';
            this.render();
            break;

          case 'apply-recent-search':
            this.searchQuery = el.dataset.q || '';
            this.render();
            break;

          case 'clear-recent-searches':
            await this.store.clearRecentSearches();
            this.render();
            break;

          case 'clear-recent-plays':
            await this.store.clearRecentPlays();
            this.currentHeard3s = false;
            this.render();
            break;

          case 'reset-search-filters':
            this.searchTempo = 'all';
            this.searchKey = '';
            this.selectedArtistIdx = null;
            this.selectedThemeIdx = null;
            this.selectedBookIdx = null;
            this.render();
            break;

          case 'filter-artist': {
            const idx = Number(el.dataset.idx);
            this.selectedArtistIdx = this.selectedArtistIdx === idx ? null : idx;
            this.render();
            break;
          }

          case 'filter-theme': {
            const idx = Number(el.dataset.idx);
            this.selectedThemeIdx = this.selectedThemeIdx === idx ? null : idx;
            this.render();
            document.querySelector('.sp-center-stage')?.scrollTo({ top: 0 });
            break;
          }

          case 'lyric-search':
            this.lyricSearch = null;
            void this.runLyricSearch(this.searchQuery);
            break;

          case 'search-tempo': {
            const v = el.dataset.v === 'f' ? 'f' : 's';
            this.searchTempo = this.searchTempo === v ? 'all' : v;
            this.refreshSearchSlot();
            break;
          }

          case 'search-key': {
            const v = el.dataset.v || '';
            this.searchKey = this.searchKey === v ? '' : v;
            if (this.searchKey && this.songKeys.status !== 'ok') void this.ensureSongKeys(); // 取表时自己会重画
            else this.refreshSearchSlot(); // 表已经在手 / 取消选择：马上重画
            break;
          }

          case 'search-key-retry':
            this.songKeys = { status: 'idle', table: null };
            void this.ensureSongKeys();
            break;

          case 'search-ref': {
            // 搜索框里认出的经文 / 主题：换成对应筛选，输入框清空（筛选条上写着是哪一个）
            const idx = Number(el.dataset.idx);
            this.searchQuery = '';
            if (el.dataset.kind === 'book') this.selectedBookIdx = idx;
            else this.selectedThemeIdx = idx;
            this.render();
            document.querySelector('.sp-center-stage')?.scrollTo({ top: 0 });
            break;
          }

          case 'filter-book': {
            const idx = Number(el.dataset.idx);
            this.selectedBookIdx = this.selectedBookIdx === idx ? null : idx;
            this.render();
            document.querySelector('.sp-center-stage')?.scrollTo({ top: 0 });
            break;
          }

          case 'add-current-to-pl': {
            const plId = el.dataset.id || '';
            if (plId && this.nowPlaying) {
              const res = await this.store.addSongToPlaylist(plId, this.nowPlaying.id);
              if (res.ok) {
                this.refreshViewingPlaylistSongs(plId);
                this.toastText = this.t('已加入歌单', 'Added to playlist');
                void this.syncWithGateway();
              } else {
                this.toastText = res.reason || '加入失败';
              }
              this.render();
            }
            break;
          }

          case 'delete-pl':
            if (el.dataset.id) {
              if (this.playingPlaylistId === el.dataset.id) this.playingPlaylistId = null;
              await this.store.deletePlaylist(el.dataset.id);
              this.viewingPlaylistId = null;
              this.route = 'library';
              void this.syncWithGateway();
              this.render();
            }
            break;

          case 'open-projector':
            this.projectorOpen = true;
            this.projectorSongId = this.nowPlaying?.id || '';
            this.projectorSlideIdx = 0;
            this.render();
            break;

          case 'close-projector':
            this.projectorOpen = false;
            this.render();
            break;

          case 'proj-prev':
            this.stepProjector(-1);
            break;

          case 'proj-next':
            this.stepProjector(1);
            break;

          case 'export-pptx':
            this.downloadChurchPptx();
            break;

          case 'download-offline-pack':
            this.offlineDownloading = true;
            this.offlineProgressText = this.t('正在下载 9.86 MB 离线包…', 'Downloading…');
            this.render();
            try {
              const res = await this.corpus.downloadAndInstallOfflinePack(
                undefined,
                undefined,
                (loaded, total) => {
                  const pct =
                    total > 0
                      ? `${Math.round((loaded / total) * 100)}%`
                      : `${(loaded / 1048576).toFixed(1)}MB`;
                  this.offlineProgressText = `${this.t('下载校验中', 'Verifying')} ${pct}`;
                },
              );
              this.toastText = this.t(
                `全量离线包已启用（${(res.bytes / 1048576).toFixed(2)} MB）`,
                `Offline pack ready (${(res.bytes / 1048576).toFixed(2)} MB)`,
              );
            } catch (err) {
              this.toastText = err instanceof Error ? err.message : '安装失败';
            } finally {
              this.offlineDownloading = false;
              this.render();
            }
            break;

          case 'remove-offline-pack':
            await this.corpus.removeOfflinePack();
            this.toastText = this.t('已移除离线包', 'Offline pack removed');
            this.render();
            break;
          default:
            miss.v = true;
        }
  }
}
