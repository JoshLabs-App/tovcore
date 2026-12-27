import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CloudSessionManager } from '../bundle/src/cloud-sync.ts';

// 邮件「确认登录」+ 三选一配对：客户端发码拿 pendingId/pick，轮询 409 继续、200 登进、401 停止
test('email link client: request returns pendingId/pick; poll 409 pending → 200 ok → 401 expired', async () => {
  const replies: Array<[number, unknown]> = [
    [200, { ok: true, pendingId: 'p'.repeat(43), pick: 22 }],
    [409, { code: 'link_pending' }],
    [200, { access_token: 'a', refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'u1', email: 'a@b.c' } }],
    [401, { code: 'link_login_expired' }],
  ];
  const bodies: unknown[] = [];
  const fetchImpl = (async (_u: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    const [status, json] = replies.shift()!;
    return new Response(JSON.stringify(json), { status });
  }) as unknown as typeof fetch;
  const m = new CloudSessionManager({ fetchImpl, apiBase: 'https://x' });
  const r = await m.requestEmailOtp('A@B.C');
  assert.equal(r.pick, 22);
  assert.equal((await m.checkEmailLink(r.pendingId!)).state, 'pending');
  const ok = await m.checkEmailLink(r.pendingId!);
  assert.equal(ok.state, 'ok');
  assert.equal(m.current?.userId, 'u1');
  assert.equal((await m.checkEmailLink(r.pendingId!)).state, 'expired');
  assert.equal((bodies[1] as { pendingId: string }).pendingId, 'p'.repeat(43));
});

// 看到 O-63：服务器一时出错不算链接失效；同一台设备报固定编号才能 2 分钟内再领
test('email link client: 5xx / 429 / 断网都接着等；设备编号固定', async () => {
  const ls = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v) };
  const ids: string[] = [];
  for (const status of [503, 429, 0]) {
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      ids.push(JSON.parse(String(init.body)).deviceId);
      if (!status) throw new Error('offline');
      return new Response('{}', { status });
    }) as unknown as typeof fetch;
    assert.equal((await new CloudSessionManager({ fetchImpl, apiBase: 'https://x' }).checkEmailLink('p')).state, 'pending');
  }
  assert.match(ids[0]!, /^tovcore-/);
  assert.equal(new Set(ids).size, 1);
});

test('登录界面不自己轮询：只有 app/email-login.ts 去领会话，启动时接着等，回跳票据会兑换', () => {
  const read = (f: string) => readFileSync(new URL(`../bundle/src/app/${f}`, import.meta.url), 'utf8');
  for (const f of ['methods-03.ts', 'methods-05.ts', 'methods-10.ts']) assert.doesNotMatch(read(f), /checkEmailLink/, f);
  assert.match(read('methods-01.ts'), /resumeEmailLogin\(this\)/);
  assert.match(read('deep-link.ts'), /signInWithTicket\(app, ticket\)/);
});
