/* Reelix Pro — renderer */
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const api = window.reelix;
let S = null, INIT = null, ENC = {}, REC = 'idle', recent = [], galFilter = 'all';
const fileUrl = (p) => 'file:///' + p.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:');
const get = (path) => path.split('.').reduce((o, k) => (o ? o[k] : undefined), S);
function set(path, v) { const ks = path.split('.'); let o = S; ks.slice(0, -1).forEach((k) => (o = o[k] = o[k] || {})); o[ks.at(-1)] = v; }
let saveT = null;
function save(part) {
  clearTimeout(saveT);
  saveT = setTimeout(async () => {
    const r = await api.saveSettings(part || S);
    if (r && r.badHotkeys && r.badHotkeys.length) toast(`Couldn't register ${r.badHotkeys.join(', ')} — another app may be using it.`, 'error');
  }, 220);
  refresh();
}

// ---------- toasts, sounds, flash ----------
function toast(text, kind = 'info', ms = 4200) {
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = text;
  t.onclick = () => close(); $('#toasts').append(t);
  const close = () => { t.classList.add('out'); setTimeout(() => t.remove(), 350); };
  setTimeout(close, ms);
}
let AC = null;
function tone(freqs, dur = 0.12, type = 'sine', vol = 0.12) {
  if (!S || !S.general.sounds) return;
  AC = AC || new AudioContext();
  freqs.forEach((f, i) => {
    const o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime + i * dur * 0.8;
    o.type = type; o.frequency.value = f; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(AC.destination); o.start(t); o.stop(t + dur);
  });
}
function shutter() {
  if (!S || !S.general.sounds) return;
  AC = AC || new AudioContext();
  const len = AC.sampleRate * 0.09, b = AC.createBuffer(1, len, AC.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
  f.type = 'highpass'; f.frequency.value = 1800; g.gain.value = 0.5; s.buffer = b; s.connect(f).connect(g).connect(AC.destination); s.start();
}
function flash() { const f = $('#flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); }
function ripple(e) {
  const b = e.currentTarget, r = b.getBoundingClientRect(), s = Math.max(r.width, r.height);
  const i = document.createElement('span'); i.className = 'rip';
  Object.assign(i.style, { width: s + 'px', height: s + 'px', left: e.clientX - r.left - s / 2 + 'px', top: e.clientY - r.top - s / 2 + 'px' });
  b.append(i); setTimeout(() => i.remove(), 600);
}

// ---------- ambient particles ----------
(function particles() {
  const c = $('#fx'), x = c.getContext('2d'); let W, H; const P = [];
  const rs = () => { W = c.width = innerWidth * devicePixelRatio; H = c.height = innerHeight * devicePixelRatio; };
  rs(); addEventListener('resize', rs);
  for (let i = 0; i < 70; i++) P.push({ x: Math.random(), y: Math.random(), r: Math.random() * 1.6 + 0.3, v: Math.random() * 0.00025 + 0.00005, p: Math.random() * 6.28 });
  (function f(t) {
    x.clearRect(0, 0, W, H);
    const light = document.documentElement.classList.contains('light');
    const fast = document.body.classList.contains('recording') ? 3 : 1;
    for (const p of P) {
      p.y -= p.v * fast; if (p.y < -0.02) { p.y = 1.02; p.x = Math.random(); }
      const a = 0.25 + 0.35 * Math.sin(t / 900 + p.p);
      x.fillStyle = light ? `rgba(90,60,200,${a * 0.5})` : `rgba(200,190,255,${a})`;
      x.beginPath(); x.arc((p.x + Math.sin(t / 4000 + p.p) * 0.01) * W, p.y * H, p.r * devicePixelRatio, 0, 6.28); x.fill();
    }
    requestAnimationFrame(f);
  })(0);
})();

// ---------- theme / accent ----------
function applyTheme(mode) {
  document.documentElement.classList.toggle('light', mode === 'light');
  ReelixLook.apply(S.general.look || 'deep-blue');
}

// ---------- navigation ----------
function go(page) {
  $$('.nav').forEach((n) => n.classList.toggle('active', n.dataset.page === page));
  $$('.page').forEach((p) => p.classList.toggle('active', p.dataset.page === page));
  const a = $(`.nav[data-page="${page}"]`); $('#navInd').style.transform = `translateY(${a.offsetTop - 14}px)`;
  if (page === 'gallery' || page === 'home') loadRecent();
  if (page === 'storage' || page === 'home') loadDisk();
  if (page === 'video') { loadWindows(); loadCams(); }
}
$$('.nav').forEach((n) => n.addEventListener('click', () => go(n.dataset.page)));
$$('.nav').forEach((n) => { n.title = n.querySelector('span').textContent; }); // names on hover when the sidebar is compact
$$('[data-goto]').forEach((b) => b.addEventListener('click', () => go(b.dataset.goto)));
$$('[data-win]').forEach((b) => b.addEventListener('click', () => api.win(b.dataset.win)));
document.addEventListener('click', (e) => { const b = e.target.closest('.btn'); if (b) ripple({ currentTarget: b, clientX: e.clientX, clientY: e.clientY }); });

// ---------- generic binding ----------
function bindAll() {
  $$('[data-bind]').forEach((el) => {
    const path = el.dataset.bind, num = el.hasAttribute('data-num') || el.type === 'range';
    const v = get(path);
    if (el.type === 'checkbox') el.checked = !!v; else if (v !== undefined) el.value = v;
    paintSlider(el);
    if (el._bound) return; el._bound = true;
    el.addEventListener(el.type === 'range' || el.tagName === 'INPUT' && el.type !== 'checkbox' ? 'input' : 'change', () => {
      let val = el.type === 'checkbox' ? el.checked : el.value;
      if (num) val = parseFloat(val);
      set(path, val); paintSlider(el); save();
    });
  });
}
function paintSlider(el) { if (el.type === 'range') el.style.setProperty('--p', ((el.value - el.min) / (el.max - el.min)) * 100 + '%'); }

function seg(id, path, after) {
  const box = $(id);
  const paint = () => $$('button', box).forEach((b) => b.classList.toggle('on', b.dataset.v === get(path)));
  $$('button', box).forEach((b) => b.addEventListener('click', () => { set(path, b.dataset.v); paint(); save(); after && after(); }));
  paint(); return paint;
}
function posGrid(id, path, corners) {
  const box = $(id); box.innerHTML = '';
  const cells = corners ? ['tl', 'tr', 'bl', 'br'] : ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];
  for (const c of cells) {
    const b = document.createElement('button'); b.dataset.v = c; b.title = c;
    b.onclick = () => { set(path, c); $$('button', box).forEach((x) => x.classList.toggle('on', x === b)); save(); };
    b.classList.toggle('on', get(path) === c); box.append(b);
  }
}

// ---------- builders ----------
function buildResTiles() {
  const box = $('#resTiles'); box.innerHTML = '';
  for (const r of INIT.resolutions) {
    const t = document.createElement('button'); t.className = 'tile' + (S.video.resolution === r.id ? ' on' : '');
    const d = INIT.displays[S.video.display] || INIT.displays[0];
    t.innerHTML = `<b>${r.label}</b><span>${r.w ? r.w + ' × ' + r.h : (d ? d.w + ' × ' + d.h : 'Screen size')}</span>${r.w >= 5120 ? '<em class="tag">5.1K</em>' : ''}`;
    t.onclick = () => { S.video.resolution = r.id; buildResTiles(); save(); };
    box.append(t);
  }
}
function buildFmtTiles() {
  const box = $('#fmtTiles'); box.innerHTML = '';
  for (const f of INIT.formats) {
    const t = document.createElement('button'); t.className = 'tile' + (S.image.format === f.id ? ' on' : '');
    t.innerHTML = `<b>${f.label}</b><span>.${f.ext} · ${f.lossy ? 'adjustable' : 'lossless'}</span>`;
    t.onclick = () => { S.image.format = f.id; buildFmtTiles(); save(); };
    box.append(t);
  }
  const f = INIT.formats.find((x) => x.id === S.image.format);
  $('#qualityBox').style.display = f && f.lossy ? '' : 'none';
}
function buildEncoders() {
  const names = { auto: 'Auto (best GPU)', cpu: 'CPU (software)' };
  const vendors = { nvenc: 'NVIDIA NVENC', amf: 'AMD AMF', qsv: 'Intel Quick Sync' };
  const sel = $('#accelSel'); const c = S.video.codec;
  const opts = ['auto', ...['nvenc', 'amf', 'qsv'].map((v) => `${c}_${v}`), 'cpu'];
  sel.innerHTML = opts.map((o) => { const v = o.split('_')[1]; const ok = o === 'auto' || o === 'cpu' || ENC[o];
    return `<option value="${o}" ${ok ? '' : 'disabled'}>${names[o] || vendors[v]}${ok ? '' : ' — not available'}</option>`; }).join('');
  sel.value = opts.includes(S.video.accel) ? S.video.accel : 'auto';
  $('#gpuRow').innerHTML = Object.keys(ENC).filter((k) => /_(nvenc|amf|qsv)$/.test(k)).map((k) => `<span class="gpu ${ENC[k] ? 'ok' : ''}">${ENC[k] ? '✓' : '✕'} ${k}</span>`).join('');
  const w = (INIT.resolutions.find((r) => r.id === S.video.resolution) || {}).w || (INIT.displays[S.video.display] || {}).w || 0;
  $('#encHint').textContent = c === 'h264' && w > 4096 ? 'Heads-up: GPU H.264 tops out at 4096 px wide, so above 4K Reelix switches to HEVC automatically. Choose HEVC or AV1 for 5.1K.' :
    c === 'av1' && !Object.keys(ENC).some((k) => k.startsWith('av1_') && ENC[k]) ? 'No AV1 GPU encoder found — CPU AV1 is slow; HEVC is recommended.' : 'HEVC gives the best quality per Mbps for 4K–5.1K.';
}
function buildDisplays() {
  $('#displaySel').innerHTML = INIT.displays.map((d) => `<option value="${d.index}">${d.label} · ${d.w}×${d.h}</option>`).join('');
  $('#displaySel').value = S.video.display;
}
async function loadWindows() {
  const list = await api.listWindows();
  const cur = S.video.windowTitle;
  if (cur && !list.includes(cur)) list.unshift(cur);
  $('#windowSel').innerHTML = '<option value="">— choose a window —</option>' + list.map((n) => `<option>${n.replace(/</g, '&lt;')}</option>`).join('');
  $('#windowSel').value = cur || '';
}
let camsLoaded = false;
async function loadCams() {
  if (camsLoaded) return; camsLoaded = true;
  const cams = await api.listWebcams();
  $('#camSel').innerHTML = cams.length ? cams.map((c) => `<option>${c.replace(/</g, '&lt;')}</option>`).join('') : '<option value="">No webcam found</option>';
  if (!S.webcam.device && cams[0]) { S.webcam.device = cams[0]; save(); }
  $('#camSel').value = S.webcam.device;
}
$('#refreshWin').onclick = loadWindows;

function looks() {
  const box = $('#looks');
  box.innerHTML = ReelixLook.LOOKS.map((l) => `<button class="look ${S.general.look === l.id ? 'on' : ''}" data-l="${l.id}"><i style="background:linear-gradient(135deg,${ReelixLook.swatch(l)},${ReelixLook.swatch2(l)})"></i><span>${l.name}${l.id === 'deep-blue' ? ' <em>default</em>' : ''}</span></button>`).join('');
  $$('#looks .look').forEach((b) => (b.onclick = () => { S.general.look = b.dataset.l; ReelixLook.apply(b.dataset.l); looks(); save(); }));
}
function swatches() {
  const cols = ['#1f5fd6', '#1e6bff', '#0b4fd1', '#1e3a8a', '#1d4ed8', '#1e40af', '#2563eb', '#1a4fb8'];
  $('#swatches').innerHTML = cols.map((c) => `<button style="background:${c}" data-c="${c}" class="${S.general.accent === c ? 'on' : ''}"></button>`).join('');
  $$('#swatches button').forEach((b) => (b.onclick = () => { S.general.accent = b.dataset.c; swatches(); applyTheme(document.documentElement.classList.contains('light') ? 'light' : 'dark'); save(); }));
}

// ---------- refresh dependent bits ----------
function fmtBytes(n) { if (!n && n !== 0) return '–'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return n.toFixed(i > 2 ? 1 : 0) + ' ' + u[i]; }
function refresh() {
  if (!S) return;
  const r = INIT.resolutions.find((x) => x.id === S.video.resolution) || INIT.resolutions[0];
  const d = INIT.displays[S.video.display] || INIT.displays[0] || { w: 1920, h: 1080 };
  const W = r.w || d.w, H = r.h || d.h;
  $('#brVal').textContent = S.video.bitrate;
  $$('#brPresets button').forEach((b) => b.classList.toggle('on', +b.dataset.br === S.video.bitrate));
  const perMin = S.video.bitrate * 1e6 / 8 * 60;
  $('#sizeEst').value = `${fmtBytes(perMin)} / min · ${fmtBytes(perMin * 60)} / hour`;
  $('#qVal').textContent = S.image.quality;
  $('#stRes').textContent = r.w ? r.label : 'Native';
  $('#stRes2').textContent = `${W}×${H} · ${S.video.fps} fps · ${S.video.codec.toUpperCase()}`;
  if (REC === 'idle') { $('#stBr').textContent = S.video.bitrate + ' Mbps'; $('#stBr2').textContent = `${S.video.rateControl.toUpperCase()} · ${fmtBytes(perMin)}/min`; }
  const chips = [r.w ? r.label : `Native ${W}×${H}`, `${S.video.fps} fps`, `${S.video.bitrate} Mbps`, S.video.codec.toUpperCase(), S.video.container.toUpperCase(),
    S.video.target === 'window' ? 'Window' : S.video.target === 'all' ? 'All displays' : 'Display ' + (S.video.display + 1),
    S.video.systemAudio ? 'System audio' : null, S.video.mic ? 'Mic' : null, S.webcam.enabled ? 'Webcam' : null,
    S.watermark.enabled ? 'Watermark' : null, S.replay.enabled ? `Replay ${S.replay.seconds}s` : null, `${S.image.format.toUpperCase()}`].filter(Boolean);
  $('#chips').innerHTML = chips.map((c, i) => `<span class="chip" style="animation-delay:${i * 0.03}s">${c}</span>`).join('');
  $('#hkRec').textContent = pretty(S.hotkeys.record); $('#hkShot').textContent = pretty(S.hotkeys.screenshot); $('#hkReplay').textContent = pretty(S.hotkeys.replay);
  $$('[data-hk]').forEach((b) => { if (!b.classList.contains('listening')) b.textContent = pretty(S.hotkeys[b.dataset.hk]) || 'Not set'; });
  $$('[data-pad]').forEach((b) => { if (!b.classList.contains('listening')) b.textContent = padName(S.gamepad[b.dataset.pad]); });
  $('#vDir').textContent = S.storage.videoDir; $('#iDir').textContent = S.storage.imageDir;
  $('#windowRow').style.display = S.video.target === 'window' ? '' : 'none';
  $('#displaySel').closest('.field').style.display = S.video.target === 'display' ? '' : 'none';
  $('#namePrev').textContent = previewName();
  buildEncoders();
  wmPreview();
}
function previewName() {
  const n = new Date(), p = (x) => String(x).padStart(2, '0');
  return (S.storage.nameTemplate || '').replace('{date}', `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`).replace('{time}', `${p(n.getHours())}-${p(n.getMinutes())}-${p(n.getSeconds())}`)
    .replace('{type}', 'VID').replace('{res}', '5120x2700') + '.' + S.video.container;
}

// ---------- watermark preview ----------
function wmPreview() {
  const w = S.watermark, box = $('#wmPreview'), bw = box.clientWidth || 600, bh = bw * 9 / 16;
  $('#wmOff').style.opacity = w.enabled ? 0 : 1;
  const m = (w.margin / 100) * Math.min(bw, bh);
  const place = (el, pos) => {
    const [v, h] = pos; el.style.left = el.style.right = el.style.top = el.style.bottom = ''; el.style.transform = '';
    let tx = '0', ty = '0';
    if (h === 'l') el.style.left = m + 'px'; else if (h === 'r') el.style.right = m + 'px'; else { el.style.left = '50%'; tx = '-50%'; }
    if (v === 't') el.style.top = m + 'px'; else if (v === 'b') el.style.bottom = m + 'px'; else { el.style.top = '50%'; ty = '-50%'; }
    el.style.transform = `translate(${tx},${ty})`;
  };
  const t = $('#wmText'), showText = w.type !== 'image', showImg = w.type !== 'text' && w.imagePath;
  t.style.display = showText ? '' : 'none';
  const now = new Date();
  t.textContent = (w.text || '') + (w.timestamp ? `${w.text ? '  •  ' : ''}${now.toLocaleDateString()} ${now.toLocaleTimeString()}` : '');
  Object.assign(t.style, { color: w.color, opacity: w.opacity, fontSize: (w.fontSize / 100) * bh + 'px', fontWeight: w.bold === false ? 400 : 700,
    textShadow: w.shadow ? '2px 2px 4px rgba(0,0,0,.6)' : 'none', background: w.box ? 'rgba(0,0,0,.45)' : 'transparent', padding: w.box ? '.2em .35em' : 0, borderRadius: '4px' });
  place(t, w.type === 'both' ? (w.textPosition || 'bl') : w.position);
  const l = $('#wmLogo'); l.style.display = showImg ? '' : 'none';
  if (showImg) { l.src = fileUrl(w.imagePath); l.style.width = (w.imageScale / 100) * bw + 'px'; l.style.opacity = w.opacity; place(l, w.position); }
  $('#logoPath').textContent = w.imagePath || 'No logo selected';
  $('.wm-text-opts').style.display = w.type === 'image' ? 'none' : '';
  $('.wm-img-opts').style.display = w.type === 'text' ? 'none' : '';
  $('.text-pos').style.display = w.type === 'both' ? '' : 'none';
  $('#posLbl').textContent = w.type === 'both' ? 'Logo position' : 'Position';
}
addEventListener('resize', () => S && wmPreview());
$('#pickLogo').onclick = async () => { const p = await api.pickImage(); if (p) { S.watermark.imagePath = p; if (S.watermark.type === 'text') S.watermark.type = 'both'; segPaint.wm(); save(); } };
const segPaint = {};

// ---------- hotkeys (keyboard) ----------
const pretty = (a) => (a || '').replace('CommandOrControl', 'Ctrl').replace(/\+/g, ' + ');
function accelFromEvent(e) {
  const mods = [];
  if (e.ctrlKey) mods.push('CommandOrControl'); if (e.altKey) mods.push('Alt'); if (e.shiftKey) mods.push('Shift'); if (e.metaKey) mods.push('Super');
  const c = e.code; let k = null;
  if (/^Key[A-Z]$/.test(c)) k = c.slice(3);
  else if (/^Digit\d$/.test(c)) k = c.slice(5);
  else if (/^F\d{1,2}$/.test(c)) k = c;
  else if (/^Numpad\d$/.test(c)) k = 'num' + c.slice(6);
  else k = ({ Space: 'Space', Tab: 'Tab', Enter: 'Enter', Insert: 'Insert', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
    ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', PrintScreen: 'PrintScreen', Pause: 'Pause', ScrollLock: 'Scrolllock',
    Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`',
    NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec' })[c];
  if (!k) return null; // only modifiers so far
  if (!mods.length && !/^F\d+$|^PrintScreen$|^Pause$|^Scrolllock$|^Insert$|^num/.test(k)) return 'NEEDMOD';
  return [...mods, k].join('+');
}
let listening = null;
$$('[data-hk]').forEach((b) => b.addEventListener('click', () => {
  stopListening(); listening = b; b.classList.add('listening'); b.textContent = 'Press keys…'; api.hotkeysSuspend(true);
}));
function stopListening() { if (!listening) return; listening.classList.remove('listening'); listening = null; api.hotkeysSuspend(false); refresh(); }
addEventListener('keydown', (e) => {
  if (!listening) return;
  e.preventDefault();
  if (e.code === 'Escape') return stopListening();
  if (e.code === 'Backspace') { S.hotkeys[listening.dataset.hk] = ''; stopListening(); save(); return; }
  const acc = accelFromEvent(e);
  if (!acc) { listening.textContent = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Win'].filter(Boolean).join(' + ') + ' + …'; return; }
  if (acc === 'NEEDMOD') { listening.textContent = 'Add Ctrl / Alt / Shift…'; return; }
  const dup = Object.entries(S.hotkeys).find(([k, v]) => v === acc && k !== listening.dataset.hk);
  if (dup) toast(`${pretty(acc)} was used for "${dup[0]}" — moved it here.`, 'info'), (S.hotkeys[dup[0]] = '');
  S.hotkeys[listening.dataset.hk] = acc; stopListening(); save();
  toast(`Hotkey set: ${pretty(acc)}`, 'ok');
});

// ---------- hotkeys (gamepad) ----------
const PAD = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'L-Stick', 'R-Stick', 'D-Up', 'D-Down', 'D-Left', 'D-Right', 'Guide', 'Touchpad'];
const padName = (arr) => (arr && arr.length ? arr.map((i) => PAD[i] || 'B' + i).join(' + ') : 'Not set');
let padListen = null, padMax = [];
$$('[data-pad]').forEach((b) => b.addEventListener('click', () => {
  if (padListen) padListen.classList.remove('listening');
  padListen = b; padMax = []; b.classList.add('listening'); b.textContent = 'Hold buttons on controller…';
}));
api.on('pad-input', (d) => {
  const st = $('#padStatus');
  if (d.pads.length) { st.textContent = '' + d.pads.map((p) => p.replace(/\(.*?\)/g, '').trim()).join(', ') + ' connected'; st.classList.add('ok'); }
  else { st.textContent = 'No controller detected — press any button on it.'; st.classList.remove('ok'); }
  if (!padListen) return;
  if (d.pressed.length > padMax.length) { padMax = d.pressed.slice(0, 4).sort((a, b) => a - b); padListen.textContent = padName(padMax) + ' …'; }
  if (!d.pressed.length && padMax.length) {
    S.gamepad[padListen.dataset.pad] = padMax; padListen.classList.remove('listening'); padListen = null;
    save({ gamepad: S.gamepad }); toast('Controller combo set: ' + padName(padMax), 'ok');
  }
});

// ---------- capture actions ----------
$('#recBtn').onclick = () => (REC === 'idle' ? api.recStart() : api.recStop());
$('#pauseBtn').onclick = () => api.recPause();
$('#btnRegionRec').onclick = () => api.recStart(true);
$('#btnShot').onclick = () => api.screenshot();
$('#btnRegionShot').onclick = () => api.screenshot(true);
$('#saveReplayBtn').onclick = () => api.replaySave();
$$('#brPresets button').forEach((b) => (b.onclick = () => { S.video.bitrate = +b.dataset.br; $('#brSlider').value = S.video.bitrate; paintSlider($('#brSlider')); save(); }));

const fmtT = (ms) => { const s = Math.floor(ms / 1000); return [s / 3600, (s % 3600) / 60, s % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':'); };
let REC_WAS = false;
api.on('rec-state', (d) => {
  if (d.state === 'recording') REC_WAS = true;
  REC = d.state;
  document.body.classList.toggle('recording', d.state === 'recording' || d.state === 'paused');
  $('#recLabel').textContent = d.state === 'idle' ? 'Start recording' : d.state === 'finishing' ? 'Saving…' : 'Stop recording';
  $('#pauseBtn').hidden = d.state === 'idle' || d.state === 'finishing';
  $('#tbStatus').textContent = d.state === 'recording' ? `● REC  ${d.info ? d.info.size + ' · ' + d.info.encoder : ''}` : d.state === 'finishing' ? 'Finalizing video…' : '';
  if (d.state === 'recording') { ReelixFx.record(); if (S.general.recordSound >= 0) ReelixSounds.playRecord(S.general.recordSound, true, S.general.soundVolume); if (d.audio) startAudio(); }
  if (d.state === 'idle') { if (REC_WAS && S.general.recordSound >= 0) ReelixSounds.playRecord(S.general.recordSound, false, S.general.soundVolume); $('#recTime').textContent = '00:00:00'; sparkData.length = 0; REC_WAS = false; refresh(); }
});
api.on('rec-tick', (s) => {
  $('#recTime').textContent = fmtT(s.elapsed);
  document.body.classList.toggle('paused', s.state === 'paused');
  $('#pauseBtn').textContent = s.state === 'paused' ? 'Resume' : 'Pause';
  if (audioRec) { if (s.state === 'paused' && audioRec.state === 'recording') audioRec.pause(); if (s.state === 'recording' && audioRec.state === 'paused') audioRec.resume(); }
  const st = s.stats || {};
  if (st.bitrate) {
    const kb = parseFloat(st.bitrate); if (!isNaN(kb)) { sparkData.push(kb / 1000); if (sparkData.length > 60) sparkData.shift(); drawSpark(); }
    $('#stBr').textContent = (kb / 1000).toFixed(1) + ' Mbps'; $('#stBr2').textContent = `${Math.round(st.fps || 0)} fps · ${st.size || ''} · ${st.speed || ''}`;
  }
});
const sparkData = [];
function drawSpark() {
  const c = $('#spark'), x = c.getContext('2d'); c.width = 240; c.height = 88; x.clearRect(0, 0, 240, 88);
  const mx = Math.max(...sparkData, 1); x.beginPath();
  sparkData.forEach((v, i) => { const px = (i / 59) * 240, py = 84 - (v / mx) * 76; i ? x.lineTo(px, py) : x.moveTo(px, py); });
  const g = x.createLinearGradient(0, 0, 240, 0); g.addColorStop(0, getComputedStyle(document.documentElement).getPropertyValue('--a')); g.addColorStop(1, getComputedStyle(document.documentElement).getPropertyValue('--a'));
  x.strokeStyle = g; x.lineWidth = 3; x.stroke();
}
api.on('captured', (d) => {
  if (d.type === 'image') { ReelixFx.screenshot(); if (S.general.captureSound >= 0) ReelixSounds.playCapture(S.general.captureSound, S.general.soundVolume); }
  toast(`${d.type === 'image' ? 'Screenshot' : 'Video'} saved: ${d.file.split(/[\\/]/).pop()}`, 'ok');
  loadRecent();
});
api.on('toast', (t) => toast(t.text, t.kind === 'error' ? 'error' : 'info', 7000));
api.on('replay-state', (r) => { $('#replayLive').hidden = !r.on; });
api.on('theme', (m) => applyTheme(m));

// ---------- audio capture (system loopback + mic mixed) ----------
let audioRec = null, audioStreams = [];
async function startAudio() {
  try {
    const ctx = new AudioContext(), dest = ctx.createMediaStreamDestination();
    if (S.video.systemAudio) {
      const ds = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      ds.getVideoTracks().forEach((t) => t.stop());
      if (ds.getAudioTracks().length) ctx.createMediaStreamSource(new MediaStream(ds.getAudioTracks())).connect(dest);
      audioStreams.push(ds);
    }
    if (S.video.mic) {
      const ms = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true } });
      ctx.createMediaStreamSource(ms).connect(dest); audioStreams.push(ms);
    }
    audioRec = new MediaRecorder(dest.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 256000 });
    audioRec.ondataavailable = async (e) => { if (e.data.size) api.audioChunk(await e.data.arrayBuffer()); };
    audioRec.onstop = () => { setTimeout(() => api.audioClosed(), 150); audioStreams.forEach((s) => s.getTracks().forEach((t) => t.stop())); audioStreams = []; ctx.close(); audioRec = null; };
    audioRec.start(1000);
  } catch (e) { toast('Audio capture failed: ' + e.message, 'error'); api.audioClosed(); }
}
api.on('audio-stop', () => { if (audioRec && audioRec.state !== 'inactive') audioRec.stop(); else api.audioClosed(); });

// ---------- recent / gallery ----------
async function loadRecent() {
  recent = await api.recent();
  const strip = $('#strip');
  strip.innerHTML = recent.length ? '' : '<div class="empty">Nothing captured yet — hit the record button or press your screenshot hotkey.</div>';
  recent.slice(0, 12).forEach((f, i) => strip.append(thumbEl(f, i)));
  const g = $('#gallery'); g.innerHTML = '';
  const list = recent.filter((f) => galFilter === 'all' || f.type === galFilter);
  if (!list.length) g.innerHTML = '<div class="empty">No captures here yet.</div>';
  list.forEach((f, i) => g.append(thumbEl(f, i, true)));
}
function thumbEl(f, i, named) {
  const d = document.createElement('div'); d.className = 'thumb'; d.style.animationDelay = Math.min(i, 20) * 0.03 + 's';
  d.innerHTML = `${f.thumb ? `<img loading="lazy" src="${fileUrl(f.thumb)}">` : ''}<span class="t">${f.type === 'video' ? '▶ ' : ''}${f.ext}</span>${named ? `<div class="n">${f.name} · ${fmtBytes(f.size)}</div>` : ''}`;
  d.onclick = () => openViewer(f);
  return d;
}
$$('#galFilter button').forEach((b) => (b.onclick = () => { galFilter = b.dataset.v; $$('#galFilter button').forEach((x) => x.classList.toggle('on', x === b)); loadRecent(); }));

// viewer
function closeModals() { $$('.modal').forEach((m) => (m.hidden = true)); const v = $('#vMedia video'); if (v) v.pause(); }
$$('[data-close]').forEach((b) => (b.onclick = closeModals));
$$('.modal').forEach((m) => m.addEventListener('mousedown', (e) => { if (e.target === m) closeModals(); }));
function openViewer(f) {
  $('#viewer').hidden = false; $('#vTitle').textContent = f.name; $('#trimBox').hidden = true;
  const media = $('#vMedia'), previewable = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'].includes(f.ext);
  media.innerHTML = f.type === 'video' ? `<video src="${fileUrl(f.file)}" controls autoplay></video>` : `<img src="${fileUrl(previewable ? f.file : f.thumb || f.file)}">`;
  const acts = [['Open', () => api.openPath(f.file)], ['Show in folder', () => api.showInFolder(f.file)]];
  if (f.type === 'image' && ['png', 'jpg', 'jpeg'].includes(f.ext)) acts.push(['Copy', async () => toast((await api.copyImage(f.file)) ? 'Copied to clipboard' : 'Copy failed', 'ok')]);
  if (f.type === 'image' && previewable) acts.push(['✎ Annotate', () => openEditor(f)]);
  if (f.type === 'video') {
    acts.push(['✂ Trim', () => setupTrim(f)]);
    acts.push(['GIF', async () => { toast('Making GIF…'); const v = $('#vMedia video'); const r = await api.gif(f.file, { start: v ? v.currentTime : 0, duration: 10 }); if (r && r.error) toast(r.error, 'error'); }]);
  }
  acts.push(['Delete', async () => { await api.trash(f.file); closeModals(); toast('Moved to Recycle Bin'); loadRecent(); }]);
  $('#vActions').innerHTML = '';
  acts.forEach(([t, fn]) => { const b = document.createElement('button'); b.className = 'btn ' + (t.includes('Delete') ? 'ghost danger' : 'ghost'); b.textContent = t; b.onclick = fn; $('#vActions').append(b); });
}
function setupTrim(f) {
  const v = $('#vMedia video'); if (!v) return;
  const box = $('#trimBox'), a = $('#trimA'), b = $('#trimB');
  box.hidden = false; a.value = 0; b.value = 1000;
  const upd = () => {
    if (+a.value > +b.value - 5) a.value = +b.value - 5;
    const d = v.duration || 0, s = (a.value / 1000) * d, e = (b.value / 1000) * d;
    Object.assign($('#trimSel').style, { left: a.value / 10 + '%', width: (b.value - a.value) / 10 + '%' });
    $('#trimInfo').textContent = `${s.toFixed(1)} s → ${e.toFixed(1)} s  (${(e - s).toFixed(1)} s)`;
    return [s, e];
  };
  a.oninput = () => { const [s] = upd(); v.currentTime = s; }; b.oninput = () => { const [, e] = upd(); v.currentTime = e; };
  if (v.readyState < 1) v.onloadedmetadata = upd; else upd();
  const btn = [...$('#vActions').children].find((x) => x.textContent.includes('Trim'));
  btn.textContent = '✓ Save trimmed copy'; btn.classList.remove('ghost');
  btn.onclick = async () => { const [s, e] = upd(); toast('Trimming…'); const r = await api.trim(f.file, s, e); if (r && r.error) toast(r.error, 'error'); else closeModals(); };
}

// ---------- annotation editor ----------
const ED = { tool: 'pen', ops: [], img: null, file: null, drawing: null, crop: null };
function openEditor(f) {
  closeModals(); $('#editor').hidden = false; ED.file = f.file; ED.ops = []; ED.crop = null;
  const img = new Image(); img.onload = () => { ED.img = img; const c = $('#edCanvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; edRender(); }; img.src = fileUrl(f.file);
}
$$('#edTools [data-t]').forEach((b) => (b.onclick = () => { ED.tool = b.dataset.t; $$('#edTools [data-t]').forEach((x) => x.classList.toggle('on', x === b)); }));
$('#edUndo').onclick = () => { ED.ops.pop(); edRender(); };
function edPos(e) { const c = $('#edCanvas'), r = c.getBoundingClientRect(); return { x: (e.clientX - r.left) * c.width / r.width, y: (e.clientY - r.top) * c.height / r.height }; }
function drawOp(x, o, src) {
  x.save(); x.strokeStyle = x.fillStyle = o.color; x.lineWidth = o.size; x.lineCap = x.lineJoin = 'round';
  const [a, b] = [o.pts[0], o.pts.at(-1)];
  if (o.t === 'pen' || o.t === 'hl') { if (o.t === 'hl') { x.globalAlpha = 0.35; x.lineWidth = o.size * 4; x.lineCap = 'butt'; } x.beginPath(); o.pts.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y))); x.stroke(); }
  else if (o.t === 'rect') x.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
  else if (o.t === 'ellipse') { x.beginPath(); x.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, 6.29); x.stroke(); }
  else if (o.t === 'arrow') {
    const ang = Math.atan2(b.y - a.y, b.x - a.x), h = o.size * 4;
    x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); x.stroke();
    x.beginPath(); x.moveTo(b.x, b.y); x.lineTo(b.x - h * Math.cos(ang - 0.45), b.y - h * Math.sin(ang - 0.45)); x.lineTo(b.x - h * Math.cos(ang + 0.45), b.y - h * Math.sin(ang + 0.45)); x.closePath(); x.fill();
  } else if (o.t === 'text') { x.font = `600 ${o.size * 7}px "Segoe UI",sans-serif`; x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 4; x.fillText(o.text, a.x, a.y); }
  else if (o.t === 'blur') {
    const rx = Math.min(a.x, b.x), ry = Math.min(a.y, b.y), rw = Math.abs(b.x - a.x), rh = Math.abs(b.y - a.y), px = Math.max(6, Math.round(Math.min(rw, rh) / 12));
    if (rw > 2 && rh > 2) { const t = document.createElement('canvas'); t.width = Math.max(1, rw / px); t.height = Math.max(1, rh / px);
      t.getContext('2d').drawImage(src, rx, ry, rw, rh, 0, 0, t.width, t.height); x.imageSmoothingEnabled = false; x.drawImage(t, 0, 0, t.width, t.height, rx, ry, rw, rh); }
  } else if (o.t === 'crop') { x.setLineDash([12, 8]); x.strokeStyle = '#fff'; x.lineWidth = 3; x.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y); }
  x.restore();
}
function edRender(preview) {
  const c = $('#edCanvas'), x = c.getContext('2d'); if (!ED.img) return;
  x.drawImage(ED.img, 0, 0);
  for (const o of ED.ops) drawOp(x, o, c);
  if (preview) drawOp(x, preview, c);
}
const edC = $('#edCanvas');
edC.addEventListener('mousedown', (e) => {
  const p = edPos(e), color = $('#edColor').value, size = +$('#edSize').value * Math.max(1, edC.width / 1600);
  if (ED.tool === 'text') return; // handled by the inline text box below
  ED.drawing = { t: ED.tool, pts: [p], color, size };
});
edC.addEventListener('mousemove', (e) => { if (!ED.drawing) return; ED.drawing.pts.push(edPos(e)); edRender(ED.drawing); });
addEventListener('mouseup', () => {
  if (!ED.drawing) return; const o = ED.drawing; ED.drawing = null;
  if (o.t === 'crop') { const [a, b] = [o.pts[0], o.pts.at(-1)]; ED.crop = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }; ED.ops = ED.ops.filter((x) => x.t !== 'crop'); }
  ED.ops.push(o); edRender();
});
edC.addEventListener('mousedown', (e) => {
  if (ED.tool !== 'text') return;
  const p = edPos(e), r = edC.getBoundingClientRect(), inp = document.createElement('input');
  Object.assign(inp.style, { position: 'fixed', left: e.clientX + 'px', top: e.clientY - 18 + 'px', zIndex: 99, minWidth: '200px' });
  inp.placeholder = 'Type, then Enter'; document.body.append(inp); setTimeout(() => inp.focus(), 0);
  const commit = () => { if (inp.value) { ED.ops.push({ t: 'text', pts: [p], color: $('#edColor').value, size: +$('#edSize').value * Math.max(1, edC.width / 1600), text: inp.value }); edRender(); } inp.remove(); };
  inp.onkeydown = (k) => { if (k.key === 'Enter') commit(); if (k.key === 'Escape') inp.remove(); }; inp.onblur = commit; void r;
}, true);
$('#edSave').onclick = async () => {
  ED.ops = ED.ops.filter((o) => o.t !== 'crop'); edRender();
  let c = edC;
  if (ED.crop && ED.crop.w > 4) { c = document.createElement('canvas'); c.width = ED.crop.w; c.height = ED.crop.h; c.getContext('2d').drawImage(edC, ED.crop.x, ED.crop.y, ED.crop.w, ED.crop.h, 0, 0, ED.crop.w, ED.crop.h); }
  await api.saveEdited(ED.file, c.toDataURL('image/png')); closeModals();
};

// ---------- storage ----------
async function loadDisk() {
  const d = await api.disk();
  const paint = (k, bar, txt) => { const v = d[k]; if (!v) return; const used = 1 - v.free / v.total; $(bar).style.width = used * 100 + '%'; $(txt).textContent = `${fmtBytes(v.free)} free of ${fmtBytes(v.total)}`; };
  paint('video', '#vBar', '#vFree'); paint('image', '#iBar', '#iFree');
  if (d.video) {
    $('#stDisk').textContent = fmtBytes(d.video.free); $('#diskBar').style.width = (1 - d.video.free / d.video.total) * 100 + '%';
    const mins = d.video.free / (S.video.bitrate * 1e6 / 8) / 60;
    $('#stDisk2').textContent = `≈ ${mins > 600 ? Math.round(mins / 60) + ' hours' : Math.round(mins) + ' min'} of recording at ${S.video.bitrate} Mbps`;
  }
}
$$('[data-pick]').forEach((b) => (b.onclick = async () => { const k = b.dataset.pick; const p = await api.pickFolder(S.storage[k]); if (p) { S.storage[k] = p; save(); loadDisk(); loadRecent(); } }));
$$('[data-open]').forEach((b) => (b.onclick = () => api.openPath(S.storage[b.dataset.open])));
$('#resetBtn').onclick = async () => { S = await api.resetSettings(); bindAll(); buildAll(); toast('Settings reset', 'ok'); };

// ---------- updates ----------
$('#updCheck').onclick = () => api.updateCheck();
$('#updDl').onclick = () => api.updateDownload();
$('#updInstall').onclick = () => api.updateInstall();
api.on('update', (u) => {
  const orb = $('#updOrb'); orb.classList.toggle('spin', u.state === 'checking' || u.state === 'downloading');
  $('#updDl').hidden = u.state !== 'available'; $('#updInstall').hidden = u.state !== 'ready'; $('#updProg').hidden = u.state !== 'downloading';
  $('#updBadge').hidden = !(u.state === 'available' || u.state === 'ready');
  if (u.state === 'checking') { $('#updTitle').textContent = 'Checking for updates…'; $('#updStats').textContent = ''; }
  if (u.state === 'none') { $('#updTitle').textContent = `You're up to date (v${u.version})`; }
  if (u.state === 'available') {
    $('#updTitle').textContent = `Version ${u.version} is available`;
    const notes = Array.isArray(u.notes) ? u.notes.map((n) => n.note).join('<hr>') : (u.notes || '');
    $('#updNotes').hidden = !notes; $('#updNotes').innerHTML = String(notes).replace(/<script/gi, '');
    toast(`Update ${u.version} available — open Updates to install`, 'info');
  }
  if (u.state === 'downloading') {
    $('#updTitle').textContent = 'Downloading delta update…'; $('#updBar').style.width = u.percent.toFixed(1) + '%';
    $('#updStats').textContent = `${u.percent.toFixed(0)}% · ${fmtBytes(u.transferred)} of ${fmtBytes(u.total)} · ${fmtBytes(u.speed)}/s`;
  }
  if (u.state === 'ready') { $('#updTitle').textContent = `Version ${u.version} is ready`; $('#updStats').textContent = 'Only changed blocks were downloaded. Restart to finish.'; }
  if (u.state === 'error') { $('#updTitle').textContent = 'Update check failed'; $('#updStats').textContent = u.message; }
});

// ---------- activation ----------
function showLicense(st) {
  const on = st && st.active;
  $('#activate').hidden = !!on;
  $('#licBadge').textContent = on ? 'Activated' : 'Not activated'; $('#licBadge').classList.toggle('off', !on);
  $('#licInfo').textContent = on ? `Key ending in …${st.hint} · activated ${new Date(st.date).toLocaleDateString()}` : 'Enter an installation key to use Reelix Pro.';
  $('#deactBtn').hidden = !on;
  if (!on) setTimeout(() => $('#actKey').focus(), 200);
}
$('#actKey').addEventListener('input', (e) => {
  const el = e.target; let raw = el.value.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (raw.startsWith('RLX')) raw = raw.slice(3);
  raw = raw.slice(0, 20);
  el.value = raw ? 'RLX-' + raw.match(/.{1,5}/g).join('-') : '';
  $('#actField').classList.remove('bad', 'good'); $('#actMsg').textContent = ''; $('#actMsg').className = 'act-msg';
});
$('#actKey').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#actBtn').click(); });
$('#actBtn').onclick = async () => {
  const key = $('#actKey').value.trim(), msg = $('#actMsg'), field = $('#actField');
  if (!key) return;
  $('#actBtn').disabled = true; msg.className = 'act-msg'; msg.textContent = 'Checking…';
  const r = await api.activate(key);
  $('#actBtn').disabled = false;
  if (r.ok) {
    field.classList.add('good'); msg.className = 'act-msg ok'; msg.textContent = 'Activated, welcome to Reelix Pro!';  $('#activate').classList.add('done');
    setTimeout(() => { $('#activate').classList.remove('done'); showLicense(r.status); }, 800);
    return;
  }
  field.classList.remove('bad'); void field.offsetWidth; field.classList.add('bad'); msg.className = 'act-msg err';
  msg.textContent = r.reason === 'format' ? 'That doesn\'t look like a full key. It should be RLX- followed by 20 characters.'
    : r.reason === 'typo' ? 'One of the characters looks mistyped. Please check the key again.'
    : r.reason === 'update' ? `This key needs Reelix Pro ${r.version}. Downloading the update now…`
    : 'This key isn\'t valid. Please check it, or contact the seller.';
  if (r.reason === 'update') { actUpdating = true; api.updateDownload(); }
};
let actUpdating = false;
api.on('update', (u) => {
  if (!actUpdating) return;
  const msg = $('#actMsg'); msg.className = 'act-msg';
  if (u.state === 'downloading') msg.textContent = `Downloading update… ${u.percent.toFixed(0)}%`;
  if (u.state === 'ready') { msg.className = 'act-msg ok'; msg.textContent = 'Update ready. Restarting, then enter your key again.'; setTimeout(() => api.updateInstall(), 1800); }
  if (u.state === 'error') { msg.className = 'act-msg err'; msg.textContent = 'Update failed: ' + u.message; actUpdating = false; }
});
$('#deactBtn').onclick = async () => { showLicense(await api.deactivate()); toast('Reelix Pro was deactivated on this PC'); };
api.on('need-activation', () => { showLicense({ active: false }); toast('Activate Reelix Pro to start capturing', 'info'); });

// ---------- boot ----------
function buildSounds() {
  const fill = (sel, names) => { sel.innerHTML = '<option value="-1">Off</option>' + names.map((n, i) => `<option value="${i}">${i + 1}. ${n}</option>`).join(''); };
  fill($('#capSoundSel'), ReelixSounds.capture); fill($('#recSoundSel'), ReelixSounds.record);
  $('#capSoundSel').value = S.general.captureSound; $('#recSoundSel').value = S.general.recordSound;
  $('#capSoundTry').onclick = () => { const i = +$('#capSoundSel').value; if (i >= 0) ReelixSounds.playCapture(i, S.general.soundVolume); ReelixFx.screenshot(); };
  $('#recSoundTry').onclick = () => { const i = +$('#recSoundSel').value; if (i >= 0) { ReelixSounds.playRecord(i, true, S.general.soundVolume); setTimeout(() => ReelixSounds.playRecord(i, false, S.general.soundVolume), 900); } };
  ['#capSoundSel', '#recSoundSel'].forEach((id) => $(id).addEventListener('change', () => (id === '#capSoundSel' ? $('#capSoundTry') : $('#recSoundTry')).click()));
}
function buildAll() {
  buildSounds();
  buildResTiles(); buildFmtTiles(); buildDisplays(); looks();
  segPaint.wm = seg('#wmType', 'watermark.type', wmPreview);
  seg('#targetSeg', 'video.target', () => { if (S.video.target === 'window') loadWindows(); });
  seg('#themeSeg', 'general.themeMode', async () => applyTheme(await api.theme()));
  posGrid('#posGrid', 'watermark.position'); posGrid('#posGrid2', 'watermark.textPosition'); posGrid('#camPos', 'webcam.position', true);
  refresh();
}
(async function boot() {
  INIT = await api.init(); S = INIT.settings; ENC = INIT.encoders || {};
  applyTheme(await api.theme());
  $('#ver').textContent = 'v' + INIT.version; $('#curVer').textContent = INIT.version;
  bindAll(); buildAll(); go('home'); showLicense(INIT.license);
  $('#accelSel').addEventListener('change', buildEncoders);
  $$('[data-bind="video.codec"],[data-bind="video.display"]').forEach((el) => el.addEventListener('change', () => { buildEncoders(); buildResTiles(); }));
  $$('[data-bind="image.format"]').forEach(() => buildFmtTiles());
  api.on('encoders', (d) => { ENC = d; buildEncoders(); });
  api.on('win-state', () => {});
  const rs = await api.replayStatus(); $('#replayLive').hidden = !rs.on;
  setInterval(() => { if (S.watermark.timestamp) wmPreview(); }, 1000);
})();
