/* Reelix Pro — Game Booster page: live load gauges, the boost wheel with its burst animation, app list and auto-boost. */
'use strict';
(function () {
  const api = window.reelix, $ = (q, r = document) => r.querySelector(q);
  const S = () => window.__reelixSettings(), save = () => window.__reelixSave(), toast = (t, k, ms) => window.__reelixToast(t, k, ms);
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const B = () => { const s = S() || { booster: {} }; s.booster = s.booster || {}; s.booster.closeApps = s.booster.closeApps || []; s.booster.games = s.booster.games || []; return s.booster; };
  const page = () => $('section[data-page="booster"]');
  let on = false, busy = false, since = 0, info = null, loadT = 0, tickT = 0;
  // apps that usually run in the background and are safe to close for a game
  const HEAVY = /^(chrome|msedge|firefox|opera|brave|vivaldi|onedrive|dropbox|googledrivefs|teams|ms-teams|slack|zoom|skype|spotify|steamwebhelper|epicgameslauncher|adobe.*|creative cloud|acrobat|outlook|winword|excel|powerpnt|whatsapp|telegram|discord|icloud.*|everything|torrent.*|qbittorrent|utorrent)$/i;

  // ---------- sound: a short synthesized "power-up" (made in code, no audio files) ----------
  function boostSound() {
    if (B().sound === false) return;
    try {
      const c = new AudioContext(), t = c.currentTime + 0.02, out = c.createGain(); out.gain.value = 0.22; out.connect(c.destination);
      const o = c.createOscillator(), g = c.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(880, t + 0.55);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.08); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(5000, t + 0.55);
      o.connect(f).connect(g).connect(out); o.start(t); o.stop(t + 0.75);
      const n = c.createBufferSource(), buf = c.createBuffer(1, c.sampleRate * 0.6, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
      n.buffer = buf; const ng = c.createGain(); ng.gain.value = 0.55; const nf = c.createBiquadFilter(); nf.type = 'lowpass'; nf.frequency.value = 1400;
      n.connect(nf).connect(ng).connect(out); n.start(t + 0.55);
      setTimeout(() => c.close(), 1800);
    } catch (_) {}
  }

  // ---------- explosion: shockwave rings, sparks and embers burst out of the button ----------
  function explode() {
    const cv = $('#bstFx'), btn = $('#bstBtn'); if (!cv || !btn) return;
    const W = btn.offsetWidth || 140, dpr = devicePixelRatio || 1; cv.width = W * dpr; cv.height = W * dpr;
    const x = cv.getContext('2d'), c = W / 2, cols = ['#ffd23f', '#ff7a18', '#ff2e63', '#fff3c4'];
    const sparks = Array.from({ length: 70 }, () => ({ a: Math.random() * Math.PI * 2, v: 40 + Math.random() * 110, s: 1 + Math.random() * 2.6, c: cols[(Math.random() * cols.length) | 0], d: 0.4 + Math.random() * 0.6 }));
    const t0 = performance.now(), dur = 1300;
    (function frame(now) {
      const t = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - t, 3);
      x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, W);
      x.globalCompositeOperation = 'lighter';
      // core flash
      const fl = Math.max(0, 1 - t * 2.4); if (fl > 0) { const g = x.createRadialGradient(c, c, 0, c, c, c); g.addColorStop(0, `rgba(255,255,230,${fl})`); g.addColorStop(0.5, `rgba(255,140,40,${fl * 0.7})`); g.addColorStop(1, 'rgba(255,46,99,0)'); x.fillStyle = g; x.fillRect(0, 0, W, W); }
      // shockwaves
      for (let k = 0; k < 3; k++) { const tk = Math.max(0, Math.min(1, (t - k * 0.12) / 0.7)); if (tk <= 0 || tk >= 1) continue;
        x.beginPath(); x.arc(c, c, 10 + tk * c * 1.1, 0, Math.PI * 2); x.strokeStyle = `rgba(${k === 1 ? '255,46,99' : k === 2 ? '255,210,63' : '255,122,24'},${(1 - tk) * 0.9})`; x.lineWidth = 6 * (1 - tk) + 1; x.stroke(); }
      // sparks with trails
      for (const p of sparks) { const life = Math.min(1, t / p.d); if (life >= 1) continue; const r = 12 + e * p.v, px = c + Math.cos(p.a) * r, py = c + Math.sin(p.a) * r + life * life * 18;
        x.strokeStyle = p.c; x.globalAlpha = 1 - life; x.lineWidth = p.s; x.beginPath(); x.moveTo(px, py); x.lineTo(px - Math.cos(p.a) * 10 * (1 - life), py - Math.sin(p.a) * 10 * (1 - life)); x.stroke(); }
      x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
      if (t < 1) requestAnimationFrame(frame); else x.clearRect(0, 0, W, W);
    })(t0);
    // screen flash from where the button is, and a short shake of the page
    const r = btn.getBoundingClientRect(), f = document.createElement('div'); f.className = 'bst-flash';
    f.style.setProperty('--fx', `${((r.left + r.width / 2) / innerWidth) * 100}%`); f.style.setProperty('--fy', `${((r.top + r.height / 2) / innerHeight) * 100}%`);
    document.body.append(f); setTimeout(() => f.remove(), 1000);
    const pg = page(); pg.classList.remove('bst-shake'); void pg.offsetWidth; pg.classList.add('bst-shake'); setTimeout(() => pg.classList.remove('bst-shake'), 500);
  }

  // ---------- title effect: heat mirage (SVG displacement) and sparks flying off the word ----------
  const heat = (() => {
    const map = document.getElementById('bstHeatMap'), word = $('#bstWord'), cv = $('#bstWordFx');
    let level = 0, target = 0, raf = 0, parts = [], last = 0;
    const cols = ['255,210,63', '255,122,24', '255,46,99', '255,243,196'];
    function frame(t) {
      if (!page().classList.contains('active') || document.hidden) {   // page not shown: no drawing at all
        level = target; parts = []; raf = 0; last = 0; if (map) map.setAttribute('scale', '0'); word.classList.remove('heat'); return;
      }
      const dt = Math.min(50, last ? t - last : 16); last = t;
      level += (target - level) * Math.min(1, dt / 450);           // eases in and settles back out
      if (map) map.setAttribute('scale', (level * 9).toFixed(2));
      word.classList.toggle('heat', level > 0.02);
      const W = cv.clientWidth, H = cv.clientHeight, d = devicePixelRatio || 1;
      if (cv.width !== W * d || cv.height !== H * d) { cv.width = W * d; cv.height = H * d; }
      const x = cv.getContext('2d'); x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, W, H);
      // the word sits in the middle of the canvas (canvas is 160% wide, 240% high)
      const wx = W * 0.125, ww = W * 0.625, wy = H * 0.375, wh = H * 0.4167;
      if (target > 0 && page().classList.contains('active')) for (let i = 0; i < 3; i++) if (Math.random() < 0.9)
        parts.push({ x: wx + Math.random() * ww, y: wy + wh * (0.2 + Math.random() * 0.7), vx: 0.02 + Math.random() * 0.07, vy: -(0.03 + Math.random() * 0.09), life: 0, max: 600 + Math.random() * 900, r: 0.6 + Math.random() * 1.8, c: cols[(Math.random() * cols.length) | 0], w: Math.random() * 6.28 });
      x.globalCompositeOperation = 'lighter';
      parts = parts.filter((p) => {
        p.life += dt; if (p.life > p.max) return false;
        const k = p.life / p.max; p.w += dt * 0.012;
        p.x += (p.vx + Math.sin(p.w) * 0.02) * dt; p.y += p.vy * dt; p.vy *= 0.998;
        x.fillStyle = `rgba(${p.c},${(1 - k) * 0.9})`; x.beginPath(); x.arc(p.x, p.y, p.r * (1 - k * 0.5), 0, 6.283); x.fill();
        return true;
      });
      x.globalCompositeOperation = 'source-over';
      if (target > 0 || level > 0.01 || parts.length) raf = requestAnimationFrame(frame);
      else { raf = 0; last = 0; if (map) map.setAttribute('scale', '0'); word.classList.remove('heat'); x.clearRect(0, 0, W, H); }
    }
    return (on) => { target = on ? 1 : 0; if (!raf && page().classList.contains('active') && (on || level > 0.01 || parts.length)) raf = requestAnimationFrame(frame); };
  })();

  // ---------- state ----------
  const fmtMB = (mb) => (mb >= 1024 ? (mb / 1024).toFixed(1) + ' GB' : Math.round(mb || 0) + ' MB');
  function dur(ms) { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h ? h + ':' : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`; }
  function paintState() {
    document.body.classList.toggle('boosted', on); document.body.classList.toggle('boosting', busy); heat(on);
    $('#bstLabel').textContent = busy ? (on ? 'Restoring…' : 'Boosting…') : on ? 'Stop boosting' : 'Boost now';
    $('#bstTime').textContent = on ? dur(Date.now() - since) : busy ? '…' : 'Ready';
    const nav = document.querySelector('.nav[data-page="booster"]'); if (nav) nav.classList.toggle('bst-on', on);
  }
  function paintResult(r) {
    const box = $('#bstResult'); if (!r || !on) { box.hidden = true; return; }
    const chips = [];
    if (r.freedMB > 0) chips.push(`${fmtMB(r.freedMB)} memory freed`);
    if (r.closed && r.closed.length) chips.push(`Closed: ${r.closed.map(esc).join(', ')}`);
    if ((r.steps || []).includes('plan')) chips.push('Full power plan on');
    if ((r.steps || []).includes('gamemode')) chips.push('Game Mode on');
    if ((r.steps || []).includes('quiet')) chips.push('Notifications silenced');
    if ((r.steps || []).includes('dns')) chips.push('Network cache refreshed');
    if (r.tempMB > 0) chips.push(`${fmtMB(r.tempMB)} temporary files cleaned`);
    if (r.priority > 0) chips.push('Game set to high priority');
    box.innerHTML = chips.map((c) => `<span class="chip">${c}</span>`).join(''); box.hidden = !chips.length;
  }
  function setBar(id, pct) { const e = $(id); if (e) e.style.width = Math.max(0, Math.min(100, pct || 0)) + '%'; }
  async function loadLive() {
    if (!page().classList.contains('active')) return;
    const l = await api.sysLoad({ gpu: true }).catch(() => null);
    if (l) { $('#bCpu').textContent = l.cpu + '%'; setBar('#bCpuBar', l.cpu); $('#bRam').textContent = l.ram + '%'; setBar('#bRamBar', l.ram);
      if (l.gpu != null) { $('#bGpu').textContent = l.gpu + '%'; setBar('#bGpuBar', l.gpu); } }
  }
  // ---------- game frame rate (measured while this page is open, while boosted and in the in-game overlay) ----------
  let fpsCmp = null;
  async function loadNet() {
    if (!page().classList.contains('active')) return;
    const n = await api.sensorsNeed('booster', true).catch(() => null); if (!n) return;
    $('#bPing').textContent = n.ping != null ? n.ping + ' ms' : '–';
    $('#bPingSub').textContent = [n.loss != null ? `${n.loss}% packets lost` : '', n.jitter != null ? `jitter ${n.jitter} ms` : ''].filter(Boolean).join(' · ');
    if (n.gpuTemp != null) { const lbl = document.querySelector('#bGpu'); if (lbl && !/°/.test(lbl.textContent)) lbl.textContent += ` · ${n.gpuTemp}°C`; }
  }
  async function loadFps() {
    if (!page().classList.contains('active')) return;
    const g = await api.fpsNeed('booster', true).catch(() => null); if (!g) return;
    const sub = $('#bFpsSub');
    if (g.fps != null) { $('#bFps').textContent = g.fps; $('#bFpsLbl').textContent = `Game FPS · ${g.app}`; sub.textContent = `1% low ${g.low} · ${g.ms} ms`; }
    else if (g.status === 'permission') { $('#bFps').textContent = '–'; sub.innerHTML = '<button class="link" id="bFpsAllow">Allow game FPS (once)</button>';
      $('#bFpsAllow').onclick = async () => { const r = await api.fpsAllow(); toast(r && r.ok ? 'Done. Sign out of Windows and in again, then game FPS works.' : (r && r.error) || 'Could not change the Windows setting.', r && r.ok ? 'ok' : 'error', 9000); }; }
    else { $('#bFps').textContent = '–'; sub.textContent = g.status === 'missing' ? 'Not available on this PC' : 'Play a game for a moment'; }
    if (fpsCmp && fpsCmp.before && fpsCmp.after) sub.textContent += ` · before boost ${fpsCmp.before}, boosted ${fpsCmp.after}`;
  }
  api.on('booster-fps', (d) => { fpsCmp = d; if (d && d.before && d.after) toast(`Game FPS before boosting: ${d.before}, boosted: ${d.after}`, 'ok', 9000); });
  async function loadInfo() {
    info = await api.boosterState().catch(() => null); if (!info) return;
    if (info.error && !info.apps) { $('#bstApps').innerHTML = `<div class="s">${esc(info.error)}</div>`; return; }
    on = !!info.boosted; if (on) since = info.since || since;
    if (info.fpsBefore || info.fpsAfter) fpsCmp = { before: info.fpsBefore, after: info.fpsAfter };
    $('#bFree').textContent = fmtMB(info.freeMB); setBar('#bFreeBar', (info.freeMB / Math.max(1, info.totalMB)) * 100);
    const sch = (info.schemes || []).find((x) => x.guid === info.scheme);
    $('#bstPlanNow').textContent = sch ? `Power plan right now: ${sch.name}.` : '';
    paintApps(); paintGames(); paintLaunch(); paintState(); if (on) paintResult(info.result);
  }
  function paintApps() {
    const b = B(), apps = (info && info.apps) || [];
    const names = new Set(apps.map((a) => a.name.toLowerCase()));
    const extra = b.closeApps.filter((n) => !names.has(String(n).toLowerCase())).map((n) => ({ name: n, mb: null, off: true }));
    const list = [...apps, ...extra];
    $('#bstApps').innerHTML = list.length ? list.map((a) => `<label class="bst-app"><input type="checkbox" data-n="${esc(a.name)}" ${b.closeApps.some((n) => n.toLowerCase() === a.name.toLowerCase()) ? 'checked' : ''}>
      <b title="${esc(a.title || a.name)}">${esc(a.name)}</b>${HEAVY.test(a.name) ? '<span class="tag">Suggested</span>' : ''}<em>${a.off ? 'not open' : fmtMB(a.mb)}</em></label>`).join('') : '<div class="s">No other apps are open.</div>';
    $('#bstApps').querySelectorAll('input').forEach((i) => (i.onchange = () => {
      const n = i.dataset.n; b.closeApps = b.closeApps.filter((x) => x.toLowerCase() !== n.toLowerCase()); if (i.checked) b.closeApps.push(n); save(); }));
    $('#bstGameAdd').innerHTML = '<option value="">Choose a running app…</option>' + apps.map((a) => `<option>${esc(a.name)}</option>`).join('');
  }
  function paintGames() {
    const b = B(), g = (S().game && S().game.list) || [];
    const chips = b.games.map((n, i) => `<span class="chip">${esc(n)} <button class="link" data-bi="${i}" title="Remove">✕</button></span>`).concat(g.map((n) => `<span class="chip" title="From Game mode in Capture">${esc(n)}</span>`));
    $('#bstGames').innerHTML = chips.length ? chips.join('') : '<span class="s">No games added yet</span>';
    $('#bstGames').querySelectorAll('[data-bi]').forEach((x) => (x.onclick = () => { b.games.splice(+x.dataset.bi, 1); save(); paintGames(); }));
  }
  // ---------- start a game: up to 12, one active ----------
  const L = () => { const b = B(); b.launch = b.launch || { enabled: false, active: '', games: [] }; b.launch.games = b.launch.games || []; return b.launch; };
  const icons = {};
  function paintLaunch() {
    const l = L(), box = $('#bstLaunch');
    $('#bstGameCount').textContent = `${l.games.length} of 12`;
    $('#bstGameAdd2').disabled = l.games.length >= 12;
    box.innerHTML = l.games.length ? l.games.map((g) => `<div class="bst-game ${g.id === l.active ? 'on' : ''}" data-id="${g.id}">
        <button class="act" title="${g.id === l.active ? 'Active: starts when you boost (click to turn off)' : 'Make this the game that starts when you boost'}"></button>
        ${icons[g.path] ? `<img src="${icons[g.path]}" alt="">` : `<span class="ph">${esc((g.name[0] || '?').toUpperCase())}</span>`}
        <div class="nm"><b title="${esc(g.path)}">${esc(g.name)}</b><span>${g.id === l.active ? 'Active' : esc(g.path.split(/[\\/]/).slice(-2, -1)[0] || '')}</span></div>
        <button class="tbtn" data-a="play" title="Start now">▶</button><button class="tbtn" data-a="del" title="Remove">✕</button></div>`).join('') : '<span class="s">No games added yet</span>';
    box.querySelectorAll('.bst-game').forEach((el) => {
      const g = l.games.find((x) => x.id === el.dataset.id);
      el.querySelector('.act').onclick = () => { l.active = l.active === g.id ? '' : g.id; save(); paintLaunch(); };
      el.querySelector('[data-a="play"]').onclick = async () => { const r = await api.boosterGameStart(g); if (r && r.error) toast(r.error, 'error'); else toast(`Starting ${g.name}`, 'ok'); };
      el.querySelector('[data-a="del"]').onclick = () => { l.games = l.games.filter((x) => x.id !== g.id); if (l.active === g.id) l.active = ''; save(); paintLaunch(); };
      if (!(g.path in icons)) { icons[g.path] = ''; api.boosterGameIcon(g.path).then((u) => { if (u) { icons[g.path] = u; paintLaunch(); } }); }
    });
  }
  $('#bstGameAdd2').onclick = async () => {
    const l = L(); if (l.games.length >= 12) return toast('You can add up to 12 games', 'error');
    const r = await api.boosterGamePick(); if (!r || r.canceled) return;
    if (l.games.some((g) => g.path.toLowerCase() === r.path.toLowerCase())) return toast('This game is already in the list', 'error');
    const g = { id: 'g' + Date.now().toString(36), name: r.name, path: r.path };
    l.games.push(g); if (!l.active) l.active = g.id; save(); paintLaunch();
  };
  (function wait() { const s = window.__reelixSettings && window.__reelixSettings(); if (s && s.general) paintLaunch(); else setTimeout(wait, 150); })();   // settings load a moment after start
  $('#bstGameAdd').onchange = () => { const n = $('#bstGameAdd').value; if (!n) return; const b = B(); if (!b.games.some((x) => x.toLowerCase() === n.toLowerCase())) b.games.push(n); save(); $('#bstGameAdd').value = ''; paintGames(); };
  $('#bstRefresh').onclick = loadInfo;

  $('#bstBtn').onclick = async () => {
    if (busy) return;
    busy = true; paintState();
    if (!on) {
      const r = await api.boosterBoost({});
      busy = false;
      if (r && r.error) { paintState(); return toast(r.error, 'error'); }
      if (!on) { on = true; since = Date.now(); explode(); boostSound(); }   // normally already done by the 'booster' event
      paintState(); paintResult(r);
      toast(r.freedMB > 0 ? `Boosted: ${fmtMB(r.freedMB)} memory freed` : 'Boosted: your PC is set for gaming', 'ok');
      setTimeout(loadInfo, 1500);
    } else {
      await api.boosterRestore(); busy = false; on = false; paintState(); paintResult(null); toast('Your PC settings are back to normal', 'ok'); loadInfo();
    }
  };

  api.on('booster', (d) => {
    if (d.state === 'boosting') { busy = true; paintState(); return; }
    const was = on; busy = false; on = d.state === 'on';
    if (on) { since = d.since || Date.now(); paintResult(d.result); if (!was) { if (page().classList.contains('active')) explode(); boostSound(); } }
    else paintResult(null);
    if (d.error) toast(d.error, 'error');
    paintState();
  });

  document.querySelector('.nav[data-page="booster"]').addEventListener('click', () => { loadInfo(); loadLive(); });
  new MutationObserver(() => { if (page().classList.contains('active')) { loadT = Date.now(); loadInfo(); loadLive(); paintState(); } }).observe(page(), { attributes: true, attributeFilter: ['class'] });
  setInterval(() => { if (on) paintState(); }, 1000);
  setInterval(loadLive, 2000);
  setInterval(loadFps, 2000);
  setInterval(loadNet, 2000);
  new MutationObserver(() => { if (!page().classList.contains('active')) { api.fpsNeed('booster', false).catch(() => {}); api.sensorsNeed('booster', false).catch(() => {}); } }).observe(page(), { attributes: true, attributeFilter: ['class'] });
  setInterval(() => { if (page().classList.contains('active') && Date.now() - loadT > 15000) { loadT = Date.now(); loadInfo(); } }, 5000);
  void tickT;
})();
