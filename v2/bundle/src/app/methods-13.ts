/** app.ts 拆分：TovCoreSpotifyV2 方法第 13 组（纯搬移，经 app.ts 挂到原型上）。 */
import { hostBridge } from '../bridge.ts';
import { patchToastSlots } from './dom-patch.ts';
import { buildMcpClientConfigJson, createMcpToken, decideMcpProposal, fetchMcpTokens, revokeMcpToken } from '../mcp-inbox.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';
import { releaseLabel } from '../release-info.ts';

export class AppMethods13 {

  /** bindActionsIn 的 data-act 分派（第 3 段）；未命中时置 miss.v = true。 */
  async bindActs3(this: TovCoreSpotifyV2, act: string | undefined, el: HTMLElement, ev: MouseEvent, container: HTMLElement, miss: { v: boolean }): Promise<void> {
        switch (act) {

          case 'sync-now':
            await this.syncWithGateway();
            this.toastText = this.t('云同步已完成', 'Cloud sync complete');
            this.render();
            break;

          case 'new-shelf-filter':
            this.newShelfRatedOnly = el.dataset.mode === 'rated';
            this.render();
            break;

          case 'open-import-modal':
            this.openImportModal(el.dataset.id || '__new__');
            break;

          case 'close-import-modal':
            this.importModalOpen = false;
            this.syncNativeSheetBridge();
            this.render();
            break;

          case 'close-pwa-install':
            this.pwaInstallGuideOpen = false;
            this.render();
            break;

          case 'open-tv-cast-context':
          case 'open-tv-cast-now':
            this.openTvCastFromAction(act);
            break;

          case 'open-group-sync-context':
          case 'open-group-sync-now':
          case 'open-group-sync-banner':
            this.openGroupSyncFromAction(act, el.dataset.id);
            break;

          case 'dismiss-group-banner':
            this.groupLive.dismissBanner();
            break;

          case 'close-group-sync':
            this.groupLive.closeModal();
            break;

          case 'group-sync-share-poster':
            void this.groupLive.sharePoster(this.uiLang);
            break;

          case 'group-sync-copy-link':
            void this.groupLive.copyLink(this.uiLang);
            break;

          case 'group-sync-end':
            this.groupLive.endSession(this.uiLang);
            break;

          case 'tv-cast-device': {
            const pin = el.dataset.pin || '';
            if (!pin || !this.tvCastTarget) break;
            this.tvCastPin = pin;
            this.tvCastStatus = this.t(`正在连接电视 ${pin}…`, `Connecting to TV ${pin}…`);
            this.render();
            const r = await this.tvCast.castToPin(pin, this.tvCastTarget, (st) => {
              this.tvCastState = st;
              this.render();
            }, false);
            this.tvCastStatus = r.ok ? this.t(`已投放到电视 ${pin}`, `Cast to TV ${pin}`) : r.error || '';
            this.render();
            break;
          }

          case 'tv-cast-cmd': {
            const cmd = el.dataset.cmd as 'prev' | 'toggle' | 'next' | 'cc' | 'lyrics';
            if (cmd) this.tvCast.sendCommand(cmd);
            break;
          }

          case 'close-tv-cast':
            this.tvCastModalOpen = false;
            this.tvCast.close();
            this.syncNativeSheetBridge();
            this.render();
            break;

          case 'logout':
            await this.clearSignedInSession(true);
            this.toastText = this.t('已退出登录，本机账号数据已清空', 'Signed out & local account cleared');
            this.render();
            break;

          case 'delete-account':
            if (this.sessionMgr.current) {
              const res = await this.sessionMgr.deleteAccountRemote();
              if (res.ok) {
                await this.clearSignedInSession(true);
                this.toastText = this.t('账号已删除', 'Account deleted');
              } else {
                this.toastText = res.error || this.t('删除失败', 'Delete failed');
              }
              this.render();
            }
            break;

          case 'check-update':
            this.checkingUpdate = true;
            this.render();
            try {
              const res = (await hostBridge.invoke('app.checkUpdate', { manual: true })) as {
                hasUpdate?: boolean;
                currentVersion?: string;
                latestVersion?: string;
                message?: string;
              };
              if (res?.currentVersion) this.shellVersion = res.currentVersion;
              this.toastText =
                res?.message ||
                (res?.hasUpdate
                  ? this.t(`发现新版本 v${res.latestVersion}`, `Update v${res.latestVersion} available`)
                  : this.t(`当前已是最新版本（${releaseLabel() ?? '本机开发'}）`, `Up to date (${releaseLabel() ?? 'local dev'})`));
            } catch (err) {
              this.toastText = err instanceof Error ? err.message : this.t('检查更新失败', 'Update check failed');
            } finally {
              this.checkingUpdate = false;
              this.render();
            }
            break;

          case 'mcp-copy-config': {
            const cfg = buildMcpClientConfigJson();
            try {
              await navigator.clipboard.writeText(cfg);
              this.toastText = this.t('已复制 唱到 MCP 配置 JSON', 'Copied TovCore MCP JSON');
            } catch {
              this.toastText = this.t('端点：https://tovcore.com/api/mcp', 'Endpoint: https://tovcore.com/api/mcp');
            }
            patchToastSlots(this);
            break;
          }

          case 'mcp-refresh-inbox':
            await this.refreshMcpInbox();
            this.toastText = this.t(
              this.mcpProposals.length > 0 ? `有 ${this.mcpProposals.length} 条待确认提案` : '暂无新的 MCP 歌单提案',
              this.mcpProposals.length > 0 ? `${this.mcpProposals.length} pending proposal(s)` : 'No pending MCP proposals',
            );
            this.render();
            break;

          case 'mcp-create-token': {
            if (!this.authToken) break;
            const created = await createMcpToken(this.authToken, 'Claude / Cursor');
            if (created.ok && created.token) {
              this.latestMcpToken = created.token;
              this.mcpTokens = await fetchMcpTokens(this.authToken);
              this.toastText = this.t('已生成个人 AI 密钥（明文仅展示一次）', 'Personal AI token created');
            } else {
              this.toastText = this.t('生成密钥失败，请稍后重试', 'Failed to create token');
            }
            this.render();
            break;
          }

          case 'mcp-copy-authed-config': {
            if (!this.latestMcpToken) break;
            const cfg = buildMcpClientConfigJson(this.latestMcpToken);
            try {
              await navigator.clipboard.writeText(cfg);
              this.toastText = this.t('已复制含个人密钥的 MCP 配置 JSON', 'Copied MCP JSON with personal token');
            } catch {
              this.toastText = this.latestMcpToken;
            }
            patchToastSlots(this);
            break;
          }

          case 'mcp-revoke-token': {
            const tid = el.dataset.id || '';
            if (!this.authToken || !tid) break;
            const ok = await revokeMcpToken(this.authToken, tid);
            if (ok) {
              this.mcpTokens = this.mcpTokens.filter((t) => t.tokenId !== tid);
              this.toastText = this.t('已吊销该 AI 密钥', 'Token revoked');
            }
            this.render();
            break;
          }

          case 'mcp-confirm-proposal': {
            const pid = el.dataset.id || '';
            const target = this.mcpProposals.find((p) => p.proposalId === pid);
            if (!target) break;
            if (!target.fromUrl && this.authToken) {
              await decideMcpProposal(this.authToken, pid, 'confirm');
            }
            await this.store.createOrUpdatePlaylist(target.title, target.songIds);
            if (target.kind === 'live_queue') {
              const queueSongs = target.songIds
                .map((sid) => this.corpus.getSongById(sid))
                .filter((s): s is NonNullable<typeof s> => Boolean(s));
              if (queueSongs.length > 0) {
                void this.startContextPlayback(queueSongs, 0, target.title, false, 'mcp-live', true);
              }
            }
            this.mcpProposals = this.mcpProposals.filter((p) => p.proposalId !== pid);
            this.toastText =
              target.kind === 'live_queue'
                ? this.t(`已确认并载入现场队列「${target.title}」`, `Loaded live queue "${target.title}"`)
                : this.t(`已确认并保存歌单「${target.title}」`, `Saved playlist "${target.title}"`);
            if (this.authToken) void this.syncWithGateway();
            this.render();
            break;
          }

          case 'mcp-reject-proposal': {
            const pid = el.dataset.id || '';
            const target = this.mcpProposals.find((p) => p.proposalId === pid);
            if (!target) break;
            if (!target.fromUrl && this.authToken) {
              await decideMcpProposal(this.authToken, pid, 'reject');
            }
            this.mcpProposals = this.mcpProposals.filter((p) => p.proposalId !== pid);
            this.toastText = this.t('已忽略该提案', 'Proposal dismissed');
            this.render();
            break;
          }
          default:
            miss.v = true;
        }
  }
}
