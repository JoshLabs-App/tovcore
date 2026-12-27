import { DurableObject } from "cloudflare:workers";
import {
  checkJoin,
  MAX_MESSAGE_CHARS,
  MAX_TOPICS_PER_SOCKET,
  WINDOW_MS,
  type SeenStore,
} from "./limits.ts";

export interface Env {
  RELAY_HUB: DurableObjectNamespace<TovCoreRelayHub>;
}

type PhxFrame = {
  topic?: string;
  event?: string;
  payload?: Record<string, unknown>;
  ref?: string | null;
};

type SocketAttachment = {
  topics: string[];
  ip?: string;
};

/** 来源记录放在 DO 自带的 SQLite 里（睡眠 / 被回收后还在） */
function sqlSeenStore(sql: SqlStorage): SeenStore {
  sql.exec("CREATE TABLE IF NOT EXISTS seen (ip TEXT NOT NULL, topic TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (ip, topic))");
  return {
    has: (ip, topic, since) => sql.exec("SELECT 1 FROM seen WHERE ip = ? AND topic = ? AND ts >= ? LIMIT 1", ip, topic, since).toArray().length > 0,
    count: (ip, since) => Number(sql.exec("SELECT COUNT(*) AS n FROM seen WHERE ip = ? AND ts >= ?", ip, since).one().n),
    touch: (ip, topic, now) => void sql.exec("INSERT INTO seen (ip, topic, ts) VALUES (?, ?, ?) ON CONFLICT(ip, topic) DO UPDATE SET ts = excluded.ts", ip, topic, now),
    prune: (since) => void sql.exec("DELETE FROM seen WHERE ts < ?", since),
  };
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

/**
 * TovCore 实时遥控与投屏中继（Cloudflare Durable Objects + WebSocket Hibernation）。
 * 兼容 Phoenix v1 广播帧（phx_join / phx_leave / heartbeat / broadcast），
 * 纯 Cloudflare 实时中继，Web 与 Android/iOS 原生端共用同一频道互通。
 */
export class TovCoreRelayHub extends DurableObject<Env> {
  private seen: SeenStore;
  private lastPrune = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.seen = sqlSeenStore(ctx.storage.sql);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, ["client"]);
    server.serializeAttachment({ topics: [], ip: request.headers.get("cf-connecting-ip") || "unknown" } satisfies SocketAttachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string" || message === "ping") return;
    if (message.length > MAX_MESSAGE_CHARS) {
      ws.close(1009, "message too big");
      return;
    }
    let frame: PhxFrame;
    try {
      frame = JSON.parse(message) as PhxFrame;
    } catch {
      return;
    }
    const topic = typeof frame.topic === "string" ? frame.topic : "";
    const event = typeof frame.event === "string" ? frame.event : "";
    const ref = frame.ref ?? null;

    if (topic === "phoenix" && event === "heartbeat") {
      ws.send(JSON.stringify({ topic: "phoenix", event: "phx_reply", payload: { status: "ok", response: {} }, ref }));
      return;
    }

    const att = (ws.deserializeAttachment() as SocketAttachment | null) ?? { topics: [] };
    const topics = new Set(att.topics);

    if (event === "phx_join" && topic) {
      const now = Date.now();
      if (now - this.lastPrune > 60_000) {
        this.lastPrune = now;
        this.seen.prune(now - WINDOW_MS);
      }
      const refuse = (reason: string) =>
        ws.send(JSON.stringify({ topic, event: "phx_reply", payload: { status: "error", response: { reason } }, ref }));
      if (!topics.has(topic) && topics.size >= MAX_TOPICS_PER_SOCKET) return refuse("too_many_topics");
      if (checkJoin(this.seen, att.ip || "unknown", topic, now) !== "ok") return refuse("rate_limited");
      topics.add(topic);
      ws.serializeAttachment({ topics: [...topics], ip: att.ip } satisfies SocketAttachment);
      ws.send(JSON.stringify({ topic, event: "phx_reply", payload: { status: "ok", response: {} }, ref }));
      return;
    }

    if (event === "phx_leave" && topic) {
      topics.delete(topic);
      ws.serializeAttachment({ topics: [...topics], ip: att.ip } satisfies SocketAttachment);
      ws.send(JSON.stringify({ topic, event: "phx_reply", payload: { status: "ok", response: {} }, ref }));
      return;
    }

    // 没加入（或被拒绝加入）的频道不能发消息：否则可以不订阅、直接往别人的遥控码盲发指令
    if (event === "broadcast" && topic && frame.payload && topics.has(topic)) {
      const out = JSON.stringify({
        topic,
        event: "broadcast",
        payload: frame.payload,
        ref: null,
      });
      for (const peer of this.ctx.getWebSockets("client")) {
        if (peer === ws) continue;
        const peerAtt = peer.deserializeAttachment() as SocketAttachment | null;
        if (!peerAtt?.topics?.includes(topic)) continue;
        try {
          peer.send(out);
        } catch {
          /* ignore */
        }
      }
      if (ref != null) {
        ws.send(JSON.stringify({ topic, event: "phx_reply", payload: { status: "ok", response: {} }, ref }));
      }
    }
  }

  async webSocketClose(): Promise<void> {
    /* Hibernation cleans up socket automatically */
  }

  async webSocketError(): Promise<void> {
    /* Hibernation cleans up socket automatically */
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return new Response(JSON.stringify({ ok: true, service: "tovcore-tv-relay" }), {
        headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS },
      });
    }
    if (url.pathname === "/realtime/v1/websocket" || url.pathname === "/ws") {
      const hub = env.RELAY_HUB.getByName("global-v1");
      return hub.fetch(request);
    }
    return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
  },
};
