/** app.ts 拆分：TovCoreSpotifyV2 方法第 10 组（纯搬移，经 app.ts 挂到原型上）。 */
import { beginEmailLogin, landSession } from './email-login.ts';
import { hostBridge } from '../bridge.ts';
import { parseImportInput } from '../../../../web/src/lib/ext-tracks.ts';
import { submitOriginalSongV2 } from '../cloud-sync.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';

export class AppMethods10 {

  // ==========================================================================
  // 8. EVENT BINDINGS & GESTURES
  // ==========================================================================
  bindEvents(this: TovCoreSpotifyV2, root: HTMLElement): void {
    const plAddInp = root.querySelector<HTMLInputElement>('#pl-add-search-input');
    if (plAddInp) {
      let plComposing = false;
      let plDebounceTimer: ReturnType<typeof setTimeout> | null = null;
      const plId = plAddInp.dataset.pl || '';
      const updatePlSearchInPlace = () => {
        if (plDebounceTimer) {
          clearTimeout(plDebounceTimer);
          plDebounceTimer = null;
        }
        this.playlistAddSearchQuery = plAddInp.value;
        const slot = root.querySelector<HTMLElement>('#pl-add-search-results');
        if (slot && plId) {
          slot.innerHTML = this.renderPlaylistAddSearchResults(plId);
          this.bindActionsIn(slot);
        }
      };
      plAddInp.addEventListener('compositionstart', () => {
        plComposing = true;
      });
      plAddInp.addEventListener('compositionend', () => {
        plComposing = false;
        updatePlSearchInPlace();
      });
      plAddInp.addEventListener('paste', (ev) => {
        const pasted = ev.clipboardData?.getData('text') || '';
        if (pasted && parseImportInput(pasted).items.length > 0 && plId) {
          ev.preventDefault();
          this.playlistAddSearchQuery = '';
          this.openImportModal(plId, pasted);
        }
      });
      plAddInp.addEventListener('input', () => {
        if (plComposing) return;
        if (!plAddInp.value) {
          updatePlSearchInPlace();
          return;
        }
        if (plDebounceTimer) clearTimeout(plDebounceTimer);
        plDebounceTimer = setTimeout(updatePlSearchInPlace, 65);
      });
    }

    const plPickerNewForm = root.querySelector<HTMLFormElement>('#v2-pl-picker-new-form');
    plPickerNewForm?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const sid = plPickerNewForm.dataset.songId || '';
      const rawName = String(new FormData(plPickerNewForm).get('name') || '').trim();
      const idx = [...this.store.state.playlists.values()].filter((p) => !p.deleted).length + 1;
      const name = rawName || this.t(`我的歌单 #${idx}`, `My Playlist #${idx}`);
      const created = await this.store.createOrUpdatePlaylist(name, sid ? [sid] : []);
      if (created.playlist) {
        this.toastText = this.t(`已新建「${created.playlist.name}」并加入`, `Created "${created.playlist.name}" and added`);
        void this.syncWithGateway();
      }
      this.render();
    });

    // Live `< 2ms` Search (both Mobile White Search Box `#mob-search-input` & Desktop `#sp-search-input`)
    for (const sel of ['#mob-search-input', '#sp-search-input']) {
      const inp = root.querySelector<HTMLInputElement>(sel);
      if (!inp) continue;
      let isComposing = false;
      let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
      const updateSearchInPlace = () => {
        if (searchDebounceTimer) {
          clearTimeout(searchDebounceTimer);
          searchDebounceTimer = null;
        }
        if (this.handleSearchQueryOrImport(inp.value)) {
          inp.value = '';
          return;
        }
        this.searchQuery = inp.value;
        if (this.route !== 'search') {
          this.navigateTo('search');
          const stageContent = root.querySelector<HTMLElement>('.sp-content');
          if (stageContent && sel === '#sp-search-input') {
            stageContent.innerHTML = `<div id="sp-toast-slot">${this.renderInlineToastHtml()}</div><div id="sp-search-results-slot" style="display:flex;flex-direction:column;gap:22px;">${this.renderSearchBodyResults()}</div>`;
            this.bindActionsIn(stageContent);
            return;
          }
        }
        const slot = root.querySelector<HTMLElement>('#sp-search-results-slot');
        if (slot) {
          slot.innerHTML = this.renderSearchBodyResults();
          this.bindActionsIn(slot);
        } else {
          const stageContent = root.querySelector<HTMLElement>('.sp-content');
          if (stageContent) {
            stageContent.innerHTML = `<div id="sp-toast-slot">${this.renderInlineToastHtml()}</div><div id="sp-search-results-slot" style="display:flex;flex-direction:column;gap:22px;">${this.renderSearchBodyResults()}</div>`;
            this.bindActionsIn(stageContent);
          }
        }
      };

      inp.addEventListener('compositionstart', () => {
        isComposing = true;
      });
      inp.addEventListener('compositionend', () => {
        isComposing = false;
        updateSearchInPlace();
      });
      inp.addEventListener('focus', () => {
        if (this.route !== 'search' && sel === '#sp-search-input') {
          updateSearchInPlace();
        }
      });
      inp.addEventListener('paste', (ev) => {
        const pasted = ev.clipboardData?.getData('text') || '';
        if (pasted && parseImportInput(pasted).items.length > 0) {
          ev.preventDefault();
          inp.value = '';
          this.handleSearchQueryOrImport(pasted);
        }
      });
      inp.addEventListener('input', () => {
        if (isComposing) return;
        if (!inp.value) {
          updateSearchInPlace();
          return;
        }
        if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(updateSearchInPlace, 65);
      });
    }

    for (const formSel of ['#sp-top-search-form', '#mob-search-form']) {
      root.querySelector<HTMLFormElement>(formSel)?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (this.searchQuery.trim()) {
          await this.store.recordRecentSearch(this.searchQuery);
          this.render();
        }
      });
    }

    // Scrub sliders
    for (const sel of ['#sp-scrub-slider', '#sp-mob-scrub-slider', '#im-feed-slider']) {
      const scrub = root.querySelector<HTMLInputElement>(sel);
      scrub?.addEventListener('change', () => {
        void hostBridge.invoke('player.control', {
          cmd: 'seek',
          positionSec: Number(scrub.value || '0'),
        });
      });
    }

    // Douyin Immersive Feed Gestures (Single-Touch ID + Strict 1-Song-Per-Gesture Latch)
    const stageGesture = root.querySelector<HTMLElement>('#im-stage-gesture');
    if (stageGesture && !stageGesture.dataset.gestureBound) {
      stageGesture.dataset.gestureBound = '1';
      stageGesture.addEventListener(
        'touchstart',
        (e) => {
          if (this.feedTouchId !== null) return;
          const t = e.changedTouches[0];
          if (!t) return;
          this.feedTouchId = t.identifier;
          this.feedTouchX = t.clientX;
          this.feedTouchY = t.clientY;
        },
        { passive: true },
      );
      stageGesture.addEventListener(
        'touchcancel',
        (e) => {
          if (this.feedTouchId === null) return;
          for (let i = 0; i < e.changedTouches.length; i++) {
            if (e.changedTouches[i]?.identifier === this.feedTouchId) {
              this.feedTouchId = null;
              break;
            }
          }
        },
        { passive: true },
      );
      stageGesture.addEventListener(
        'touchend',
        (e) => {
          if (this.feedTouchId === null) return;
          let matched: Touch | undefined;
          for (let i = 0; i < e.changedTouches.length; i++) {
            if (e.changedTouches[i]?.identifier === this.feedTouchId) {
              matched = e.changedTouches[i];
              break;
            }
          }
          if (!matched) return;
          this.feedTouchId = null;

          const dx = matched.clientX - this.feedTouchX;
          const dy = matched.clientY - this.feedTouchY;
          if (Math.abs(dy) > 52 && Math.abs(dy) >= Math.abs(dx)) {
            this.triggerFeedStep(dy < 0 ? 'next' : 'prev');
            return;
          }
          if (Math.abs(dx) > 58 && Math.abs(dx) > Math.abs(dy)) {
            if (this.isFeedLandscapeFullscreen()) {
              if (dx > 0) {
                this.feedLandSide = this.feedLandSide === 2 ? 0 : 1;
              } else {
                this.feedLandSide = this.feedLandSide === 1 ? 0 : 2;
              }
              this.render();
              return;
            }
            if (dx > 0) {
              if (this.contextIsRadio) this.feedDrawerOpen = true;
              else this.feedQueueOpen = true;
              this.syncNativeSheetBridge();
              this.render();
            } else if (this.nowPlaying) {
              this.setFeedOpen(false);
              this.viewingArtistIdx = this.nowPlaying.artistIdx;
              this.navigateTo('artist');
              this.render();
            }
            return;
          }
        },
        { passive: true },
      );
      stageGesture.addEventListener('click', () => {
        const now = Date.now();
        if (now - this.feedLastTapMs < 280) {
          this.feedLastTapMs = 0;
          if (this.feedTapTimer) {
            clearTimeout(this.feedTapTimer);
            this.feedTapTimer = null;
          }
          if (this.nowPlaying) {
            if (!this.store.state.reactions.more.has(this.nowPlaying.id)) {
              void this.store.toggleReaction(this.nowPlaying.id, 'more');
            }
            void this.applyTasteFeedback('BOOST_FEATURE', true);
            if (this.isFeedLandscapeFullscreen()) {
              this.feedDblTapStar = true;
              this.feedDblTapSave = true;
              if (this.feedDblTapTimer1) clearTimeout(this.feedDblTapTimer1);
              if (this.feedDblTapTimer2) clearTimeout(this.feedDblTapTimer2);
              this.render();
              this.feedDblTapTimer1 = setTimeout(() => {
                this.feedDblTapStar = false;
                this.render();
              }, 700);
              this.feedDblTapTimer2 = setTimeout(() => {
                this.feedDblTapSave = false;
                this.render();
              }, 4000);
            }
          }
          return;
        }
        this.feedLastTapMs = now;
        this.feedTapTimer = setTimeout(() => {
          this.feedTapTimer = null;
          if (this.feedLandStyleOpen) {
            this.feedLandStyleOpen = false;
            this.render();
            return;
          }
          if (this.feedLandSide !== 0) {
            this.feedLandSide = 0;
            this.render();
            return;
          }
          this.feedPauseHint = true;
          void hostBridge.invoke('player.control', { cmd: 'toggle' });
          this.render();
          setTimeout(() => {
            this.feedPauseHint = false;
            this.render();
          }, 550);
        }, 250);
      });
      stageGesture.addEventListener(
        'wheel',
        (e) => {
          this.handleFeedWheel(e.deltaY);
        },
        { passive: true },
      );
    }

    // Mobile MiniPlayer Horizontal Swipe (`dx > 48px`, single-touch latched)
    const mini = root.querySelector<HTMLElement>('#sp-mobile-mini');
    mini?.addEventListener(
      'touchstart',
      (e) => {
        if (this.miniTouchId !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        this.miniTouchId = t.identifier;
        this.touchStartX = t.clientX;
      },
      { passive: true },
    );
    mini?.addEventListener(
      'touchcancel',
      () => {
        this.miniTouchId = null;
      },
      { passive: true },
    );
    mini?.addEventListener(
      'touchend',
      (e) => {
        if (this.miniTouchId === null) return;
        let matched: Touch | undefined;
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i]?.identifier === this.miniTouchId) {
            matched = e.changedTouches[i];
            break;
          }
        }
        if (!matched) return;
        this.miniTouchId = null;
        const dx = matched.clientX - this.touchStartX;
        if (Math.abs(dx) > 48) {
          this.triggerFeedStep(dx < 0 ? 'next' : 'prev');
        }
      },
      { passive: true },
    );

    // Mobile Fullscreen Player Vertical Swipe-Down to Dismiss (`dy > 76px`) + Sticky Header Scroll
    const fullSheet = root.querySelector<HTMLElement>('#sp-mobile-sheet');
    fullSheet?.addEventListener(
      'scroll',
      () => {
        const sticky = fullSheet.querySelector<HTMLElement>('#sp-np-sticky-hdr');
        const scrolledDown = fullSheet.scrollTop > 260;
        sticky?.classList.toggle('visible', scrolledDown);
        if (this.hasNativeYoutubeHost() && this.playback.sourceKind === 'youtube') {
          this.syncNativeSheetBridge();
        }
      },
      { passive: true },
    );
    fullSheet?.addEventListener(
      'touchstart',
      (e) => {
        this.sheetTouchStartY = e.changedTouches[0]?.clientY ?? 0;
      },
      { passive: true },
    );
    fullSheet?.addEventListener(
      'touchend',
      (e) => {
        const dy = (e.changedTouches[0]?.clientY ?? 0) - this.sheetTouchStartY;
        if (dy > 76 && fullSheet.scrollTop <= 12) {
          this.setMobileSheet(false);
          this.render();
        }
      },
      { passive: true },
    );

    // Production Cloudflare D1 Auth, Originals, Import & TV Cast forms
    const otpReq = root.querySelector<HTMLFormElement>('#otp-request-form');
    otpReq?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const email = String(new FormData(otpReq).get('email') || '').trim();
      const r = await this.sessionMgr.requestEmailOtp(email, hostBridge.isNativeShell);
      if (r.ok) {
        const hasLink = Boolean(r.pendingId) && typeof r.pick === 'number' && r.pick > 0;
        this.pendingOtpEmail = email;
        this.devCodeHint = '';
        this.linkOnly = hasLink;
        this.linkPick = 0;
        this.linkGone = false;
        if (hasLink) beginEmailLogin(this, { pendingId: r.pendingId!, pick: r.pick!, email });
        this.toastText = this.t('登录邮件已发送，请查收', 'Sign-in email sent');
      } else {
        this.toastText = r.error || this.t('发送失败', 'Failed to send code');
      }
      this.render();
    });

    const otpVer = root.querySelector<HTMLFormElement>('#otp-verify-form');
    otpVer?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const code = String(new FormData(otpVer).get('code') || '').trim();
      const r = await this.sessionMgr.verifyEmailOtp(this.pendingOtpEmail, code);
      if (r.ok && r.session) {
        await landSession(this, r.session);
        return;
      } else {
        this.toastText = r.error || this.t('验证失败', 'Verification failed');
      }
      this.render();
    });

    const impForm = root.querySelector<HTMLFormElement>('#v2-import-form');
    if (impForm) {
      const linksTa = impForm.querySelector<HTMLTextAreaElement>('#v2-import-links');
      const plSelect = impForm.querySelector<HTMLSelectElement>('#v2-import-pl-select');
      const plNameWrap = impForm.querySelector<HTMLElement>('#v2-import-new-name-wrap');
      const plNameInput = impForm.querySelector<HTMLInputElement>('#v2-import-pl-name');
      const previewSlot = impForm.querySelector<HTMLElement>('#v2-import-preview-slot');
      if (previewSlot) this.bindImportPreviewInputs(previewSlot);

      plSelect?.addEventListener('change', () => {
        this.importTargetPlaylistId = plSelect.value;
        const isNew = plSelect.value === '__new__';
        if (plNameWrap) plNameWrap.style.display = isNew ? 'flex' : 'none';
      });
      plNameInput?.addEventListener('input', () => {
        this.importNewPlaylistName = plNameInput.value;
      });
      linksTa?.addEventListener('input', () => {
        this.importInputText = linksTa.value;
        this.refreshImportPreviewDom();
        void this.prefetchImportOembed(this.importInputText);
      });
      impForm.querySelectorAll<HTMLButtonElement>('button[data-import-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const m = btn.dataset.importMode;
          this.importSubmitMode = m === 'tv' ? 'tv' : m === 'add' ? 'add' : 'play';
        });
      });

      impForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (this.importBusy) return;
        const submitter = (ev as SubmitEvent).submitter as HTMLElement | null;
        const sm = submitter?.dataset?.importMode;
        const mode: 'add' | 'play' | 'tv' =
          sm === 'tv' ? 'tv' : sm === 'add' ? 'add' : sm === 'play' ? 'play' : this.importSubmitMode;
        const fd = new FormData(impForm);
        await this.submitImportLinks({
          rawLinks: String(fd.get('links') || ''),
          playlistChoice: String(fd.get('playlistId') || '__new__'),
          playlistName: String(fd.get('playlistName') || ''),
          customTitle: String(fd.get('title') || ''),
          customArtist: String(fd.get('artist') || ''),
          mode,
        });
      });
    }

    const castForm = root.querySelector<HTMLFormElement>('#v2-tv-cast-form');
    castForm?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const pin = String(new FormData(castForm).get('pin') || '').trim();
      if (!this.tvCastTarget) return;
      this.tvCastPin = pin;
      this.tvCastStatus = this.t(`正在连接电视 ${pin}…`, `Connecting to TV ${pin}…`);
      this.render();
      try { localStorage.setItem('tovcore:rmpin', pin); } catch {}
      const r = await this.tvCast.castToPin(pin, this.tvCastTarget, (st) => {
        this.tvCastState = st;
        this.render();
      });
      this.tvCastStatus = r.ok
        ? this.t(`已投放到电视 ${pin}，可在下方遥控播放`, `Cast to TV ${pin}`)
        : r.error || this.t('投放失败', 'Cast failed');
      this.render();
    });

    const origForm = root.querySelector<HTMLFormElement>('#original-submit-form');
    origForm?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!this.sessionMgr.current) {
        this.toastText = this.t('请先在上方登录邮箱账号', 'Please sign in first');
        this.render();
        return;
      }
      const fd = new FormData(origForm);
      const data = await submitOriginalSongV2(
        {
          title: String(fd.get('title') || ''),
          credits: String(fd.get('credits') || ''),
          lang: this.uiLang,
          lyrics: String(fd.get('lyrics') || ''),
          requestId: this.origRequestId,
        },
        this.sessionMgr,
      );
      if (data.ok) {
        this.toastText = this.t(`作品已提交（${data.code}）`, `Submitted (${data.code})`);
        this.origRequestId = `req_${Date.now().toString(36)}`;
      } else {
        this.toastText = data.error || '保存失败';
      }
      this.render();
    });

    this.bindActionsIn(root);
  }

  bindActionsIn(this: TovCoreSpotifyV2, container: HTMLElement): void {
    container.querySelectorAll<HTMLElement>('[data-act]').forEach((el) => {
      if (el.dataset.actBound) return;
      el.dataset.actBound = '1';
      el.addEventListener('click', async (ev) => {
        const act = el.dataset.act;
        ev.stopPropagation();

        const miss = { v: false };
        {
          const p = this.bindActs1(act, el, ev, container, miss);
          if (!miss.v) { await p; return; }
          miss.v = false;
        }
        {
          const p = this.bindActs2(act, el, ev, container, miss);
          if (!miss.v) { await p; return; }
          miss.v = false;
        }
        {
          const p = this.bindActs3(act, el, ev, container, miss);
          if (!miss.v) { await p; return; }
          miss.v = false;
        }
      });
    });
  }
}
