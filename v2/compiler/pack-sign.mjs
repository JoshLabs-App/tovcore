/**
 * TovCore V3 Pack Manifest ECDSA P-256 (SHA256withECDSA) 签名与验签工具
 *
 * 与 Apple CryptoKit (P256.Signing) 及 Android JCA (SHA256withECDSA / X509EncodedKeySpec)
 * 保持字节级一致：规范串严格确定性拼接，签名采用 ASN.1 DER Base64。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PACK_SIGNING_ALG = 'ECDSA-P256-SHA256';

export const PACK_SIGNING_PUBLIC_KEY_B64 =
  'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEG4n96fxYhIrWiSivuP6616QNAH7+cODgcudgPL/U1R95aax1C6+b0PiWpiGZMWRn3XzT/oF82JWT9Kw1zQRdOQ==';

export function resolveSigningKeyPath() {
  return (
    process.env.TOVCORE_PACK_SIGNING_KEY_PATH ||
    path.join(os.homedir(), '.config/tovcore/pack-signing-p256.pem')
  );
}

export function normalizeCanonicalMirrors(mirrors) {
  if (!Array.isArray(mirrors)) return [];
  const out = [];
  for (const item of mirrors) {
    const trimmed = String(item || '').trim().replace(/\/+$/, '');
    if (!trimmed.startsWith('https://')) continue;
    try {
      const u = new URL(trimmed);
      if (u.username || u.password) continue;
      const norm = u.toString().replace(/\/+$/, '');
      if (!out.includes(norm)) out.push(norm);
    } catch {
      continue;
    }
  }
  return out;
}

export function canonicalManifestPayload(manifest) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('manifest must be an object');
  }
  const schemaVersion = Number(manifest.schemaVersion ?? 0);
  const protocol = Number(manifest.shellProtocolVersion ?? manifest.hostProtocol ?? 1);
  const bundleId = String(manifest.bundleId || '');
  const builtAt = Number(manifest.builtAt ?? 0);
  const entry = String(manifest.entry || '') || 'bundle/index.html';
  const objectPrefix = String(manifest.objectPrefix || '')
    .trim()
    .replace(/^\/+|\/+$/g, '');
  const mirrors = normalizeCanonicalMirrors(manifest.mirrors).join(',');
  const files = Array.isArray(manifest.files) ? manifest.files : [];

  const lines = [
    'TOVPACK-SIG-V1',
    `schemaVersion=${schemaVersion}`,
    `protocol=${protocol}`,
    `bundleId=${bundleId}`,
    `builtAt=${builtAt}`,
    `entry=${entry}`,
    `objectPrefix=${objectPrefix}`,
    `mirrors=${mirrors}`,
    `files=${files.length}`,
  ];
  for (const f of files) {
    const rel = String(f?.path || '');
    const size = Number(f?.size ?? 0);
    const sha = String(f?.sha256 || '').toLowerCase();
    lines.push(`${rel}\t${size}\t${sha}`);
  }
  return lines.join('\n');
}

export function signManifest(manifest, privateKeyPem) {
  const payload = canonicalManifestPayload(manifest);
  const keyObj = crypto.createPrivateKey(privateKeyPem);
  const sig = crypto.sign('sha256', Buffer.from(payload, 'utf8'), keyObj);
  return {
    ...manifest,
    sigAlg: PACK_SIGNING_ALG,
    signature: sig.toString('base64'),
  };
}

export function verifyManifestSignature(manifest, pubKeyB64 = PACK_SIGNING_PUBLIC_KEY_B64) {
  try {
    if (!manifest || typeof manifest !== 'object') return false;
    if (manifest.sigAlg !== PACK_SIGNING_ALG || typeof manifest.signature !== 'string' || !manifest.signature) {
      return false;
    }
    const pubDer = Buffer.from(pubKeyB64, 'base64');
    const pubKey = crypto.createPublicKey({ key: pubDer, format: 'der', type: 'spki' });
    const sigBuf = Buffer.from(manifest.signature, 'base64');
    const payload = canonicalManifestPayload(manifest);
    return crypto.verify('sha256', Buffer.from(payload, 'utf8'), pubKey, sigBuf);
  } catch {
    return false;
  }
}

export function signManifestWithLocalKey(manifest) {
  const keyPath = resolveSigningKeyPath();
  if (!fs.existsSync(keyPath)) {
    throw new Error(
      `缺少 Pack 签名私钥: ${keyPath}（请先配置 ~/.config/tovcore/pack-signing-p256.pem 或设置 TOVCORE_PACK_SIGNING_KEY_PATH）`,
    );
  }
  const pem = fs.readFileSync(keyPath, 'utf8');
  return signManifest(manifest, pem);
}
