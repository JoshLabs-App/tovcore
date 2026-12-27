// 推荐服务「清除推荐画像」接口：带登录调用必须清掉本人画像，不动别人；失败要明确报错
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { handleRecoRequest } from '../src/core.js';

const UID_A = '11111111-2222-4333-8444-555555555555';
const UID_B = '66666666-7777-4888-8999-000000000000';

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function makeKeys() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
  return { privateKey: kp.privateKey, publicJwk: JSON.stringify(pub) };
}

async function signJwt(privateKey, sub) {
  const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const now = Math.floor(Date.now() / 1000);
  const head = enc({ alg: 'ES256', typ: 'JWT' });
  const body = enc({ iss: 'https://tovcore.com', aud: 'tovcore', sub, iat: now, exp: now + 600 });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(new Uint8Array(sig))}`;
}

function fakeDb(rows) {
  return {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...a) { args = a; return stmt; },
        async run() {
          assert.match(sql, /DELETE FROM reco_profiles WHERE actor_id = \?/);
          for (const id of args) rows.delete(id);
          return { success: true };
        },
      };
      return stmt;
    },
  };
}

test('清除推荐画像：带正确登录 -> 200，只删本人的画像，别人的不动', async () => {
  const { privateKey, publicJwk } = await makeKeys();
  const rows = new Map([[`acct:${UID_A}`, 'a'], [`acct:${UID_B}`, 'b']]);
  const env = { AUTH_ES256_PUBLIC_JWK: publicJwk, DB: fakeDb(rows) };
  const jwt = await signJwt(privateKey, UID_A);
  const res = await handleRecoRequest(
    new Request('https://x/api/reco/purge', { method: 'POST', headers: { authorization: `Bearer ${jwt}` } }),
    env,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.purged, `acct:${UID_A}`);
  assert.equal(rows.has(`acct:${UID_A}`), false);
  assert.equal(rows.get(`acct:${UID_B}`), 'b');
});

test('清除推荐画像：不带登录 -> 401，什么都不删', async () => {
  const { publicJwk } = await makeKeys();
  const rows = new Map([[`acct:${UID_A}`, 'a']]);
  const res = await handleRecoRequest(
    new Request('https://x/api/reco/purge', { method: 'POST' }),
    { AUTH_ES256_PUBLIC_JWK: publicJwk, DB: fakeDb(rows) },
  );
  assert.equal(res.status, 401);
  assert.equal(rows.size, 1);
});

test('清除推荐画像：没有数据库连接 -> 报 503，不能回成功', async () => {
  const { privateKey, publicJwk } = await makeKeys();
  const jwt = await signJwt(privateKey, UID_A);
  const res = await handleRecoRequest(
    new Request('https://x/api/reco/purge', { method: 'POST', headers: { authorization: `Bearer ${jwt}` } }),
    { AUTH_ES256_PUBLIC_JWK: publicJwk },
  );
  assert.equal(res.status, 503);
});
