// 电视遥控中继的滥用限制（纯逻辑，不依赖 Cloudflare 运行时，能在 node 里直接测）。
// 背景：遥控码只有几位数字，中继又没有登录；有人可以逐个码去试，订阅到别人电视的频道、发遥控指令。
// 办法：同一个来源（IP）在一个时间窗内能「新开」的频道数有上限——正常使用一个来源只会碰几个频道
// （自己的配对频道、遥控频道、同账号发现频道），而逐个猜码需要碰成千上万个。超过后暂时拒绝新开频道。
// 已经在用的频道不受影响；窗口过了自动恢复。

/** 一条连接最多同时订阅几个频道（正常每条连接只订 1 个） */
export const MAX_TOPICS_PER_SOCKET = 8;
/** 单条消息上限（歌单投屏的 JSON 通常不到 20KB） */
export const MAX_MESSAGE_CHARS = 128 * 1024;
/** 窗口：10 分钟 */
export const WINDOW_MS = 10 * 60 * 1000;
/** 同一来源一个窗口内最多新开多少个不同的频道（一个教会共用一个出口 IP 时也够 20 台电视同时开） */
export const MAX_NEW_TOPICS_PER_IP = 60;

export interface SeenStore {
  /** 这个来源在窗口内是否已经用过这个频道 */
  has(ip: string, topic: string, since: number): boolean;
  /** 这个来源在窗口内用过多少个不同频道 */
  count(ip: string, since: number): number;
  /** 记一笔（已有就刷新时间） */
  touch(ip: string, topic: string, now: number): void;
  /** 清掉窗口外的旧记录 */
  prune(since: number): void;
}

export function memorySeenStore(): SeenStore {
  const m = new Map<string, number>();
  const key = (ip: string, topic: string) => `${ip}\u0000${topic}`;
  return {
    has: (ip, topic, since) => (m.get(key(ip, topic)) ?? 0) >= since,
    count(ip, since) {
      let n = 0;
      const p = `${ip}\u0000`;
      for (const [k, t] of m) if (k.startsWith(p) && t >= since) n++;
      return n;
    },
    touch: (ip, topic, now) => void m.set(key(ip, topic), now),
    prune(since) {
      for (const [k, t] of m) if (t < since) m.delete(k);
    },
  };
}

export type JoinVerdict = 'ok' | 'rate_limited';

/** 来源 ip 想加入频道 topic：已经用过的放行；新频道超过上限就拒绝（并且不记账，窗口过后恢复） */
export function checkJoin(store: SeenStore, ip: string, topic: string, now: number): JoinVerdict {
  const since = now - WINDOW_MS;
  if (store.has(ip, topic, since)) {
    store.touch(ip, topic, now);
    return 'ok';
  }
  if (store.count(ip, since) >= MAX_NEW_TOPICS_PER_IP) return 'rate_limited';
  store.touch(ip, topic, now);
  return 'ok';
}
