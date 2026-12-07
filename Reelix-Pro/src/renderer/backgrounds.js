/* Reelix Pro — animated app backgrounds (20 styles + off), drawn in the app's own accent colour.
 * Each style is a small function that gets a drawing context and returns a draw(t, dt) step.
 * Everything is made in code: no images, no outside assets. Paused while the window is hidden. */
'use strict';
(function () {
  const R = Math.random, TAU = Math.PI * 2;
  const rnd = (a, b) => a + R() * (b - a);

  // ---------- the 20 styles ----------
  const STYLES = {
    dots: { name: 'Floating dots', make(c) {
      const P = Array.from({ length: 70 }, () => ({ x: R(), y: R(), r: R() * 1.6 + 0.3, v: R() * 0.00025 + 0.00005, p: R() * TAU }));
      return (t, dt) => { for (const p of P) { p.y -= p.v * dt * c.speed; if (p.y < -0.02) { p.y = 1.02; p.x = R(); }
        c.x.fillStyle = c.col(0.25 + 0.35 * Math.sin(t / 900 + p.p)); c.x.beginPath(); c.x.arc((p.x + Math.sin(t / 4000 + p.p) * 0.01) * c.W, p.y * c.H, p.r * c.dpr, 0, TAU); c.x.fill(); } };
    } },
    twinkle: { name: 'Twinkling stars', make(c) {
      const P = Array.from({ length: 140 }, () => ({ x: R(), y: R(), r: R() * 1.3 + 0.2, p: R() * TAU, s: rnd(0.5, 2) }));
      return (t) => { for (const p of P) { const a = Math.pow(0.5 + 0.5 * Math.sin(t / 700 * p.s * c.speed + p.p), 3);
        c.x.fillStyle = c.col(0.1 + 0.7 * a, true); c.x.beginPath(); c.x.arc(p.x * c.W, p.y * c.H, p.r * c.dpr * (0.6 + a), 0, TAU); c.x.fill(); } };
    } },
    warp: { name: 'Warp speed', make(c) {
      const P = Array.from({ length: 160 }, () => ({ a: R() * TAU, d: R(), v: rnd(0.2, 1) }));
      return (t, dt) => { const cx = c.W / 2, cy = c.H / 2, M = Math.hypot(cx, cy); c.x.lineCap = 'round';
        for (const p of P) { const d0 = p.d; p.d += p.v * 0.00018 * dt * c.speed * (0.2 + p.d * 3); if (p.d > 1) { p.d = 0.02; p.a = R() * TAU; }
          c.x.strokeStyle = c.col(Math.min(0.8, p.d * 1.2), true); c.x.lineWidth = (0.4 + p.d * 2) * c.dpr;
          c.x.beginPath(); c.x.moveTo(cx + Math.cos(p.a) * d0 * M, cy + Math.sin(p.a) * d0 * M); c.x.lineTo(cx + Math.cos(p.a) * p.d * M, cy + Math.sin(p.a) * p.d * M); c.x.stroke(); } };
    } },
    snow: { name: 'Snowfall', make(c) {
      const P = Array.from({ length: 120 }, () => ({ x: R(), y: R(), r: rnd(0.6, 2.6), v: rnd(0.00004, 0.00016), p: R() * TAU }));
      return (t, dt) => { for (const p of P) { p.y += p.v * dt * c.speed * (0.5 + p.r / 3); if (p.y > 1.02) { p.y = -0.02; p.x = R(); }
        c.x.fillStyle = c.light ? c.col(0.35) : `rgba(255,255,255,${0.25 + p.r / 6})`; c.x.beginPath(); c.x.arc((p.x + Math.sin(t / 1800 + p.p) * 0.015) * c.W, p.y * c.H, p.r * c.dpr, 0, TAU); c.x.fill(); } };
    } },
    rain: { name: 'Rain', make(c) {
      const P = Array.from({ length: 130 }, () => ({ x: R(), y: R(), l: rnd(0.02, 0.05), v: rnd(0.0007, 0.0013) }));
      return (t, dt) => { c.x.lineWidth = 1 * c.dpr; for (const p of P) { p.y += p.v * dt * c.speed; if (p.y > 1.05) { p.y = -0.05; p.x = R(); }
        c.x.strokeStyle = c.col(0.22); c.x.beginPath(); c.x.moveTo(p.x * c.W, p.y * c.H); c.x.lineTo((p.x - p.l * 0.15) * c.W, (p.y - p.l) * c.H); c.x.stroke(); } };
    } },
    bubbles: { name: 'Bubbles', make(c) {
      const P = Array.from({ length: 34 }, () => ({ x: R(), y: R(), r: rnd(4, 26), v: rnd(0.00003, 0.0001), p: R() * TAU }));
      return (t, dt) => { for (const p of P) { p.y -= p.v * dt * c.speed; if (p.y < -0.06) { p.y = 1.06; p.x = R(); }
        const X = (p.x + Math.sin(t / 2200 + p.p) * 0.02) * c.W, Y = p.y * c.H, r = p.r * c.dpr;
        c.x.strokeStyle = c.col(0.28); c.x.lineWidth = 1.2 * c.dpr; c.x.beginPath(); c.x.arc(X, Y, r, 0, TAU); c.x.stroke();
        c.x.fillStyle = c.col(0.06); c.x.fill(); c.x.fillStyle = c.col(0.35, true); c.x.beginPath(); c.x.arc(X - r * 0.35, Y - r * 0.35, r * 0.18, 0, TAU); c.x.fill(); } };
    } },
    fireflies: { name: 'Fireflies', make(c) {
      const P = Array.from({ length: 45 }, () => ({ x: R(), y: R(), a: R() * TAU, v: rnd(0.00002, 0.00006), p: R() * TAU }));
      return (t, dt) => { c.x.globalCompositeOperation = 'lighter';
        for (const p of P) { p.a += (R() - 0.5) * 0.08; p.x += Math.cos(p.a) * p.v * dt * c.speed; p.y += Math.sin(p.a) * p.v * dt * c.speed;
          if (p.x < 0 || p.x > 1) p.a = Math.PI - p.a; if (p.y < 0 || p.y > 1) p.a = -p.a; p.x = Math.min(1, Math.max(0, p.x)); p.y = Math.min(1, Math.max(0, p.y));
          const glow = Math.max(0, Math.sin(t / 600 + p.p)), X = p.x * c.W, Y = p.y * c.H, r = (6 + glow * 10) * c.dpr;
          const g = c.x.createRadialGradient(X, Y, 0, X, Y, r); g.addColorStop(0, c.col(0.5 * glow + 0.08, true)); g.addColorStop(1, c.col(0));
          c.x.fillStyle = g; c.x.fillRect(X - r, Y - r, r * 2, r * 2); }
        c.x.globalCompositeOperation = 'source-over'; };
    } },
    aurora: { name: 'Aurora', make(c) {
      return (t) => { const s = t / 6000 * c.speed;
        for (let k = 0; k < 3; k++) { c.x.beginPath(); c.x.moveTo(0, c.H);
          for (let i = 0; i <= 40; i++) { const X = (i / 40) * c.W, Y = c.H * (0.32 + k * 0.1) + Math.sin(i * 0.35 + s * (1 + k * 0.4) + k) * c.H * 0.06 + Math.sin(i * 0.12 - s * 0.7) * c.H * 0.05; c.x.lineTo(X, Y); }
          c.x.lineTo(c.W, c.H); c.x.closePath();
          const g = c.x.createLinearGradient(0, c.H * 0.2, 0, c.H); g.addColorStop(0, c.col(0.16 - k * 0.03, k === 1)); g.addColorStop(0.5, c.col(0.04)); g.addColorStop(1, c.col(0));
          c.x.fillStyle = g; c.x.fill(); } };
    } },
    waves: { name: 'Waves', make(c) {
      return (t) => { const s = t / 1600 * c.speed; c.x.lineWidth = 1.2 * c.dpr;
        for (let k = 0; k < 7; k++) { c.x.strokeStyle = c.col(0.08 + k * 0.025, k % 2 === 1); c.x.beginPath();
          for (let i = 0; i <= 80; i++) { const X = (i / 80) * c.W, Y = c.H * (0.55 + k * 0.05) + Math.sin(i * 0.15 + s + k * 0.6) * c.H * 0.03 * (1 + k * 0.2); i ? c.x.lineTo(X, Y) : c.x.moveTo(X, Y); }
          c.x.stroke(); } };
    } },
    constellation: { name: 'Constellation', make(c) {
      const P = Array.from({ length: 55 }, () => ({ x: R(), y: R(), vx: rnd(-1, 1) * 0.00003, vy: rnd(-1, 1) * 0.00003 }));
      return (t, dt) => { const max = Math.min(c.W, c.H) * 0.16;
        for (const p of P) { p.x += p.vx * dt * c.speed; p.y += p.vy * dt * c.speed; if (p.x < 0 || p.x > 1) p.vx *= -1; if (p.y < 0 || p.y > 1) p.vy *= -1; }
        c.x.lineWidth = 0.8 * c.dpr;
        for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) { const d = Math.hypot((P[i].x - P[j].x) * c.W, (P[i].y - P[j].y) * c.H); if (d > max) continue;
          c.x.strokeStyle = c.col(0.25 * (1 - d / max)); c.x.beginPath(); c.x.moveTo(P[i].x * c.W, P[i].y * c.H); c.x.lineTo(P[j].x * c.W, P[j].y * c.H); c.x.stroke(); }
        c.x.fillStyle = c.col(0.55, true); for (const p of P) { c.x.beginPath(); c.x.arc(p.x * c.W, p.y * c.H, 1.6 * c.dpr, 0, TAU); c.x.fill(); } };
    } },
    code: { name: 'Digital rain', make(c) {
      const cols = [], fs = 14;
      return (t, dt) => { const n = Math.ceil(c.W / (fs * c.dpr)); while (cols.length < n) cols.push({ y: R() * -40, v: rnd(0.006, 0.016) });
        c.x.font = `${fs * c.dpr}px Consolas, monospace`;
        for (let i = 0; i < n; i++) { const k = cols[i]; k.y += k.v * dt * c.speed; if (k.y * fs * c.dpr > c.H + 200) { k.y = rnd(-30, 0); }
          for (let j = 0; j < 14; j++) { const Y = (k.y - j) * fs * c.dpr; if (Y < 0 || Y > c.H) continue;
            c.x.fillStyle = c.col(j === 0 ? 0.55 : 0.25 * (1 - j / 14), j === 0); c.x.fillText(((i * 7 + j * 13 + ((t / 400) | 0)) % 2) ? '1' : '0', i * fs * c.dpr, Y); } } };
    } },
    hex: { name: 'Hexagon pulse', make(c) {
      return (t) => { const s = 34 * c.dpr, h = s * Math.sqrt(3) / 2, cx = c.W / 2, cy = c.H / 2, M = Math.hypot(cx, cy); c.x.lineWidth = 1 * c.dpr;
        for (let row = -1; row * h < c.H + h; row++) for (let col = -1; col * s * 1.5 < c.W + s; col++) {
          const X = col * s * 1.5, Y = row * h * 2 + (col % 2 ? h : 0), d = Math.hypot(X - cx, Y - cy) / M;
          const a = 0.04 + 0.22 * Math.pow(Math.max(0, Math.sin(d * 9 - t / 900 * c.speed)), 6);
          c.x.strokeStyle = c.col(a); c.x.beginPath(); for (let k = 0; k < 6; k++) { const an = (k / 6) * TAU; const px = X + Math.cos(an) * s * 0.92, py = Y + Math.sin(an) * s * 0.92; k ? c.x.lineTo(px, py) : c.x.moveTo(px, py); } c.x.closePath(); c.x.stroke(); } };
    } },
    grid: { name: 'Retro grid', make(c) {
      return (t) => { const hz = c.H * 0.55, s = (t / 1500 * c.speed) % 1; c.x.lineWidth = 1 * c.dpr;
        for (let i = 0; i < 16; i++) { const z = (i + s) / 16, Y = hz + (c.H - hz) * z * z; c.x.strokeStyle = c.col(0.05 + 0.25 * z); c.x.beginPath(); c.x.moveTo(0, Y); c.x.lineTo(c.W, Y); c.x.stroke(); }
        for (let i = -12; i <= 12; i++) { c.x.strokeStyle = c.col(0.12); c.x.beginPath(); c.x.moveTo(c.W / 2 + i * c.W * 0.015, hz); c.x.lineTo(c.W / 2 + i * c.W * 0.16, c.H); c.x.stroke(); }
        const g = c.x.createRadialGradient(c.W / 2, hz, 0, c.W / 2, hz, c.W * 0.3); g.addColorStop(0, c.col(0.18, true)); g.addColorStop(1, c.col(0)); c.x.fillStyle = g; c.x.fillRect(0, 0, c.W, c.H); };
    } },
    nebula: { name: 'Nebula clouds', make(c) {
      const P = Array.from({ length: 7 }, (_, i) => ({ x: R(), y: R(), r: rnd(0.25, 0.45), p: R() * TAU, alt: i % 2 === 1 }));
      return (t) => { c.x.globalCompositeOperation = 'lighter';
        for (const p of P) { const X = (p.x + Math.sin(t / 9000 * c.speed + p.p) * 0.08) * c.W, Y = (p.y + Math.cos(t / 11000 * c.speed + p.p) * 0.08) * c.H, r = p.r * Math.max(c.W, c.H);
          const g = c.x.createRadialGradient(X, Y, 0, X, Y, r); g.addColorStop(0, c.col(0.1, p.alt)); g.addColorStop(1, c.col(0)); c.x.fillStyle = g; c.x.fillRect(0, 0, c.W, c.H); }
        c.x.globalCompositeOperation = 'source-over'; };
    } },
    ripples: { name: 'Ripples', make(c) {
      const P = [];
      return (t, dt) => { if (R() < 0.012 * c.speed * dt / 16) P.push({ x: R(), y: R(), r: 0, alt: R() < 0.5 });
        c.x.lineWidth = 1.4 * c.dpr;
        for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; p.r += 0.00012 * dt * c.speed; if (p.r > 0.35) { P.splice(i, 1); continue; }
          for (let k = 0; k < 3; k++) { const r = (p.r - k * 0.03) * Math.max(c.W, c.H); if (r <= 0) continue; c.x.strokeStyle = c.col(0.3 * (1 - p.r / 0.35), p.alt); c.x.beginPath(); c.x.arc(p.x * c.W, p.y * c.H, r, 0, TAU); c.x.stroke(); } } };
    } },
    orbits: { name: 'Orbits', make(c) {
      const P = Array.from({ length: 9 }, (_, i) => ({ r: 0.1 + i * 0.07, v: rnd(0.4, 1.2) * (i % 2 ? 1 : -1), p: R() * TAU, n: 1 + (i % 3) }));
      return (t) => { const cx = c.W * 0.72, cy = c.H * 0.4, M = Math.min(c.W, c.H); c.x.lineWidth = 1 * c.dpr;
        for (const o of P) { c.x.strokeStyle = c.col(0.07); c.x.beginPath(); c.x.ellipse(cx, cy, o.r * M * 1.4, o.r * M * 0.55, -0.35, 0, TAU); c.x.stroke();
          for (let k = 0; k < o.n; k++) { const a = o.p + t / 9000 * o.v * c.speed + (k / o.n) * TAU, X = cx + Math.cos(a) * o.r * M * 1.4 * Math.cos(-0.35) - Math.sin(a) * o.r * M * 0.55 * Math.sin(-0.35), Y = cy + Math.cos(a) * o.r * M * 1.4 * Math.sin(-0.35) + Math.sin(a) * o.r * M * 0.55 * Math.cos(-0.35);
            c.x.fillStyle = c.col(0.6, k % 2 === 1); c.x.beginPath(); c.x.arc(X, Y, 2.2 * c.dpr, 0, TAU); c.x.fill(); } } };
    } },
    confetti: { name: 'Confetti', make(c) {
      const P = Array.from({ length: 70 }, () => ({ x: R(), y: R(), v: rnd(0.00005, 0.00014), a: R() * TAU, s: rnd(-0.004, 0.004), w: rnd(4, 9), alt: R() < 0.5 }));
      return (t, dt) => { for (const p of P) { p.y += p.v * dt * c.speed; p.a += p.s * dt * c.speed; if (p.y > 1.03) { p.y = -0.03; p.x = R(); }
        c.x.save(); c.x.translate((p.x + Math.sin(t / 1500 + p.a) * 0.01) * c.W, p.y * c.H); c.x.rotate(p.a); c.x.scale(1, Math.cos(p.a * 2));
        c.x.fillStyle = c.col(0.4, p.alt); c.x.fillRect(-p.w * c.dpr / 2, -p.w * c.dpr / 4, p.w * c.dpr, p.w * c.dpr / 2); c.x.restore(); } };
    } },
    lava: { name: 'Lava lamp', make(c) {
      const P = Array.from({ length: 9 }, () => ({ x: rnd(0.1, 0.9), y: R(), r: rnd(0.07, 0.15), v: rnd(0.4, 1) * (R() < 0.5 ? 1 : -1), p: R() * TAU, alt: R() < 0.5 }));
      return (t) => { c.x.save(); c.x.filter = `blur(${18 * c.dpr}px)`;
        for (const p of P) { const Y = (0.5 + Math.sin(t / 7000 * p.v * c.speed + p.p) * 0.45) * c.H, X = (p.x + Math.sin(t / 9000 + p.p) * 0.05) * c.W, r = p.r * Math.min(c.W, c.H);
          c.x.fillStyle = c.col(0.16, p.alt); c.x.beginPath(); c.x.arc(X, Y, r, 0, TAU); c.x.fill(); }
        c.x.restore(); };
    } },
    meteors: { name: 'Shooting stars', make(c) {
      const S = Array.from({ length: 80 }, () => ({ x: R(), y: R(), r: R() * 1.1 + 0.2 })), M = [];
      return (t, dt) => { c.x.fillStyle = c.col(0.35, true); for (const s of S) { c.x.beginPath(); c.x.arc(s.x * c.W, s.y * c.H, s.r * c.dpr, 0, TAU); c.x.fill(); }
        if (R() < 0.006 * c.speed * dt / 16) M.push({ x: rnd(0.2, 1.1), y: rnd(-0.1, 0.4), l: 0 });
        c.x.lineCap = 'round';
        for (let i = M.length - 1; i >= 0; i--) { const m = M[i]; m.l += 0.0012 * dt * c.speed; if (m.l > 1) { M.splice(i, 1); continue; }
          const X = (m.x - m.l * 0.5) * c.W, Y = (m.y + m.l * 0.3) * c.H, g = c.x.createLinearGradient(X, Y, X + 0.12 * c.W, Y - 0.072 * c.H);
          g.addColorStop(0, c.col(0.8 * (1 - m.l), true)); g.addColorStop(1, c.col(0)); c.x.strokeStyle = g; c.x.lineWidth = 2 * c.dpr; c.x.beginPath(); c.x.moveTo(X, Y); c.x.lineTo(X + 0.12 * c.W, Y - 0.072 * c.H); c.x.stroke(); } };
    } },
    embers: { name: 'Rising embers', make(c) {
      const P = Array.from({ length: 80 }, () => ({ x: R(), y: R(), v: rnd(0.00006, 0.0002), r: rnd(0.6, 2.2), p: R() * TAU }));
      return (t, dt) => { c.x.globalCompositeOperation = 'lighter';
        for (const p of P) { p.y -= p.v * dt * c.speed; if (p.y < -0.02) { p.y = 1.02; p.x = R(); }
          const life = p.y, X = (p.x + Math.sin(t / 900 + p.p) * 0.012) * c.W, Y = p.y * c.H;
          c.x.fillStyle = c.col(0.15 + 0.5 * life * (0.6 + 0.4 * Math.sin(t / 200 + p.p)), p.r > 1.5); c.x.beginPath(); c.x.arc(X, Y, p.r * c.dpr, 0, TAU); c.x.fill(); }
        c.x.globalCompositeOperation = 'source-over'; };
    } },
  };
  const ORDER = Object.keys(STYLES);

  // ---------- colours: follow the app's accent, readable in light and dark looks ----------
  let rgb = [150, 140, 255], rgb2 = [120, 200, 255], light = false;
  function parse(v, fb) { const k = document.createElement('canvas').getContext('2d'); k.fillStyle = '#000'; k.fillStyle = v || fb; const s = k.fillStyle;
    if (s[0] === '#') return [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)); const m = s.match(/\d+/g); return m ? m.slice(0, 3).map(Number) : [150, 140, 255]; }
  function readColours() {
    const cs = getComputedStyle(document.documentElement);
    rgb = parse(cs.getPropertyValue('--accent').trim(), '#8c7bff'); rgb2 = parse(cs.getPropertyValue('--accent2').trim() || cs.getPropertyValue('--accent').trim(), '#5ac8ff');
    light = document.documentElement.classList.contains('light');
    if (!light) { rgb = rgb.map((v) => Math.round(v + (255 - v) * 0.35)); rgb2 = rgb2.map((v) => Math.round(v + (255 - v) * 0.35)); }
  }
  const col = (a, alt) => { const c = alt ? rgb2 : rgb; return `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, light ? a * 0.6 : a))})`; };

  // ---------- the running background ----------
  const cv = document.getElementById('fx'), x = cv.getContext('2d');
  const ctx = { x, W: 0, H: 0, dpr: 1, col, speed: 1, get light() { return light; } };
  let cur = null, step = null, last = 0;
  function size() { ctx.dpr = devicePixelRatio || 1; ctx.W = cv.width = innerWidth * ctx.dpr; ctx.H = cv.height = innerHeight * ctx.dpr; }
  function set(id) {
    if (id === cur) return; cur = id;
    step = id && id !== 'off' && STYLES[id] ? STYLES[id].make(ctx) : null;
    x.clearRect(0, 0, ctx.W, ctx.H);
  }
  function frame(t) {
    requestAnimationFrame(frame);
    if (document.hidden || !step) return;
    const dt = Math.min(64, last ? t - last : 16); last = t;
    const all = window.__reelixSettings && window.__reelixSettings(), s = (all && all.general) || {};
    ctx.speed = (s.bgSpeed || 1) * (document.body.classList.contains('recording') ? 3 : 1);
    x.clearRect(0, 0, ctx.W, ctx.H);
    x.globalAlpha = Math.max(0.2, Math.min(1, s.bgStrength == null ? 1 : s.bgStrength));
    step(t, dt); x.globalAlpha = 1;
  }
  size(); addEventListener('resize', size); readColours(); setInterval(readColours, 1500);
  new MutationObserver(readColours).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-look'] });
  set('dots'); requestAnimationFrame(frame);

  // ---------- small live previews for the picker ----------
  function preview(canvas, id) {
    const k = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const pc = { x: k, W, H, dpr: 0.5, col, speed: 1, get light() { return light; } };
    const st = id === 'off' ? null : STYLES[id].make(pc);
    let t = 0, alive = true;
    (function f() { if (!alive || !canvas.isConnected) return; t += 33; k.clearRect(0, 0, W, H); if (st) st(t, 33); setTimeout(() => requestAnimationFrame(f), 33); })();
    return () => { alive = false; };
  }

  window.ReelixBackgrounds = { list: () => [{ id: 'off', name: 'Off' }, ...ORDER.map((id) => ({ id, name: STYLES[id].name }))], set, preview };
})();
