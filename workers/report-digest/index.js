// 举报邮件提醒（纯 Cloudflare D1 版本，逻辑与 workers/tovcore-sync/src/cron.ts 统一）
import { EmailMessage } from 'cloudflare:email';
import { runHourlyDigest } from '../tovcore-sync/src/cron.ts';

export default {
  async scheduled(ev, env) {
    const to = new Date(Math.floor(ev.scheduledTime / 3600000) * 3600000);
    await runHourlyDigest(env, new Date(to.getTime() - 3600000), to, (f, t, raw) => new EmailMessage(f, t, raw));
  },
  async fetch(req, env) {
    const u = new URL(req.url);
    if (req.method !== 'POST' || u.pathname !== '/run' || !env.DIGEST_SECRET || req.headers.get('x-digest-secret') !== env.DIGEST_SECRET) {
      return new Response('not found', { status: 404 });
    }
    const to = new Date();
    const from = new Date(to.getTime() - Number(u.searchParams.get('hours') || 1) * 3600000);
    return Response.json(await runHourlyDigest(env, from, to, (f, t, raw) => new EmailMessage(f, t, raw)));
  },
};
