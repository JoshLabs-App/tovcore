// 删除账号（纯 Cloudflare D1 + R2 + Reco 清除，禁止 TV 会话越权调用）

import { deleteAccountCore } from '../../../workers/tovcore-sync/src/auth.ts';
import { verifyActiveSession } from '../../../workers/tovcore-sync/src/jwt.ts';
import { jsonResponse, type SyncEnv } from '../../../workers/tovcore-sync/src/types.ts';

type Ctx = { request: Request; env: SyncEnv };

export const onRequestPost = async ({ request, env }: Ctx) => {
  if (!env.DB) return jsonResponse({ error: 'server_not_configured' }, 503);
  const rawAuth = request.headers.get('authorization') || '';
  const auth = await verifyActiveSession(rawAuth, env);
  if (!auth) return jsonResponse({ error: 'login required' }, 401);
  const res = await deleteAccountCore(auth, rawAuth, env);
  if (!res.ok) return jsonResponse({ error: res.error || 'delete data failed', files: res.files }, res.status);
  return jsonResponse({ ok: true, files: res.files });
};
