/**
 * TovCore V2 — TV Web Cast Client (wss://relay.tovcore.com/realtime/v1/websocket)
 *
 * Wire-compatible with web/src/lib/relayChannel.ts & web/src/scripts/tv-cast.ts:
 * - Same-account discovery via realtime:tvu:<uid> (broadcast event "who" -> "here")
 * - 4/6-digit PIN pairing check via realtime:pair:<pin> (broadcast event "ping" -> "pong")
 * - Playlist cast & remote playback control via realtime:tvr:<pin> (event "cmd", { a: "play", v: JSON })
 */
import { cleanExtMap, isYtExtId, ytExtVid, type ExtTrackMap } from '../../../web/src/lib/ext-tracks.ts';
import { isTvPin } from '../../../web/src/lib/tv-pin.ts';
import type { PlaylistPlanV2 } from '../../shared/protocol.ts';

export const TOVCORE_RELAY_WS = 'wss://relay.tovcore.com/realtime/v1/websocket';

export interface TvCastDevice {
  pin: string;
  label: string;
}

export interface TvCastState {
  title: string;
  artist: string;
  playing: boolean;
  name?: string;
}

export interface TvCastTargetV2 {
  name: string;
  songIds: string[];
  plan?: PlaylistPlanV2;
  startIndex?: number;
}

interface RelayHandle {
  send(event: string, payload: Record<string, unknown>): void;
  close(): void;
}

function openRelay(
  channelName: string,
  handlers: {
    onSubscribed?: () => void;
    onBroadcast?: (event: string, payload: Record<string, unknown>) => void;
    onError?: () => void;
  },
): RelayHandle {
  const topic = `realtime:${channelName}`;
  let refSeq = 1;
  let closed = false;
  let hb: ReturnType<typeof setInterval> | null = null;
  let ws: WebSocket | null = null;

  try {
    ws = new WebSocket(TOVCORE_RELAY_WS);
  } catch {
    handlers.onError?.();
    return { send: () => {}, close: () => {} };
  }

  ws.onopen = () => {
    if (closed || !ws) return;
    ws.send(JSON.stringify({ topic, event: 'phx_join', payload: {}, ref: String(refSeq++) }));
    hb = setInterval(() => {
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(refSeq++) }));
      }
    }, 25_000);
  };

  ws.onmessage = (ev) => {
    if (closed || typeof ev.data !== 'string') return;
    let frame: { topic?: string; event?: string; payload?: Record<string, unknown> };
    try {
      frame = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (frame.topic !== topic) return;
    if (frame.event === 'phx_reply' && (frame.payload as { status?: string } | undefined)?.status === 'ok') {
      handlers.onSubscribed?.();
      return;
    }
    if (frame.event === 'broadcast' && frame.payload) {
      const evName = String(frame.payload.event ?? '');
      const data = (frame.payload.payload as Record<string, unknown> | undefined) ?? {};
      handlers.onBroadcast?.(evName, data);
    }
  };

  ws.onerror = () => {
    if (!closed) handlers.onError?.();
  };

  return {
    send(event: string, payload: Record<string, unknown>) {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      ws.send(
        JSON.stringify({
          topic,
          event: 'broadcast',
          payload: { type: 'broadcast', event, payload },
          ref: String(refSeq++),
        }),
      );
    },
    close() {
      closed = true;
      if (hb) clearInterval(hb);
      if (ws) {
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ topic, event: 'phx_leave', payload: {}, ref: String(refSeq++) }));
          }
          ws.close(1000, 'close');
        } catch {}
        ws = null;
      }
    },
  };
}

export function buildTvCastPayload(target: TvCastTargetV2): string {
  const ids = target.songIds.filter(Boolean);
  const idSet = new Set(ids);
  const vids: Record<string, string> = {};
  if (target.plan?.videos) {
    for (const [k, v] of Object.entries(target.plan.videos)) {
      if (idSet.has(k) && v) vids[k] = v;
    }
  }
  for (const id of ids) {
    if (isYtExtId(id) && !vids[id]) vids[id] = ytExtVid(id);
  }
  const rawExt: ExtTrackMap = {};
  if (target.plan?.ext) {
    for (const [k, v] of Object.entries(target.plan.ext)) {
      if (idSet.has(k) && v) rawExt[k] = v;
    }
  }
  const ext = cleanExtMap(rawExt);
  return JSON.stringify({
    ids,
    i: Math.max(0, Math.min(target.startIndex ?? 0, Math.max(0, ids.length - 1))),
    ...(Object.keys(vids).length ? { vids } : {}),
    ...(ext ? { ext } : {}),
  });
}

export function verifyTvPin(pin: string, timeoutMs = 4500): Promise<'radio' | 'show' | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val: 'radio' | 'show' | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      h.close();
      resolve(val);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    const h = openRelay(`pair:${pin}`, {
      onSubscribed: () => h.send('ping', {}),
      onBroadcast: (ev, p) => {
        if (ev === 'pong') {
          done(p.kind === 'show' ? 'show' : 'radio');
        }
      },
      onError: () => done(null),
    });
  });
}

export class TvCastSession {
  private deviceCh: RelayHandle | null = null;
  private castCh: RelayHandle | null = null;
  public activePin = '';

  discoverAccountTvs(userId: string, onDevice: (d: TvCastDevice) => void): void {
    this.deviceCh?.close();
    const seen = new Set<string>();
    this.deviceCh = openRelay(`tvu:${userId}`, {
      onSubscribed: () => this.deviceCh?.send('who', {}),
      onBroadcast: (ev, p) => {
        if (ev !== 'here') return;
        const pin = typeof p.pin === 'string' ? p.pin : '';
        if (!isTvPin(pin) || seen.has(pin)) return;
        seen.add(pin);
        const label = typeof p.name === 'string' && p.name ? p.name : `TV ${pin}`;
        onDevice({ pin, label });
      },
    });
  }

  async castToPin(
    pin: string,
    target: TvCastTargetV2,
    onState: (st: TvCastState) => void,
    verifyFirst = true,
  ): Promise<{ ok: boolean; error?: string }> {
    if (!isTvPin(pin)) return { ok: false, error: '请输入电视屏幕上显示的数字遥控码' };
    if (!target.songIds.length) return { ok: false, error: '当前没有可投放的歌曲' };

    if (verifyFirst) {
      const kind = await verifyTvPin(pin);
      if (!kind) {
        return { ok: false, error: '没找到这台电视：请确认电视浏览器已打开 tovcore.com/tv 并核对屏幕上的数字码（重新打开电视页后码会变成 6 位新码）' };
      }
      if (kind !== 'radio') {
        return { ok: false, error: '该码处于静默歌词投屏页，请在电视打开 tovcore.com/tv' };
      }
    }

    this.castCh?.close();
    this.activePin = pin;
    const payloadStr = buildTvCastPayload(target);

    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve({ ok: false, error: '连接电视超时，请重试' });
        }
      }, 6000);

      const ch = openRelay(`tvr:${pin}`, {
        onSubscribed: () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          ch.send('cmd', { a: 'play', v: payloadStr });
          setTimeout(() => ch.send('cmd', { a: 'hello' }), 400);
          resolve({ ok: true });
        },
        onBroadcast: (ev, p) => {
          if (ev !== 'state') return;
          onState({
            title: typeof p.t === 'string' ? p.t : '',
            artist: typeof p.a === 'string' ? p.a : '',
            playing: Boolean(p.p),
            name: typeof p.name === 'string' ? p.name : undefined,
          });
        },
        onError: () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve({ ok: false, error: '中继连接失败，请检查网络' });
          }
        },
      });
      this.castCh = ch;
    });
  }

  sendCommand(cmd: 'prev' | 'toggle' | 'next' | 'cc' | 'lyrics'): void {
    this.castCh?.send('cmd', { a: cmd });
  }

  close(): void {
    this.deviceCh?.close();
    this.deviceCh = null;
    this.castCh?.close();
    this.castCh = null;
    this.activePin = '';
  }
}
