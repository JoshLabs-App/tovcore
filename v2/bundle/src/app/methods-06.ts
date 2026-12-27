/** app.ts 拆分：TovCoreSpotifyV2 方法第 6 组（纯搬移，经 app.ts 挂到原型上）。 */
import { type SongView } from '../corpus.ts';
import { cleanImportedMetadata, isYtExtId, parseImportInput, ytExtVid } from '../../../../web/src/lib/ext-tracks.ts';
import type { PlaylistPlanV2 } from '../../../shared/protocol.ts';
import { isLocallyBethelBlocked, submitCommunitySongV2 } from '../cloud-sync.ts';
import { type TvCastTargetV2 } from '../tv-cast.ts';
import { esc } from './helpers.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';

export class AppMethods06 {

  async prefetchImportOembed(this: TovCoreSpotifyV2, raw: string): Promise<void> {
    const parsed = parseImportInput(raw);
    const vidsToLoad: string[] = [];
    for (const it of parsed.items) {
      if (it.kind !== 'yt' || !it.vid) continue;
      if (this.corpus.findSongIdByYoutubeId(it.vid)) continue;
      const known = this.corpus.getSongById(`yt:${it.vid}`);
      if (known && known.title && !known.title.startsWith('yt:')) continue;
      if (!this.importMetaCache.has(it.vid)) {
        this.importMetaCache.set(it.vid, { title: '', artist: '', loading: true });
        vidsToLoad.push(it.vid);
      }
    }
    if (!vidsToLoad.length) return;
    await Promise.all(
      vidsToLoad.map(async (vid) => {
        await this.fetchSingleYoutubeOembed(vid);
        if (this.importModalOpen) {
          this.refreshImportPreviewDom();
        }
      }),
    );
  }

  refreshImportPreviewDom(this: TovCoreSpotifyV2): void {
    const slot = document.querySelector<HTMLElement>('#v2-import-preview-slot');
    if (slot) {
      slot.innerHTML = this.renderImportPreviewHtml(this.importInputText);
      this.bindImportPreviewInputs(slot);
    }
    const singleFields = document.querySelector<HTMLElement>('#v2-import-single-fields');
    if (singleFields) {
      const count = parseImportInput(this.importInputText).items.length;
      singleFields.style.display = count > 1 ? 'none' : 'flex';
    }
  }

  bindImportPreviewInputs(this: TovCoreSpotifyV2, container: HTMLElement): void {
    container.querySelectorAll<HTMLInputElement>('[data-import-item-key]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const key = inp.dataset.importItemKey || '';
        if (key) this.importUserTitles.set(key, inp.value);
      });
    });
  }

  renderImportPreviewHtml(this: TovCoreSpotifyV2, raw: string): string {
    const parsed = parseImportInput(raw);
    if (!parsed.items.length) return '';
    const rowsHtml = parsed.items
      .map((item, idx) => {
        if (item.kind === 'yt' && item.vid) {
          const key = `yt:${item.vid}`;
          const matchedId = this.corpus.findSongIdByYoutubeId(item.vid);
          if (matchedId) {
            const catSong = this.corpus.getSongById(matchedId);
            const scoreBadge =
              catSong?.score != null
                ? ` · ${this.t(`神学 ${catSong.score.toFixed(1)} 分`, `Theology Score ${catSong.score.toFixed(1)}`)}`
                : '';
            return `<div class="v2-imp-preview-row">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <span style="font-size:11.5px;color:#4ADE80;font-weight:700;">✓ ${this.t('曲库已有', 'In Catalog')}${esc(scoreBadge)}</span>
                <span style="font-size:11px;color:var(--text-secondary);">#${idx + 1}</span>
              </div>
              <div style="font-size:13.5px;font-weight:700;">${esc(catSong ? this.songTitle(catSong) : matchedId)} <span style="font-weight:400;color:var(--text-secondary);">· ${esc(catSong ? this.songArtist(catSong) : '')}</span></div>
            </div>`;
          }
          const rawComm = this.corpus.getSongById(key);
          const existingComm = rawComm && rawComm.title && !rawComm.title.startsWith('yt:') ? rawComm : null;
          const meta = this.importMetaCache.get(item.vid);
          const autoTitle =
            this.importUserTitles.get(key) ??
            existingComm?.title ??
            meta?.title ??
            '';
          const autoArtist = existingComm?.artist && existingComm.artist !== '外部曲目' ? existingComm.artist : meta?.artist || '';
          const blocked = isLocallyBethelBlocked(
            [autoTitle, autoArtist, item.url],
            Boolean(this.corpus.index?.bethelPlay),
          );
          return `<div class="v2-imp-preview-row ${blocked ? 'blocked' : ''}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <span style="font-size:11.5px;font-weight:700;color:${blocked ? '#FF6B6B' : '#C4B5FD'};">
                ${
                  blocked
                    ? this.t('已拦截 · Bethel 系受限曲目', 'Blocked · Bethel filter')
                    : existingComm
                      ? this.t('✓ 最新收录已有', '✓ In Newly Added')
                      : meta?.loading
                        ? this.t('YouTube 新歌 · 正在识别标题…', 'YouTube · Detecting title…')
                        : this.t('YouTube 新歌 · 自动入库「最新收录」', 'YouTube · Auto-publish to Newly Added')
                }
              </span>
              <span style="font-size:11px;color:var(--text-secondary);">${esc(item.vid)}</span>
            </div>
            ${
              blocked
                ? `<div style="font-size:12.5px;color:#FF8787;">${esc(autoTitle || item.url)}</div>`
                : `<input type="text" class="field-input" style="min-height:38px;padding:6px 10px;font-size:13px;" data-import-item-key="${esc(key)}" value="${esc(autoTitle)}" placeholder="${esc(this.t(`第 ${idx + 1} 首歌名（留空自动识别）`, `Track #${idx + 1} title (leave blank to auto-detect)`))}" />`
            }
            ${autoArtist && !blocked ? `<div style="font-size:11.5px;color:var(--text-secondary);">${esc(autoArtist)}</div>` : ''}
          </div>`;
        }
        const key = item.id;
        const rawAudioTitle = item.kind === 'audio' ? item.title : '';
        const cleaned = cleanImportedMetadata(rawAudioTitle || '外部音频', '');
        const userTitle = this.importUserTitles.get(key) ?? cleaned.title;
        const blocked = isLocallyBethelBlocked([userTitle, rawAudioTitle, item.url], Boolean(this.corpus.index?.bethelPlay));
        return `<div class="v2-imp-preview-row ${blocked ? 'blocked' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span style="font-size:11.5px;font-weight:700;color:${blocked ? '#FF6B6B' : '#93C5FD'};">${blocked ? this.t('已拦截 · Bethel', 'Blocked · Bethel') : this.t('音频链接 · 自动收录', 'Audio URL · Auto-publish')}</span>
            <span style="font-size:11px;color:var(--text-secondary);">#${idx + 1}</span>
          </div>
          <input type="text" class="field-input" style="min-height:38px;padding:6px 10px;font-size:13px;" data-import-item-key="${esc(key)}" value="${esc(userTitle)}" placeholder="${esc(this.t('歌名', 'Song title'))}" />
        </div>`;
      })
      .join('');
    return `<div style="display:flex;flex-direction:column;gap:6px;">
      <div style="font-size:12px;font-weight:700;color:#C4B5FD;">${this.t(`已识别 ${parsed.items.length} 首曲目（将按顺序生成歌单）`, `Detected ${parsed.items.length} track(s) in order`)}</div>
      <div class="v2-imp-preview-list">${rowsHtml}</div>
    </div>`;
  }

  async submitImportLinks(this: TovCoreSpotifyV2, opts: {
    rawLinks: string;
    playlistChoice?: string;
    playlistName?: string;
    customTitle?: string;
    customArtist?: string;
    mode?: 'add' | 'play' | 'tv';
  }): Promise<{ ok: boolean; added: number; published: number; playlistId?: string }> {
    const raw = opts.rawLinks.trim();
    const plChoice = opts.playlistChoice || '__new__';
    const requestedName = (opts.playlistName || this.importNewPlaylistName || '').trim() || this.defaultGroupPlaylistName();
    const parsed = parseImportInput(raw);
    if (!parsed.items.length) {
      this.importStatusError = true;
      this.importStatus = this.t('未识别到有效的 YouTube 或音频链接', 'No valid YouTube or audio links found');
      this.render();
      return { ok: false, added: 0, published: 0 };
    }

    const allowSingleOverride = parsed.items.length === 1;
    const singleTitle = allowSingleOverride ? (opts.customTitle || '').trim() : '';
    const singleArtist = allowSingleOverride ? (opts.customArtist || '').trim() : '';

    this.importBusy = true;
    this.importInputText = raw;
    this.importStatusError = false;
    this.importStatus = this.t('正在生成小组歌单并同步曲库…', 'Building group setlist & syncing catalog…');
    this.render();

    try {
      const isExistingTarget =
        Boolean(plChoice) && plChoice !== '__new__' && this.store.state.playlists.has(plChoice);
      let targetPlId = isExistingTarget ? plChoice : '';
      const ensureTargetPlaylist = async (): Promise<string> => {
        if (targetPlId && this.store.state.playlists.has(targetPlId)) return targetPlId;
        const created = await this.store.createOrUpdatePlaylist(requestedName, []);
        targetPlId = created.playlist!.playlistId;
        return targetPlId;
      };

      let added = 0;
      let published = 0;
      let blockedCount = 0;
      let lastError = '';

      for (let i = 0; i < parsed.items.length; i++) {
        const item = parsed.items[i]!;
        if (item.kind === 'yt' && item.vid) {
          const matchedId = this.corpus.findSongIdByYoutubeId(item.vid);
          if (matchedId) {
            const plId = await ensureTargetPlaylist();
            await this.store.addSongToPlaylist(plId, matchedId);
            added++;
            continue;
          }
          const songId = `yt:${item.vid}`;
          const perItemTitle = (this.importUserTitles.get(songId) || '').trim();
          let oembedMeta = this.importMetaCache.get(item.vid);
          if (!oembedMeta || oembedMeta.loading) {
            const fetched = await this.fetchSingleYoutubeOembed(item.vid);
            if (fetched) oembedMeta = { ...fetched, loading: false };
          }
          const rawComm = this.corpus.getSongById(songId);
          const existingComm = rawComm && rawComm.title && !rawComm.title.startsWith('yt:') ? rawComm : null;
          const candidateTitle =
            perItemTitle ||
            singleTitle ||
            existingComm?.title ||
            oembedMeta?.title ||
            '';
          const candidateArtist =
            singleArtist ||
            (existingComm?.artist && existingComm.artist !== '外部曲目' ? existingComm.artist : '') ||
            oembedMeta?.artist ||
            '';
          const cleaned = cleanImportedMetadata(candidateTitle, candidateArtist);

          if (
            isLocallyBethelBlocked(
              [candidateTitle, candidateArtist, cleaned.title, cleaned.artist, item.url],
              Boolean(this.corpus.index?.bethelPlay),
            )
          ) {
            blockedCount++;
            lastError = this.t('包含 Bethel 系受限歌曲，已自动拦截', 'Blocked Bethel-circle track');
            continue;
          }

          const pub = await submitCommunitySongV2(
            {
              kind: 'youtube',
              vid: item.vid,
              title: (perItemTitle || singleTitle || cleaned.title) || undefined,
              artist: (singleArtist || cleaned.artist) || undefined,
            },
            this.sessionMgr,
          ).catch(() => ({ ok: false, reason: 'network' } as const));

          if (
            (!pub.ok && pub.reason === 'bethel_blocked') ||
            isLocallyBethelBlocked(
              ['title' in pub ? pub.title : '', 'artist' in pub ? pub.artist : ''],
              Boolean(this.corpus.index?.bethelPlay),
            )
          ) {
            blockedCount++;
            lastError = this.t('包含 Bethel 系受限歌曲，已自动拦截', 'Blocked Bethel-circle track');
            continue;
          }

          const pubTitle = 'title' in pub && pub.title ? cleanImportedMetadata(pub.title, '').title || pub.title : '';
          const pubArtist = 'artist' in pub && pub.artist ? pub.artist : '';
          const finalTitle =
            perItemTitle ||
            singleTitle ||
            pubTitle ||
            cleaned.title ||
            `YouTube 诗歌 (${item.vid.slice(0, 6)})`;
          const finalArtist = singleArtist || pubArtist || cleaned.artist || '';

          const plId = await ensureTargetPlaylist();
          await this.store.addSongToPlaylist(plId, songId, {
            videos: { [songId]: item.vid },
            ext: { [songId]: { t: finalTitle, a: finalArtist, v: item.vid, k: 'yt' } },
          });
          added++;
          if (pub.ok) published++;
        } else if (item.kind === 'audio' && item.url) {
          const perItemTitle = (this.importUserTitles.get(item.id) || '').trim();
          const cleaned = cleanImportedMetadata(
            perItemTitle || singleTitle || item.title || '外部音频',
            singleArtist,
          );
          if (
            isLocallyBethelBlocked(
              [perItemTitle, singleTitle, singleArtist, item.title, item.url, cleaned.title, cleaned.artist],
              Boolean(this.corpus.index?.bethelPlay),
            )
          ) {
            blockedCount++;
            lastError = this.t('包含 Bethel 系受限歌曲，已自动拦截', 'Blocked Bethel-circle track');
            continue;
          }
          const pub = await submitCommunitySongV2(
            {
              kind: 'audio_url',
              url: item.url,
              title: cleaned.title,
              artist: cleaned.artist,
            },
            this.sessionMgr,
          ).catch(() => ({ ok: false, reason: 'network' } as const));
          if (!pub.ok && pub.reason === 'bethel_blocked') {
            blockedCount++;
            lastError = this.t('包含 Bethel 系受限歌曲，已自动拦截', 'Blocked Bethel-circle track');
            continue;
          }
          const songId = ('song_id' in pub && pub.song_id) || item.id;
          const plId = await ensureTargetPlaylist();
          await this.store.addSongToPlaylist(plId, songId, {
            ext: { [songId]: { t: cleaned.title || songId, a: cleaned.artist || '', u: item.url, k: 'audio' } },
          });
          added++;
          if (pub.ok) published++;
        }
      }

      if (added === 0) {
        this.importStatusError = true;
        this.importStatus =
          lastError || this.t('未能导入任何歌曲，请检查链接后重试', 'No tracks imported. Please check your links.');
        return { ok: false, added: 0, published: 0 };
      }

      if (published > 0) void this.refreshCommunitySongs();
      void this.syncWithGateway();

      const pl = targetPlId ? this.store.state.playlists.get(targetPlId) : undefined;
      this.importModalOpen = false;
      this.importInputText = '';
      this.importNewPlaylistName = '';
      this.importUserTitles.clear();
      this.importStatus = '';
      this.importStatusError = false;
      this.setFeedOpen(false, 'unspecified');
      this.setMobileSheet(false);

      if (pl) {
        this.groupLive.showCreatedBanner(pl.playlistId, pl.name);
        this.viewingPlaylistId = pl.playlistId;
        this.viewingContextTitle = pl.name;
        this.viewingContextSongs = pl.songIds
          .map((id) => this.corpus.getSongById(id, pl.plan?.ext))
          .filter((x): x is SongView => Boolean(x));
        this.viewingContextSub = `${this.t('歌单', 'Playlist')} · ${this.viewingContextSongs.length} ${this.t('首歌曲', 'songs')}`;
        this.navigateTo('context');

        if (opts.mode === 'tv' && this.viewingContextSongs.length > 0) {
          this.tvCastTarget = {
            name: pl.name,
            songIds: this.viewingContextSongs.map((x) => x.id),
            plan: pl.plan,
            startIndex: 0,
          };
          this.tvCastDevices = [];
          this.tvCastState = null;
          this.tvCastStatus = '';
          this.tvCastModalOpen = true;
          this.syncNativeSheetBridge();
          if (this.authUserId) {
            this.tvCast.discoverAccountTvs(this.authUserId, (dev) => {
              this.tvCastDevices = [...this.tvCastDevices, dev];
              if (!this.tvCastPin) this.tvCastPin = dev.pin;
              this.render();
            });
          }
        } else if (opts.mode !== 'add' && this.viewingContextSongs.length > 0) {
          const startIdx = isExistingTarget
            ? Math.max(0, this.viewingContextSongs.length - added)
            : 0;
          this.preparePlaylistFeedPlayback(this.viewingContextSongs);
          await this.startContextPlayback(
            this.viewingContextSongs,
            startIdx,
            pl.name,
            false,
            '',
            true,
            false,
            false,
            pl.playlistId,
          );
          this.setFeedOpen(true);
        }
      }

      const blockedSuffix =
        blockedCount > 0
          ? this.t(`（已拦截 ${blockedCount} 首受限曲目）`, ` (${blockedCount} blocked)`)
          : '';
      this.toastText =
        opts.mode === 'add'
          ? published > 0
            ? this.t(
                `已加入歌单（${added} 首，${published} 首新歌已收录）${blockedSuffix}`,
                `Added to playlist (${added} songs, ${published} cataloged)${blockedSuffix}`,
              )
            : this.t(`已加入歌单（共 ${added} 首）${blockedSuffix}`, `Added to playlist (${added} songs)${blockedSuffix}`)
          : published > 0
            ? this.t(
                `已加入歌单并起播（${added} 首，${published} 首新歌已收录）${blockedSuffix}`,
                `Playlist ready & playing (${added} songs, ${published} added to catalog)${blockedSuffix}`,
              )
            : this.t(`已加入歌单并起播（共 ${added} 首）${blockedSuffix}`, `Playlist ready & playing (${added} songs)${blockedSuffix}`);
      return { ok: true, added, published, playlistId: targetPlId };
    } finally {
      this.importBusy = false;
      this.render();
    }
  }

  renderPwaInstallGuideModal(this: TovCoreSpotifyV2): string {
    return `
      <div class="sp-sheet-backdrop" data-act="close-pwa-install">
        <div class="sp-action-sheet" style="max-width:460px;margin:auto;border-radius:18px;padding:18px;gap:12px;" onclick="event.stopPropagation()">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <strong style="font-size:17px;">${this.t('把唱到添加到手机桌面', 'Add TovCore to Home Screen')}</strong>
            <button class="icon-44" data-act="close-pwa-install" aria-label="Close">✕</button>
          </div>
          <p style="font-size:13.5px;color:var(--text-secondary);line-height:1.5;">
            ${this.t('请用 Safari 打开本页并添加到主屏幕，打开后即可全屏使用与安卓版一致的完整功能：', 'Open this page in Safari and add it to your Home Screen for the full-screen app experience:')}
          </p>
          <ol style="padding-left:1.35em;margin:0;display:flex;flex-direction:column;gap:8px;font-size:14px;line-height:1.55;color:var(--text-primary);">
            <li>${this.t('点击屏幕下方（iPad 在右上方）的「分享」图标', 'Tap the Share icon at the bottom (top right on iPad)')} <span style="display:inline-flex;vertical-align:middle;color:var(--primary);"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg></span></li>
            <li>${this.t('向下滑动，点击「添加到主屏幕」', 'Scroll down and tap “Add to Home Screen”')}</li>
            <li>${this.t('点击右上角「添加」，即可从桌面图标一键全屏打开', 'Tap “Add” in the top right to launch from your Home Screen')}</li>
          </ol>
          <div style="display:flex;justify-content:flex-end;margin-top:4px;">
            <button type="button" class="btn-pill primary" style="min-height:42px;padding:0 18px;" data-act="close-pwa-install">${this.t('知道了', 'Got it')}</button>
          </div>
        </div>
      </div>
    `;
  }

  renderImportLinkModal(this: TovCoreSpotifyV2): string {
    const pls = [...this.store.state.playlists.values()].filter((p) => !p.deleted);
    const targetId =
      this.importTargetPlaylistId && this.importTargetPlaylistId !== '__new__' && this.store.state.playlists.has(this.importTargetPlaylistId)
        ? this.importTargetPlaylistId
        : '__new__';
    const targetPl = targetId !== '__new__' ? this.store.state.playlists.get(targetId) : null;
    const defaultPlName = this.importNewPlaylistName || this.defaultGroupPlaylistName();
    const parsedCount = parseImportInput(this.importInputText).items.length;
    const isNewPl = targetId === '__new__';
    const modalTitle = targetPl
      ? this.t(`粘贴链接添加到「${targetPl.name}」`, `Paste Links to "${targetPl.name}"`)
      : this.t('粘贴链接添加到歌单', 'Paste Links to Playlist');

    return `
      <div class="sp-sheet-backdrop" data-act="close-import-modal">
        <div class="sp-action-sheet" style="max-width:480px;margin:auto;border-radius:18px;padding:18px;gap:10px;max-height:90dvh;overflow-y:auto;" onclick="event.stopPropagation()">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <strong style="font-size:17px;">${esc(modalTitle)}</strong>
            <button class="icon-44" data-act="close-import-modal" aria-label="Close">✕</button>
          </div>
          <p style="font-size:12.5px;color:var(--text-secondary);line-height:1.45;">
            ${this.t('一次粘贴一条或多条 YouTube / 音频链接（或整段微信选歌消息），自动识别并加入歌单；曲库未收录的新歌会自动收录到「最新收录」。', 'Paste one or more YouTube / audio URLs (or a chat message) to add them directly to this playlist.')}
          </p>
          <form id="v2-import-form" style="display:flex;flex-direction:column;gap:10px;">
            ${
              pls.length > 0
                ? `<select id="v2-import-pl-select" name="playlistId" class="field-input" style="min-height:40px;">
                     <option value="__new__" ${isNewPl ? 'selected' : ''}>${this.t('新建歌单', 'Create New Playlist')}</option>
                     ${pls.map((pl) => `<option value="${esc(pl.playlistId)}" ${pl.playlistId === targetId ? 'selected' : ''}>${esc(pl.name)} (${pl.songIds.length})</option>`).join('')}
                   </select>`
                : `<input type="hidden" name="playlistId" value="__new__" />`
            }
            <div id="v2-import-new-name-wrap" style="display:${isNewPl ? 'flex' : 'none'};flex-direction:column;gap:4px;">
              <input id="v2-import-pl-name" name="playlistName" class="field-input" style="min-height:40px;" value="${esc(defaultPlName)}" maxlength="60" placeholder="${this.t('歌单名称（如：主日敬拜 / 小组歌单）', 'Playlist name')}" />
            </div>
            <textarea id="v2-import-links" name="links" class="field-input" style="min-height:96px;" placeholder="${this.t('每行粘贴一条 YouTube 或音频链接，或整段粘贴选歌消息…', 'Paste one or more YouTube or audio links…')}" required>${esc(this.importInputText)}</textarea>
            <div id="v2-import-preview-slot">${this.renderImportPreviewHtml(this.importInputText)}</div>
            <div id="v2-import-single-fields" style="display:${parsedCount > 1 ? 'none' : 'flex'};flex-direction:column;gap:8px;">
              <input name="title" class="field-input" style="min-height:40px;" placeholder="${this.t('单首自定义歌名（可选，多首自动分别识别）', 'Optional song title (auto-detected per link)')}" />
              <input name="artist" class="field-input" style="min-height:40px;" placeholder="${this.t('音乐人 / 教会（可选）', 'Artist / Church (optional)')}" />
            </div>
            ${this.importStatus ? `<p role="${this.importStatusError ? 'alert' : 'status'}" data-import-status style="font-size:13px;line-height:1.45;margin:2px 0;${this.importStatusError ? 'color:#ff6b6b;background:rgba(255,107,107,0.12);border:1px solid rgba(255,107,107,0.35);border-radius:10px;padding:8px 11px;font-weight:600;' : 'color:var(--text-secondary);'}">${esc(this.importStatus)}</p>` : ''}
            <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:2px;">
              <button type="button" class="btn-pill" style="min-height:42px;padding:0 14px;" data-act="close-import-modal">${this.t('取消', 'Cancel')}</button>
              <button type="submit" data-import-mode="tv" class="btn-pill" style="min-height:42px;padding:0 14px;" ${this.importBusy ? 'disabled' : ''}>${this.t('加入并投电视', 'Add & Cast to TV')}</button>
              ${
                !isNewPl
                  ? `<button type="submit" data-import-mode="add" class="btn-pill primary" style="min-height:42px;padding:0 16px;" ${this.importBusy ? 'disabled' : ''}>${this.importBusy ? this.t('添加中…', 'Adding…') : this.t('添加到歌单', 'Add to Playlist')}</button>`
                  : `<button type="submit" data-import-mode="play" class="btn-pill primary" style="min-height:42px;padding:0 16px;" ${this.importBusy ? 'disabled' : ''}>${this.importBusy ? this.t('添加中…', 'Adding…') : this.t('加入并播放', 'Add & Play')}</button>`
              }
            </div>
          </form>
        </div>
      </div>
    `;
  }

  openGroupSyncFromAction(this: TovCoreSpotifyV2, act: 'open-group-sync-context' | 'open-group-sync-now' | 'open-group-sync-banner', plId?: string): void {
    if (act === 'open-group-sync-now' && this.groupLive.isActive) {
      this.feedQueueOpen = false;
      this.feedLandSide = 0;
      if (this.groupLive.reopenActiveModal()) return;
    }
    if (act === 'open-group-sync-banner' && plId) {
      const pl = this.store.state.playlists.get(plId);
      if (!pl) return;
      const songs = pl.songIds.map((id) => this.corpus.getSongById(id, pl.plan?.ext)).filter((x): x is SongView => Boolean(x));
      void this.groupLive.openForTarget({
        key: `pl:${pl.playlistId}`,
        name: pl.name,
        songs,
        plan: pl.plan,
        currentSongId: this.nowPlaying?.id,
        sourceKind: this.playback.sourceKind,
        playing: this.playback.playing,
        posSec: this.playback.positionSec,
        durSec: this.playback.durationSec,
        lang: this.uiLang,
      });
      return;
    }
    if (act === 'open-group-sync-context' && this.viewingContextSongs.length > 0) {
      const pl = this.viewingPlaylistId ? this.store.state.playlists.get(this.viewingPlaylistId) : undefined;
      void this.groupLive.openForTarget({
        key: pl ? `pl:${pl.playlistId}` : `ctx:${this.viewingContextTitle}`,
        name: this.viewingContextTitle || this.t('小组歌单', 'Group Setlist'),
        songs: this.viewingContextSongs,
        plan: pl?.plan,
        currentSongId: this.nowPlaying?.id,
        sourceKind: this.playback.sourceKind,
        playing: this.playback.playing,
        posSec: this.playback.positionSec,
        durSec: this.playback.durationSec,
        lang: this.uiLang,
      });
      return;
    }
    if (this.nowPlaying) {
      const qSongs: SongView[] = this.contextQueue.length ? this.contextQueue : [this.nowPlaying];
      const activePlId =
        this.playingPlaylistId ||
        (this.viewingPlaylistId && this.contextTitle === this.viewingContextTitle ? this.viewingPlaylistId : null);
      const pl = activePlId ? this.store.state.playlists.get(activePlId) : undefined;
      this.feedQueueOpen = false;
      this.feedLandSide = 0;
      void this.groupLive.openForTarget({
        key: pl ? `pl:${pl.playlistId}` : `queue:${qSongs.slice(0, 8).map((x) => x.id).join(",")}`,
        name: pl?.name || this.contextTitle || this.t('小组敬拜同屏', 'Group Worship Sync'),
        songs: qSongs,
        plan: pl?.plan,
        currentSongId: this.nowPlaying.id,
        sourceKind: this.playback.sourceKind,
        playing: this.playback.playing,
        posSec: this.playback.positionSec,
        durSec: this.playback.durationSec,
        lang: this.uiLang,
      });
    }
  }

  openTvCastFromAction(this: TovCoreSpotifyV2, act: 'open-tv-cast-context' | 'open-tv-cast-now'): void {
    let target: TvCastTargetV2 | null = null;
    if (act === 'open-tv-cast-context' && this.viewingContextSongs.length > 0) {
      const pl = this.viewingPlaylistId ? this.store.state.playlists.get(this.viewingPlaylistId) : undefined;
      target = {
        name: this.viewingContextTitle || this.t('当前歌单', 'Playlist'),
        songIds: this.viewingContextSongs.map((x) => x.id),
        plan: pl?.plan,
        startIndex: 0,
      };
    } else if (this.nowPlaying) {
      const qSongs: SongView[] = this.contextQueue.length ? this.contextQueue : [this.nowPlaying];
      const idx = Math.max(0, qSongs.findIndex((x) => x.id === this.nowPlaying!.id));
      const pl =
        this.viewingPlaylistId && this.contextTitle === this.viewingContextTitle
          ? this.store.state.playlists.get(this.viewingPlaylistId)
          : undefined;
      const videos: Record<string, string> = { ...(pl?.plan?.videos ?? {}) };
      const ext: NonNullable<PlaylistPlanV2['ext']> = { ...(pl?.plan?.ext ?? {}) };
      for (const x of qSongs) {
        if (x.youtubeId && !videos[x.id]) videos[x.id] = x.youtubeId;
        if (x.isCommunity || isYtExtId(x.id) || x.externalAudioUrl) {
          ext[x.id] = {
            t: x.title,
            a: x.artist,
            ...(x.externalAudioUrl ? { u: x.externalAudioUrl } : {}),
            ...(x.youtubeId ? { v: x.youtubeId } : isYtExtId(x.id) ? { v: ytExtVid(x.id) } : {}),
            ...(x.lyricsText ? { lyr: x.lyricsText } : ext[x.id]?.lyr ? { lyr: ext[x.id]!.lyr } : {}),
            k: x.communityKind === 'upload' ? 'upload' : x.externalAudioUrl ? 'audio' : 'yt',
          };
        }
      }
      target = {
        name: this.contextTitle || this.nowPlaying.title,
        songIds: qSongs.map((x) => x.id),
        plan: { videos, ext },
        startIndex: idx,
      };
    }
    if (!target) return;
    this.feedQueueOpen = false;
    this.feedLandSide = 0;
    this.feedLandStyleOpen = false;
    this.tvCastTarget = target;
    this.tvCastDevices = [];
    this.tvCastState = null;
    this.tvCastStatus = '';
    this.tvCastModalOpen = true;
    this.syncNativeSheetBridge();
    if (this.authUserId) {
      this.tvCast.discoverAccountTvs(this.authUserId, (dev) => {
        this.tvCastDevices = [...this.tvCastDevices, dev];
        if (!this.tvCastPin) this.tvCastPin = dev.pin;
        this.render();
      });
    }
    this.render();
  }

  scheduleStageVerseFade(this: TovCoreSpotifyV2, verseKey: string, forceReset = false): void {
    if (!forceReset && this.stageVerseActiveKey === verseKey) return;
    if (this.stageVerseTimer) {
      clearTimeout(this.stageVerseTimer);
      this.stageVerseTimer = null;
    }
    this.stageVerseActiveKey = verseKey;
    this.stageVerseFaded = false;
    if (!verseKey) return;
    this.stageVerseTimer = setTimeout(() => {
      this.stageVerseTimer = null;
      if (this.stageVerseActiveKey === verseKey) {
        this.stageVerseFaded = true;
        if (typeof document !== 'undefined') {
          document.getElementById('im-tv-verse')?.classList.add('faded');
        }
      }
    }, 8000);
  }

  computeCurrentStageVerse(this: TovCoreSpotifyV2): { ref: string; text: string } | null {
    if (!this.fullVerseOn) return null;
    const d = this.activeDetail;
    if (d) {
      const refs: string[] = [];
      const seen = new Set<string>();
      const pushList = (arr?: string[]) => {
        if (!Array.isArray(arr)) return;
        for (const r of arr) {
          const clean = String(r ?? '').trim();
          if (clean && !seen.has(clean)) {
            seen.add(clean);
            refs.push(clean);
          }
        }
      };
      pushList(d.meta?.bibleText?.refs);
      pushList(d.meta?.scripture);
      pushList(d.eval?.scriptureRefs);

      if (refs.length > 0) {
        let chosenRef = refs[0]!;
        let chosenEntry = this.activeVerses[chosenRef];
        for (const ref of refs) {
          const hit = this.activeVerses[ref];
          if (hit && ((hit.zh && hit.zh.length > 0) || (hit.en && hit.en.length > 0))) {
            chosenRef = ref;
            chosenEntry = hit;
            break;
          }
        }
        const pairs = this.uiLang === 'en'
          ? (chosenEntry?.en?.length ? chosenEntry.en : chosenEntry?.zh)
          : (chosenEntry?.zh?.length ? chosenEntry.zh : chosenEntry?.en);
        const joined = Array.isArray(pairs)
          ? pairs.map((p) => String(p?.[1] ?? '').trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
          : '';
        const maxLen = this.uiLang === 'en' ? 150 : 108;
        const text = joined.length > maxLen ? `${joined.slice(0, maxLen - 1).trimEnd()}…` : joined;
        const suffix = refs.length > 1 ? ` +${refs.length - 1}` : '';
        return { ref: `${chosenEntry?.ref || chosenRef}${suffix}`, text };
      }
    }
    if (this.stageCustomScripture) {
      return { ref: this.t('主题经文', 'Scripture'), text: this.stageCustomScripture };
    }
    return null;
  }

  async enterV2TvStageFromCast(this: TovCoreSpotifyV2): Promise<void> {
    const tgt = this.tvCastTarget;
    this.stageCustomScripture = tgt?.plan?.text?.trim() || '';
    this.tvCastModalOpen = false;
    this.tvCast.close();

    if (tgt && tgt.songIds.length > 0) {
      const songs = tgt.songIds
        .map((id) => this.corpus.getSongById(id, tgt.plan?.ext))
        .filter((x): x is SongView => Boolean(x));
      const startIdx = Math.max(0, Math.min(songs.length - 1, tgt.startIndex ?? 0));
      const desiredId = songs[startIdx]?.id;
      if (songs.length > 0 && (!this.nowPlaying || this.nowPlaying.id !== desiredId || this.contextQueue.length !== songs.length)) {
        this.preparePlaylistFeedPlayback(songs);
        await this.startContextPlayback(songs, startIdx, tgt.name, false, '', true);
      }
    } else if (!this.nowPlaying) {
      await this.launchDouyinFeed(true, false);
    }

    if (this.fullLyricLevel <= 0) this.fullLyricLevel = 3;
    this.fullVerseOn = true;
    this.stageVerseActiveKey = '';
    this.stageVerseFaded = false;
    this.saveFeedPrefs();
    this.setFeedOpen(true, 'unspecified');
    this.feedLandscapeLock = true;
    this.feedLandStyleOpen = false;
    this.feedLandSide = 0;
    if (typeof document !== 'undefined') {
      try {
        void document.documentElement.requestFullscreen?.().catch(() => {});
      } catch {}
    }
    this.render();
    this.syncNativeSheetBridge(undefined, 'landscape');
    setTimeout(() => this.syncNativeSheetBridge(), 160);
  }
}
