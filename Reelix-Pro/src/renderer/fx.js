/* Reelix Pro — capture effects, drawn only inside the round capture button (blue family only).
 *  Start recording: "Hyperdrive Bloom" — light streaks, glass rings and dust racing out to the rim.
 *  Screenshot:      "Prism Iris" — glass shutter blades snap shut and open, with a few crystal shards.
 */
'use strict';
(function () {
  const C = ['#5aa8ff', '#2f8cff', '#1e6bff', '#0b4fd1', '#1a5fd6'];
  let cv = null, x = null, jobs = [], raf = 0, S = 0;
  function canvas() {
    const btn = document.getElementById('recBtn');
    if (!btn) return false;
    if (!cv || !btn.contains(cv)) {
      cv = document.createElement('canvas'); cv.className = 'rec-fx';
      btn.append(cv); x = cv.getContext('2d');
    }
    S = btn.offsetWidth >= 40 ? btn.offsetWidth : 140;
    cv.width = S * devicePixelRatio; cv.height = S * devicePixelRatio;
    return true;
  }
  function loop(now) {
    x.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    x.clearRect(0, 0, S, S);
    x.save(); x.beginPath(); x.arc(S / 2, S / 2, S / 2, 0, 7); x.clip();
    jobs = jobs.filter((j) => { const t = (now - j.t0) / j.dur; if (t >= 1) return false; j.draw(Math.max(0, t)); return true; });
    x.restore();
    raf = jobs.length ? requestAnimationFrame(loop) : 0;
  }
  function run(dur, draw) { if (!canvas()) return; jobs.push({ t0: performance.now(), dur, draw }); if (!raf) raf = requestAnimationFrame(loop); }
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const rnd = (a, b) => a + Math.random() * (b - a);

  function hyperdrive() {
    if (!canvas()) return;
    const c = S / 2, R = S / 2;
    const streaks = Array.from({ length: 36 }, () => ({ a: rnd(0, 6.283), s: rnd(0.5, 1), w: rnd(0.8, 1.8) }));
    const dust = Array.from({ length: 40 }, () => ({ a: rnd(0, 6.283), v: rnd(0.3, 1), r: rnd(0.6, 1.6), c: C[(Math.random() * C.length) | 0] }));
    run(1200, (t) => {
      const e = ease(t), f = 1 - t;
      x.globalCompositeOperation = 'lighter';
      const g = x.createRadialGradient(c, c, 0, c, c, R);
      g.addColorStop(0, `rgba(90,168,255,${0.45 * f})`); g.addColorStop(1, 'rgba(11,79,209,0)');
      x.fillStyle = g; x.fillRect(0, 0, S, S);
      for (const s of streaks) {
        const r0 = R * 0.15 + R * 0.9 * ease(Math.min(1, t * 1.5 * s.s)), len = R * 0.35 * (1 - t);
        x.strokeStyle = `rgba(47,140,255,${0.8 * f})`; x.lineWidth = s.w;
        x.beginPath(); x.moveTo(c + Math.cos(s.a) * r0, c + Math.sin(s.a) * r0); x.lineTo(c + Math.cos(s.a) * (r0 + len), c + Math.sin(s.a) * (r0 + len)); x.stroke();
      }
      for (let k = 0; k < 3; k++) {
        const tk = Math.max(0, t - k * 0.15) / (1 - k * 0.15); if (tk <= 0) continue;
        const r = R * 0.12 + R * 0.88 * ease(tk);
        x.globalAlpha = 1 - tk; x.lineWidth = 3 * (1 - tk) + 0.8; x.strokeStyle = '#2f8cff'; x.beginPath(); x.arc(c, c, r, 0, 7); x.stroke();
        x.lineWidth = 1; x.strokeStyle = '#5aa8ff'; x.beginPath(); x.arc(c, c, Math.max(0.5, r - 2), 0, 7); x.stroke();
      }
      x.globalAlpha = f;
      for (const d of dust) { const r = R * 0.1 + R * 0.85 * d.v * e; x.fillStyle = d.c; x.beginPath(); x.arc(c + Math.cos(d.a) * r, c + Math.sin(d.a) * r, d.r, 0, 7); x.fill(); }
      x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
    });
  }

  function prismIris() {
    if (!canvas()) return;
    const c = S / 2, R = S * 0.75, N = 7;
    const shards = Array.from({ length: 16 }, () => ({ a: rnd(0, 6.283), v: rnd(0.4, 1), s: rnd(3, 7), rot: rnd(-4, 4), c: C[(Math.random() * C.length) | 0] }));
    run(850, (t) => {
      const close = t < 0.3 ? ease(t / 0.3) : 1 - ease(Math.min(1, (t - 0.3) / 0.45));
      if (close > 0.01) {
        const hole = R * (1 - close * 0.96), tw = close * 0.7;
        for (let i = 0; i < N; i++) {
          const a0 = (i / N) * 6.283 + tw, a1 = ((i + 1) / N) * 6.283 + tw;
          x.beginPath();
          x.moveTo(c + Math.cos(a0) * hole, c + Math.sin(a0) * hole);
          x.lineTo(c + Math.cos(a0 + 0.9) * R * 1.5, c + Math.sin(a0 + 0.9) * R * 1.5);
          x.lineTo(c + Math.cos(a1 + 0.9) * R * 1.5, c + Math.sin(a1 + 0.9) * R * 1.5);
          x.lineTo(c + Math.cos(a1) * hole, c + Math.sin(a1) * hole); x.closePath();
          const g = x.createLinearGradient(c, c, c + Math.cos(a0 + 0.9) * R, c + Math.sin(a0 + 0.9) * R);
          g.addColorStop(0, `rgba(47,140,255,${0.85 * close})`); g.addColorStop(1, `rgba(6,26,61,${0.95 * close})`);
          x.fillStyle = g; x.fill(); x.strokeStyle = `rgba(90,168,255,${0.8 * close})`; x.lineWidth = 1; x.stroke();
        }
      }
      if (t > 0.3) {
        const k = ease((t - 0.3) / 0.7), f = 1 - k;
        x.globalCompositeOperation = 'lighter';
        for (const s of shards) {
          const r = S * 0.45 * s.v * k;
          x.save(); x.translate(c + Math.cos(s.a) * r, c + Math.sin(s.a) * r); x.rotate(s.rot * k); x.globalAlpha = f;
          x.beginPath(); x.moveTo(0, -s.s); x.lineTo(s.s * 0.45, 0); x.lineTo(0, s.s); x.lineTo(-s.s * 0.45, 0); x.closePath();
          x.fillStyle = s.c; x.fill(); x.restore();
        }
        x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
      }
    });
  }

  window.ReelixFx = { record: hyperdrive, screenshot: prismIris };
})();
