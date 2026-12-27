import { handleRecoRequest, handleScheduledCron } from './core.js';

export default {
  async fetch(request, env, ctx) {
    return handleRecoRequest(request, env, ctx);
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(handleScheduledCron(env));
  },
};
