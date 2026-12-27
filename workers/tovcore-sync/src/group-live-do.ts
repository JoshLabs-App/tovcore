import { utf8ByteLen } from '../../../v2/shared/ext-tracks.ts';
import {
  MAX_WS_CONN_PER_ROOM,
  MAX_WS_FRAME_BYTES,
  type GroupPlaybackState,
} from './group-live.ts';
import {
  sha256Hex,
  type DurableObjectStateLike,
  type SyncEnv,
} from './types.ts';

interface SocketAttachment {
  mode: 'legacy' | 'group';
  code?: string;
  role?: 'host' | 'member';
}

interface PersistedGroupState {
  state: GroupPlaybackState;
  stateServerTs: number;
}

interface PersistedGroupMeta {
  code: string;
  hostTokenHash: string;
}

const YT_VID_RE = /^[A-Za-z0-9_-]{11}$/;

function upgradeWsResponse(client: WebSocket): Response {
  try {
    return new Response(null, { status: 101, webSocket: client } as unknown as ResponseInit);
  } catch {
    const r = new Response(null, { status: 200 });
    Object.defineProperty(r, "status", { value: 101 });
    Object.defineProperty(r, "webSocket", { value: client });
    return r;
  }
}

export class TovCoreLiveHub {
  private readonly state: DurableObjectStateLike;
  private readonly env?: SyncEnv;
  private readonly attachments = new WeakMap<WebSocket, SocketAttachment>();
  private readonly closedSockets = new WeakSet<WebSocket>();
  private readonly guestMsgTimes = new WeakMap<WebSocket, number[]>();

  private cachedMeta: PersistedGroupMeta | null = null;
  private cachedSnap: PersistedGroupState | null = null;
  private snapLoaded = false;
  private lastD1FlushMs = 0;
  private lastD1SongKey = '';

  constructor(state: DurableObjectStateLike, env?: SyncEnv) {
    this.state = state;
    this.env = env;
  }

  private setAttachment(ws: WebSocket, att: SocketAttachment): void {
    this.attachments.set(ws, att);
    try {
      ws.serializeAttachment?.(att);
    } catch {}
  }

  private getAttachment(ws: WebSocket): SocketAttachment {
    const mem = this.attachments.get(ws);
    if (mem) return mem;
    try {
      const raw = ws.deserializeAttachment?.() as SocketAttachment | undefined;
      if (raw && (raw.mode === 'group' || raw.mode === 'legacy')) {
        this.attachments.set(ws, raw);
        return raw;
      }
    } catch {}
    return { mode: 'legacy' };
  }

  private activeGroupSockets(): WebSocket[] {
    return this.state
      .getWebSockets()
      .filter((s) => !this.closedSockets.has(s) && this.getAttachment(s).mode === 'group');
  }

  private hasHost(): boolean {
    return this.activeGroupSockets().some((s) => this.getAttachment(s).role === 'host');
  }

  private countMembers(): number {
    return this.activeGroupSockets().filter((s) => this.getAttachment(s).role !== 'host').length;
  }

  private async ensureMeta(fallbackCode?: string): Promise<PersistedGroupMeta | null> {
    if (this.cachedMeta) return this.cachedMeta;
    const stored = await this.state.storage?.get<PersistedGroupMeta>('grp_meta');
    if (stored?.code && stored.hostTokenHash) {
      this.cachedMeta = stored;
      return stored;
    }
    if (fallbackCode && this.env?.DB) {
      const row = await this.env.DB.prepare(
        'SELECT code, host_token_hash FROM tovcore_group_sessions WHERE code = ? LIMIT 1',
      )
        .bind(fallbackCode)
        .first<{ code: string; host_token_hash: string }>();
      if (row) {
        this.cachedMeta = { code: row.code, hostTokenHash: row.host_token_hash };
        await this.state.storage?.put('grp_meta', this.cachedMeta);
        return this.cachedMeta;
      }
    }
    return null;
  }

  private async ensureSnap(): Promise<PersistedGroupState | null> {
    if (this.snapLoaded) return this.cachedSnap;
    this.snapLoaded = true;
    const stored = await this.state.storage?.get<PersistedGroupState>('grp_state');
    if (stored?.state && typeof stored.stateServerTs === 'number') {
      this.cachedSnap = stored;
    }
    return this.cachedSnap;
  }

  private sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
    try {
      ws.send(JSON.stringify(payload));
    } catch {}
  }

  private broadcastGroup(payload: Record<string, unknown>, exclude?: WebSocket): void {
    const raw = JSON.stringify(payload);
    for (const peer of this.activeGroupSockets()) {
      if (peer !== exclude) {
        try {
          peer.send(raw);
        } catch {}
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Internal hook called by PUT /api/v2/group-live/sessions/:code
    if (url.pathname === '/internal/playlist-updated' && request.method === 'POST') {
      const data = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (data) {
        this.broadcastGroup({
          type: 'playlist_updated',
          code: data.code,
          title: data.title,
          theme: data.theme,
          scripture: data.scripture,
          songs: data.songs,
          updatedAt: data.updatedAt,
          expiresAt: data.expiresAt,
        });
      }
      return new Response('ok', { status: 200 });
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }

    const groupCode = request.headers.get('X-Internal-Group-Code')?.trim() || '';
    if (!groupCode) {
      // Legacy room mode (/v2/live/ws?room=...)
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.state.acceptWebSocket(server!);
      this.setAttachment(server!, { mode: 'legacy' });
      return upgradeWsResponse(client!);
    }

    if (this.activeGroupSockets().length >= MAX_WS_CONN_PER_ROOM) {
      return new Response('Room full', { status: 503 });
    }

    const tokenHash = request.headers.get('X-Internal-Token-Hash')?.trim() || '';
    if (tokenHash) {
      this.cachedMeta = { code: groupCode, hostTokenHash: tokenHash };
      await this.state.storage?.put('grp_meta', this.cachedMeta);
    }

    const snap = await this.ensureSnap();
    const initialStateHdr = request.headers.get('X-Internal-Initial-State');
    if (!snap && initialStateHdr) {
      try {
        const parsed = JSON.parse(decodeURIComponent(initialStateHdr)) as GroupPlaybackState;
        if (parsed && typeof parsed.rev === 'number') {
          this.cachedSnap = { state: parsed, stateServerTs: Date.now() };
          await this.state.storage?.put('grp_state', this.cachedSnap);
        }
      } catch {}
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server!);
    this.setAttachment(server!, { mode: 'group', code: groupCode, role: 'member' });

    const cur = this.cachedSnap;
    const now = Date.now();
    this.sendJson(server!, {
      type: 'sync',
      state: cur?.state ?? null,
      elapsedMs: cur?.state ? Math.max(0, now - cur.stateServerTs) : 0,
      hostOnline: this.hasHost(),
      memberCount: this.countMembers(),
    });
    this.broadcastGroup(
      { type: 'presence', hostOnline: this.hasHost(), memberCount: this.countMembers() },
      server!,
    );

    return upgradeWsResponse(client!);
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
    if (utf8ByteLen(text) > MAX_WS_FRAME_BYTES) return;

    const att = this.getAttachment(ws);
    if (att.mode === 'legacy') {
      for (const peer of this.state.getWebSockets()) {
        if (peer !== ws && !this.closedSockets.has(peer) && this.getAttachment(peer).mode === 'legacy') {
          try {
            peer.send(text);
          } catch {}
        }
      }
      return;
    }

    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;
    const now = Date.now();

    // First-frame or reconnect host authentication
    if (msg.type === 'host_auth') {
      const hostToken = typeof msg.hostToken === 'string' ? msg.hostToken.trim() : '';
      const meta = await this.ensureMeta(att.code);
      if (!hostToken || !meta?.hostTokenHash) {
        this.sendJson(ws, { type: 'auth_error', error: 'invalid_host_token' });
        return;
      }
      const candidateHash = await sha256Hex(hostToken);
      if (candidateHash !== meta.hostTokenHash) {
        this.sendJson(ws, { type: 'auth_error', error: 'invalid_host_token' });
        return;
      }
      this.setAttachment(ws, { mode: 'group', code: meta.code, role: 'host' });
      const memberCount = this.countMembers();
      this.sendJson(ws, { type: 'host_ok', code: meta.code, memberCount });
      this.broadcastGroup({ type: 'presence', hostOnline: true, memberCount }, ws);
      return;
    }

    // Strict anti-hijack: non-host sockets can ONLY send `ping` or `resync` (<= 2 msg/s)
    if (att.role !== 'host') {
      const times = (this.guestMsgTimes.get(ws) ?? []).filter((t) => now - t < 1000);
      if (times.length >= 2) {
        this.guestMsgTimes.set(ws, times);
        return;
      }
      times.push(now);
      this.guestMsgTimes.set(ws, times);

      if (msg.type === 'ping') {
        this.sendJson(ws, { type: 'pong', serverNow: now });
      } else if (msg.type === 'resync') {
        const cur = await this.ensureSnap();
        const ts = Date.now();
        this.sendJson(ws, {
          type: 'sync',
          state: cur?.state ?? null,
          elapsedMs: cur?.state ? Math.max(0, ts - cur.stateServerTs) : 0,
          hostOnline: this.hasHost(),
          memberCount: this.countMembers(),
        });
      }
      // Silently drop any host_state / playlist_updated / control frames from non-host!
      return;
    }

    // Authenticated host messages
    if (msg.type === 'ping') {
      this.sendJson(ws, { type: 'pong', serverNow: now, memberCount: this.countMembers() });
      return;
    }

    if (msg.type === 'host_state') {
      const prev = await this.ensureSnap();
      const rawRev = Math.floor(Number(msg.rev) || 0);
      const prevRev = prev?.state.rev ?? 0;
      if (rawRev <= prevRev && !msg.force) return;
      const rev = rawRev > prevRev ? rawRev : prevRev + 1;

      const trackIdx = Math.max(0, Math.min(49, Math.floor(Number(msg.trackIdx) || 0)));
      const songId = typeof msg.songId === 'string' ? msg.songId.trim().slice(0, 64) : '';
      if (!songId) return;
      const sourceKind =
        msg.sourceKind === 'youtube' || msg.sourceKind === 'mp3' || msg.sourceKind === 'none'
          ? msg.sourceKind
          : 'youtube';
      const rawVid = typeof msg.vid === 'string' ? msg.vid.trim() : '';
      const vid = YT_VID_RE.test(rawVid) ? rawVid : '';
      const status =
        msg.status === 'playing' || msg.status === 'paused' || msg.status === 'ended'
          ? msg.status
          : 'paused';
      const rawPos = Number(msg.posSec);
      const rawDur = Number(msg.durSec);
      const posSec = Number.isFinite(rawPos) && rawPos >= 0 ? Math.round(rawPos * 100) / 100 : 0;
      const durSec = Number.isFinite(rawDur) && rawDur >= 0 ? Math.round(rawDur * 100) / 100 : 0;

      const nextState: GroupPlaybackState = {
        rev,
        trackIdx,
        songId,
        sourceKind,
        vid,
        status,
        posSec,
        durSec,
      };
      const stateServerTs = Date.now();
      this.cachedSnap = { state: nextState, stateServerTs };
      this.snapLoaded = true;
      await this.state.storage?.put('grp_state', this.cachedSnap);

      const songKey = `${songId}:${status}`;
      if (this.env?.DB && att.code && (songKey !== this.lastD1SongKey || stateServerTs - this.lastD1FlushMs >= 8000)) {
        this.lastD1SongKey = songKey;
        this.lastD1FlushMs = stateServerTs;
        const p = this.env.DB.prepare(
          'UPDATE tovcore_group_sessions SET state_json = ?, updated_at = ? WHERE code = ?',
        )
          .bind(JSON.stringify(nextState), stateServerTs, att.code)
          .run()
          .catch(() => {});
        this.state.waitUntil?.(p);
      }

      this.broadcastGroup(
        {
          type: 'sync',
          state: nextState,
          elapsedMs: 0,
          hostOnline: true,
          memberCount: this.countMembers(),
        },
        ws,
      );
    }
  }

  webSocketClose(ws: WebSocket): void {
    this.closedSockets.add(ws);
    const att = this.getAttachment(ws);
    if (att.mode === 'group') {
      this.broadcastGroup({
        type: 'presence',
        hostOnline: this.hasHost(),
        memberCount: this.countMembers(),
      });
    }
  }

  webSocketError(ws: WebSocket): void {
    this.webSocketClose(ws);
  }
}
