// 电视遥控码（纯逻辑，网页与 App 共用）。
// 新电视页生成 6 位码（猜中概率从万分之一降到百万分之一）；手机端同时认 4 位和 6 位——
// 还开着旧页面的电视仍是 4 位码，不能让正在用的人突然配不上。中继另有限速（workers/tv-relay/src/limits.ts）。

export const TV_PIN_LEN = 6;
const PIN_RE = /^(\d{4}|\d{6})$/;

/** 4 位（旧电视页）或 6 位（新电视页）数字码 */
export function isTvPin(p: unknown): p is string {
  return typeof p === 'string' && PIN_RE.test(p);
}

/** 新电视页生成：6 位，首位不为 0，用系统随机数（老电视浏览器没有就退回 Math.random） */
export function newTvPin(): string {
  let r = Math.random();
  try {
    // 不用 globalThis / 可选链：老电视浏览器（Chromium 63）不认
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) r = crypto.getRandomValues(new Uint32Array(1))[0]! / 4294967296;
  } catch { /* 用 Math.random */ }
  return String(100000 + Math.floor(r * 900000));
}

/** 输入框里输到几位该自动连：6 位立刻连；4 位等一下（可能还在输后两位）。其余不自动连 */
export function pinAutoConnectDelayMs(len: number): number | null {
  if (len === TV_PIN_LEN) return 0;
  if (len === 4) return 1200;
  return null;
}
