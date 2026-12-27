export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success?: boolean; meta?: Record<string, unknown> }>;
  run(): Promise<{ success?: boolean; meta?: { changes?: number; last_row_id?: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<T[]>;
}

export interface R2BucketLike {
  get(
    key: string,
    options?: { range?: Headers | { offset: number; length: number } },
  ): Promise<{ body: ReadableStream | null; arrayBuffer(): Promise<ArrayBuffer>; httpMetadata?: { contentType?: string } } | null>;
  put(key: string, value: ArrayBuffer | ArrayBufferView | string | ReadableStream, options?: Record<string, unknown>): Promise<unknown>;
  delete(keys: string | string[]): Promise<unknown>;
  list(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<{ objects: Array<{ key: string }>; truncated: boolean; cursor?: string }>;
}

export interface SendEmailLike {
  send(message: unknown): Promise<void>;
}

export interface DurableObjectStorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean | void>;
}

export interface DurableObjectStateLike {
  acceptWebSocket(ws: WebSocket): void;
  getWebSockets(): WebSocket[];
  storage?: DurableObjectStorageLike;
  waitUntil?(promise: Promise<unknown>): void;
}

export interface SyncEnv {
  DB: D1DatabaseLike;
  MEDIA?: R2BucketLike;
  MAIL?: SendEmailLike;
  LIVE_HUB?: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(req: Request): Promise<Response> };
  };
  AUTH_ES256_PRIVATE_JWK?: string;
  AUTH_ES256_PUBLIC_JWK?: string;
  AUTH_ES256_PREV_PUBLIC_JWK?: string;
  RESEND_API_KEY?: string;
  FROM_EMAIL?: string;
  REPORT_FROM?: string;
  REPORT_TO?: string;
  ADMIN_EMAIL?: string;
  DIGEST_SECRET?: string;
  JWT_ISSUER?: string;
  JWT_AUDIENCE?: string;
  RECO_BASE_URL?: string;
  DEV_MODE?: string;
  SYNC_UPSTREAM?: string;
  PASSPORT_ORIGIN?: string;
  ASKBIBLE_SYNC?: { fetch(req: Request): Promise<Response> };
}

export interface VerifiedJwtClaims {
  sub: string;
  sid: string;
  email: string;
  tv: 0 | 1;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

export interface ActiveSessionAuth {
  userId: string;
  sessionId: string;
  email: string;
  displayName: string;
  publicId: string | null;
  isAdmin: boolean;
  isTv: boolean;
  isBanned: boolean;
}

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TovCore-Owner, X-Digest-Secret, X-Group-Host-Token',
};

export function jsonResponse(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
      ...extra,
    },
  });
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(String(input));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomHex(byteLength = 32): string {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateShortNumericCode(digits = 6): string {
  const max = 10 ** digits;
  const min = 10 ** (digits - 1);
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(min + ((buf[0] ?? 0) % (max - min)));
}

export function isUuid36(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
}
