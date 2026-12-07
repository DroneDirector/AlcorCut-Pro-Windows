// Picture tools that work on the PC in a canvas: device frames, before/after and combining screenshots.
// Every frame is drawn here in code (plain shapes, no brand marks), and each result is a PNG data URL.
(() => {
  'use strict';
  const load = (url) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('Could not open the picture')); im.src = url; });
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  function rr(x, c, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    x.beginPath(); x.moveTo(c + r, y); x.arcTo(c + w, y, c + w, y + h, r); x.arcTo(c + w, y + h, c, y + h, r); x.arcTo(c, y + h, c, y, r); x.arcTo(c, y, c + w, y, r); x.closePath();
  }
  const shadow = (x, s) => { x.shadowColor = 'rgba(0,0,0,.35)'; x.shadowBlur = s * 0.06; x.shadowOffsetY = s * 0.02; };
  const noShadow = (x) => { x.shadowColor = 'transparent'; x.shadowBlur = 0; x.shadowOffsetY = 0; };
  // keep very large pictures at a size a canvas can hold
  function fit(im, max = 5200) { const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)); return { w: Math.round(im.naturalWidth * k), h: Math.round(im.naturalHeight * k) }; }

  const FRAMES = {
    laptop(im) {
      const { w, h } = fit(im), s = Math.min(w, h), bz = Math.round(s * 0.035), top = Math.round(s * 0.05), pad = Math.round(s * 0.09);
      const baseH = Math.round(s * 0.06), baseOver = Math.round(w * 0.08);
      const W = w + bz * 2 + baseOver * 2 + pad * 2, H = h + bz + top + baseH + pad * 2;
      const c = canvas(W, H), x = c.getContext('2d');
      const lx = pad + baseOver, ly = pad;
      shadow(x, s); x.fillStyle = '#1b1d22'; rr(x, lx, ly, w + bz * 2, h + bz + top, s * 0.03); x.fill(); noShadow(x);
      x.fillStyle = '#2c2f36'; x.beginPath(); x.arc(lx + bz + w / 2, ly + top / 2, Math.max(2, s * 0.006), 0, Math.PI * 2); x.fill();
      x.drawImage(im, lx + bz, ly + top, w, h);
      // base with a finger notch
      const by = ly + h + bz + top, g = x.createLinearGradient(0, by, 0, by + baseH);
      g.addColorStop(0, '#d9dce2'); g.addColorStop(1, '#a9aeb8');
      shadow(x, s); x.fillStyle = g; x.beginPath();
      x.moveTo(pad, by); x.lineTo(W - pad, by); x.lineTo(W - pad - baseOver * 0.35, by + baseH); x.lineTo(pad + baseOver * 0.35, by + baseH); x.closePath(); x.fill(); noShadow(x);
      x.fillStyle = '#8d929c'; rr(x, W / 2 - w * 0.08, by, w * 0.16, baseH * 0.28, baseH * 0.14); x.fill();
      return c;
    },
    phone(im) {
      const { w, h } = fit(im, 3600), s = Math.min(w, h), bz = Math.round(s * 0.045), pad = Math.round(s * 0.12), r = s * 0.14;
      const W = w + bz * 2 + pad * 2, H = h + bz * 2 + pad * 2, c = canvas(W, H), x = c.getContext('2d');
      shadow(x, s); x.fillStyle = '#16181d'; rr(x, pad, pad, w + bz * 2, h + bz * 2, r + bz); x.fill(); noShadow(x);
      x.strokeStyle = '#3a3e47'; x.lineWidth = Math.max(2, s * 0.008); rr(x, pad, pad, w + bz * 2, h + bz * 2, r + bz); x.stroke();
      // side buttons
      x.fillStyle = '#2a2d34';
      const side = (yy, len, right) => { rr(x, right ? pad + w + bz * 2 - 1 : pad - s * 0.012 + 1, pad + yy, s * 0.012, len, s * 0.006); x.fill(); };
      side(h * 0.18, h * 0.07, false); side(h * 0.28, h * 0.1, false); side(h * 0.22, h * 0.13, true);
      x.save(); rr(x, pad + bz, pad + bz, w, h, r); x.clip(); x.drawImage(im, pad + bz, pad + bz, w, h); x.restore();
      x.fillStyle = '#05060a'; x.beginPath(); x.arc(pad + bz + w / 2, pad + bz + s * 0.06, s * 0.022, 0, Math.PI * 2); x.fill();
      return c;
    },
    tablet(im) {
      const { w, h } = fit(im, 4400), s = Math.min(w, h), bz = Math.round(s * 0.06), pad = Math.round(s * 0.09), r = s * 0.04;
      const W = w + bz * 2 + pad * 2, H = h + bz * 2 + pad * 2, c = canvas(W, H), x = c.getContext('2d');
      shadow(x, s); x.fillStyle = '#1a1c21'; rr(x, pad, pad, w + bz * 2, h + bz * 2, r + bz); x.fill(); noShadow(x);
      x.strokeStyle = '#41454e'; x.lineWidth = Math.max(2, s * 0.006); rr(x, pad, pad, w + bz * 2, h + bz * 2, r + bz); x.stroke();
      x.fillStyle = '#2f333b'; x.beginPath();
      if (w >= h) x.arc(pad + bz / 2, pad + bz + h / 2, Math.max(2, s * 0.008), 0, Math.PI * 2); else x.arc(pad + bz + w / 2, pad + bz / 2, Math.max(2, s * 0.008), 0, Math.PI * 2);
      x.fill();
      x.save(); rr(x, pad + bz, pad + bz, w, h, r * 0.6); x.clip(); x.drawImage(im, pad + bz, pad + bz, w, h); x.restore();
      return c;
    },
    browser(im) {
      const { w, h } = fit(im), s = Math.min(w, h), bar = Math.max(34, Math.round(s * 0.065)), pad = Math.round(s * 0.07), r = Math.max(8, s * 0.018);
      const W = w + pad * 2, H = h + bar + pad * 2, c = canvas(W, H), x = c.getContext('2d');
      shadow(x, s); x.fillStyle = '#e8eaee'; rr(x, pad, pad, w, h + bar, r); x.fill(); noShadow(x);
      x.save(); rr(x, pad, pad, w, h + bar, r); x.clip();
      x.fillStyle = '#dfe2e7'; x.fillRect(pad, pad, w, bar); x.drawImage(im, pad, pad + bar, w, h); x.restore();
      const dot = bar * 0.13;
      ['#ff5f57', '#febc2e', '#28c840'].forEach((col, i) => { x.fillStyle = col; x.beginPath(); x.arc(pad + bar * 0.5 + i * dot * 3, pad + bar / 2, dot, 0, Math.PI * 2); x.fill(); });
      x.fillStyle = '#ffffff'; rr(x, pad + bar * 2.4, pad + bar * 0.22, Math.max(40, w - bar * 3.4), bar * 0.56, bar * 0.28); x.fill();
      x.fillStyle = '#b6bbc4'; rr(x, pad + bar * 2.75, pad + bar * 0.44, Math.min(w * 0.3, 260), bar * 0.12, bar * 0.06); x.fill();
      return c;
    },
  };

  async function frame(url, kind) {
    const im = await load(url), f = FRAMES[kind] || FRAMES.browser;
    return f(im).toDataURL('image/png');
  }

  // Before / after: two pictures side by side (or on top of each other for wide pictures), with labels
  async function beforeAfter(urlA, urlB, labels = ['Before', 'After']) {
    const [a, b] = await Promise.all([load(urlA), load(urlB)]);
    const wide = a.naturalWidth / a.naturalHeight > 1.9;
    const h = Math.min(2400, Math.max(a.naturalHeight, b.naturalHeight)), sa = h / a.naturalHeight, sb = h / b.naturalHeight;
    let aw = a.naturalWidth * sa, bw = b.naturalWidth * sb;
    const gap = Math.round(h * 0.012), W = wide ? Math.max(aw, bw) : aw + bw + gap, H = wide ? h * 2 + gap : h;
    const c = canvas(W, H), x = c.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);
    if (wide) { x.drawImage(a, (W - aw) / 2, 0, aw, h); x.drawImage(b, (W - bw) / 2, h + gap, bw, h); } else { x.drawImage(a, 0, 0, aw, h); x.drawImage(b, aw + gap, 0, bw, h); }
    const fs = Math.max(16, Math.round(Math.min(W, H) * 0.035));
    const tag = (t, tx, ty) => {
      x.font = `700 ${fs}px "Segoe UI", sans-serif`; const tw = x.measureText(t).width;
      x.fillStyle = 'rgba(0,0,0,.66)'; rr(x, tx, ty, tw + fs * 1.2, fs * 1.7, fs * 0.4); x.fill();
      x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.fillText(t, tx + fs * 0.6, ty + fs * 0.86);
    };
    const m = fs * 0.7;
    tag(labels[0], m, m); tag(labels[1], wide ? m : aw + gap + m, wide ? h + gap + m : m);
    return c.toDataURL('image/png');
  }

  // Combine several screenshots: 'row', 'column' or 'grid'
  async function combine(urls, layout = 'grid', gapPct = 1.2, bg = '#ffffff') {
    const ims = await Promise.all(urls.map(load));
    if (!ims.length) throw new Error('Nothing to combine');
    let cols = layout === 'row' ? ims.length : layout === 'column' ? 1 : Math.ceil(Math.sqrt(ims.length));
    const rows = Math.ceil(ims.length / cols);
    // each cell gets the same height per row and keeps the picture's shape
    const cellH = Math.min(1600, Math.max(...ims.map((i) => i.naturalHeight)));
    const target = layout === 'column' ? Math.min(2400, Math.max(...ims.map((i) => i.naturalWidth))) : 0;
    const gap = Math.round((target || cellH) * gapPct / 100);
    const placed = []; let y = gap, W = 0;
    for (let r = 0; r < rows; r++) {
      const row = ims.slice(r * cols, r * cols + cols);
      const hh = layout === 'column' ? 0 : cellH;
      let x = gap, rowH = 0;
      for (const im of row) {
        const w = layout === 'column' ? target : im.naturalWidth * (hh / im.naturalHeight), h = layout === 'column' ? im.naturalHeight * (target / im.naturalWidth) : hh;
        placed.push({ im, x, y, w, h }); x += w + gap; rowH = Math.max(rowH, h);
      }
      W = Math.max(W, x); y += rowH + gap;
    }
    const k = Math.min(1, 9000 / Math.max(W, y));
    const c = canvas(W * k, y * k), x = c.getContext('2d');
    x.fillStyle = bg; x.fillRect(0, 0, c.width, c.height);
    for (const p of placed) x.drawImage(p.im, p.x * k, p.y * k, p.w * k, p.h * k);
    return c.toDataURL('image/png');
  }

  window.ReelixCompose = { frame, beforeAfter, combine, FRAMES: Object.keys(FRAMES) };
})();
