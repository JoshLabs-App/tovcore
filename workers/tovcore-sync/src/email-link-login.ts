/**
 * 邮件「确认登录」+ 确认页三选一配对数字（JoshLabs 标准，JOSHUA 2026-12-01；样板 Cabinet-X D-266）
 * 移植自 07CabinetX/apps/api/src/email-link-login.ts；规则见 skills/joshlabs-dev/references/email-link-login.md。
 * request-code 回 pendingId + pick；邮件按钮 → <base>/confirm#t=<码>；确认页点对 → 原窗口 verify-code {pendingId} 轮询换会话。
 */
import type { D1DatabaseLike as D1Database } from './types.ts';

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function randomToken(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}
export async function digest(s: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const TTL_MS = 10 * 60_000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const TABLE = `CREATE TABLE IF NOT EXISTS email_link_logins (
  pending_hash TEXT PRIMARY KEY, link_hash TEXT NOT NULL UNIQUE, email TEXT NOT NULL,
  pick INTEGER NOT NULL, choices TEXT NOT NULL, device TEXT, status TEXT NOT NULL DEFAULT 'pending',
  expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`;

type Row = { email: string; pick: number; choices: string; device: string | null; status: string; expires_at: number; created_at: number };

function randomInt(max: number): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]! % max;
}

/** 三个不同的两位数（10–99），其中一个是要点的；顺序打乱 */
export function pickNumbers(): { pick: number; choices: number[] } {
  const set = new Set<number>();
  while (set.size < 3) set.add(10 + randomInt(90));
  const choices = [...set];
  return { pick: choices[randomInt(3)]!, choices };
}

/** 发起登录那台设备的简短描述（给确认页看）：系统 · 浏览器 · 城市 */
export function describeDevice(req: Request): string {
  const ua = req.headers.get('user-agent') ?? '';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) ? 'Safari' : '';
  const city = (req as Request & { cf?: { city?: string } }).cf?.city ?? '';
  return [os, browser, city].filter(Boolean).join(' · ').slice(0, 80);
}

/** 建一条等待确认的登录；同一邮箱以前没确认的那条作废 */
export async function createEmailLink(db: D1Database, email: string, device: string, now = Date.now()) {
  const pendingId = randomToken();
  const linkToken = randomToken();
  const { pick, choices } = pickNumbers();
  await db.batch([
    db.prepare(TABLE),
    db.prepare(`DELETE FROM email_link_logins WHERE expires_at < ?`).bind(now - TTL_MS),
    db.prepare(`UPDATE email_link_logins SET status = 'void' WHERE email = ? AND status = 'pending'`).bind(email),
    db.prepare(`INSERT INTO email_link_logins (pending_hash, link_hash, email, pick, choices, device, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(await digest(pendingId), await digest(linkToken), email, pick, JSON.stringify(choices), device, now + TTL_MS, now),
  ]);
  return { pendingId, linkToken, pick };
}

async function rowByLink(db: D1Database, token: string): Promise<(Row & { link_hash: string }) | null> {
  if (!TOKEN.test(token)) return null;
  const hash = await digest(token);
  const row = await db.prepare(`SELECT email, pick, choices, device, status, expires_at, created_at FROM email_link_logins WHERE link_hash = ?`)
    .bind(hash).first<Row>().catch(() => null);
  return row ? { ...row, link_hash: hash } : null;
}

/** 确认页要显示的东西；不给 pick，只给三个选项 */
export async function linkInfo(db: D1Database, token: string, now = Date.now()) {
  const row = await rowByLink(db, token);
  if (!row || row.status !== 'pending' || row.expires_at < now) return { state: row?.status === 'approved' ? 'done' : 'expired' } as const;
  const email = row.email.replace(/^(.).*?(@.*)$/, '$1***$2');
  return { state: 'pending', choices: JSON.parse(row.choices) as number[], device: row.device ?? '', createdAt: row.created_at, email } as const;
}

/** 点了一个数：对 → approved；错 → 这次作废 */
export async function confirmLink(db: D1Database, token: string, pick: number, now = Date.now()): Promise<'ok' | 'wrong' | 'expired'> {
  const row = await rowByLink(db, token);
  if (!row || row.status !== 'pending' || row.expires_at < now) return 'expired';
  const right = Number(pick) === row.pick;
  const res = await db.prepare(`UPDATE email_link_logins SET status = ? WHERE link_hash = ? AND status = 'pending'`)
    .bind(right ? 'approved' : 'void', row.link_hash).run();
  if ((res.meta?.changes ?? 0) !== 1) return 'expired';
  return right ? 'ok' : 'wrong';
}

/** 原页面来问：确认了就返回邮箱并把这条标成用过（只发一次会话） */
export async function pollLink(db: D1Database, pendingId: string, now = Date.now()): Promise<{ email: string } | 'pending' | 'expired'> {
  if (!TOKEN.test(pendingId)) return 'expired';
  const hash = await digest(pendingId);
  const row = await db.prepare(`SELECT email, status, expires_at FROM email_link_logins WHERE pending_hash = ?`)
    .bind(hash).first<{ email: string; status: string; expires_at: number }>().catch(() => null);
  if (!row || row.expires_at < now) return 'expired';
  if (row.status === 'pending') return 'pending';
  if (row.status !== 'approved') return 'expired';
  const res = await db.prepare(`UPDATE email_link_logins SET status = 'used' WHERE pending_hash = ? AND status = 'approved'`).bind(hash).run();
  return (res.meta?.changes ?? 0) === 1 ? { email: row.email } : 'expired';
}
