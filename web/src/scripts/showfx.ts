// 投屏背景动态效果（D-218 光尘，D-219 扩成六种可选）：canvas 叠在背景上、歌词下面。
// 效果按宿主元素的 data-fx 选（none / dust / stars / firefly / bokeh / rays），颜色取 CSS 变量 --fxc（"r,g,b"）；
// canvas 被藏起来（尺寸为 0）或页面不可见时不画；系统开「减少动态效果」就不动。
export type FxMode = 'none' | 'dust' | 'stars' | 'firefly' | 'bokeh' | 'rays';

type P = { x: number; y: number; r: number; v: number; ph: number; tw: number; sw: number; a: number; c: number; dx: number; dy: number };
type Cluster = { x: number; y: number; v: number; s: number };
type Shoot = { x: number; y: number; vx: number; vy: number; life: number };

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
// 近似正态分布（光尘聚成一团一团用）
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;

export function showFx(cv: HTMLCanvasElement, host: HTMLElement, signal: AbortSignal) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const ctx = cv.getContext('2d')!;
  let mode = '', theme = '', rgb = '255,255,255';
  let w = 0, h = 0, k = 1, dpr = 1, last = 0, raf = 0;
  let ps: P[] = [], cl: Cluster[] = [], shoot: Shoot | null = null, nextShoot = 0;
  const col = (a: number) => `rgba(${rgb},${a.toFixed(3)})`;
  const glow = (x: number, y: number, r: number, a: number) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, col(a)); g.addColorStop(0.35, col(a * 0.45)); g.addColorStop(1, col(0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.3); ctx.fill();
  };
  const blank = (): P => ({ x: 0, y: 0, r: 0, v: 0, ph: rnd(0, 6.3), tw: rnd(0.6, 2), sw: 0, a: 1, c: -1, dx: 0, dy: 0 });

  // 光尘：一团一团往上飘（JOSHUA「太小太散」→ 粒子加大、聚成 4–6 团，另有少量散的）
  const newCluster = (y: number): Cluster => ({ x: rnd(0.1, 0.9) * w, y, v: rnd(18, 38) * k, s: rnd(90, 170) * k });
  const dustP = (c: number): P => {
    const p = blank();
    p.c = c; p.r = rnd(1.6, 4.6) * k; p.sw = rnd(6, 20) * k; p.a = rnd(0.55, 1);
    if (c >= 0) { p.dx = gauss() * cl[c].s; p.dy = gauss() * cl[c].s * 1.3; } else { p.x = rnd(0, w); p.y = rnd(0, h); p.v = rnd(16, 40) * k; }
    return p;
  };
  const init = () => {
    const area = (w / dpr) * (h / dpr);
    ps = []; cl = []; shoot = null; nextShoot = performance.now() + rnd(3000, 8000);
    if (mode === 'dust') {
      const n = Math.max(4, Math.min(6, Math.round(area / 350000)));
      for (let i = 0; i < n; i++) cl.push(newCluster(rnd(0, h + 200 * k)));
      const per = Math.max(12, Math.min(34, Math.round(area / 30000)));
      cl.forEach((_, i) => { for (let j = 0; j < per; j++) ps.push(dustP(i)); });
      for (let j = 0; j < per; j++) ps.push(dustP(-1));
    } else if (mode === 'stars') {
      const n = Math.max(30, Math.min(260, Math.round(area / 6000)));
      for (let i = 0; i < n; i++) { const p = blank(); p.x = rnd(0, w); p.y = rnd(0, h); p.r = (Math.random() ** 3 * 2.4 + 0.6) * k; p.tw = rnd(0.4, 1.8); p.a = rnd(0.4, 1); ps.push(p); }
    } else if (mode === 'firefly') {
      const n = Math.max(10, Math.min(45, Math.round(area / 40000)));
      for (let i = 0; i < n; i++) { const p = blank(); p.x = rnd(0, w); p.y = rnd(0.25, 1) * h; p.r = rnd(2.5, 5) * k; p.v = rnd(18, 45) * k; p.sw = rnd(0, 6.3); p.tw = rnd(0.25, 0.7); ps.push(p); }
    } else if (mode === 'bokeh') {
      const n = Math.max(6, Math.min(18, Math.round(area / 110000)));
      for (let i = 0; i < n; i++) { const p = blank(); p.x = rnd(0, w); p.y = rnd(0, h); p.r = rnd(40, 140) * k; p.v = rnd(6, 18) * k; p.sw = rnd(20, 60) * k; p.tw = rnd(0.15, 0.4); p.a = rnd(0.08, 0.2); ps.push(p); }
    } else if (mode === 'rays') {
      for (let i = 0; i < 6; i++) { const p = blank(); p.x = rnd(0.05, 0.95) * w; p.r = rnd(0.05, 0.12) * w; p.sw = rnd(0.12, 0.3); p.tw = rnd(0.08, 0.2); p.a = rnd(0.07, 0.15); ps.push(p); }
    }
  };

  const frame = (t: number) => {
    raf = requestAnimationFrame(frame);
    const cw = cv.clientWidth, ch = cv.clientHeight;
    if (!cw || !ch) return;
    const m = host.dataset.fx || 'none';
    if (m !== mode || host.dataset.theme !== theme) {
      theme = host.dataset.theme || '';
      rgb = getComputedStyle(host).getPropertyValue('--fxc').trim() || '255,255,255';
      if (m !== mode) { mode = m; w = 0; }
    }
    dpr = Math.min(devicePixelRatio || 1, 2);
    if (cv.width !== Math.round(cw * dpr) || cv.height !== Math.round(ch * dpr) || !w) {
      cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr); w = cv.width; h = cv.height;
      k = Math.max(h, 540 * dpr) / 1080; // 按 1080p 屏缩放大小 / 速度，小预览框不缩得太小
      init();
    }
    const dt = Math.min(0.05, last ? (t - last) / 1000 : 0); last = t;
    ctx.clearRect(0, 0, w, h);
    if (mode === 'none') return;

    if (mode === 'dust') {
      for (const c of cl) { c.y -= c.v * dt; if (c.y < -c.s * 2.5) Object.assign(c, newCluster(h + c.s * 2.5)); }
      for (const p of ps) {
        p.ph += p.tw * dt;
        let x: number, y: number;
        if (p.c >= 0) { const c = cl[p.c]; x = c.x + p.dx; y = c.y + p.dy; }
        else { p.y -= p.v * dt; if (p.y < -20) { p.y = h + 20; p.x = rnd(0, w); } x = p.x; y = p.y; }
        x += Math.sin(p.ph * 0.7) * p.sw;
        const a = p.a * (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(p.ph * 2)));
        glow(x, y, p.r * 4, 0.35 * a);
        ctx.fillStyle = col(0.9 * a); ctx.beginPath(); ctx.arc(x, y, p.r, 0, 6.3); ctx.fill();
      }
    } else if (mode === 'stars') {
      const drift = 4 * k * dt;
      for (const p of ps) {
        p.ph += p.tw * dt; p.x -= drift * (0.5 + p.r / k / 3); if (p.x < -5) p.x = w + 5;
        const a = p.a * (0.3 + 0.7 * (0.5 + 0.5 * Math.sin(p.ph * 2)));
        if (p.r > 1.8 * k) glow(p.x, p.y, p.r * 5, 0.3 * a);
        ctx.fillStyle = col(a); ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.3); ctx.fill();
      }
      // 流星：每 5–12 秒一颗
      if (!shoot && t > nextShoot) { const s = rnd(900, 1500) * k; shoot = { x: rnd(0.3, 1) * w, y: rnd(0, 0.4) * h, vx: -s, vy: s * rnd(0.3, 0.55), life: 0 }; }
      if (shoot) {
        shoot.life += dt; shoot.x += shoot.vx * dt; shoot.y += shoot.vy * dt;
        const L = 0.12, tx = shoot.x - shoot.vx * L, ty = shoot.y - shoot.vy * L, a = Math.max(0, 1 - shoot.life / 0.9);
        const g = ctx.createLinearGradient(shoot.x, shoot.y, tx, ty); g.addColorStop(0, col(0.9 * a)); g.addColorStop(1, col(0));
        ctx.strokeStyle = g; ctx.lineWidth = 2 * k; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(shoot.x, shoot.y); ctx.lineTo(tx, ty); ctx.stroke();
        if (a <= 0) { shoot = null; nextShoot = t + rnd(5000, 12000); }
      }
    } else if (mode === 'firefly') {
      for (const p of ps) {
        p.ph += p.tw * dt; p.sw += rnd(-1.2, 1.2) * dt; // sw 当方向角，慢慢随机转弯
        p.x += Math.cos(p.sw) * p.v * dt; p.y += Math.sin(p.sw) * p.v * dt;
        if (p.x < -20) p.x = w + 20; if (p.x > w + 20) p.x = -20; if (p.y < -20) p.y = h + 20; if (p.y > h + 20) p.y = -20;
        const a = Math.max(0, Math.sin(p.ph * 2)) ** 1.5; // 一亮一灭
        glow(p.x, p.y, p.r * 7, 0.5 * a);
        ctx.fillStyle = col(0.95 * a); ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.3); ctx.fill();
      }
    } else if (mode === 'bokeh') {
      for (const p of ps) {
        p.ph += p.tw * dt; p.y -= p.v * dt; if (p.y < -p.r) { p.y = h + p.r; p.x = rnd(0, w); }
        const x = p.x + Math.sin(p.ph) * p.sw, a = p.a * (0.6 + 0.4 * Math.sin(p.ph * 1.3));
        const g = ctx.createRadialGradient(x, p.y, 0, x, p.y, p.r);
        g.addColorStop(0, col(a)); g.addColorStop(0.75, col(a * 0.75)); g.addColorStop(1, col(0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, p.y, p.r, 0, 6.3); ctx.fill();
      }
    } else if (mode === 'rays') {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (const p of ps) {
        p.ph += p.tw * dt;
        const ang = Math.sin(p.ph) * p.sw, a = p.a * (0.6 + 0.4 * Math.sin(p.ph * 1.7)), len = h * 1.25;
        ctx.save(); ctx.translate(p.x, -h * 0.08); ctx.rotate(ang);
        const g = ctx.createLinearGradient(0, 0, 0, len); g.addColorStop(0, col(a)); g.addColorStop(1, col(0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(-p.r * 0.15, 0); ctx.lineTo(p.r * 0.15, 0); ctx.lineTo(p.r, len); ctx.lineTo(-p.r, len); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }
  };
  raf = requestAnimationFrame(frame);
  signal.addEventListener('abort', () => cancelAnimationFrame(raf));
}
