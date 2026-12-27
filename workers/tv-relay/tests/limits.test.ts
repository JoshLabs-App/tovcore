import assert from "node:assert/strict";
import test from "node:test";
import { checkJoin, MAX_NEW_TOPICS_PER_IP, memorySeenStore, WINDOW_MS } from "../src/limits.ts";

test("正常使用：同一来源反复进自己的几个频道不受限", () => {
  const s = memorySeenStore();
  const t0 = 1_000_000;
  for (let i = 0; i < 500; i++) {
    for (const topic of ["realtime:pair:123456", "realtime:tvr:123456", "realtime:tvu:u1"]) {
      assert.equal(checkJoin(s, "1.1.1.1", topic, t0 + i * 1000), "ok");
    }
  }
});

test("逐个猜码：同一来源新开频道超过上限就被拒绝，别的来源不受影响", () => {
  const s = memorySeenStore();
  const t0 = 5_000_000;
  let refused = 0;
  for (let i = 0; i < 9000; i++) {
    if (checkJoin(s, "9.9.9.9", `realtime:tvr:${1000 + i}`, t0 + i) === "rate_limited") refused++;
  }
  assert.equal(refused, 9000 - MAX_NEW_TOPICS_PER_IP);
  assert.equal(checkJoin(s, "2.2.2.2", "realtime:tvr:1000", t0 + 9001), "ok");
});

test("被拒绝时已在用的频道照常能进；窗口过后自动恢复", () => {
  const s = memorySeenStore();
  const t0 = 9_000_000;
  for (let i = 0; i < MAX_NEW_TOPICS_PER_IP; i++) checkJoin(s, "3.3.3.3", `realtime:tvr:${i}`, t0);
  assert.equal(checkJoin(s, "3.3.3.3", "realtime:tvr:new", t0 + 1), "rate_limited");
  assert.equal(checkJoin(s, "3.3.3.3", "realtime:tvr:5", t0 + 2), "ok");
  assert.equal(checkJoin(s, "3.3.3.3", "realtime:tvr:new", t0 + WINDOW_MS + 10), "ok");
});

test("拒绝不记账：被拒的猜测不会把窗口越拖越长", () => {
  const s = memorySeenStore();
  const t0 = 20_000_000;
  for (let i = 0; i < MAX_NEW_TOPICS_PER_IP; i++) checkJoin(s, "4.4.4.4", `t${i}`, t0);
  for (let i = 0; i < 1000; i++) checkJoin(s, "4.4.4.4", `guess${i}`, t0 + 1000 + i);
  assert.equal(checkJoin(s, "4.4.4.4", "later", t0 + WINDOW_MS + 5000), "ok");
});
