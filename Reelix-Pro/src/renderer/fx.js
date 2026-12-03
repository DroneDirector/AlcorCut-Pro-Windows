/* Reelix Pro — capture effects, blue family only.
 *  "Hyperdrive Bloom" (start recording): warp streaks, glass shock rings, a hexagon wave and light dust.
 *  "Prism Iris" (screenshot): glass shutter blades snap shut and open, crystal shards and a scan sweep.
 */
'use strict';
(function () {
  const C = ['#e6f6ff', '#9fd6ff', '#38e1ff', '#2f8cff', '#1e6bff', '#0b4fd1'];
  let cv = null, x = null, jobs = [], raf = 0;
  function canvas() {
    if (cv) return;
    cv = document.createElement('canvas'); cv.id = 'fxBurst';
    Object.assign(cv.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: 80 });
    document.body.append(cv); x = cv.getContext('2d');
    const rs = () => { cv.width = innerWidth * devicePixelRatio; cv.height = innerHeight * devicePixelRatio; };
    rs(); addEventListener('resize', rs);
  }
  function loop(now) {
    x.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    x.clearRect(0, 0, innerWidth, innerHeight);
    jobs = jobs.filter((j) => { const t = (now - j.t0) / j.dur; if (t >= 1) return false; j.draw(Math.max(0, t), now); return true; });
    raf = jobs.length ? requestAnimationFrame(loop) : 0;
    if (!raf) x.clearRect(0, 0, innerWidth, innerHeight);
  }
  function run(dur, draw) { canvas(); jobs.push({ t0: performance.now(), dur, draw }); if (!raf) raf = requestAnimationFrame(loop); }
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const rnd = (a, b) => a + Math.random() * (b - a);

  function hyperdrive(cx, cy) {
    const R = Math.hypot(innerWidth, innerHeight);
    const streaks = Array.from({ length: 90 }, () => ({ a: rnd(0, Math.PI * 2), s: rnd(0.4, 1), w: rnd(0.6, 2.4), c: C[(Math.random() * 4) | 0] }));
    const dust = Array.from({ length: 140 }, () => ({ a: rnd(0, Math.PI * 2), v: rnd(0.15, 0.75), r: rnd(0.6, 2.2), c: C[(Math.random() * 5) | 0] }));
    run(1400, (t) => {
      const e = ease(t), fade = 1 - t;
      // core bloom
      const g = x.createRadialGradient(cx, cy, 0, cx, cy, 160 + 260 * e);
      g.addColorStop(0, `rgba(230,246,255,${0.55 * fade})`); g.addColorStop(0.35, `rgba(56,225,255,${0.28 * fade})`); g.addColorStop(1, 'rgba(11,79,209,0)');
      x.fillStyle = g; x.fillRect(0, 0, innerWidth, innerHeight);
      // warp streaks
      x.globalCompositeOperation = 'lighter';
      for (const s of streaks) {
        const r0 = 40 + R * 0.55 * ease(Math.min(1, t * 1.6 * s.s)), len = 60 + 240 * s.s * (1 - t);
        const x0 = cx + Math.cos(s.a) * r0, y0 = cy + Math.sin(s.a) * r0, x1 = cx + Math.cos(s.a) * (r0 + len), y1 = cy + Math.sin(s.a) * (r0 + len);
        const lg = x.createLinearGradient(x0, y0, x1, y1); lg.addColorStop(0, 'rgba(56,225,255,0)'); lg.addColorStop(1, s.c);
        x.strokeStyle = lg; x.globalAlpha = fade * 0.9; x.lineWidth = s.w; x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke();
      }
      // glass shock rings (cyan + deep blue edges, like refraction)
      for (let k = 0; k < 3; k++) {
        const tk = Math.max(0, t - k * 0.12) / (1 - k * 0.12); if (tk <= 0) continue;
        const r = 30 + (R * 0.6) * ease(tk), a = (1 - tk) * 0.8;
        x.globalAlpha = a; x.lineWidth = 6 * (1 - tk) + 1;
        x.strokeStyle = '#38e1ff'; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.stroke();
        x.strokeStyle = '#1e6bff'; x.lineWidth = 2; x.beginPath(); x.arc(cx, cy, r + 5, 0, 7); x.stroke();
        x.strokeStyle = 'rgba(255,255,255,.9)'; x.lineWidth = 1; x.beginPath(); x.arc(cx, cy, r - 3, 0, 7); x.stroke();
      }
      // hexagon wave riding the first ring
      const hr = 30 + R * 0.6 * e, hs = 14;
      x.globalAlpha = fade * 0.55; x.strokeStyle = '#9fd6ff'; x.lineWidth = 1;
      for (let a = 0; a < Math.PI * 2; a += hs / Math.max(hr, 1) * 1.8) {
        const px = cx + Math.cos(a) * hr, py = cy + Math.sin(a) * hr;
        if (px < -20 || py < -20 || px > innerWidth + 20 || py > innerHeight + 20) continue;
        x.beginPath(); for (let i = 0; i < 6; i++) { const q = i * Math.PI / 3 + a; x.lineTo(px + Math.cos(q) * hs * (1 - t * 0.5), py + Math.sin(q) * hs * (1 - t * 0.5)); } x.closePath(); x.stroke();
      }
      // light dust
      for (const d of dust) {
        const r = 20 + R * 0.5 * d.v * e;
        x.globalAlpha = fade; x.fillStyle = d.c; x.beginPath(); x.arc(cx + Math.cos(d.a) * r, cy + Math.sin(d.a) * r, d.r, 0, 7); x.fill();
      }
      x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
    });
  }

  function prismIris() {
    const W = innerWidth, H = innerHeight, cx = W / 2, cy = H / 2, R = Math.hypot(W, H) * 0.6, N = 8;
    const shards = Array.from({ length: 46 }, () => ({ a: rnd(0, Math.PI * 2), v: rnd(0.3, 1), s: rnd(6, 18), rot: rnd(-4, 4), c: C[(Math.random() * 5) | 0] }));
    run(950, (t) => {
      // iris: close (0-.28) then open (.28-.7)
      const close = t < 0.28 ? ease(t / 0.28) : 1 - ease(Math.min(1, (t - 0.28) / 0.42));
      if (close > 0.01) {
        const hole = R * (1 - close * 0.97), twist = close * 0.6;
        for (let i = 0; i < N; i++) {
          const a0 = (i / N) * Math.PI * 2 + twist, a1 = ((i + 1) / N) * Math.PI * 2 + twist;
          x.beginPath();
          x.moveTo(cx + Math.cos(a0) * hole, cy + Math.sin(a0) * hole);
          x.lineTo(cx + Math.cos(a0 + 0.9) * R * 1.4, cy + Math.sin(a0 + 0.9) * R * 1.4);
          x.lineTo(cx + Math.cos(a1 + 0.9) * R * 1.4, cy + Math.sin(a1 + 0.9) * R * 1.4);
          x.lineTo(cx + Math.cos(a1) * hole, cy + Math.sin(a1) * hole);
          x.closePath();
          const g = x.createLinearGradient(cx + Math.cos(a0) * hole, cy + Math.sin(a0) * hole, cx + Math.cos(a0 + 0.9) * R, cy + Math.sin(a0 + 0.9) * R);
          g.addColorStop(0, `rgba(159,214,255,${0.78 * close})`); g.addColorStop(0.5, `rgba(30,107,255,${0.72 * close})`); g.addColorStop(1, `rgba(6,26,61,${0.85 * close})`);
          x.fillStyle = g; x.fill();
          x.strokeStyle = `rgba(230,246,255,${0.8 * close})`; x.lineWidth = 1.2; x.stroke();
        }
      }
      x.globalCompositeOperation = 'lighter';
      // flash bloom at the snap
      const snap = Math.max(0, 1 - Math.abs(t - 0.28) / 0.18);
      if (snap > 0) { const g = x.createRadialGradient(cx, cy, 0, cx, cy, R * 0.7); g.addColorStop(0, `rgba(230,246,255,${0.75 * snap})`); g.addColorStop(0.4, `rgba(56,225,255,${0.3 * snap})`); g.addColorStop(1, 'rgba(30,107,255,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
      // crystal shards after the snap
      if (t > 0.28) {
        const k = ease((t - 0.28) / 0.72), f = 1 - k;
        for (const s of shards) {
          const r = R * 0.9 * s.v * k, px = cx + Math.cos(s.a) * r, py = cy + Math.sin(s.a) * r;
          x.save(); x.translate(px, py); x.rotate(s.rot * k); x.globalAlpha = f;
          x.beginPath(); x.moveTo(0, -s.s); x.lineTo(s.s * 0.45, 0); x.lineTo(0, s.s); x.lineTo(-s.s * 0.45, 0); x.closePath();
          x.fillStyle = s.c; x.fill(); x.strokeStyle = 'rgba(255,255,255,.8)'; x.lineWidth = 0.8; x.stroke(); x.restore();
        }
        // scan sweep downwards
        const sy = H * k, sg = x.createLinearGradient(0, sy - 40, 0, sy + 40);
        sg.addColorStop(0, 'rgba(56,225,255,0)'); sg.addColorStop(0.5, `rgba(159,214,255,${0.55 * f})`); sg.addColorStop(1, 'rgba(56,225,255,0)');
        x.globalAlpha = 1; x.fillStyle = sg; x.fillRect(0, sy - 40, W, 80);
      }
      x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
    });
  }

  window.ReelixFx = {
    record() { const b = document.getElementById('recBtn'); const r = b && b.offsetParent ? b.getBoundingClientRect() : null; hyperdrive(r ? r.left + r.width / 2 : innerWidth / 2, r ? r.top + r.height / 2 : innerHeight / 2); },
    screenshot() { prismIris(); },
  };
})();
