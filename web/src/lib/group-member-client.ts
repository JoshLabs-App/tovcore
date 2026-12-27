import {
  GROUP_LIVE_API_BASE,
  type GroupPlaybackState,
  type GroupSessionPublicResponse,
} from './group-sync-math.ts';

const MEMBER_PING_MS = 15000;

export interface GroupMemberFrame {
  state: GroupPlaybackState | null;
  elapsedMs: number;
  recvPerfMs: number;
  hostOnline: boolean;
  memberCount: number;
  connected: boolean;
}

export interface GroupMemberHandlers {
  apiBase?: string;
  onSessionLoaded: (res: GroupSessionPublicResponse) => void;
  onPlaylistUpdated: (patch: {
    title: string;
    theme: string;
    scripture: string;
    songs: GroupSessionPublicResponse['songs'];
  }) => void;
  onSyncFrame: (frame: GroupMemberFrame) => void;
  onEndedOrError: (kind: 'not_found' | 'expired' | 'network') => void;
}

function toWsBase(httpBase: string): string {
  return httpBase.replace(/^http/i, 'ws').replace(/\/+$/, '');
}

/** 组员端订阅状态机：拉快照、连接 DO、丢弃旧 rev 乱序帧、处理歌单热更新与切回前台 resync */
export class GroupMemberClient {
  private readonly apiBase: string;
  private readonly code: string;
  private readonly handlers: GroupMemberHandlers;
  private ws: WebSocket | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private retryStep = 0;
  private closed = false;
  private lastRev = -1;
  private hostOnline = false;
  private memberCount = 1;

  constructor(code: string, handlers: GroupMemberHandlers) {
    this.code = code.toLowerCase();
    this.handlers = handlers;
    this.apiBase = (handlers.apiBase || GROUP_LIVE_API_BASE).replace(/\/+$/, '');
  }

  async start(): Promise<void> {
    try {
      const res = await fetch(`${this.apiBase}/api/v2/group-live/sessions/${encodeURIComponent(this.code)}`);
      if (res.status === 410) return this.handlers.onEndedOrError('expired');
      if (res.status === 404) return this.handlers.onEndedOrError('not_found');
      const data = (await res.json()) as GroupSessionPublicResponse;
      if (!res.ok || !data.ok) return this.handlers.onEndedOrError('network');
      this.handlers.onSessionLoaded(data);
      if (data.state) {
        this.lastRev = data.state.rev;
        this.handlers.onSyncFrame({
          state: data.state,
          elapsedMs: 0,
          recvPerfMs: performance.now(),
          hostOnline: false,
          memberCount: 1,
          connected: false,
        });
      }
      this.connectWs();
    } catch {
      this.handlers.onEndedOrError('network');
    }
  }

  private connectWs(): void {
    if (this.closed) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
    }
    let sock: WebSocket;
    try {
      sock = new WebSocket(`${toWsBase(this.apiBase)}/api/v2/group-live/ws?code=${encodeURIComponent(this.code)}`);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = sock;

    sock.onopen = () => {
      if (this.ws !== sock || this.closed) return;
      this.retryStep = 0;
      try {
        sock.send(JSON.stringify({ type: 'resync' }));
      } catch {}
      this.pingTimer = setInterval(() => {
        if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: 'ping' }));
      }, MEMBER_PING_MS);
      (this.pingTimer as unknown as { unref?: () => void })?.unref?.();
    };

    sock.onmessage = (ev) => {
      if (this.ws !== sock || typeof ev.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data) as Record<string, unknown>;
        if (msg.type === 'sync') {
          const st = (msg.state as GroupPlaybackState | null) ?? null;
          if (typeof msg.hostOnline === 'boolean') this.hostOnline = msg.hostOnline;
          if (typeof msg.memberCount === 'number') this.memberCount = msg.memberCount;
          if (st && st.rev < this.lastRev) return;
          if (st) this.lastRev = st.rev;
          this.handlers.onSyncFrame({
            state: st,
            elapsedMs: Math.max(0, Number(msg.elapsedMs || 0)),
            recvPerfMs: performance.now(),
            hostOnline: this.hostOnline,
            memberCount: this.memberCount,
            connected: true,
          });
        } else if (msg.type === 'presence') {
          if (typeof msg.hostOnline === 'boolean') this.hostOnline = msg.hostOnline;
          if (typeof msg.memberCount === 'number') this.memberCount = msg.memberCount;
          this.handlers.onSyncFrame({
            state: null,
            elapsedMs: 0,
            recvPerfMs: performance.now(),
            hostOnline: this.hostOnline,
            memberCount: this.memberCount,
            connected: true,
          });
        } else if (msg.type === 'playlist_updated' && msg.songs) {
          this.handlers.onPlaylistUpdated({
            title: String(msg.title || ''),
            theme: String(msg.theme || ''),
            scripture: String(msg.scripture || ''),
            songs: msg.songs as GroupSessionPublicResponse['songs'],
          });
        }
      } catch {}
    };

    sock.onclose = () => {
      if (this.ws !== sock || this.closed) return;
      this.scheduleReconnect();
    };
  }

  resyncNow(): void {
    if (this.closed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'resync' }));
        return;
      } catch {}
    }
    this.connectWs();
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer) return;
    const waitMs = Math.min(6000, 800 * 2 ** Math.min(3, this.retryStep++));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectWs();
    }, waitMs);
  }

  destroy(): void {
    this.closed = true;
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.ws) {
      try {
        this.ws.close(1000, 'leave');
      } catch {}
      this.ws = null;
    }
  }
}
