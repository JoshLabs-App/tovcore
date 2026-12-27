// Cloudflare Pages 同源 API 路由（/api/reco/*）
// 当 Pages 绑定了 RECO_DB + MEDIA 时直接同源本地执行；否则无缝代理至同账号 Worker (https://tovcore-reco.joshlabs.app)，
// 保证 tovcore.com 100% 同源无跨域阻断、且兼容现有 Pages 部署令牌权限边界。
import { handleRecoRequest } from '../../../../workers/tovcore-reco/src/core.js';

const WORKER_UPSTREAM = 'https://tovcore-reco.joshlabs.app';

export const onRequest = async (ctx: { request: Request; env?: Record<string, unknown>; waitUntil?: (p: Promise<unknown>) => void }) => {
  if (ctx.env?.DB && ctx.env?.MEDIA) {
    return handleRecoRequest(ctx.request, ctx.env, ctx);
  }
  const incoming = new URL(ctx.request.url);
  const target = new URL(incoming.pathname + incoming.search, WORKER_UPSTREAM);
  const headers = new Headers(ctx.request.headers);
  return fetch(
    new Request(target.toString(), {
      method: ctx.request.method,
      headers,
      body: ctx.request.method === 'GET' || ctx.request.method === 'HEAD' ? undefined : ctx.request.body,
    }),
  );
};
