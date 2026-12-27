#!/usr/bin/env node
/**
 * TovCore V2 — Local Preview & Verification Server
 * Serves:
 *   - `/` & `/bundle/*` -> UI Bundle (`dist/bundle/`)
 *   - `/corpus/*`       -> Hot Index + 1024 Shards + `tovcore-offline.pack`
 *   - `/api/*`          -> Optional proxy to SYNC_ORIGIN (or 501 offline mock)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const V2_ROOT = path.resolve(__dirname, '..');
const DIST_ROOT = path.join(V2_ROOT, 'dist');
const port = Number(process.env.PORT || 4329);
const syncOrigin = (process.env.SYNC_ORIGIN || '').replace(/\/+$/, '');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.pack': 'application/octet-stream',
};

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const pathname = reqUrl.pathname;

    if (pathname.startsWith('/api/')) {
      if (!syncOrigin) {
        res.writeHead(501, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'offline_preview' }));
        return;
      }
      const chunks: Buffer[] = [];
      for await (const ch of req) chunks.push(Buffer.from(ch));
      const bodyBuf = Buffer.concat(chunks);
      const upstream = await fetch(`${syncOrigin}${pathname}${reqUrl.search}`, {
        method: req.method || 'GET',
        headers: {
          'content-type': String(req.headers['content-type'] || 'application/json'),
          ...(req.headers.authorization ? { authorization: String(req.headers.authorization) } : {}),
        },
        body: ['GET', 'HEAD'].includes(req.method || 'GET') ? undefined : bodyBuf,
      });
      const respHeaders: Record<string, string> = {};
      upstream.headers.forEach((v, k) => { respHeaders[k] = v; });
      res.writeHead(upstream.status, respHeaders);
      res.end(Buffer.from(await upstream.arrayBuffer()));
      return;
    }

    let relPath = pathname;
    if (relPath === '/' || relPath === '/index.html') relPath = '/bundle/index.html';
    else if (relPath === '/styles.css') relPath = '/bundle/styles.css';
    else if (relPath === '/app.js') relPath = '/bundle/app.js';

    const safePath = path.normalize(path.join(DIST_ROOT, relPath));
    if (!safePath.startsWith(DIST_ROOT) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found', path: pathname }));
      return;
    }

    const ext = path.extname(safePath);
    const contentType = MIME[ext] || 'application/octet-stream';
    const acceptGzip = String(req.headers['accept-encoding'] || '').includes('gzip');

    if (acceptGzip && ext === '.json' && fs.existsSync(`${safePath}.gz`)) {
      const gzBuf = fs.readFileSync(`${safePath}.gz`);
      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Encoding': 'gzip',
        'Content-Length': String(gzBuf.length),
        'Cache-Control': 'no-cache',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(gzBuf);
      return;
    }

    const rawBuf = fs.readFileSync(safePath);
    if (acceptGzip && (ext === '.js' || ext === '.css' || ext === '.json') && rawBuf.length > 1024) {
      const gz = zlib.gzipSync(rawBuf, { level: 6 });
      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Encoding': 'gzip',
        'Content-Length': String(gz.length),
        'Cache-Control': 'no-store, must-revalidate',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(gz);
      return;
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': String(rawBuf.length),
      'Cache-Control': 'no-store, must-revalidate',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(rawBuf);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: String(err) }));
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`TovCore V2 preview server listening on http://127.0.0.1:${port}`);
});
