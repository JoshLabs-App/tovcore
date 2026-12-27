import {
  computeTargetPos, DRIFT_DEADBAND_SEC, evaluateMemberDrift, extractGroupCodeFromUrl, findActiveLyricIndex,
  GroupMemberClient, parseGroupLyrics, type GroupPlaybackState,
  type GroupSessionPublicResponse, type GroupSongSnapshotItem, type ParsedLyricLine,
} from '../lib/group-sync-client.ts';
import { fetchTrackBilingualLyrics, GroupMemberMediaEngine, type ResolvedTrackLyrics } from './group-member-media.ts';

const FONT_SCALES = ['md', 'lg', 'xl'] as const;
type FontScale = (typeof FONT_SCALES)[number];
const FONT_LABELS: Record<FontScale, string> = { md: '字号：中', lg: '字号：大', xl: '字号：超大' };
const FONT_STORAGE_KEY = 'tovcore:group-font:v1';

export function bootGroupMemberPage(): void {
  const root = document.getElementById('gm-root');
  if (!root) return;

  const $ = (id: string) => document.getElementById(id)!;
  const titleEl = $('gm-top-title'), statusEl = $('gm-status-pill'), stageEl = $('gm-stage');
  const videoWrapEl = $('gm-video-wrap'), shieldEl = $('gm-video-shield'), metaCenterEl = $('gm-track-meta');
  const trackTitleEl = $('gm-track-title'), trackArtistEl = $('gm-track-artist');
  const lyricsBoxEl = $('gm-lyrics-scroll'), lyricsListEl = $('gm-lyrics-list');
  const standbyCardEl = $('gm-standby-card'), standbyTitleEl = $('gm-standby-title');
  const standbyMetaEl = $('gm-standby-meta'), standbyBannerEl = $('gm-standby-banner'), standbyListEl = $('gm-standby-list');
  const unlockOverlay = $('gm-unlock-overlay'), unlockBtn = $('gm-unlock-btn');
  const emptyStateEl = $('gm-empty-state'), emptyTitleEl = $('gm-empty-title'), emptySubEl = $('gm-empty-sub');
  const btnQueue = $('gm-btn-queue'), btnFont = $('gm-btn-font'), btnMute = $('gm-btn-mute');
  const drawerBackdrop = $('gm-drawer-backdrop'), drawerList = $('gm-drawer-list'), drawerClose = $('gm-drawer-close');
  const drawerNoteEl = $('gm-drawer-note');
  const syncBannerEl = $('gm-sync-banner'), btnJoinSync = $('gm-btn-join-sync');
  const btnPracticeStart = $('gm-btn-practice-start'), btnSlides = $('gm-btn-slides') as HTMLAnchorElement;
  const btnDrawerPractice = $('gm-drawer-practice'), btnDrawerSlides = $('gm-drawer-slides') as HTMLAnchorElement;
  const practiceBarEl = $('gm-practice-bar'), btnPrPrev = $('gm-pr-prev'), btnPrToggle = $('gm-pr-toggle');
  const btnPrNext = $('gm-pr-next'), btnPrRepeat = $('gm-pr-repeat'), btnPrExit = $('gm-pr-exit');
  const toastEl = $('gm-toast');

  let playlistTitle = '小组歌单', playlistTheme = '', playlistScripture = '';
  let songs: GroupSongSnapshotItem[] = [];
  let curState: GroupPlaybackState | null = null;
  let curElapsedMs = 0, curRecvPerfMs = performance.now(), sessionEnded = false;
  let practiceMode = false, practiceIdx = 0, practicePlaying = false, practiceRepeat: 'all' | 'one' = 'all';
  let userUnmuted = false, shieldHintShown = false, lastSeekPerfMs = 0;
  let autoplayCheckTimer: ReturnType<typeof setTimeout> | null = null;
  let parsedLyrics: ParsedLyricLine[] = [], parsedLyricsTimed = true, parsedLyricsDurSec = 0;
  let lastResolvedLyrics: ResolvedTrackLyrics | null = null;
  let activeLyricIdx = -1, activeTrackKeyForLyrics = '';
  let userScrollLockUntil = 0;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  let fontScale: FontScale = (() => {
    try {
      const v = localStorage.getItem(FONT_STORAGE_KEY) as FontScale | null;
      return v && FONT_SCALES.includes(v) ? v : 'lg';
    } catch { return 'lg'; }
  })();

  const applyFontScale = () => {
    root.dataset.font = fontScale;
    btnFont.textContent = FONT_LABELS[fontScale];
  };
  applyFontScale();

  const showToast = (msg: string) => {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2600);
  };

  const isHostLivePlaying = (): boolean => Boolean(curState && !sessionEnded && curState.status === 'playing');
  const isStandbyOrEnded = (): boolean => !practiceMode && (!curState || sessionEnded || curState.status === 'ended');

  const currentTrack = (): GroupSongSnapshotItem | undefined => {
    if (!songs.length) return undefined;
    if (practiceMode) return songs[practiceIdx % songs.length];
    if (curState) {
      const byId = songs.find((x) => x.id === curState!.songId);
      if (byId) return byId;
      if (songs[curState.trackIdx]) return songs[curState.trackIdx];
    }
    return songs[0];
  };

  const currentTrackIndex = (): number => {
    if (practiceMode) return songs.length ? practiceIdx % songs.length : 0;
    const tr = currentTrack();
    const i = tr ? songs.findIndex((x) => x.id === tr.id) : -1;
    return i >= 0 ? i : 0;
  };

  const getTargetPosNow = (): number =>
    practiceMode ? 0 : curState ? computeTargetPos(curState, curElapsedMs, curRecvPerfMs, performance.now()) : 0;

  let startPracticeAt = (_idx: number) => {};
  const media = new GroupMemberMediaEngine({
    isUserUnmuted: () => (practiceMode ? true : userUnmuted),
    getTargetPosNow,
    isHostPlaying: () => (practiceMode ? practicePlaying : curState?.status === 'playing'),
    isPracticeMode: () => practiceMode,
    onTrackEnded: () => {
      if (!practiceMode || !songs.length) return;
      const nextIdx = practiceRepeat === 'one' ? practiceIdx : (practiceIdx + 1) % songs.length;
      startPracticeAt(nextIdx);
    },
    onYtPlaying: () => {
      unlockOverlay.hidden = true;
      if (autoplayCheckTimer) clearTimeout(autoplayCheckTimer);
    },
    onAutoplayBlocked: () => { unlockOverlay.hidden = false; },
  });

  const updateTopBarAndButtons = () => {
    const total = songs.length;
    const idx = total ? currentTrackIndex() + 1 : 0;
    titleEl.textContent = !total
      ? playlistTitle
      : isStandbyOrEnded()
        ? `${playlistTitle} · 共 ${total} 首`
        : `${playlistTitle} · 第 ${idx}/${total} 首`;
    btnQueue.textContent = `歌单 (${total}首)`;
    practiceBarEl.hidden = !practiceMode;
    btnPrToggle.textContent = practicePlaying ? '暂停' : '继续';
    btnPrRepeat.textContent = practiceRepeat === 'one' ? '单曲循环' : '列表循环';
    syncBannerEl.hidden = !(practiceMode && isHostLivePlaying());
    btnMute.textContent = practiceMode ? '练唱有声' : userUnmuted ? '已开声' : '静音中';
    btnMute.dataset.unmuted = practiceMode || userUnmuted ? '1' : '0';
    drawerNoteEl.textContent = !practiceMode && isHostLivePlaying()
      ? '当前由组长同步控场 · 也可点「循环练唱」自由练唱'
      : '点任意歌曲即可开始循环练唱';

    if (practiceMode) {
      statusEl.textContent = practiceRepeat === 'one' ? '单曲循环练唱' : '循环练唱中';
      statusEl.dataset.tone = 'live';
    } else if (sessionEnded || curState?.status === 'ended') {
      statusEl.textContent = '可随时循环练唱';
      statusEl.dataset.tone = 'muted';
    } else if (!curState) {
      statusEl.textContent = '待机 · 可练唱';
      statusEl.dataset.tone = 'idle';
    } else if (curState.status === 'paused') {
      statusEl.textContent = '组长已暂停';
      statusEl.dataset.tone = 'idle';
    } else {
      statusEl.textContent = userUnmuted ? '● 同步看词 · 有声' : '● 同步看词 · 静音';
      statusEl.dataset.tone = 'live';
    }
  };

  const populateSongRows = (targetList: HTMLElement, highlightId: string) => {
    targetList.textContent = '';
    songs.forEach((s, idx) => {
      const li = document.createElement('li');
      li.className = highlightId && s.id === highlightId ? 'gm-q-row is-current' : 'gm-q-row';
      li.dataset.idx = String(idx);
      const num = document.createElement('span');
      num.className = 'gm-q-num';
      num.textContent = String(idx + 1).padStart(2, '0');
      const body = document.createElement('div');
      body.className = 'gm-q-body';
      const t = document.createElement('div');
      t.className = 'gm-q-title';
      t.textContent = s.title;
      body.appendChild(t);
      if (s.artist) {
        const a = document.createElement('div');
        a.className = 'gm-q-artist';
        a.textContent = s.artist;
        body.appendChild(a);
      }
      li.append(num, body);
      if (highlightId && s.id === highlightId) {
        const badge = document.createElement('span');
        badge.className = 'gm-q-badge';
        badge.textContent = practiceMode ? '练唱中' : '当前同屏';
        li.appendChild(badge);
      }
      targetList.appendChild(li);
    });
  };

  const renderDrawer = () => populateSongRows(drawerList, isStandbyOrEnded() ? '' : currentTrack()?.id || '');

  const renderStandbyCard = () => {
    standbyTitleEl.textContent = playlistTitle;
    const metaParts = [playlistTheme, playlistScripture].filter(Boolean);
    standbyMetaEl.textContent = metaParts.join(' · ');
    standbyMetaEl.hidden = metaParts.length === 0;
    standbyBannerEl.textContent = sessionEnded || curState?.status === 'ended'
      ? '聚会同屏已结束 · 随时点上方「循环练唱」或点任意歌曲练唱'
      : '点上方「循环练唱」或任选一首随时练唱；聚会时组长开播将自动手机同步看歌词';
    populateSongRows(standbyListEl, '');
  };

  const renderLyricsDom = (lines: ParsedLyricLine[]) => {
    lyricsListEl.textContent = '';
    activeLyricIdx = -1;
    lines.forEach((ln, idx) => {
      const p = document.createElement('p');
      p.className = 'gm-lyric-line';
      p.dataset.idx = String(idx);
      const mainSpan = document.createElement('span');
      mainSpan.className = 'gm-lyric-main';
      mainSpan.textContent = ln.text;
      p.appendChild(mainSpan);
      if (ln.trans) {
        const subSpan = document.createElement('span');
        subSpan.className = 'gm-lyric-sub';
        subSpan.textContent = ln.trans;
        p.appendChild(subSpan);
      }
      lyricsListEl.appendChild(p);
    });
  };

  const refreshStageLayout = async () => {
    if (!songs.length) {
      emptyStateEl.hidden = false;
      standbyCardEl.hidden = videoWrapEl.hidden = metaCenterEl.hidden = lyricsBoxEl.hidden = true;
      return;
    }
    if (isStandbyOrEnded()) {
      stageEl.dataset.mode = 'standby';
      emptyStateEl.hidden = videoWrapEl.hidden = metaCenterEl.hidden = lyricsBoxEl.hidden = unlockOverlay.hidden = true;
      standbyCardEl.hidden = false;
      renderStandbyCard();
      return;
    }

    const tr = currentTrack()!;
    standbyCardEl.hidden = emptyStateEl.hidden = true;
    trackTitleEl.textContent = tr.title;
    trackArtistEl.textContent = tr.artist || '小组敬拜诗歌';

    const wantVid = practiceMode
      ? tr.vid || ''
      : (curState?.sourceKind === 'youtube' ? curState.vid : '') || tr.vid || '';
    const isVideo = practiceMode
      ? Boolean(wantVid && !tr.audioId && !tr.audioUrl)
      : Boolean(wantVid && curState?.sourceKind !== 'mp3');
    const sourceKind = isVideo ? 'youtube' : 'mp3';
    const wantLyricsKey = `${tr.id}|${isVideo ? wantVid : 'mp3'}`;
    const curDur = practiceMode ? media.getAudioDuration() || 240 : curState?.durSec || 0;

    if (activeTrackKeyForLyrics !== wantLyricsKey) {
      activeTrackKeyForLyrics = wantLyricsKey;
      const resolved = await fetchTrackBilingualLyrics(tr, { sourceKind, vid: wantVid });
      if (currentTrack()?.id !== tr.id || isStandbyOrEnded() || activeTrackKeyForLyrics !== wantLyricsKey) return;
      lastResolvedLyrics = resolved;
      parsedLyricsDurSec = curDur || 240;
      const parsed = parseGroupLyrics(resolved.rawText, parsedLyricsDurSec, {
        transText: resolved.transText,
        plainTransText: resolved.plainTransText,
      });
      parsedLyrics = parsed.lines;
      parsedLyricsTimed = parsed.timed;
      renderLyricsDom(parsedLyrics);
    } else if (!parsedLyricsTimed && lastResolvedLyrics && curDur > 0 && Math.abs(curDur - parsedLyricsDurSec) > 5) {
      parsedLyricsDurSec = curDur;
      const parsed = parseGroupLyrics(lastResolvedLyrics.rawText, parsedLyricsDurSec, {
        transText: lastResolvedLyrics.transText,
        plainTransText: lastResolvedLyrics.plainTransText,
      });
      parsedLyrics = parsed.lines;
      renderLyricsDom(parsedLyrics);
    }

    const hasLyrics = parsedLyrics.length > 0;
    stageEl.dataset.mode = isVideo ? (hasLyrics ? 'video-lyrics' : 'video-only') : 'audio-lyrics';
    videoWrapEl.hidden = !isVideo;
    metaCenterEl.hidden = false;
    lyricsBoxEl.hidden = !hasLyrics && isVideo;

    if (!isVideo && !hasLyrics) {
      lyricsBoxEl.hidden = false;
      lyricsListEl.textContent = '';
      const p = document.createElement('p');
      p.className = 'gm-lyric-line is-active';
      p.textContent = '♪ 跟随组长敬拜中';
      lyricsListEl.appendChild(p);
    }
  };

  const scheduleAutoplayUnlockCheck = (isVideo: boolean, audioEl: HTMLAudioElement | null) => {
    if (autoplayCheckTimer) clearTimeout(autoplayCheckTimer);
    if (!curState || curState.status !== 'playing' || (!isVideo && !userUnmuted)) {
      unlockOverlay.hidden = true;
      return;
    }
    autoplayCheckTimer = setTimeout(() => {
      if (!curState || curState.status !== 'playing') return;
      if (isVideo) {
        const st = media.getYtState();
        if (st !== 1 && st !== 3) unlockOverlay.hidden = false;
      } else if (userUnmuted && audioEl && audioEl.paused) {
        unlockOverlay.hidden = false;
      }
    }, 1500);
  };

  const syncMediaNow = (forceTrackOrStatus = false) => {
    updateTopBarAndButtons();
    renderDrawer();
    if (!songs.length) return;
    if (isStandbyOrEnded()) {
      if (autoplayCheckTimer) clearTimeout(autoplayCheckTimer);
      unlockOverlay.hidden = true;
      media.pauseYt();
      media.teardownAudio();
      void refreshStageLayout();
      return;
    }

    const tr = currentTrack();
    if (!tr) return;
    void refreshStageLayout();

    const wantVid = practiceMode
      ? tr.vid || ''
      : (curState?.sourceKind === 'youtube' ? curState.vid : '') || tr.vid || '';
    const isVideo = practiceMode
      ? Boolean(wantVid && !tr.audioId && !tr.audioUrl)
      : Boolean(wantVid && curState?.sourceKind !== 'mp3');
    const shouldPlay = practiceMode ? practicePlaying : curState?.status === 'playing';
    const targetSec = getTargetPosNow();
    shieldEl.hidden = practiceMode;

    if (isVideo) {
      media.teardownAudio();
      void media.ensureYt(wantVid, targetSec, Boolean(shouldPlay), () => syncMediaNow(true));
      if (media.isYtReadyFor(wantVid)) {
        if (forceTrackOrStatus) {
          const st = media.getYtState();
          if (shouldPlay && st !== 1 && st !== 3) media.playYt();
          else if (!shouldPlay && st === 1) media.pauseYt();
        }
        if (!practiceMode) {
          const nowPerf = performance.now();
          const drift = evaluateMemberDrift({
            localPosSec: media.getYtCurrentTime(),
            targetPosSec: targetSec,
            lastSeekPerfMs: forceTrackOrStatus ? 0 : lastSeekPerfMs,
            nowPerfMs: nowPerf,
            isBuffering: media.getYtState() === 3,
          });
          if (drift.shouldSeek) {
            lastSeekPerfMs = nowPerf;
            media.seekYt(shouldPlay ? drift.seekToSec : targetSec);
          }
        }
      }
      if (!practiceMode) scheduleAutoplayUnlockCheck(true, null);
    } else {
      media.pauseYt();
      const audioEl = media.syncOptionalAudio(tr, targetSec, Boolean(shouldPlay));
      if (!practiceMode && userUnmuted && audioEl) {
        const nowPerf = performance.now();
        const drift = evaluateMemberDrift({
          localPosSec: audioEl.currentTime || 0,
          targetPosSec: targetSec,
          lastSeekPerfMs: forceTrackOrStatus ? 0 : lastSeekPerfMs,
          nowPerfMs: nowPerf,
          isBuffering: audioEl.readyState < 2,
        });
        if (drift.shouldSeek) {
          lastSeekPerfMs = nowPerf;
          audioEl.currentTime = shouldPlay ? drift.seekToSec : targetSec;
        }
      }
      if (!practiceMode) scheduleAutoplayUnlockCheck(false, audioEl);
    }
  };

  startPracticeAt = (idx: number) => {
    if (!songs.length) return;
    practiceMode = true;
    practiceIdx = ((idx % songs.length) + songs.length) % songs.length;
    practicePlaying = true;
    media.setUnmuted(true);
    media.teardownAudio();
    media.pauseYt();
    activeTrackKeyForLyrics = '';
    drawerBackdrop.hidden = true;
    syncMediaNow(true);
  };

  let lastDriftTick = 0;
  const tickLoop = (nowPerf: number) => {
    if (!isStandbyOrEnded() && parsedLyrics.length > 0 && (practiceMode || curState)) {
      let pos = 0;
      if (practiceMode) {
        pos = !videoWrapEl.hidden ? media.getYtCurrentTime() : media.getAudioCurrentTime();
      } else if (curState) {
        const targetPos = computeTargetPos(curState, curElapsedMs, curRecvPerfMs, nowPerf);
        const ytActive = !videoWrapEl.hidden && media.getYtState() === 1;
        const ytPos = ytActive ? media.getYtCurrentTime() : -1;
        pos = ytActive && Math.abs(ytPos - targetPos) <= DRIFT_DEADBAND_SEC ? ytPos : targetPos;
      }
      const nextIdx = findActiveLyricIndex(parsedLyrics, pos);
      if (nextIdx !== activeLyricIdx) {
        lyricsListEl.querySelector('.gm-lyric-line.is-active')?.classList.remove('is-active');
        const nextEl = lyricsListEl.querySelector<HTMLElement>(`.gm-lyric-line[data-idx="${nextIdx}"]`);
        if (nextEl) {
          nextEl.classList.add('is-active');
          if (nowPerf > userScrollLockUntil) nextEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        activeLyricIdx = nextIdx;
      }
    }
    if (!practiceMode && curState?.status === 'playing' && nowPerf - lastDriftTick >= 1000) {
      lastDriftTick = nowPerf;
      syncMediaNow(false);
    }
    requestAnimationFrame(tickLoop);
  };
  requestAnimationFrame(tickLoop);

  lyricsBoxEl.addEventListener('touchstart', () => { userScrollLockUntil = performance.now() + 3500; }, { passive: true });
  lyricsBoxEl.addEventListener('wheel', () => { userScrollLockUntil = performance.now() + 3500; }, { passive: true });

  const onSongRowClick = (e: Event) => {
    const row = (e.target as HTMLElement | null)?.closest<HTMLElement>('.gm-q-row');
    if (!row) return;
    if (!practiceMode && isHostLivePlaying()) {
      showToast('当前跟随组长同屏中，可点「循环练唱」自由切歌');
      return;
    }
    const idx = Number(row.dataset.idx ?? '0');
    startPracticeAt(Number.isFinite(idx) ? idx : 0);
  };
  drawerList.addEventListener('click', onSongRowClick);
  standbyListEl.addEventListener('click', onSongRowClick);

  btnPracticeStart.addEventListener('click', () => startPracticeAt(0));
  btnDrawerPractice.addEventListener('click', () => startPracticeAt(practiceMode ? practiceIdx : 0));
  btnPrPrev.addEventListener('click', () => startPracticeAt(practiceIdx - 1));
  btnPrNext.addEventListener('click', () => startPracticeAt(practiceIdx + 1));
  btnPrToggle.addEventListener('click', () => {
    practicePlaying = !practicePlaying;
    syncMediaNow(true);
  });
  btnPrRepeat.addEventListener('click', () => {
    practiceRepeat = practiceRepeat === 'all' ? 'one' : 'all';
    updateTopBarAndButtons();
    showToast(practiceRepeat === 'one' ? '已切换为单曲循环练唱' : '已切换为列表循环练唱');
  });
  btnPrExit.addEventListener('click', () => {
    practiceMode = false;
    practicePlaying = false;
    media.pauseYt();
    media.teardownAudio();
    media.setUnmuted(userUnmuted);
    syncMediaNow(true);
  });
  btnJoinSync.addEventListener('click', () => {
    practiceMode = false;
    practicePlaying = false;
    media.pauseYt();
    media.teardownAudio();
    media.setUnmuted(userUnmuted);
    activeTrackKeyForLyrics = '';
    lastSeekPerfMs = 0;
    syncMediaNow(true);
    showToast('已切回组长实时同步看歌词');
  });

  shieldEl.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!shieldHintShown) {
      shieldHintShown = true;
      showToast('当前跟随组长同步播放中');
    }
  });

  unlockBtn.addEventListener('click', () => {
    unlockOverlay.hidden = true;
    lastSeekPerfMs = performance.now();
    media.unlockGesturePlay(getTargetPosNow(), !videoWrapEl.hidden);
  });

  btnQueue.addEventListener('click', () => { renderDrawer(); drawerBackdrop.hidden = false; });
  drawerClose.addEventListener('click', () => { drawerBackdrop.hidden = true; });
  drawerBackdrop.addEventListener('click', (e) => { if (e.target === drawerBackdrop) drawerBackdrop.hidden = true; });

  btnFont.addEventListener('click', () => {
    const idx = FONT_SCALES.indexOf(fontScale);
    fontScale = FONT_SCALES[(idx + 1) % FONT_SCALES.length]!;
    try { localStorage.setItem(FONT_STORAGE_KEY, fontScale); } catch {}
    applyFontScale();
  });

  btnMute.addEventListener('click', () => {
    if (practiceMode) {
      showToast('练唱模式默认有声；聚会同屏时默认静音防回声');
      return;
    }
    userUnmuted = !userUnmuted;
    media.setUnmuted(userUnmuted);
    if (userUnmuted) showToast('已开启本机声音（现场请保持静音防回声）');
    syncMediaNow(true);
  });

  const requestWakeLock = () => {
    const nav = navigator as unknown as { wakeLock?: { request(type: 'screen'): Promise<unknown> } };
    nav.wakeLock?.request('screen').catch(() => {});
  };
  requestWakeLock();

  const code = extractGroupCodeFromUrl(location.pathname, location.search);
  if (code) {
    const slidesHref = `/show/?g=${encodeURIComponent(code)}`;
    btnSlides.href = slidesHref;
    btnDrawerSlides.href = slidesHref;
  }
  if (!code) {
    titleEl.textContent = '小组同屏';
    emptyStateEl.hidden = false;
    emptyTitleEl.textContent = '未找到有效的小组同屏链接';
    emptySubEl.textContent = '请重新扫描组长出示的二维码，或点击组长发在群里的最新同屏链接。';
    statusEl.textContent = '链接无效';
    return;
  }

  const client = new GroupMemberClient(code, {
    onSessionLoaded: (res: GroupSessionPublicResponse) => {
      playlistTitle = res.title || '小组同屏';
      playlistTheme = res.theme || '';
      playlistScripture = res.scripture || '';
      songs = res.songs?.items ?? [];
      document.title = `${playlistTitle} · 小组同屏 · 唱到`;
      updateTopBarAndButtons();
      renderDrawer();
      void refreshStageLayout();
    },
    onPlaylistUpdated: (patch) => {
      if (patch.title) playlistTitle = patch.title;
      if (typeof patch.theme === 'string') playlistTheme = patch.theme;
      if (typeof patch.scripture === 'string') playlistScripture = patch.scripture;
      songs = patch.songs?.items ?? songs;
      activeTrackKeyForLyrics = '';
      lastSeekPerfMs = 0;
      syncMediaNow(true);
    },
    onSyncFrame: (frame) => {
      if (frame.state) {
        const prevSong = curState?.songId, prevStatus = curState?.status, prevKind = curState?.sourceKind;
        const prevTarget = curState ? getTargetPosNow() : 0;
        curState = frame.state;
        curElapsedMs = frame.elapsedMs;
        curRecvPerfMs = frame.recvPerfMs;
        sessionEnded = curState.status === 'ended';
        if (practiceMode) {
          updateTopBarAndButtons();
          return;
        }
        const songOrStatusEdge =
          prevSong !== curState.songId ||
          prevStatus !== curState.status ||
          prevKind !== curState.sourceKind ||
          Math.abs(getTargetPosNow() - prevTarget) > DRIFT_DEADBAND_SEC;
        if (songOrStatusEdge) lastSeekPerfMs = 0;
        syncMediaNow(songOrStatusEdge);
      } else {
        updateTopBarAndButtons();
        if (!practiceMode) void refreshStageLayout();
      }
    },
    onEndedOrError: (kind) => {
      sessionEnded = kind === 'expired';
      media.pauseYt();
      media.teardownAudio();
      titleEl.textContent = songs.length ? playlistTitle : '小组同屏';
      standbyCardEl.hidden = videoWrapEl.hidden = lyricsBoxEl.hidden = metaCenterEl.hidden = true;
      emptyStateEl.hidden = false;
      emptyTitleEl.textContent = kind === 'expired' ? '本次同屏已结束' : kind === 'not_found' ? '未找到这个小组歌单' : '网络连接暂时中断';
      emptySubEl.textContent = kind === 'expired'
        ? '该小组歌单同屏已过期，请让组长重新点「小组同屏」分享。'
        : kind === 'not_found'
          ? '请核对链接是否完整，或重新扫描组长手机上的二维码。'
          : '请检查手机网络后刷新页面重试。';
      statusEl.textContent = kind === 'expired' ? '本次同屏已结束' : kind === 'not_found' ? '未找到房间' : '重连中…';
    },
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      requestWakeLock();
      client.resyncNow();
    }
  });

  void client.start();
}
