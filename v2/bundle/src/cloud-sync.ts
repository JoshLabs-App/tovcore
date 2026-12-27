/**
 * TovCore V2 Cloudflare D1 + Workers Sync & Auth Adapter
 * - Zero third-party BaaS SDK / URL / keys: talks strictly to https://tovcore.com/api/*
 * - Single-flight JWT refresh mutex (prevents concurrent refresh races)
 * - Unified 5-state community songs enum: active | hidden | withdrawn | removed | promoted
 * - Local Bethel-circle keyword pre-blocker (prevents offline/network-error bypass)
 */

import {
  hasPrivateUploadedAudio,
  matchesBethelKeywords,
  PLAN_TOTAL_MAX_BYTES,
  utf8ByteLen,
} from '../../../web/src/lib/ext-tracks.ts';
import type {
  PlaylistPlanV2,
  PlaylistRecordV2,
  SyncOpV2,
  UserSnapshotV2,
} from '../../shared/protocol.ts';
import type { IsolatedAccountStore } from './db.ts';

export const PRODUCTION_API_BASE = 'https://tovcore.com';

export const BETHEL_ARTISTS_LOCAL: readonly string[] = [
  'Bethel Music',
  'Jesus Culture',
  'Kim Walker-Smith',
  'Chris Quilala',
  'Bryan & Katie Torwalt',
  'Jeremy Riddle',
  'Amanda Cook',
  'Amanda Lindsey Cook',
  'Steffany Gretzinger',
  'Josh Baldwin',
  'Kristene DiMarco',
  'kalley',
  'Bethany Wohrle',
  'Paul McClure',
  'Hannah McClure',
  'The McClures',
  'Jonathan David Helser',
  'Melissa Helser',
  'Cory Asbury',
  'Brandon Lake',
  'Jenn Johnson',
  'Brian Johnson',
  'Bill Johnson',
  'David Funk',
  'Emmy Rose',
  'John Wilds',
  'Zahriya Zachary',
  'Hannah Waters',
  'Josie Buchanan',
  'Austin Johnson',
  'Dante Bowe',
  'Gable Price and Friends',
  'Gable Price',
  'Gable Price con Edward Rivera',
  'Sean Feucht',
];

export function isLocallyBethelBlocked(
  fields: readonly (string | undefined | null)[],
  bethelPlay = false,
): boolean {
  return matchesBethelKeywords(fields, BETHEL_ARTISTS_LOCAL, bethelPlay);
}

export interface CloudSessionV2 {
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
  userId: string;
  email: string;
  displayName: string;
  passportToken?: string;
}

export type CommunitySongStatusV2 = 'active' | 'hidden' | 'withdrawn' | 'removed' | 'promoted';

export interface CommunitySongRowV2 {
  song_id: string;
  kind: 'youtube' | 'audio_url' | 'upload';
  yt_id: string | null;
  audio_url: string | null;
  audio_path: string | null;
  title: string;
  artist: string;
  lang: 'zh' | 'en' | 'other';
  lyrics: string;
  canonical_song_id: string | null;
  author_name: string | null;
  report_count: number;
  status: CommunitySongStatusV2;
  created_at: string;
}

export function serializeSession(s: CloudSessionV2): string {
  return JSON.stringify(s);
}

export function parseStoredSession(raw: string | null | undefined): CloudSessionV2 | null {
  if (!raw || !raw.trim().startsWith('{')) return null;
  try {
    const obj = JSON.parse(raw) as Partial<CloudSessionV2>;
    if (
      typeof obj.accessToken === 'string' &&
      obj.accessToken.length > 10 &&
      typeof obj.refreshToken === 'string' &&
      obj.refreshToken.length > 5 &&
      typeof obj.userId === 'string' &&
      obj.userId.length > 5
    ) {
      return {
        accessToken: obj.accessToken,
        refreshToken: obj.refreshToken,
        expiresAtMs: typeof obj.expiresAtMs === 'number' ? obj.expiresAtMs : Date.now() + 3000_000,
        userId: obj.userId,
        email: typeof obj.email === 'string' ? obj.email : '',
        displayName: typeof obj.displayName === 'string' ? obj.displayName : '',
        ...(typeof obj.passportToken === 'string' && obj.passportToken ? { passportToken: obj.passportToken } : {}),
      };
    }
  } catch {
    // Discard invalid or legacy session payloads
  }
  return null;
}

function normalizeAuthSession(data: {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
  passport_token?: string;
  user?: {
    id?: string;
    email?: string;
    display_name?: string;
    user_metadata?: { name?: string; display_name?: string };
  };
}): CloudSessionV2 | null {
  const accessToken = data.access_token || '';
  const refreshToken = data.refresh_token || '';
  const userId = data.user?.id || '';
  if (!accessToken || !refreshToken || !userId) return null;
  const email = data.user?.email || '';
  const displayName =
    data.user?.display_name ||
    data.user?.user_metadata?.display_name ||
    data.user?.user_metadata?.name ||
    email.split('@')[0] ||
    'TovCore';
  const expiresAtMs =
    typeof data.expires_at === 'number'
      ? data.expires_at > 1e12
        ? data.expires_at
        : data.expires_at * 1000
      : Date.now() + Math.max(60, Number(data.expires_in || 3600)) * 1000;
  return {
    accessToken,
    refreshToken,
    expiresAtMs,
    userId,
    email,
    displayName,
    ...(typeof data.passport_token === 'string' && data.passport_token ? { passportToken: data.passport_token } : {}),
  };
}

/** 本机固定编号：领到会话却没落地时，服务端凭它允许同一台设备 2 分钟内再领一次 */
function loginDeviceId(): string {
  try {
    let id = localStorage.getItem('tov_v2_device_id');
    if (!id) {
      id = `tovcore-${crypto.randomUUID()}`;
      localStorage.setItem('tov_v2_device_id', id);
    }
    return id;
  } catch {
    return 'web';
  }
}

/**
 * Single-flight JWT refresh manager for Cloudflare D1 + ES256 sessions.
 */
export class CloudSessionManager {
  private session: CloudSessionV2 | null = null;
  private refreshFlight: Promise<CloudSessionV2 | null> | null = null;
  private fetchImpl: typeof fetch;
  private apiBase: string;
  private onSessionUpdated?: (s: CloudSessionV2 | null) => Promise<void> | void;

  constructor(opts?: {
    fetchImpl?: typeof fetch;
    apiBase?: string;
    onSessionUpdated?: (s: CloudSessionV2 | null) => Promise<void> | void;
  }) {
    this.fetchImpl = opts?.fetchImpl ?? ((...args) => fetch(...args));
    this.apiBase = (opts?.apiBase || PRODUCTION_API_BASE).replace(/\/+$/, '');
    this.onSessionUpdated = opts?.onSessionUpdated;
  }

  get current(): CloudSessionV2 | null {
    return this.session;
  }

  setSession(next: CloudSessionV2 | null): void {
    this.session = next;
  }

  async ensureValidSession(forceRefresh = false): Promise<CloudSessionV2 | null> {
    const cur = this.session;
    if (!cur) return null;
    const now = Date.now();
    if (!forceRefresh && cur.expiresAtMs - now > 120_000) {
      return cur;
    }
    if (this.refreshFlight) {
      return this.refreshFlight;
    }

    const rt = cur.refreshToken;
    this.refreshFlight = (async () => {
      try {
        const res = await this.fetchImpl(`${this.apiBase}/api/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: rt }),
        });
        if (!res.ok) {
          if (res.status === 400 || res.status === 401) {
            this.session = null;
            await this.onSessionUpdated?.(null);
            return null;
          }
          return cur;
        }
        const json = (await res.json()) as Parameters<typeof normalizeAuthSession>[0];
        const next = normalizeAuthSession({
          ...json,
          refresh_token: json.refresh_token || rt,
        });
        if (!next) {
          this.session = null;
          await this.onSessionUpdated?.(null);
          return null;
        }
        this.session = next;
        await this.onSessionUpdated?.(next);
        return next;
      } catch {
        return cur;
      } finally {
        this.refreshFlight = null;
      }
    })();

    return this.refreshFlight;
  }

  /** back：从 App 里发起，确认页给「返回 App」按钮 */
  async requestEmailOtp(email: string, back = false): Promise<{ ok: boolean; error?: string; pendingId?: string; pick?: number }> {
    const res = await this.fetchImpl(`${this.apiBase}/api/auth/request-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim().toLowerCase(), back }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; message?: string; pendingId?: string; pick?: number };
    if (!res.ok || data.ok === false) {
      return { ok: false, error: data.error || data.message || `HTTP ${res.status}` };
    }
    return { ok: true, pendingId: data.pendingId, pick: data.pick };
  }

  /** 邮件「确认登录」后原窗口轮询（JoshLabs 标准 2026-12-01） */
  async checkEmailLink(pendingId: string): Promise<{ state: 'ok' | 'pending' | 'expired'; session?: CloudSessionV2 }> {
    const res = await this.fetchImpl(`${this.apiBase}/api/auth/verify-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pendingId, deviceId: loginDeviceId() }),
    }).catch(() => null);
    if (!res || res.status === 409 || res.status === 429 || res.status >= 500) return { state: 'pending' };
    const data = (await res.json().catch(() => ({}))) as Parameters<typeof normalizeAuthSession>[0];
    const next = res.ok ? normalizeAuthSession(data) : null;
    if (!next) return { state: 'expired' };
    this.session = next;
    await this.onSessionUpdated?.(next);
    return { state: 'ok', session: next };
  }

  /** 使用统一通行证票据或 iOS 同团队共享钥匙串令牌自动兑换 TovCore 会话 */
  async exchangePassportSso(input: {
    ticket?: string;
    passportToken?: string;
    platform?: string;
  }): Promise<CloudSessionV2 | null> {
    try {
      const res = await this.fetchImpl(`${this.apiBase}/api/auth/sso-exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!res.ok) return null;
      const data = (await res.json().catch(() => ({}))) as Parameters<typeof normalizeAuthSession>[0];
      const next = normalizeAuthSession(data);
      if (!next) return null;
      this.session = next;
      await this.onSessionUpdated?.(next);
      return next;
    } catch {
      return null;
    }
  }

  async verifyEmailOtp(email: string, code: string): Promise<{ ok: boolean; session?: CloudSessionV2; error?: string }> {
    const res = await this.fetchImpl(`${this.apiBase}/api/auth/verify-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        code: code.trim(),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as Parameters<typeof normalizeAuthSession>[0] & {
      error?: string;
      message?: string;
    };
    if (!res.ok) {
      return { ok: false, error: data.error || data.message || `HTTP ${res.status}` };
    }
    const next = normalizeAuthSession(data);
    if (!next) return { ok: false, error: '验证失败，未返回会话' };
    this.session = next;
    await this.onSessionUpdated?.(next);
    return { ok: true, session: next };
  }

  async signOutRemote(): Promise<void> {
    const cur = this.session;
    this.session = null;
    if (!cur) return;
    try {
      await this.fetchImpl(`${this.apiBase}/api/auth/signout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cur.accessToken}`,
        },
        body: JSON.stringify({
          refresh_token: cur.refreshToken,
          ...(cur.passportToken ? { passport_token: cur.passportToken } : {}),
        }),
      });
    } catch {
      // Best-effort remote revoke
    }
  }

  async deleteAccountRemote(): Promise<{ ok: boolean; error?: string }> {
    const cur = await this.ensureValidSession();
    if (!cur) return { ok: false, error: '未登录' };
    const res = await this.fetchImpl(`${this.apiBase}/api/delete-account`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cur.accessToken}`,
      },
      body: JSON.stringify({}),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true };
  }
}

function isPlaylistLocalOnly(pl: PlaylistRecordV2): boolean {
  if (!pl.plan) return false;
  if (hasPrivateUploadedAudio(pl.plan)) return true;
  if (utf8ByteLen(JSON.stringify(pl.plan)) > PLAN_TOTAL_MAX_BYTES) return true;
  return false;
}

function normalizeExtPlanForCloud(plan?: PlaylistPlanV2): PlaylistPlanV2 | undefined {
  if (!plan) return undefined;
  if (!plan.ext) return plan;
  const cleanExt: NonNullable<PlaylistPlanV2['ext']> = {};
  for (const [k, raw] of Object.entries(plan.ext)) {
    if (!raw) continue;
    const legacy = raw as { l?: string };
    const lyr = typeof raw.lyr === 'string' ? raw.lyr : typeof legacy.l === 'string' ? legacy.l : undefined;
    cleanExt[k] = {
      t: raw.t,
      ...(raw.a ? { a: raw.a } : {}),
      ...(raw.u ? { u: raw.u } : {}),
      ...(raw.v ? { v: raw.v } : {}),
      ...(lyr ? { lyr } : {}),
      ...(raw.k ? { k: raw.k } : {}),
    };
  }
  return { ...plan, ext: cleanExt };
}

/**
 * Bidirectional sync between IsolatedAccountStore (IndexedDB) and Cloudflare D1 (/api/v2/sync/*):
 * 1. Push pending outbox ops (filtering out private-audio / oversized local-only playlists)
 * 2. Pull full snapshot from D1 and merge while preserving local-only private playlists
 */
export async function syncStoreWithCloud(
  store: IsolatedAccountStore,
  sessionMgr: CloudSessionManager,
  fetchFn: typeof fetch = (...args) => fetch(...args),
  apiBase = PRODUCTION_API_BASE,
): Promise<{ synced: boolean; status: number; error?: string }> {
  const session = await sessionMgr.ensureValidSession();
  if (!session) return { synced: false, status: 401, error: 'NO_SESSION' };

  const base = apiBase.replace(/\/+$/, '');
  const uid = session.userId;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${session.accessToken}`,
  };

  // 1. Push pending outbox ops
  const pending = [...store.state.outbox];
  const localOnlyAckIds: string[] = [];
  const pushableOps: SyncOpV2[] = [];

  for (const op of pending) {
    if (op.type === 'playlist.upsert') {
      const p = op.payload as { playlistId: string; name: string; songIds: string[]; plan?: PlaylistPlanV2 };
      const localPl = store.state.playlists.get(p.playlistId);
      const effectivePlan = p.plan ?? localPl?.plan;
      if (localPl && isPlaylistLocalOnly(localPl)) {
        localOnlyAckIds.push(op.opId);
        continue;
      }
      pushableOps.push({
        ...op,
        payload: {
          ...p,
          plan: normalizeExtPlanForCloud(effectivePlan),
        },
      });
    } else {
      pushableOps.push(op);
    }
  }

  if (localOnlyAckIds.length > 0) {
    await store.acknowledgeOutbox(new Set(localOnlyAckIds));
  }

  if (pushableOps.length > 0) {
    const pushRes = await fetchFn(`${base}/api/v2/sync/push`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ops: pushableOps }),
    });
    if (pushRes.status === 401 || pushRes.status === 410) {
      return { synced: false, status: pushRes.status, error: 'SESSION_REVOKED' };
    }
    if (!pushRes.ok) {
      return { synced: false, status: pushRes.status, error: `HTTP ${pushRes.status}` };
    }
    const pushData = (await pushRes.json().catch(() => ({}))) as {
      appliedOpIds?: string[];
      serverSeq?: number;
    };
    const ackedIds = Array.isArray(pushData.appliedOpIds) ? pushData.appliedOpIds : pushableOps.map((o) => o.opId);
    await store.acknowledgeOutbox(new Set(ackedIds));
  }

  // 2. Pull snapshot from D1
  const pullRes = await fetchFn(`${base}/api/v2/sync/pull`, { headers });
  if (pullRes.status === 401 || pullRes.status === 410) {
    return { synced: false, status: pullRes.status, error: 'SESSION_REVOKED' };
  }
  if (!pullRes.ok) {
    return { synced: false, status: pullRes.status, error: `HTTP ${pullRes.status}` };
  }
  const pullData = (await pullRes.json().catch(() => ({}))) as { snapshot?: UserSnapshotV2 };
  const remoteSnap = pullData.snapshot;
  if (!remoteSnap) {
    return { synced: false, status: 500, error: 'INVALID_SNAPSHOT' };
  }

  const playlists: Record<string, PlaylistRecordV2> = { ...(remoteSnap.playlists || {}) };
  // Preserve local-only private uploaded audio / oversized draft playlists across snapshot replacement
  for (const [id, pl] of store.state.playlists) {
    if (isPlaylistLocalOnly(pl)) playlists[id] = pl;
  }

  const snapshot: UserSnapshotV2 = {
    userId: uid,
    email: remoteSnap.email || session.email,
    displayName: remoteSnap.displayName || session.displayName,
    serverSeq: Number(remoteSnap.serverSeq ?? store.state.serverSeq + 1),
    reactions: {
      favorite: remoteSnap.reactions?.favorite ?? [],
      like: remoteSnap.reactions?.like ?? [],
      more: remoteSnap.reactions?.more ?? [],
      skip: remoteSnap.reactions?.skip ?? [],
    },
    artistPrefs: {
      block: remoteSnap.artistPrefs?.block ?? [],
      less: remoteSnap.artistPrefs?.less ?? [...store.state.artistPrefs.less],
    },
    playlists,
  };
  await store.applyServerSnapshot(uid, snapshot);
  return { synced: true, status: 200 };
}

/**
 * Fetch live community songs from Cloudflare D1 gateway (/api/community-song)
 */
export async function fetchCommunitySongsV2(
  limit = 100,
  fetchFn: typeof fetch = (...args) => fetch(...args),
  apiBase = PRODUCTION_API_BASE,
): Promise<CommunitySongRowV2[]> {
  const base = apiBase.replace(/\/+$/, '');
  const clamped = Math.min(200, Math.max(1, limit));
  const res = await fetchFn(`${base}/api/community-song?limit=${clamped}`);
  if (!res.ok) return [];
  const data = (await res.json().catch(() => ({}))) as { items?: CommunitySongRowV2[] } | CommunitySongRowV2[];
  const rows = Array.isArray(data) ? data : Array.isArray(data.items) ? data.items : [];
  return rows.filter((r) => r && r.status === 'active' && Number(r.report_count ?? 0) < 3);
}

/**
 * Submit a public YouTube or HTTPS audio link to https://tovcore.com/api/community-song
 */
export async function submitCommunitySongV2(
  params: {
    kind: 'youtube' | 'audio_url' | 'upload';
    vid?: string;
    url?: string;
    title?: string;
    artist?: string;
    lang?: 'zh' | 'en' | 'other';
    lyrics?: string;
  },
  sessionMgr?: CloudSessionManager,
  fetchFn: typeof fetch = (...args) => fetch(...args),
  apiBase = PRODUCTION_API_BASE,
): Promise<{
  ok: boolean;
  song_id?: string;
  status?: string;
  privateOnly?: boolean;
  reason?: string;
  title?: string;
  artist?: string;
}> {
  const base = apiBase.replace(/\/+$/, '');
  const session = sessionMgr ? await sessionMgr.ensureValidSession() : null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (session?.accessToken) headers.Authorization = `Bearer ${session.accessToken}`;
  const res = await fetchFn(`${base}/api/community-song`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      kind: params.kind,
      vid: params.vid,
      url: params.url,
      title: params.title,
      artist: params.artist,
      lang: params.lang,
      lyrics: params.lyrics,
      authorName: session?.displayName || undefined,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return {
    ok: Boolean(data.ok),
    song_id: typeof data.song_id === 'string' ? data.song_id : undefined,
    status: typeof data.status === 'string' ? data.status : undefined,
    privateOnly: Boolean(data.privateOnly),
    reason: typeof data.reason === 'string' ? data.reason : undefined,
    title: typeof data.title === 'string' ? data.title : undefined,
    artist: typeof data.artist === 'string' ? data.artist : undefined,
  };
}

/**
 * Submit an original song to Cloudflare D1 (/api/v2/originals/commit)
 */
export async function submitOriginalSongV2(
  params: { title: string; credits: string; lang: 'zh' | 'en'; lyrics: string; requestId?: string },
  sessionMgr: CloudSessionManager,
  fetchFn: typeof fetch = (...args) => fetch(...args),
  apiBase = PRODUCTION_API_BASE,
): Promise<{ ok: boolean; code?: string; error?: string }> {
  const base = apiBase.replace(/\/+$/, '');
  const session = await sessionMgr.ensureValidSession();
  if (!session) return { ok: false, error: '请先登录邮箱账号' };
  const res = await fetchFn(`${base}/api/v2/originals/commit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    },
    body: JSON.stringify({
      requestId: params.requestId,
      title: params.title.trim().slice(0, 120),
      credits: params.credits.trim().slice(0, 120),
      lang: params.lang,
      lyrics: params.lyrics.trim(),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; error?: string };
  if (!res.ok || !data.ok) {
    return { ok: false, error: data.error || `HTTP ${res.status}` };
  }
  return { ok: true, code: data.code };
}
