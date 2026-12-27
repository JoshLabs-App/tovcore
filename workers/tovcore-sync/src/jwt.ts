import { isUuid36, type ActiveSessionAuth, type SyncEnv, type VerifiedJwtClaims } from './types.ts';

export const DEFAULT_JWT_ISSUER = 'https://tovcore.com';
export const DEFAULT_JWT_AUDIENCE = 'tovcore';
export const ACCESS_TOKEN_TTL_SEC = 3600; // 1 hour

const keyCache = new Map<string, Promise<CryptoKey>>();

function b64urlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i] ?? 0);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlEncodeJson(obj: unknown): string {
  return b64urlEncodeBytes(new TextEncoder().encode(JSON.stringify(obj)));
}

export function b64urlDecodeBytes(str: string): Uint8Array {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function parseJwk(raw?: string): JsonWebKey | null {
  if (!raw || !raw.trim()) return null;
  try {
    const jwk = JSON.parse(raw) as JsonWebKey;
    if (jwk && jwk.kty === 'EC' && jwk.crv === 'P-256' && typeof jwk.x === 'string' && typeof jwk.y === 'string') {
      return jwk;
    }
    return null;
  } catch {
    return null;
  }
}

function toPublicJwk(jwk: JsonWebKey): JsonWebKey {
  const { d: _d, key_ops: _ops, ...pub } = jwk as JsonWebKey & { d?: string; key_ops?: string[] };
  return { ...pub, ext: true, key_ops: ['verify'] };
}

async function importSignKey(rawPrivateJwk: string): Promise<{ key: CryptoKey; kid: string }> {
  const jwk = parseJwk(rawPrivateJwk);
  if (!jwk || !jwk.d) throw new Error('AUTH_ES256_PRIVATE_JWK_MISSING');
  const kid = (jwk as JsonWebKey & { kid?: string }).kid || 'tovcore-es256-v1';
  const cacheKey = `sign:${jwk.x}:${jwk.y}:${kid}`;
  let p = keyCache.get(cacheKey);
  if (!p) {
    p = crypto.subtle.importKey(
      'jwk',
      { ...jwk, key_ops: ['sign'], ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign'],
    );
    keyCache.set(cacheKey, p);
  }
  return { key: await p, kid };
}

async function importVerifyKeys(env: Pick<SyncEnv, 'AUTH_ES256_PUBLIC_JWK' | 'AUTH_ES256_PREV_PUBLIC_JWK' | 'AUTH_ES256_PRIVATE_JWK'>): Promise<CryptoKey[]> {
  const jwks: JsonWebKey[] = [];
  const pub1 = parseJwk(env.AUTH_ES256_PUBLIC_JWK);
  if (pub1) jwks.push(toPublicJwk(pub1));
  const pubPrev = parseJwk(env.AUTH_ES256_PREV_PUBLIC_JWK);
  if (pubPrev) jwks.push(toPublicJwk(pubPrev));
  if (!jwks.length) {
    const priv = parseJwk(env.AUTH_ES256_PRIVATE_JWK);
    if (priv) jwks.push(toPublicJwk(priv));
  }
  const out: CryptoKey[] = [];
  for (const jwk of jwks) {
    const cacheKey = `verify:${jwk.x}:${jwk.y}`;
    let p = keyCache.get(cacheKey);
    if (!p) {
      p = crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify'],
      );
      keyCache.set(cacheKey, p);
    }
    out.push(await p);
  }
  return out;
}

export async function signAccessJwt(
  input: { userId: string; sessionId: string; email: string; isTv?: boolean; ttlSec?: number },
  env: Pick<SyncEnv, 'AUTH_ES256_PRIVATE_JWK' | 'JWT_ISSUER' | 'JWT_AUDIENCE'>,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<{ token: string; expiresAt: number }> {
  if (!env.AUTH_ES256_PRIVATE_JWK) throw new Error('AUTH_ES256_PRIVATE_JWK_MISSING');
  if (!isUuid36(input.userId)) throw new Error('INVALID_USER_UUID');
  const { key, kid } = await importSignKey(env.AUTH_ES256_PRIVATE_JWK);
  const ttl = Math.max(60, Math.min(86400, input.ttlSec ?? ACCESS_TOKEN_TTL_SEC));
  const exp = nowSec + ttl;
  const header = { alg: 'ES256', typ: 'JWT', kid };
  const payload: VerifiedJwtClaims = {
    iss: env.JWT_ISSUER || DEFAULT_JWT_ISSUER,
    aud: env.JWT_AUDIENCE || DEFAULT_JWT_AUDIENCE,
    sub: input.userId.toLowerCase(),
    sid: input.sessionId,
    email: input.email || '',
    tv: input.isTv ? 1 : 0,
    iat: nowSec,
    exp,
  };
  const signingInput = `${b64urlEncodeJson(header)}.${b64urlEncodeJson(payload)}`;
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(signingInput),
  );
  return {
    token: `${signingInput}.${b64urlEncodeBytes(new Uint8Array(sig))}`,
    expiresAt: exp * 1000,
  };
}

export function extractBearerToken(authHeader?: string | null): string | null {
  const m = /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(String(authHeader || '').trim());
  return m && m[1] ? m[1] : null;
}

export async function verifyAccessJwt(
  authHeaderOrToken: string | null | undefined,
  env: Pick<SyncEnv, 'AUTH_ES256_PUBLIC_JWK' | 'AUTH_ES256_PREV_PUBLIC_JWK' | 'AUTH_ES256_PRIVATE_JWK' | 'JWT_ISSUER' | 'JWT_AUDIENCE'>,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<VerifiedJwtClaims | null> {
  const raw = String(authHeaderOrToken || '').trim();
  const token = raw.includes(' ') ? extractBearerToken(raw) : raw;
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const [p0, p1, p2] = parts;
    if (!p0 || !p1 || !p2) return null;
    const header = JSON.parse(new TextDecoder().decode(b64urlDecodeBytes(p0))) as Record<string, unknown>;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecodeBytes(p1))) as Record<string, unknown>;
    if (header.alg !== 'ES256') return null;
    const expectedIss = env.JWT_ISSUER || DEFAULT_JWT_ISSUER;
    const expectedAud = env.JWT_AUDIENCE || DEFAULT_JWT_AUDIENCE;
    if (payload.iss !== expectedIss) return null;
    if (payload.aud !== expectedAud) return null;
    if (!isUuid36(payload.sub)) return null;
    if (typeof payload.sid !== 'string' || !payload.sid) return null;
    if (typeof payload.exp !== 'number' || payload.exp < nowSec - 30) return null;
    if (typeof payload.iat !== 'number') return null;
    const keys = await importVerifyKeys(env);
    if (!keys.length) return null;
    const sigBytes = b64urlDecodeBytes(p2);
    const dataBytes = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    let verified = false;
    for (const key of keys) {
      if (await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sigBytes as BufferSource, dataBytes as BufferSource)) {
        verified = true;
        break;
      }
    }
    if (!verified) return null;
    return {
      sub: payload.sub,
      sid: payload.sid,
      email: typeof payload.email === 'string' ? payload.email : '',
      tv: payload.tv === 1 ? 1 : 0,
      iss: expectedIss,
      aud: expectedAud,
      iat: payload.iat,
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}

export async function verifyActiveSession(
  authHeader: string | null | undefined,
  env: SyncEnv,
  nowMs = Date.now(),
): Promise<ActiveSessionAuth | null> {
  const claims = await verifyAccessJwt(authHeader, env, Math.floor(nowMs / 1000));
  if (!claims) return null;
  const row = await env.DB.prepare(
    `SELECT s.session_id, s.user_id, s.is_tv, s.expires_at, s.revoked_at,
            u.email, u.display_name, u.public_id, u.is_admin, u.status,
            (SELECT 1 FROM tovcore_banned_users b WHERE b.user_id = u.user_id LIMIT 1) AS banned
       FROM tovcore_sessions s
       JOIN tovcore_users u ON u.user_id = s.user_id
      WHERE s.session_id = ? AND s.user_id = ?`,
  )
    .bind(claims.sid, claims.sub)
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
      banned: number | null;
    }>();
  if (!row) return null;
  if (row.revoked_at !== null) return null;
  if (row.expires_at <= nowMs) return null;
  if (row.status !== 'active') return null;
  return {
    userId: row.user_id,
    sessionId: row.session_id,
    email: row.email || claims.email || '',
    displayName: row.display_name || (row.email ? (row.email.split('@')[0] || '弟兄姊妹') : '弟兄姊妹'),
    publicId: row.public_id || null,
    isAdmin: row.is_admin === 1 && row.is_tv === 0 && claims.tv === 0,
    isTv: row.is_tv === 1 || claims.tv === 1,
    isBanned: Boolean(row.banned),
  };
}
