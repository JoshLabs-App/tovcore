import assert from 'node:assert/strict';
import test from 'node:test';
import { handleOwnerMetrics, torontoDayRange } from '../src/owner-metrics.ts';
import type { SyncEnv } from '../src/types.ts';

function fakeDb(rows: Record<string, string[]>): SyncEnv['DB'] {
  return {
    prepare(sql: string) {
      const key = Object.keys(rows).find((k) => sql.includes(k)) || '';
      const stmt = {
        bind: () => stmt,
        all: async () => (sql.includes('COUNT(*)') ? { results: [{ n: 1 }] } : { results: (rows[key] || []).map((u) => ({ u })) }),
        first: async () => null,
        run: async () => ({}),
      };
      return stmt;
    },
    batch: async () => [],
  } as unknown as SyncEnv['DB'];
}

test('多伦多日范围：冬令时 24 小时、夏令时切换日 23 小时', () => {
  const [a, b] = torontoDayRange('2026-12-24');
  assert.equal(new Date(a).toISOString(), '2026-12-24T05:00:00.000Z');
  assert.equal(b - a, 24 * 3600 * 1000);
  const [c, d] = torontoDayRange('2026-03-08');
  assert.equal(d - c, 23 * 3600 * 1000);
});

test('指标接口：无令牌 404；有令牌只返回数量，登录与播放取并集', async () => {
  const env = {
    METRICS_TOKEN: 'secret-token',
    DB: fakeDb({
      'tovcore_sessions WHERE created_at': ['u1'],
      'tovcore_sessions WHERE last_seen_at': ['u1', 'u2'],
      tovcore_listen_songs: ['u2', 'u3'],
      tovcore_now_playing: [],
      tovcore_reco_evidence_daily: ['u3'],
    }),
  } as unknown as SyncEnv & { METRICS_TOKEN: string };
  const denied = await handleOwnerMetrics(new Request('https://x/api/owner/metrics'), env);
  assert.equal(denied.status, 404);
  const ok = await handleOwnerMetrics(
    new Request('https://x/api/owner/metrics?day=2026-12-24', { headers: { authorization: 'Bearer secret-token' } }),
    env,
  );
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as { real: { login: number; action: number; union: number; series: unknown[] }; metrics: { active: { value: number } } };
  assert.deepEqual([body.real.login, body.real.action, body.real.union], [2, 2, 3]);
  assert.equal(body.real.series.length, 7);
  assert.equal(body.metrics.active.value, 3);
  assert.ok(!JSON.stringify(body).includes('u1'));
});
