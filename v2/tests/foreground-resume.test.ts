/**
 * iOS 壳「回前台无缝续播」单测（JOSHUA 2026-12-15）
 *
 * 背景：iOS 壳按 D-517 永远不声明 UIBackgroundModes，切后台播放必停（系统行为）。
 * 补的是回前台自动续播：切走时在放 → 回前台确认没在放 → 补一次 play。
 * 门禁意图：这段逻辑必须只对「iOS 原生壳 + 切走时确实在放」生效——
 *   · 安卓有前台服务，切后台不停播，绝不能掺和（会跟锁屏控件抢暂停权）；
 *   · Safari 网页版跟系统走，不掺和；
 *   · 用户手动暂停 / 放完 / 出错的，不补播；
 *   · 壳确认还在放的不重复 play（幂等）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mountForegroundResume, type VisibilityDoc } from '../bundle/src/app/foreground-resume.ts';
import type { NativePlaybackState } from '../shared/protocol.ts';

function makeDoc(): VisibilityDoc & { show(): void; hide(): void } {
  const listeners = new Map<string, Array<() => void>>();
  const doc = {
    visibilityState: 'visible',
    addEventListener(type: string, fn: () => void) {
      const arr = listeners.get(type) ?? [];
      arr.push(fn);
      listeners.set(type, arr);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn));
    },
    show() {
      doc.visibilityState = 'visible';
      for (const fn of listeners.get('visibilitychange') ?? []) fn();
    },
    hide() {
      doc.visibilityState = 'hidden';
      for (const fn of listeners.get('visibilitychange') ?? []) fn();
    },
  };
  return doc;
}

interface Harness {
  doc: ReturnType<typeof makeDoc>;
  states: Array<(st: NativePlaybackState) => void>;
  setState(st: Partial<NativePlaybackState>): void;
  commands: Array<{ action: string; payload: unknown }>;
  setSnap(st: Partial<NativePlaybackState> | null): void;
  unbind: () => void;
  platform: 'web' | 'macos' | 'ios' | 'android';
}

function makeHarness(opts: { isNativeShell?: boolean } = {}): Harness {
  const playing: NativePlaybackState = {
    songId: 's1', title: '', artist: '', sourceKind: 'youtube', playing: true,
    positionSec: 42, durationSec: 200, usingCachedFile: false, error: null,
  };
  let harnessSnap: NativePlaybackState | null = { ...playing, playing: false };
  const h: Harness = {
    doc: makeDoc(),
    states: [],
    commands: [],
    platform: 'ios',
    setSnap(st) {
      harnessSnap = st === null ? null : { ...playing, ...st } as NativePlaybackState;
    },
    unbind: () => {},
    setState(st) {
      for (const fn of h.states) fn({ ...playing, ...st } as NativePlaybackState);
    },
  } as Harness;
  const bridge = {
    isNativeShell: opts.isNativeShell ?? true,
    onPlayerState(fn: (st: NativePlaybackState) => void) {
      h.states.push(fn);
      return () => { h.states = h.states.filter((f) => f !== fn); };
    },
    invoke(action: string, payload: unknown) {
      h.commands.push({ action, payload });
      if (action === 'player.state') return Promise.resolve(harnessSnap);
      return Promise.resolve({});
    },
  };
  h.unbind = mountForegroundResume(
    { bridge: bridge as never, getPlatform: () => h.platform, resumeDelayMs: 5 },
    h.doc,
  );
  return h;
}

const tick = (ms = 20) => new Promise<void>((r) => setTimeout(r, ms));
/** 只看真正下发的播放控制（player.state 是回前台后的例行核实，不算动作） */
const plays = (h: Harness) => h.commands.filter((c) => c.action === 'player.control');

test('切走时在放 → 回前台查 state 确认停了 → 补一次 play', async () => {
  const h = makeHarness();
  h.setState({ playing: true }); // 切走前在放
  h.doc.hide();
  h.setSnap({ playing: false, sourceKind: 'youtube' }); // 壳里 YouTube 已被系统停住
  h.doc.show();
  await tick(30);
  assert.deepEqual(plays(h), [{ action: 'player.control', payload: { cmd: 'play' } }]);
});

test('切走时就没在放 → 回前台不动作', async () => {
  const h = makeHarness();
  h.setState({ playing: false });
  h.doc.hide();
  h.doc.show();
  await tick(30);
  assert.deepEqual(plays(h), []);
});

test('安卓平台不掺和（前台服务自己管后台播放）', async () => {
  const h = makeHarness();
  h.platform = 'android';
  h.setState({ playing: true });
  h.doc.hide();
  h.doc.show();
  await tick(30);
  assert.deepEqual(plays(h), []);
});

test('Safari 网页版（非原生壳）不掺和', async () => {
  const h = makeHarness({ isNativeShell: false });
  h.setState({ playing: true });
  h.doc.hide();
  h.doc.show();
  await tick(30);
  assert.deepEqual(plays(h), []);
});

test('壳确认还在放（漏停播）→ 不重复 play', async () => {
  const h = makeHarness();
  h.setState({ playing: true });
  h.doc.hide();
  h.setSnap({ playing: true }); // 壳状态仍是 playing
  h.doc.show();
  await tick(30);
  assert.deepEqual(plays(h), []);
});

test('回前台时已无曲目或出错 → 不补播（跳歌逻辑管错误）', async () => {
  const h = makeHarness();
  h.setState({ playing: true });
  h.doc.hide();
  h.setSnap({ sourceKind: 'none' });
  h.doc.show();
  await tick(30);
  assert.deepEqual(plays(h), []);

  const h2 = makeHarness();
  h2.setState({ playing: true });
  h2.doc.hide();
  h2.setSnap({ playing: false, error: 'yt-150' });
  h2.doc.show();
  await tick(30);
  assert.deepEqual(plays(h2), []);
});

test('解绑后不再监听', async () => {
  const h = makeHarness();
  h.setState({ playing: true });
  h.unbind();
  h.doc.hide();
  h.doc.show();
  await tick(30);
  assert.deepEqual(plays(h), []);
});
