/* Reelix Pro — Live extras: soundboard (10 sounds made in code + your own files), chat read aloud (Windows voices),
 * and viewer polls from chat (shown on stream with the "Poll" overlay). Sounds and speech go into the stream mix
 * while live, otherwise to the speakers. */
'use strict';
(function () {
  const api = window.reelix, $ = (q) => document.querySelector(q);
  const S = () => window.__reelixSettings && window.__reelixSettings();
  const toast = (t, k, ms) => window.__reelixToast && window.__reelixToast(t, k, ms);
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---------------- soundboard ----------------
  function out() {
    const st = window.ReelixStudio, live = st && st.live && st.live.on;
    if (live && st.soundOut) { const o = st.soundOut(); const g = o.ac.createGain(); o.nodes.forEach((n) => g.connect(n)); return { ac: o.ac, dest: g }; }
    const ac = out.ac || (out.ac = new AudioContext()); return { ac, dest: ac.destination };
  }
  function env(ac, g, t, a, d, peak) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
  function tone(ac, dest, type, f, t, dur, peak, f2) { const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur); env(ac, g, t, 0.01, dur, peak); o.connect(g).connect(dest); o.start(t); o.stop(t + dur + 0.05); }
  function noise(ac, dest, t, dur, peak, lp, hp) {
    const b = ac.createBuffer(1, Math.ceil(ac.sampleRate * dur), ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const s = ac.createBufferSource(), g = ac.createGain(), f = ac.createBiquadFilter(); f.type = hp ? 'highpass' : 'lowpass'; f.frequency.value = lp || 3000; s.buffer = b; env(ac, g, t, 0.005, dur, peak); s.connect(f).connect(g).connect(dest); s.start(t);
  }
  const SYNTH = {
    airhorn: { name: 'Air horn', play(ac, d, t) { for (const [s, l] of [[0, 0.18], [0.24, 0.18], [0.48, 0.7]]) [440, 446, 554, 660].forEach((f) => tone(ac, d, 'sawtooth', f, t + s, l, 0.06)); } },
    applause: { name: 'Applause', play(ac, d, t) { for (let i = 0; i < 70; i++) noise(ac, d, t + Math.random() * 2.2, 0.05 + Math.random() * 0.05, 0.25 + Math.random() * 0.2, 2500 + Math.random() * 3000); } },
    ding: { name: 'Ding', play(ac, d, t) { tone(ac, d, 'sine', 1318, t, 1.4, 0.35); tone(ac, d, 'sine', 2636, t, 0.8, 0.08); } },
    rimshot: { name: 'Ba-dum-tss', play(ac, d, t) { tone(ac, d, 'sine', 180, t, 0.15, 0.6, 90); tone(ac, d, 'sine', 160, t + 0.18, 0.15, 0.6, 80); noise(ac, d, t + 0.4, 1.1, 0.35, 6000, true); } },
    sad: { name: 'Sad trombone', play(ac, d, t) { [[392, 0], [370, 0.45], [349, 0.9]].forEach(([f, s]) => tone(ac, d, 'sawtooth', f, t + s, 0.4, 0.12)); tone(ac, d, 'sawtooth', 330, t + 1.35, 1.2, 0.12, 300); } },
    fanfare: { name: 'Victory', play(ac, d, t) { [[523, 0, 0.14], [659, 0.15, 0.14], [784, 0.3, 0.14], [1047, 0.45, 0.8]].forEach(([f, s, l]) => { tone(ac, d, 'square', f, t + s, l, 0.06); tone(ac, d, 'triangle', f / 2, t + s, l, 0.1); }); } },
    whoosh: { name: 'Whoosh', play(ac, d, t) { noise(ac, d, t, 0.7, 0.5, 900); tone(ac, d, 'sine', 200, t, 0.6, 0.05, 900); } },
    laser: { name: 'Laser', play(ac, d, t) { for (let i = 0; i < 3; i++) tone(ac, d, 'square', 1800, t + i * 0.12, 0.1, 0.08, 200); } },
    drumroll: { name: 'Drum roll', play(ac, d, t) { for (let i = 0; i < 40; i++) noise(ac, d, t + i * 0.045, 0.04, 0.15 + i * 0.006, 1800); noise(ac, d, t + 1.85, 1.2, 0.4, 7000, true); tone(ac, d, 'sine', 90, t + 1.85, 0.3, 0.7, 50); } },
    boing: { name: 'Boing', play(ac, d, t) { const o = ac.createOscillator(), g = ac.createGain(), l = ac.createOscillator(), lg = ac.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(420, t + 0.25); l.frequency.value = 18; lg.gain.value = 40; l.connect(lg).connect(o.frequency); env(ac, g, t, 0.01, 0.6, 0.4); o.connect(g).connect(d); o.start(t); l.start(t); o.stop(t + 0.7); l.stop(t + 0.7); } },
  };
  const fileCache = new Map();
  async function playSlot(i) {
    const sb = (S() && S().soundboard) || {}; if (!sb.enabled) return;
    const slot = (sb.slots || [])[i]; if (!slot) return;
    const o = out(), t = o.ac.currentTime + 0.02, g = o.ac.createGain(); g.gain.value = Math.max(0, Math.min(2, (slot.vol ?? 100) / 100 * ((sb.volume ?? 80) / 100))); g.connect(o.dest);
    if (slot.file) {
      try {
        let buf = fileCache.get(slot.file);
        if (!buf) { const r = await fetch(window.__reelixFileUrl(slot.file)); buf = await o.ac.decodeAudioData(await r.arrayBuffer()); fileCache.set(slot.file, buf); }
        const s = o.ac.createBufferSource(); s.buffer = buf; s.connect(g); s.start(t);
      } catch (_) { toast(`Could not play ${slot.file.split(/[\\/]/).pop()}`, 'error'); }
    } else if (SYNTH[slot.synth]) SYNTH[slot.synth].play(o.ac, g, t);
  }
  window.__reelixSoundboard = { play: playSlot, synths: Object.entries(SYNTH).map(([id, v]) => ({ id, name: v.name })) };
  api.on('sound-play', (i) => playSlot(+i));

  // ---------------- chat read aloud ----------------
  let lastSpoke = 0; const queue = [];
  function speakNext() {
    if (speechSynthesis.speaking || !queue.length) return;
    const u = new SpeechSynthesisUtterance(queue.shift()), t = (S() && S().tts) || {};
    const v = speechSynthesis.getVoices().find((x) => x.name === t.voice); if (v) u.voice = v;
    u.rate = Math.max(0.6, Math.min(1.6, t.rate || 1)); u.volume = Math.max(0, Math.min(1, (t.volume ?? 80) / 100));
    u.onend = () => setTimeout(speakNext, 300); speechSynthesis.speak(u);
  }
  function onChat(m) {
    const t = (S() && S().tts) || {}; if (!t.enabled || !m || !m.text) return;
    const st = window.ReelixStudio; if (t.onlyLive !== false && !(st && st.live && st.live.on)) return;
    let text = String(m.text).trim();
    if (t.mode === 'command') { const p = (t.command || '!say').toLowerCase(); if (!text.toLowerCase().startsWith(p + ' ')) return; text = text.slice(p.length + 1); }
    if (/https?:\/\//i.test(text)) return;   // never read links
    const blocked = String(t.blocked || '').toLowerCase().split(/[,\n]/).map((w) => w.trim()).filter(Boolean);
    if (blocked.some((w) => text.toLowerCase().includes(w))) return;
    if (Date.now() - lastSpoke < (t.gap || 3) * 1000 || queue.length > 5) return;
    lastSpoke = Date.now();
    text = text.slice(0, Math.max(20, t.maxLen || 150));
    queue.push(t.sayName !== false ? `${m.user || 'Someone'} says: ${text}` : text); speakNext();
  }

  // ---------------- polls from chat ----------------
  const polls = new Map();   // layer id -> { votes: Map(user -> option index), open }
  function pollFor(id) { let p = polls.get(id); if (!p) polls.set(id, (p = { votes: new Map(), open: true })); return p; }
  window.__reelixPoll = {
    counts(l) { const opts = String(l.src.options || '').split('\n').map((s) => s.trim()).filter(Boolean), p = pollFor(l.id), c = opts.map(() => 0); for (const v of p.votes.values()) if (c[v] !== undefined) c[v]++; return { opts, c, total: p.votes.size, open: p.open }; },
    reset(id) { polls.set(id, { votes: new Map(), open: true }); },
    close(id) { pollFor(id).open = false; },
  };
  function pollChat(m) {
    const st = window.ReelixStudio; if (!st || !st.doc) return;
    const text = String(m.text || '').trim().toLowerCase(); const user = (m.platform || '') + ':' + (m.user || '');
    for (const sc of st.doc.scenes) for (const l of sc.layers) {
      if (l.type !== 'overlay' || !l.src || l.src.overlay !== 'poll' || !l.visible) continue;
      const p = pollFor(l.id); if (!p.open) continue;
      const opts = String(l.src.options || '').split('\n').map((s) => s.trim()).filter(Boolean);
      let i = /^!?(\d{1,2})$/.test(text) ? parseInt(text.replace('!', ''), 10) - 1 : opts.findIndex((o) => o.toLowerCase() === text);
      if (i >= 0 && i < opts.length) p.votes.set(user, i);
    }
  }
  api.on('chat-msg', (m) => { onChat(m); pollChat(m); });
})();
