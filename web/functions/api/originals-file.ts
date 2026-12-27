// D-86 原创诗歌录音 / 歌谱上传、用户自备音频与社区音频上传（纯 Cloudflare ES256 + D1 会话验签 → 写入 R2 tovcore-media）
// 路径三目录严格隔离：originals/<uid>/、user-audio/<uid>/、community-audio/<uid>/

import { verifyActiveSession } from '../../../workers/tovcore-sync/src/jwt.ts';
import type { SyncEnv } from '../../../workers/tovcore-sync/src/types.ts';

type Ctx = { request: Request; env: SyncEnv };

const PUBLIC_BASE = 'https://dl.tovcore.com/';

const AUDIO_TYPES: Record<string, string> = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/aac': 'm4a',
};
const TYPES: Record<string, Record<string, string>> = {
  audio: AUDIO_TYPES,
  'user-audio': AUDIO_TYPES,
  'community-audio': AUDIO_TYPES,
  score: { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' },
};
const MAX: Record<string, number> = { audio: 20 * 1024 * 1024, 'user-audio': 20 * 1024 * 1024, 'community-audio': 20 * 1024 * 1024, score: 10 * 1024 * 1024 };
const DAILY_FILES = 50;
const TOTAL_BYTES = 2 * 1024 * 1024 * 1024;

async function usage(env: SyncEnv, prefixes: string[]) {
  const since = Date.now() - 24 * 3600 * 1000;
  let recent = 0, bytes = 0;
  for (const prefix of prefixes) {
    let cursor: string | undefined;
    do {
      const page = await env.MEDIA!.list({ prefix, cursor, limit: 1000 });
      for (const o of page.objects as unknown as Array<{ size?: number; uploaded?: Date | string }>) {
        bytes += Number(o.size ?? 0);
        if (o.uploaded && new Date(o.uploaded).getTime() > since) recent++;
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  return { recent, bytes };
}

const CT: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, DELETE, OPTIONS', 'access-control-allow-headers': 'authorization, content-type' };
export const onRequestOptions = async () => new Response(null, { status: 204, headers: CORS });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS } });

async function resolveUserId(req: Request, env: SyncEnv): Promise<string | null> {
  if (!env.DB) return null;
  const auth = await verifyActiveSession(req.headers.get('authorization'), env);
  return auth?.userId ?? null;
}

function looksRight(ext: string, b: Uint8Array) {
  const s = (o: number, str: string) => [...str].every((c, i) => b[o + i] === c.charCodeAt(0));
  switch (ext) {
    case 'mp3': return s(0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    case 'm4a': return s(4, 'ftyp');
    case 'pdf': return s(0, '%PDF');
    case 'jpg': return b[0] === 0xff && b[1] === 0xd8;
    case 'png': return b[0] === 0x89 && s(1, 'PNG');
    case 'webp': return s(0, 'RIFF') && s(8, 'WEBP');
  }
  return false;
}

const rand = () => {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return [...crypto.getRandomValues(new Uint8Array(12))].map((x) => abc[x % abc.length]).join('');
};

export const onRequestPost = async ({ request, env }: Ctx) => {
  if (!env.MEDIA) return json({ error: 'storage not configured' }, 503);
  const uid = await resolveUserId(request, env);
  if (!uid) return json({ error: 'login required' }, 401);
  const sp = new URL(request.url).searchParams;
  const rawKind = sp.get('kind') || '';
  const scope = sp.get('scope') || '';
  const isUserAudio = rawKind === 'user-audio' || (rawKind === 'audio' && scope === 'user');
  const isCommunityAudio = rawKind === 'community-audio' || (rawKind === 'audio' && scope === 'community');
  const kind = isCommunityAudio ? 'community-audio' : isUserAudio ? 'user-audio' : rawKind;
  if (!TYPES[kind]) return json({ error: 'kind must be audio, score, user-audio, or community-audio' }, 400);
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const ext = TYPES[kind][type];
  if (!ext) return json({ error: `unsupported type ${type}` }, 415);
  if (Number(request.headers.get('content-length') || 0) > MAX[kind]) return json({ error: 'too large', max: MAX[kind] }, 413);

  const prefix = isCommunityAudio ? `community-audio/${uid}/` : isUserAudio ? `user-audio/${uid}/` : `originals/${uid}/`;
  const used = await usage(env, [`originals/${uid}/`, `user-audio/${uid}/`, `community-audio/${uid}/`]);
  if (used.recent >= DAILY_FILES) return json({ error: 'daily limit reached', limit: DAILY_FILES }, 429);

  const buf = await request.arrayBuffer();
  if (!buf.byteLength) return json({ error: 'empty' }, 400);
  if (buf.byteLength > MAX[kind]) return json({ error: 'too large', max: MAX[kind] }, 413);
  if (used.bytes + buf.byteLength > TOTAL_BYTES) return json({ error: 'storage quota exceeded' }, 507);
  if (!looksRight(ext, new Uint8Array(buf.slice(0, 16)))) return json({ error: 'file signature mismatch' }, 415);

  const path = `${prefix}${rand()}.${ext}`;
  await env.MEDIA.put(path, buf, {
    httpMetadata: { contentType: CT[ext], cacheControl: 'public, max-age=31536000, immutable' },
  });
  return json({ path, url: PUBLIC_BASE + path });
};

export const onRequestDelete = async ({ request, env }: Ctx) => {
  if (!env.MEDIA) return json({ error: 'storage not configured' }, 503);
  const uid = await resolveUserId(request, env);
  if (!uid) return json({ error: 'login required' }, 401);
  const path = new URL(request.url).searchParams.get('path') || '';
  const m = /^(originals|user-audio|community-audio)\/([0-9a-f-]{36})\/[a-z0-9]{12}\.(mp3|m4a|pdf|jpg|png|webp)$/.exec(path);
  if (!m || m[2] !== uid) return json({ error: 'forbidden' }, 403);
  await env.MEDIA.delete(path);
  return json({ ok: true });
};
