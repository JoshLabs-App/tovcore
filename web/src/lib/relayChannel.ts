// Cloudflare Durable Objects 广播频道（替代 Cloudflare Realtime）：
// 与 Android/iOS 原生端共用同一 Phoenix v1 JSON 协议，纯原生 WebSocket，零第三方 SDK。

export const TOVCORE_RELAY_WS = "wss://relay.tovcore.com/realtime/v1/websocket";

export type RelayStatus = "SUBSCRIBED" | "CHANNEL_ERROR" | "TIMED_OUT" | "CLOSED";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BroadcastHandler = (msg: { payload: any }) => void;

export interface RelayChannel {
  on(type: "broadcast", filter: { event: string }, cb: BroadcastHandler): RelayChannel;
  subscribe(cb?: (status: RelayStatus) => void): RelayChannel;
  send(msg: { type: "broadcast"; event: string; payload: object }): Promise<string>;
  unsubscribe(): Promise<void>;
}

export function openRelayChannel(name: string): RelayChannel {
  const topic = `realtime:${name}`;
  const listeners = new Map<string, BroadcastHandler[]>();
  let ws: WebSocket | null = null;
  let refSeq = 1;
  let hbTimer: ReturnType<typeof setInterval> | null = null;
  let closed = false;
  let statusCb: ((status: RelayStatus) => void) | undefined;

  const stopHeartbeat = () => {
    if (hbTimer != null) {
      clearInterval(hbTimer);
      hbTimer = null;
    }
  };

  const ch: RelayChannel = {
    on(_type, filter, cb) {
      const list = listeners.get(filter.event) ?? [];
      list.push(cb);
      listeners.set(filter.event, list);
      return ch;
    },

    subscribe(cb) {
      statusCb = cb;
      if (closed) return ch;
      try {
        ws = new WebSocket(TOVCORE_RELAY_WS);
      } catch {
        statusCb?.("CHANNEL_ERROR");
        return ch;
      }

      ws.onopen = () => {
        if (closed || !ws) return;
        const ref = String(refSeq++);
        ws.send(JSON.stringify({ topic, event: "phx_join", payload: {}, ref }));
        stopHeartbeat();
        hbTimer = setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ topic: "phoenix", event: "heartbeat", payload: {}, ref: String(refSeq++) }));
          }
        }, 25_000);
      };

      ws.onmessage = (ev) => {
        if (closed || typeof ev.data !== "string") return;
        let frame: { topic?: string; event?: string; payload?: Record<string, unknown> };
        try {
          frame = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (frame.topic !== topic) return;
        if (frame.event === "phx_reply" && (frame.payload as { status?: string } | undefined)?.status === "ok") {
          statusCb?.("SUBSCRIBED");
          return;
        }
        if (frame.event === "broadcast" && frame.payload) {
          const evName = String(frame.payload.event ?? "");
          const payload = (frame.payload.payload as Record<string, unknown> | undefined) ?? {};
          const cbs = listeners.get(evName);
          if (cbs) for (const fn of cbs) fn({ payload });
        }
      };

      ws.onerror = () => {
        if (!closed) statusCb?.("CHANNEL_ERROR");
      };

      ws.onclose = () => {
        stopHeartbeat();
        if (!closed) statusCb?.("CLOSED");
      };

      return ch;
    },

    async send(msg) {
      if (!ws || ws.readyState !== WebSocket.OPEN) return "error";
      try {
        ws.send(
          JSON.stringify({
            topic,
            event: "broadcast",
            payload: { type: "broadcast", event: msg.event, payload: msg.payload },
            ref: String(refSeq++),
          }),
        );
        return "ok";
      } catch {
        return "error";
      }
    },

    async unsubscribe() {
      closed = true;
      stopHeartbeat();
      if (ws) {
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ topic, event: "phx_leave", payload: {}, ref: String(refSeq++) }));
          }
          ws.close(1000, "unsubscribe");
        } catch {
          /* ignore */
        }
        ws = null;
      }
    },
  };

  return ch;
}
