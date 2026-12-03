/* Reelix Pro — synthesized capture and record sounds (no audio files, no licences needed). */
'use strict';
(function () {
  let AC = null;
  const ctx = () => (AC = AC || new AudioContext());

  function env(g, t, a, d, peak) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
  function osc(type, f, t, dur, peak, out, f2) {
    const c = ctx(), o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    env(g, t, 0.004, dur, peak); o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(t, dur, peak, out, type = 'highpass', freq = 2000, q = 0.7, f2) {
    const c = ctx(), len = Math.ceil(c.sampleRate * (dur + 0.05)), b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    f.type = type; f.frequency.setValueAtTime(freq, t); if (f2) f.frequency.exponentialRampToValueAtTime(f2, t + dur); f.Q.value = q;
    env(g, t, 0.002, dur, peak); s.buffer = b; s.connect(f).connect(g).connect(out); s.start(t); s.stop(t + dur + 0.05);
  }
  const bell = (f, t, dur, peak, out) => { osc('sine', f, t, dur, peak, out); osc('sine', f * 2.76, t, dur * 0.6, peak * 0.35, out); osc('sine', f * 5.4, t, dur * 0.3, peak * 0.15, out); };

  // ---------- 10 capture sounds ----------
  const CAPTURE = [
    { name: 'Classic shutter', play: (t, o) => { noise(t, 0.05, 0.9, o, 'highpass', 1800); noise(t + 0.07, 0.06, 0.7, o, 'highpass', 1400); } },
    { name: 'Soft click', play: (t, o) => { osc('triangle', 1800, t, 0.03, 0.5, o, 900); noise(t, 0.02, 0.3, o, 'bandpass', 4000, 2); } },
    { name: 'Film SLR', play: (t, o) => { noise(t, 0.04, 0.8, o, 'bandpass', 2500, 1.2); osc('square', 160, t, 0.03, 0.15, o); noise(t + 0.11, 0.07, 0.8, o, 'bandpass', 1800, 1); osc('square', 120, t + 0.11, 0.04, 0.12, o); } },
    { name: 'Digital beep', play: (t, o) => { osc('sine', 2093, t, 0.07, 0.35, o); osc('sine', 2637, t + 0.08, 0.09, 0.3, o); } },
    { name: 'Glass tap', play: (t, o) => bell(2400, t, 0.35, 0.35, o) },
    { name: 'Crystal chime', play: (t, o) => { bell(1568, t, 0.6, 0.25, o); bell(2093, t + 0.06, 0.6, 0.2, o); bell(2637, t + 0.12, 0.7, 0.18, o); } },
    { name: 'Bubble pop', play: (t, o) => osc('sine', 300, t, 0.12, 0.6, o, 1400) },
    { name: 'Sci-fi zap', play: (t, o) => { osc('sawtooth', 2400, t, 0.18, 0.2, o, 180); noise(t, 0.08, 0.25, o, 'highpass', 5000); } },
    { name: 'Instant camera', play: (t, o) => { noise(t, 0.04, 0.7, o, 'highpass', 2000); noise(t + 0.06, 0.55, 0.35, o, 'bandpass', 600, 2, 1800); } },
    { name: 'Retro 8-bit', play: (t, o) => [1046, 1318, 1568, 2093].forEach((f, i) => osc('square', f, t + i * 0.045, 0.05, 0.12, o)) },
  ];

  // ---------- 10 record sounds (start; stop plays the mirrored version) ----------
  const RECORD = [
    { name: 'Rising tones', play: (t, o, up) => (up ? [523, 784] : [784, 523]).forEach((f, i) => osc('sine', f, t + i * 0.11, 0.14, 0.4, o)) },
    { name: 'Power sweep', play: (t, o, up) => osc('sawtooth', up ? 220 : 1400, t, 0.35, 0.12, o, up ? 1400 : 220) },
    { name: 'Sonar ping', play: (t, o, up) => { bell(up ? 1200 : 800, t, 0.9, 0.3, o); } },
    { name: 'Double beep', play: (t, o, up) => { osc('square', up ? 1000 : 700, t, 0.07, 0.15, o); osc('square', up ? 1000 : 700, t + 0.12, 0.07, 0.15, o); } },
    { name: 'Warp riser', play: (t, o, up) => noise(t, 0.45, 0.4, o, 'bandpass', up ? 300 : 4000, 4, up ? 4000 : 300) },
    { name: 'Soft chime', play: (t, o, up) => (up ? [1047, 1319, 1568] : [1568, 1319, 1047]).forEach((f, i) => bell(f, t + i * 0.09, 0.5, 0.18, o)) },
    { name: 'Deep pulse', play: (t, o, up) => { osc('sine', up ? 90 : 70, t, 0.25, 0.8, o, up ? 140 : 45); osc('sine', 180, t, 0.08, 0.2, o); } },
    { name: 'Arcade', play: (t, o, up) => (up ? [523, 659, 784, 1047] : [1047, 784, 659, 523]).forEach((f, i) => osc('square', f, t + i * 0.06, 0.07, 0.1, o)) },
    { name: 'Studio bell', play: (t, o, up) => bell(up ? 880 : 660, t, 1.2, 0.3, o) },
    { name: 'Synth swell', play: (t, o, up) => { const c = ctx(), g = c.createGain(); g.connect(o); [0, 7, 12].forEach((s) => { const f = 220 * Math.pow(2, s / 12) * (up ? 1 : 0.75); const x = c.createOscillator(), xg = c.createGain(); x.type = 'sawtooth'; x.frequency.value = f; xg.gain.setValueAtTime(0.0001, t); xg.gain.exponentialRampToValueAtTime(0.06, t + 0.25); xg.gain.exponentialRampToValueAtTime(0.0001, t + 0.7); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(up ? 400 : 3000, t); lp.frequency.exponentialRampToValueAtTime(up ? 3000 : 400, t + 0.6); x.connect(lp).connect(xg).connect(g); x.start(t); x.stop(t + 0.8); }); } },
  ];

  function out(volume) { const c = ctx(), g = c.createGain(); g.gain.value = Math.max(0, Math.min(1, volume ?? 0.7)); g.connect(c.destination); return g; }
  window.ReelixSounds = {
    capture: CAPTURE.map((s) => s.name),
    record: RECORD.map((s) => s.name),
    playCapture(i, vol) { const s = CAPTURE[i]; if (!s) return; s.play(ctx().currentTime + 0.01, out(vol)); },
    playRecord(i, start, vol) { const s = RECORD[i]; if (!s) return; s.play(ctx().currentTime + 0.01, out(vol), start !== false); },
  };
})();
