import type { ActiveSessionAuth, SyncEnv } from './types.ts';

export interface DbRpcContext {
  request: Request;
  env: SyncEnv;
  body: { args?: Record<string, unknown>; range?: [number, number] };
  args: Record<string, unknown>;
  auth: ActiveSessionAuth | null;
  nowIso: string;
  ok: (data: unknown) => Response;
}

export function requireSignedIn(auth: ActiveSessionAuth | null): ActiveSessionAuth {
  if (!auth) throw Object.assign(new Error('not_signed_in'), { status: 401 });
  return auth;
}

export function requireAdmin(auth: ActiveSessionAuth | null): ActiveSessionAuth {
  const u = requireSignedIn(auth);
  if (u.isTv) throw Object.assign(new Error('tv_session_forbidden'), { status: 403 });
  if (!u.isAdmin) throw Object.assign(new Error('admin_required'), { status: 403 });
  return u;
}

export function requireNotBanned(auth: ActiveSessionAuth) {
  if (auth.isBanned) throw Object.assign(new Error('banned'), { status: 403 });
}

export const SPAM_RE = /(https?:\/\/|www\.|\b\d{7,}\b|微信|vx|qq\s*\d{5,})/i;
