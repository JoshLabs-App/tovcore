import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountRadioBackground } from '../src/scripts/radio-background.ts';

test('audio background freezes on pause, background and reduced motion; resumes and cleans up', () => {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const media = Object.assign(new EventTarget(), { matches: false });
  const player = new EventTarget();
  let resize!: () => void, disconnected = false, next = 0, playing = true;
  const frames = new Map<number, FrameRequestCallback>();
  let draws = 0;
  const gradients: number[][] = [];
  const gradient = { addColorStop() {} };
  const ctx = {
    createLinearGradient(...v: number[]) { gradients.push(v); return gradient; },
    createRadialGradient() { return gradient; },
    setTransform() {}, fillRect() { draws++; }, fillStyle: '',
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx, getBoundingClientRect: () => ({ width: 420, height: 800 }) };
  const globals = {
    document: doc, matchMedia: () => media, devicePixelRatio: 3,
    addEventListener: player.addEventListener.bind(player),
    requestAnimationFrame: (cb: FrameRequestCallback) => { frames.set(++next, cb); return next; },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    ResizeObserver: class { constructor(cb: () => void) { resize = cb; } observe() { resize(); } disconnect() { disconnected = true; } },
  };
  const controller = new AbortController();
  const step = (at: number) => {
    const queued = [...frames.values()]; frames.clear();
    queued.forEach(cb => cb(at));
  };
  try {
    for (const [name, value] of Object.entries(globals)) {
      saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    }
    mountRadioBackground(canvas as unknown as HTMLCanvasElement, () => playing, controller.signal);
    assert.equal(canvas.width, 630);
    assert.equal(frames.size, 1);
    step(100); step(150);
    const before = draws;
    playing = false; player.dispatchEvent(new Event('tovcore:player'));
    assert.equal(frames.size, 0);
    assert.equal(draws, before);
    resize();
    const paused = gradients.at(-1);
    playing = true; player.dispatchEvent(new Event('tovcore:player'));
    step(5000); // Resuming must not jump across paused time.
    assert.equal(draws, before + 4);
    resize(); assert.deepEqual(gradients.at(-1), paused);
    step(5050); assert.notDeepEqual(gradients.at(-1), paused);
    doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange'));
    assert.equal(frames.size, 0);
    doc.hidden = false; doc.dispatchEvent(new Event('visibilitychange'));
    assert.equal(frames.size, 1);
    media.matches = true; media.dispatchEvent(new Event('change'));
    assert.equal(frames.size, 0);
    media.matches = false; media.dispatchEvent(new Event('change'));
    assert.equal(frames.size, 1);
    controller.abort();
    assert.equal(frames.size, 0);
    assert.equal(disconnected, true);
    player.dispatchEvent(new Event('tovcore:player'));
    assert.equal(frames.size, 0);
    disconnected = false;
    mountRadioBackground(canvas as unknown as HTMLCanvasElement, () => true, controller.signal);
    assert.equal(frames.size, 0);
    assert.equal(disconnected, false);
  } finally {
    controller.abort();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
