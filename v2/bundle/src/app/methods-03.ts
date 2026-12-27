/** app.ts 拆分：TovCoreSpotifyV2 方法第 3 组（纯搬移，经 app.ts 挂到原型上）。 */
import { buildWorshipPptx } from '../../../shared/pptx.ts';
import { buildLyricPages, buildLyricPagesFromLines, type LyricPage } from '../../../shared/lyric-pages.ts';
import type { ArtistPrefKind } from '../../../shared/protocol.ts';
import { UNDO_SECONDS } from '../../../shared/reco-rules.ts';
import { hostBridge } from '../bridge.ts';
import { syncStoreWithCloud } from '../cloud-sync.ts';
import { esc, fmtTime } from './helpers.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';

// 同步单飞：点赞 / 收藏 / 歌单每次改动都会触发一次同步，连点时几次同步并行，
// 先发出的「拉取」可能比后一次的「推送」晚落地，把刚点的那下盖掉。同一时间只跑一次，期间再来的合并成「跑完再跑一次」。
let syncFlight: Promise<void> | null = null;
let syncAgain = false;

export class AppMethods03 {

  async applyArtistPrefChoice(this: TovCoreSpotifyV2, artist: string, target: ArtistPrefKind | 'none'): Promise<void> {
    const clean = artist.trim();
    if (!clean) return;

    const prevPref = this.store.getArtistPref(clean);
    const nextPref = prevPref === target && target !== 'none' ? 'none' : target;
    await this.store.setArtistPref(clean, nextPref);

    const disp = this.corpus.displayArtistName(clean, this.uiLang);
    this.undoState = {
      kind: 'artist-pref',
      artist: clean,
      prevPref,
      atMs: Date.now(),
    };

    this.rebuildDailyMixes();

    if (nextPref === 'block') {
      const blocked = this.store.state.artistPrefs.block;
      this.userQueue = this.userQueue.filter((q) => !this.corpus.isSongBlocked(q, blocked));
      this.contextQueue = this.contextQueue.filter(
        (q, i) => i <= this.contextIdx || !this.corpus.isSongBlocked(q, blocked),
      );
      this.ensureEndlessAutoplayTopUp();
      this.toastText = this.t(
        `已不再播放「${disp}」的歌曲`,
        `Won’t play "${disp}"`,
      );
      void this.syncWithGateway();

      if (this.nowPlaying && this.corpus.isSongBlocked(this.nowPlaying, blocked)) {
        if (this.feedOpen) {
          await this.launchDouyinFeed(true, true);
        } else {
          await this.skipNext(false);
        }
        return;
      }
    } else if (nextPref === 'less') {
      // Trim duplicate upcoming tracks by this artist to at most 1 and push down via rerank
      if (this.contextIsRadio && this.contextIdx + 1 < this.contextQueue.length) {
        let kept = 0;
        const head = this.contextQueue.slice(0, this.contextIdx + 1);
        const tail = this.contextQueue.slice(this.contextIdx + 1).filter((s) => {
          if (s.artist === clean || this.corpus.channelArtistOf(s) === clean) {
            kept += 1;
            return kept <= 1;
          }
          return true;
        });
        this.contextQueue = [...head, ...tail];
        this.rerankRadioTailInPlace();
      }
      this.toastText = this.t(
        `已设为少推「${disp}」· 大幅降低推荐频率`,
        `Recommending "${disp}" much less`,
      );
      void this.syncWithGateway();
    } else {
      this.rerankRadioTailInPlace();
      this.toastText = this.t(
        `已恢复「${disp}」的正常推荐`,
        `Restored "${disp}"`,
      );
      void this.syncWithGateway();
    }

    this.render();
  }

  async performUndoAction(this: TovCoreSpotifyV2): Promise<void> {
    const u = this.undoState;
    if (!u || (Date.now() - u.atMs) / 1000 > UNDO_SECONDS) {
      this.undoState = null;
      this.render();
      return;
    }
    this.undoState = null;

    if (u.kind === 'taste') {
      const l = { ...this.store.state.recoLong, [u.key]: u.old };
      const s = { ...this.store.state.recoSession };
      delete s[u.key];
      await this.store.updateRecoWeights(l, s);
      this.rebuildDailyMixes();
      this.rerankRadioTailInPlace();
      this.toastText = this.t('已撤销刚才的偏好调整', 'Undone');
    } else if (u.kind === 'song-skip') {
      await this.store.setReaction(u.songId, 'skip', u.wasSkipped);
      if (u.artistKey !== undefined && u.oldArtistWeight !== undefined) {
        const l = { ...this.store.state.recoLong, [u.artistKey]: u.oldArtistWeight };
        const s = { ...this.store.state.recoSession };
        delete s[u.artistKey];
        await this.store.updateRecoWeights(l, s);
      }
      this.rebuildDailyMixes();
      void this.syncWithGateway();
      this.toastText = this.t('已撤销隐藏歌曲', 'Song restored');
    } else if (u.kind === 'artist-pref') {
      await this.store.setArtistPref(u.artist, u.prevPref);
      this.rebuildDailyMixes();
      this.rerankRadioTailInPlace();
      void this.syncWithGateway();
      const disp = this.corpus.displayArtistName(u.artist, this.uiLang);
      this.toastText = this.t(`已撤销对「${disp}」的设置`, `Undone for "${disp}"`);
    }
    this.render();
  }

  /** 当前歌的原文 / 译文歌词条目（译文按界面语言挑，挑不到退到任意一条译文） */
  pickLyricEntries(this: TovCoreSpotifyV2) {
    const plainList = this.activeLyrics?.l ?? [];
    const origEntry = plainList.find((x) => x.kind === 'original' && x.body) || plainList[0];
    const wantTransZh = this.uiLang !== 'en';
    const transEntry =
      plainList.find(
        (x) =>
          x !== origEntry &&
          x.kind === 'translation' &&
          x.body &&
          (wantTransZh ? (x.lang || '').startsWith('zh') : x.lang === 'en'),
      ) ||
      plainList.find((x) => x !== origEntry && x.kind === 'translation' && x.body) ||
      plainList[1];
    return { orig: origEntry, trans: transEntry };
  }

  /** 投屏 / 导出 PPT 用的分页：只用真歌词（没有就是空数组，由调用方提示），译文逐行对得上才配对 */
  buildSlidePages(this: TovCoreSpotifyV2): LyricPage[] {
    if (this.parsedLrc.length > 0) {
      return buildLyricPagesFromLines(
        this.parsedLrc.map((l) => l.text),
        this.parsedLrc.map((l) => l.trans || ''),
      );
    }
    const { orig, trans } = this.pickLyricEntries();
    return buildLyricPages(orig?.body || '', trans && trans !== orig ? trans.body || '' : '');
  }

  extractPlainLyricsLines(this: TovCoreSpotifyV2): { zh: string[]; en: string[] } {
    if (this.parsedLrc.length > 0) {
      return {
        zh: this.parsedLrc.map((l) => l.text),
        en: this.parsedLrc.map((l) => l.trans || ''),
      };
    }
    const { orig: origEntry, trans: transEntry } = this.pickLyricEntries();
    const clean = (txt: string) =>
      txt
        .split(/\r?\n/)
        .map((l) => l.replace(/\[[^\]]*\]/g, '').trim())
        .filter((l) => l.length > 0);
    let zh = clean(origEntry?.body || '');
    const en = clean(transEntry?.body || '');
    if (zh.length === 0 && this.activeDetail?.eval?.hits?.length) {
      zh = this.activeDetail.eval.hits.map((h) => h.line || '').filter(Boolean);
    }
    if (zh.length === 0 && this.nowPlaying) {
      zh = [this.nowPlaying.title, this.nowPlaying.artist];
    }
    return { zh, en };
  }

  downloadChurchPptx(this: TovCoreSpotifyV2): void {
    if (!this.nowPlaying) return;
    const pages = this.buildSlidePages();
    if (pages.length === 0) {
      // 没歌词就不导：以前会导出一份只有歌名的空壳 PPT，到现场才发现
      this.toastText = this.t('这首歌还没有歌词，暂时导出不了 PPT', 'No lyrics for this song yet, so there is nothing to export');
      this.render();
      return;
    }
    const bytes = buildWorshipPptx({
      title: this.nowPlaying.title,
      titleEn: this.nowPlaying.titleEn,
      artist: this.nowPlaying.artist,
      score: this.nowPlaying.score,
      sections: pages.map((p) => ({ label: p.label, linesZh: p.zh, linesEn: p.en })),
    });
    const fileName = `${this.nowPlaying.title.replace(/[\\/:*?"<>|]/g, '_')}-TovCore.pptx`;
    const mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    if (hostBridge.isNativeShell) {
      let bin = '';
      for (let i = 0; i < bytes.length; i += 8192) {
        bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + 8192, bytes.length)));
      }
      const fileDataBase64 = btoa(bin);
      void hostBridge.invoke('system.share', {
        title: this.nowPlaying.title,
        url: 'https://tovcore.com',
        fileDataBase64,
        fileName,
        mimeType,
      });
      this.toastText = this.t(`已调起系统导出/分享 PPTX`, `Sharing PPTX`);
      this.render();
      return;
    }
    const blob = new Blob([bytes as unknown as BlobPart], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    this.toastText = this.t(`已导出投屏 PPTX`, `Exported PPTX`);
    this.render();
  }

  async syncWithGateway(this: TovCoreSpotifyV2): Promise<void> {
    if (!this.sessionMgr.current || !this.authUserId) return;
    if (syncFlight) {
      syncAgain = true;
      return syncFlight;
    }
    const run = async (): Promise<void> => {
      do {
        syncAgain = false;
        try {
          const res = await syncStoreWithCloud(this.store, this.sessionMgr);
          if (res.status === 401 || res.status === 410) {
            await this.clearSignedInSession(true);
            return;
          }
        } catch {
          // 断网 / 请求中断：改动还在待发队列里，下次同步再发，不抛成未处理错误
          return;
        }
      } while (syncAgain && this.sessionMgr.current && this.authUserId);
    };
    syncFlight = run().finally(() => {
      syncFlight = null;
    });
    await syncFlight;
    this.render();
  }

  async clearSignedInSession(this: TovCoreSpotifyV2, destroyDb = true): Promise<void> {
    const prevUid = this.authUserId;
    await this.sessionMgr.signOutRemote();
    this.authEmail = null;
    this.authUserId = null;
    this.authToken = null;
    try {
      localStorage.removeItem('tov_v2_uid');
      localStorage.removeItem('tov_v2_email');
    } catch {}
    if (prevUid) {
      await hostBridge.invoke('keychain.set', { accountKey: prevUid, token: null });
      await hostBridge.invoke('keychain.set', { accountKey: '__shared_passport__', token: null });
      if (destroyDb) {
        await this.store.destroyScope(prevUid);
      }
    }
    await this.store.mountScope('guest');
  }

  updateLiveProgressDom(this: TovCoreSpotifyV2): void {
    const posStr = fmtTime(this.playback.positionSec);
    const durStr = fmtTime(this.playback.durationSec);
    const maxSec = String(Math.max(1, Math.floor(this.playback.durationSec || 240)));
    const curSec = String(Math.floor(this.playback.positionSec || 0));
    const pct =
      this.playback.durationSec > 0
        ? Math.min(100, (this.playback.positionSec / this.playback.durationSec) * 100)
        : 0;

    for (const id of ['sp-pos-text', 'sp-mob-pos-text', 'im-feed-pos']) {
      const el = document.getElementById(id);
      if (el) el.textContent = posStr;
    }
    for (const id of ['sp-dur-text', 'sp-mob-dur-text', 'im-feed-dur']) {
      const el = document.getElementById(id);
      if (el) el.textContent = durStr;
    }
    for (const sel of ['#sp-scrub-slider', '#sp-mob-scrub-slider', '#im-feed-slider']) {
      const slider = document.querySelector<HTMLInputElement>(sel);
      if (slider) {
        if (document.activeElement !== slider) {
          slider.max = maxSec;
          slider.value = curSec;
        }
        slider.style.setProperty('--prog-pct', `${pct.toFixed(1)}%`);
      }
    }
    const miniProg = document.getElementById('sp-mini-prog');
    if (miniProg) miniProg.style.width = `${pct.toFixed(1)}%`;
    const stickyProg = document.getElementById('sp-np-sticky-prog');
    if (stickyProg) stickyProg.style.width = `${pct.toFixed(1)}%`;

    if (this.parsedLrc.length > 0) {
      let idx = -1;
      for (let i = 0; i < this.parsedLrc.length; i++) {
        if (this.parsedLrc[i]!.sec <= this.playback.positionSec + 0.25) idx = i;
        else break;
      }
      if (idx !== this.activeLrcIdx) {
        this.activeLrcIdx = idx;
        document.querySelectorAll<HTMLElement>('.lrc-line').forEach((lineEl) => {
          const isMatch = Number(lineEl.dataset.lrcIdx) === idx;
          lineEl.classList.toggle('active', isMatch);
          if (isMatch) {
            const box = lineEl.closest<HTMLElement>('.lyrics-scroll');
            if (box) {
              const targetTop =
                lineEl.offsetTop - box.offsetTop - box.clientHeight / 2 + lineEl.clientHeight / 2;
              box.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
            }
          }
        });
        this.updateFeedTimedLyricsDom();
      }
    }
  }

  computeTvSubtitlePair(this: TovCoreSpotifyV2): { main: string; sub: string; toneNext: boolean } {
    const focus = Math.max(0, this.activeLrcIdx);
    if (this.parsedLrc.length > 0) {
      const curLine = this.parsedLrc[focus];
      if (!curLine) return { main: '', sub: '', toneNext: false };
      if (curLine.trans) {
        return { main: curLine.text, sub: curLine.trans, toneNext: false };
      }
      const nextLine = this.parsedLrc.slice(focus + 1).find((l) => Boolean(l.text));
      return { main: curLine.text, sub: nextLine?.text || '', toneNext: true };
    }
    const couplets = this.getFeedStaticCouplets();
    if (couplets.length > 0) {
      const pair = couplets[this.feedExcerptIdx % couplets.length] || [];
      return { main: pair[0] || '', sub: pair[1] || '', toneNext: false };
    }
    return { main: '', sub: '', toneNext: false };
  }

  updateFeedTimedLyricsDom(this: TovCoreSpotifyV2): void {
    const win = document.getElementById('im-lrc-window');
    const stripMain = document.getElementById('im-yt-strip-main');
    const stripSub = document.getElementById('im-yt-strip-sub');
    const tvMain = document.getElementById('im-tv-lrc-main');
    const tvSub = document.getElementById('im-tv-lrc-sub');
    const focus = Math.max(0, this.activeLrcIdx);
    const activeLine = this.parsedLrc[focus];

    if (stripMain) {
      stripMain.textContent = activeLine?.text || (this.nowPlaying ? this.songTitle(this.nowPlaying) : '');
    }
    if (stripSub) {
      stripSub.textContent = activeLine?.trans || (this.nowPlaying ? this.explainCurrentSong(this.nowPlaying) : '');
    }
    if (tvMain || tvSub) {
      const tv = this.computeTvSubtitlePair();
      if (tvMain) tvMain.textContent = tv.main;
      if (tvSub) {
        tvSub.textContent = tv.sub;
        tvSub.classList.toggle('tone-next', tv.toneNext);
      }
    }

    if (!win || this.parsedLrc.length === 0) return;
    const start = Math.max(0, focus - 2);
    const end = Math.min(this.parsedLrc.length - 1, focus + 2);
    const rowsHtml: string[] = [];
    for (let k = start; k <= end; k++) {
      const d = Math.min(3, Math.abs(k - focus));
      const item = this.parsedLrc[k]!;
      rowsHtml.push(
        `<div class="im-lrc-item d${d}">${esc(item.text)}${item.trans ? `<span class="im-lrc-sub">${esc(item.trans)}</span>` : ''}</div>`,
      );
    }
    win.innerHTML = rowsHtml.join('');
  }

  getFeedStaticCouplets(this: TovCoreSpotifyV2): string[][] {
    const { zh, en } = this.extractPlainLyricsLines();
    const creditRe = /^(专辑|歌手|作词|作曲|编曲|词曲|版权)\s*[:：]/;
    const cleanZh = zh.filter((l) => l && !creditRe.test(l));
    if (cleanZh.length === 0) return [];
    const out: string[][] = [];
    const seen = new Set<string>();
    if (en.length === cleanZh.length) {
      for (let i = 0; i < cleanZh.length; i++) {
        const pair = [cleanZh[i]!, en[i]!].filter(Boolean);
        const key = pair.join('|');
        if (seen.add(key)) out.push(pair);
      }
      return out;
    }
    for (let i = 0; i < cleanZh.length; i += 2) {
      const pair = cleanZh.slice(i, i + 2);
      const key = pair.join('|');
      if (seen.add(key)) out.push(pair);
    }
    return out;
  }

  updateFeedExcerptDom(this: TovCoreSpotifyV2): void {
    const tvMain = document.getElementById('im-tv-lrc-main');
    const tvSub = document.getElementById('im-tv-lrc-sub');
    if (tvMain || tvSub) {
      const tv = this.computeTvSubtitlePair();
      if (tvMain) tvMain.textContent = tv.main;
      if (tvSub) {
        tvSub.textContent = tv.sub;
        tvSub.classList.toggle('tone-next', tv.toneNext);
      }
    }
    const box = document.getElementById('im-excerpt-window');
    if (!box) return;
    const couplets = this.getFeedStaticCouplets();
    if (couplets.length === 0) return;
    const cur = this.feedExcerptIdx % couplets.length;
    const html: string[] = [];
    for (let c = Math.max(0, cur - 1); c <= Math.min(couplets.length - 1, cur + 1); c++) {
      const cls = c === cur ? 'd0' : 'd2';
      for (const line of couplets[c]!) {
        html.push(`<div class="im-lrc-item ${cls}">${esc(line)}</div>`);
      }
    }
    box.innerHTML = html.join('');
  }

  collectAllPlaylistSongIds(this: TovCoreSpotifyV2): Set<string> {
    const s = new Set<string>();
    for (const pl of this.store.state.playlists.values()) {
      if (pl.deleted) continue;
      for (const id of pl.songIds) s.add(id);
    }
    return s;
  }

  async launchDouyinFeed(this: TovCoreSpotifyV2, autoplay = true, forceResample = false): Promise<void> {
    if (this.corpus.iosYoutubeOnly) {
      this.preferYoutube = true;
      this.feedPrefs.allowVideo = true;
      this.feedPrefs.allowAudio = false;
    }
    this.setFeedOpen(true);
    const blocked = this.store.state.artistPrefs.block;
    const { queue } = this.corpus.inspectAndSampleFeed({
      prefs: this.feedPrefs,
      favIds: this.store.state.reactions.favorite,
      playlistSongIds: this.collectAllPlaylistSongIds(),
      moreIds: this.store.state.reactions.more,
      skipIds: this.store.state.reactions.skip,
      excludeIds: this.sessionSeenIds,
      suppressArtistIdxs: new Set<number>(this.recentSkippedArtistIdxs),
      blockedArtists: blocked,
      lessArtists: this.store.state.artistPrefs.less,
      weights: this.currentWeights(),
      sampleSize: 32,
    });

    const cur = this.nowPlaying;
    const curMatches =
      cur &&
      !forceResample &&
      !this.store.state.reactions.skip.has(cur.id) &&
      !this.corpus.isSongBlocked(cur, blocked) &&
      ((this.feedPrefs.allowAudio && cur.audioId) || (this.feedPrefs.allowVideo && cur.youtubeId)) &&
      this.feedPrefs.langs.has(cur.lang);

    if (curMatches && cur) {
      const rest = queue.filter((x) => x.id !== cur.id);
      this.contextQueue = [cur, ...rest];
      this.contextIdx = 0;
      this.contextTitle = this.t('我的电台 · 播放流', 'My Radio · Feed');
      this.contextIsRadio = true;
      this.playingPlaylistId = null;
      if (autoplay && !this.playback.playing) {
        await this.activateTrack(cur, true);
      }
    } else if (queue.length > 0) {
      await this.startContextPlayback(
        queue,
        0,
        this.t('我的电台 · 播放流', 'My Radio · Feed'),
        true,
        this.feedPrefs.slow && !this.feedPrefs.fast ? 's' : !this.feedPrefs.slow && this.feedPrefs.fast ? 'f' : '',
        autoplay,
      );
    } else if (cur && autoplay && !this.playback.playing) {
      await hostBridge.invoke('player.control', { cmd: 'play' });
    }
    this.render();
  }

  async applyFeedQuickSource(this: TovCoreSpotifyV2, mode: 'audio' | 'video'): Promise<void> {
    if (mode === 'video') {
      this.preferYoutube = true;
      this.feedPrefs.allowVideo = true;
      this.feedPrefs.allowAudio = false;
      this.saveFeedPrefs();
      this.playHistoryStack = this.playHistoryStack.filter((s) => Boolean(s.youtubeId));
      const cur = this.nowPlaying;
      if (cur && cur.youtubeId) {
        const exclude = new Set<string>([
          cur.id,
          ...this.store.state.reactions.skip,
          ...this.sessionSeenIds,
        ]);
        let tail = this.sampleFreshRadioTail(exclude, 32).filter(
          (s) => s.id !== cur.id && Boolean(s.youtubeId),
        );
        if (tail.length === 0) {
          tail = this.sampleFreshRadioTail(new Set<string>([cur.id, ...this.store.state.reactions.skip]), 32).filter(
            (s) => s.id !== cur.id && Boolean(s.youtubeId),
          );
        }
        this.contextQueue = [cur, ...tail];
        this.contextIdx = 0;
        this.maxVisitedContextIdx = 0;
        this.contextTitle = this.t('我的电台 · 播放流', 'My Radio · Feed');
        this.contextIsRadio = true;
        this.playingPlaylistId = null;
        await this.activateTrack(cur, true);
        this.render();
      } else {
        await this.launchDouyinFeed(true, true);
      }
      return;
    }

    if (this.corpus.iosYoutubeOnly) {
      this.preferYoutube = true;
      this.feedPrefs.allowVideo = true;
      this.feedPrefs.allowAudio = false;
      this.saveFeedPrefs();
      await this.launchDouyinFeed(true, true);
      return;
    }

    this.preferYoutube = false;
    this.feedPrefs.allowAudio = true;
    this.feedPrefs.allowVideo = false;
    this.saveFeedPrefs();
    this.playHistoryStack = this.playHistoryStack.filter((s) => Boolean(s.audioId));
    const cur = this.nowPlaying;
    if (cur && cur.audioId) {
      const exclude = new Set<string>([
        cur.id,
        ...this.store.state.reactions.skip,
        ...this.sessionSeenIds,
      ]);
      let tail = this.sampleFreshRadioTail(exclude, 32).filter(
        (s) => s.id !== cur.id && Boolean(s.audioId),
      );
      if (tail.length === 0) {
        tail = this.sampleFreshRadioTail(new Set<string>([cur.id, ...this.store.state.reactions.skip]), 32).filter(
          (s) => s.id !== cur.id && Boolean(s.audioId),
        );
      }
      this.contextQueue = [cur, ...tail];
      this.contextIdx = 0;
      this.maxVisitedContextIdx = 0;
      this.contextTitle = this.t('我的电台 · 播放流', 'My Radio · Feed');
      this.contextIsRadio = true;
      this.playingPlaylistId = null;
      await this.activateTrack(cur, true);
      this.render();
    } else {
      await this.launchDouyinFeed(true, true);
    }
  }
}
