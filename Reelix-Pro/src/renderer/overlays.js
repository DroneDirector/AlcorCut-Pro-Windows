/* Reelix Pro - broadcast overlay graphics for the live studio.
 * Every overlay is drawn live on a canvas (sharp at any size, animated, fully editable text and colours). */
'use strict';
(function () {
  const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
  const font = (w, px) => `${w} ${Math.round(px)}px "Segoe UI Variable Display","Segoe UI",sans-serif`;
  function rgba(hex, a) { const h = (hex || '#1f6bff').replace('#', ''); const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; }
  function fit(x, text, maxW, w, px, min = 10) { let s = px; x.font = font(w, s); while (s > min && x.measureText(text).width > maxW) { s -= 1; x.font = font(w, s); } return s; }
  function rr(x, X, Y, W, H, r) { x.beginPath(); x.roundRect(X, Y, W, H, Math.min(r, W / 2, H / 2)); }
  const mmss = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

  // ---- fields shown in the properties panel (key, label, type) ----
  const F = {
    title: ['title', 'Title', 'text'], sub: ['sub', 'Subtitle', 'text'], accent: ['accent', 'Accent colour', 'color'], text: ['textColor', 'Text colour', 'color'],
    bg: ['bg', 'Background colour', 'color'], minutes: ['minutes', 'Countdown (minutes, 0 = off)', 'number'], speed: ['speed', 'Speed', 'range'],
    label: ['label', 'Label', 'text'], every: ['every', 'Show every (minutes)', 'number'], goal: ['goal', 'Goal', 'number'], current: ['current', 'Current', 'number'],
    handles: ['handles', 'Handles (one per line, e.g. YT @mychannel)', 'textarea'], anim: ['anim', 'Animate in', 'check'],
    next: ['next', 'When the countdown ends, switch to the next scene', 'check'], options: ['options', 'Answers (one per line; viewers type 1, 2, 3… in chat)', 'textarea'],
  };

  // ---- templates: defaults, placement on the canvas, drawing ----
  const T = {
    lowerThird: {
      name: 'Lower third - classic', group: 'Lower thirds', fields: [F.title, F.sub, F.accent, F.text, F.anim],
      defaults: { title: 'Your Name', sub: 'Streamer · Creator', accent: '#1f6bff', textColor: '#ffffff', anim: true },
      place: (W, H) => ({ x: Math.round(W * 0.04), y: Math.round(H * 0.74), w: Math.round(W * 0.42), h: Math.round(H * 0.15) }),
      draw(x, w, h, p, t) {
        const a = p.anim ? ease(t / 0.7) : 1, b = p.anim ? ease((t - 0.25) / 0.6) : 1;
        x.fillStyle = p.accent; x.fillRect(0, 0, w * 0.018, h * a);
        x.fillStyle = rgba('#06142e', 0.88); x.fillRect(w * 0.03, 0, (w * 0.97) * a, h * 0.6);
        x.fillStyle = rgba(p.accent, 0.92); x.fillRect(w * 0.03, h * 0.6, (w * 0.75) * b, h * 0.4);
        x.save(); x.globalAlpha = a; x.fillStyle = p.textColor; x.textBaseline = 'middle';
        fit(x, p.title, w * 0.9, 800, h * 0.36); x.fillText(p.title, w * 0.06, h * 0.31);
        x.globalAlpha = b; fit(x, p.sub, w * 0.68, 600, h * 0.2); x.fillText(p.sub, w * 0.06, h * 0.8); x.restore();
      },
    },
    lowerGlass: {
      name: 'Lower third - glass', group: 'Lower thirds', fields: [F.title, F.sub, F.accent, F.text, F.anim],
      defaults: { title: 'Your Name', sub: 'Live now', accent: '#3d8bff', textColor: '#ffffff', anim: true },
      place: (W, H) => ({ x: Math.round(W * 0.04), y: Math.round(H * 0.76), w: Math.round(W * 0.36), h: Math.round(H * 0.13) }),
      draw(x, w, h, p, t) {
        const a = p.anim ? ease(t / 0.6) : 1; x.save(); x.translate(-(1 - a) * w * 0.3, 0); x.globalAlpha = a;
        rr(x, 0, 0, w, h, h * 0.22); const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(255,255,255,.22)'); g.addColorStop(1, 'rgba(10,30,70,.62)'); x.fillStyle = g; x.fill();
        x.strokeStyle = 'rgba(255,255,255,.35)'; x.lineWidth = Math.max(1, h * 0.02); x.stroke();
        rr(x, h * 0.16, h * 0.18, h * 0.08, h * 0.64, h * 0.04); x.fillStyle = p.accent; x.fill();
        x.fillStyle = p.textColor; x.textBaseline = 'middle';
        fit(x, p.title, w - h * 0.6, 800, h * 0.34); x.fillText(p.title, h * 0.42, h * 0.38);
        x.globalAlpha = a * 0.85; fit(x, p.sub, w - h * 0.6, 500, h * 0.2); x.fillText(p.sub, h * 0.42, h * 0.72); x.restore();
      },
    },
    nameTag: {
      name: 'Name tag', group: 'Lower thirds', fields: [F.title, F.accent, F.text],
      defaults: { title: '@yourname', accent: '#1f6bff', textColor: '#ffffff' },
      place: (W, H) => ({ x: Math.round(W * 0.03), y: Math.round(H * 0.9), w: Math.round(W * 0.18), h: Math.round(H * 0.06) }),
      draw(x, w, h, p) { rr(x, 0, 0, w, h, h / 2); x.fillStyle = rgba(p.accent, 0.92); x.fill(); x.fillStyle = p.textColor; x.textBaseline = 'middle'; x.textAlign = 'center'; fit(x, p.title, w * 0.86, 700, h * 0.5); x.fillText(p.title, w / 2, h / 2); },
    },
    ticker: {
      name: 'Scrolling ticker', group: 'Bars', fields: [F.label, F.title, F.accent, F.text, F.speed],
      defaults: { label: 'LIVE', title: 'Welcome to the stream!   ·   Follow for more   ·   Thanks for watching', accent: '#1f6bff', textColor: '#ffffff', speed: 1 },
      place: (W, H) => ({ x: 0, y: Math.round(H * 0.93), w: W, h: Math.round(H * 0.07) }),
      draw(x, w, h, p, t) {
        x.fillStyle = rgba('#06142e', 0.9); x.fillRect(0, 0, w, h);
        x.font = font(800, h * 0.46); const lw = x.measureText(p.label).width + h * 0.9;
        x.font = font(600, h * 0.44); const tw = x.measureText(p.title).width + w * 0.25, off = (t * (p.speed || 1) * h * 2.2) % tw;
        x.save(); x.beginPath(); x.rect(lw, 0, w - lw, h); x.clip(); x.fillStyle = p.textColor; x.textBaseline = 'middle';
        for (let X = lw + w * 0.02 - off; X < w; X += tw) x.fillText(p.title, X, h / 2);
        x.restore(); x.fillStyle = p.accent; x.fillRect(0, 0, lw, h); x.fillStyle = '#fff'; x.font = font(800, h * 0.46); x.textBaseline = 'middle'; x.fillText(p.label, h * 0.45, h / 2);
      },
    },
    socials: {
      name: 'Social media bar', group: 'Bars', fields: [F.handles, F.accent, F.text],
      defaults: { handles: 'YT @yourchannel\nTW @yourname\nIG @yourname', accent: '#1f6bff', textColor: '#ffffff' },
      place: (W, H) => ({ x: Math.round(W * 0.03), y: Math.round(H * 0.03), w: Math.round(W * 0.5), h: Math.round(H * 0.06) }),
      draw(x, w, h, p, t) {
        const items = String(p.handles || '').split('\n').map((s) => s.trim()).filter(Boolean).map((s) => { const m = s.match(/^(\S{1,4})\s+(.*)$/); return m ? [m[1].toUpperCase(), m[2]] : ['', s]; });
        let X = 0; x.textBaseline = 'middle';
        items.forEach(([tag, txt], i) => {
          const a = ease((t - i * 0.15) / 0.5); if (a <= 0) return; x.save(); x.globalAlpha = a;
          x.font = font(600, h * 0.44); const tw = x.measureText(txt).width, bw = h + tw + h * 0.6;
          if (X + bw > w) { x.restore(); return; }
          rr(x, X, 0, bw, h, h / 2); x.fillStyle = rgba('#06142e', 0.82); x.fill();
          x.beginPath(); x.arc(X + h / 2, h / 2, h * 0.38, 0, 7); x.fillStyle = p.accent; x.fill();
          x.fillStyle = '#fff'; x.textAlign = 'center'; fit(x, tag || '@', h * 0.6, 800, h * 0.3); x.fillText(tag || '@', X + h / 2, h / 2);
          x.textAlign = 'left'; x.font = font(600, h * 0.44); x.fillStyle = p.textColor; x.fillText(txt, X + h * 1.05, h / 2);
          x.restore(); X += bw + h * 0.3;
        });
      },
    },
    goal: {
      name: 'Goal bar (followers, subs, donations)', group: 'Bars', fields: [F.title, F.current, F.goal, F.accent, F.text],
      defaults: { title: 'Follower goal', current: 120, goal: 200, accent: '#3d8bff', textColor: '#ffffff' },
      place: (W, H) => ({ x: Math.round(W * 0.66), y: Math.round(H * 0.04), w: Math.round(W * 0.3), h: Math.round(H * 0.08) }),
      draw(x, w, h, p, t) {
        const f = Math.max(0, Math.min(1, (+p.current || 0) / Math.max(1, +p.goal || 1))) * ease(t / 1.2);
        rr(x, 0, 0, w, h, h * 0.25); x.fillStyle = rgba('#06142e', 0.85); x.fill();
        rr(x, h * 0.15, h * 0.58, w - h * 0.3, h * 0.24, h * 0.12); x.fillStyle = 'rgba(255,255,255,.14)'; x.fill();
        if (f > 0) { rr(x, h * 0.15, h * 0.58, (w - h * 0.3) * f, h * 0.24, h * 0.12); const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, p.accent); g.addColorStop(1, '#9fd0ff'); x.fillStyle = g; x.fill(); }
        x.fillStyle = p.textColor; x.textBaseline = 'middle'; fit(x, p.title, w * 0.6, 700, h * 0.28); x.fillText(p.title, h * 0.15, h * 0.32);
        const n = `${p.current} / ${p.goal}`; x.textAlign = 'right'; x.font = font(700, h * 0.26); x.fillText(n, w - h * 0.15, h * 0.32);
      },
    },
    camFrame: {
      name: 'Camera frame', group: 'Frames', fields: [F.title, F.accent],
      defaults: { title: '', accent: '#3d8bff' },
      place: (W, H) => ({ x: Math.round(W * 0.7), y: Math.round(H * 0.62), w: Math.round(W * 0.28), h: Math.round(H * 0.33) }),
      draw(x, w, h, p, t) {
        const lw = Math.max(3, Math.min(w, h) * 0.022), pulse = 0.55 + 0.25 * Math.sin(t * 2.4);
        x.save(); x.shadowColor = rgba(p.accent, pulse); x.shadowBlur = lw * 4; rr(x, lw, lw, w - lw * 2, h - lw * 2, lw * 4); x.strokeStyle = p.accent; x.lineWidth = lw; x.stroke(); x.restore();
        const c = Math.min(w, h) * 0.14; x.strokeStyle = '#ffffff'; x.lineWidth = lw * 0.8; x.lineCap = 'round';
        [[lw, lw, 1, 1], [w - lw, lw, -1, 1], [lw, h - lw, 1, -1], [w - lw, h - lw, -1, -1]].forEach(([X, Y, dx, dy]) => { x.beginPath(); x.moveTo(X, Y + c * dy); x.lineTo(X, Y); x.lineTo(X + c * dx, Y); x.stroke(); });
        if (p.title) { const bh = h * 0.13; rr(x, lw * 2, h - bh - lw * 2, w - lw * 4, bh, bh * 0.3); x.fillStyle = rgba('#06142e', 0.8); x.fill(); x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.textAlign = 'center'; fit(x, p.title, w * 0.8, 700, bh * 0.55); x.fillText(p.title, w / 2, h - bh / 2 - lw * 2); }
      },
    },
    screenFrame: {
      name: 'Screen border', group: 'Frames', fields: [F.accent],
      defaults: { accent: '#1f6bff' },
      place: (W, H) => ({ x: 0, y: 0, w: W, h: H }),
      draw(x, w, h, p, t) {
        const b = Math.min(w, h) * 0.012, glow = 0.45 + 0.2 * Math.sin(t * 1.6);
        x.save(); x.shadowColor = rgba(p.accent, glow); x.shadowBlur = b * 6; x.strokeStyle = p.accent; x.lineWidth = b; x.strokeRect(b / 2, b / 2, w - b, h - b); x.restore();
        const c = Math.min(w, h) * 0.08; x.strokeStyle = '#fff'; x.lineWidth = b * 0.7;
        [[b, b, 1, 1], [w - b, b, -1, 1], [b, h - b, 1, -1], [w - b, h - b, -1, -1]].forEach(([X, Y, dx, dy]) => { x.beginPath(); x.moveTo(X, Y + c * dy); x.lineTo(X, Y); x.lineTo(X + c * dx, Y); x.stroke(); });
      },
    },
    liveBadge: {
      name: 'LIVE badge', group: 'Badges', fields: [F.label, F.accent],
      defaults: { label: 'LIVE', accent: '#1f6bff' },
      place: (W, H) => ({ x: Math.round(W * 0.03), y: Math.round(H * 0.04), w: Math.round(W * 0.09), h: Math.round(H * 0.055) }),
      draw(x, w, h, p, t) {
        rr(x, 0, 0, w, h, h * 0.25); x.fillStyle = p.accent; x.fill();
        const a = 0.45 + 0.55 * Math.abs(Math.sin(t * 2.6)); x.beginPath(); x.arc(h * 0.5, h / 2, h * 0.16, 0, 7); x.fillStyle = `rgba(255,255,255,${a})`; x.fill();
        x.fillStyle = '#fff'; x.textBaseline = 'middle'; fit(x, p.label, w - h * 0.95, 800, h * 0.5); x.fillText(p.label, h * 0.8, h / 2);
      },
    },
    reminder: {
      name: 'Follow reminder (pops up)', group: 'Badges', fields: [F.title, F.every, F.accent, F.text],
      defaults: { title: 'Enjoying the stream? Hit follow!', every: 10, accent: '#1f6bff', textColor: '#ffffff' },
      place: (W, H) => ({ x: Math.round(W * 0.3), y: Math.round(H * 0.06), w: Math.round(W * 0.4), h: Math.round(H * 0.08) }),
      draw(x, w, h, p, t) {
        const cyc = Math.max(1, +p.every || 10) * 60, k = t % cyc, show = 9;
        if (k > show) return;
        const a = k < 0.6 ? ease(k / 0.6) : k > show - 0.6 ? ease((show - k) / 0.6) : 1;
        x.save(); x.globalAlpha = a; x.translate(0, (1 - a) * -h * 0.5);
        rr(x, 0, 0, w, h, h / 2); x.fillStyle = rgba(p.accent, 0.95); x.fill();
        x.fillStyle = p.textColor; x.textBaseline = 'middle'; x.textAlign = 'center'; fit(x, p.title, w * 0.88, 700, h * 0.42); x.fillText(p.title, w / 2, h / 2); x.restore();
      },
    },
    countdown: {
      name: 'Countdown timer', group: 'Badges', fields: [F.label, F.minutes, F.next, F.accent, F.text],
      defaults: { label: 'Starting in', minutes: 5, accent: '#1f6bff', textColor: '#ffffff' },
      place: (W, H) => ({ x: Math.round(W * 0.4), y: Math.round(H * 0.42), w: Math.round(W * 0.2), h: Math.round(H * 0.16) }),
      draw(x, w, h, p, t) {
        rr(x, 0, 0, w, h, h * 0.18); x.fillStyle = rgba('#06142e', 0.85); x.fill(); x.strokeStyle = rgba(p.accent, 0.8); x.lineWidth = Math.max(2, h * 0.025); x.stroke();
        x.fillStyle = p.textColor; x.textBaseline = 'middle'; x.textAlign = 'center';
        fit(x, p.label, w * 0.85, 600, h * 0.18); x.fillText(p.label, w / 2, h * 0.28);
        x.font = font(800, h * 0.42); x.fillText(mmss((+p.minutes || 0) * 60 - t), w / 2, h * 0.64);
      },
    },
  };
  // full-screen scenes: Starting soon / Be right back / Stream ending
  function fullScreen(title, sub) {
    return {
      name: title, group: 'Full screens', fields: [F.title, F.sub, F.minutes, F.next, F.accent, F.bg, F.text],
      defaults: { title, sub, minutes: 0, accent: '#1f6bff', bg: '#050d24', textColor: '#ffffff' },
      place: (W, H) => ({ x: 0, y: 0, w: W, h: H }),
      draw(x, w, h, p, t) {
        const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, p.bg); g.addColorStop(1, rgba(p.accent, 0.55)); x.fillStyle = g; x.fillRect(0, 0, w, h);
        // slow drifting light orbs
        for (let i = 0; i < 7; i++) {
          const X = w * (0.1 + 0.8 * ((Math.sin(t * 0.07 * (i + 1) + i * 1.7) + 1) / 2)), Y = h * (0.1 + 0.8 * ((Math.cos(t * 0.05 * (i + 2) + i) + 1) / 2)), R = Math.min(w, h) * (0.12 + 0.05 * (i % 3));
          const rg = x.createRadialGradient(X, Y, 0, X, Y, R); rg.addColorStop(0, rgba(p.accent, 0.22)); rg.addColorStop(1, rgba(p.accent, 0)); x.fillStyle = rg; x.fillRect(X - R, Y - R, R * 2, R * 2);
        }
        const a = ease(t / 1);
        x.save(); x.globalAlpha = a; x.fillStyle = p.textColor; x.textAlign = 'center'; x.textBaseline = 'middle';
        x.shadowColor = rgba(p.accent, 0.8); x.shadowBlur = h * 0.03;
        fit(x, p.title, w * 0.8, 800, h * 0.12); x.fillText(p.title, w / 2, h * 0.44);
        x.shadowBlur = 0; x.globalAlpha = a * 0.85; fit(x, p.sub, w * 0.7, 500, h * 0.04); x.fillText(p.sub, w / 2, h * 0.56);
        if (+p.minutes > 0) { x.globalAlpha = a; x.font = font(700, h * 0.06); x.fillText(mmss(+p.minutes * 60 - t), w / 2, h * 0.67); }
        const bw = w * 0.16, ph = (t * 0.5) % 1; x.globalAlpha = 0.9; rr(x, w / 2 - bw / 2, h * 0.75, bw, h * 0.006, h * 0.003); x.fillStyle = 'rgba(255,255,255,.18)'; x.fill();
        rr(x, w / 2 - bw / 2 + bw * Math.max(0, ph - 0.3), h * 0.75, bw * 0.3, h * 0.006, h * 0.003); x.fillStyle = p.accent; x.fill();
        x.restore();
      },
    };
  }
  // viewer poll: votes come from Twitch / YouTube chat (renderer/livefx.js)
  T.poll = {
    name: 'Poll (viewers vote in chat)', group: 'Badges', fields: [F.title, F.options, F.accent, F.text],
    defaults: { title: 'Which map next?', options: 'Desert\nCity\nSnow', accent: '#1f6bff', textColor: '#ffffff' },
    place: (W, H) => ({ x: Math.round(W * 0.03), y: Math.round(H * 0.12), w: Math.round(W * 0.28), h: Math.round(H * 0.34) }),
    draw(x, w, h, p, t, l) {
      const P = window.__reelixPoll ? window.__reelixPoll.counts(l || { id: '', src: p }) : { opts: [], c: [], total: 0 }, n = Math.max(1, P.opts.length);
      rr(x, 0, 0, w, h, h * 0.06); x.fillStyle = rgba('#06142e', 0.86); x.fill(); x.strokeStyle = rgba(p.accent, 0.7); x.lineWidth = Math.max(2, h * 0.01); x.stroke();
      x.fillStyle = p.textColor; x.textBaseline = 'middle'; x.textAlign = 'left';
      fit(x, p.title, w * 0.9, 800, h * 0.1); x.fillText(p.title, w * 0.05, h * 0.11);
      const top = h * 0.22, rowH = (h * 0.7) / n;
      P.opts.forEach((o, i) => {
        const y = top + i * rowH, share = P.total ? P.c[i] / P.total : 0, bw = w * 0.9;
        rr(x, w * 0.05, y + rowH * 0.12, bw, rowH * 0.76, rowH * 0.2); x.fillStyle = 'rgba(255,255,255,.08)'; x.fill();
        if (share > 0) { rr(x, w * 0.05, y + rowH * 0.12, Math.max(rowH * 0.4, bw * share), rowH * 0.76, rowH * 0.2); x.fillStyle = rgba(p.accent, 0.85); x.fill(); }
        x.fillStyle = p.textColor; fit(x, `${i + 1}. ${o}`, bw * 0.7, 600, rowH * 0.38); x.textAlign = 'left'; x.fillText(`${i + 1}. ${o}`, w * 0.08, y + rowH / 2);
        x.textAlign = 'right'; x.font = font(700, rowH * 0.34); x.fillText(`${Math.round(share * 100)}%`, w * 0.92, y + rowH / 2);
      });
      x.textAlign = 'center'; x.globalAlpha = 0.7; x.font = font(500, h * 0.05); x.fillText(`${P.total} vote${P.total === 1 ? '' : 's'} · type the number in chat`, w / 2, h * 0.96); x.globalAlpha = 1;
    },
  };
  // live captions: what you say, turned into text on your PC (renderer/captions.js)
  T.captions = {
    name: 'Live captions (what you say)', group: 'Badges',
    fields: [F.text, F.bg, ['translate', 'Translate into English', 'check'], ['lines', 'Lines shown', 'number']],
    defaults: { textColor: '#ffffff', bg: '#000000', translate: false, lines: 2 },
    place: (W, H) => ({ x: Math.round(W * 0.12), y: Math.round(H * 0.8), w: Math.round(W * 0.76), h: Math.round(H * 0.14) }),
    draw(x, w, h, p, t, l) {
      const C = window.__reelixCaptions; if (C) C.seen(p);
      const lines = C ? C.lines(Math.max(1, Math.min(4, +p.lines || 2))) : [];
      if (!lines.length) return;
      const n = lines.length, lh = h / Math.max(2, n), px = lh * 0.62;
      x.font = font(700, px); x.textBaseline = 'middle'; x.textAlign = 'center';
      lines.forEach((s, i) => {
        const sz = fit(x, s, w * 0.96, 700, px), tw = x.measureText(s).width, y = h - (n - i - 0.5) * lh;
        rr(x, w / 2 - tw / 2 - sz * 0.4, y - lh * 0.44, tw + sz * 0.8, lh * 0.88, lh * 0.18); x.fillStyle = rgba(p.bg, 0.66); x.fill();
        x.fillStyle = p.textColor; x.fillText(s, w / 2, y);
      });
    },
  };
  T.startingSoon = fullScreen('Starting soon', 'Grab a drink - we go live in a moment');
  T.brb = fullScreen('Be right back', 'Stay tuned');
  T.ending = fullScreen('Thanks for watching', 'See you next stream');

  window.ReelixOverlays = {
    templates: T,
    list: () => Object.entries(T).map(([id, t]) => ({ id, name: t.name, group: t.group })),
    create(id, W, H) {
      const t = T[id], src = { overlay: id, ...JSON.parse(JSON.stringify(t.defaults)) };
      // new graphics start in your brand kit colours (Settings → Brand kit)
      const b = window.__reelixBrand && window.__reelixBrand();
      if (b) { if ('accent' in src && b.primary) src.accent = b.primary; if ('textColor' in src && b.text) src.textColor = b.text; if ('bg' in src && b.secondary) src.bg = b.secondary; if ('title' in src && b.name && /Your Name/.test(src.title)) src.title = b.name; }
      return { name: t.name, ...t.place(W, H), src };
    },
    draw(x, l, t) { const tp = T[l.src.overlay]; if (!tp) return; x.save(); tp.draw(x, l.w, l.h, { ...tp.defaults, ...l.src }, t, l); x.restore(); },
    fields: (l) => (T[l.src.overlay] ? T[l.src.overlay].fields : []),
  };
})();
