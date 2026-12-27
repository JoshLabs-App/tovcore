import {
  GROUP_CODE_RE,
  GROUP_LIVE_API_BASE,
  type GroupPlaybackState,
  type GroupSongsPayload,
} from './group-sync-math.ts';
export * from './group-sync-math.ts';

const HOST_HEARTBEAT_MS = 4000;
const HOST_PUSH_DEBOUNCE_MS = 250;
const HOST_CACHE_KEY = 'tovcore:group-host:v1';

export interface GroupHostSessionRecord {
  playlistKey: string;
  code: string;
  hostToken: string;
  shareUrl: string;
  expiresAt: number;
}

export interface GroupHostStatus {
  active: boolean;
  connected: boolean;
  playlistKey: string;
  code: string;
  shareUrl: string;
  memberCount: number;
}

function isValidHostRecord(rec: unknown): rec is GroupHostSessionRecord {
  if (!rec || typeof rec !== 'object') return false;
  const r = rec as Partial<GroupHostSessionRecord>;
  return (
    typeof r.code === 'string' &&
    GROUP_CODE_RE.test(r.code) &&
    typeof r.hostToken === 'string' &&
    r.hostToken.trim().length >= 32
  );
}

function loadHostCache(): Record<string, GroupHostSessionRecord> {
  try {
    const raw = localStorage.getItem(HOST_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<string, GroupHostSessionRecord> = {};
    let dirty = false;
    for (const [k, v] of Object.entries(parsed)) {
      if (isValidHostRecord(v)) {
        clean[k] = {
          ...v,
          code: v.code.toLowerCase(),
          hostToken: v.hostToken.trim(),
          shareUrl: `https://tovcore.com/g/${v.code.toLowerCase()}`,
        };
      } else {
        dirty = true;
      }
    }
    if (dirty) saveHostCache(clean);
    return clean;
  } catch {
    return {};
  }
}

function saveHostCache(map: Record<string, GroupHostSessionRecord>): void {
  try {
    localStorage.setItem(HOST_CACHE_KEY, JSON.stringify(map));
  } catch {}
}

function toWsBase(httpBase: string): string {
  return httpBase.replace(/^http/i, 'ws').replace(/\/+$/, '');
}

/** 组长端会话控制器：按 playlistId 缓存短码、PUT 原地更新、首帧鉴权、4s 心跳与 250ms 防抖推送 */
export class GroupHostController {
  private readonly apiBase: string;
  private readonly authTokenGetter?: () => string | null;
  private readonly listeners = new Set<(st: GroupHostStatus) => void>();

  private activeRecord: GroupHostSessionRecord | null = null;
  private ws: WebSocket | null = null;
  private authenticated = false;
  private memberCount = 0;
  private revCounter = 0;
  private latestDraftState: Omit<GroupPlaybackState, 'rev'> | null = null;
  private latestDraftPerfMs = 0;
  private hbTimer: ReturnType<typeof setInterval> | null = null;
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private retryStep = 0;
  private stopped = true;

  constructor(opts?: { apiBase?: string; getAuthToken?: () => string | null }) {
    this.apiBase = (opts?.apiBase || GROUP_LIVE_API_BASE).replace(/\/+$/, '');
    this.authTokenGetter = opts?.getAuthToken;
  }

  onStatusChange(fn: (st: GroupHostStatus) => void): () => void {
    this.listeners.add(fn);
    fn(this.getStatus());
    return () => this.listeners.delete(fn);
  }

  getStatus(): GroupHostStatus {
    return {
      active: Boolean(this.activeRecord && !this.stopped),
      connected: Boolean(this.ws && this.ws.readyState === WebSocket.OPEN && this.authenticated),
      playlistKey: this.activeRecord?.playlistKey || '',
      code: this.activeRecord?.code || '',
      shareUrl: this.activeRecord?.shareUrl || '',
      memberCount: this.memberCount,
    };
  }

  private emit(): void {
    const snap = this.getStatus();
    for (const fn of this.listeners) fn(snap);
  }

  async ensureSession(input: {
    playlistKey: string;
    title: string;
    theme?: string;
    scripture?: string;
    songs: GroupSongsPayload;
  }): Promise<{ ok: true; record: GroupHostSessionRecord; filteredCount: number } | { ok: false; error: string }> {
    const cache = loadHostCache();
    const cached = cache[input.playlistKey];
    const now = Date.now();
    const authHdr = this.authTokenGetter?.();
    const bodyStr = JSON.stringify({
      title: input.title,
      theme: input.theme || '',
      scripture: input.scripture || '',
      songs: input.songs,
    });

    if (isValidHostRecord(cached) && cached.expiresAt > now + 3600_000) {
      try {
        const putRes = await fetch(`${this.apiBase}/api/v2/group-live/sessions/${cached.code}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'X-Group-Host-Token': cached.hostToken },
          body: bodyStr,
        });
        const putJson = (await putRes.json().catch(() => ({}))) as Record<string, unknown>;
        if (putRes.ok && putJson.ok) {
          const putCode = typeof putJson.code === 'string' && putJson.code.trim() ? putJson.code.trim().toLowerCase() : cached.code;
          if (!GROUP_CODE_RE.test(putCode) || cached.hostToken.trim().length < 32) {
            delete cache[input.playlistKey];
            saveHostCache(cache);
            return { ok: false, error: 'invalid_session_response' };
          }
          const updated: GroupHostSessionRecord = {
            playlistKey: input.playlistKey,
            code: putCode,
            hostToken: cached.hostToken.trim(),
            shareUrl: `https://tovcore.com/g/${putCode}`,
            expiresAt: Number(putJson.expiresAt || cached.expiresAt),
          };
          cache[input.playlistKey] = updated;
          saveHostCache(cache);
          this.activateWs(updated);
          return { ok: true, record: updated, filteredCount: Number(putJson.filteredCount || 0) };
        }
        if (putRes.status === 400 || putRes.status === 413) {
          return { ok: false, error: String(putJson.error || 'invalid_songs') };
        }
        delete cache[input.playlistKey];
        saveHostCache(cache);
      } catch {}
    }

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authHdr) headers.Authorization = authHdr.startsWith('Bearer ') ? authHdr : `Bearer ${authHdr}`;
      const postRes = await fetch(`${this.apiBase}/api/v2/group-live/sessions`, {
        method: 'POST',
        headers,
        body: bodyStr,
      });
      const postJson = (await postRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (!postRes.ok || !postJson.ok) {
        return { ok: false, error: String(postJson.error || `http_${postRes.status}`) };
      }
      const rawCode = typeof postJson.code === 'string' ? postJson.code.trim().toLowerCase() : '';
      const rawToken = typeof postJson.hostToken === 'string' ? postJson.hostToken.trim() : '';
      if (!GROUP_CODE_RE.test(rawCode) || rawToken.length < 32) {
        return { ok: false, error: 'invalid_session_response' };
      }
      const record: GroupHostSessionRecord = {
        playlistKey: input.playlistKey,
        code: rawCode,
        hostToken: rawToken,
        shareUrl: `https://tovcore.com/g/${rawCode}`,
        expiresAt: Number(postJson.expiresAt || now + 30 * 86400_000),
      };
      cache[input.playlistKey] = record;
      saveHostCache(cache);
      this.activateWs(record);
      return { ok: true, record, filteredCount: Number(postJson.filteredCount || 0) };
    } catch {
      return { ok: false, error: 'network_error' };
    }
  }

  private activateWs(record: GroupHostSessionRecord): void {
    const sameActive =
      !this.stopped && this.activeRecord?.code === record.code && this.ws && this.ws.readyState <= WebSocket.OPEN;
    this.activeRecord = record;
    this.stopped = false;
    if (sameActive) {
      this.emit();
      return;
    }
    this.openSocket();
  }

  private openSocket(): void {
    if (this.stopped || !this.activeRecord) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.cleanupSocketOnly();
    const { code, hostToken } = this.activeRecord;
    let sock: WebSocket;
    try {
      sock = new WebSocket(`${toWsBase(this.apiBase)}/api/v2/group-live/ws?code=${encodeURIComponent(code)}`);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = sock;
    this.authenticated = false;

    sock.onopen = () => {
      if (this.ws !== sock || this.stopped) return;
      this.retryStep = 0;
      sock.send(JSON.stringify({ type: 'host_auth', hostToken }));
    };

    sock.onmessage = (ev) => {
      if (this.ws !== sock || typeof ev.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data) as Record<string, unknown>;
        if (msg.type === 'host_ok') {
          this.authenticated = true;
          this.memberCount = Number(msg.memberCount || 0);
          this.emit();
          if (this.latestDraftState) this.flushPushNow(true);
          this.startHeartbeat();
        } else if ((msg.type === 'presence' || msg.type === 'pong') && typeof msg.memberCount === 'number') {
          this.memberCount = msg.memberCount;
          this.emit();
        }
      } catch {}
    };

    sock.onclose = () => {
      if (this.ws !== sock) return;
      this.authenticated = false;
      this.emit();
      if (!this.stopped) this.scheduleReconnect();
    };
  }

  private startHeartbeat(): void {
    if (this.hbTimer) clearInterval(this.hbTimer);
    this.hbTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.authenticated) return;
      // Keep socket alive & refresh memberCount without overwriting DO's monotonic stateServerTs with stale posSec!
      this.ws.send(JSON.stringify({ type: 'ping' }));
    }, HOST_HEARTBEAT_MS);
    (this.hbTimer as unknown as { unref?: () => void })?.unref?.();
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const waitMs = Math.min(8000, 1000 * 2 ** Math.min(3, this.retryStep++));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, waitMs);
  }

  reportPlayback(state: Omit<GroupPlaybackState, 'rev'>, immediate = false): void {
    this.latestDraftState = state;
    this.latestDraftPerfMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!this.activeRecord || this.stopped) return;
    if (immediate) {
      if (this.pushTimer) clearTimeout(this.pushTimer);
      this.pushTimer = null;
      this.flushPushNow(false);
      return;
    }
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      this.flushPushNow(false);
    }, HOST_PUSH_DEBOUNCE_MS);
  }

  private flushPushNow(force: boolean): void {
    if (!this.latestDraftState || !this.ws || this.ws.readyState !== WebSocket.OPEN || !this.authenticated) return;
    this.revCounter += 1;
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsedSec =
      this.latestDraftState.status === 'playing' && this.latestDraftState.posSec > 0 && this.latestDraftPerfMs > 0
        ? Math.max(0, nowPerf - this.latestDraftPerfMs) / 1000
        : 0;
    const rawPos = this.latestDraftState.posSec + elapsedSec;
    const posSec =
      this.latestDraftState.durSec > 0 ? Math.min(this.latestDraftState.durSec, rawPos) : rawPos;
    try {
      this.ws.send(
        JSON.stringify({
          type: 'host_state',
          rev: this.revCounter,
          ...(force ? { force: true } : {}),
          ...this.latestDraftState,
          posSec,
        }),
      );
    } catch {}
  }

  private cleanupSocketOnly(): void {
    if (this.hbTimer) clearInterval(this.hbTimer);
    this.hbTimer = null;
    if (this.ws) {
      try {
        this.ws.close(1000, 'switch');
      } catch {}
      this.ws = null;
    }
    this.authenticated = false;
  }

  endSession(fallbackSongId = 'session_end'): void {
    const songId = this.latestDraftState?.songId || fallbackSongId;
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.authenticated && songId) {
      this.revCounter += 1;
      const endedDraft: Omit<GroupPlaybackState, 'rev'> = this.latestDraftState
        ? { ...this.latestDraftState, status: 'ended' }
        : {
            trackIdx: 0,
            songId,
            sourceKind: 'none',
            vid: '',
            status: 'ended',
            posSec: 0,
            durSec: 0,
          };
      this.latestDraftState = endedDraft;
      try {
        this.ws.send(
          JSON.stringify({
            type: 'host_state',
            rev: this.revCounter,
            force: true,
            ...endedDraft,
          }),
        );
      } catch {}
    }
    this.activeRecord = null;
    this.stop();
  }

  stop(): void {
    this.stopped = true;
    if (this.pushTimer) clearTimeout(this.pushTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.pushTimer = null;
    this.reconnectTimer = null;
    this.cleanupSocketOnly();
    this.memberCount = 0;
    this.emit();
  }
}

export { GroupMemberClient, type GroupMemberFrame } from './group-member-client.ts';
