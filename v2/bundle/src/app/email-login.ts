/**
 * 唱到 App：等邮件确认登录（页面级，换页、重绘、重载、App 被收掉都接着等）+ 安卓借「寻到」登录。
 * 等待逻辑是全系列共用的 shared/family/email-login，这里只接唱到的会话与账号界面。
 */
import { createEmailLoginWait } from '../../../shared/family/email-login/email-login.ts';
import type { TovCoreSpotifyV2 } from '../app.ts';
import type { CloudSessionV2 } from '../cloud-sync.ts';

const wait = createEmailLoginWait('tov_v2_pending_email_login');

export function beginEmailLogin(app: TovCoreSpotifyV2, p: { pendingId: string; pick: number; email: string }): void {
  wait.save(p);
  resumeEmailLogin(app);
}

/** 发信后与启动时都走这里：本机有还没过期的等待，就把配对数字摆回去并接着等 */
export function resumeEmailLogin(app: TovCoreSpotifyV2): void {
  if (app.authUserId) wait.clear();
  const p = wait.pending();
  if (!p) return;
  app.pendingOtpEmail = p.email;
  app.linkPick = p.pick;
  app.linkOnly = true;
  app.linkGone = false;
  wait.watch<CloudSessionV2>({
    poll: async (id) => {
      const r = await app.sessionMgr.checkEmailLink(id);
      return r.state === 'ok' ? { status: 'ok', session: r.session! } : { status: r.state };
    },
    onSession: (s) => void landSession(app, s),
    onExpired: () => {
      app.linkGone = true;
      app.render();
    },
  });
}

/** 领到会话后的唯一落地处：邮件确认、验证码、寻到借登录都走这里 */
export async function landSession(app: TovCoreSpotifyV2, s: CloudSessionV2): Promise<void> {
  wait.clear();
  app.pendingOtpEmail = '';
  app.linkPick = 0;
  app.linkGone = false;
  app.linkOnly = false;
  app.devCodeHint = '';
  await app.store.mountScope(s.userId);
  await app.syncWithGateway();
  app.toastText = app.t('登录成功，收藏与歌单已同步', 'Signed in & synced');
  app.render();
}

/** 寻到交回来的一次性票据 → 换成唱到会话 */
export async function signInWithTicket(app: TovCoreSpotifyV2, ticket: string): Promise<void> {
  const s = await app.sessionMgr.exchangePassportSso({ ticket, platform: 'tovcore-v2-handoff' });
  if (s) await landSession(app, s);
}
