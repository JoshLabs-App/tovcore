#!/usr/bin/env node
// App Store Connect API 小工具（TovCore）
// 钥匙：~/.appstoreconnect/private_keys/AuthKey_9HDA27WY8C.p8
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const KID = process.env.ASC_API_KEY_ID || "9HDA27WY8C";
const ISS = process.env.ASC_API_KEY_ISSUER_ID || "a56f0624-e4a4-438d-be5d-92403dd9969b";
const KEY = process.env.ASC_API_KEY_PATH || path.join(os.homedir(), `.appstoreconnect/private_keys/AuthKey_${KID}.p8`);

export function token() {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const data = `${b({ alg: "ES256", kid: KID, typ: "JWT" })}.${b({ iss: ISS, iat: now, exp: now + 1200, aud: "appstoreconnect-v1" })}`;
  const sig = crypto.sign("sha256", Buffer.from(data), { key: fs.readFileSync(KEY, "utf8"), dsaEncoding: "ieee-p1363" });
  return `${data}.${sig.toString("base64url")}`;
}

export async function asc(method, p, body) {
  const url = `https://api.appstoreconnect.apple.com${p}`;
  const args = [
    "-g",
    "-4",
    "-sS",
    "--retry", "3",
    "--retry-all-errors",
    "--connect-timeout", "15",
    "--max-time", "45",
    "-X", method,
    "-H", `Authorization: Bearer ${token()}`,
    "-H", "Content-Type: application/json",
    "-w", "\n%{http_code}",
    url,
  ];
  if (body) {
    args.push("-d", JSON.stringify(body));
  }
  const out = execFileSync("curl", args, { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  const idx = out.lastIndexOf("\n");
  const text = idx >= 0 ? out.slice(0, idx) : out;
  const status = idx >= 0 ? Number(out.slice(idx + 1).trim()) : 0;
  let j;
  try {
    j = text ? JSON.parse(text) : null;
  } catch {
    j = text;
  }
  return { status, body: j };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [m, p, b] = process.argv.slice(2);
  const r = await asc(m, p, b ? JSON.parse(b) : undefined);
  console.log(r.status, JSON.stringify(r.body, null, 1));
}
