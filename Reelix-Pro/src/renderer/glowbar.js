/* Reelix Pro - the progress bar for updates.
 * An electric-blue energy bar: a glass tube with a bevelled highlight, a liquid fill that flows and shimmers,
 * a glowing comet head at the leading edge that sheds particles, a percentage that rides along, and
 * motion that reacts to progress - it springs to each new value, speeds up when data arrives quickly,
 * pulses on every jump, and bursts with light when it reaches 100%. While checking, a light sweeps back and forth. */
'use strict';
(function () {
  const BLUE = { deep: [0, 42, 190], main: [24, 120, 255], bright: [64, 170, 255], ice: [150, 232, 255], white: [235, 250, 255] };
  const css = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const PAD = 18;                 // room around the tube for the glow and the particles (the glow is kept within this so it never clips)

  class GlowBar {
    constructor(host, height = 22) {
      this.host = host; this.h = height;
      this.target = 0; this.pos = 0; this.vel = 0;     // spring towards the target
      this.indet = false; this.flash = 0; this.burst = 0; this.done = false;
      this.parts = []; this.last = performance.now(); this.t = 0; this.speed = 1; this.lastTargetAt = performance.now();
      this.cv = document.createElement('canvas');
      this.cv.style.cssText = `display:block;width:calc(100% + ${PAD * 2}px);height:${height + PAD * 2}px;margin:-${PAD}px -${PAD}px`;
      host.innerHTML = ''; host.appendChild(this.cv);
      this.loop = this.loop.bind(this); requestAnimationFrame(this.loop);
    }
    set(frac) {
      frac = Math.max(0, Math.min(1, frac || 0));
      const now = performance.now();
      if (this.indet) { this.indet = false; this.pos = 0; this.vel = 0; }
      const jump = frac - this.target;
      if (jump > 0.004) {
        // faster downloads make the flow run faster
        const rate = jump / Math.max(0.05, (now - this.lastTargetAt) / 1000);
        this.speed = Math.max(0.8, Math.min(3.2, 0.8 + rate * 12));
        this.flash = Math.min(1, this.flash + 0.35 + jump * 4);
        this.lastTargetAt = now;
      }
      if (frac >= 1 && !this.done) { this.done = true; this.burst = 1; }
      if (frac < 1) this.done = false;
      this.target = frac;
    }
    scan(on) { this.indet = !!on; if (on) { this.done = false; this.target = 0; } }

    emit(x, y, n, power) {
      for (let i = 0; i < n && this.parts.length < 140; i++) {
        const a = Math.PI + (Math.random() - 0.5) * 1.6;
        const v = (40 + Math.random() * 120) * power;
        this.parts.push({ x, y: y + (Math.random() - 0.5) * this.h * 0.4, vx: Math.cos(a) * v * 0.6 + 20, vy: Math.sin(a) * v * 0.28, life: 1, decay: 0.9 + Math.random() * 1.4, r: 0.8 + Math.random() * 1.8 });
      }
    }

    loop(now) {
      requestAnimationFrame(this.loop);
      const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
      if (!this.cv.isConnected || this.cv.offsetParent === null) return;      // hidden: no work
      this.t += dt * this.speed;
      this.speed += (1 - this.speed) * dt * 0.6;                              // calm down when no new data comes
      this.flash = Math.max(0, this.flash - dt * 2.2);
      this.burst = Math.max(0, this.burst - dt * 1.1);

      // spring: quick, smooth, slight overshoot - feels alive
      if (!this.indet) {
        const k = 90, d = 17;
        this.vel += ((this.target - this.pos) * k - this.vel * d) * dt;
        this.pos += this.vel * dt;
        this.pos = Math.max(0, Math.min(1.004, this.pos));
      }

      const dpr = window.devicePixelRatio || 1, CW = this.cv.clientWidth, CH = this.h + PAD * 2;
      if (this.cv.width !== Math.round(CW * dpr) || this.cv.height !== Math.round(CH * dpr)) { this.cv.width = Math.round(CW * dpr); this.cv.height = Math.round(CH * dpr); }
      const x = this.cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, CW, CH);
      const W = CW - PAD * 2, H = this.h, X0 = PAD, Y0 = PAD, r = H / 2;
      const tube = (X, Y, w, h, rad) => { x.beginPath(); x.roundRect(X, Y, Math.max(0, w), h, Math.min(rad, Math.max(0, w) / 2, h / 2)); };

      // ---- the glass tube ----
      tube(X0, Y0, W, H, r);
      const tg = x.createLinearGradient(0, Y0, 0, Y0 + H);
      tg.addColorStop(0, 'rgba(6,12,28,.92)'); tg.addColorStop(1, 'rgba(10,20,44,.92)');
      x.fillStyle = tg; x.fill();
      x.save(); tube(X0, Y0, W, H, r); x.clip();
      // faint circuit lines in the empty tube
      x.strokeStyle = 'rgba(90,150,255,.07)'; x.lineWidth = 1;
      const g0 = (this.t * 14) % 8;
      for (let gx = X0 - 8 + g0; gx < X0 + W; gx += 8) { x.beginPath(); x.moveTo(gx + 0.5, Y0 + H * 0.25); x.lineTo(gx + 0.5, Y0 + H * 0.75); x.stroke(); }
      x.restore();

      // ---- the fill ----
      let a0 = 0, a1 = 0;                       // filled span, as fractions
      if (this.indet) {
        const c = (this.t * 0.7) % 1;                       // 0 → 1, then starts again
        a0 = 0; a1 = 0.04 + (1 - Math.pow(1 - c, 2.2)) * 0.96;
      } else { a0 = 0; a1 = Math.min(1, this.pos); }
      const fx0 = X0 + W * a0, fx1 = X0 + W * a1, fw = fx1 - fx0;
      if (fw > 1) {
        // outer glow (stronger on each pulse and at the end)
        const glow = 0.55 + this.flash * 0.45 + this.burst * 0.6;
        // keep the glow's reach inside PAD so it fades to nothing before the canvas edge instead of being cut off
        x.save(); x.shadowColor = css(BLUE.bright, Math.min(1, glow)); x.shadowBlur = Math.min(PAD * 0.8, H * (0.6 + this.flash * 0.5 + this.burst * 0.9));
        tube(fx0, Y0, fw, H, r); x.fillStyle = css(BLUE.main, 0.9); x.fill(); x.restore();

        x.save(); tube(fx0, Y0, fw, H, r); x.clip();
        // liquid gradient along the bar
        const lg = x.createLinearGradient(fx0, 0, fx1, 0);
        lg.addColorStop(0, css(BLUE.deep, 1)); lg.addColorStop(0.55, css(BLUE.main, 1)); lg.addColorStop(0.9, css(BLUE.bright, 1)); lg.addColorStop(1, css(BLUE.ice, 1));
        x.fillStyle = lg; x.fillRect(fx0, Y0, fw, H);
        // flowing plasma: two layers of soft waves moving at different speeds
        for (let layer = 0; layer < 2; layer++) {
          const sp = layer ? 46 : 28, amp = layer ? 0.22 : 0.32, len = layer ? 34 : 58;
          x.beginPath(); x.moveTo(fx0, Y0 + H);
          for (let px = fx0; px <= fx1 + 2; px += 3) {
            const y = Y0 + H * (0.55 + amp * Math.sin((px - this.t * sp) / len * Math.PI * 2 + layer * 1.7) * 0.5);
            x.lineTo(px, y);
          }
          x.lineTo(fx1 + 2, Y0 + H); x.closePath();
          x.fillStyle = css(layer ? BLUE.ice : BLUE.bright, layer ? 0.16 : 0.22); x.fill();
        }
        // diagonal energy stripes
        x.globalAlpha = 0.13; x.fillStyle = '#fff';
        const st = 14, off = (this.t * 40) % (st * 2);
        for (let sx = fx0 - H - st * 2 + off; sx < fx1 + H; sx += st * 2) { x.beginPath(); x.moveTo(sx, Y0 + H); x.lineTo(sx + st, Y0 + H); x.lineTo(sx + st + H, Y0); x.lineTo(sx + H, Y0); x.closePath(); x.fill(); }
        x.globalAlpha = 1;
        // a light sweeping across
        const sw = ((this.t * 0.45) % 1.4) - 0.2, sxp = fx0 + sw * Math.max(fw, W * 0.3);
        const sg = x.createLinearGradient(sxp - H * 2.5, 0, sxp + H * 2.5, 0);
        sg.addColorStop(0, 'rgba(255,255,255,0)'); sg.addColorStop(0.5, `rgba(255,255,255,${0.32 + this.flash * 0.3})`); sg.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = sg; x.fillRect(fx0, Y0, fw, H);
        // pulse wash on each jump / white-out burst at 100%
        if (this.flash > 0.01 || this.burst > 0.01) { x.fillStyle = `rgba(200,240,255,${this.flash * 0.18 + this.burst * 0.45})`; x.fillRect(fx0, Y0, fw, H); }
        x.restore();

        // ---- the comet head ----
        if (a1 < 0.999 && fw > H * 0.6) {
          const hx = fx1 - 1, hy = Y0 + H / 2, pulse = 1 + Math.sin(this.t * 9) * 0.12 + this.flash * 0.5;
          // cap the comet's radius so its glow stays within the padded canvas (vertical reach <= H/2 + PAD)
          const cr = Math.min(H / 2 + PAD - 3, H * 1.6 * pulse);
          const hg = x.createRadialGradient(hx, hy, 0, hx, hy, cr);
          hg.addColorStop(0, 'rgba(255,255,255,.95)'); hg.addColorStop(0.25, css(BLUE.ice, 0.85)); hg.addColorStop(0.6, css(BLUE.bright, 0.3)); hg.addColorStop(1, 'rgba(40,140,255,0)');
          x.fillStyle = hg; x.beginPath(); x.arc(hx, hy, cr, 0, Math.PI * 2); x.fill();
          // lens streak
          const ls = x.createLinearGradient(hx - H * 3, 0, hx + H * 3, 0);
          ls.addColorStop(0, 'rgba(150,230,255,0)'); ls.addColorStop(0.5, `rgba(230,250,255,${0.55 + this.flash * 0.4})`); ls.addColorStop(1, 'rgba(150,230,255,0)');
          x.fillStyle = ls; x.fillRect(hx - H * 3, hy - 0.75, H * 6, 1.5);
          this.emit(hx, hy, Math.random() < 0.8 + this.flash ? 1 + Math.round(this.flash * 3 + (this.speed - 1)) : 0, 0.7 + this.speed * 0.25);
        }
        if (this.burst > 0.97) this.emit(X0 + W, Y0 + H / 2, 40, 2.2);
      }

      // ---- particles ----
      for (let i = this.parts.length - 1; i >= 0; i--) {
        const p = this.parts[i];
        p.life -= dt * p.decay; if (p.life <= 0) { this.parts.splice(i, 1); continue; }
        p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 1 - dt * 1.5; p.vy *= 1 - dt * 1.5;
        // fade a spark out as it nears the canvas edge, so it is never cut off outside the effect's boundary
        const ef = Math.max(0, Math.min(1, Math.min(p.x, CW - p.x, p.y, CH - p.y) / 9));
        if (ef <= 0) continue;
        x.beginPath(); x.arc(p.x, p.y, p.r * (0.5 + p.life * 0.7), 0, Math.PI * 2);
        x.fillStyle = css(p.life > 0.6 ? BLUE.bright : BLUE.ice, p.life * 0.9 * ef); x.fill();
      }

      // ---- glass on top: bevel highlight and a rim light that travels along ----
      x.save(); tube(X0, Y0, W, H, r); x.clip();
      const hl = x.createLinearGradient(0, Y0, 0, Y0 + H * 0.55);
      hl.addColorStop(0, 'rgba(255,255,255,.28)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = hl; x.fillRect(X0 + r * 0.4, Y0 + 1.5, W - r * 0.8, H * 0.45);
      x.restore();
      const rp = (this.t * 0.35) % 1, rg = x.createLinearGradient(X0 + (rp * 2 - 1) * W, 0, X0 + rp * 2 * W, 0);
      rg.addColorStop(0, 'rgba(120,180,255,.18)'); rg.addColorStop(0.5, css(BLUE.ice, 0.9)); rg.addColorStop(1, 'rgba(120,180,255,.18)');
      tube(X0 + 0.75, Y0 + 0.75, W - 1.5, H - 1.5, r); x.strokeStyle = rg; x.lineWidth = 1.5; x.stroke();

      // ---- percentage riding along ----
      if (!this.indet) {
        const pct = Math.round(Math.min(1, Math.max(0, this.pos)) * 100) + '%';
        x.font = `700 ${Math.round(H * 0.56)}px "Segoe UI Variable Display","Segoe UI",sans-serif`; x.textBaseline = 'middle';
        const tw = x.measureText(pct).width, inside = fw > tw + H * 1.4;
        const tx = inside ? fx1 - tw - H * 0.9 : Math.min(X0 + W - tw - H * 0.4, fx1 + H * 0.7);
        x.fillStyle = inside ? 'rgba(255,255,255,.96)' : 'rgba(190,225,255,.9)';
        x.shadowColor = 'rgba(0,20,80,.8)'; x.shadowBlur = 4; x.fillText(pct, tx, Y0 + H / 2 + 0.5); x.shadowBlur = 0;
      }
    }
  }
  window.ReelixGlowBar = GlowBar;
})();
