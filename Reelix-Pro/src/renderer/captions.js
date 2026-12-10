/* Reelix Pro - live captions. While a "Live captions" graphic is shown in the live studio, the microphone is
 * listened to in short pieces and turned into text on this PC by the offline speech engine. Nothing is uploaded. */
'use strict';
(function () {
  const api = window.reelix;
  const RATE = 16000, PIECE = 3.2;         // seconds of speech per piece
  let lastSeen = 0, opts = { translate: false }, ctx = null, stream = null, node = null, buf = [], busy = false, text = [], lastAt = 0;
  async function start() {
    if (ctx) return;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
      ctx = new AudioContext({ sampleRate: RATE });
      const src = ctx.createMediaStreamSource(stream);
      node = ctx.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = (e) => {
        buf.push(new Float32Array(e.inputBuffer.getChannelData(0)));
        const n = buf.reduce((s, b) => s + b.length, 0);
        if (n >= RATE * PIECE) send(n);
      };
      src.connect(node); node.connect(ctx.destination);
    } catch (_) { stop(); }
  }
  function stop() {
    try { if (node) node.disconnect(); } catch (_) {}
    try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
    try { if (ctx) ctx.close(); } catch (_) {}
    ctx = null; stream = null; node = null; buf = [];
  }
  async function send(n) {
    const all = new Float32Array(n); let o = 0; for (const b of buf) { all.set(b, o); o += b.length; }
    buf = [all.slice(Math.max(0, n - RATE * 0.3))];          // a little overlap, so words on the edge are not lost
    if (busy) return;                                          // the PC is still on the last piece: skip this one
    let peak = 0; for (let i = 0; i < all.length; i += 8) peak = Math.max(peak, Math.abs(all[i]));
    if (peak < 0.015) return;                                  // silence
    const pcm = new Int16Array(all.length); for (let i = 0; i < all.length; i++) pcm[i] = Math.max(-1, Math.min(1, all[i])) * 32767;
    busy = true;
    try {
      const r = await api.captionPiece(pcm.buffer, { translate: !!opts.translate });
      const t = String((r && r.text) || '').replace(/\[[^\]]*\]|\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
      if (t) { text.push(t); text = text.slice(-6); lastAt = Date.now(); }
    } catch (_) {}
    busy = false;
  }
  // split the newest text into short lines that fit on screen
  function lines(n) {
    if (!text.length || Date.now() - lastAt > 8000) return [];
    const words = text.slice(-2).join(' ').split(' '), out = []; let cur = '';
    for (const w of words) { if ((cur + ' ' + w).trim().length > 46) { out.push(cur.trim()); cur = w; } else cur += ' ' + w; }
    if (cur.trim()) out.push(cur.trim());
    return out.slice(-n);
  }
  window.__reelixCaptions = { seen: (p) => { lastSeen = Date.now(); opts = p || opts; }, lines };
  // start while the graphic is on screen, stop a few seconds after it is gone
  setInterval(() => { if (Date.now() - lastSeen < 2500) start(); else if (ctx) { stop(); text = []; } }, 1000);
})();
