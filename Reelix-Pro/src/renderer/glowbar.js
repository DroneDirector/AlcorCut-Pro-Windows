/* Reelix Pro - the glowing progress bar (updates).
 * Glass track with moving ridges, a glowing gradient fill in the app's accent colour, sparkling blocks along the
 * leading edge, a light that sweeps across the fill, sparks flying off the tip and a rim that moves around. */
'use strict';
(function () {
  // any CSS colour → [r, g, b]
  const probe = document.createElement('canvas').getContext('2d');
  function rgb(c) { probe.fillStyle = '#000'; probe.fillStyle = c; const h = probe.fillStyle; if (h[0] === '#') { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; } const m = h.match(/[\d.]+/g) || [0, 0, 0]; return m.slice(0, 3).map(Number); }
  const css = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

  class GlowBar {
    constructor(host, height = 18) {
      this.host = host; this.h = height; this.target = 0; this.shown = 0; this.indet = false; this.active = true; this.t0 = performance.now();
      this.cv = document.createElement('canvas');
      this.cv.className = 'glowbar'; this.cv.style.cssText = `display:block;width:100%;height:${height}px`;
      host.innerHTML = ''; host.appendChild(this.cv);
      this.loop = this.loop.bind(this); requestAnimationFrame(this.loop);
    }
    set(frac) { this.indet = false; this.target = Math.max(0, Math.min(1, frac)); }
    scan(on) { this.indet = !!on; }          // "checking…": the fill runs again and again
    loop(now) {
      requestAnimationFrame(this.loop);
      if (!this.cv.isConnected || this.cv.offsetParent === null) return;   // hidden: draw nothing
      const dpr = window.devicePixelRatio || 1, W = this.cv.clientWidth, H = this.h;
      if (this.cv.width !== Math.round(W * dpr) || this.cv.height !== Math.round(H * dpr)) { this.cv.width = Math.round(W * dpr); this.cv.height = Math.round(H * dpr); }
      const x = this.cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
      const phase = ((now - this.t0) / 2200) % 1;
      let frac;
      if (this.indet) frac = 0.05 + (((now - this.t0) / 1400) % 1) * 0.95;
      else { this.shown += (this.target - this.shown) * 0.12; frac = this.shown; }
      // vibrant electric blue: deep blue → bright blue → icy cyan at the tip
      const acc = [30, 136, 255], dark = [0, 60, 255], light = [120, 230, 255], fg = [255, 255, 255];
      const r = H / 2;
      const round = (X, Y, w, h, rad) => { x.beginPath(); x.roundRect(X, Y, w, h, Math.min(rad, w / 2, h / 2)); };
      // glass track
      round(0, 0, W, H, r); x.fillStyle = 'rgba(13,16,22,.8)'; x.fill();
      // ridges
      x.save(); round(0, 0, W, H, r); x.clip();
      x.strokeStyle = css(fg, 0.07); x.lineWidth = 1;
      for (let X = -(phase * 6); X < W; X += 6) { x.beginPath(); x.moveTo(X + 0.5, H * 0.3); x.lineTo(X + 0.5, H * 0.7); x.stroke(); }
      x.restore();
      const fw = Math.max(0, Math.min(W, W * frac));
      if (fw > H * 0.5) {
        // glow under the fill
        x.save(); x.shadowColor = css([40, 160, 255], 0.95); x.shadowBlur = H * 1.1;
        round(0, 0, fw, H, r); x.fillStyle = css(acc, 0.6); x.fill(); x.restore();
        round(-3, -3, fw + 6, H + 6, H); x.fillStyle = css([60, 170, 255], 0.28); x.fill();
        // gradient fill
        const g = x.createLinearGradient(0, 0, Math.max(1, fw), 0);
        g.addColorStop(0, css(dark, 1)); g.addColorStop(0.55, css(acc, 1)); g.addColorStop(1, css(light, 1));
        round(0, 0, fw, H, r); x.fillStyle = g; x.fill();
        x.save(); round(0, 0, fw, H, r); x.clip();
        // sparkling blocks along the leading edge
        const bs = H / 3;
        for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
          const bx = fw - (i + 1) * bs; if (bx < 0) continue;
          const a = ((Math.sin(phase * 6.28 * 2 + i * 1.3 + j * 2.1) + 1) / 2) * (1 - i / 6) * 0.5;
          x.fillStyle = `rgba(255,255,255,${a})`; x.fillRect(bx, j * bs, bs - 1, bs - 1);
        }
        // light sweeping across the fill
        if (this.active) {
          const sx = phase * (fw + H * 2) - H;
          const sg = x.createLinearGradient(sx - H, 0, sx + H, 0);
          sg.addColorStop(0, 'rgba(255,255,255,0)'); sg.addColorStop(0.5, 'rgba(255,255,255,.55)'); sg.addColorStop(1, 'rgba(255,255,255,0)');
          x.fillStyle = sg; x.fillRect(Math.max(0, sx - H), 0, Math.min(H * 2, fw), H);
        }
        x.restore();
        // sparks off the tip
        for (let k = 0; k < 5; k++) {
          const f = (phase + k / 5) % 1, px = fw + f * H * 1.4, py = H / 2 + Math.sin((f + k) * 9) * H * 0.6;
          if (px < W + H) { x.beginPath(); x.arc(px, py, (1 - f) * H * 0.14 + 1, 0, Math.PI * 2); x.fillStyle = css(light, (1 - f) * 0.9); x.fill(); }
        }
      }
      // moving rim
      const rg = x.createLinearGradient(phase * W * 2 - W, 0, phase * W * 2, 0);
      rg.addColorStop(0, css(fg, 0.1)); rg.addColorStop(0.5, css(light, 0.85)); rg.addColorStop(1, css(fg, 0.1));
      round(0.75, 0.75, W - 1.5, H - 1.5, r); x.strokeStyle = rg; x.lineWidth = 1.5; x.stroke();
    }
  }
  window.ReelixGlowBar = GlowBar;
})();
