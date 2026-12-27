import { serveCompressedAsset, type AssetContext } from '../_shared/compressed-asset.ts';

export function onRequest(context: AssetContext): Promise<Response> {
  return serveCompressedAsset(context, '/__large/catalog.bin', 'application/json; charset=utf-8');
}
