/* Reelix Pro — screens for: soundboard slots, chat voice list, kill/death reset, macros, colour-blind mode,
 * the mouse heatmap in the session summary, and screenshot → PDF guides from the gallery. */
'use strict';
(function () {
  const api = window.reelix, $ = (q, r = document) => r.querySelector(q), $$ = (q, r = document) => [...r.querySelectorAll(q)];
  const S = () => window.__reelixSettings && window.__reelixSettings(), save = () => window.__reelixSave(), toast = (t, k, ms) => window.__reelixToast(t, k, ms);
  const ask = (o) => window.__reelixAsk(o);
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ready = (fn) => (function w() { const s = S(); if (s && s.general) fn(); else setTimeout(w, 200); })();

  // ---------- soundboard slots ----------
  function paintSB() {
    const s = S(), sb = s.soundboard = s.soundboard || { slots: [] }; sb.slots = sb.slots || [];
    while (sb.slots.length < 8) sb.slots.push({});
    const synths = (window.__reelixSoundboard && window.__reelixSoundboard.synths) || [];
    $('#sbGrid').innerHTML = sb.slots.slice(0, 8).map((x, i) => `<div class="sb-slot" data-i="${i}"><b>${i + 1}</b>
      <select data-sb="src"><option value="">Empty</option>${synths.map((y) => `<option value="${y.id}" ${x.synth === y.id && !x.file ? 'selected' : ''}>${esc(y.name)}</option>`).join('')}<option value="file" ${x.file ? 'selected' : ''}>${x.file ? esc(x.file.split(/[\\/]/).pop()) : 'My own sound file…'}</option></select>
      <button class="tbtn" data-sb="play" title="Play">▶</button></div>`).join('');
    $$('#sbGrid .sb-slot').forEach((el) => {
      const i = +el.dataset.i, slot = sb.slots[i];
      $('[data-sb="src"]', el).onchange = async (e) => {
        const v = e.target.value;
        if (v === 'file') { const p = await api.pickMedia('audio'); if (p) { slot.file = p; delete slot.synth; } }
        else if (v) { slot.synth = v; delete slot.file; } else { delete slot.synth; delete slot.file; }
        save(); paintSB();
      };
      $('[data-sb="play"]', el).onclick = () => { if (!sb.enabled) return toast('Turn the soundboard on first', 'error'); window.__reelixSoundboard.play(i); };
    });
  }
  // ---------- chat voices ----------
  function voices() { const v = speechSynthesis.getVoices(); if (!v.length) return; const cur = (S().tts || {}).voice || ''; $('#ttsVoice').innerHTML = '<option value="">Windows default</option>' + v.map((x) => `<option ${x.name === cur ? 'selected' : ''}>${esc(x.name)}</option>`).join(''); }
  speechSynthesis.onvoiceschanged = voices;

  // ---------- macros ----------
  let ACTS = [];
  const ANAME = { record: 'Start / stop recording', pause: 'Pause / resume', screenshot: 'Screenshot', region: 'Region screenshot', replay: 'Save instant replay', marker: 'Add a marker', windowShot: 'Window screenshot',
    live: 'Go live / end stream', micMute: 'Mute microphone', nextScene: 'Next scene', prevScene: 'Previous scene', gameOverlay: 'In-game overlay', crosshair: 'Crosshair on / off', boost: 'Boost', unboost: 'Stop boosting',
    timer: 'On-screen timer', prompter: 'Teleprompter', draw: 'Draw on screen', kill: 'Kill +1', death: 'Death +1', wait: 'Wait' };
  for (let i = 1; i <= 8; i++) ANAME['sound' + i] = 'Soundboard ' + i;
  function paintMacros() {
    const s = S(); s.macros = s.macros || { list: [] }; const list = s.macros.list;
    $('#macroList').innerHTML = list.length ? list.map((m) => `<div class="macro" data-id="${m.id}"><div class="row gap"><label class="field">Name<input data-m="name" value="${esc(m.name)}"></label>
      <button class="btn ghost small" data-m="key">${m.hotkey ? esc(m.hotkey.replace('CommandOrControl', 'Ctrl')) : 'Set hotkey…'}</button><button class="btn ghost small" data-m="run">Run now</button><button class="tbtn" data-m="del" title="Remove">✕</button></div>
      <div class="macro-steps">${(m.steps || []).map((st, j) => `<span class="chip">${j + 1}. ${esc(ANAME[st.a] || st.a)}${st.a === 'wait' ? ' ' + (st.ms / 1000) + ' s' : ''} <button class="link" data-rm="${j}">✕</button></span>`).join('')}
      <select data-m="add"><option value="">+ Add a step…</option>${ACTS.map((a) => `<option value="${a}">${esc(ANAME[a] || a)}</option>`).join('')}</select></div></div>`).join('') : '<p class="s">No macros yet.</p>';
    $$('#macroList .macro').forEach((el) => {
      const m = list.find((x) => x.id === el.dataset.id);
      $('[data-m="name"]', el).onchange = (e) => { m.name = e.target.value || 'Macro'; save(); };
      $('[data-m="del"]', el).onclick = () => { s.macros.list = list.filter((x) => x !== m); save(); paintMacros(); };
      $('[data-m="run"]', el).onclick = () => api.macroRun(m.id);
      $('[data-m="key"]', el).onclick = async () => {
        const v = await window.__reelixCaptureKey(`Hotkey for "${m.name}"`); if (v === undefined) return;
        m.hotkey = v; save(); paintMacros();
      };
      $('[data-m="add"]', el).onchange = async (e) => {
        const a = e.target.value; if (!a) return; m.steps = m.steps || []; if (m.steps.length >= 20) return toast('A macro can have up to 20 steps', 'error');
        if (a === 'wait') { const v = await ask({ title: 'Wait how long?', text: 'Seconds (0.1 – 60)', input: '2' }); if (!v) return paintMacros(); m.steps.push({ a, ms: Math.round(Math.max(0.1, Math.min(60, parseFloat(v) || 1)) * 1000) }); }
        else m.steps.push({ a });
        save(); paintMacros();
      };
      $$('[data-rm]', el).forEach((b) => (b.onclick = () => { m.steps.splice(+b.dataset.rm, 1); save(); paintMacros(); }));
    });
  }
  $('#macroAdd').onclick = () => { const s = S(); s.macros = s.macros || { list: [] }; s.macros.list.push({ id: 'm' + Date.now().toString(36), name: 'Macro ' + (s.macros.list.length + 1), hotkey: '', steps: [] }); save(); paintMacros(); };
  // key capture shared with the Live layer menu (same look and rules)
  window.__reelixCaptureKey = window.__reelixCaptureKey || ((title) => new Promise((res) => {
    const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<div class="modal-box narrow"><div class="modal-h"><b>${esc(title)}</b></div><p class="s">Press the key combination now. Esc cancels, Backspace removes the hotkey.</p><div class="key-cap">…</div></div>`;
    document.body.append(m); api.hotkeysSuspend(true);
    const done = (v) => { removeEventListener('keydown', kd, true); m.remove(); api.hotkeysSuspend(false); res(v); };
    const kd = (e) => { e.preventDefault(); e.stopPropagation(); if (e.key === 'Escape') return done(undefined); if (e.key === 'Backspace' || e.key === 'Delete') return done('');
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      const k = e.code.startsWith('Key') ? e.code.slice(3) : e.code.startsWith('Digit') ? e.code.slice(5) : e.code.startsWith('Numpad') ? 'num' + e.code.slice(6).toLowerCase() : /^F\d+$/.test(e.key) ? e.key : e.key.length === 1 ? e.key.toUpperCase() : e.key;
      done([e.ctrlKey && 'CommandOrControl', e.altKey && 'Alt', e.shiftKey && 'Shift', k].filter(Boolean).join('+')); };
    addEventListener('keydown', kd, true);
  }));

  // ---------- kill / death reset ----------
  $('#kdReset').onclick = () => { const g = S().gaming.kd; g.kills = 0; g.deaths = 0; save(); toast('Counter reset', 'ok'); };

  // ---------- colour-blind friendly mode: moves red/green (or blue/yellow) differences into colours everyone can tell apart ----------
  const svgNS = 'http://www.w3.org/2000/svg';
  const defs = document.createElementNS(svgNS, 'svg'); defs.setAttribute('width', '0'); defs.setAttribute('height', '0'); defs.style.position = 'absolute';
  defs.innerHTML = `<filter id="cb-redgreen"><feColorMatrix type="matrix" values="1 0 0 0 0  0 1 0 0 0  -0.7 0.7 1 0 0  0 0 0 1 0"/></filter>
    <filter id="cb-blueyellow"><feColorMatrix type="matrix" values="0.65 -0.35 0.7 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0"/></filter>
    <filter id="cb-mono"><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncR type="linear" slope="1.15" intercept="-0.05"/><feFuncG type="linear" slope="1.15" intercept="-0.05"/><feFuncB type="linear" slope="1.15" intercept="-0.05"/></feComponentTransfer></filter>`;
  document.body.append(defs);
  function applyCB() { const m = (S().a11y || {}).colorblind || 'off'; document.documentElement.style.filter = m === 'off' ? '' : `url(#cb-${m})`; }

  // ---------- mouse heatmap in the session summary ----------
  api.on('session-summary', (d) => {
    const old = $('#sesHeat'); if (old) old.remove();
    if (!d || !d.heat) return;
    const box = document.createElement('div'); box.id = 'sesHeat'; box.className = 'ses-heat';
    const W = 480, H = Math.round(W * d.heat.h / d.heat.w), c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'); x.fillStyle = '#0b1020'; x.fillRect(0, 0, W, H);
    const acc = document.createElement('canvas'); acc.width = W; acc.height = H; const a = acc.getContext('2d');
    for (const [fx, fy] of d.heat.pts) { const g = a.createRadialGradient(fx * W, fy * H, 0, fx * W, fy * H, 18); g.addColorStop(0, 'rgba(0,0,0,.18)'); g.addColorStop(1, 'rgba(0,0,0,0)'); a.fillStyle = g; a.fillRect(fx * W - 18, fy * H - 18, 36, 36); }
    const img = a.getImageData(0, 0, W, H), px = img.data;
    for (let i = 0; i < px.length; i += 4) { const v = px[i + 3] / 255; if (!v) continue; const t = Math.min(1, v * 1.6);
      px[i] = Math.round(255 * Math.min(1, t * 2)); px[i + 1] = Math.round(255 * Math.max(0, 1 - Math.abs(t - 0.5) * 2)); px[i + 2] = Math.round(255 * Math.max(0, 1 - t * 2)); px[i + 3] = Math.round(220 * Math.min(1, v * 2.5)); }
    a.putImageData(img, 0, 0); x.drawImage(acc, 0, 0);
    box.innerHTML = `<div class="row gap"><b>Where you clicked</b><span class="s">${d.heat.pts.length} clicks</span><button class="btn ghost small" id="heatSave">Save as image</button></div>`; box.append(c);
    $('#sesShots').after(box);
    $('#heatSave').onclick = async () => { const r = await api.savePng(c.toDataURL('image/png'), `${d.game} heatmap ${new Date().toISOString().slice(0, 10)}`); toast(r && r.file ? 'Heatmap saved to your screenshots' : (r && r.error) || 'Could not save', r && r.file ? 'ok' : 'error'); };
  });

  // ---------- screenshots → PDF guide ----------
  window.__reelixPdfGuide = async (files) => {
    const imgs = files.filter((f) => /\.(png|jpe?g)$/i.test(f)); if (!imgs.length) return toast('Choose screenshots (PNG or JPG) for the guide', 'error');
    const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<div class="modal-box"><div class="modal-h"><b>Make a step-by-step PDF guide</b><button class="icon-x" data-x>✕</button></div>
      <div class="row gap"><label class="field wide">Title<input id="pgTitle" value="How to …"></label></div><div class="row gap"><label class="field wide">Subtitle (optional)<input id="pgSub"></label></div>
      <div class="pg-steps">${imgs.map((f, i) => `<div class="pg-step"><img src="${window.__reelixFileUrl(f)}"><div><label class="field wide">Step ${i + 1}<input data-t="${i}" placeholder="What to do"></label><label class="field wide">Note<textarea class="big-text small" data-n="${i}"></textarea></label></div></div>`).join('')}</div>
      <div class="row gap modal-actions"><span class="s">In the order you selected them. The PDF is saved next to the screenshots.</span><button class="btn ghost" data-x>Cancel</button><button class="btn" id="pgGo">Make PDF</button></div></div>`;
    document.body.append(m); $$('[data-x]', m).forEach((b) => (b.onclick = () => m.remove()));
    $('#pgGo', m).onclick = async () => {
      const spec = { title: $('#pgTitle', m).value.trim(), subtitle: $('#pgSub', m).value.trim(), accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#1f6bff',
        steps: imgs.map((f, i) => ({ file: f, title: $(`[data-t="${i}"]`, m).value.trim(), note: $(`[data-n="${i}"]`, m).value.trim() })) };
      m.remove(); const r = await api.pdfGuide(spec); toast(r && r.file ? 'Guide saved as PDF' : (r && r.error) || 'Could not make the PDF', r && r.file ? 'ok' : 'error');
    };
  };

  ready(() => {
    paintSB(); voices(); applyCB();
    api.macroActions().then((a) => { ACTS = a || []; paintMacros(); });
    const pg = document.querySelector('section[data-page="general"]');
    new MutationObserver(() => { if (pg.classList.contains('active')) { paintSB(); voices(); paintMacros(); } }).observe(pg, { attributes: true, attributeFilter: ['class'] });
    setInterval(applyCB, 1500);
  });
})();
