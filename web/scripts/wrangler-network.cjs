// Deployment only: reuse a bounded pool for Wrangler's three concurrent asset
// uploads. Large upload bodies on this connection can exceed Undici's default
// five-minute response-header timeout before the upload has finished.
// Load Wrangler's own Undici dependency; no extra package or global config.
const path = require('node:path');
const entry = process.argv[1] || '';
if (/[/\\]wrangler[/\\](?:bin[/\\]wrangler\.js|wrangler-dist[/\\]cli\.js)$/.test(entry)) {
  const { Agent, setGlobalDispatcher } = require(require.resolve('undici', {
    paths: [path.dirname(entry)],
  }));
  // Wrangler configures its own proxy dispatcher when a proxy is present.
  const hasProxy = ['https_proxy', 'HTTPS_PROXY', 'http_proxy', 'HTTP_PROXY']
    .some((name) => process.env[name]);
  if (!hasProxy) {
    setGlobalDispatcher(new Agent({
      connections: 3,
      pipelining: 1,
      connectTimeout: 60_000,
      keepAliveTimeout: 60_000,
      headersTimeout: 15 * 60_000,
      bodyTimeout: 15 * 60_000,
    }));
    console.error('部署连接：最多 3 个复用连接，连接等待 60 秒，上传响应等待 15 分钟');
  }
}
