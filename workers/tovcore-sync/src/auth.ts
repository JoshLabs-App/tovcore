import { purgeAccount } from './account-delete.ts';
import { signAccessJwt, verifyActiveSession } from './jwt.ts';
import { confirmLink, createEmailLink, describeDevice, linkInfo, pollLink } from './email-link-login.ts';
import { renderEmailLinkConfirmPage } from './email-link-confirm-page.ts';
import {
  generateShortNumericCode,
  jsonResponse,
  randomHex,
  sha256Hex,
  type ActiveSessionAuth,
  type SyncEnv,
} from './types.ts';

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_COOLDOWN_MS = 40 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const SESSION_TTL_MS = 90 * 24 * 3600 * 1000; // 90 days
const TV_LOGIN_TTL_MS = 10 * 60 * 1000;

function normalizeEmail(raw: unknown): string {
  return String(raw || '').trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function generateOtpCode(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String((buf[0] ?? 0) % 1_000_000).padStart(6, '0');
}

async function allocateUniquePublicId(env: SyncEnv): Promise<string> {
  for (let i = 0; i < 8; i++) {
    const code = generateShortNumericCode(6);
    const exists = await env.DB.prepare('SELECT 1 AS x FROM tovcore_users WHERE public_id = ? LIMIT 1')
      .bind(code)
      .first<{ x: number }>();
    if (!exists) return code;
  }
  return generateShortNumericCode(8);
}

async function sendOtpEmail(env: SyncEnv, email: string, code: string, confirmUrl = ''): Promise<{ sent: boolean; devCode?: string }> {
  if (!env.RESEND_API_KEY) {
    if (env.DEV_MODE === '1') return { sent: true, devCode: code };
    throw new Error('EMAIL_NOT_CONFIGURED');
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.FROM_EMAIL || 'TovCore <hello@tovcore.com>',
      to: [email],
      subject: '唱到（TovCore）登录确认',
      html: `
        <div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;max-width:440px;margin:24px auto;padding:24px;border:1px solid #d6deea;border-radius:14px;background:#f8fafc;color:#111827;">
          <h2 style="margin:0 0 12px;font-size:18px;">唱到 - 基督教诗歌 · 账号登录验证</h2>
          ${confirmUrl ? `<p style="margin:0 0 16px;color:#475569;font-size:14px;">点下面的按钮，再点和登录屏幕上一样的数字，原来的窗口会自动登进（10 分钟内有效）。</p>
          <a href="${confirmUrl}" style="display:block;text-align:center;padding:14px 18px;background:#1F5EFF;color:#ffffff;border-radius:10px;font-size:17px;font-weight:700;text-decoration:none;">确认登录</a>
          <p style="margin:16px 0 8px;color:#475569;font-size:14px;">或者在唱到（TovCore）里输入验证码：</p>` : `<p style="margin:0 0 16px;color:#475569;font-size:14px;">请在唱到（TovCore）网页或 App 中输入以下 6 位数字验证码完成登录（10 分钟内有效）：</p>`}
          <div style="font-size:32px;font-weight:700;letter-spacing:6px;padding:14px 18px;background:#ffffff;border-radius:10px;text-align:center;color:#0f172a;border:1px solid #cbd5e1;">${code}</div>
          <p style="margin:16px 0 0;color:#64748b;font-size:12px;">若非本人操作，可忽略此邮件。</p>
        </div>
      `,
    }),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 180);
    throw new Error(`RESEND_FAILED:${res.status}:${detail}`);
  }
  return { sent: true };
}

interface UserRecord {
  user_id: string;
  email: string | null;
  display_name: string | null;
  public_id: string | null;
  is_admin: number;
  status: string;
}

async function findOrCreateUser(
  env: SyncEnv,
  input: { email?: string | null; appleSub?: string | null; displayName?: string | null },
  nowIso: string,
): Promise<UserRecord> {
  const email = input.email ? normalizeEmail(input.email) : null;
  const appleSub = input.appleSub ? String(input.appleSub).trim() : null;

  let user: UserRecord | null = null;
  if (appleSub) {
    user = await env.DB.prepare(
      'SELECT user_id, email, display_name, public_id, is_admin, status FROM tovcore_users WHERE apple_sub = ? LIMIT 1',
    )
      .bind(appleSub)
      .first<UserRecord>();
  }
  if (!user && email) {
    user = await env.DB.prepare(
      'SELECT user_id, email, display_name, public_id, is_admin, status FROM tovcore_users WHERE lower(email) = ? LIMIT 1',
    )
      .bind(email)
      .first<UserRecord>();
  }

  if (user) {
    if (user.status !== 'active') throw new Error('ACCOUNT_DELETING');
    const pubId = user.public_id || (await allocateUniquePublicId(env));
    await env.DB.prepare(
      `UPDATE tovcore_users
          SET last_seen_at = ?,
              public_id = COALESCE(public_id, ?),
              apple_sub = COALESCE(apple_sub, ?)
        WHERE user_id = ?`,
    )
      .bind(nowIso, pubId, appleSub, user.user_id)
      .run();
    return { ...user, public_id: pubId };
  }

  const userId = crypto.randomUUID().toLowerCase();
  const publicId = await allocateUniquePublicId(env);
  const displayName =
    (input.displayName || '').trim().slice(0, 40) ||
    (email ? (email.split('@')[0] || '弟兄姊妹').slice(0, 40) : '弟兄姊妹');

  await env.DB.prepare(
    `INSERT INTO tovcore_users
      (user_id, email, apple_sub, display_name, public_id, is_admin, status, server_seq, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, 0, 'active', 0, ?, ?)`,
  )
    .bind(userId, email, appleSub, displayName, publicId, nowIso, nowIso)
    .run();

  return { user_id: userId, email, display_name: displayName, public_id: publicId, is_admin: 0, status: 'active' };
}

async function issueSession(
  env: SyncEnv,
  user: UserRecord,
  meta: { deviceId?: string; deviceName?: string; platform?: string; isTv?: boolean },
  nowMs = Date.now(),
) {
  const sessionId = crypto.randomUUID().toLowerCase();
  const refreshToken = randomHex(32);
  const refreshHash = await sha256Hex(refreshToken);
  const expiresAt = nowMs + SESSION_TTL_MS;
  const deviceId = String(meta.deviceId || 'web').slice(0, 80);
  const deviceName = String(meta.deviceName || 'Browser').slice(0, 80);
  const platform = String(meta.platform || 'web').slice(0, 24);
  const isTv = meta.isTv ? 1 : 0;

  await env.DB.prepare(
    `INSERT INTO tovcore_sessions
      (session_id, refresh_token_hash, user_id, email, device_id, device_name, platform, is_tv, created_at, last_seen_at, expires_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  )
    .bind(sessionId, refreshHash, user.user_id, user.email || '', deviceId, deviceName, platform, isTv, nowMs, nowMs, expiresAt)
    .run();

  const jwt = await signAccessJwt(
    { userId: user.user_id, sessionId, email: user.email || '', isTv: Boolean(meta.isTv) },
    env,
    Math.floor(nowMs / 1000),
  );

  return {
    access_token: jwt.token,
    refresh_token: refreshToken,
    expires_at: jwt.expiresAt,
    user: {
      id: user.user_id,
      email: user.email || '',
      display_name: user.display_name || (user.email ? user.email.split('@')[0] : '弟兄姊妹'),
      public_id: user.public_id,
      is_admin: user.is_admin === 1 && !meta.isTv,
      user_metadata: {
        full_name: user.display_name || '',
        name: user.display_name || '',
      },
    },
  };
}

async function callPassport(env: SyncEnv, path: string, init: RequestInit = {}): Promise<Response | null> {
  if (!env.ASKBIBLE_SYNC && !env.PASSPORT_ORIGIN) return null;
  const base = (env.PASSPORT_ORIGIN || 'https://sync.askbible.me').replace(/\/+$/, '');
  const req = new Request(`${base}${path}`, init);
  if (env.ASKBIBLE_SYNC && typeof env.ASKBIBLE_SYNC.fetch === 'function') {
    return env.ASKBIBLE_SYNC.fetch(req);
  }
  return fetch(req);
}

export async function handleAuthRoute(request: Request, env: SyncEnv, subPath: string): Promise<Response> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (subPath === '/sso-exchange' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const ticket = String(body.ticket || body.ssoTicket || '').trim();
    const rawPassportToken = String(body.passportToken || '').trim();
    let verifiedEmail = '';
    let verifiedName = '';
    let activePassportToken = rawPassportToken;

    if (ticket) {
      const pRes = await callPassport(env, '/v1/auth/sso/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          ticket,
          deviceId: String(body.deviceId || 'tovcore-web'),
          deviceName: String(body.deviceName || 'TovCore'),
          platform: String(body.platform || 'web'),
        }),
      }).catch(() => null);
      if (!pRes || !pRes.ok) {
        return jsonResponse({ error: '免登票据已过期或已使用', code: 'invalid_sso_ticket' }, 401);
      }
      const pData = (await pRes.json().catch(() => ({}))) as {
        ok?: boolean;
        sessionToken?: string;
        user?: { email?: string; name?: string };
      };
      if (!pData.ok || !pData.user?.email) {
        return jsonResponse({ error: '免登票据无效', code: 'invalid_sso_ticket' }, 401);
      }
      verifiedEmail = normalizeEmail(pData.user.email);
      verifiedName = String(pData.user.name || '').trim();
      if (pData.sessionToken) activePassportToken = pData.sessionToken;
    } else if (rawPassportToken) {
      const pRes = await callPassport(env, '/v1/auth/session', {
        method: 'GET',
        headers: { Authorization: `Bearer ${rawPassportToken}`, Accept: 'application/json' },
      }).catch(() => null);
      if (!pRes || !pRes.ok) {
        return jsonResponse({ error: '通行证会话已失效', code: 'unauthorized' }, 401);
      }
      const pData = (await pRes.json().catch(() => ({}))) as {
        ok?: boolean;
        user?: { email?: string; name?: string };
      };
      if (!pData.ok || !pData.user?.email) {
        return jsonResponse({ error: '通行证会话无效', code: 'unauthorized' }, 401);
      }
      verifiedEmail = normalizeEmail(pData.user.email);
      verifiedName = String(pData.user.name || '').trim();
    } else {
      return jsonResponse({ error: '缺少通行证票据', code: 'missing_sso' }, 400);
    }

    try {
      const user = await findOrCreateUser(env, { email: verifiedEmail, displayName: verifiedName || undefined }, nowIso);
      const session = await issueSession(
        env,
        user,
        {
          deviceId: String(body.deviceId || 'web'),
          deviceName: String(body.deviceName || 'Browser'),
          platform: String(body.platform || 'web-sso'),
        },
        nowMs,
      );
      return jsonResponse({
        ok: true,
        ...session,
        ...(activePassportToken ? { passport_token: activePassportToken } : {}),
      });
    } catch (err) {
      if ((err as Error).message === 'ACCOUNT_DELETING') {
        return jsonResponse({ error: '该账号正在删除中，暂无法登录' }, 403);
      }
      return jsonResponse({ error: (err as Error).message }, 500);
    }
  }

  if (subPath === '/request-code' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const email = normalizeEmail(body.email);
    if (!isValidEmail(email)) return jsonResponse({ error: '邮箱格式不正确' }, 400);

    // 生产环境已接入 askbible-sync 通行证时，统一由通行证发送确认邮件（点确认即自动种下 .askbible.me 共享 Cookie）
    const pSend = await callPassport(env, '/v1/auth/otp/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': request.headers.get('User-Agent') || '',
      },
      body: JSON.stringify({ email, app: 'tovcore', link: true, back: body.back === true, locale: 'zh-CN' }),
    }).catch(() => new Response(null, { status: 503 }));
    if (pSend) {
      const pData = (await pSend.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        expiresInSec?: number;
        pendingId?: string;
        pick?: number;
      };
      if (!pSend.ok || !pData.ok) {
        return jsonResponse({ error: pData.error || '请稍后再试' }, pSend.status || 400);
      }
      return jsonResponse({
        ok: true,
        expiresInSec: pData.expiresInSec || Math.floor(OTP_TTL_MS / 1000),
        pendingId: pData.pendingId,
        pick: pData.pick,
      });
    }

    const prev = await env.DB.prepare('SELECT created_at FROM tovcore_otp_codes WHERE email = ? LIMIT 1')
      .bind(email)
      .first<{ created_at: number }>();
    if (prev && nowMs - prev.created_at < OTP_COOLDOWN_MS) {
      const waitSec = Math.ceil((OTP_COOLDOWN_MS - (nowMs - prev.created_at)) / 1000);
      return jsonResponse({ error: `请 ${waitSec} 秒后再重新发送`, retryAfterSec: waitSec }, 429);
    }

    const code = generateOtpCode();
    const codeHash = await sha256Hex(`${email}:${code}`);
    await env.DB.prepare(
      `INSERT INTO tovcore_otp_codes (email, code_hash, expires_at, attempts, created_at)
       VALUES (?, ?, ?, 0, ?)
       ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, created_at = excluded.created_at`,
    )
      .bind(email, codeHash, nowMs + OTP_TTL_MS, nowMs)
      .run();

    try {
      const link = await createEmailLink(env.DB, email, describeDevice(request), nowMs);
      const base = request.url.slice(0, request.url.length - new URL(request.url).search.length).replace(/\/request-code$/, '');
      const sent = await sendOtpEmail(env, email, code, `${base}/confirm#t=${link.linkToken}`);
      return jsonResponse({
        ok: true,
        expiresInSec: Math.floor(OTP_TTL_MS / 1000),
        pendingId: link.pendingId,
        pick: link.pick,
        ...(sent.devCode ? { devCode: sent.devCode, devLinkToken: link.linkToken } : {}),
      });
    } catch (err) {
      await env.DB.prepare('DELETE FROM tovcore_otp_codes WHERE email = ?').bind(email).run();
      const msg = (err as Error).message;
      if (msg === 'EMAIL_NOT_CONFIGURED') {
        return jsonResponse({ error: '邮件验证码服务尚未配置（缺少发信密钥），请联系管理员', code: 'email_service_not_configured' }, 503);
      }
      return jsonResponse({ error: '验证码发送失败，请稍后重试', code: 'email_send_failed' }, 502);
    }
  }

  if (subPath === '/confirm' && request.method === 'GET') {
    const p = new URL(request.url).pathname;
    return renderEmailLinkConfirmPage(p.slice(0, p.length - '/confirm'.length));
  }
  if (subPath === '/link-info' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    return jsonResponse(await linkInfo(env.DB, String(body.token ?? '')));
  }
  if (subPath === '/link-confirm' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    return jsonResponse({ result: await confirmLink(env.DB, String(body.token ?? ''), Number(body.pick)) });
  }

  if (subPath === '/verify-code' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const pVerify = await callPassport(env, '/v1/auth/otp/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(body.pendingId ? { pendingId: String(body.pendingId) } : {}),
        ...(body.email ? { email: normalizeEmail(body.email) } : {}),
        ...(body.code || body.token ? { code: String(body.code || body.token).replace(/\s+/g, '') } : {}),
        deviceId: String(body.deviceId || 'web'),
        deviceName: String(body.deviceName || 'Browser'),
        platform: String(body.platform || 'web'),
      }),
    }).catch(() => new Response(null, { status: 503 }));

    if (pVerify) {
      // 通行证一时出错不等于链接失效，让客户端接着问
      if (pVerify.status >= 500 || pVerify.status === 429) {
        return jsonResponse({ error: '登录服务暂时连不上，请稍后再试', code: 'passport_unavailable' }, 503);
      }
      if (!body.code && !body.token && typeof body.pendingId === 'string' && body.pendingId) {
        if (pVerify.status === 409) return jsonResponse({ error: '等待在邮件里确认', code: 'link_pending' }, 409);
        if (!pVerify.ok) return jsonResponse({ error: '确认链接已失效，请输入验证码或重发', code: 'link_login_expired' }, 401);
        const pData = (await pVerify.json().catch(() => ({}))) as {
          ok?: boolean;
          sessionToken?: string;
          user?: { email?: string; name?: string };
        };
        if (!pData.ok || !pData.user?.email) {
          return jsonResponse({ error: '确认链接已失效，请输入验证码或重发', code: 'link_login_expired' }, 401);
        }
        try {
          const user = await findOrCreateUser(env, { email: normalizeEmail(pData.user.email), displayName: pData.user.name }, nowIso);
          const session = await issueSession(
            env,
            user,
            {
              deviceId: String(body.deviceId || 'web'),
              deviceName: String(body.deviceName || 'Browser'),
              platform: String(body.platform || 'web'),
            },
            nowMs,
          );
          return jsonResponse({
            ok: true,
            ...session,
            ...(pData.sessionToken ? { passport_token: pData.sessionToken } : {}),
          });
        } catch (err) {
          if ((err as Error).message === 'ACCOUNT_DELETING') return jsonResponse({ error: '该账号正在删除中，暂无法登录' }, 403);
          return jsonResponse({ error: (err as Error).message }, 500);
        }
      }
      if (pVerify.ok) {
        const pData = (await pVerify.json().catch(() => ({}))) as {
          ok?: boolean;
          sessionToken?: string;
          user?: { email?: string; name?: string };
        };
        if (pData.ok && pData.user?.email) {
          const user = await findOrCreateUser(env, { email: normalizeEmail(pData.user.email), displayName: pData.user.name }, nowIso);
          const session = await issueSession(
            env,
            user,
            {
              deviceId: String(body.deviceId || 'web'),
              deviceName: String(body.deviceName || 'Browser'),
              platform: String(body.platform || 'web'),
            },
            nowMs,
          );
          return jsonResponse({
            ok: true,
            ...session,
            ...(pData.sessionToken ? { passport_token: pData.sessionToken } : {}),
          });
        }
      }
    }

    if (!body.code && !body.token && typeof body.pendingId === 'string' && body.pendingId) {
      const polled = await pollLink(env.DB, body.pendingId, nowMs);
      if (polled === 'pending') return jsonResponse({ error: '等待在邮件里确认', code: 'link_pending' }, 409);
      if (polled === 'expired') return jsonResponse({ error: '确认链接已失效，请输入验证码或重发', code: 'link_login_expired' }, 401);
      try {
        const user = await findOrCreateUser(env, { email: polled.email }, nowIso);
        const session = await issueSession(env, user, {
          deviceId: String(body.deviceId || 'web'),
          deviceName: String(body.deviceName || 'Browser'),
          platform: String(body.platform || 'web'),
        }, nowMs);
        await env.DB.prepare('DELETE FROM tovcore_otp_codes WHERE email = ?').bind(polled.email).run();
        return jsonResponse({ ok: true, ...session });
      } catch (err) {
        if ((err as Error).message === 'ACCOUNT_DELETING') return jsonResponse({ error: '该账号正在删除中，暂无法登录' }, 403);
        return jsonResponse({ error: (err as Error).message }, 500);
      }
    }
    const email = normalizeEmail(body.email);
    const code = String(body.code || body.token || '').replace(/\s+/g, '');
    if (!isValidEmail(email) || !/^\d{6}$/.test(code)) {
      return jsonResponse({ error: '请输入有效的邮箱与 6 位数字验证码' }, 400);
    }

    const row = await env.DB.prepare('SELECT code_hash, expires_at, attempts FROM tovcore_otp_codes WHERE email = ? LIMIT 1')
      .bind(email)
      .first<{ code_hash: string; expires_at: number; attempts: number }>();
    if (!row || row.expires_at < nowMs) {
      return jsonResponse({ error: '验证码已过期，请重新获取' }, 400);
    }
    if (row.attempts >= MAX_OTP_ATTEMPTS) {
      return jsonResponse({ error: '尝试次数过多，请重新获取验证码' }, 429);
    }
    const candidateHash = await sha256Hex(`${email}:${code}`);
    if (candidateHash !== row.code_hash) {
      await env.DB.prepare('UPDATE tovcore_otp_codes SET attempts = attempts + 1 WHERE email = ?').bind(email).run();
      return jsonResponse({ error: '验证码不正确，请重新检查邮件' }, 400);
    }
    await env.DB.prepare('DELETE FROM tovcore_otp_codes WHERE email = ?').bind(email).run();

    try {
      const user = await findOrCreateUser(env, { email }, nowIso);
      const session = await issueSession(
        env,
        user,
        {
          deviceId: String(body.deviceId || 'web'),
          deviceName: String(body.deviceName || 'Browser'),
          platform: String(body.platform || 'web'),
        },
        nowMs,
      );
      return jsonResponse({ ok: true, ...session });
    } catch (err) {
      if ((err as Error).message === 'ACCOUNT_DELETING') {
        return jsonResponse({ error: '该账号正在删除中，暂无法登录' }, 403);
      }
      return jsonResponse({ error: (err as Error).message }, 500);
    }
  }

  // 只留邮箱登录（JOSHUA 2026-12-01）：Google / Apple 第三方登录已下线；同一邮箱用邮箱登录仍是原账号
  if (subPath === '/oauth') {
    return jsonResponse({ error: '第三方登录已停用，请用邮箱登录（同一邮箱仍是原账号）', code: 'oauth_disabled' }, 410);
  }

  if (subPath === '/refresh' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const refreshToken = String(body.refresh_token || body.refreshToken || '').trim();
    if (!refreshToken) return jsonResponse({ error: 'missing refresh_token' }, 400);

    const refreshHash = await sha256Hex(refreshToken);
    const row = await env.DB.prepare(
      `SELECT s.session_id, s.user_id, s.is_tv, s.expires_at, s.revoked_at,
              u.email, u.display_name, u.public_id, u.is_admin, u.status
         FROM tovcore_sessions s
         JOIN tovcore_users u ON u.user_id = s.user_id
        WHERE s.refresh_token_hash = ?
        LIMIT 1`,
    )
      .bind(refreshHash)
      .first<{
        session_id: string;
        user_id: string;
        is_tv: number;
        expires_at: number;
        revoked_at: number | null;
        email: string | null;
        display_name: string | null;
        public_id: string | null;
        is_admin: number;
        status: string;
      }>();

    if (!row || row.revoked_at !== null || row.expires_at <= nowMs || row.status !== 'active') {
      return jsonResponse({ error: 'session_revoked' }, 401);
    }

    await env.DB.prepare('UPDATE tovcore_sessions SET last_seen_at = ? WHERE session_id = ?')
      .bind(nowMs, row.session_id)
      .run();

    const jwt = await signAccessJwt(
      { userId: row.user_id, sessionId: row.session_id, email: row.email || '', isTv: row.is_tv === 1 },
      env,
      Math.floor(nowMs / 1000),
    );
    return jsonResponse({
      ok: true,
      access_token: jwt.token,
      refresh_token: refreshToken,
      expires_at: jwt.expiresAt,
      user: {
        id: row.user_id,
        email: row.email || '',
        display_name: row.display_name || (row.email ? row.email.split('@')[0] : '弟兄姊妹'),
        public_id: row.public_id,
        is_admin: row.is_admin === 1 && row.is_tv === 0,
        user_metadata: { full_name: row.display_name || '', name: row.display_name || '' },
      },
    });
  }

  if (subPath === '/signout' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const auth = await verifyActiveSession(request.headers.get('authorization'), env, nowMs);
    if (auth) {
      await env.DB.prepare('UPDATE tovcore_sessions SET revoked_at = ? WHERE session_id = ?')
        .bind(nowMs, auth.sessionId)
        .run();
    }
    const refreshToken = String(body.refresh_token || body.refreshToken || '').trim();
    if (refreshToken) {
      const refreshHash = await sha256Hex(refreshToken);
      await env.DB.prepare('UPDATE tovcore_sessions SET revoked_at = ? WHERE refresh_token_hash = ?')
        .bind(nowMs, refreshHash)
        .run();
    }
    const passportToken = String(body.passport_token || body.passportToken || '').trim();
    if (passportToken) {
      await callPassport(env, '/v1/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${passportToken}` },
      }).catch(() => {});
    }
    return jsonResponse({ ok: true });
  }

  if (subPath === '/me' && request.method === 'GET') {
    const auth = await verifyActiveSession(request.headers.get('authorization'), env, nowMs);
    if (!auth) return jsonResponse({ error: 'login required' }, 401);
    return jsonResponse({
      ok: true,
      user: {
        id: auth.userId,
        email: auth.email,
        display_name: auth.displayName,
        public_id: auth.publicId,
        is_admin: auth.isAdmin,
        is_tv: auth.isTv,
        user_metadata: { full_name: auth.displayName, name: auth.displayName },
      },
    });
  }

  return jsonResponse({ error: 'not_found' }, 404);
}

export async function handleTvLogin(request: Request, env: SyncEnv): Promise<Response> {
  if (request.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405);
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action || '');
  const nowMs = Date.now();

  // Opportunistic cleanup of expired pairing rows
  await env.DB.prepare('DELETE FROM tovcore_tv_logins WHERE created_at < ?')
    .bind(nowMs - TV_LOGIN_TTL_MS)
    .run();

  if (action === 'start') {
    const device = randomHex(24);
    const deviceHash = await sha256Hex(device);
    const code = generateShortNumericCode(6);
    await env.DB.prepare(
      `INSERT INTO tovcore_tv_logins (device_hash, code, user_id, created_at, approved_at)
       VALUES (?, ?, NULL, ?, NULL)`,
    )
      .bind(deviceHash, code, nowMs)
      .run();
    return jsonResponse({ device, code });
  }

  if (action === 'approve') {
    const auth = await verifyActiveSession(request.headers.get('authorization'), env, nowMs);
    if (!auth) return jsonResponse({ error: 'login required' }, 401);
    if (auth.isTv) return jsonResponse({ error: 'tv_session_forbidden' }, 403);
    const code = String(body.code || '').trim();
    if (!code) return jsonResponse({ error: 'missing_code' }, 400);
    const res = await env.DB.prepare(
      `UPDATE tovcore_tv_logins
          SET user_id = ?, approved_at = ?
        WHERE code = ? AND created_at >= ? AND approved_at IS NULL`,
    )
      .bind(auth.userId, nowMs, code, nowMs - TV_LOGIN_TTL_MS)
      .run();
    if (!res.meta?.changes) return jsonResponse({ error: 'code_expired_or_invalid' }, 404);
    return jsonResponse({ ok: true });
  }

  if (action === 'poll') {
    const device = String(body.device || '').trim();
    if (!device) return jsonResponse({ pending: false });
    const deviceHash = await sha256Hex(device);
    const row = await env.DB.prepare(
      'SELECT user_id, created_at, approved_at FROM tovcore_tv_logins WHERE device_hash = ? LIMIT 1',
    )
      .bind(deviceHash)
      .first<{ user_id: string | null; created_at: number; approved_at: number | null }>();
    if (!row || nowMs - row.created_at > TV_LOGIN_TTL_MS) return jsonResponse({ pending: false });
    if (!row.user_id || !row.approved_at) return jsonResponse({ pending: true });

    await env.DB.prepare('DELETE FROM tovcore_tv_logins WHERE device_hash = ?').bind(deviceHash).run();
    const user = await env.DB.prepare(
      'SELECT user_id, email, display_name, public_id, is_admin, status FROM tovcore_users WHERE user_id = ? LIMIT 1',
    )
      .bind(row.user_id)
      .first<UserRecord>();
    if (!user || user.status !== 'active') return jsonResponse({ pending: false });

    const session = await issueSession(
      env,
      user,
      { deviceId: `tv:${deviceHash.slice(0, 12)}`, deviceName: 'TV Browser', platform: 'tv', isTv: true },
      nowMs,
    );
    return jsonResponse(session);
  }

  return jsonResponse({ error: 'unknown_action' }, 400);
}

export async function deleteAccountCore(auth: ActiveSessionAuth, rawAuthHeader: string, env: SyncEnv): Promise<{ ok: boolean; files: number; status: number; error?: string }> {
  if (auth.isTv) {
    return { ok: false, files: 0, status: 403, error: 'tv_session_forbidden' };
  }
  // 每一步都可重跑；中途出错账号停在「删除中」，由定时任务（sweepStuckDeletions）接着删完
  return purgeAccount(env, auth.userId, rawAuthHeader);
}
