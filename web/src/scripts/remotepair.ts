// 只凭数字遥控码（新电视页 6 位，旧的 4 位）找到大屏（D-220）：大屏挂在 Cloudflare Durable Objects 广播频道 pair:<遥控码>，
// 手机在 /remote 输入遥控码后进同一个频道问「谁在」，大屏回自己的歌单短码，手机跳到 /show/<短码>?r=<遥控码>。
import { openRelayChannel } from '../lib/relayChannel';

const name = (pin: string) => `pair:${pin}`;

/** 大屏：挂在 pair:<遥控码> 上，有人问就回歌单短码。 */
export function announcePin(_sb: unknown, pin: string, code: string, signal: AbortSignal) {
  const ch = openRelayChannel(name(pin));
  ch.on('broadcast', { event: 'who' }, () => { void ch.send({ type: 'broadcast', event: 'here', payload: { code } }); }).subscribe();
  signal.addEventListener('abort', () => { void ch.unsubscribe(); });
}

/** 手机：问遥控码对应的歌单短码，等 timeout 毫秒没人回就给 null。 */
export function findCode(_sb: unknown, pin: string, timeout = 5000): Promise<string | null> {
  return new Promise((resolve) => {
    const ch = openRelayChannel(name(pin));
    const done = (c: string | null) => { clearTimeout(timer); void ch.unsubscribe(); resolve(c); };
    const timer = setTimeout(() => done(null), timeout);
    ch.on('broadcast', { event: 'here' }, ({ payload }) => { if (typeof payload?.code === 'string') done(payload.code); })
      .subscribe((s) => { if (s === 'SUBSCRIBED') void ch.send({ type: 'broadcast', event: 'who', payload: {} }); });
  });
}
