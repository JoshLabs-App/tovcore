/** app.ts 拆分：TovCoreSpotifyV2 方法第 2 组（纯搬移，经 app.ts 挂到原型上）。 */
import { explain, feedback, tasteMultiplier } from '../../../shared/reco-rules.ts';
import { hostBridge } from '../bridge.ts';
import { patchToastSlots } from './dom-patch.ts';
import { type FeedRadioPrefs, type SongView } from '../corpus.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';

export class AppMethods02 {

  preloadUpcomingTrack(this: TovCoreSpotifyV2, immediate = false): void {
    if (this.preloadTimer) {
      clearTimeout(this.preloadTimer);
      this.preloadTimer = null;
    }
    const run = () => {
      this.preloadTimer = null;
      const next = this.peekNextTrack();
      if (!next || !next.audioId || this.corpus.iosYoutubeOnly) return;
      void hostBridge.invoke('player.preloadNext', {
        audioUrl: `https://play.izanm.org/song/p/${next.audioId}.mp3`,
      });
    };
    if (immediate) run();
    else this.preloadTimer = setTimeout(run, 3500);
  }

  async startContextPlayback(this: TovCoreSpotifyV2, 
    songs: SongView[],
    startIndex: number,
    title: string,
    isRadio: boolean,
    lane: string,
    autoplay: boolean,
    forceShuffle?: boolean,
    allowBlockedBatch = false,
    playlistId: string | null = null,
  ): Promise<void> {
    const picked = songs[startIndex];
    const blocked = this.store.state.artistPrefs.block;
    const less = this.store.state.artistPrefs.less;
    const playable = songs.filter(
      (s) =>
        s.playable &&
        (s.id === picked?.id ||
          (!this.store.state.reactions.skip.has(s.id) &&
            (allowBlockedBatch || !this.corpus.isSongBlocked(s, blocked)))),
    );
    if (playable.length === 0) return;

    this.unshuffledContextQueue = [...playable];
    if (forceShuffle !== undefined) this.shuffleOn = forceShuffle;

    let activeQueue = [...playable];
    let resolvedIdx = picked ? Math.max(0, activeQueue.findIndex((s) => s.id === picked.id)) : 0;

    if (this.shuffleOn && activeQueue.length > 1) {
      const lead = forceShuffle ? null : activeQueue[resolvedIdx]!;
      const rest = lead ? activeQueue.filter((s) => s.id !== lead.id) : [...activeQueue];
      const w = this.currentWeights();
      const ordered = rest
        .map((s) => {
          const mult = tasteMultiplier(this.corpus.featuresOf(s), w, less);
          const exp = this.store.state.reactions.more.has(s.id)
            ? 4.0
            : this.store.state.reactions.favorite.has(s.id)
              ? 1.8
              : 1.0;
          return { s, k: mult * exp * (0.6 + Math.random() * 0.8) };
        })
        .sort((a, b) => b.k - a.k)
        .map((x) => x.s);
      activeQueue = lead ? [lead, ...ordered] : ordered;
      resolvedIdx = 0;
    }

    this.contextQueue = activeQueue;
    this.contextIdx = resolvedIdx;
    this.maxVisitedContextIdx = resolvedIdx;
    this.playHistoryStack = [];
    this.contextTitle = title;
    this.contextIsRadio = isRadio;
    this.playingPlaylistId = isRadio ? null : playlistId;
    this.contextLane = lane;
    this.consecutiveRadioSkips = 0;
    this.ensureEndlessAutoplayTopUp();
    await this.activateTrack(this.contextQueue[this.contextIdx]!, autoplay);
  }

  toggleShuffle(this: TovCoreSpotifyV2): void {
    this.shuffleOn = !this.shuffleOn;
    const cur = this.nowPlaying;
    if (this.contextQueue.length > 1 && cur) {
      if (this.shuffleOn) {
        this.unshuffledContextQueue = [...this.contextQueue];
        const rest = this.contextQueue.filter((_, idx) => idx !== this.contextIdx);
        const w = this.currentWeights();
        const less = this.store.state.artistPrefs.less;
        const shuffled = rest
          .map((s) => {
            const mult = tasteMultiplier(this.corpus.featuresOf(s), w, less);
            const exp = this.store.state.reactions.more.has(s.id)
              ? 4.0
              : this.store.state.reactions.favorite.has(s.id)
                ? 1.8
                : 1.0;
            return { s, k: mult * exp * (0.6 + Math.random() * 0.8) };
          })
          .sort((a, b) => b.k - a.k)
          .map((x) => x.s);
        this.contextQueue = [cur, ...shuffled];
        this.contextIdx = 0;
      } else if (this.unshuffledContextQueue.length > 0) {
        this.contextQueue = [...this.unshuffledContextQueue];
        this.contextIdx = Math.max(
          0,
          this.contextQueue.findIndex((s) => s.id === cur.id),
        );
      }
      this.maxVisitedContextIdx = this.contextIdx;
      this.preloadUpcomingTrack();
    }
    this.toastText = this.shuffleOn
      ? this.t('已开启加权随机播放', 'Shuffle On')
      : this.t('已恢复顺序播放', 'Shuffle Off');
    this.render();
  }

  cycleRepeat(this: TovCoreSpotifyV2): void {
    this.repeatMode =
      this.repeatMode === 'off' ? 'all' : this.repeatMode === 'all' ? 'one' : 'off';
    this.toastText =
      this.repeatMode === 'all'
        ? this.t('列表循环已开启', 'Repeat All')
        : this.repeatMode === 'one'
          ? this.t('单曲循环已开启', 'Repeat One')
          : this.t('循环已关闭 · 自动续播相似电台', 'Repeat Off · Autoplay On');
    if (this.feedOpen) {
      this.render();
    } else {
      const btn = typeof document !== 'undefined' ? document.querySelector<HTMLElement>('[data-act="cycle-repeat"]') : null;
      if (btn) this.render();
      else patchToastSlots(this);
    }
  }

  markSongSeen(this: TovCoreSpotifyV2, songId: string): void {
    if (!songId || this.sessionSeenIds.has(songId)) return;
    this.sessionSeenIds.add(songId);
    this.sessionSeenOrder.push(songId);
    while (this.sessionSeenOrder.length > 240) {
      const oldest = this.sessionSeenOrder.shift();
      if (oldest) this.sessionSeenIds.delete(oldest);
    }
  }

  seedSessionSeenFromStore(this: TovCoreSpotifyV2): void {
    for (const sid of this.store.state.recentSongIds.slice(0, 50).reverse()) {
      this.markSongSeen(sid);
    }
  }

  recordSkippedArtist(this: TovCoreSpotifyV2, artistIdx: number): void {
    if (artistIdx < 0) return;
    this.recentSkippedArtistIdxs = [
      ...this.recentSkippedArtistIdxs.filter((x) => x !== artistIdx),
      artistIdx,
    ].slice(-4);
  }

  isFeedRadioContext(this: TovCoreSpotifyV2): boolean {
    if (!this.contextIsRadio) return false;
    return (
      this.feedOpen ||
      this.contextTitle.includes('播放流') ||
      this.contextTitle.includes('我的电台') ||
      this.contextTitle.includes('My Radio')
    );
  }

  sampleFreshRadioTail(this: TovCoreSpotifyV2, exclude: Set<string>, sampleSize: number): SongView[] {
    const suppress = new Set<number>(this.recentSkippedArtistIdxs);
    const prefs: FeedRadioPrefs = this.isFeedRadioContext()
      ? this.feedPrefs
      : {
          station: 'mine',
          skipSaved: false,
          slow: this.contextLane === 'f' ? false : true,
          fast: this.contextLane === 's' ? false : true,
          allowVideo: true,
          allowAudio: true,
          langs:
            this.nowPlaying?.lang === 'en'
              ? new Set(['en'])
              : this.nowPlaying?.lang === 'zh'
                ? new Set(['zh'])
                : new Set(['zh', 'en', 'ko', 'ja']),
          focus: new Set<string>(),
          minTheo: 7.4,
          blockedArtists: new Set<string>(),
        };

    const { queue } = this.corpus.inspectAndSampleFeed({
      prefs,
      favIds: this.store.state.reactions.favorite,
      playlistSongIds: this.collectAllPlaylistSongIds(),
      moreIds: this.store.state.reactions.more,
      skipIds: this.store.state.reactions.skip,
      excludeIds: exclude,
      suppressArtistIdxs: suppress,
      blockedArtists: this.store.state.artistPrefs.block,
      lessArtists: this.store.state.artistPrefs.less,
      weights: this.currentWeights(),
      sampleSize,
    });
    const unseen = queue.filter((s) => !exclude.has(s.id));
    return unseen.length > 0 ? unseen : queue;
  }

  ensureEndlessAutoplayTopUp(this: TovCoreSpotifyV2): void {
    if (!this.contextIsRadio) return;
    if (this.repeatMode !== 'off' || this.contextQueue.length === 0) return;
    const remaining = this.contextQueue.length - 1 - this.contextIdx;
    if (remaining > 2) return;

    const anchor = this.contextQueue[this.contextQueue.length - 1]!;
    const strictExclude = new Set<string>(this.store.state.reactions.skip);
    for (const q of this.contextQueue) strictExclude.add(q.id);
    for (const u of this.userQueue) strictExclude.add(u.id);
    const seenExclude = new Set<string>([...strictExclude, ...this.sessionSeenIds]);

    if (this.isFeedRadioContext()) {
      let feedTail = this.sampleFreshRadioTail(seenExclude, 20).filter(
        (s) => !strictExclude.has(s.id),
      );
      if (feedTail.length === 0) {
        feedTail = this.sampleFreshRadioTail(strictExclude, 20).filter(
          (s) => !strictExclude.has(s.id),
        );
      }
      if (feedTail.length > 0) {
        this.contextQueue.push(...feedTail);
        this.contextIsRadio = true;
        this.playingPlaylistId = null;
        return;
      }
    }

    const matchesFeedSource = (s: SongView): boolean => {
      if (!this.isFeedRadioContext()) return true;
      const hasAudio = !this.corpus.iosYoutubeOnly && Boolean(s.audioId);
      const hasVideo = Boolean(s.youtubeId);
      return (this.feedPrefs.allowAudio && hasAudio) || (this.feedPrefs.allowVideo && hasVideo);
    };

    let fresh = this.corpus
      .buildSongRadio(anchor, this.currentWeights(), seenExclude, 16, {
        blockedArtists: this.store.state.artistPrefs.block,
        lessArtists: this.store.state.artistPrefs.less,
        omitSeed: true,
      })
      .filter((s) => !seenExclude.has(s.id) && matchesFeedSource(s));

    if (fresh.length === 0) {
      fresh = this.corpus
        .buildSongRadio(anchor, this.currentWeights(), strictExclude, 16, {
          blockedArtists: this.store.state.artistPrefs.block,
          lessArtists: this.store.state.artistPrefs.less,
          omitSeed: true,
        })
        .filter((s) => !strictExclude.has(s.id) && matchesFeedSource(s));
    }

    if (fresh.length > 0) {
      this.contextQueue.push(...fresh);
      this.contextIsRadio = true;
      this.playingPlaylistId = null;
    }
  }

  async skipPureYoutubeInBackground(this: TovCoreSpotifyV2): Promise<void> {
    for (let step = 1; step <= this.contextQueue.length; step++) {
      const idx = (this.contextIdx + step) % this.contextQueue.length;
      const cand = this.contextQueue[idx];
      if (cand && cand.audioId) {
        this.contextIdx = idx;
        await this.activateTrack(cand, true);
        this.render();
        return;
      }
    }
  }

  async addToUserQueue(this: TovCoreSpotifyV2, song: SongView): Promise<void> {
    if (!song.playable) return;
    this.userQueue.push(song);
    this.preloadUpcomingTrack();
    this.toastText = this.t(`已加入插播队列：${song.title}`, `Added to Queue: ${this.songTitle(song)}`);
    this.undoState = null;
    this.render();
  }

  async startSongRadio(this: TovCoreSpotifyV2, seed: SongView): Promise<void> {
    const radioList = this.corpus.buildSongRadio(
      seed,
      this.currentWeights(),
      this.store.state.reactions.skip,
      30,
      {
        blockedArtists: this.store.state.artistPrefs.block,
        lessArtists: this.store.state.artistPrefs.less,
      },
    );
    const title = this.t(`${seed.title} 电台`, `${this.songTitle(seed)} Radio`);
    this.viewingContextTitle = title;
    this.viewingContextSub = this.t(
      `按相似风格、主题与神学准入精选 ${radioList.length} 首`,
      `${radioList.length} similar songs`,
    );
    this.viewingContextSongs = radioList;
    this.viewingPlaylistId = null;
    this.navigateTo('context');
    await this.startContextPlayback(radioList, 0, title, true, seed.tempo, true);
    this.render();
  }

  triggerFeedStep(this: TovCoreSpotifyV2, dir: 'next' | 'prev'): boolean {
    const now = Date.now();
    if (this.skipInFlight || now - this.lastFeedStepMs < 420) return false;
    this.lastFeedStepMs = now;
    if (dir === 'next') void this.skipNext(true);
    else void this.skipPrev(true);
    return true;
  }

  handleFeedWheel(this: TovCoreSpotifyV2, deltaY: number): boolean {
    if (this.wheelIdleTimer) clearTimeout(this.wheelIdleTimer);
    this.wheelIdleTimer = setTimeout(() => {
      this.wheelIdleTimer = null;
      this.wheelLatched = false;
      this.wheelLastDir = 0;
    }, 180);

    const abs = Math.abs(deltaY);
    if (abs < 32) return false;
    const dir = deltaY > 0 ? 1 : -1;

    // Allow immediate direction reversal, otherwise stay latched through the entire trackpad inertia tail!
    if (this.wheelLatched && dir === this.wheelLastDir) {
      return false;
    }
    this.wheelLatched = true;
    this.wheelLastDir = dir;
    return this.triggerFeedStep(dir > 0 ? 'next' : 'prev');
  }

  async skipNext(this: TovCoreSpotifyV2, byUser: boolean): Promise<void> {
    if (this.skipInFlight) return;
    this.skipInFlight = true;
    try {
      if (this.nowPlaying) {
        this.markSongSeen(this.nowPlaying.id);
      }

      if (byUser && this.contextIsRadio && this.nowPlaying) {
        const atFrontier = this.contextIdx >= this.maxVisitedContextIdx;
        if (atFrontier && this.playback.positionSec < 30) {
          this.recordSkippedArtist(this.nowPlaying.artistIdx);
          const fb = feedback(
            this.store.state.recoLong,
            this.store.state.recoSession,
            this.corpus.featuresOf(this.nowPlaying),
            this.playback.positionSec > 0.5 ? 'EARLY_SKIP' : 'NOT_NOW',
          );
          void this.store.updateRecoWeights(fb.long, fb.session);

          if (++this.consecutiveRadioSkips >= 3) {
            this.consecutiveRadioSkips = 0;
            const preserveLen = Math.max(this.contextIdx + 1, this.maxVisitedContextIdx + 1);
            const head = this.contextQueue.slice(0, preserveLen);
            const exclude = new Set<string>([
              ...this.store.state.reactions.skip,
              ...this.sessionSeenIds,
              ...head.map((s) => s.id),
            ]);
            const freshTail = this.sampleFreshRadioTail(exclude, 24).filter(
              (s) => !head.some((h) => h.id === s.id),
            );
            if (freshTail.length > 0) {
              // Silently refresh unvisited upcoming radio tail — never show internal "切换电台推荐方向" toast!
              this.contextQueue = [...head, ...freshTail];
            }
          }
        } else if (atFrontier) {
          this.consecutiveRadioSkips = 0;
        }
      }

      if (this.nowPlaying) {
        this.playHistoryStack.push(this.nowPlaying);
        if (this.playHistoryStack.length > 30) this.playHistoryStack.shift();
      }

      if (this.userQueue.length > 0) {
        const nextUserSong = this.userQueue.shift()!;
        await this.activateTrack(nextUserSong, true);
        this.render();
        return;
      }

      this.ensureEndlessAutoplayTopUp();
      if (this.contextQueue.length > 0) {
        if (this.contextIdx + 1 < this.contextQueue.length) {
          this.contextIdx += 1;
        } else if (this.repeatMode === 'all') {
          this.contextIdx = 0;
        } else {
          this.contextIdx = (this.contextIdx + 1) % this.contextQueue.length;
        }
        if (this.contextIdx > this.maxVisitedContextIdx) {
          this.maxVisitedContextIdx = this.contextIdx;
        }
        await this.activateTrack(this.contextQueue[this.contextIdx]!, true);
        this.render();
      }
    } finally {
      this.skipInFlight = false;
    }
  }

  async skipPrev(this: TovCoreSpotifyV2, fromFeedGesture = false): Promise<void> {
    if (this.skipInFlight) return;
    this.skipInFlight = true;
    try {
      if (!fromFeedGesture && !this.feedOpen && this.playback.positionSec > 4) {
        await hostBridge.invoke('player.control', { cmd: 'seek', positionSec: 0 });
        return;
      }
      this.consecutiveRadioSkips = 0;
      const prev = this.playHistoryStack.pop();
      if (prev) {
        // Keep contextIdx strictly aligned with playHistoryStack so a subsequent swipe-up steps 1 song!
        if (this.contextIdx > 0 && this.contextQueue[this.contextIdx - 1]?.id === prev.id) {
          this.contextIdx -= 1;
        } else {
          let found = -1;
          for (let i = Math.min(this.contextIdx, this.contextQueue.length - 1); i >= 0; i--) {
            if (this.contextQueue[i]?.id === prev.id) {
              found = i;
              break;
            }
          }
          if (found >= 0) {
            this.contextIdx = found;
          } else {
            const insertAt = Math.max(0, Math.min(this.contextIdx, this.contextQueue.length));
            this.contextQueue.splice(insertAt, 0, prev);
            this.contextIdx = insertAt;
          }
        }
        await this.activateTrack(prev, true);
        this.render();
      } else if (this.contextQueue.length > 0 && this.contextIdx > 0) {
        this.contextIdx -= 1;
        await this.activateTrack(this.contextQueue[this.contextIdx]!, true);
        this.render();
      } else if (this.contextQueue.length > 0) {
        await hostBridge.invoke('player.control', { cmd: 'seek', positionSec: 0 });
      }
    } finally {
      this.skipInFlight = false;
    }
  }

  async activateTrack(this: TovCoreSpotifyV2, song: SongView, autoplay: boolean): Promise<void> {
    this.trackLoadSeq += 1;
    this.lastTrackActivateMs = Date.now();
    if (this.errorSkipTimer) {
      clearTimeout(this.errorSkipTimer);
      this.errorSkipTimer = null;
    }
    this.nowPlaying = song;
    this.markSongSeen(song.id);
    this.currentHeard3s = false;
    this.activeLrcIdx = -1;
    this.feedExcerptIdx = 0;

    // D-517 (Guideline 5.2.3): iOS App Store edition never loads third-party MP3 audio; YouTube playback runs inside the Radio Feed.
    if (this.corpus.iosYoutubeOnly && (!this.feedOpen || !song.youtubeId)) {
      this.playback = {
        ...this.playback,
        songId: song.id,
        title: this.songTitle(song),
        artist: this.songArtist(song),
        sourceKind: 'none',
        playing: false,
        positionSec: 0,
        durationSec: 0,
        error: null,
      };
      this.render();
      void this.loadRightRailDetail(song);
      return;
    }

    const inFeedCtx = this.isFeedRadioContext();
    const hasExtAudio = !this.corpus.iosYoutubeOnly && Boolean(song.externalAudioUrl);
    const hasMp3 = hasExtAudio || (Boolean(song.audioId) && !this.corpus.iosYoutubeOnly);
    const hasYt = Boolean(song.youtubeId);
    let wantYt = this.preferYoutube;
    if (inFeedCtx) {
      if (this.feedPrefs.allowVideo && !this.feedPrefs.allowAudio) wantYt = true;
      else if (this.feedPrefs.allowAudio && !this.feedPrefs.allowVideo) wantYt = false;
    }
    const useYt = (wantYt && hasYt) || (!hasMp3 && hasYt);
    const allowAudioFallback = hasMp3 && (!inFeedCtx || this.feedPrefs.allowAudio);
    const allowVideoFallback = hasYt && (!inFeedCtx || this.feedPrefs.allowVideo);

    // Optimistic 0ms UI state update before remote audio network handshake
    this.playback = {
      ...this.playback,
      songId: song.id,
      title: this.songTitle(song),
      artist: this.songArtist(song),
      sourceKind: useYt ? 'youtube' : 'mp3',
      playing: autoplay,
      positionSec: 0,
      durationSec: 0,
      error: null,
    };
    this.groupLive.reportPlayback(this.playback, this.contextIsRadio);
    this.render();

    void hostBridge
      .invoke('player.load', {
        songId: song.id,
        title: this.songTitle(song),
        artist: this.songArtist(song),
        sourceKind: useYt ? 'youtube' : 'mp3',
        audioUrl: hasExtAudio
          ? song.externalAudioUrl
          : hasMp3
            ? `https://play.izanm.org/song/p/${song.audioId}.mp3`
            : undefined,
        fallbackAudioUrl: !hasExtAudio && hasMp3 ? `https://play.j53.net/song/p/${song.audioId}.mp3` : undefined,
        youtubeId: hasYt ? song.youtubeId : undefined,
        allowAudioFallback,
        allowVideoFallback,
        autoplay,
      })
      .catch(() => {});

    if (autoplay) {
      this.preloadUpcomingTrack(false);
    } else if (!useYt && hasMp3) {
      const curUrl = hasExtAudio ? song.externalAudioUrl : `https://play.izanm.org/song/p/${song.audioId}.mp3`;
      if (curUrl) void hostBridge.invoke('player.preloadNext', { audioUrl: curUrl });
    }
    void this.loadRightRailDetail(song);
  }

  async loadRightRailDetail(this: TovCoreSpotifyV2, song: SongView): Promise<void> {
    if (this.detailForSongId === song.id && this.activeDetail) return;
    this.detailForSongId = song.id;
    this.activeDetail = null;
    this.activeVerses = {};
    this.activeLyrics = null;
    this.parsedLrc = [];

    try {
      const shard = await this.corpus.loadSongDetailShard(song.id);
      if (this.nowPlaying?.id !== song.id) return;
      const canonical = this.corpus.resolveId(song.id);
      this.activeDetail = shard.songs[canonical] ?? null;
      this.activeVerses = shard.verses ?? {};
      if (this.feedTouchId === null) this.render();

      // 歌词弱网 / 断网没取到时自己再试（4 秒、10 秒后各一次，超时放宽到 8 秒）：以前一次超时这首歌就一直没歌词，直到换歌
      const loadLyrics = (attempt: number): void => {
        void this.corpus.loadStaticLyrics(song.id, attempt === 0 ? 3500 : 8000).then((lyrics) => {
          if (this.nowPlaying?.id !== song.id) return;
          if (lyrics.fetchFailed && attempt < 2) {
            setTimeout(() => {
              if (this.nowPlaying?.id === song.id) loadLyrics(attempt + 1);
            }, attempt === 0 ? 4000 : 10000);
            return;
          }
          this.activeLyrics = lyrics;
          this.refreshParsedLrcForCurrentSource();
          if (this.feedTouchId === null) this.render();
        });
      };
      loadLyrics(0);
    } catch {}
  }

  explainCurrentSong(this: TovCoreSpotifyV2, song: SongView): string {
    const weights = this.currentWeights();
    const feats = this.corpus.featuresOf(song);
    const explicit = this.store.state.reactions.more.has(song.id) ? 'more_song' : 'none';
    const exp = explain(feats, weights, explicit, Boolean(song.explorePick), this.contextLane);
    const label = this.corpus.featureLabel(exp.key, this.uiLang);

    switch (exp.reason) {
      case 'TASTE_THEME':
        return this.t(`与你常听的「${label}」主题相近`, `Matches your "${label}" taste`);
      case 'TASTE_ARTIST':
        return this.t(`因为你常听 ${label}`, `Because you listen to ${label}`);
      case 'TASTE_LANG':
        return this.t(`符合你的${label}诗歌偏好`, `Matches your ${label} preference`);
      case 'TASTE_STYLE':
        return this.t(`与你常听的「${label}」风格一致`, `Matches your ${label} style`);
      case 'EXPLICIT_MORE_SONG':
        return this.t('你标记过多听这首诗歌', 'Marked as More Like This');
      case 'EXPLORE':
        return this.t('为你发现的高分新作品', 'High-score discovery for you');
      case 'LANE':
        return this.t(
          `契合当前${this.contextLane === 'f' ? '欢庆快歌' : '安静默想'}电台`,
          `Fits current ${this.contextLane === 'f' ? 'upbeat' : 'contemplative'} mix`,
        );
      default:
        if (!song.hasEval || song.score === null) {
          return this.t('新收录诗歌 · 评鉴排队中', 'Newly added · Review in queue');
        }
        return this.t('神学评鉴严选 · 契合当前电台', 'Theologically reviewed pick · Fits current radio');
    }
  }

  rerankRadioTailInPlace(this: TovCoreSpotifyV2): void {
    if (!this.contextIsRadio || this.contextIdx + 1 >= this.contextQueue.length) return;
    const head = this.contextQueue.slice(0, this.contextIdx + 1);
    const blocked = this.store.state.artistPrefs.block;
    const less = this.store.state.artistPrefs.less;
    const skip = this.store.state.reactions.skip;
    const w = this.currentWeights();

    let tail = this.contextQueue
      .slice(this.contextIdx + 1)
      .filter((s) => !skip.has(s.id) && !this.corpus.isSongBlocked(s, blocked));

    tail.sort(
      (a, b) =>
        tasteMultiplier(this.corpus.featuresOf(b), w, less) -
        tasteMultiplier(this.corpus.featuresOf(a), w, less),
    );
    this.contextQueue = [...head, ...tail];
    this.ensureEndlessAutoplayTopUp();
    this.preloadUpcomingTrack();
  }

  async applyTasteFeedback(this: TovCoreSpotifyV2, 
    action: 'BOOST_FEATURE' | 'DOWNWEIGHT_FEATURE' | 'NOT_NOW',
    silent = false,
  ): Promise<void> {
    if (!this.nowPlaying) return;
    const feats = this.corpus.featuresOf(this.nowPlaying);
    const res = feedback(
      this.store.state.recoLong,
      this.store.state.recoSession,
      feats,
      action,
      [],
    );
    if (!res.event) return;

    await this.store.updateRecoWeights(res.long, res.session);
    this.rebuildDailyMixes();
    this.rerankRadioTailInPlace();

    if (!silent && action !== 'NOT_NOW') {
      const label = this.corpus.featureLabel(res.target ?? feats[0] ?? null, this.uiLang);
      this.undoState = res.undoSnapshot ? { kind: 'taste', ...res.undoSnapshot } : null;
      this.toastText =
        action === 'BOOST_FEATURE'
          ? this.t(`已记住：多推荐「${label}」`, `Noted: more "${label}"`)
          : this.t(`已记住：少推荐「${label}」`, `Noted: less "${label}"`);
    }
    this.render();
  }

  async applySongSkipToggle(this: TovCoreSpotifyV2, songId: string, forceHide = false): Promise<void> {
    if (!songId) return;
    const song = this.corpus.getSongById(songId);
    const wasSkipped = this.store.state.reactions.skip.has(songId);
    const nextSkipped = forceHide ? true : !wasSkipped;

    await this.store.setReaction(songId, 'skip', nextSkipped);

    if (nextSkipped) {
      let artistKey: string | undefined;
      let oldArtistWeight: number | undefined;
      if (song) {
        const fb = feedback(
          this.store.state.recoLong,
          this.store.state.recoSession,
          this.corpus.featuresOf(song),
          'HIDE_SONG',
        );
        if (fb.undoSnapshot) {
          artistKey = fb.undoSnapshot.key;
          oldArtistWeight = fb.undoSnapshot.old;
        }
        await this.store.updateRecoWeights(fb.long, fb.session);
      }

      this.userQueue = this.userQueue.filter((q) => q.id !== songId);
      this.contextQueue = this.contextQueue.filter((q, i) => i <= this.contextIdx || q.id !== songId);
      this.rebuildDailyMixes();
      this.ensureEndlessAutoplayTopUp();

      this.undoState = {
        kind: 'song-skip',
        songId,
        wasSkipped,
        artistKey,
        oldArtistWeight,
        atMs: Date.now(),
      };
      const label = song ? `《${this.songTitle(song)}》` : this.t('此歌曲', 'song');
      this.toastText = this.t(`已隐藏 ${label}（不再推荐）`, `Hidden ${song ? `"${this.songTitle(song)}"` : 'song'}`);
      void this.syncWithGateway();

      if (this.nowPlaying?.id === songId) {
        await this.skipNext(false);
        return;
      }
    } else {
      this.undoState = null;
      this.rebuildDailyMixes();
      const label = song ? `《${this.songTitle(song)}》` : '';
      this.toastText = this.t(`已恢复推荐 ${label}`, `Restored ${song ? `"${this.songTitle(song)}"` : 'song'}`);
      void this.syncWithGateway();
    }
    this.render();
  }
}
