// 实现在 v2/shared/family/email-login（全系列共用，正本在寻到仓），此处给网页用。
import { t } from '../scripts/i18n';

export * from '../../../v2/shared/family/email-login/email-login.ts';

/** 本机固定编号：服务端凭它允许同一台设备 2 分钟内再领一次会话 */
export function loginDeviceId(): string {
  try {
    let id = localStorage.getItem('tovcore:login-device');
    if (!id) {
      id = `tovcore-web-${crypto.randomUUID()}`;
      localStorage.setItem('tovcore:login-device', id);
    }
    return id;
  } catch {
    return 'web';
  }
}

export async function sendEmailCode(email: string): Promise<{ pendingId?: string; pick?: number }> {
  const res = await fetch('/api/auth/request-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim().toLowerCase() }),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; pendingId?: string; pick?: number };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || t('登录邮件发送失败，请稍后重试', 'Failed to send the sign-in email. Please try again.'));
  }
  return { pendingId: data.pendingId, pick: data.pick };
}
