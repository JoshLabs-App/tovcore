#!/usr/bin/env node
// 确保 TovCore 的 App Store 描述文件在本机最新可用
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { asc } from "./asc.mjs";

const BUNDLE = "57C3T4GD44"; // app.joshlabs.tovcore
const CERT = process.env.DIST_CERT_ID || "XTVB22V9Z3";
const NAME = "TovCore App Store";

let r = await asc("GET", `/v1/profiles?filter[name]=${encodeURIComponent(NAME)}&filter[profileState]=ACTIVE&limit=5`);
let prof = r.body?.data?.[0];
if (!prof) {
  const old = await asc("GET", `/v1/profiles?filter[name]=${encodeURIComponent(NAME)}&limit=10`);
  for (const p of old.body?.data ?? []) {
    if (p.attributes.profileState !== "ACTIVE") {
      await asc("DELETE", `/v1/profiles/${p.id}`);
    }
  }
  r = await asc("POST", "/v1/profiles", {
    data: {
      type: "profiles",
      attributes: { name: NAME, profileType: "IOS_APP_STORE" },
      relationships: {
        bundleId: { data: { type: "bundleIds", id: BUNDLE } },
        certificates: { data: [{ type: "certificates", id: CERT }] },
      },
    },
  });
  if (r.status !== 201) {
    console.error(r.status, JSON.stringify(r.body));
    process.exit(1);
  }
  prof = r.body.data;
}
const { uuid, profileContent, expirationDate } = prof.attributes;
for (const d of ["Library/MobileDevice/Provisioning Profiles", "Library/Developer/Xcode/UserData/Provisioning Profiles"]) {
  const dir = path.join(os.homedir(), d);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${uuid}.mobileprovision`), Buffer.from(profileContent, "base64"));
}
console.log(`profile ${NAME} ${uuid} 到期 ${expirationDate}`);
