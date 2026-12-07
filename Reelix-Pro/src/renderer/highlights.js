/* Reelix Pro — auto highlights: while instant replay runs, listen to the PC's sound and save a replay by itself
 * when it suddenly gets much louder than usual (explosions, kills, shouting). Only the loudness is measured,
 * ten times a second; nothing is recorded or kept. */
'use strict';
(function () {
  const api = window.reelix;
  const S = () => window.__reelixSettings && window.__reelixSettings();
  let replayOn = false, stream = null, ac = null, an = null, timer = null, base = -45, lastSave = 0, hot = 0;
  const SENS = { low: 18, normal: 14, high: 10 };   // dB above the usual level

  async function start() {
    if (stream) return;
    try {
      const ds = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      ds.getVideoTracks().forEach((t) => t.stop());
      if (!ds.getAudioTracks().length) return;
      stream = new MediaStream(ds.getAudioTracks());
      ac = new AudioContext(); an = ac.createAnalyser(); an.fftSize = 2048;
      ac.createMediaStreamSource(stream).connect(an);
      const buf = new Float32Array(an.fftSize);
      timer = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const db = 10 * Math.log10(sum / buf.length + 1e-12);
        const a = (S() && S().replay && S().replay.auto) || {}, jump = SENS[a.sensitivity] || 14;
        if (db > base + jump && db > -30) hot++; else hot = 0;
        base = db < base ? base * 0.9 + db * 0.1 : base * 0.995 + db * 0.005;   // follows the usual level slowly, drops faster
        if (hot >= 2 && Date.now() - lastSave > (a.cooldown || 30) * 1000) {
          lastSave = Date.now(); hot = 0;
          // wait a few seconds so the moment itself and what follows are in the clip
          setTimeout(() => { if (replayOn) api.replaySave().then(() => window.__reelixToast && window.__reelixToast('Highlight saved', 'ok')).catch(() => {}); }, 4000);
        }
      }, 100);
    } catch (_) { stop(); }
  }
  function stop() {
    clearInterval(timer); timer = null;
    if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null;
    if (ac) ac.close().catch(() => {}); ac = null; an = null; base = -45; hot = 0;
  }
  function check() { const a = S() && S().replay && S().replay.auto; if (replayOn && a && a.enabled) start(); else stop(); }
  api.on('replay-state', (r) => { replayOn = !!(r && r.on); check(); });
  setTimeout(() => api.replayOn().then((on) => { replayOn = !!on; check(); }).catch(() => {}), 3000);
  setInterval(check, 5000);
})();
