// Bibi 只读脱敏业务指标：真人 = 当日有登录（会话建立或会话仍在用）或有播放的独立账号。
// 只读现有表，不新增表；只返回数量，不返回邮箱 / 用户 ID / 设备 ID。需要 Bearer METRICS_TOKEN。
import { jsonResponse, type SyncEnv } from './types.ts';

type OwnerEnv = SyncEnv & { METRICS_TOKEN?: string };

const TZ = 'America/Toronto';

function torontoOffsetMs(utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(utcMs / 1000) * 1000;
}

/** 多伦多日 YYYY-MM-DD 的 [起, 止) 毫秒 */
export function torontoDayRange(day: string): [number, number] {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const start = guess - torontoOffsetMs(guess);
  const next = Date.UTC(y, m - 1, d + 1);
  return [start, next - torontoOffsetMs(next)];
}

export function torontoToday(nowMs = Date.now()): string {
  return new Date(nowMs + torontoOffsetMs(nowMs)).toISOString().slice(0, 10);
}

function shiftDay(day: string, delta: number): string {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function ids(rows: unknown): string[] {
  const list = (rows as { results?: Array<{ u: string }> })?.results || [];
  return list.map((r) => String(r.u));
}

export async function realUsersForDay(env: SyncEnv, day: string) {
  const [a, b] = torontoDayRange(day);
  const isoA = new Date(a).toISOString();
  const isoB = new Date(b).toISOString();
  const q = (sql: string, ...args: unknown[]) => env.DB.prepare(sql).bind(...args).all();
  const [loginNew, loginSeen, listen, nowPlay, evidence, signups] = await Promise.all([
    q('SELECT DISTINCT user_id AS u FROM tovcore_sessions WHERE created_at >= ? AND created_at < ?', a, b),
    q('SELECT DISTINCT user_id AS u FROM tovcore_sessions WHERE last_seen_at >= ? AND last_seen_at < ? AND revoked_at IS NULL', a, b),
    q('SELECT DISTINCT user_id AS u FROM tovcore_listen_songs WHERE updated_at >= ? AND updated_at < ?', isoA, isoB),
    q('SELECT DISTINCT user_id AS u FROM tovcore_now_playing WHERE updated_at >= ? AND updated_at < ?', isoA, isoB),
    q("SELECT DISTINCT user_id AS u FROM tovcore_reco_evidence_daily WHERE day = ? AND COALESCE(json_extract(payload_json, '$.p'), 0) > 0", day),
    q('SELECT COUNT(*) AS n FROM tovcore_users WHERE created_at >= ? AND created_at < ?', isoA, isoB),
  ]);
  const login = new Set([...ids(loginNew), ...ids(loginSeen)]);
  const play = new Set([...ids(listen), ...ids(nowPlay), ...ids(evidence)]);
  const union = new Set([...login, ...play]);
  const newUsers = Number(((signups as { results?: Array<{ n: number }> }).results || [])[0]?.n || 0);
  return { day, login: login.size, play: play.size, union: union.size, newUsers };
}

function tokenOk(request: Request, env: OwnerEnv): boolean {
  const want = env.METRICS_TOKEN || '';
  const got = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!want || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i += 1) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

export async function handleOwnerMetrics(request: Request, env: OwnerEnv): Promise<Response> {
  if (request.method !== 'GET') return jsonResponse({ error: 'method_not_allowed' }, 405);
  if (!tokenOk(request, env)) return new Response('not found', { status: 404 });
  const url = new URL(request.url);
  const asked = url.searchParams.get('day') || '';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : torontoToday();
  const days = Array.from({ length: 7 }, (_, i) => shiftDay(day, i - 6));
  const series = await Promise.all(days.map((d) => realUsersForDay(env, d)));
  const cur = series[series.length - 1] ?? { day, login: 0, play: 0, union: 0, newUsers: 0 };
  return jsonResponse({
    app: 'tovcore',
    day,
    generatedAt: Date.now(),
    metrics: {
      signups: { label: '新注册账号', value: cur.newUsers },
      active: { label: '登录或播放账号', value: cur.union },
      core: { label: '播放账号', value: cur.play },
      errors: { label: '报错', value: 0 },
    },
    // 业务口径真人：当日有登录或播放的独立账号（匿名访客不留服务端记录，不计入）
    real: { basis: '登录/播放', login: cur.login, action: cur.play, union: cur.union, series },
    pending: [],
    recent: [],
  });
}
