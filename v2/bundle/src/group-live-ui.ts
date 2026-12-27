/**
 * TovCore V2 — Small-Group Setlist Share & Host-Controlled Real-Time Sync UI (`group-live-ui.ts`)
 *
 * Encapsulates:
 *   1. Host room lifecycle (`GroupHostController` -> `tovcore-sync` DO + D1 `/g/<code>`).
 *   2. 1080x1440 Sanctuary QR Poster modal (`保存 / 发送二维码海报` + `复制同屏链接`, >= 46px targets).
 *   3. 8-second post-creation top banner (`歌单已建好 · 发给小组静音同步跟唱 [出示二维码 / 分享]`).
 *   4. Zero hardcoded colors (100% `tokens.css` semantic variables).
 */
import type { NativePlaybackState, PlaylistPlanV2 } from '../../shared/protocol.ts';
import {
  GROUP_LIVE_API_BASE,
  GroupHostController,
  type GroupSongSnapshotItem,
  type GroupSongsPayload,
} from '../../../web/src/lib/group-sync-client.ts';
import { formatGroupCopyText, renderGroupPosterDataUrl } from '../../../web/src/lib/group-poster.ts';
import { groupSyncErrorText } from '../../../web/src/lib/group-sync-errors.ts';
import {
  cleanExtMap,
  isCustomTrackId,
  isPrivateUploadedExtEntry,
  isUrlExtId,
  isYtExtId,
  ytExtVid,
  type ExtTrackMap,
} from '../../../web/src/lib/ext-tracks.ts';
import { hostBridge } from './bridge.ts';
import type { SongView } from './corpus.ts';

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface GroupOpenTargetV2 {
  key: string;
  name: string;
  songs: SongView[];
  plan?: PlaylistPlanV2;
  currentSongId?: string;
  sourceKind?: 'mp3' | 'youtube' | 'none';
  playing: boolean;
  posSec: number;
  durSec?: number;
  getAuthToken?: () => string | null;
  lang: 'zh' | 'en';
}

export class GroupLiveHostV2 {
  public modalOpen = false;
  public bannerPlaylistId = '';
  public bannerName = '';
  public loading = false;
  public errorMsg = '';
  public posterDataUrl = '';
  public shareUrl = '';
  public copyText = '';
  public sessionCode = '';
  public memberCount = 0;
  public targetName = '';

  private readonly onUiChange: () => void;
  private readonly onToast: (msg: string) => void;
  private activeKey = '';
  private activeItems: GroupSongSnapshotItem[] = [];
  private bannerTimer = 0;
  private lastTimePushAt = 0;
  private lastPushedSongId = '';
  private lastPushedPlaying: boolean | null = null;
  private lastPushedSourceKind = '';
  private lastPushedPosSec = 0;
  private lastPushedDurSec = 0;
  private host: GroupHostController;

  constructor(
    onUiChange: () => void,
    onToast: (msg: string) => void,
    getAuthToken?: () => string | null,
  ) {
    this.onUiChange = onUiChange;
    this.onToast = onToast;
    this.host = new GroupHostController({
      apiBase: GROUP_LIVE_API_BASE,
      getAuthToken,
    });
    this.host.onStatusChange((st) => {
      const changed =
        this.memberCount !== st.memberCount ||
        this.sessionCode !== st.code ||
        this.shareUrl !== st.shareUrl;
      this.memberCount = st.memberCount;
      if (st.code) this.sessionCode = st.code;
      if (st.shareUrl) this.shareUrl = st.shareUrl;
      if (changed) this.onUiChange();
    });
  }

  get isActive(): boolean {
    return this.host.getStatus().active;
  }

  get activePlaylistKey(): string {
    return this.activeKey;
  }

  public reopenActiveModal(): boolean {
    if (!this.isActive || !this.shareUrl || !this.posterDataUrl) return false;
    this.dismissBanner();
    this.modalOpen = true;
    this.loading = false;
    this.errorMsg = '';
    this.onUiChange();
    return true;
  }

  public showCreatedBanner(playlistId: string, name: string): void {
    this.bannerPlaylistId = playlistId;
    this.bannerName = name;
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      window.clearTimeout(this.bannerTimer);
      this.bannerTimer = window.setTimeout(() => {
        this.bannerPlaylistId = '';
        this.onUiChange();
      }, 8000);
    }
    this.onUiChange();
  }

  public dismissBanner(): void {
    if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') {
      window.clearTimeout(this.bannerTimer);
    }
    this.bannerPlaylistId = '';
    this.onUiChange();
  }

  public stop(): void {
    this.dismissBanner();
    this.host.stop();
  }

  public closeModal(): void {
    this.modalOpen = false;
    this.onUiChange();
  }

  public endSession(lang: 'zh' | 'en'): void {
    const fallbackSong = this.activeItems[0]?.id || 'session_end';
    this.host.endSession(fallbackSong);
    this.activeKey = '';
    this.activeItems = [];
    this.lastPushedSongId = '';
    this.modalOpen = false;
    this.onToast(lang === 'en' ? 'Group sync session ended' : '已结束本次小组同屏');
    this.onUiChange();
  }

  public async openForTarget(opts: GroupOpenTargetV2): Promise<void> {
    const rawExt = cleanExtMap(opts.plan?.ext as ExtTrackMap | undefined) ?? {};
    const safeSongs = opts.songs.filter((s) => !isPrivateUploadedExtEntry(s.id, rawExt[s.id])).slice(0, 50);
    if (!safeSongs.length) {
      this.onToast(
        opts.lang === 'en'
          ? 'Private uploaded audio stays on this device & TV only'
          : '该歌单仅含私密自传音频，仅支持本机与电视播放',
      );
      return;
    }

    // 同屏最多 50 首、私密自传音频不上云：被丢掉的要告诉组长，别让组员发现少歌才知道
    const droppedPrivate = opts.songs.filter((s) => isPrivateUploadedExtEntry(s.id, rawExt[s.id])).length;
    const droppedOver = Math.max(0, opts.songs.length - droppedPrivate - safeSongs.length);
    if (droppedPrivate > 0 || droppedOver > 0) {
      const zh = [droppedOver > 0 ? `同屏最多 50 首，后面 ${droppedOver} 首没有加入` : '', droppedPrivate > 0 ? `${droppedPrivate} 首私密自传音频只能在本机播放，没有加入` : ''].filter(Boolean).join('；');
      const en = [droppedOver > 0 ? `Sync is limited to 50 songs; ${droppedOver} not included` : '', droppedPrivate > 0 ? `${droppedPrivate} private upload(s) stay on this device and were left out` : ''].filter(Boolean).join('; ');
      this.onToast(opts.lang === 'en' ? en : zh);
    }

    const extOut: ExtTrackMap = {};
    const vidsOut: Record<string, string> = {};
    const items: GroupSongSnapshotItem[] = [];
    for (const s of safeSongs) {
      const meta = rawExt[s.id];
      const pinnedVid = opts.plan?.videos?.[s.id] || meta?.v || s.youtubeId || (isYtExtId(s.id) ? ytExtVid(s.id) : '');
      if (pinnedVid && opts.plan?.videos?.[s.id]) vidsOut[s.id] = pinnedVid;
      if (meta) {
        extOut[s.id] = meta;
      } else if (isCustomTrackId(s.id)) {
        extOut[s.id] = {
          t: s.title,
          ...(s.artist ? { a: s.artist } : {}),
          ...(s.externalAudioUrl ? { u: s.externalAudioUrl } : {}),
          ...(pinnedVid ? { v: pinnedVid } : {}),
          ...(s.lyricsText ? { lyr: s.lyricsText } : {}),
          k: isYtExtId(s.id) ? 'yt' : isUrlExtId(s.id) ? 'audio' : 'orig',
        };
      }
      items.push({
        id: s.id,
        title: meta?.t || s.title,
        artist: meta?.a || s.artist || '',
        ...(pinnedVid ? { vid: pinnedVid } : {}),
        ...(s.audioId ? { audioId: s.audioId } : {}),
        ...(meta?.u || s.externalAudioUrl ? { audioUrl: meta?.u || s.externalAudioUrl } : {}),
        ...(meta?.lyr || s.lyricsText ? { lyr: meta?.lyr || s.lyricsText } : {}),
      });
    }

    const songsPayload: GroupSongsPayload = {
      items,
      ...(Object.keys(vidsOut).length ? { videos: vidsOut } : {}),
      ...(Object.keys(extOut).length ? { ext: extOut } : {}),
    };
    const title = opts.name || (opts.lang === 'en' ? 'Group Setlist' : '小组敬拜歌单');

    if (this.isActive && this.activeKey && this.activeKey !== opts.key) {
      this.host.endSession(this.activeItems[0]?.id || 'session_end');
      this.activeKey = '';
      this.activeItems = [];
      this.lastPushedSongId = '';
    }

    this.dismissBanner();
    this.modalOpen = true;
    this.loading = true;
    this.errorMsg = '';
    this.posterDataUrl = '';
    this.targetName = title;
    this.onUiChange();

    const res = await this.host.ensureSession({
      playlistKey: opts.key,
      title,
      theme: opts.plan?.theme ?? '',
      scripture: opts.plan?.text ?? '',
      songs: songsPayload,
    });

    if (!res.ok) {
      this.loading = false;
      this.errorMsg = groupSyncErrorText(res.error, opts.lang);
      this.onUiChange();
      return;
    }

    this.activeKey = opts.key;
    this.activeItems = items;
    this.sessionCode = res.record.code;
    this.shareUrl = res.record.shareUrl;
    this.copyText = formatGroupCopyText(title, items.length, res.record.shareUrl);
    this.posterDataUrl = renderGroupPosterDataUrl({
      title,
      shareUrl: res.record.shareUrl,
      songCount: items.length,
      songTitles: items.slice(0, 5).map((x) => x.title),
      theme: opts.plan?.theme,
      scripture: opts.plan?.text,
    });

    const curIdx = opts.currentSongId ? items.findIndex((x) => x.id === opts.currentSongId) : 0;
    const idx = curIdx >= 0 ? curIdx : 0;
    const item = items[idx]!;
    this.host.reportPlayback(
      {
        trackIdx: idx,
        songId: item.id,
        sourceKind: item.vid && opts.sourceKind !== 'mp3' ? 'youtube' : item.audioId || item.audioUrl ? 'mp3' : 'none',
        vid: item.vid || '',
        status: curIdx >= 0 && opts.playing ? 'playing' : 'paused',
        posSec: curIdx >= 0 ? Math.max(0, opts.posSec || 0) : 0,
        durSec: curIdx >= 0 ? Math.max(0, opts.durSec || 0) : 0,
      },
      true,
    );

    this.loading = false;
    this.onUiChange();
  }

  public async sharePoster(lang: 'zh' | 'en'): Promise<void> {
    if (!this.posterDataUrl || !this.shareUrl) return;
    const res = (await hostBridge
      .invoke('system.share', {
        title: this.targetName,
        url: this.shareUrl,
        text: this.copyText,
        imageDataUrl: this.posterDataUrl,
      })
      .catch(() => ({ ok: false }))) as { mode?: string } | undefined;
    if (res?.mode === 'download') {
      this.onToast(lang === 'en' ? 'Poster saved — ready to send to group' : '二维码海报已保存，可直接发到微信群');
    }
  }

  public async copyLink(lang: 'zh' | 'en'): Promise<void> {
    if (!this.copyText) return;
    let copied = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      copied = await navigator.clipboard.writeText(this.copyText).then(() => true, () => false);
    }
    if (!copied && typeof document !== 'undefined') {
      const ta = document.createElement('textarea');
      ta.value = this.copyText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        copied = document.execCommand('copy');
      } catch {}
      ta.remove();
    }
    this.onToast(
      copied
        ? lang === 'en'
          ? 'Sync link copied — paste in group chat'
          : '已复制同屏链接，直接粘贴到微信群即可'
        : this.shareUrl,
    );
  }

  public reportPlayback(state: NativePlaybackState, contextIsRadio: boolean): void {
    if (!this.isActive || contextIsRadio || !state.songId || !this.activeItems.length) return;
    const idx = this.activeItems.findIndex((x) => x.id === state.songId);
    if (idx < 0) return;
    const item = this.activeItems[idx]!;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const curPos = Math.max(0, state.positionSec || 0);
    const curDur = Math.max(0, state.durationSec || 0);
    const curKind =
      state.sourceKind === 'youtube' ? 'youtube' : state.sourceKind === 'mp3' ? 'mp3' : item.vid ? 'youtube' : 'mp3';
    const expectedPos =
      this.lastPushedPlaying && this.lastTimePushAt > 0
        ? this.lastPushedPosSec + Math.max(0, now - this.lastTimePushAt) / 1000
        : this.lastPushedPosSec;
    const seekOrBufferCalibrated =
      state.songId === this.lastPushedSongId &&
      (Math.abs(curPos - expectedPos) > 1.5 || (this.lastPushedDurSec <= 0 && curDur > 0));
    const stateEdge =
      state.songId !== this.lastPushedSongId ||
      state.playing !== this.lastPushedPlaying ||
      curKind !== this.lastPushedSourceKind ||
      Boolean(state.ended) ||
      seekOrBufferCalibrated;
    if (!stateEdge && now - this.lastTimePushAt < 1200) return;
    this.lastTimePushAt = now;
    this.lastPushedSongId = state.songId;
    this.lastPushedPlaying = state.playing;
    this.lastPushedSourceKind = curKind;
    this.lastPushedPosSec = curPos;
    this.lastPushedDurSec = curDur;
    this.host.reportPlayback(
      {
        trackIdx: idx,
        songId: item.id,
        sourceKind: curKind,
        vid: item.vid || '',
        status: state.ended ? 'ended' : state.playing ? 'playing' : 'paused',
        posSec: curPos,
        durSec: curDur,
      },
      stateEdge,
    );
  }

  public renderBannerHtml(lang: 'zh' | 'en'): string {
    if (!this.bannerPlaylistId) return '';
    const msg =
      lang === 'en'
        ? 'Setlist ready · Share for muted group follow-along'
        : '歌单已建好 · 发给小组静音同步跟唱';
    const btn = lang === 'en' ? 'Show QR / Share' : '出示二维码 / 分享';
    return `
      <div class="v2-grp-banner" role="status">
        <span class="v2-grp-banner-txt">${escHtml(msg)}</span>
        <div class="v2-grp-banner-acts">
          <button class="v2-grp-banner-btn" data-act="open-group-sync-banner" data-id="${escHtml(this.bannerPlaylistId)}">${escHtml(btn)}</button>
          <button class="icon-44 v2-grp-banner-x" data-act="dismiss-group-banner" aria-label="Close">✕</button>
        </div>
      </div>
    `;
  }

  public renderModalHtml(lang: 'zh' | 'en'): string {
    if (!this.modalOpen) return '';
    const title = lang === 'en' ? 'Share Playlist to Group' : '分享给小组 · 练唱 / 投屏 / 同屏';
    const sub =
      lang === 'en'
        ? 'Members can loop-practice, open slides, or sync lyrics live on their phones'
        : '组员打开即可循环练唱、当幻灯片投屏，聚会时手机同步看歌词';
    const liveBadge = this.isActive
      ? lang === 'en'
        ? `● Live · ${this.memberCount} joined`
        : `● 同屏中 · ${this.memberCount} 人在线`
      : '';
    const saveTxt = lang === 'en' ? 'Save / Share QR Poster' : '保存 / 发送二维码海报';
    const copyTxt = lang === 'en' ? 'Copy Group Link' : '复制小组分享链接';
    const endTxt = lang === 'en' ? 'End Group Sync' : '结束本次同屏';
    const loadingTxt = lang === 'en' ? 'Preparing room & poster…' : '正在生成同屏房间与海报…';

    return `
      <div class="sp-sheet-backdrop v2-grp-backdrop" data-act="close-group-sync">
        <div class="sp-action-sheet v2-grp-sheet" onclick="event.stopPropagation()">
          <div class="v2-grp-hd">
            <strong class="v2-grp-ttl">${escHtml(title)}</strong>
            <button class="icon-44" data-act="close-group-sync" aria-label="Close">✕</button>
          </div>
          <div class="v2-grp-sub">
            <span>${escHtml(sub)}</span>
            ${liveBadge ? `<span class="v2-grp-live">${escHtml(liveBadge)}</span>` : ''}
          </div>
          <div class="v2-grp-poster-box">
            ${
              this.loading
                ? `<span class="v2-grp-status">${escHtml(loadingTxt)}</span>`
                : this.errorMsg
                  ? `<span class="v2-grp-err">${escHtml(this.errorMsg)}</span>`
                  : `<img src="${escHtml(this.posterDataUrl)}" alt="QR Poster" class="v2-grp-poster-img" />`
            }
          </div>
          <div class="v2-grp-acts">
            <button class="v2-grp-btn v2-grp-btn-pri" data-act="group-sync-share-poster" ${this.posterDataUrl ? '' : 'disabled'}>${escHtml(saveTxt)}</button>
            <button class="v2-grp-btn v2-grp-btn-sec" data-act="group-sync-copy-link" ${this.copyText ? '' : 'disabled'}>${escHtml(copyTxt)}</button>
            ${this.isActive ? `<button class="v2-grp-btn v2-grp-btn-end" data-act="group-sync-end">${escHtml(endTxt)}</button>` : ''}
          </div>
        </div>
      </div>
    `;
  }
}
