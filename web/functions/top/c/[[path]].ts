import { serveCompressedAsset, type AssetContext } from '../../_shared/compressed-asset.ts';

export function onRequest(context: AssetContext): Promise<Response> {
  if (!/^\/top\/c(?:\/|\/index\.html)?$/.test(new URL(context.request.url).pathname)) {
    return context.env.ASSETS.fetch(context.request);
  }
  return serveCompressedAsset(context, '/__large/top-c.bin', 'text/html; charset=utf-8');
}
