// Shared audio-stage treatment: ink blue, muted violet, continuous 32-second drift.
export function mountRadioBackground(canvas: HTMLCanvasElement, playing: () => boolean, signal: AbortSignal) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let phase = 0, frame = 0, last = 0, width = 0, height = 0;
  const stops: [number, string][] = [[0, '#0b1020'], [.35, '#111027'], [.55, '#19152e'], [.7, '#231c3b'], [.84, '#30244d'], [.94, '#3b2c60'], [1, '#483570']];
  function draw() {
    if (!ctx || !width || !height) return;
    const sw = Math.sin(phase), cw = Math.cos(phase);
    const gradient = ctx.createLinearGradient(width * (.5 - .32 * sw), 0, width * (.5 + .32 * sw), height);
    for (const [at, color] of stops) gradient.addColorStop(at, color);
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, width, height);
    const glow = (x: number, y: number, radius: number, color: string) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
      g.addColorStop(0, color); g.addColorStop(1, 'transparent');
      ctx.fillStyle = g; ctx.fillRect(0, 0, width, height);
    };
    // Identical layers at rest and in motion: starting, pausing and wrapping never flash.
    const r = Math.max(width, height) * .62;
    glow(width * (.65 + .22 * cw), height * (.68 + .18 * sw), r, 'rgba(167,139,218,.20)');
    glow(width * (.3 - .20 * cw), height * (.4 - .18 * sw), r * 1.2, 'rgba(104,108,183,.14)');
    glow(width * (.5 + .24 * sw), height * (.7 + .12 * cw), r, 'rgba(183,132,169,.08)');
  }
  const active = () => !signal.aborted && playing() && !document.hidden && !reduced.matches;
  function tick(now: number) {
    if (!active()) { frame = 0; last = 0; return; }
    if (!last) last = now;
    if (now - last >= 50) {
      phase = (phase + Math.min((now - last) / 1000, .1) * Math.PI * 2 / 32) % (Math.PI * 2);
      last = now; draw();
    }
    frame = requestAnimationFrame(tick);
  }
  function sync() {
    if (!active()) { cancelAnimationFrame(frame); frame = 0; last = 0; }
    else if (!frame) frame = requestAnimationFrame(tick);
  }
  const resize = new ResizeObserver(() => {
    const box = canvas.getBoundingClientRect(), scale = Math.min(devicePixelRatio || 1, 1.5);
    width = box.width; height = box.height;
    canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0); draw(); sync();
  });
  if (signal.aborted) return;
  resize.observe(canvas);
  addEventListener('tovcore:player', sync, { signal });
  document.addEventListener('visibilitychange', sync, { signal });
  reduced.addEventListener('change', sync, { signal });
  signal.addEventListener('abort', () => { cancelAnimationFrame(frame); resize.disconnect(); }, { once: true });
}
