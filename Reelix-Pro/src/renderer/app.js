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
    if (window.__reelixLiveSettingsChanged) window.__reelixLiveSettingsChanged();
    if (r && r.hotkeyConflicts && r.hotkeyConflicts.length) hotkeyConflicts(r.hotkeyConflicts);
    if (window.__reelixMarkHotkeys) window.__reelixMarkHotkeys();
  }, 220);
  refresh();
}

// ---------- toasts, sounds, flash ----------
function toast(text, kind = 'info', ms = 4200, fromMain) {
  if (kind === 'error' && !fromMain) { try { api.reportError(REC === 'recording' || REC === 'paused' ? 'recording' : 'app', text); } catch (_) {} }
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

// ---------- animated background: renderer/backgrounds.js (style picked under Settings → Appearance) ----------

// ---------- theme / accent ----------
function applyTheme(mode) {
  document.documentElement.classList.toggle('light', mode === 'light');
  ReelixLook.apply(S.general.look || 'deep-blue');
}

// ---------- navigation ----------
// Video and Screenshots live on the Capture page now; old links to them switch the Capture mode instead.
function setCapMode(m) {
  m = m === 'image' || m === 'audio' ? m : 'video';
  S.general.captureMode = m;
  const home = $('section[data-page="home"]'); for (const k of ['video', 'image', 'audio']) home.classList.toggle('cm-' + k, m === k);
  $$('#capMode button').forEach((b) => b.classList.toggle('on', b.dataset.v === m));
  document.dispatchEvent(new CustomEvent('reelix-capmode', { detail: m }));
  if (m === 'video') { loadWindows(); loadCams(); }
}
function go(page) {
  let scrollTo = null;
  if (page === 'video' || page === 'recSettings') { setCapMode('video'); save(); scrollTo = page === 'recSettings' ? '#recSettings' : null; page = 'home'; }
  else if (page === 'image') { setCapMode('image'); save(); page = 'home'; }
  $$('.nav').forEach((n) => n.classList.toggle('active', n.dataset.page === page));
  $$('.page').forEach((p) => p.classList.toggle('active', p.dataset.page === page));
  const a = $(`.nav[data-page="${page}"]`); $('#navInd').style.transform = `translateY(${a.offsetTop - 14}px)`;
  if (page === 'gallery' || page === 'home') loadRecent();
  if (page === 'storage' || page === 'home') loadDisk();
  if (page === 'home' && (S.general.captureMode || 'video') === 'video') { loadWindows(); loadCams(); }
  if (page === 'home') document.dispatchEvent(new CustomEvent('reelix-capmode', { detail: S.general.captureMode || 'video' }));
  if (scrollTo) setTimeout(() => { const t = $(scrollTo); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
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
  $('#monDisplay').innerHTML = $('#displaySel').innerHTML; $('#monDisplay').value = String((S.live.monitor && S.live.monitor.display) || 0);
}
async function loadWindows() {
  const list = await api.listWindows();
  const cur = S.video.windowTitle;
  if (cur && !list.includes(cur)) list.unshift(cur);
  $('#windowSel').innerHTML = '<option value="">— choose a window —</option>' + list.map((n) => `<option>${n.replace(/</g, '&lt;')}</option>`).join('');
  $('#windowSel').value = cur || '';
}
let camsLoaded = false, camList = [], micList = [];
const escH = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function loadCams() {
  if (camsLoaded) return; camsLoaded = true;
  const cams = await api.listWebcams(); camList = cams;
  $('#camSel').innerHTML = (cams.length ? cams.map((c) => `<option>${escH(c)}</option>`).join('') : '<option value="">No webcam found</option>') + '<option value="@phone">Phone camera (over Wi-Fi)</option>';
  if (!S.webcam.device && cams[0]) { S.webcam.device = cams[0]; save(); }
  $('#camSel').value = S.webcam.device;
  try { const st = await navigator.mediaDevices.getUserMedia({ audio: true }); st.getTracks().forEach((t) => t.stop()); } catch (_) {}
  micList = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications');
  $('#micSel').innerHTML = '<option value="">Default microphone</option>' + micList.filter((d) => d.deviceId !== 'default').map((d, i) => `<option value="${escH(d.deviceId)}">${escH(d.label || 'Microphone ' + (i + 1))}</option>`).join('');
  $('#micSel').value = S.video.micDevice || '';
  paintExtraCams(); paintExtraMics();
}
// ---- optional extra cameras / microphones for normal recordings ----
function paintExtraCams() {
  const box = $('#extraCams'); if (!box) return; const list = S.webcam.extra || (S.webcam.extra = []);
  box.innerHTML = list.length ? '' : '<div class="s">Only the camera above is used.</div>';
  list.forEach((c, i) => {
    const r = document.createElement('div'); r.className = 'extra-row';
    r.innerHTML = `<label class="field wide">Camera ${i + 2}<select data-x="device">${camList.map((d) => `<option>${escH(d)}</option>`).join('')}<option value="@phone">Phone camera (over Wi-Fi)</option></select></label>
      <label class="field">Corner<select data-x="position"><option value="tl">Top left</option><option value="tr">Top right</option><option value="bl">Bottom left</option><option value="br">Bottom right</option></select></label>
      <label class="field">Shape<select data-x="shape"><option value="rounded">Rectangle</option><option value="circle">Circle</option></select></label>
      <label class="field">Size<input type="range" class="slider" min="8" max="45" data-x="size" value="${c.size || 18}"></label>
      <label class="tg"><input type="checkbox" data-x="mirror" ${c.mirror ? 'checked' : ''}><i></i>Mirror</label>
      <label class="tg"><input type="checkbox" data-x="enabled" ${c.enabled !== false ? 'checked' : ''}><i></i>On</label>
      <button class="btn ghost small" data-x="del">Remove</button>`;
    $$('select', r).forEach((el) => (el.value = c[el.dataset.x] || ''));
    $$('[data-x]', r).forEach((el) => {
      if (el.dataset.x === 'del') { el.onclick = () => { list.splice(i, 1); save(); paintExtraCams(); }; return; }
      paintSlider(el);
      el.addEventListener(el.type === 'range' ? 'input' : 'change', () => { c[el.dataset.x] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value; paintSlider(el); save(); });
    });
    box.append(r);
  });
  if (list.length && list.some((c) => c.device === S.webcam.device)) box.insertAdjacentHTML('beforeend', '<p class="hint">A camera can only be used once; duplicates are skipped.</p>');
}
$('#addCam').onclick = () => {
  const list = S.webcam.extra || (S.webcam.extra = []), used = new Set([S.webcam.device, ...list.map((c) => c.device)]);
  const free = camList.find((d) => !used.has(d));
  if (!free) { toast(camList.length ? 'All connected cameras are already in use.' : 'No camera found.', 'error'); return; }
  const corners = ['br', 'tr', 'tl', 'bl'].filter((p) => p !== S.webcam.position && !list.some((c) => c.position === p));
  list.push({ enabled: true, device: free, size: 18, position: corners[0] || 'tr', shape: 'rounded', mirror: false });
  if (!S.webcam.enabled) { S.webcam.enabled = true; bindAll(); }
  save(); paintExtraCams();
};
function paintExtraMics() {
  const box = $('#extraMics'); if (!box) return; const list = S.video.extraMics || (S.video.extraMics = []);
  box.innerHTML = list.length ? '' : '<div class="s">Only the main microphone is recorded.</div>';
  list.forEach((m, i) => {
    const r = document.createElement('div'); r.className = 'extra-row';
    r.innerHTML = `<label class="field wide">Microphone ${i + 2}<select data-x="deviceId">${micList.filter((d) => d.deviceId !== 'default').map((d, n) => `<option value="${escH(d.deviceId)}">${escH(d.label || 'Microphone ' + (n + 1))}</option>`).join('')}</select></label>
      <label class="field">Volume<input type="range" class="slider" min="0" max="2" step="0.05" data-x="vol" value="${m.vol ?? 1}"></label>
      <label class="tg"><input type="checkbox" data-x="enabled" ${m.enabled !== false ? 'checked' : ''}><i></i>On</label>
      <button class="btn ghost small" data-x="del">Remove</button>`;
    $$('select', r).forEach((el) => (el.value = m.deviceId || ''));
    $$('[data-x]', r).forEach((el) => {
      if (el.dataset.x === 'del') { el.onclick = () => { list.splice(i, 1); save(); paintExtraMics(); }; return; }
      paintSlider(el);
      el.addEventListener(el.type === 'range' ? 'input' : 'change', () => { m[el.dataset.x] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value; paintSlider(el); save(); });
    });
    box.append(r);
  });
}
$('#addMic').onclick = () => {
  const list = S.video.extraMics || (S.video.extraMics = []), used = new Set([S.video.micDevice, ...list.map((m) => m.deviceId)]);
  const free = micList.find((d) => d.deviceId !== 'default' && !used.has(d.deviceId));
  if (!free) { toast(micList.length ? 'All connected microphones are already in use.' : 'No microphone found.', 'error'); return; }
  list.push({ enabled: true, deviceId: free.deviceId, vol: 1 });
  if (!S.video.mic) { S.video.mic = true; bindAll(); }
  save(); paintExtraMics();
};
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
    S.video.systemAudio ? 'System audio' : null, S.video.mic ? ((S.video.extraMics || []).filter((m) => m.enabled !== false).length ? `${1 + S.video.extraMics.filter((m) => m.enabled !== false).length} mics` : 'Mic') : null, S.webcam.enabled ? ((S.webcam.extra || []).filter((c) => c.enabled !== false).length ? `${1 + S.webcam.extra.filter((c) => c.enabled !== false).length} webcams` : 'Webcam') : null,
    S.watermark.enabled ? 'Watermark' : null, S.replay.enabled ? `Replay ${S.replay.seconds}s` : null, `${S.image.format.toUpperCase()}`].filter(Boolean);
  $('#chips').innerHTML = chips.map((c, i) => `<span class="chip" style="animation-delay:${i * 0.03}s">${c}</span>`).join('');
  $('#hkRec').textContent = pretty(S.hotkeys.record); $('#hkShot').textContent = pretty(S.hotkeys.screenshot); $('#hkShot2').textContent = pretty(S.hotkeys.screenshot); $('#hkReplay').textContent = pretty(S.hotkeys.replay);
  $$('[data-hk]').forEach((b) => { if (!b.classList.contains('listening')) b.textContent = pretty(S.hotkeys[b.dataset.hk]) || 'Not set'; });
  $$('[data-pad]').forEach((b) => { if (!b.classList.contains('listening')) b.textContent = padName(S.gamepad[b.dataset.pad]); });
  $('#vDir').textContent = S.storage.videoDir; $('#iDir').textContent = S.storage.imageDir; $('#cDir').textContent = S.storage.cloudDir || 'Not set';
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
    el.style.transform = `translate(${tx},${ty})`; el.dataset.base = `translate(${tx},${ty})`;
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
  if (listening === b) return stopListening();          // click the same button again = cancel
  stopListening(); stopPadListen(); listening = b; b.classList.add('listening'); b.textContent = 'Press keys… (Esc or click to cancel)'; api.hotkeysSuspend(true);
}));
function stopListening() { if (!listening) return; listening.classList.remove('listening'); listening = null; api.hotkeysSuspend(false); refresh(); }
// cancel a hotkey being set by clicking anywhere else, or when the window loses focus
document.addEventListener('mousedown', (e) => {
  if (listening && !listening.contains(e.target)) stopListening();
  if (padListen && !padListen.contains(e.target)) stopPadListen();
}, true);
addEventListener('blur', () => { stopListening(); stopPadListen(); });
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
  if (padListen === b) return stopPadListen();          // click again = cancel
  stopListening(); stopPadListen();
  padListen = b; padMax = []; b.classList.add('listening'); b.textContent = 'Hold buttons on controller… (Esc or click to cancel)';
}));
function stopPadListen() { if (!padListen) return; padListen.classList.remove('listening'); padListen = null; padMax = []; refresh(); }
addEventListener('keydown', (e) => { if (padListen && e.code === 'Escape') { e.preventDefault(); stopPadListen(); } });
addEventListener('keydown', (e) => {
  if (e.key !== 'Delete' && e.key !== 'Backspace') return;
  const onGallery = $('#gallery') && $('#gallery').offsetParent !== null;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');
  const modalOpen = [...document.querySelectorAll('.modal')].some((m) => !m.hidden) || document.querySelector('.cmp-wrap, .slideshow, .pick-modal');
  if (onGallery && !typing && !modalOpen && LIB.sel.size) { e.preventDefault(); deleteFiles([...LIB.sel]); }
});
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
// In Screenshots mode the big button takes a screenshot: Reelix steps aside for 1.5 s, captures, and comes back 1.5 s later.
let SHOOTING = false;
const AUD = { on: false, saving: false };
const capMode = () => (REC !== 'idle' ? 'video' : AUD.on || S.general.captureMode === 'audio' ? 'audio' : S.general.captureMode === 'image' ? 'image' : 'video');
async function shotFromApp() {
  if (SHOOTING) return; SHOOTING = true; paintRecLabel();
  try { await api.shotFromApp(); } finally { SHOOTING = false; paintRecLabel(); }
}
function paintRecLabel() {
  const img = capMode() === 'image';
  $('section[data-page="home"]').classList.toggle('shot-btn', img);
  if (capMode() === 'audio') { $('section[data-page="home"]').classList.remove('shot-btn'); $('#recLabel').textContent = AUD.on ? 'Stop audio recording' : AUD.saving ? 'Saving…' : 'Start audio recording'; return; }
  if (img) $('#recLabel').textContent = SHOOTING ? 'Capturing…' : 'Capture screenshot';
  else $('#recLabel').textContent = REC === 'idle' ? 'Start recording' : REC === 'finishing' ? 'Saving…' : 'Stop recording';
}
document.addEventListener('reelix-capmode', paintRecLabel);
$('#recBtn').onclick = () => (capMode() === 'audio' ? audioToggle() : capMode() === 'image' ? shotFromApp() : REC === 'idle' ? api.recStart() : api.recStop());
$('#pauseBtn').onclick = () => api.recPause();
$('#btnRegionRec').onclick = () => api.recStart(true);
$('#btnFullRec').onclick = () => (REC === 'idle' ? api.recStart({ full: true }) : api.recStop());
$('#btnShot').onclick = () => shotFromApp();
$('#btnRegionShot').onclick = () => api.screenshot(true);
$('#saveReplayBtn').onclick = () => api.replaySave();
$$('#brPresets button').forEach((b) => (b.onclick = () => { S.video.bitrate = +b.dataset.br; $('#brSlider').value = S.video.bitrate; paintSlider($('#brSlider')); save(); }));

const fmtT = (ms) => { const s = Math.floor(ms / 1000); return [s / 3600, (s % 3600) / 60, s % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':'); };
let REC_WAS = false;
api.on('rec-state', (d) => {
  if (d.state === 'recording') REC_WAS = true;
  REC = d.state;
  document.body.classList.toggle('recording', d.state === 'recording' || d.state === 'paused');
  paintRecLabel();
  $('#pauseBtn').hidden = d.state === 'idle' || d.state === 'finishing';
  $('#tbStatus').textContent = d.state === 'recording' ? `● REC  ${d.info ? d.info.size + ' · ' + d.info.encoder : ''}` : d.state === 'finishing' ? 'Finalizing video…' : '';
  if (d.state === 'recording') { ReelixFx.record(); if (S.general.recordSound >= 0) ReelixSounds.playRecord(S.general.recordSound, true, S.general.soundVolume); if (d.audio) startAudio(d.gen, d); }
  if (d.state === 'idle') { if (REC_WAS && S.general.recordSound >= 0) ReelixSounds.playRecord(S.general.recordSound, false, S.general.soundVolume); $('#recTime').textContent = '00:00:00'; sparkData.length = 0; REC_WAS = false; refresh(); }
});
api.on('rec-tick', (s) => {
  $('#recTime').textContent = fmtT(s.elapsed);
  document.body.classList.toggle('paused', s.state === 'paused');
  $('#pauseBtn').textContent = s.state === 'paused' ? 'Resume' : 'Pause';
  audioRecs.forEach((r) => { if (s.state === 'paused' && r.state === 'recording') r.pause(); if (s.state === 'recording' && r.state === 'paused') r.resume(); });
  showPerf(s);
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
api.on('toast', (t) => toast(t.text, t.kind === 'error' ? 'error' : 'info', 7000, true));
api.on('replay-state', (r) => { $('#replayLive').hidden = !r.on; });
api.on('theme', (m) => applyTheme(m));

// ---------- audio capture (system loopback + mic mixed) ----------
let audioRecs = [], audioSrc = null, audioGen = 0;
async function openAudioSources(want) {
  const src = { sys: null, mic: null };
  if (want ? want.sys : S.video.systemAudio) {
    const ds = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    ds.getVideoTracks().forEach((t) => t.stop());
    if (ds.getAudioTracks().length) src.sys = new MediaStream(ds.getAudioTracks());
  }
  if (S.video.mic) {
    const opts = (id) => ({ audio: { deviceId: id ? { exact: id } : undefined, echoCancellation: false, noiseSuppression: !!S.video.micNoise, autoGainControl: false } });
    const main = await navigator.mediaDevices.getUserMedia(opts(S.video.micDevice)).catch(() => navigator.mediaDevices.getUserMedia(opts('')));
    const extras = [];
    for (const m of (S.video.extraMics || []).filter((x) => x.enabled !== false && x.deviceId && x.deviceId !== S.video.micDevice)) {
      try { extras.push({ st: await navigator.mediaDevices.getUserMedia(opts(m.deviceId)), vol: m.vol ?? 1 }); }
      catch (e) { toast('A microphone could not be opened and is skipped.', 'error'); }
    }
    if (!extras.length) src.mic = main;
    else {
      // mix every microphone into one track (it then goes through the same noise removal / levelling as the main mic)
      const ac = new AudioContext({ sampleRate: 48000 }), out = ac.createMediaStreamDestination();
      ac.createMediaStreamSource(main).connect(out);
      for (const x of extras) { const g = ac.createGain(); g.gain.value = x.vol; ac.createMediaStreamSource(x.st).connect(g).connect(out); }
      src.mic = out.stream; src._raw = [main, ...extras.map((x) => x.st)]; src._ac = ac;
    }
  }
  return src;
}
function recordSources(gen) {
  audioRecs = [];
  for (const kind of ['sys', 'mic']) {
    const st = audioSrc && audioSrc[kind]; if (!st) continue;
    const rec = new MediaRecorder(st, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 256000 });
    rec.ondataavailable = async (e) => { if (e.data.size) api.audioChunkKind(kind, gen, await e.data.arrayBuffer()); };
    rec.onstop = () => setTimeout(() => api.audioClosedKind(kind, gen), 150);
    rec.start(1000); audioRecs.push(rec);
  }
}
async function startAudio(gen, want) {
  try { audioSrc = await openAudioSources(want); audioGen = gen; recordSources(gen); }
  catch (e) { toast('Audio capture failed: ' + e.message, 'error'); ['sys', 'mic'].forEach((k) => api.audioClosedKind(k, gen)); }
}
function stopAudio(keepSources) {
  audioRecs.forEach((r) => { if (r.state !== 'inactive') r.stop(); });
  audioRecs = [];
  if (!keepSources && audioSrc) {
    for (const st of [audioSrc.sys, audioSrc.mic, ...(audioSrc._raw || [])]) if (st) st.getTracks().forEach((t) => t.stop());
    if (audioSrc._ac) audioSrc._ac.close().catch(() => {});
    audioSrc = null;
  }
}
api.on('audio-stop', () => { if (audioRecs.length) stopAudio(false); else ['sys', 'mic'].forEach((k) => api.audioClosedKind(k, audioGen)); });
api.on('audio-rotate', (d) => { stopAudio(true); audioGen = d.gen; recordSources(d.gen); });

// ---------- recent / gallery ----------
const LIB = window.ReelixLibrary;
async function loadRecent() {
  [recent] = await Promise.all([api.recent(), LIB.load()]);
  const strip = $('#strip');
  strip.innerHTML = recent.length ? '' : '<div class="empty">Nothing captured yet — hit the record button or press your screenshot hotkey.</div>';
  recent.slice(0, 12).forEach((f, i) => strip.append(thumbEl(f, i)));
  renderGallery();
}
function galItems() { return LIB.filter(recent, { type: galFilter, query: $('#galSearch').value, sort: $('#galSort').value, minRating: +($('#galRate') ? $('#galRate').value : 0), label: $('#galLabel') ? $('#galLabel').value : '' }); }
function renderGallery() {
  renderTree();
  const g = $('#gallery'); g.innerHTML = '';
  const list = galItems();
  const v = LIB.view;
  const smartName = { today: 'Today', week: 'Last 7 days', month: 'Last 30 days', videos: 'Videos only', images: 'Screenshots only', big: 'Large files', loose: 'Not in an album', untagged: 'Without tags' };
  $('#galTitle').textContent = v === 'all' ? `All captures · ${list.length}` : v === 'fav' ? `Favourites · ${list.length}` : v.startsWith('smart:') ? `${smartName[v.slice(6)] || ''} · ${list.length}` : v.startsWith('tag:') ? `#${v.slice(4)} · ${list.length}` : `${LIB.pathOf(v)} · ${list.length}`;
  if (!list.length) g.innerHTML = `<div class="empty">${$('#galSearch').value ? 'Nothing matches your search.' : 'No captures here yet.'}</div>`;
  // timeline view: grouped by day, with a month bar on the side to jump through time
  const dates = $('#galDates'), tl = !!window.__galTimeline && ['new', 'old'].includes($('#galSort').value);
  g.classList.toggle('timeline', tl); dates.hidden = !tl; dates.innerHTML = '';
  let lastDay = '', lastMonth = '';
  list.forEach((f, i) => {
    if (tl) {
      const d = new Date(f.mtime), day = d.toDateString(), month = d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      if (day !== lastDay) {
        lastDay = day;
        const h = document.createElement('div'); h.className = 'gal-day';
        const today = new Date().toDateString(), yest = new Date(Date.now() - 864e5).toDateString();
        h.textContent = day === today ? T('Today') : day === yest ? T('Yesterday') : d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        if (month !== lastMonth) {
          lastMonth = month; h.id = 'm-' + d.getFullYear() + '-' + d.getMonth();
          const b = document.createElement('button'); b.textContent = month; b.onclick = () => $('#' + h.id).scrollIntoView({ behavior: 'smooth', block: 'start' }); dates.append(b);
        }
        g.append(h);
      }
    }
    g.append(thumbEl(f, i, true));
  });
  renderSelBar();
}
function thumbEl(f, i, named) {
  const d = document.createElement('div'); d.className = 'thumb' + (named && LIB.sel.has(f.file) ? ' sel' : ''); d.style.animationDelay = Math.min(i, 20) * 0.03 + 's';
  d.draggable = !!named;
  const media = `${f.type === 'locked' ? '<div class="aud-thumb lock-thumb"><svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/></svg></div>' : f.thumb ? `<img loading="lazy" src="${fileUrl(f.thumb)}">` : f.type === 'audio' ? '<div class="aud-thumb"><svg viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></div>' : ''}<span class="t">${f.type === 'video' ? '▶ ' : f.type === 'audio' ? '♪ ' : ''}${f.ext}</span>`
    + (named ? `<button class="star ${LIB.isFav(f.file) ? 'on' : ''}" title="Favourite">★</button><span class="check" title="Select"></span>`
      + (LIB.labelOf(f.file) ? `<span class="lbl lbl-${LIB.labelOf(f.file)}"></span>` : '')
      + `<div class="rate${LIB.ratingOf(f.file) ? ' has' : ''}">${[1, 2, 3, 4, 5].map((n) => `<i data-r="${n}" class="${n <= LIB.ratingOf(f.file) ? 'on' : ''}">★</i>`).join('')}</div>` : '');
  d.innerHTML = `<div class="thumb-media">${media}</div>`
    + (named ? `<div class="n"><span class="n-in">${esc(f.name)} · ${fmtBytes(f.size)}</span></div>` : '');
  if (named) {
    d.querySelector('.star').onclick = (e) => { e.stopPropagation(); LIB.toggleFav([f.file]); renderGallery(); };
    d.querySelector('.check').onclick = (e) => { e.stopPropagation(); toggleSel(f, e.shiftKey); };
    $$('.rate i', d).forEach((s) => (s.onclick = (e) => { e.stopPropagation(); const n = +s.dataset.r; LIB.setRating([f.file], LIB.ratingOf(f.file) === n ? 0 : n); renderGallery(); }));
    if (f.type === 'video') hoverScrub(d.querySelector('.thumb-media'), f);
    d.ondragstart = (e) => { if (!LIB.sel.has(f.file)) { LIB.sel.clear(); LIB.sel.add(f.file); } e.dataTransfer.setData('text/reelix', JSON.stringify([...LIB.sel])); };
    requestAnimationFrame(() => {
      const n = d.querySelector('.n'), nin = d.querySelector('.n-in');
      if (!n || !nin) return;
      const over = nin.scrollWidth - n.clientWidth;
      if (over > 2) { n.classList.add('marq'); n.style.setProperty('--marq', over + 'px'); n.style.setProperty('--marqT', Math.max(5, over / 24) + 's'); }
    });
  }
  d.onclick = (e) => { if (named && (e.ctrlKey || e.shiftKey)) toggleSel(f, e.shiftKey); else openViewer(f); };
  return d;
}
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function toggleSel(f, range) {
  const list = galItems();
  if (range && LIB.lastClicked) {
    const a = list.findIndex((x) => x.file === LIB.lastClicked), b = list.findIndex((x) => x.file === f.file);
    if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) LIB.sel.add(list[i].file);
  } else if (LIB.sel.has(f.file)) LIB.sel.delete(f.file); else LIB.sel.add(f.file);
  LIB.lastClicked = f.file; renderGallery();
}
function renderSelBar() {
  let bar = $('#selBar');
  if (!bar) { bar = document.createElement('div'); bar.id = 'selBar'; bar.className = 'sel-bar'; const ref = $('#moments') || $('.gal-body') || $('#gallery'); ref.parentNode.insertBefore(bar, ref); }
  const n = LIB.sel.size, inAlbum = !['all', 'fav'].includes(LIB.view) && !/^(smart|tag):/.test(LIB.view), inTag = LIB.view.startsWith('tag:');
  bar.innerHTML = `<button class="btn ghost small" data-s="mode">${n ? `${n} selected` : 'Select'}</button><button class="btn ghost small" data-s="all">Select all</button>`
    + (n ? `<button class="btn ghost small" data-s="none">Clear</button><button class="btn ghost small" data-s="fav">★ Favourite</button><button class="btn ghost small" data-s="move">Move to album…</button><button class="btn ghost small" data-s="copy">Copy to album…</button><button class="btn ghost small" data-s="tag"># Tag…</button>` + (inTag ? `<button class="btn ghost small" data-s="untag">Remove this tag</button>` : '')
      + (inAlbum ? `<button class="btn ghost small" data-s="out">Remove from this album</button>` : '')
      + ([...LIB.sel].filter((f) => /\.(mp4|mkv|mov|webm|avi)$/i.test(f)).length >= 2 ? `<button class="btn ghost small" data-s="join">Join into one video…</button>` : '')
      + ([...LIB.sel].some((f) => /\.(png|jpe?g)$/i.test(f)) ? `<button class="btn ghost small" data-s="pdf">Make a PDF guide…</button>` : '')
      + ([...LIB.sel].filter((f) => /\.(png|jpe?g|webp|bmp)$/i.test(f)).length === 2 ? `<button class="btn ghost small" data-s="ba">Before / after</button>` : '')
      + ([...LIB.sel].filter((f) => /\.(png|jpe?g|webp|bmp)$/i.test(f)).length >= 2 ? `<button class="btn ghost small" data-s="combine">Combine…</button>` : '')
      + `<button class="btn ghost small" data-s="rate">★ Rate…</button><button class="btn ghost small" data-s="label">● Colour…</button><button class="btn ghost small" data-s="convert">Convert…</button><button class="btn ghost small" data-s="resize">Resize…</button><button class="btn ghost small" data-s="rename">Rename…</button><button class="btn ghost small" data-s="zip">Save as ZIP…</button>`
      + (n === 2 ? `<button class="btn ghost small" data-s="compare">Compare</button>` : '')
      + `<button class="btn ghost small danger" data-s="del">Delete…</button>` : '');
  $$('button', bar).forEach((b) => (b.onclick = () => selAction(b.dataset.s)));
  const del = $('#galDelete');
  if (del) { del.hidden = !n; del.textContent = n ? `${T('Delete')} (${n})` : T('Delete'); }
}
async function selAction(a) {
  const files = [...LIB.sel];
  if (a === 'mode') { if (!files.length) toast('Click the small circle on a capture, or Ctrl/Shift+click, to select', 'info'); return; }
  if (a === 'all') { galItems().forEach((f) => LIB.sel.add(f.file)); return renderGallery(); }
  if (a === 'none') { LIB.sel.clear(); return renderGallery(); }
  if (a === 'fav') { LIB.toggleFav(files, true); toast(`${files.length} added to Favourites`, 'ok'); return renderGallery(); }
  if (a === 'move' || a === 'copy') return pickAlbum(files, a);
  if (a === 'out') { LIB.removeFrom(LIB.view, files); LIB.sel.clear(); toast(`Removed ${files.length} from the album (the files are kept)`, 'ok'); return renderGallery(); }
  if (a === 'pdf') { if (window.__reelixPdfGuide) window.__reelixPdfGuide(files); return; }
  if (a === 'ba' || a === 'combine') {
    // oldest first, so "before" is the earlier screenshot
    const imgs = (recent || []).filter((f) => LIB.sel.has(f.file) && /\.(png|jpe?g|webp|bmp)$/i.test(f.file)).sort((x, y) => x.mtime - y.mtime).map((f) => f.file);
    if (imgs.length < 2) return;
    try {
      let d, name;
      if (a === 'ba') { d = await window.ReelixCompose.beforeAfter(fileUrl(imgs[0]), fileUrl(imgs[1]), [window.i18n ? window.i18n.t('Before') : 'Before', window.i18n ? window.i18n.t('After') : 'After']); name = 'Before and after'; }
      else {
        const lay = await pickOne('How should they be placed?', [['row', 'Side by side'], ['column', 'On top of each other'], ['grid', 'Grid']]); if (!lay) return;
        d = await window.ReelixCompose.combine(imgs.map(fileUrl), lay); name = 'Combined screenshots';
      }
      const r = await api.savePng(d, `${name} ${new Date().toISOString().slice(0, 10)}`); if (r && r.error) return toast(r.error, 'error');
      toast(a === 'ba' ? 'Saved the before / after picture' : 'Saved the combined picture', 'ok'); loadRecent();
    } catch (e) { toast(e.message, 'error'); }
    return;
  }
  if (a === 'join') {   // opens the video editor with the selected videos as parts, oldest first; reorder there
    const vids = (recent || []).filter((f) => LIB.sel.has(f.file) && /\.(mp4|mkv|mov|webm|avi)$/i.test(f.file)).sort((x, y) => x.mtime - y.mtime).map((f) => f.file);
    const list = vids.length >= 2 ? vids : files.filter((f) => /\.(mp4|mkv|mov|webm|avi)$/i.test(f));
    if (window.__reelixOpenEditor) window.__reelixOpenEditor(list);
    return;
  }
  if (a === 'del') return deleteFiles(files);
  if (['rate', 'label', 'convert', 'resize', 'rename', 'zip', 'compare'].includes(a)) return batchAction(a, files);
  if (a === 'tag') return tagFiles(files);
  if (a === 'untag') { LIB.removeTag(files, LIB.view.slice(4)); LIB.sel.clear(); return renderGallery(); }
}
async function tagFiles(files) {
  const have = LIB.allTags().map(([t]) => t);
  const t = await ask({ title: files.length === 1 ? 'Add a tag' : `Tag ${files.length} captures`, text: have.length ? `Type a new tag or one you already use: ${have.slice(0, 12).join(', ')}` : 'For example: client, tutorial, bug report', input: '', ok: 'Add tag' });
  if (!t || typeof t !== 'string') return;
  LIB.addTag(files, t); toast(`Tagged ${files.length === 1 ? '1 capture' : files.length + ' captures'} #${t.trim().replace(/^#/, '')}`, 'ok'); renderGallery();
}
async function deleteFiles(files) {
  const n = files.length;
  if (!(await ask({ title: `Delete ${n === 1 ? 'this capture' : `${n} captures`}?`, text: `Are you sure? ${n === 1 ? 'It' : 'They'} will be moved to the Recycle Bin.`, ok: 'Delete', danger: true }))) return false;
  const r = await api.deleteFiles(files);
  let gone = r.trashed;
  if (r.failed.length) {
    const m = r.failed.length;
    if (await ask({ title: 'The Recycle Bin can’t take these', text: `${m === 1 ? 'This file' : `${m} files`} can’t go to the Recycle Bin (it may be full, turned off, or the drive doesn’t have one). ${m === 1 ? 'It' : 'They'} will be permanently deleted instead and can’t be restored. Delete permanently?`, ok: 'Delete permanently', danger: true })) {
      const p = await api.deletePermanent(r.failed); gone = gone.concat(p.done);
    }
  }
  LIB.filesGone(gone); gone.forEach((f) => LIB.sel.delete(f));
  toast(`${gone.length} deleted${r.trashed.length ? ' (in the Recycle Bin)' : ''}`, 'ok');
  await loadRecent();
  return gone.length > 0;
}
function renderTree() {
  const box = $('#albumTree'); box.innerHTML = '';
  $$('.gal-side > .gal-node, #smartTree .gal-node').forEach((b) => b.classList.toggle('on', b.dataset.view === LIB.view));
  const tt = $('#tagTree'); tt.innerHTML = '';
  const tags = LIB.allTags(recent);
  if (!tags.length) tt.innerHTML = `<div class="s gal-empty">Select captures and choose “# Tag…”</div>`;
  for (const [t, n] of tags) { const b = document.createElement('button'); b.className = 'gal-node' + (LIB.view === 'tag:' + t ? ' on' : ''); b.innerHTML = `#${esc(t)} <em>${n}</em>`; b.onclick = () => { LIB.view = 'tag:' + t; renderGallery(); }; tt.append(b); }
  const add = (parent, depth) => LIB.children(parent).forEach((a) => {
    const row = document.createElement('div'); row.className = 'gal-node album' + (LIB.view === a.id ? ' on' : ''); row.style.paddingLeft = 10 + depth * 16 + 'px';
    row.innerHTML = `<span class="nm">${depth ? '└ ' : ''}${esc(a.name)}</span><span class="ct">${a.files.length}</span><span class="ops"><button title="Add sub-album">＋</button><button title="Rename">✎</button><button title="Delete album">✕</button></span>`;
    row.onclick = () => { LIB.view = a.id; renderGallery(); };
    const [bAdd, bRen, bDel] = $$('.ops button', row);
    bAdd.onclick = async (e) => { e.stopPropagation(); const n = await ask({ title: `New album inside "${a.name}"`, input: '' }); if (n) { LIB.create(n, a.id); renderGallery(); } };
    bRen.onclick = async (e) => { e.stopPropagation(); const n = await ask({ title: 'Rename album', input: a.name }); if (n) { LIB.rename(a.id, n); renderGallery(); } };
    bDel.onclick = async (e) => { e.stopPropagation(); if (await ask({ title: `Delete the album "${a.name}"?`, text: 'Are you sure? The album and its sub-albums are removed. Your photos and videos are NOT deleted.', ok: 'Delete album', danger: true })) { LIB.removeAlbum(a.id); renderGallery(); } };
    row.ondragover = (e) => { e.preventDefault(); row.classList.add('drop'); };
    row.ondragleave = () => row.classList.remove('drop');
    row.ondrop = (e) => { e.preventDefault(); row.classList.remove('drop'); const files = JSON.parse(e.dataTransfer.getData('text/reelix') || '[]'); if (files.length) { LIB.addTo(a.id, files); toast(`${files.length} added to "${a.name}"`, 'ok'); renderGallery(); } };
    box.append(row); add(a.id, depth + 1);
  });
  add(null, 0);
  if (!LIB.albums.length) box.innerHTML = '<div class="s" style="padding:6px 10px">No albums yet. Drag captures onto an album to add them.</div>';
}
$$('.gal-side > .gal-node, #smartTree .gal-node').forEach((b) => (b.onclick = () => { LIB.view = b.dataset.view; renderGallery(); }));
$('#newAlbum').onclick = async () => { const n = await ask({ title: 'New album', input: '' }); if (n) { LIB.create(n, null); renderGallery(); } };
$('#galSearch').addEventListener('input', () => renderGallery());
$('#galSort').addEventListener('change', () => renderGallery());
$$('#galFilter button').forEach((b) => (b.onclick = () => { galFilter = b.dataset.v; $$('#galFilter button').forEach((x) => x.classList.toggle('on', x === b)); renderGallery(); }));

function pickAlbum(files, mode) {
  $('#albumModal').hidden = false;
  $('#albumModal .modal-h b').textContent = mode === 'move' ? `Move ${files.length} to album` : mode === 'copy' ? `Copy ${files.length} to album` : 'Add to album';
  const box = $('#albumPick'); box.innerHTML = '';
  const add = (parent, depth) => LIB.children(parent).forEach((a) => {
    const b = document.createElement('button'); b.className = 'gal-node'; b.style.paddingLeft = 10 + depth * 16 + 'px'; b.textContent = (depth ? '└ ' : '') + a.name;
    b.onclick = () => {
      LIB.addTo(a.id, files);
      if (mode === 'move' && !['all', 'fav'].includes(LIB.view) && LIB.view !== a.id) LIB.removeFrom(LIB.view, files);
      toast(`${files.length} ${mode === 'move' ? 'moved' : 'added'} to "${a.name}"`, 'ok'); LIB.sel.clear(); closeModals(); renderGallery();
    };
    box.append(b); add(a.id, depth + 1);
  });
  add(null, 0);
  if (!LIB.albums.length) box.innerHTML = '<div class="s">No albums yet. Make one with "+ New album".</div>';
  $('#albumPickNew').onclick = async () => { const n = await ask({ title: 'New album', input: '' }); if (n) { LIB.create(n, null); pickAlbum(files, mode); } };
}
// small dialog: confirm or ask for text. Every delete goes through here ("are you sure?").
function ask({ title, text, input, ok, danger, password }) {
  return new Promise((res) => {
    const m = $('#askModal'); m.hidden = false;
    $('#askTitle').textContent = title; $('#askErr').textContent = text || '';
    const inp = $('#askInput'); inp.hidden = input === undefined; inp.value = input || ''; inp.type = password ? 'password' : 'text';
    $('#askOk').textContent = ok || 'OK'; $('#askOk').classList.toggle('danger-solid', !!danger);
    if (input !== undefined) setTimeout(() => inp.focus(), 50);
    const done = (v) => { m.hidden = true; $('#askOk').onclick = null; inp.onkeydown = null; $$('[data-close]', m).forEach((b) => (b.onclick = closeModals)); res(v); };
    $('#askOk').onclick = () => done(input === undefined ? true : inp.value.trim() || null);
    inp.onkeydown = (e) => { if (e.key === 'Enter') $('#askOk').click(); if (e.key === 'Escape') done(null); };
    $$('[data-close]', m).forEach((b) => (b.onclick = () => done(input === undefined ? false : null)));
  });
}

// viewer
function closeModals() { $$('.modal').forEach((m) => (m.hidden = true)); const v = $('#vMedia video'); if (v && document.pictureInPictureElement !== v) v.pause(); if (document.body.classList.contains('video-fs')) { document.body.classList.remove('video-fs'); $$('.video-fs-host').forEach((m) => m.classList.remove('video-fs-host')); api.videoFs(false); } }
$$('[data-close]').forEach((b) => (b.onclick = closeModals));
$$('.modal').forEach((m) => m.addEventListener('mousedown', (e) => { if (e.target === m && m.id !== 'askModal') { if (m.id === 'editor') edClose(); else closeModals(); } }));
// Annotate: closing never throws the drawing away without asking
async function edClose() {
  if (ED.ops.length && !(await ask({ title: 'Close without saving?', text: 'Your annotations on this screenshot will be lost. Choose “Save as new PNG” to keep them.', ok: 'Close without saving', danger: true }))) return;
  ED.ops = []; closeModals();
}
$$('#editor [data-close]').forEach((b) => (b.onclick = edClose));
async function openLocked(f) {
  const pw = await ask({ title: 'Locked capture', text: `${f.name.replace(/\.rlxlock$/, '')} is protected. Enter its password to open it.`, input: '', password: true, ok: 'Open' });
  if (!pw) return;
  const r = await api.vaultView(f.file, pw); if (r.error) return toast(r.error, 'error');
  const ext = r.file.split('.').pop().toLowerCase(), type = /^(mp4|mkv|mov|webm)$/.test(ext) ? 'video' : /^(mp3|wav|m4a|flac)$/.test(ext) ? 'audio' : 'image';
  openViewer({ file: r.file, name: f.name.replace(/\.rlxlock$/, '') + ' (opened, still locked)', type, ext, size: f.size, mtime: f.mtime, viewOnly: true, lockedFrom: f.file, pw });
}
// Large-image viewer: shows any image, however large, by drawing through a canvas that fits the window
// (free of the single-<img> texture limit). Click toggles fit <-> 100%; drag or scroll pans at 100%.
function bigImageView(media, img, nw, nh) {
  nw = nw || img.naturalWidth; nh = nh || img.naturalHeight;
  if (!nw || !nh) { // the browser couldn't decode it at all — offer the file instead of a black frame
    media.innerHTML = '';
    const box = document.createElement('div'); box.className = 'big-note';
    const p = document.createElement('p'); p.textContent = 'This capture is very large. Click to open it at full size in your photo viewer.';
    const b = document.createElement('button'); b.className = 'btn'; b.textContent = 'Open the file'; b.onclick = () => api.openPath(img.src ? decodeURI(img.src.replace(/^file:\/\//, '')) : '');
    box.append(p, b); media.append(box); return;
  }
  media.innerHTML = '';
  const cv = document.createElement('canvas'); cv.className = 'big-canvas'; media.append(cv);
  const ctx = cv.getContext('2d');
  let mode = 'fit', ox = 0, oy = 0, dragging = false, moved = false, sx = 0, sy = 0, sox = 0, soy = 0;
  const box = () => ({ w: Math.max(200, media.clientWidth || Math.round(innerWidth * 0.9)), h: Math.max(200, Math.round(innerHeight * 0.74)) });
  const drawFit = () => {
    const b = box(), s = Math.min(b.w / nw, b.h / nh, 1);
    const cw = Math.max(1, Math.round(nw * s)), ch = Math.max(1, Math.round(nh * s));
    cv.width = cw; cv.height = ch; cv.style.width = cw + 'px'; cv.style.height = ch + 'px';
    ctx.clearRect(0, 0, cw, ch); ctx.drawImage(img, 0, 0, nw, nh, 0, 0, cw, ch);
    cv.style.cursor = 'zoom-in'; cv.title = 'Click to view at 100% (actual pixels)';
  };
  const drawActual = () => {
    const b = box(), cw = Math.min(b.w, nw), ch = Math.min(b.h, nh);
    cv.width = cw; cv.height = ch; cv.style.width = cw + 'px'; cv.style.height = ch + 'px';
    ox = Math.max(0, Math.min(ox, nw - cw)); oy = Math.max(0, Math.min(oy, nh - ch));
    ctx.clearRect(0, 0, cw, ch); ctx.drawImage(img, ox, oy, cw, ch, 0, 0, cw, ch);
    cv.style.cursor = 'grab'; cv.title = 'Drag or scroll to move · click to fit to the window';
  };
  const render = () => (mode === 'fit' ? drawFit() : drawActual());
  cv.onclick = (e) => {
    if (moved) { moved = false; return; }
    if (mode === 'fit') {
      const b = box(), s = Math.min(b.w / nw, b.h / nh, 1);
      const rx = e.offsetX / Math.max(1, nw * s), ry = e.offsetY / Math.max(1, nh * s);
      ox = Math.round(rx * nw - Math.min(b.w, nw) / 2); oy = Math.round(ry * nh - Math.min(b.h, nh) / 2);
      mode = 'actual';
    } else mode = 'fit';
    render();
  };
  cv.addEventListener('pointerdown', (e) => { if (mode !== 'actual') return; dragging = true; moved = false; sx = e.clientX; sy = e.clientY; sox = ox; soy = oy; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', (e) => { if (!dragging) return; ox = sox - (e.clientX - sx); oy = soy - (e.clientY - sy); if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 3) moved = true; drawActual(); });
  cv.addEventListener('pointerup', () => { if (!dragging) return; dragging = false; cv.style.cursor = 'grab'; });
  cv.addEventListener('wheel', (e) => { if (mode !== 'actual') return; e.preventDefault(); oy += e.deltaY; ox += e.deltaX; drawActual(); }, { passive: false });
  const onResize = () => { if (media.isConnected) render(); else removeEventListener('resize', onResize); };
  addEventListener('resize', onResize);
  render();
}

function openViewer(f) {
  if (f.type === 'locked') { openLocked(f).catch((e) => toast((e && e.message) || 'Wrong password, or the file is damaged.', 'error')); return; }
  $('#viewer').hidden = false; $('#vTitle').textContent = f.name; $('#trimBox').hidden = true;
  const media = $('#vMedia'), previewable = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'].includes(f.ext);
  media.innerHTML = f.type === 'audio' ? `<div class="aud-view"><svg viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg><b>${esc(f.name)}</b><audio src="${fileUrl(f.file)}" controls autoplay></audio></div>` : f.type === 'video' ? `<video src="${fileUrl(f.file)}"${f.thumb ? ` poster="${fileUrl(f.thumb)}"` : ''} preload="auto" controls autoplay></video>` : `<img src="${fileUrl(previewable ? f.file : f.thumb || f.file)}" decoding="sync" title="Click to view at 100% (actual pixels)">`;
  media.classList.remove('actual');
  if (f.type === 'video') {   // double-click the video = full screen (as in other players)
    const v = $('video', media);
    // full screen: the player's own button and double-click; if Windows refuses, Reelix fills the screen itself
    const appFs = (on) => { document.body.classList.toggle('video-fs', on); media.classList.toggle('video-fs-host', on); api.videoFs(on); };
    v.ondblclick = () => { if (document.body.classList.contains('video-fs')) return appFs(false); (document.fullscreenElement ? document.exitFullscreen() : v.requestFullscreen()).catch(() => appFs(true)); };
    v.addEventListener('fullscreenerror', () => appFs(true));
    v.addEventListener('webkitfullscreenerror', () => appFs(true));
    // small floating player that stays on top while you work in other windows
    if (document.pictureInPictureEnabled) {
      const pip = document.createElement('button'); pip.className = 'btn ghost small pip-btn'; pip.textContent = 'Picture in picture';
      pip.title = 'Keep watching in a small floating window';
      pip.onclick = async () => { try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else { await v.play().catch(() => {}); await v.requestPictureInPicture(); } } catch (e) { toast('Picture in picture is not available for this video', 'error'); } };
      setTimeout(() => { const a = $('#vActions'); if (a) a.prepend(pip); }, 0);
    }
  }
  if (f.type === 'image') {
    const img = $('img', media);
    // formats the viewer can't show itself get a full-resolution copy instead of the small gallery preview
    if (!previewable) api.fullPreview(f.file).then((p) => { if (p && img.isConnected) img.src = fileUrl(p); });
    // A very large capture (e.g. a long scrolling screenshot) decodes fine but is bigger than the browser can
    // paint as one <img>, so it shows up black. There is no size limit: for big images we draw through a canvas
    // (not bound by the single-texture limit) that fits the whole image to the window, with click-to-100% and
    // drag/scroll to pan — so any capture, however large, shows at full quality.
    const SAFE = 8192;
    const normalClick = () => {
      img.onclick = () => {
        const on = media.classList.toggle('actual');
        img.style.width = on ? img.naturalWidth / devicePixelRatio + 'px' : '';
        img.title = on ? 'Click to fit to the window' : 'Click to view at 100% (actual pixels)';
      };
    };
    const onReady = () => {
      const nw = img.naturalWidth, nh = img.naturalHeight;
      if (nw && nh && nw <= SAFE && nh <= SAFE) return normalClick();
      if (nw && nh) return bigImageView(media, img, nw, nh);
    };
    img.addEventListener('error', () => bigImageView(media, img, 0, 0), { once: true });
    if (img.complete && img.naturalWidth) onReady(); else img.addEventListener('load', onReady, { once: true });
  }
  if (f.viewOnly) {   // a locked capture opened for viewing: only unlocking is offered
    $('#vActions').innerHTML = '';
    const b = document.createElement('button'); b.className = 'btn ghost'; b.textContent = 'Remove the password for good';
    b.onclick = async () => { const r = await api.vaultUnlock(f.lockedFrom, f.pw); if (r.error) return toast(r.error, 'error'); toast('The capture is no longer locked', 'ok'); closeModals(); loadRecent(); };
    $('#vActions').append(b); return;
  }
  const acts = [
    [LIB.isFav(f.file) ? '★ Favourite' : '☆ Favourite', () => { LIB.toggleFav([f.file]); openViewer(f); renderGallery(); }],
    ['Add to album', () => pickAlbum([f.file], 'add')],
    ['Rename', async () => {
      const n = await ask({ title: 'Rename', input: f.name.replace(/\.[^.]+$/, '') }); if (!n) return;
      const r = await api.renameFile(f.file, n); if (r.error) return toast(r.error, 'error');
      LIB.fileRenamed(f.file, r.file); toast('Renamed', 'ok'); closeModals(); loadRecent();
    }],
    ['Share', () => openShare(f)],
    ['Get a share link', async () => {
      if (!S.share || !S.share.target || S.share.target === 'off') { toast('Choose where links are made in Settings → Share links', 'error'); return go('general'); }
      toast('Uploading… the link is copied when it is ready', 'info');
      let r = await api.shareLink(f.file, {});
      if (r && r.error) return toast(r.error, 'error', 12000);
      toast(`Link copied: ${r.url}`, 'ok', 12000);
    }],
    ['Lock with password…', async () => {
      const pw = await ask({ title: 'Lock with a password', text: 'The capture is encrypted and can only be opened in Reelix with this password. Write it down: if it is forgotten, nobody can open the file again, Pixel Norma included.', input: '', password: true, ok: 'Next' });
      if (!pw) return; if (pw.length < 6) return toast('Use at least 6 characters', 'error');
      const pw2 = await ask({ title: 'Type the password again', input: '', password: true, ok: 'Lock it' }); if (pw2 !== pw) return toast('The passwords are not the same', 'error');
      closeModals(); const r = await api.vaultLock(f.file, pw); if (r.error) return toast(r.error, 'error'); toast('Locked. Only the encrypted file is kept.', 'ok'); loadRecent();
    }],
    [LIB.tagsOf(f.file).length ? '# ' + LIB.tagsOf(f.file).join(' #') : '# Tag…', async () => { await tagFiles([f.file]); openViewer(f); }],
    ['Open', () => api.openPath(f.file)], ['Show in folder', () => api.showInFolder(f.file)],
    ['To cloud folder', async () => { const r = await api.cloud(f.file); toast(r.error || 'Copied to your cloud folder', r.error ? 'error' : 'ok'); }],
  ];
  if (f.type === 'image') acts.push(['Pin on top', () => api.pin(f.file)]);
  if (f.type === 'image') acts.push(['Copy text', async () => { toast('Reading text…'); const t = await api.ocrFile(f.file); if (t && t.error) return toast(t.error, 'error'); showOcr(String(t || '')); }]);
  if (f.type === 'image' && f.ext === 'gif') acts.push(['Copy GIF', async () => toast((await api.copyAsFile(f.file)) ? 'GIF copied, paste it anywhere' : 'Copy failed', 'ok')]);
  if (f.type === 'image' && ['png', 'jpg', 'jpeg'].includes(f.ext)) acts.push(['Copy', async () => toast((await api.copyImage(f.file)) ? 'Copied to clipboard' : 'Copy failed', 'ok')]);
  if (f.type === 'image' && previewable) acts.push(['✎ Annotate', () => openEditor(f)]);
  if (f.type === 'image' && ['png', 'jpg', 'jpeg', 'webp'].includes(f.ext)) acts.push(['Reframe for social…', () => reframeDialog(f)]);
  if (f.type === 'video') {
    acts.push(['✂ Trim', () => setupTrim(f)]);
    acts.push(['GIF', async () => { toast('Making GIF…'); const v = $('#vMedia video'); const r = await api.gif(f.file, { start: v ? v.currentTime : 0, duration: 10 }); if (r && r.error) toast(r.error, 'error'); }]);
    acts.push(['Copy as GIF', async () => { toast('Making GIF…'); const v = $('#vMedia video'); const r = await api.gif(f.file, { start: v ? v.currentTime : 0, duration: 10 });
      if (r && r.error) return toast(r.error, 'error'); toast((await api.copyAsFile(r)) ? 'GIF copied, paste it anywhere' : 'GIF saved, but copying failed', 'ok'); }]);
    acts.push(['Remove pauses', async () => { const r = await api.silenceCut(f.file); if (r && r.error) return toast(r.error, 'error');
      toast(r && r.removed > 0 ? `Saved a tighter copy (${Math.round(r.removed)} s shorter)` : 'No long pauses found', 'ok'); }]);
  }
  if (window.ReelixCompose && f.type === 'image') acts.push(['Put in a device frame…', async () => {
    const kind = await pickOne('Which frame?', [['laptop', 'Laptop'], ['phone', 'Phone'], ['tablet', 'Tablet'], ['browser', 'Browser window']]); if (!kind) return;
    try {
      const d = await window.ReelixCompose.frame(fileUrl(f.file), kind);
      const r = await api.savePng(d, f.name.replace(/\.[^.]+$/, '') + '_' + kind); if (r && r.error) return toast(r.error, 'error');
      toast('Saved a framed copy', 'ok'); loadRecent();
    } catch (e) { toast(e.message, 'error'); }
  }]);
  if (window.ReelixFaces && (f.type === 'image' || f.type === 'video')) acts.push(['Blur faces', async () => {
    try {
      if (f.type === 'image') {
        toast('Looking for faces…', 'info');
        const d = await window.ReelixFaces.blurImage(fileUrl(f.file)); if (!d) return toast('No faces were found in this picture', 'info');
        const r = await api.savePng(d, f.name.replace(/\.[^.]+$/, '') + '_faces_blurred'); if (r && r.error) return toast(r.error, 'error');
        toast('Saved a copy with blurred faces', 'ok'); loadRecent();
      } else {
        const id = 'fs' + Date.now(); toast('Looking for faces through the video… this takes a while for long videos', 'info', 6000);
        const segs = await window.ReelixFaces.scanVideo(fileUrl(f.file), (p) => { const t = $('#tasks'); void t; });
        if (!segs.length) return toast('No faces were found in this video', 'info');
        const r = await api.blurFaces(f.file, segs); if (r && r.error) return toast(r.error, 'error', 9000);
        toast('Saved a copy with blurred faces', 'ok'); loadRecent();
      }
    } catch (e) { toast('Face blurring failed: ' + e.message, 'error'); }
  }]);
  acts.push(['Send to phone…', async () => {
    const r = await api.phoneSend(f.file); if (!r || r.error) return toast((r && r.error) || 'Could not share the file', 'error');
    $('#spName').textContent = r.name; $('#spQr').src = r.qr; $('#sendPhoneModal').hidden = false;
  }]);
  if (f.type === 'video') acts.push(['Blur private details (e-mails, phone and card numbers)', async () => {
    toast('Looking for private details… (the progress is shown at the bottom)', 'info');
    const r = await api.privateBlur(f.file); if (r && r.error) toast(r.error, 'error'); else if (r && r.none) toast('No private details were found.', 'info'); else if (r) { toast('Saved a blurred copy', 'ok'); loadRecent(); }
  }]);
  if (f.type === 'video') acts.push(['Make chapters from what is said', async () => {
    toast('Making chapters… (the progress is shown at the bottom)', 'info');
    const r = await api.speechChapters(f.file); if (r && r.error) toast(r.error, 'error'); else if (r && r.none) toast('The recording is too short for chapters.', 'info'); else if (r) { toast('Chapters added - the list is copied, paste it into the YouTube description', 'ok'); loadRecent(); }
  }]);
  if (f.type === 'video') acts.push(['Edit by text…', () => window.__reelixTextEdit && window.__reelixTextEdit(f)]);
  if (f.type === 'video') acts.push(['Remove filler words and long pauses', async () => {
    toast('Removing filler words and long pauses… (the progress is shown at the bottom)', 'info');
    const r = await api.removeFillers(f.file); if (r && r.error) toast(r.error, 'error'); else if (r && r.none) toast('No filler words or long pauses were found.', 'info'); else if (r) { toast('Saved a tidied copy', 'ok'); loadRecent(); }
  }]);
  if (f.type === 'video') acts.push(['Make searchable', async () => {
    toast('Making the recording searchable… (the progress is shown at the bottom)', 'info');
    const r = await api.indexRecording(f.file, { screen: S.history.indexScreen !== false }); if (r && r.error) toast(r.error, 'error'); else { toast('Done - search the Gallery for anything that was said', 'ok'); loadRecent(); }
  }]);
  if (f.type === 'video') acts.push(['Bleep bad words', async () => {
    toast('Listening for bad words… this uses the offline speech engine', 'info', 6000);
    const r = await api.bleep(f.file, {}); if (r && r.error) return toast(r.error, 'error', 9000);
    toast(r && r.none ? 'No bad words were found' : `Saved a copy with ${r.count} word${r.count > 1 ? 's' : ''} bleeped`, r && r.none ? 'info' : 'ok'); if (!r.none) loadRecent();
  }]);
  if (f.type === 'video') acts.push(['Translate subtitles…', async () => {
    const LANGS = [['en', 'English'], ['da', 'Danish'], ['de', 'German'], ['es', 'Spanish'], ['fr', 'French'], ['it', 'Italian'], ['nl', 'Dutch'], ['sv', 'Swedish'], ['no', 'Norwegian'], ['pl', 'Polish'], ['pt', 'Portuguese'], ['fi', 'Finnish']];
    const src = await pickOne('Which language is spoken in the video?', LANGS); if (!src) return;
    const tgt = await pickOne('Translate the subtitles to', LANGS.filter(([c]) => c !== src)); if (!tgt) return;
    toast('Translating on your PC. The first time, the translator is downloaded (about 500 MB).', 'info', 9000);
    const r = await api.translateSubs(f.file, src, tgt); if (r && r.error) return toast(r.error, 'error', 12000);
    toast(r.file ? 'Saved a copy with translated subtitles (and a .srt file)' : 'Saved the translated .srt file next to the video', 'ok'); loadRecent();
  }]);
  if (f.type === 'video') acts.push(['Level the volume…', async () => {
    const t = await pickOne('Level the volume for', [['youtube', 'YouTube (-14 LUFS)'], ['tiktok', 'TikTok / Instagram (-14 LUFS)'], ['podcast', 'Podcast (-16 LUFS)'], ['broadcast', 'TV / broadcast (-23 LUFS)']]);
    if (!t) return; const r = await api.loudnorm(f.file, t); if (r && r.error) return toast(r.error, 'error', 9000); toast('Saved a copy with levelled volume', 'ok'); loadRecent(); }]);
  if (f.type === 'video') acts.push(['Trim quiet start and end', async () => { const r = await api.silenceCut(f.file, 0, true); if (r && r.error) return toast(r.error, 'error');
      toast(r && r.removed > 0 ? `Saved a trimmed copy (${Math.round(r.removed)} s shorter)` : 'The start and end are not quiet, nothing to trim', 'ok'); }]);
  if (f.type === 'video' || f.type === 'audio') acts.push(['Add background music', async () => {
    const m = await api.pickMedia('audio'); if (!m) return;
    const r = await api.musicMix(f.file, m, (S.audio && S.audio.musicVolume) || 0.25); if (r && r.error) return toast(r.error, 'error');
    toast('Saved a copy with music. It gets quieter whenever someone speaks.', 'ok', 5000);
  }]);
  if (window.__reelixViewerActs) window.__reelixViewerActs(f, acts);
  acts.push(['Delete', async () => { closeModals(); await deleteFiles([f.file]); }]);
  renderViewerActs(acts);
}
// ---------- viewer action panel ----------
// A tidy, grouped panel of icon actions instead of one long wrapping row of identical pills.
const ACT_ICONS = {
  star: '<path d="M12 3.5l2.6 5.3 5.8.9-4.2 4.1 1 5.8L12 17.9 6.8 19.6l1-5.8-4.2-4.1 5.8-.9z"/>',
  album: '<rect x="7" y="7" width="13" height="13" rx="2"/><path d="M4 16V5a1 1 0 0 1 1-1h11"/>',
  rename: '<path d="M4 20h16"/><path d="M14.5 6.5l3 3L8 19l-4 1 1-4z"/>',
  pin: '<path d="M12 16v6"/><path d="M8.5 3h7l-1 6 2.5 2.5h-10L9.5 9z"/>',
  tag: '<path d="M3 11l8-8 9 9-8 8z"/><circle cx="8" cy="8" r="1.3"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 0l2-2a4 4 0 0 0-6-6l-1 1"/><path d="M14 10a4 4 0 0 0-6 0l-2 2a4 4 0 0 0 6 6l1-1"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
  cloud: '<path d="M7 18a4 4 0 0 1 0-8 5 5 0 0 1 9.6 1.3A3.5 3.5 0 0 1 17 18z"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7.5A4 4 0 0 1 15.5 6"/>',
  share: '<circle cx="6" cy="12" r="2.3"/><circle cx="18" cy="6" r="2.3"/><circle cx="18" cy="18" r="2.3"/><path d="M8 11l8-3.6M8 13l8 3.6"/>',
  pen: '<path d="M4 20l1-4L16 5l3 3L8 19z"/>',
  textcopy: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
  sparkle: '<path d="M12 3l1.5 4.2L18 9l-4.5 1.8L12 15l-1.5-4.2L6 9l4.5-1.8z"/><path d="M18 14l.7 2 2 .7-2 .8-.7 2-.8-2-2-.8 2-.7z"/>',
  frame: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8"/>',
  faceblur: '<circle cx="12" cy="12" r="8"/><path d="M9 10h.01M15 10h.01"/><path d="M8.5 15c2 1.4 5 1.4 7 0"/>',
  eyeoff: '<path d="M3 3l18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M6.8 6.8C4.7 8.1 3 10 2 12c2 4 6 6 10 6 1.5 0 3-.3 4.3-.9M9.8 5.2A9 9 0 0 1 12 5c4 0 8 2 10 7-.6 1.2-1.3 2.3-2.2 3.2"/>',
  scissors: '<circle cx="6" cy="7" r="2.3"/><circle cx="6" cy="17" r="2.3"/><path d="M8 8l12 8M8 16L20 8"/>',
  gif: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10v4M11 10v4M15 10h2"/>',
  cut: '<circle cx="6" cy="6" r="2.3"/><circle cx="6" cy="18" r="2.3"/><path d="M8 7l12 10M8 17L20 7"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.1"/><circle cx="4.5" cy="12" r="1.1"/><circle cx="4.5" cy="18" r="1.1"/>',
  textedit: '<path d="M5 7h14M5 11h9"/><path d="M13.5 20l6.5-6.5-2.5-2.5L11 17.5V20z"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4-4"/>',
  mute: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l4 6M21 9l-4 6"/>',
  globe: '<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c2.5 2.5 2.5 13 0 16M12 4c-2.5 2.5-2.5 13 0 16"/>',
  audio: '<path d="M9 18V6l10-2v12"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="16" r="2"/>',
  open: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  trash: '<path d="M4 7h16M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/>',
  dot: '<circle cx="12" cy="12" r="2.6"/>',
};
// first matching rule wins; keep specific labels above generic ones
const ACT_RULES = [
  [/favourite/, 'manage', 'star'], [/add to album/, 'manage', 'album'], [/rename/, 'manage', 'rename'],
  [/pin on top/, 'manage', 'pin'], [/(^|\s)#|\btag\b/, 'manage', 'tag'],
  [/get a share link/, 'share', 'link'], [/send to phone/, 'share', 'phone'], [/cloud folder/, 'share', 'cloud'],
  [/remove the password/, 'share', 'unlock'], [/lock with password/, 'share', 'lock'], [/^share/, 'share', 'share'],
  [/annotate/, 'edit', 'pen'], [/copy text/, 'edit', 'textcopy'], [/copy as gif|copy gif/, 'edit', 'copy'],
  [/^copy\b/, 'edit', 'copy'], [/beautify/, 'edit', 'sparkle'], [/device frame/, 'edit', 'frame'],
  [/blur faces/, 'edit', 'faceblur'], [/private (info|details)|hide private/, 'edit', 'eyeoff'],
  [/^trim\b|quiet start/, 'av', 'scissors'], [/^gif$|make gif/, 'av', 'gif'],
  [/remove pauses|remove filler|long pauses/, 'av', 'cut'], [/chapters/, 'av', 'list'],
  [/edit by text/, 'av', 'textedit'], [/searchable/, 'av', 'search'], [/bleep/, 'av', 'mute'],
  [/subtitles|translate/, 'av', 'globe'], [/volume|background music/, 'av', 'audio'],
  [/open/, 'file', 'open'], [/show in folder/, 'file', 'folder'], [/delete/, 'danger', 'trash'],
];
const ACT_GROUPS = [['manage', 'Manage'], ['share', 'Share'], ['edit', 'Edit'], ['av', 'Audio & video'], ['file', 'File']];
function classifyAct(label) {
  const k = String(label).toLowerCase();
  for (const [re, g, ic] of ACT_RULES) if (re.test(k)) return { group: g, icon: ic };
  return { group: 'edit', icon: 'dot' };
}
function actTile(label, fn, icon, danger) {
  const b = document.createElement('button');
  b.className = 'act-tile' + (danger ? ' danger' : '');
  b.innerHTML = `<span class="act-ic"><svg viewBox="0 0 24 24">${ACT_ICONS[icon] || ACT_ICONS.dot}</svg></span><span class="act-tx"></span>`;
  // strip leading decorative glyphs now that every action carries its own icon
  b.querySelector('.act-tx').textContent = String(label).replace(/^[★☆#✎✂✓]+\s*/, '').trim() || String(label);
  b.title = b.querySelector('.act-tx').textContent;
  b.onclick = fn;
  return b;
}
function renderViewerActs(acts) {
  const host = $('#vActions');
  host.className = 'act-panel';
  host.innerHTML = '';
  const buckets = {}; let del = null;
  for (const [label, fn] of acts) {
    const { group, icon } = classifyAct(label);
    if (group === 'danger') { del = [label, fn, icon]; continue; }
    (buckets[group] = buckets[group] || []).push([label, fn, icon]);
  }
  for (const [key, title] of ACT_GROUPS) {
    const items = buckets[key]; if (!items || !items.length) continue;
    const sec = document.createElement('div'); sec.className = 'act-group';
    const h = document.createElement('div'); h.className = 'act-head'; h.textContent = title; sec.append(h);
    const grid = document.createElement('div'); grid.className = 'act-grid';
    for (const [label, fn, icon] of items) grid.append(actTile(label, fn, icon));
    sec.append(grid); host.append(sec);
  }
  if (del) {
    const sec = document.createElement('div'); sec.className = 'act-group';
    const grid = document.createElement('div'); grid.className = 'act-grid';
    grid.append(actTile(del[0], del[1], del[2], true));
    sec.append(grid); host.append(sec);
  }
}

function setupTrim(f) {
  const v = $('#vMedia video'); if (!v) return;
  const box = $('#trimBox'), a = $('#trimA'), b = $('#trimB');
  box.hidden = false; a.value = 0; b.value = 1000;
  let mode = 'keep';
  const btn = [...$('#vActions').querySelectorAll('.act-tile')].find((x) => x.textContent.includes('Trim'));
  const label = () => { if (btn) btn.querySelector('.act-tx').textContent = mode === 'cut' ? '✂ Remove selected part' : '✓ Save trimmed copy'; };
  const upd = () => {
    if (+a.value > +b.value - 5) a.value = +b.value - 5;
    const d = v.duration || 0, s = (a.value / 1000) * d, e = (b.value / 1000) * d;
    Object.assign($('#trimSel').style, { left: a.value / 10 + '%', width: (b.value - a.value) / 10 + '%' });
    $('#trimInfo').textContent = mode === 'cut'
      ? `Remove ${s.toFixed(1)} s → ${e.toFixed(1)} s  (${(e - s).toFixed(1)} s) — joins the two ends`
      : `${s.toFixed(1)} s → ${e.toFixed(1)} s  (${(e - s).toFixed(1)} s)`;
    return [s, e];
  };
  a.oninput = () => { const [s] = upd(); v.currentTime = s; }; b.oninput = () => { const [, e] = upd(); v.currentTime = e; };
  $$('#trimMode [data-tmode]').forEach((x) => (x.onclick = () => {
    mode = x.dataset.tmode;
    $$('#trimMode [data-tmode]').forEach((y) => y.classList.toggle('on', y === x));
    $('#trimSel').classList.toggle('cut', mode === 'cut');
    label(); upd();
  }));
  if (v.readyState < 1) v.onloadedmetadata = upd; else upd();
  if (!btn) return;
  label(); btn.classList.add('act-primary');
  btn.onclick = async () => {
    const [s, e] = upd();
    toast(mode === 'cut' ? 'Removing…' : 'Trimming…');
    const r = mode === 'cut' ? await api.cutOut(f.file, s, e) : await api.trim(f.file, s, e);
    if (r && r.error) toast(r.error, 'error'); else closeModals();
  };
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
  } else if (o.t === 'step') {
    const n = ED.ops.filter((q) => q.t === 'step').indexOf(o) + 1 || ED.ops.filter((q) => q.t === 'step').length + 1, r = Math.max(16, o.size * 3.2);
    x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = r / 3; x.beginPath(); x.arc(a.x, a.y, r, 0, 6.29); x.fill();
    x.shadowBlur = 0; x.lineWidth = Math.max(2, r / 8); x.strokeStyle = '#fff'; x.stroke();
    x.fillStyle = '#fff'; x.font = `700 ${Math.round(r * 1.15)}px "Segoe UI",sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(n), a.x, a.y + r * 0.05);
  } else if (o.t === 'spot') {
    const rx = Math.min(a.x, b.x), ry = Math.min(a.y, b.y), rw = Math.abs(b.x - a.x), rh = Math.abs(b.y - a.y);
    if (rw > 2 && rh > 2) { x.fillStyle = 'rgba(0,0,0,.55)'; x.beginPath(); x.rect(0, 0, src.width, src.height); x.roundRect(rx, ry, rw, rh, Math.min(18, rw / 6, rh / 6)); x.fill('evenodd');
      x.strokeStyle = o.color; x.lineWidth = Math.max(2, o.size / 2); x.beginPath(); x.roundRect(rx, ry, rw, rh, Math.min(18, rw / 6, rh / 6)); x.stroke(); }
  } else if (o.t === 'mag') {
    const R = Math.max(60, Math.min(src.width, src.height) * 0.12), z = 2.2, sr = R / z;
    const t = document.createElement('canvas'); t.width = t.height = Math.ceil(sr * 2); t.getContext('2d').drawImage(ED.img, a.x - sr, a.y - sr, sr * 2, sr * 2, 0, 0, sr * 2, sr * 2);
    x.lineWidth = Math.max(2, o.size / 2);
    x.beginPath(); x.arc(a.x, a.y, sr, 0, 6.29); x.stroke();
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
    if (d > sr + R) { x.beginPath(); x.moveTo(a.x + ux * sr, a.y + uy * sr); x.lineTo(b.x - ux * R, b.y - uy * R); x.stroke(); }
    x.save(); x.shadowColor = 'rgba(0,0,0,.5)'; x.shadowBlur = 18; x.beginPath(); x.arc(b.x, b.y, R, 0, 6.29); x.fill(); x.restore();
    x.save(); x.beginPath(); x.arc(b.x, b.y, R, 0, 6.29); x.clip(); x.imageSmoothingQuality = 'high'; x.drawImage(t, b.x - R, b.y - R, R * 2, R * 2); x.restore();
    x.lineWidth = Math.max(3, o.size / 1.5); x.beginPath(); x.arc(b.x, b.y, R, 0, 6.29); x.stroke();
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
$$('[data-open]').forEach((b) => (b.onclick = () => S.storage[b.dataset.open] && api.openPath(S.storage[b.dataset.open])));
$('#resetBtn').onclick = async () => { S = await api.resetSettings(); bindAll(); buildAll(); toast('Settings reset', 'ok'); };

// ---------- updates ----------
$('#updCheck').onclick = () => api.updateCheck();
$('#updDl').onclick = () => api.updateDownload();
$('#updInstall').onclick = () => { const b = $('#updInstall'); b.disabled = true; const s = b.querySelector('span'); if (s) s.textContent = T('Installing…'); else b.textContent = T('Installing…'); b.classList.remove('install-ready'); api.updateInstall(); };
api.on('update', (u) => {
  const orb = $('#updOrb'); orb.classList.toggle('spin', u.state === 'checking' || u.state === 'downloading');
  $('#updDl').hidden = u.state !== 'available'; $('#updInstall').hidden = u.state !== 'ready';
  // the glowing bar: runs while checking, fills while downloading, full while installing
  const showBar = ['checking', 'downloading', 'installing'].includes(u.state);
  $('#updProg').hidden = !showBar;
  if (showBar && window.ReelixGlowBar) {
    const bar = window.__updBar || (window.__updBar = new window.ReelixGlowBar($('#updProg')));
    if (u.state === 'checking') bar.scan(true); else bar.set(u.state === 'installing' ? 1 : (u.percent || 0) / 100);
  }
  $('#updBadge').hidden = !(u.state === 'available' || u.state === 'ready');
  if (u.state === 'checking') { $('#updTitle').textContent = 'Checking for updates…'; $('#updStats').textContent = ''; }
  if (u.state === 'none') { $('#updTitle').textContent = `You're up to date (v${u.version})`; }
  // "What's New" dropdown only shows when a check actually found an update
  $('#updWhatsNew').hidden = !['available', 'downloading', 'ready'].includes(u.state);
  if (u.state === 'available') {
    $('#updTitle').textContent = `Version ${u.version} is available`;
    const notes = Array.isArray(u.notes) ? u.notes.map((n) => n.note).join('<hr>') : (u.notes || '');
    const wn = $('#updWhatsNew'); wn.hidden = !notes; if (notes) { $('#updNotes').innerHTML = String(notes).replace(/<script/gi, ''); wn.open = false; }
    toast(`Update ${u.version} available — open Updates to install`, 'info');
  }
  if (u.state === 'downloading') {
    $('#updTitle').textContent = 'Downloading delta update…';
    $('#updStats').textContent = `${u.percent.toFixed(0)}% · ${fmtBytes(u.transferred)} of ${fmtBytes(u.total)} · ${fmtBytes(u.speed)}/s`;
  }
  if (u.state === 'installing') { $('#updTitle').textContent = 'Installing the update…'; $('#updStats').textContent = 'Reelix Pro closes now and the installer opens in a moment.'; }
  if (u.state === 'ready') { $('#updInstall').disabled = false; $('#updTitle').textContent = `Version ${u.version} is ready`; $('#updStats').textContent = 'Only changed blocks were downloaded. Restart to finish.'; }
  if (u.state === 'error') { $('#updTitle').textContent = 'Update check failed'; $('#updStats').textContent = u.message; }
});

// ---------- activation ----------
function showBlocked(on) {
  const b = $('#actBlocked');
  b.hidden = !on;
  $('#actField').hidden = !!on; $('#actBtn').hidden = !!on; $('#actMsg').hidden = !!on;
}
function showLicense(st) {
  const on = st && st.active;
  $('#activate').hidden = !!on;
  if (!on) showBlocked(false);
  $('#licBadge').textContent = on ? 'Activated' : 'Not activated'; $('#licBadge').classList.toggle('off', !on);
  $('#licInfo').textContent = on ? `Key ending in …${st.hint} · activated ${new Date(st.date).toLocaleDateString()}${st.stale ? ' · reconnect to the internet to confirm your licence' : ''}` : 'Enter an installation key to use Reelix Pro.';
  $('#deactBtn').hidden = !on;
  if (!on) setTimeout(() => $('#actKey').focus(), 200);
}
$('#actContact').onclick = async () => { const r = await api.licenseContact('revoked'); if (r && r.error) toast(r.error, 'error'); };
$('#actBlockedBack').onclick = () => showBlocked(false);
$('#actKey').addEventListener('input', (e) => {
  const el = e.target; let raw = el.value.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (raw.startsWith('RLX')) raw = raw.slice(3);
  raw = raw.slice(0, 20);
  el.value = raw ? 'RLX-' + raw.match(/.{1,5}/g).join('-') : '';
  $('#actField').classList.remove('bad', 'good'); $('#actMsg').textContent = ''; $('#actMsg').className = 'act-msg';
});
$('#actKey').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#actBtn').click(); });
let actLegalKind = '';
$$('.act-tos [data-doc]').forEach((a) => (a.onclick = async (e) => {
  e.preventDefault(); const box = $('#actLegal'), kind = a.dataset.doc;
  if (!box.hidden && actLegalKind === kind) { box.hidden = true; return; }
  box.textContent = (await api.legalText(kind)) || 'Could not load the document.'; actLegalKind = kind; box.hidden = false;
}));
$('#actBtn').onclick = async () => {
  const email = $('#actEmail').value.trim(), pass = $('#actPass').value, key = $('#actKey').value.trim();
  const msg = $('#actMsg'), field = $('#actField');
  const fail = (t, el) => { msg.className = 'act-msg err'; msg.textContent = t; if (el) { el.classList.remove('bad'); void el.offsetWidth; el.classList.add('bad'); } };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Please enter a valid email address.', $('#actEmail').closest('.act-field'));
  if (pass.length < 8) return fail('Your password needs at least 8 characters.', $('#actPass').closest('.act-field'));
  if (!key) return fail('Please enter your installation key.', field);
  if (!$('#actTos').checked) return fail('Please agree to the Terms of Service and Privacy Policy to continue.');
  $('#actBtn').disabled = true; msg.className = 'act-msg'; msg.textContent = 'Creating your account…';
  const r = await api.activate(key, { email, password: pass });
  $('#actBtn').disabled = false;
  if (r.ok) {
    field.classList.add('good'); msg.className = 'act-msg ok'; msg.textContent = 'Activated — welcome to Reelix Pro!'; $('#activate').classList.add('done');
    setTimeout(() => { $('#activate').classList.remove('done'); showLicense(r.status); }, 800);
    return;
  }
  if (r.reason === 'revoked') { showBlocked(true); return; }
  const am = r.reason === 'account'
    ? (r.detail === 'email' ? 'Please enter a valid email address.'
      : r.detail === 'weak' ? 'Your password needs at least 8 characters.'
      : r.detail === 'password' ? 'An account with this email already exists, and that password doesn\'t match. Use your existing password.'
      : 'Could not create your account. Please check your email and password and try again.')
    : r.reason === 'format' ? 'That doesn\'t look like a full key. It should be RLX- followed by 20 characters.'
    : r.reason === 'typo' ? 'One of the characters looks mistyped. Please check the key again.'
    : r.reason === 'update' ? `This key needs Reelix Pro ${r.version}. Downloading the update now…`
    : r.reason === 'offline' ? 'Creating your account needs an internet connection the first time. Please connect and try again.'
    : r.reason === 'server' ? 'The server could not complete activation just now. Please try again in a moment.'
    : 'This key isn\'t valid. Please check it, or contact the seller.';
  fail(am, r.reason === 'account' ? $('#actEmail').closest('.act-field') : field);
  if (r.reason === 'update') { actUpdating = true; api.updateDownload(); }
};
let actUpdating = false;
$('#actUpdBtn').onclick = () => { actUpdating = true; const b = $('#actUpdBtn'); b.disabled = true; b.textContent = T('Updating…'); api.updateDownload(); };
api.on('update', (u) => {
  // Surface an available update in the activation window itself, with a button to install it from here.
  if (u.state === 'available' && !$('#activate').hidden) {
    const box = $('#actUpd'); if (box) { box.hidden = false; $('#actUpdText').textContent = `Version ${u.version} is available`; const b = $('#actUpdBtn'); b.disabled = false; b.textContent = T('Update & install'); }
  }
  if (!actUpdating) return;
  const msg = $('#actMsg'); msg.className = 'act-msg';
  if (u.state === 'downloading') msg.textContent = `Downloading update… ${u.percent.toFixed(0)}%`;
  $('#actProg').hidden = !['downloading', 'ready'].includes(u.state);
  if (window.ReelixGlowBar && !$('#actProg').hidden) { const b = window.__actBar || (window.__actBar = new window.ReelixGlowBar($('#actProg'))); b.set(u.state === 'ready' ? 1 : (u.percent || 0) / 100); }
  if (u.state === 'ready') { msg.className = 'act-msg ok'; msg.textContent = 'Update ready. Restarting now…'; setTimeout(() => api.updateInstall(), 1500); }
  if (u.state === 'error') { msg.className = 'act-msg err'; msg.textContent = 'Update failed: ' + u.message; actUpdating = false; const b = $('#actUpdBtn'); b.disabled = false; b.textContent = T('Update & install'); }
});
$('#deactBtn').onclick = async () => { showLicense(await api.deactivate()); toast('Reelix Pro was deactivated on this PC'); };
api.on('need-activation', (d) => {
  showLicense({ active: false });
  if (d && d.reason === 'revoked') { showBlocked(true); return; }
  toast(d && d.reason === 'limit' ? 'This PC was signed out: the key is used on too many PCs' : 'Activate Reelix Pro to start capturing', 'info');
});

// ---------- performance display (video recording only, off by default) ----------
const PERF = [['fps', 'FPS', (p) => p.fps != null ? Math.round(p.fps) : '–'], ['dropped', 'Dropped', (p) => p.dropped ?? 0], ['bitrate', 'Bitrate', (p) => p.bitrate || '–'],
  ['size', 'Size', (p) => p.size || '–'], ['cpu', 'CPU', (p) => p.cpu != null ? p.cpu + '%' : '–'], ['gpu', 'GPU', (p) => p.gpu != null ? p.gpu + '%' : '–'],
  ['encoder', 'Encoder', (p) => p.enc != null ? p.enc + '%' : '–'], ['ram', 'RAM', (p) => p.ram != null ? p.ram + '%' : '–'], ['disk', 'Free', (p) => p.disk || '–'], ['speed', 'Speed', (p) => p.speed || '–']];
function showPerf(s) {
  const bar = $('#perfBar'), on = S.perf && S.perf.enabled && s.state !== 'idle' && s.perf;
  bar.hidden = !on; if (!on) return;
  bar.innerHTML = PERF.filter(([k]) => S.perf.show[k]).map(([k, l, f]) => `<div class="pf"><span>${l}</span><b>${f(s.perf)}</b></div>`).join('');
}

// ---------- capture tools ----------
$$('[data-act]').forEach((b) => (b.onclick = () => {
  const a = b.dataset.act;
  if (a === 'scrollShot') api.scrollCapture().then((r) => r && r.error && toast(r.error, 'error'));
  else if (a === 'ocr') api.ocrCapture();
  else if (a === 'windowShot') chooseWindowShot();
  else if (a === 'draw') api.drawToggle();
  else if (a === 'repeat') api.repeatToggle();
  else if (a === 'guide') api.guideToggle();
  else if (a === 'prompter') api.prompterToggle();
  else if (a === 'timer') api.timerToggle();
  else if (a === 'qr') api.qrRead();
  else api.tool(a);
}));
async function chooseWindowShot() {
  const list = await api.listWindows();
  if (!list.length) return toast('No windows found', 'info');
  const m = $('#albumModal'); m.hidden = false; $('#albumModal .modal-h b').textContent = 'Window screenshot: choose a window';
  const box = $('#albumPick'); box.innerHTML = '';
  list.forEach((t) => { const b = document.createElement('button'); b.className = 'gal-node'; b.textContent = t; b.onclick = async () => { closeModals(); const r = await api.windowShot(t); if (r && r.error) toast(r.error, 'error'); }; box.append(b); });
  $('#albumPickNew').hidden = true; const restore = () => { $('#albumPickNew').hidden = false; }; setTimeout(() => m.addEventListener('transitionend', restore, { once: true }), 0); setTimeout(restore, 30000);
}
// window shot: rounded corners + soft shadow on a transparent background, saved as PNG
api.on('window-shot', async (d) => {
  const img = new Image();
  img.onload = async () => {
    const pad = Math.round(Math.max(img.width, img.height) * 0.06) + 20, r = Math.max(8, Math.round(Math.min(img.width, img.height) * 0.012));
    const c = document.createElement('canvas'); c.width = img.width + pad * 2; c.height = img.height + pad * 2;
    const x = c.getContext('2d');
    x.save(); x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = pad * 0.7; x.shadowOffsetY = pad * 0.18;
    x.beginPath(); x.roundRect(pad, pad, img.width, img.height, r); x.fillStyle = '#000'; x.fill(); x.restore();
    x.save(); x.beginPath(); x.roundRect(pad, pad, img.width, img.height, r); x.clip(); x.drawImage(img, pad, pad); x.restore();
    await api.saveEdited(d.file, c.toDataURL('image/png'), { windowShot: true });
  };
  img.src = fileUrl(d.file);
});
// timelapse
async function paintTimelapse(st) { st = st || (await api.timelapseStatus()); $('#tlBtn .qa-t').textContent = st.on ? `Stop timelapse (${st.count || 0})` : 'Start timelapse'; $('#tlBtn').classList.toggle('glow', !!st.on); }
$('#tlBtn').onclick = async () => paintTimelapse(await api.timelapseToggle());
api.on('timelapse', paintTimelapse);

// change monitor
function paintWatch(st) { const b = $('#watchBtn'); if (!b) return; const on = !!(st && st.on); b.textContent = on ? T('Stop watching') : T('Start watching an area…'); b.classList.toggle('glow', on); }
if ($('#watchBtn')) $('#watchBtn').onclick = async () => { const r = await api.watchToggle(); if (r && r.error) toast(r.error, 'error'); };
api.on('watch', paintWatch);

// step recorder
function paintStepRec(st) { const b = $('#stepRecBtn'); if (!b) return; const on = !!(st && st.on); b.textContent = on ? T('Stop & make the PDF') : T('Start step recorder'); b.classList.toggle('glow', on); }
if ($('#stepRecBtn')) $('#stepRecBtn').onclick = async () => { const r = await api.stepRec(); if (r && r.error) toast(r.error, 'error'); };
api.on('step-rec', paintStepRec);

// MSFS integration (2024 + 2020): settings + live connection badge above Capture
function paintMsfs(st) {
  st = st || { enabled: false };
  const box = $('#msfsBox'); if (box) box.hidden = !st.enabled;
  const badge = $('#msfsBadge');
  if (badge) {
    badge.hidden = !st.enabled;                               // nothing shows unless the integration is on
    badge.classList.toggle('on', !!st.connected);
    badge.classList.toggle('run', !!st.running && !st.connected);
    const t = $('#msfsBadgeText');
    if (t) t.textContent = st.connected ? T('Connected to MSFS') : st.running ? T('MSFS running · open the Reelix panel') : T('MSFS not running');
  }
  for (const sim of ['2024', '2020']) {
    const c = st['v' + sim] || {};
    const inp = $('#msfs' + sim + 'Path'); if (inp && document.activeElement !== inp) inp.value = c.path || '';
    const stx = $('#msfs' + sim + 'St'); if (stx) stx.textContent = !c.found ? T('Not found — set it below') : c.use === false ? T('Not added') : c.installed ? T('Panel installed') : T('Folder set');
    const box = $('[data-use="' + sim + '"]'); if (box && document.activeElement !== box) box.checked = c.use !== false;
    const row = $('#msfs' + sim + 'Row'); if (row) row.classList.toggle('dim', !c.found);
  }
}
if ($('#msfsEnable')) $('#msfsEnable').onclick = async () => {
  const st = await api.msfsEnable($('#msfsEnable').checked);
  paintMsfs(st);
  // only ask which sim(s) when BOTH are found; with one sim there's nothing to choose
  if (st.enabled && st.v2024.found && st.v2020.found) {
    const pick = await pickOne('Add Reelix to which simulator?', [['both', 'Both'], ['2024', 'Flight Simulator 2024 only'], ['2020', 'Flight Simulator 2020 only']]);
    if (pick) { await api.msfsUse('2024', pick === 'both' || pick === '2024'); const s2 = await api.msfsUse('2020', pick === 'both' || pick === '2020'); paintMsfs(s2); }
  }
};
$$('[data-use]').forEach((b) => b.onclick = async () => paintMsfs(await api.msfsUse(b.dataset.use, b.checked)));
$$('[data-detect]').forEach((b) => b.onclick = async () => { const sim = b.dataset.detect; const r = await api.msfsDetect(sim); paintMsfs(await api.msfsState()); toast(r && r.found ? T('Found the Community folder') : T('Could not find it — set it with Browse'), r && r.found ? 'ok' : 'info'); });
$$('[data-browse]').forEach((b) => b.onclick = async () => { const sim = b.dataset.browse; const cur = $('#msfs' + sim + 'Path'); const p = await api.pickFolder(cur ? cur.value : ''); if (!p) return; if (cur) cur.value = p; await api.msfsSetPath(sim, p); paintMsfs(await api.msfsState()); });
['2024', '2020'].forEach((sim) => { const inp = $('#msfs' + sim + 'Path'); if (inp) inp.addEventListener('change', async () => { await api.msfsSetPath(sim, inp.value); paintMsfs(await api.msfsState()); }); });
api.on('msfs', paintMsfs);
(async () => { try { paintMsfs(await api.msfsState()); } catch (_) {} })();

// review each new screenshot right after capture (annotate / rename / share / delete in the viewer)
api.on('review', (d) => {
  if (!d || !d.file) return;
  const name = String(d.file).split(/[\\/]/).pop();
  const ext = (name.split('.').pop() || '').toLowerCase();
  openViewer({ file: d.file, name, ext, type: 'image', mtime: Date.now() });
});
// OCR
function showOcr(text) { $('#ocrModal').hidden = false; $('#ocrText').value = text || '(No text was found)'; }
api.on('ocr-result', (r) => { if (win32Hidden()) toast(r.text ? 'Text copied' : 'No text found', 'ok'); showOcr(r.text); });
const win32Hidden = () => document.hidden;
$('#ocrCopy').onclick = () => { navigator.clipboard.writeText($('#ocrText').value); toast('Copied', 'ok'); };

// ---------- privacy blur areas ----------
function paintBlur() {
  const box = $('#blurList'), list = S.video.blurAreas || [];
  box.innerHTML = list.length ? '' : '<div class="s">No blur areas.</div>';
  list.forEach((b, i) => {
    const row = document.createElement('div'); row.className = 'mini-row';
    row.innerHTML = `<span>Area ${i + 1} · ${Math.round(b.w * 100)}% × ${Math.round(b.h * 100)}% of the screen</span><button class="btn ghost small">Remove</button>`;
    row.querySelector('button').onclick = () => { S.video.blurAreas.splice(i, 1); save(); paintBlur(); };
    box.append(row);
  });
}
$('#addBlur').onclick = async () => { const r = await api.selectArea(); if (r) { S.video.blurAreas = [...(S.video.blurAreas || []), r]; save(); paintBlur(); } };

// ---------- scheduled recordings ----------
function paintSched() {
  const box = $('#schedList'), list = S.schedules || [];
  box.innerHTML = list.length ? '' : '<div class="s">No scheduled recordings.</div>';
  list.forEach((sc, i) => {
    const row = document.createElement('div'); row.className = 'mini-row sched';
    row.innerHTML = `<label class="tg"><input type="checkbox" ${sc.enabled ? 'checked' : ''}><i></i></label>
      <input type="text" class="nm" value="${esc(sc.name || 'Recording')}" placeholder="Name">
      <input type="datetime-local" value="${sc.at || ''}">
      <select class="dur">${[5, 10, 15, 30, 45, 60, 90, 120, 180].map((m) => `<option value="${m}" ${+sc.minutes === m ? 'selected' : ''}>${m < 60 ? m + ' min' : m / 60 + ' h'}</option>`).join('')}</select>
      <select class="rep"><option value="once" ${sc.repeat !== 'daily' ? 'selected' : ''}>Once</option><option value="daily" ${sc.repeat === 'daily' ? 'selected' : ''}>Every day</option></select>
      <button class="btn ghost small danger">Remove</button>`;
    const [en] = $$('input[type=checkbox]', row), nm = $('.nm', row), at = $('input[type=datetime-local]', row);
    const upd = () => { sc.enabled = en.checked; sc.name = nm.value; sc.at = at.value; sc.minutes = +$('.dur', row).value; sc.repeat = $('.rep', row).value; save(); };
    [en, nm, at, $('.dur', row), $('.rep', row)].forEach((el) => el.addEventListener('change', upd));
    row.querySelector('.danger').onclick = async () => { if (await ask({ title: 'Remove this schedule?', text: 'Are you sure?', ok: 'Remove', danger: true })) { S.schedules.splice(i, 1); save(); paintSched(); } };
    box.append(row);
  });
}
$('#addSched').onclick = () => {
  const t = new Date(Date.now() + 3600000); t.setMinutes(0, 0, 0);
  const local = new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  S.schedules = [...(S.schedules || []), { id: Math.random().toString(36).slice(2), name: 'Recording', at: local, minutes: 30, repeat: 'once', enabled: true }];
  save(); paintSched();
};

// ---------- Facebook ----------
async function paintFb() {
  const st = await api.fbStatus();
  $('#fbStatus').textContent = st.name ? `Connected as ${st.name}${st.pages.length ? ` · Pages: ${st.pages.map((p) => p.name).join(', ')}` : ' · no Pages found'}` : 'Not connected (only needed for posting straight to a Page).';
  const gb = $('#fbGroups'), groups = S.facebook.groups || [];
  gb.innerHTML = groups.length ? '' : '<div class="s">No groups added.</div>';
  groups.forEach((g, i) => {
    const row = document.createElement('div'); row.className = 'mini-row';
    row.innerHTML = `<span>${esc(g.name)}</span><button class="btn ghost small danger">Remove</button>`;
    row.querySelector('button').onclick = async () => { if (await ask({ title: `Remove "${g.name}"?`, text: 'Are you sure?', ok: 'Remove', danger: true })) { S.facebook.groups.splice(i, 1); save(); paintFb(); } };
    gb.append(row);
  });
}
$('#fbConnect').onclick = async () => { const r = await api.fbConnect(); toast(r.error || `Connected${r.pages && r.pages.length ? `, ${r.pages.length} Page(s)` : ''}`, r.error ? 'error' : 'ok'); paintFb(); };
$('#fbDisconnect').onclick = async () => { if (await ask({ title: 'Disconnect Facebook?', text: 'Are you sure?', ok: 'Disconnect', danger: true })) { await api.fbDisconnect(); paintFb(); } };
$('#fbAddGroup').onclick = async () => {
  const url = await ask({ title: "Paste the group's address (https://www.facebook.com/groups/…)", input: '' }); if (!url) return;
  if (!/^https:\/\/(www\.|m\.)?facebook\.com\/groups\//i.test(url)) return toast('That is not a Facebook group address', 'error');
  const name = await ask({ title: 'Name for this group', input: '' }) || url;
  S.facebook.groups = [...(S.facebook.groups || []), { name, url }]; save(); paintFb();
};
let shareFile = null, shareTarget = 'page';
async function openShare(f) {
  shareFile = f; $('#shareModal').hidden = false; $('#shareProg').hidden = true; $('#shareInfo').textContent = '';
  const st = await api.fbStatus();
  $('#sharePage').innerHTML = st.pages.length ? st.pages.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('') : '<option value="">No Page connected (Settings → Sharing)</option>';
  $('#shareGroup').innerHTML = (S.facebook.groups || []).length ? S.facebook.groups.map((g, i) => `<option value="${i}">${esc(g.name)}</option>`).join('') : '<option value="">No groups added (Settings → Sharing)</option>';
  setShareTarget(st.pages.length ? 'page' : 'profile');
}
function setShareTarget(t) {
  shareTarget = t; $$('#shareTarget button').forEach((b) => b.classList.toggle('on', b.dataset.v === t));
  $('#sharePageBox').hidden = t !== 'page'; $('#shareGroupBox').hidden = t !== 'group';
  $('#shareInfo').textContent = t === 'page' ? 'Uploads straight to your Page.' : shareFile && shareFile.type === 'video'
    ? 'Facebook opens. The video is shown in its folder: drag it into the post box.' : 'Facebook opens with the screenshot copied: click the post box and press Ctrl+V.';
}
$$('#shareTarget button').forEach((b) => (b.onclick = () => setShareTarget(b.dataset.v)));
$('#shareGo').onclick = async () => {
  if (shareTarget === 'page') {
    const id = $('#sharePage').value; if (!id) return toast('Connect Facebook in Settings → Sharing first', 'error');
    $('#shareProg').hidden = false; $('#shareBar').style.width = '3%'; $('#shareInfo').textContent = 'Uploading…';
    const r = await api.fbPage(shareFile.file, id, $('#shareMsg').value);
    if (r.error) { $('#shareInfo').textContent = 'Could not share: ' + r.error; return; }
    $('#shareBar').style.width = '100%'; toast('Shared to your Page', 'ok'); closeModals();
  } else {
    const g = shareTarget === 'group' ? (S.facebook.groups || [])[+$('#shareGroup').value] : null;
    if (shareTarget === 'group' && !g) return toast('Add a group in Settings → Sharing first', 'error');
    await api.fbComposer(shareFile.file, g ? g.url : ''); closeModals();
  }
};
api.on('fb-progress', (pc) => { $('#shareBar').style.width = pc + '%'; $('#shareInfo').textContent = `Uploading… ${pc}%`; });

let licShown = '';
const showLic = async (kind) => { const t = $('#licText'); if (!t.hidden && licShown === kind) { t.hidden = true; return; } t.textContent = kind === 'lic' ? await api.licenses() : await api.legalText(kind); licShown = kind; t.hidden = false; };
$('#licBtn').onclick = () => showLic('lic');
$('#eulaBtn').onclick = () => showLic('eula');
$('#tosBtn').onclick = () => showLic('terms');
// ---------- private apps: blurred or covered in captures ----------
(() => {
  const paint = () => {
    const box = $('#privList'); if (!box || !S) return;
    const list = (S.privacy && S.privacy.apps) || [];
    box.innerHTML = list.length ? list.map((n, i) => `<span class="chip">${esc(n)}<button data-i="${i}" title="Remove">✕</button></span>`).join('') : '<span class="hint">No private apps yet.</span>';
    $$('button', box).forEach((b) => (b.onclick = () => { S.privacy.apps.splice(+b.dataset.i, 1); save(); paint(); }));
  };
  const fill = async () => {
    const apps = await api.appsList().catch(() => []);
    const names = [...new Set(apps.map((a) => a.name))].filter((n) => !/^(Reelix Pro|explorer|ApplicationFrameHost|TextInputHost|SystemSettings)$/i.test(n)).sort();
    $('#privAdd').innerHTML = '<option value="">Add a running app…</option>' + names.map((n) => `<option>${esc(n)}</option>`).join('');
  };
  const wait = setInterval(() => {
    if (!S || !$('#privAdd')) return; clearInterval(wait);
    S.privacy = S.privacy || { stats: false }; S.privacy.apps = S.privacy.apps || []; S.privacy.mode = S.privacy.mode || 'blur';
    $('#privAdd').onchange = () => { const n = $('#privAdd').value; if (!n) return; if (!S.privacy.apps.some((x) => x.toLowerCase() === n.toLowerCase())) S.privacy.apps.push(n); save(); $('#privAdd').value = ''; paint(); };
    $('#privRefresh').onclick = fill;
    paint(); fill();
    document.addEventListener('reelix-settings-replaced', paint);
  }, 300);
})();
window.__reelixReplaceSettings = (n) => { S = n; bindAll(); document.dispatchEvent(new Event('reelix-settings-replaced')); }; window.__reelixBind = () => bindAll(); window.__reelixClose = () => closeModals(); window.__reelixFileUrl = fileUrl; window.__reelixPretty = (k) => pretty(k); window.__reelixSettings = () => S; window.__reelixSave = () => save(); window.__reelixAsk = (o) => ask(o); window.__reelixToast = (t, k, ms) => toast(t, k, ms);
// ---------- boot ----------
function buildSounds() {
  // 10 shutter + 10 record sounds as tiles; each has its own on/off switch (off keeps your last choice)
  const G = S.general;
  if (G.lastCaptureSound == null) G.lastCaptureSound = G.captureSound >= 0 ? G.captureSound : 0;
  if (G.lastRecordSound == null) G.lastRecordSound = G.recordSound >= 0 ? G.recordSound : 0;
  const playCap = (i) => { ReelixSounds.playCapture(i, G.soundVolume); ReelixFx.screenshot(); };
  const playRec = (i) => { ReelixSounds.playRecord(i, true, G.soundVolume); setTimeout(() => ReelixSounds.playRecord(i, false, G.soundVolume), 900); };
  function paint(kind) {
    const cap = kind === 'cap', key = cap ? 'captureSound' : 'recordSound', last = cap ? 'lastCaptureSound' : 'lastRecordSound';
    const on = G[key] >= 0, cur = on ? G[key] : G[last], names = cap ? ReelixSounds.capture : ReelixSounds.record;
    $(cap ? '#capSoundOn' : '#recSoundOn').checked = on; $(cap ? '#capSoundState' : '#recSoundState').textContent = on ? 'On' : 'Off';
    const grid = $(cap ? '#capSoundGrid' : '#recSoundGrid'); grid.classList.toggle('off', !on);
    grid.innerHTML = names.map((n, i) => `<button class="snd ${i === cur ? 'on' : ''}" data-i="${i}"><span class="snd-n">${i + 1}</span><span class="snd-t">${n}</span><svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg></button>`).join('');
    $$('.snd', grid).forEach((b) => (b.onclick = () => { const i = +b.dataset.i; G[last] = i; G[key] = i; save(); paint(kind); cap ? playCap(i) : playRec(i); }));
  }
  $('#capSoundOn').onchange = () => { G.captureSound = $('#capSoundOn').checked ? G.lastCaptureSound : -1; save(); paint('cap'); if (G.captureSound >= 0) playCap(G.captureSound); };
  $('#recSoundOn').onchange = () => { G.recordSound = $('#recSoundOn').checked ? G.lastRecordSound : -1; save(); paint('rec'); if (G.recordSound >= 0) playRec(G.recordSound); };
  paint('cap'); paint('rec');
}
function buildAll() {
  buildSounds();
  buildResTiles(); buildFmtTiles(); buildDisplays(); looks();
  segPaint.wm = seg('#wmType', 'watermark.type', wmPreview);
  seg('#targetSeg', 'video.target', () => { if (S.video.target === 'window') loadWindows(); });
  seg('#themeSeg', 'general.themeMode', async () => applyTheme(await api.theme()));
  paintBlur(); paintSched(); paintFb(); paintTimelapse();
  const paintWin = (m) => $$('#winSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === (m || S.general.windowMode || 'windowed')));
  $$('#winSeg button').forEach((b) => (b.onclick = async () => { S.general.windowMode = await api.windowMode(b.dataset.v); paintWin(); }));
  api.on('window-mode', (m) => { S.general.windowMode = m; paintWin(m); document.body.dataset.win = m; });
  document.body.dataset.win = S.general.windowMode || 'windowed'; paintWin();
  addEventListener('keydown', async (e) => {
    if (listening) return;
    if (e.key === 'F11') { e.preventDefault(); S.general.windowMode = await api.windowMode(S.general.windowMode === 'fullscreen' ? 'windowed' : 'fullscreen'); paintWin(); }
    if (e.key === 'Escape' && S.general.windowMode === 'fullscreen' && $$('.modal').every((m) => m.hidden)) { S.general.windowMode = await api.windowMode('windowed'); paintWin(); }
  });
  const paintPerf = () => { const on = !!S.perf.enabled; $$('#perfSeg button').forEach((b) => b.classList.toggle('on', (b.dataset.v === 'on') === on)); $('#perfOpts').hidden = !on; };
  $$('#perfSeg button').forEach((b) => (b.onclick = () => { S.perf.enabled = b.dataset.v === 'on'; paintPerf(); save(); }));
  paintPerf();
  posGrid('#posGrid', 'watermark.position'); posGrid('#posGrid2', 'watermark.textPosition'); posGrid('#camPos', 'webcam.position', true);
  refresh();
}
(async function boot() {
  INIT = await api.init(); S = INIT.settings; ENC = INIT.encoders || {};
  applyTheme(await api.theme());
  $('#ver').textContent = 'v' + INIT.version; $('#curVer').textContent = INIT.version; $('#curVer2').textContent = 'v' + INIT.version;
  bindAll(); buildAll(); setCapMode(S.general.captureMode || 'video'); go('home'); showLicense(INIT.license);
  $('#accelSel').addEventListener('change', buildEncoders);
  $$('[data-bind="video.codec"],[data-bind="video.display"]').forEach((el) => el.addEventListener('change', () => { buildEncoders(); buildResTiles(); }));
  $$('[data-bind="image.format"]').forEach(() => buildFmtTiles());
  api.on('encoders', (d) => { ENC = d; buildEncoders(); });
  api.on('win-state', () => {});
  const rs = await api.replayStatus(); $('#replayLive').hidden = !rs.on;
  setInterval(() => { if (S.watermark.timestamp) wmPreview(); }, 1000);
})();

// ---------- automatic cleanup + settings export / import ----------
(function () {
  const info = () => { const c = S.storage.cleanup || {}; $('#cleanInfo').textContent = c.lastRun ? `Last run ${new Date(c.lastRun).toLocaleString()}` : ''; };
  const loadUsage = async () => { try { const u = await api.storageUsage(); if ($('#storMedia')) $('#storMedia').textContent = fmtBytes(u.media || 0); if ($('#storCache')) $('#storCache').textContent = fmtBytes(u.cache || 0); } catch (_) {} };
  loadUsage();
  if ($('#clearCache')) $('#clearCache').onclick = async () => { await api.clearCache(); toast(T('Cache cleared'), 'ok'); loadUsage(); };
  $('#cleanNow').onclick = async () => {
    const c = S.storage.cleanup || {};
    if (!c.byAge && !c.bySpace) return toast('Turn on at least one of the two cleanup rules first', 'info');
    if (!(await ask({ title: 'Clean up now?', text: 'Captures that match your cleanup rules will be moved to the Recycle Bin.', ok: 'Clean up' }))) return;
    const r = await api.cleanupNow(); if (r && r.error) return toast(r.error, 'error');
    c.lastRun = Date.now(); info();
    toast(r && r.moved ? `${r.moved} moved to the Recycle Bin (${(r.freed / 1073741824).toFixed(1)} GB freed)` : 'Nothing to clean up', 'ok');
  };
  api.on('cleanup-done', (d) => { LIB.filesGone(d.files || []); loadRecent(); });
  document.querySelector('.nav[data-page="storage"]').addEventListener('click', info);
  $('#setExport').onclick = async () => { const f = await api.settingsExport(); if (f) toast('Settings exported', 'ok'); };
  $('#setImport').onclick = async () => {
    if (!(await ask({ title: 'Import settings?', text: 'Your current settings, albums, tags and live projects will be replaced by the ones in the file. Reelix Pro restarts afterwards.', ok: 'Import' }))) return;
    const r = await api.settingsImport(); if (!r) return; if (r.error) return toast(r.error, 'error');
    toast('Settings imported. Restarting…', 'ok');
  };
})();

// the overlay-capture choice appears on four pages: keep every copy in step
$$('[data-bind="general.overlayCapture"]').forEach((el) => el.addEventListener('change', () => { $$('[data-bind="general.overlayCapture"]').forEach((o) => { if (o !== el) o.value = el.value; }); }));

// Capture page: Video / Screenshots switch
$$('#capMode button').forEach((b) => (b.onclick = () => { setCapMode(b.dataset.v); save(); }));
window.__reelixGo = (p) => go(p);

// ---------- What's new (Updates page): dropdown with the latest version and the 5 before it ----------
(function () {
  let CL = null, pick = null;
  const esc2 = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const lang = () => { const l = (window.i18n && window.i18n.lang) || 'en'; return ['da', 'de', 'es', 'fr'].includes(l) ? l : 'en'; };
  const fmtDate = (d) => { try { return new Date(d + 'T12:00:00').toLocaleDateString(lang() === 'en' ? undefined : lang(), { day: 'numeric', month: 'long', year: 'numeric' }); } catch (_) { return d; } };
  function tag(e, i) { const t = []; if (i === 0) t.push('<em class="wn-tag new">Latest</em>'); if (CL && e.version === CL.current) t.push('<em class="wn-tag you">Installed</em>'); return t.join(''); }
  function label(e, i) { return `<b>Version ${esc2(e.version)}</b>${tag(e, i)}<span class="wn-date">${esc2(fmtDate(e.date))}</span>`; }
  function paint() {
    if (!CL || !CL.versions.length) { $('#wnCur').textContent = 'No release notes available'; $('#wnNotes').innerHTML = ''; return; }
    const i = Math.max(0, CL.versions.findIndex((e) => e.version === pick)), e = CL.versions[i]; pick = e.version;
    $('#wnCur').innerHTML = label(e, i);
    $('#wnNotes').innerHTML = (e.notes || []).map((n) => `<li data-noi18n>${esc2(n[lang()] || n.en)}</li>`).join('');
    $('#wnMenu').innerHTML = CL.versions.map((v, k) => `<button class="wn-opt ${v.version === pick ? 'on' : ''}" role="option" data-v="${esc2(v.version)}">${label(v, k)}</button>`).join('');
    $$('#wnMenu .wn-opt').forEach((b) => (b.onclick = () => { pick = b.dataset.v; close(); paint(); }));
  }
  const open = () => { $('#wnMenu').hidden = false; $('#wnBtn').setAttribute('aria-expanded', 'true'); $('#whatsNew').classList.add('open'); };
  const close = () => { $('#wnMenu').hidden = true; $('#wnBtn').setAttribute('aria-expanded', 'false'); $('#whatsNew').classList.remove('open'); };
  $('#wnBtn').onclick = (e) => { e.stopPropagation(); $('#wnMenu').hidden ? open() : close(); };
  addEventListener('mousedown', (e) => { if (!$('#whatsNew').contains(e.target)) close(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  async function load() { try { CL = await api.changelog(); } catch (_) { CL = null; } if (CL && !pick) pick = (CL.versions[0] || {}).version; paint(); }
  document.querySelector('.nav[data-page="update"]').addEventListener('click', load);
  load();
})();

// ---------- watermark animation: presets, settings and a live preview (same motion as in the video) ----------
(function () {
  const PRESETS = [
    ['none', 'Still', { in: 'none', loop: 'none', out: 'none', mode: 'always' }],
    ['fade', 'Soft fade', { in: 'fade', loop: 'none', out: 'fade', mode: 'always' }],
    ['slide', 'Slide & float', { in: 'slide', loop: 'float', out: 'slide', mode: 'always' }],
    ['pop', 'Pop & pulse', { in: 'pop', loop: 'pulse', out: 'pop', mode: 'always' }],
    ['bounce', 'Drop & bounce', { in: 'drop', loop: 'none', out: 'drop', mode: 'always' }],
    ['spin', 'Spin in', { in: 'spin', loop: 'swing', out: 'spin', mode: 'always' }],
    ['heart', 'Heartbeat', { in: 'pop', loop: 'heartbeat', out: 'pop', mode: 'always' }],
    ['broadcast', 'TV channel bug', { in: 'slide', loop: 'none', out: 'slide', mode: 'cycle', every: 30, show: 8 }],
    ['peek', 'Peek now and then', { in: 'rise', loop: 'float', out: 'rise', mode: 'cycle', every: 60, show: 5 }],
  ];
  const A = () => { S.watermark.anim = S.watermark.anim || { preset: 'none', in: 'none', loop: 'none', out: 'none', mode: 'always', every: 30, show: 8, speed: 1 }; return S.watermark.anim; };
  function paintPresets() {
    const a = A();
    $('#wmPresets').innerHTML = PRESETS.map(([id, name]) => `<button class="wm-pre ${a.preset === id ? 'on' : ''}" data-p="${id}"><span class="wm-pre-dot ${id}"></span>${name}</button>`).join('');
    $$('#wmPresets .wm-pre').forEach((b) => (b.onclick = () => { const p = PRESETS.find((x) => x[0] === b.dataset.p); Object.assign(A(), p[2], { preset: p[0] }); save(); bindAll(); paintPresets(); paintCyc(); t0 = performance.now(); }));
  }
  const paintCyc = () => $$('.wm-cyc').forEach((e) => (e.style.display = A().mode === 'cycle' ? '' : 'none'));
  $$('.wm-a').forEach((el) => el.addEventListener('change', () => { A().preset = 'custom'; save(); paintPresets(); paintCyc(); t0 = performance.now(); }));
  // the same maths as the video filter, in pixels of the preview
  const clip = (x, a, b) => Math.min(b, Math.max(a, x)), sm = (x) => x * x * (3 - 2 * x);
  function frame(t, kind, a, W, H, el) {
    const sp = clip(+a.speed || 1, 0.4, 2.5), D = 0.8 / sp, cyc = a.mode === 'cycle';
    const P = cyc ? Math.min(Math.max(4, +a.every || 30), Math.max((+a.show || 8) + 3, 8)) : 5, Sh = Math.min(P - 0.5, Math.max(1.5, +a.show || 8));
    const u = cyc ? t % P : (t % P) - 0.3;
    const inF = a.in || 'none', outF = cyc ? (a.out || 'none') : 'none';
    const pin = inF === 'none' ? (u >= 0 ? 1 : 0) : clip(u / D, 0, 1);
    const pout = !cyc ? 1 : outF === 'none' ? (u < Sh ? 1 : 0) : clip((Sh - u) / D, 0, 1);
    const ei = inF === 'none' ? pin : sm(pin), eo = !cyc || outF === 'none' ? pout : sm(pout);
    let al = ei * eo, dx = 0, dy = 0, ang = 0, sc = 1;
    const ww = el.offsetWidth || 60, sign = (S.watermark.position || 'br')[1] === 'l' ? -1 : 1;
    for (const [f, e, out] of [[inF, ei, false], [outF, eo, true]]) {
      if (f === 'slide') dx += sign * (1 - e) * (ww + W * 0.06);
      if (f === 'rise' || (f === 'pop' && kind === 'text')) dy += (out ? -1 : 1) * (1 - e) * H * 0.05;
      if (f === 'drop') dy += out ? (1 - e) * H * 0.08 : -H * 0.12 * (1 - e) * (1 - e) * Math.cos(e * Math.PI * 2.5);
      if (kind === 'logo' && f === 'pop') sc *= Math.max(0.02, e * (1 + 0.22 * Math.sin(e * Math.PI)));
      if (kind === 'logo' && f === 'spin') ang += (out ? 1 : -1) * (1 - e) * 2 * Math.PI;
    }
    const amp = H * 0.006, lp = a.loop || 'none';
    if (lp === 'pulse' || (lp === 'heartbeat' && kind === 'text')) al *= 0.7 + 0.3 * (0.5 + 0.5 * Math.cos(2 * Math.PI * t / 2.4));
    if (lp === 'float' || (lp === 'swing' && kind === 'text')) dy += amp * Math.sin(2 * Math.PI * t / 3.2);
    if (lp === 'wander') { dx += amp * 1.6 * Math.sin(2 * Math.PI * t / 7); dy += amp * Math.sin(2 * Math.PI * t / 3.5); }
    if (lp === 'swing' && kind === 'logo') ang += 0.12 * Math.sin(2 * Math.PI * t / 2.8);
    if (lp === 'heartbeat' && kind === 'logo') sc *= 1 + 0.08 * Math.pow(Math.max(0, Math.sin(2 * Math.PI * t / 1.3)), 4);
    el.style.transform = `${el.dataset.base || ''} translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px) rotate(${ang.toFixed(3)}rad) scale(${sc.toFixed(3)})`;
    el.style.opacity = String((S.watermark.opacity ?? 0.8) * al);
  }
  let t0 = performance.now();
  (function loop(now) {
    requestAnimationFrame(loop);
    if (!S || !S.watermark || !$('section[data-page="watermark"]').classList.contains('active')) return;
    const a = A(), box = $('#wmPreview'), W = box.clientWidth || 600, H = W * 9 / 16, t = (now - t0) / 1000;
    const still = (a.in || 'none') === 'none' && (a.loop || 'none') === 'none' && a.mode !== 'cycle';
    for (const [el, kind] of [[$('#wmText'), 'text'], [$('#wmLogo'), 'logo']]) {
      if (still) { el.style.transform = el.dataset.base || ''; el.style.opacity = String(S.watermark.opacity ?? 0.8); continue; }
      frame(t, kind, a, W, H, el);
    }
  })(performance.now());
  document.querySelector('.nav[data-page="watermark"]').addEventListener('click', () => { paintPresets(); paintCyc(); t0 = performance.now(); });
  setTimeout(() => { if (S) { paintPresets(); paintCyc(); } }, 0);
})();

// ---------- teleprompter, timer, QR reader ----------
(function () {
  let prT = 0;
  const prPaint = () => { $('#prText').value = S.prompter.text || ''; };
  $('#prText').addEventListener('input', () => { clearTimeout(prT); prT = setTimeout(() => { S.prompter.text = $('#prText').value; save(); api.prompterCmd('text'); }, 350); });
  $$('[data-bind^="prompter."]').forEach((el) => el.addEventListener('input', () => setTimeout(() => api.prompterCmd('cfg'), 60)));
  $('#prOpen').onclick = () => api.prompterToggle();
  api.on('prompter-state', (d) => { $('#prOpen').textContent = d.on ? 'Close teleprompter' : 'Open teleprompter'; $('#prOpen').classList.toggle('glow', d.on); });
  $('#tmOpen').onclick = () => api.timerToggle();
  $('#tmReset').onclick = () => api.timerCmd('reset');
  $$('[data-bind^="timer."]').forEach((el) => el.addEventListener('change', () => setTimeout(() => api.timerCmd('cfg'), 60)));
  api.on('timer-state', (d) => { $('#tmOpen').textContent = d.on ? 'Hide timer' : 'Show timer'; $('#tmOpen').classList.toggle('glow', d.on); });
  api.on('qr-result', async (r) => {
    if (r.link) { if (await ask({ title: 'QR code read and copied', text: r.text, ok: 'Open link' })) api.openExternal(r.text); }
    else toast('QR code copied: ' + r.text.slice(0, 80), 'ok', 5000);
  });
  window.__reelixPrPaint = prPaint; setTimeout(() => S && prPaint(), 0);
})();

// ---------- interface size ----------
function applyUiScale() { api.uiScale(S.general.uiScale || 1); }
$('#uiScale').addEventListener('change', () => setTimeout(applyUiScale, 30));
setTimeout(() => S && applyUiScale(), 0);

// ---------- shortcut cheat sheet: press ? ----------
(function () {
  const NAMES = { record: 'Start / stop recording', pause: 'Pause / resume', screenshot: 'Screenshot', region: 'Region screenshot', replay: 'Save instant replay', ocr: 'Copy text from the screen',
    scrollShot: 'Scrolling screenshot', windowShot: 'Window screenshot', picker: 'Colour picker', ruler: 'Ruler', timelapse: 'Timelapse', live: 'Go live / end stream', gameOverlay: 'In-game overlay', micMute: 'Mute microphone (Live)',
    marker: 'Add a marker', draw: 'Draw on screen', guide: 'Step-by-step guide', repeatShot: 'Repeat screenshots', prompter: 'Teleprompter', timer: 'On-screen timer', qr: 'Read a QR code', nextScene: 'Next scene', prevScene: 'Previous scene' };
  const box = document.createElement('div'); box.className = 'palette'; box.hidden = true; box.id = 'keysSheet';
  document.body.append(box);
  function open() {
    const h = S.hotkeys || {}, rows = Object.entries(NAMES).filter(([k]) => h[k]).map(([k, n]) => `<div class="ks-row"><span>${n}</span><kbd>${esc(pretty(h[k]))}</kbd></div>`).join('');
    box.innerHTML = `<div class="pal-box ks"><div class="ks-h"><b>Your shortcuts</b><span class="s">Work everywhere, even when Reelix is in the background</span></div><div class="ks-list">${rows || '<div class="s">No shortcuts set yet.</div>'}
      <div class="ks-row"><span>Command palette (inside Reelix)</span><kbd>Ctrl + K</kbd></div><div class="ks-row"><span>This list (inside Reelix)</span><kbd>?</kbd></div></div>
      <div class="pal-foot"><span>Change them under Settings → Hotkeys</span><span style="margin-left:auto">Esc to close</span></div></div>`;
    box.hidden = false;
  }
  box.addEventListener('mousedown', (e) => { if (e.target === box) box.hidden = true; });
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !box.hidden) { box.hidden = true; return; }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '') || (document.activeElement && document.activeElement.isContentEditable);
    if (e.key === '?' && !typing && !document.querySelector('.listening')) { e.preventDefault(); box.hidden ? open() : (box.hidden = true); }
  });
})();

// ---------- brand kit ----------
(function () {
  function paint() {
    const b = S.brand || {}; $('#brandLogoPath').textContent = b.logo || 'No logo selected';
    const pv = $('#brandPrev'); pv.style.background = `linear-gradient(135deg,${b.primary},${b.secondary})`; pv.style.color = b.text; pv.style.fontFamily = `"${b.font}",sans-serif`;
    $('b', pv).textContent = b.name || 'Your brand'; const im = $('img', pv); im.hidden = !b.logo; if (b.logo) im.src = fileUrl(b.logo);
  }
  $('#brandLogo').onclick = async () => { const f = await api.pickMedia('image'); if (!f) return; S.brand.logo = f; save(); paint(); };
  $('#brandApply').onclick = () => {
    const b = S.brand, w = S.watermark;
    if (b.name) w.text = '© ' + b.name; w.color = b.text && b.text.toLowerCase() !== '#000000' ? b.text : w.color;
    if (b.logo) { w.imagePath = b.logo; w.type = b.name ? 'both' : 'image'; } else w.type = 'text';
    w.enabled = true; save(); bindAll(); if (window.wmPreview) wmPreview(); toast('Watermark set from your brand kit', 'ok');
  };
  $$('[data-bind^="brand."]').forEach((el) => el.addEventListener('input', () => setTimeout(paint, 30)));
  document.querySelector('.nav[data-page="general"]').addEventListener('click', paint);
  window.__reelixBrand = () => S.brand;
})();

// ---------- phone remote + control API ----------
(function () {
  async function paint() {
    const r = S.remote || {}, on = r.enabled || r.api; $('#rmBox').hidden = !on; if (!on) return;
    const info = await api.remoteInfo(); if (!info) return;
    $('#rmUrl').textContent = r.enabled ? info.url : 'Turn on "Phone remote" to use it from your phone';
    $('#rmApiUrl').textContent = info.api;
    $('#rmActs').textContent = 'Actions: ' + info.actions.join(', ');
    $('#rmQr').hidden = !r.enabled; if (r.enabled) $('#rmQr').src = await api.remoteQr(info.url);
  }
  const restart = async () => { await api.remoteStart(); paint(); };
  for (const id of ['#rmLan', '#rmApi']) $(id).addEventListener('change', () => setTimeout(restart, 80));
  $('[data-bind="remote.port"]').addEventListener('change', () => setTimeout(restart, 80));
  $('#rmNewKey').onclick = async () => { const i = await api.remoteNewKey(); if (i) { toast('New secret key made. Old links no longer work.', 'ok'); paint(); } };
  document.querySelector('.nav[data-page="general"]').addEventListener('click', paint);
})();

// ---------- MIDI controller ----------
(function () {
  const ACTS = [['record', 'Start / stop recording'], ['pause', 'Pause / resume'], ['marker', 'Add a marker'], ['screenshot', 'Screenshot'], ['replay', 'Save instant replay'], ['live', 'Go live / end stream'],
    ['micMute', 'Mute microphone (Live)'], ['nextScene', 'Next scene'], ['prevScene', 'Previous scene'], ['prompter', 'Teleprompter'], ['prompterPause', 'Pause teleprompter'], ['timer', 'On-screen timer'], ['timerReset', 'Restart timer'], ['draw', 'Draw on screen']];
  let access = null, learn = null;
  const label = (m) => (m ? `${m.type === 'cc' ? 'Knob' : 'Pad'} ${m.num} · ch ${m.ch + 1}` : 'Not set');
  function paint() {
    const map = (S.midi && S.midi.map) || {};
    $('#midiMap').innerHTML = ACTS.map(([k, n]) => `<div class="hk"><span>${n}</span><button class="hk-btn ${learn === k ? 'listening' : ''}" data-midi="${k}">${learn === k ? 'Press a pad or key… (click to cancel)' : label(map[k])}</button></div>`).join('');
    $$('[data-midi]').forEach((b) => (b.onclick = () => { learn = learn === b.dataset.midi ? null : b.dataset.midi; paint(); }));
    $$('[data-midi]').forEach((b) => b.addEventListener('contextmenu', (e) => { e.preventDefault(); delete S.midi.map[b.dataset.midi]; save(); paint(); }));
    const n = access ? [...access.inputs.values()].length : 0;
    $('#midiState').textContent = !S.midi.enabled ? '' : !access ? 'MIDI is not available on this PC.' : n ? `${n} MIDI device${n > 1 ? 's' : ''} connected · right-click a button to clear it` : 'No MIDI device found. Plug one in.';
  }
  function onMsg(e) {
    const [st, num, val] = e.data, type = (st & 0xf0) === 0x90 ? 'note' : (st & 0xf0) === 0xb0 ? 'cc' : null, ch = st & 0x0f;
    if (!type || !val) return;   // note-off / knob at zero do nothing
    if (learn) { S.midi.map[learn] = { type, num, ch }; learn = null; save(); paint(); return; }
    if (!S.midi.enabled) return;
    for (const [k, m] of Object.entries(S.midi.map || {})) if (m && m.type === type && m.num === num && m.ch === ch) api.midiAction(k);
  }
  async function start() {
    if (!S.midi.enabled || access || !navigator.requestMIDIAccess) return paint();
    try { access = await navigator.requestMIDIAccess(); } catch (_) { access = null; }
    if (access) { const hook = () => { for (const i of access.inputs.values()) i.onmidimessage = onMsg; paint(); }; hook(); access.onstatechange = hook; }
    paint();
  }
  $('[data-bind="midi.enabled"]').addEventListener('change', () => setTimeout(start, 30));
  document.querySelector('.nav[data-page="general"]').addEventListener('click', () => { S.midi = S.midi || { enabled: false, map: {} }; S.midi.map = S.midi.map || {}; start(); });
  setTimeout(() => { if (S && S.midi && S.midi.enabled) start(); }, 1500);
})();

// ---------- audio-only recording (Capture → Audio) ----------
// Mixes the microphone and/or computer sound in the window, records it, then Reelix cleans it up and saves it.
async function audioToggle() {
  if (AUD.saving) return;
  if (AUD.on) return audioStop();
  const A = S.audio || {}; if (!A.mic && !A.system) return toast('Turn on Microphone or Computer sound first', 'info');
  try {
    const ac = new AudioContext({ sampleRate: 48000 }), dest = ac.createMediaStreamDestination(), an = ac.createAnalyser(); an.fftSize = 1024;
    const streams = [];
    if (A.mic) { const st = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: A.micDevice ? { exact: A.micDevice } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } }); streams.push(st); ac.createMediaStreamSource(st).connect(dest); }
    if (A.system) { const ds = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }); ds.getVideoTracks().forEach((t) => t.stop()); if (ds.getAudioTracks().length) { const st = new MediaStream(ds.getAudioTracks()); streams.push(st); ac.createMediaStreamSource(st).connect(dest); } }
    const src = ac.createMediaStreamSource(dest.stream); src.connect(an);
    const rec = new MediaRecorder(dest.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 256000 }), chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.start(500);
    Object.assign(AUD, { on: true, ac, rec, chunks, streams, an, t0: Date.now() });
    const buf = new Float32Array(1024);
    AUD.timer = setInterval(() => {
      $('#recTime').textContent = fmtT(Date.now() - AUD.t0);
      an.getFloatTimeDomainData(buf); let pk = 0; for (const v of buf) pk = Math.max(pk, Math.abs(v)); $('#audMeter').style.width = Math.min(100, pk * 140) + '%';
    }, 100);
    document.body.classList.add('recording'); paintRecLabel();
  } catch (e) { toast('Could not start the audio recording: ' + e.message, 'error'); }
}
async function audioStop() {
  const a = AUD; clearInterval(a.timer); a.on = false; a.saving = true; paintRecLabel();
  await new Promise((res) => { a.rec.onstop = res; a.rec.stop(); });
  a.streams.forEach((st) => st.getTracks().forEach((t) => t.stop())); a.ac.close().catch(() => {});
  document.body.classList.remove('recording'); $('#audMeter').style.width = '0';
  const blob = new Blob(a.chunks, { type: 'audio/webm' });
  const A = S.audio || {};
  const r = await api.audioSave(await blob.arrayBuffer(), { format: A.format, noise: A.noise, level: A.level, music: A.music, musicVolume: A.musicVolume });
  a.saving = false; paintRecLabel(); $('#recTime').textContent = '00:00:00';
  if (r && r.error) toast(r.error, 'error'); else { toast('Audio saved', 'ok'); loadRecent(); }
}
(function () {
  async function fillMics() {
    const ds = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'audioinput');
    $('#audMic').innerHTML = '<option value="">Default microphone</option>' + ds.filter((d) => d.deviceId && d.deviceId !== 'default').map((d) => `<option value="${d.deviceId}">${esc(d.label || 'Microphone')}</option>`).join('');
    $('#audMic').value = (S.audio && S.audio.micDevice) || '';
  }
  $('#audMic').onchange = () => { S.audio.micDevice = $('#audMic').value; save(); };
  const paintMusic = () => { $('#audMusicPath').textContent = (S.audio && S.audio.music) || 'No music'; $('#audMusicClear').hidden = !(S.audio && S.audio.music); };
  $('#audMusic').onclick = async () => { const m = await api.pickMedia('audio'); if (!m) return; S.audio.music = m; save(); paintMusic(); };
  $('#audMusicClear').onclick = () => { S.audio.music = ''; save(); paintMusic(); };
  document.addEventListener('reelix-capmode', (e) => { if (e.detail === 'audio') { fillMics(); paintMusic(); } });
})();

// ---------- game mode: instant replay + a game preset while a listed game is in front ----------
(function () {
  let active = null, before = null;
  const G = () => { S.game = S.game || { enabled: false, list: [], replay: true, preset: '' }; S.game.list = S.game.list || []; return S.game; };
  const norm = (n) => String(n || '').replace(/\.exe$/i, '').toLowerCase();
  function paint() {
    const g = G();
    $('#gameList').innerHTML = g.list.length ? g.list.map((n, i) => `<span class="chip">${esc(n)} <button class="link" data-gi="${i}" title="Remove">✕</button></span>`).join('') : '<span class="s">No games added yet</span>';
    $$('#gameList [data-gi]').forEach((b) => (b.onclick = () => { g.list.splice(+b.dataset.gi, 1); save(); paint(); }));
    const ps = (window.__reelixPresets && window.__reelixPresets()) || [];
    $('#gamePreset').innerHTML = '<option value="">Keep current settings</option>' + ps.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    $('#gamePreset').value = g.preset || '';
    $('#gameState').textContent = active ? `Game mode is on for ${active}.` : 'When one of these games starts, Reelix switches on instant replay and your game preset by itself, and switches back when you stop playing.';
  }
  async function fillApps() {
    const apps = await api.appsList().catch(() => []);
    const names = [...new Set(apps.map((a) => a.name))].filter((n) => !/^(Reelix Pro|explorer|ApplicationFrameHost|TextInputHost|SystemSettings|msedge|chrome|firefox)$/i.test(n)).sort();
    $('#gameAdd').innerHTML = '<option value="">Choose…</option>' + names.map((n) => `<option>${esc(n)}</option>`).join('');
  }
  $('#gameAdd').onchange = () => { const n = $('#gameAdd').value; if (!n) return; const g = G(); if (!g.list.some((x) => norm(x) === norm(n))) g.list.push(n); save(); $('#gameAdd').value = ''; paint(); };
  $('#gameRefresh').onclick = fillApps;
  $('#gamePreset').onchange = () => { G().preset = $('#gamePreset').value; save(); };
  document.addEventListener('reelix-capmode', (e) => { if (e.detail === 'video') { paint(); fillApps(); } });
  setInterval(async () => {
    const g = S && G(); if (!g || !g.enabled || !g.list.length) { if (active) leave(); return; }
    const fg = await api.foreground().catch(() => null); if (!fg) return;
    const hit = g.list.find((n) => norm(n) === norm(fg.process));
    if (hit && !active) {
      active = hit; before = { replay: !!S.replay.enabled, preset: S._presetId || '' };
      if (g.replay && !S.replay.enabled) { S.replay.enabled = true; save(); bindAll(); }
      let pn = null; if (g.preset && window.__reelixApplyPreset) pn = window.__reelixApplyPreset(g.preset);
      toast(`Game mode on for ${hit}${g.replay ? ' · instant replay ready' : ''}${pn ? ' · preset ' + pn : ''}`, 'ok', 5000); paint();
    } else if (!hit && active && !/^(Reelix Pro)$/i.test(fg.process || '')) {
      // a different app is in front: keep game mode for a moment in case you alt-tabbed out briefly
      leaveSoon();
    } else if (hit) clearTimeout(leaveSoon.t);
  }, 5000);
  function leaveSoon() { clearTimeout(leaveSoon.t); leaveSoon.t = setTimeout(leave, 60000); }
  function leave() {
    clearTimeout(leaveSoon.t); if (!active) return;
    if (before && !before.replay && S.replay.enabled) { S.replay.enabled = false; save(); bindAll(); }
    if (before && before.preset && window.__reelixApplyPreset && before.preset !== G().preset) window.__reelixApplyPreset(before.preset);
    toast(`Game mode off`, 'info', 3000); active = null; before = null; paint();
  }
})();

// ---------- Settings: buttons at the top that jump to each settings card ----------
(function () {
  const page = $('section[data-page="general"]'), nav = $('#setNav');
  let cards = [];
  function build() {
    cards = $$(':scope > .card', page).filter((c) => !c.hidden && c.querySelector('h3'));
    nav.innerHTML = '';
    let group = null;
    cards.forEach((c, i) => {
      // a small group label whenever a new section heading (General, Live & sharing, App …) starts
      let h = c.previousElementSibling; while (h && !h.matches('.sec-h, .card')) h = h.previousElementSibling;
      if (h && h.matches('.sec-h') && h !== group) { group = h; const g = document.createElement('span'); g.className = 'set-nav-g'; g.textContent = h.textContent; nav.append(g); }
      c.id = c.id || 'set-' + i;
      const b = document.createElement('button'); b.className = 'set-nav-b'; b.dataset.t = c.id;
      b.textContent = c.querySelector('h3').textContent.trim();
      b.onclick = () => { c.scrollIntoView({ behavior: 'smooth', block: 'start' }); c.classList.remove('set-flash'); void c.offsetWidth; c.classList.add('set-flash'); };
      nav.append(b);
    });
    page.style.setProperty('--setnav-h', nav.parentElement.offsetHeight + 16 + 'px'); setTimeout(arrows, 50);
  }
  // highlight the button of the card you are looking at
  const io = new IntersectionObserver((ents) => {
    for (const e of ents) if (e.isIntersecting) $$('.set-nav-b', nav).forEach((b) => {
      const on = b.dataset.t === e.target.id; b.classList.toggle('on', on);
      if (on) { const l = b.offsetLeft - nav.offsetLeft, r = l + b.offsetWidth; if (l < nav.scrollLeft || r > nav.scrollLeft + nav.clientWidth) nav.scrollTo({ left: l - nav.clientWidth / 3, behavior: 'smooth' }); }
    });
  }, { rootMargin: '-30% 0px -60% 0px' });
  // one row that scrolls sideways: arrows appear only when there is more to see in that direction
  const arrows = () => {
    const max = nav.scrollWidth - nav.clientWidth - 2;
    $('#snLeft').classList.toggle('show', nav.scrollLeft > 2); $('#snRight').classList.toggle('show', nav.scrollLeft < max);
    $('#snLeft').classList.toggle('end', nav.scrollLeft <= 2); $('#snRight').classList.toggle('end', nav.scrollLeft >= max);
  };
  const step = (d) => nav.scrollBy({ left: d * Math.max(200, nav.clientWidth * 0.6), behavior: 'smooth' });
  $('#snLeft').onclick = () => step(-1); $('#snRight').onclick = () => step(1);
  nav.addEventListener('scroll', arrows, { passive: true });
  nav.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); nav.scrollBy({ left: e.deltaY }); } }, { passive: false });
  new ResizeObserver(arrows).observe(nav);
  function watch() { io.disconnect(); cards.forEach((c) => io.observe(c)); }
  document.querySelector('.nav[data-page="general"]').addEventListener('click', () => setTimeout(() => { build(); watch(); }, 30));
  setTimeout(() => { build(); watch(); }, 500);
})();

// leave the backup video full screen with Esc (or when the viewer closes)
addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('video-fs')) { document.body.classList.remove('video-fs'); $$('.video-fs-host').forEach((m) => m.classList.remove('video-fs-host')); api.videoFs(false); } }, true);

// ---------- Help & support: e-mail the logs ----------
(function () {
  api.supportAddress().then((a) => { $('#supAddr').textContent = a || ''; });
  const opts = () => ({ note: $('#supNote').value.trim(), withSettings: $('#supSettings').checked });
  $('#supSend').onclick = async () => {
    const b = $('#supSend'); b.disabled = true; b.textContent = 'Collecting logs…';
    const r = await api.supportSend(opts()); b.disabled = false; b.textContent = 'Email logs to support';
    if (!r || r.error) return toast((r && r.error) || 'Could not prepare the e-mail', 'error');
    toast(r.attachByHand ? 'A new mail is open. Attach the log file shown in the folder, then press Send.' : 'Your mail program has the logs attached. Press Send to send them.', 'ok', 9000);
  };
  $('#supSave').onclick = async () => { const r = await api.supportSave(opts()); if (r && r.error) toast(r.error, 'error'); else if (r) toast('Logs saved', 'ok'); };
  $('#supFolder').onclick = () => api.supportFolder();
})();

// ---------- ideas & feedback, anonymous statistics ----------
(function () {
  $('#fbSend').onclick = async () => { const t = $('#fbText').value.trim(); if (!t) return toast('Write a message first', 'error');
    const r = await api.supportFeedback({ type: $('#fbType').value, text: t }); if (r && r.error) return toast(r.error, 'error');
    toast('A new mail is open with your message. Press Send to send it.', 'ok', 8000); };
  $('#statsForget').onclick = async () => { await api.statsForget(); toast('Your statistics ID was reset', 'ok'); };
})();

// ---------- background picker (Settings → Appearance) ----------
(function () {
  const BG = window.ReelixBackgrounds; if (!BG) return;
  const box = $('#bgPicker'); let stops = [];
  const cur = () => (S && S.general && S.general.background) || 'dots';
  function paint() {
    stops.forEach((f) => f()); stops = [];
    box.innerHTML = BG.list().map((b) => `<button class="bg-tile ${b.id === cur() ? 'on' : ''}" data-bg="${b.id}" title="${b.name}"><canvas width="160" height="90"></canvas><span>${b.name}</span></button>`).join('');
    box.querySelectorAll('.bg-tile').forEach((t) => {
      stops.push(BG.preview(t.querySelector('canvas'), t.dataset.bg));
      t.onclick = () => { if (!S) return; S.general.background = t.dataset.bg; save(); BG.set(t.dataset.bg); box.querySelectorAll('.bg-tile').forEach((x) => x.classList.toggle('on', x === t)); };
    });
  }
  // settings load a moment after start: apply the saved background as soon as they are there
  (function wait() { if (S && S.general) BG.set(cur()); else setTimeout(wait, 100); })();
  // previews only run while the Settings page is open
  const pg = $('section[data-page="general"]');
  if (pg.classList.contains('active')) paint();
  new MutationObserver(() => { if (pg.classList.contains('active')) { if (!stops.length) paint(); } else { stops.forEach((f) => f()); stops = []; } }).observe(pg, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('reelix-settings-replaced', () => BG.set(cur()));
})();

// ---------- changes made from the in-game overlay ----------
api.on('settings-patch', (d) => { if (!d || !d.path || !S) return; set(d.path, d.value); bindAll(); save(); });
api.on('go-page', (p) => { if (p) go(p); });

// ---------- shortcuts another app already uses: one clear notice, a one-click fix, and red marks under Hotkeys ----------
const HK_NAMES = { record: 'Start / stop recording', pause: 'Pause / resume', screenshot: 'Screenshot', region: 'Region screenshot', replay: 'Save instant replay', ocr: 'Copy text from the screen',
  scrollShot: 'Scrolling screenshot', windowShot: 'Window screenshot', picker: 'Colour picker', ruler: 'Ruler', timelapse: 'Timelapse', live: 'Go live / end stream', micMute: 'Mute microphone (Live)', gameOverlay: 'In-game overlay',
  marker: 'Add a marker', draw: 'Draw on screen', guide: 'Step-by-step guide', repeatShot: 'Repeat screenshots', prompter: 'Teleprompter', timer: 'On-screen timer', qr: 'Read a QR code', nextScene: 'Next scene', prevScene: 'Previous scene' };
let hkBusy = false;
async function hotkeyConflicts(list) {
  if (hkBusy || !list || !list.length) return; hkBusy = true;
  const lines = list.map((c) => `• ${pretty(c.acc)} (${HK_NAMES[c.action] || c.action})${c.owner ? ' is probably used by ' + c.owner : ''}`).join('\n');
  const yes = await ask({ title: 'Some shortcuts are taken by another app',
    text: `${lines}\n\nWindows lets only one app own a shortcut. Reelix can pick free shortcuts for these now, or you can change them under Settings → Hotkeys, or turn the shortcut off in the other app. Reelix keeps trying in the background, so they start working by themselves once the other app lets go.`,
    ok: 'Pick free shortcuts for me' });
  hkBusy = false;
  if (!yes) { markHotkeys(); return; }
  const r = await api.hotkeyFix(list.map((c) => c.action));
  if (r && r.hotkeys) { S.hotkeys = r.hotkeys; bindAll(); refresh(); }
  const n = Object.keys((r && r.fixed) || {}).length;
  toast(n ? `${n} shortcut${n > 1 ? 's' : ''} changed: ${Object.entries(r.fixed).map(([a, k]) => `${HK_NAMES[a] || a} → ${pretty(k)}`).join(', ')}` : 'No free shortcut was found. Please choose one under Settings → Hotkeys.', n ? 'ok' : 'error', 9000);
  markHotkeys();
}
async function markHotkeys() {
  const bad = (await api.hotkeyStatus().catch(() => ({}))) || {};
  $$('[data-hk]').forEach((b) => { const on = !!bad[b.dataset.hk]; b.classList.toggle('hk-bad', on); b.title = on ? 'Another app is using this shortcut. Click to choose another.' : ''; });
}
window.__reelixMarkHotkeys = markHotkeys;
api.on('hotkey-conflicts', (c) => hotkeyConflicts(c));
setTimeout(markHotkeys, 5000);

// ---------- interrupted recordings: offered once after start ----------
(function () {
  let items = [];
  const fmt = (b) => (b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1048576)) + ' MB');
  function show(list) {
    items = list || []; if (!items.length) return;
    $('#rcvList').innerHTML = items.map((r) => `<div class="rcv-item"><b>${new Date(r.when).toLocaleString()}</b><span class="s">${fmt(r.size)}</span></div>`).join('');
    $('#rcvSave').textContent = items.length > 1 ? `Save all ${items.length}` : 'Save the recording';
    $('#recoverModal').hidden = false;
  }
  const hide = () => { $('#recoverModal').hidden = true; };
  $('#rcvLater').onclick = hide; $('#rcvLater2').onclick = hide;
  $('#rcvDel').onclick = async () => {
    if (!(await ask({ title: 'Delete the interrupted recording?', text: 'It cannot be brought back afterwards.', ok: 'Delete', danger: true }))) return show(items);
    for (const r of items) await api.recoveryDiscard(r.id); hide(); toast('Deleted', 'ok');
  };
  $('#rcvSave').onclick = async () => {
    hide(); let n = 0;
    for (const r of items) { const res = await api.recoverySave(r.id); if (res && res.error) toast(res.error, 'error', 9000); else { n++; if (res.soundLost) toast('The video was saved, but its sound could not be recovered.', 'error', 9000); } }
    if (n) { toast(n > 1 ? `${n} recordings saved to your videos` : 'The recording was saved to your videos', 'ok'); loadRecent(); }
  };
  api.on('recovery-found', show);
})();

// ---------- per-game profiles ----------
api.on('settings-apply', (d) => { if (!d || !S) return; for (const [k, v] of Object.entries(d)) S[k] = JSON.parse(JSON.stringify(v)); bindAll(); if (typeof buildAll === 'function') buildAll(); save(); });
(function () {
  const P = () => { S.profiles = S.profiles || { enabled: true, list: [], active: null }; S.profiles.list = S.profiles.list || []; return S.profiles; };
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function paint() {
    if (!S) return; const p = P(), box = $('#profList');
    box.innerHTML = p.list.length ? p.list.map((x) => `<div class="prof-row" data-id="${x.id}"><b>${esc(x.name)}</b>${p.active && p.active.id === x.id ? '<span class="chip on">In use</span>' : ''}
      <span class="s">${esc(x.game)}.exe · ${(x.data.video && x.data.video.resolution) || ''} ${(x.data.video && x.data.video.fps) || ''} fps</span>
      <label class="tg"><input type="checkbox" data-on ${x.enabled !== false ? 'checked' : ''}><i></i></label>
      <button class="btn ghost small" data-up>Update with current settings</button><button class="tbtn" data-del title="Remove">✕</button></div>`).join('') : '<p class="s">No game profiles yet.</p>';
    box.querySelectorAll('.prof-row').forEach((r) => {
      const x = p.list.find((y) => y.id === r.dataset.id);
      r.querySelector('[data-on]').onchange = (e) => { x.enabled = e.target.checked; save(); };
      r.querySelector('[data-up]').onclick = async () => {
        if (p.active && p.active.id === x.id) { x.data = await api.profileSnapshot(); save(); return toast('Profile updated', 'ok'); }
        x.data = await api.profileSnapshot(); save(); paint(); toast(`${x.name} profile updated with your current settings`, 'ok');
      };
      r.querySelector('[data-del]').onclick = async () => { if (!(await ask({ title: `Remove the ${x.name} profile?`, text: 'Are you sure?', ok: 'Remove', danger: true }))) return;
        p.list = p.list.filter((y) => y.id !== x.id); save(); paint(); };
    });
  }
  async function loadApps() {
    const apps = await api.appsList().catch(() => []);
    $('#profAdd').innerHTML = '<option value="">Choose a running game…</option>' + (apps || []).filter((a) => !/^reelix pro$/i.test(a.name)).map((a) => `<option value="${esc(a.name)}">${esc(a.name)}${a.title ? ' — ' + esc(String(a.title).slice(0, 40)) : ''}</option>`).join('');
  }
  $('#profAdd').onchange = async () => {
    const n = $('#profAdd').value; if (!n) return; $('#profAdd').value = '';
    const p = P(), game = n.toLowerCase();
    if (p.list.some((x) => x.game === game)) return toast('This game already has a profile. Use "Update with current settings".', 'error');
    p.list.push({ id: 'p' + Date.now().toString(36), name: n, game, enabled: true, data: await api.profileSnapshot() }); save(); paint();
    toast(`Profile for ${n} created from your current settings`, 'ok');
  };
  $('#profRefresh').onclick = loadApps;
  const pg = $('section[data-page="general"]');
  new MutationObserver(() => { if (pg.classList.contains('active')) { paint(); loadApps(); } }).observe(pg, { attributes: true, attributeFilter: ['class'] });
  api.on('settings-apply', () => setTimeout(paint, 50));
})();

// ---------- Send to Discord ----------
$('#dcTest').onclick = async () => { const r = await api.discordTest(($('#dcUrl').value || '').trim()); toast(r && r.ok ? 'Test message sent to Discord' : (r && r.error) || 'Could not reach Discord', r && r.ok ? 'ok' : 'error', 9000); };

// a small chooser built on the ask dialog: numbered options, the user picks one
/** A small window with one button per choice. -> the chosen value, or null */
function pickOne(title, opts) {
  return new Promise((res) => {
    const m = document.createElement('div'); m.className = 'modal pick-modal';
    m.innerHTML = `<div class="modal-box narrow"><div class="modal-h"><b>${esc(T(title))}</b><button class="icon-x">✕</button></div><div class="pick-list">${opts.map(([v, l], i) => `<button class="btn ghost" data-i="${i}">${esc(T(l))}</button>`).join('')}</div></div>`;
    document.body.append(m);
    const done = (v) => { m.remove(); document.removeEventListener('keydown', key); res(v); };
    const key = (e) => { if (e.key === 'Escape') done(null); };
    document.addEventListener('keydown', key);
    $('.icon-x', m).onclick = () => done(null);
    m.addEventListener('click', (e) => { if (e.target === m) done(null); });
    $$('.pick-list button', m).forEach((b) => (b.onclick = () => done(opts[+b.dataset.i][0])));
  });
}

// ---------- game session summary ----------
api.on('session-summary', (d) => {
  if (!d) return;
  const h = Math.floor(d.minutes / 60), m = d.minutes % 60;
  $('#sesTitle').textContent = `${d.game}: session finished`;
  const stat = (k, v) => `<div class="ses-st"><span>${k}</span><b>${v}</b></div>`;
  $('#sesStats').innerHTML = stat('Played', h ? `${h} h ${m} min` : `${m} min`) + stat('Average FPS', d.fps != null ? d.fps : '–') + stat('Lowest FPS', d.low != null ? d.low : '–') + stat('Clips', d.clips.length) + stat('Screenshots', d.shots.length);
  const files = [...d.clips, ...d.shots].slice(0, 8);
  $('#sesShots').innerHTML = files.map((f) => /\.(png|jpe?g|webp|bmp)$/i.test(f) ? `<img src="${fileUrl(f)}" title="${f.split(/[\\/]/).pop()}" data-f="${encodeURIComponent(f)}">` : `<span class="ses-vid" data-f="${encodeURIComponent(f)}" title="${f.split(/[\\/]/).pop()}">▶</span>`).join('');
  $$('#sesShots [data-f]').forEach((e) => (e.onclick = () => api.openPath ? api.openPath(decodeURIComponent(e.dataset.f)) : null));
  $('#sesGallery').onclick = () => { $('#sessionModal').hidden = true; go('gallery'); };
  $('#sessionModal').hidden = false;
});

// ---------- battery mode: pause the animated background on battery ----------
(function () {
  let onBat = false;
  function apply() {
    const BG = window.ReelixBackgrounds; if (!BG || !S) return;
    const b = S.battery || {}, pause = onBat && b.enabled !== false && !b.background;
    BG.set(pause ? 'off' : (S.general.background || 'dots'));
    const el = $('#powerNow'); if (el) el.textContent = onBat ? 'On battery now' : 'Plugged in';
  }
  api.on('power', (d) => { onBat = !!(d && d.battery); apply(); });
  (function wait() { if (S && S.general) api.powerState().then((d) => { onBat = !!(d && d.battery); apply(); }).catch(() => {}); else setTimeout(wait, 200); })();
  document.addEventListener('reelix-settings-saved', apply);
  window.__reelixBatteryApply = apply;
})();

// ---------- automatic settings backup ----------
(function () {
  const where = () => { if (!S) return; const b = (S.storage && S.storage.backup) || {}; $('#bkWhere').textContent = `${b.dir || 'Documents\\Reelix Pro backups'}${b.last ? ' · last backup ' + new Date(b.last).toLocaleDateString() : ''}`; };
  $('#bkPick').onclick = async () => { const d = await api.pickFolder(S.storage.backup.dir || ''); if (d) { S.storage.backup.dir = d; save(); where(); } };
  $('#bkNow').onclick = async () => { const r = await api.backupNow(); if (r && r.error) return toast(r.error, 'error'); toast('Settings backed up', 'ok'); setTimeout(where, 500); };
  $('#bkOpen').onclick = async () => { const r = await api.backupNow(); if (r && r.file) api.showInFolder ? api.showInFolder(r.file) : null; setTimeout(where, 500); };
  const pg = $('section[data-page="general"]');
  new MutationObserver(() => { if (pg.classList.contains('active')) where(); }).observe(pg, { attributes: true, attributeFilter: ['class'] });
})();

// ---------- what is slowing the recording ----------
api.on('slowdown', (d) => { if (d) toast(`${d.why} ${d.fix}`, 'error', 14000); });

// ---------- Settings → Share links ----------
(function () {
  const show = () => { if (!S) return; const t = (S.share && S.share.target) || 'off'; $('#slSyno').hidden = t !== 'synology'; $('#slDav').hidden = t !== 'webdav'; $('#slCloud').hidden = !['dropbox', 'onedrive', 'gdrive'].includes(t);
    $$('#slCloud [data-app]').forEach((d) => (d.hidden = d.dataset.app !== t));
    if (['dropbox', 'onedrive', 'gdrive'].includes(t)) api.shareAvailable().then((a) => { const on = a && a[t]; $('#slSignin').disabled = !on; const c = S.share.cloud && S.share.cloud[t];
      $('#slCloudState').textContent = !on ? 'Enter your app key above first.' : c && c.refresh ? '✓ Connected' : 'Not connected'; }); };
  $$('#slCloud [data-app] input').forEach((i) => i.addEventListener('input', () => { clearTimeout(i._t); i._t = setTimeout(() => { save(); setTimeout(show, 500); }, 400); }));
  $('#slTarget').addEventListener('change', () => setTimeout(show, 0));
  $$('[data-connect]').forEach((b) => (b.onclick = async () => {
    const kind = b.dataset.connect, st = kind === 'synology' ? $('#slSynoState') : $('#slDavState'), n = S.share.nas[kind];
    save(); await new Promise((r) => setTimeout(r, 400));
    st.textContent = 'Checking…';
    const c = await api.shareCert(n.url); if (c.error) { st.textContent = ''; return toast(c.error, 'error', 10000); }
    if (!c.trusted) {
      if (n.pin && n.pin === c.fingerprint) { /* already trusted */ }
      else {
        const ok = await ask({ title: 'Trust this NAS?', text: `This NAS uses its own certificate (${c.subject || 'no name'}, made by ${c.issuer || 'unknown'}). Make sure the fingerprint below matches the one in your NAS (DSM: Control Panel → Security → Certificate), then trust it. After that Reelix only accepts this exact certificate.\n\n${c.fingerprint}`, ok: 'Trust this NAS' });
        if (!ok) { st.textContent = ''; return; }
        set(`share.nas.${kind}.pin`, c.fingerprint); save(); await new Promise((r) => setTimeout(r, 400));
      }
    } else if (n.pin) { set(`share.nas.${kind}.pin`, ''); save(); await new Promise((r) => setTimeout(r, 400)); }
    let r = await api.shareTest(kind);
    if (r && r.otp) { const code = await ask({ title: 'Two-step sign-in', text: 'Enter the 6-digit code from your authenticator app. Reelix remembers this PC afterwards.', input: '' }); if (!code) { st.textContent = ''; return; } r = await api.shareTest(kind, code.trim()); }
    st.textContent = r && r.ok ? '✓ Connected' : ''; toast(r && r.ok ? 'Connected to your NAS' : (r && r.error) || 'Could not connect', r && r.ok ? 'ok' : 'error', 10000);
  }));
  $('#slSignin').onclick = async () => { const t = S.share.target; $('#slCloudState').textContent = 'Waiting for the browser…'; const r = await api.shareSignin(t); toast(r && r.ok ? 'Connected' : (r && r.error) || 'Sign-in failed', r && r.ok ? 'ok' : 'error'); setTimeout(show, 600); };
  const pg = $('section[data-page="general"]');
  new MutationObserver(() => { if (pg.classList.contains('active')) show(); }).observe(pg, { attributes: true, attributeFilter: ['class'] });
})();

// ---------- phone as a camera ----------
(() => {
  let timer = null;
  const paint = async () => {
    const st = await api.phoneStatus().catch(() => null); if (!st) return;
    $('#phoneState').textContent = st.live ? '✓ ' + t('The phone is connected and sending pictures.') : st.running ? t('Waiting for the phone…') : t('The phone camera is off.');
  };
  $('#phoneBtn').onclick = async () => {
    const r = await api.phoneStart();
    if (!r || r.error) return toast((r && r.error) || 'Could not start the phone camera', 'error');
    $('#phoneQr').src = r.qr; $('#phoneUrl').textContent = r.url; $('#phoneView').src = r.view + '?' + Date.now();
    if (S.webcam.device !== '@phone' && !(S.webcam.extra || []).some((c) => c.device === '@phone')) { S.webcam.device = '@phone'; S.webcam.enabled = true; save(); $('#camSel').value = '@phone'; }
    $('#phoneModal').hidden = false; paint(); clearInterval(timer); timer = setInterval(() => { if ($('#phoneModal').hidden) { clearInterval(timer); $('#phoneView').src = ''; } else paint(); }, 1000);
  };
  $$('[data-close]', $('#phoneModal')).forEach((b) => (b.onclick = () => { $('#phoneModal').hidden = true; }));
  $('#phoneOff').onclick = async () => { await api.phoneStop(); $('#phoneView').src = ''; paint(); };
  function t(x) { return window.i18n ? window.i18n.t(x) : x; }
})();

// ---------- edit by text ----------
(() => {
  let W = [], cut = new Set(), file = null;
  const T = (x) => (window.i18n ? window.i18n.t(x) : x);
  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  function paint() {
    const box = $('#teWords');
    box.innerHTML = W.map((w, i) => `<span data-i="${i}" class="${cut.has(i) ? 'cut' : ''}">${esc(w.t)}</span>`).join(' ');
    const sec = [...cut].reduce((s, i) => s + (W[i].b - W[i].a), 0);
    $('#teInfo').textContent = cut.size ? `${cut.size} ${T('words cut')} (${fmt(sec)})` : '';
  }
  function selected() {
    const sel = window.getSelection(); if (!sel || sel.isCollapsed) return [];
    const spans = [...$('#teWords').querySelectorAll('span')].filter((s) => sel.containsNode(s, true));
    return spans.map((s) => +s.dataset.i);
  }
  const apply = (on) => { const s = selected(); if (!s.length) return; s.forEach((i) => (on ? cut.add(i) : cut.delete(i))); window.getSelection().removeAllRanges(); paint(); };
  window.__reelixTextEdit = async (f) => {
    file = f.file; W = []; cut = new Set();
    $('#teVideo').src = fileUrl(f.file); $('#teWords').innerHTML = `<span class="s">${esc(T('Listening to the recording… the first time can take a while.'))}</span>`;
    $('#textEditModal').hidden = false;
    const r = await api.transcriptWords(f.file);
    if (!r || r.error) { $('#teWords').innerHTML = `<span class="s">${esc((r && r.error) || T('No speech was found.'))}</span>`; return; }
    W = r.words; if (!W.length) { $('#teWords').innerHTML = `<span class="s">${esc(T('No speech was found.'))}</span>`; return; }
    paint();
  };
  $('#teWords').addEventListener('click', (e) => { const s = e.target.closest('span[data-i]'); if (!s || !window.getSelection().isCollapsed) return; const v = $('#teVideo'); v.currentTime = W[+s.dataset.i].a; v.play().catch(() => {}); });
  $('#teCut').onclick = () => apply(true);
  $('#teBack').onclick = () => apply(false);
  document.addEventListener('keydown', (e) => { if ($('#textEditModal').hidden) return; if (e.key === 'Delete' || e.key === 'Backspace') { if (selected().length) { e.preventDefault(); apply(true); } } });
  // while playing, the current word is lit up, and cut parts are skipped
  $('#teVideo').addEventListener('timeupdate', () => {
    const v = $('#teVideo'), t = v.currentTime;
    const i = W.findIndex((w) => t >= w.a && t < w.b);
    $$('#teWords span.now').forEach((s) => s.classList.remove('now'));
    if (i >= 0) { const s = $(`#teWords span[data-i="${i}"]`); if (s) s.classList.add('now'); if (cut.has(i) && !v.paused) { let j = i; while (cut.has(j + 1)) j++; v.currentTime = W[j].b + 0.01; } }
  });
  $$('[data-close]', $('#textEditModal')).forEach((b) => (b.onclick = () => { $('#textEditModal').hidden = true; $('#teVideo').pause(); }));
  $('#teSave').onclick = async () => {
    if (!cut.size) return toast(T('Nothing is cut yet.'), 'info');
    // keep everything except the cut words (gaps next to a cut word go with it)
    const cuts = []; let start = null;
    for (let i = 0; i < W.length; i++) {
      if (cut.has(i) && start === null) start = i > 0 ? (W[i - 1].b + W[i].a) / 2 : 0;
      if (cut.has(i) && !cut.has(i + 1)) { const end = i + 1 < W.length ? (W[i].b + W[i + 1].a) / 2 : W[i].b + 0.25; cuts.push([start, end]); start = null; }
    }
    const keep = []; let at = 0;
    for (const [a, b] of cuts) { if (a > at) keep.push([at, a]); at = b; }
    keep.push([at, 1e9]);
    $('#textEditModal').hidden = true; $('#teVideo').pause();
    toast(T('Making the edited video… (the progress is shown at the bottom)'), 'info');
    const r = await api.transcriptCut(file, keep);
    if (r && r.error) toast(r.error, 'error'); else { toast(T('Saved the edited video'), 'ok'); loadRecent(); }
  };
})();

// ---------- search finds moments inside recordings ----------
(() => {
  let tm = null;
  const fmt = (s) => `${Math.floor(s / 3600) ? Math.floor(s / 3600) + ':' : ''}${String(Math.floor((s % 3600) / 60)).padStart(Math.floor(s / 3600) ? 2 : 1, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  $('#galSearch').addEventListener('input', () => {
    clearTimeout(tm);
    tm = setTimeout(async () => {
      const q = $('#galSearch').value.trim(), box = $('#moments');
      if (q.length < 2) { box.hidden = true; box.innerHTML = ''; return; }
      const hits = await api.findMoments(q).catch(() => []);
      if (!hits.length) { box.hidden = true; box.innerHTML = ''; return; }
      box.innerHTML = `<div class="moments-h">${esc(window.i18n ? window.i18n.t('Moments in your recordings') : 'Moments in your recordings')}</div>` + hits.slice(0, 30).map((h, i) =>
        `<button class="moment" data-i="${i}"><b>${esc(h.file.split(/[\\/]/).pop())}</b><span class="mono">${fmt(h.t)}</span><span class="tag">${h.kind === 'said' ? '🗣' : '🖥'}</span><span class="s">${esc(h.text)}</span></button>`).join('');
      box.hidden = false;
      $$('.moment', box).forEach((b) => (b.onclick = () => {
        const h = hits[+b.dataset.i], f = (recent || []).find((x) => x.file === h.file) || { file: h.file, name: h.file.split(/[\\/]/).pop(), type: 'video', ext: (h.file.split('.').pop() || '').toLowerCase() };
        openViewer(f);
        setTimeout(() => { const v = $('#vMedia video'); if (v) { const go = () => { v.currentTime = Math.max(0, h.t - 1); v.play().catch(() => {}); }; if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go, { once: true }); } }, 60);
      }));
    }, 300);
  });
})();

// ---------- send to phone, reaction mode, record while apps are open ----------
(() => {
  const T = (x) => (window.i18n ? window.i18n.t(x) : x);
  [$('#sendPhoneModal'), $('#reactModal')].forEach((m) => $$('[data-close]', m).forEach((b) => (b.onclick = () => { m.hidden = true; })));
  $('#reactBtn').onclick = () => { $('#reactModal').hidden = false; };
  const go = async (src) => {
    $('#reactModal').hidden = true;
    const r = await api.reactionStart(src);
    if (!r || r.error) return toast((r && r.error) || T('Reaction mode could not start'), 'error');
    toast(r.webcam ? T('Recording - close the reaction window to stop') : T('Recording without a webcam - choose a camera under Webcam overlay to be in the video'), 'info');
  };
  $('#reactGo').onclick = () => { const u = $('#reactUrl').value.trim(); if (!u) return toast(T('Type a web address first'), 'info'); go({ url: u }); };
  $('#reactFile').onclick = async () => { const f = await api.pickVideo(); if (f) go({ file: f }); };
  // apps that start a recording when they open
  const paint = async (load) => {
    if (!S) return;
    const v = S.video; v.autoApps = v.autoApps || [];
    if (load) {
      const apps = await api.appsList().catch(() => []);
      const names = [...new Set(apps.map((a) => a.name))].filter((n) => !/^(Reelix Pro|explorer|ApplicationFrameHost|TextInputHost|SystemSettings)$/i.test(n)).sort();
      $('#autoAppAdd').innerHTML = `<option value="">${esc(T('Add a running app…'))}</option>` + names.map((n) => `<option>${esc(n)}</option>`).join('');
    }
    const box = $('#autoAppList');
    box.innerHTML = v.autoApps.length ? v.autoApps.map((n, i) => `<span class="chip">${esc(n)}<button data-i="${i}" title="${esc(T('Remove'))}">✕</button></span>`).join('') : `<span class="hint">${esc(T('No apps chosen.'))}</span>`;
    $$('button', box).forEach((b) => (b.onclick = () => { v.autoApps.splice(+b.dataset.i, 1); save(); paint(); }));
  };
  const wait = setInterval(() => {
    if (!S || !$('#autoAppAdd')) return; clearInterval(wait);
    $('#autoAppAdd').onchange = () => { const n = $('#autoAppAdd').value; const v = S.video; v.autoApps = v.autoApps || []; if (n && !v.autoApps.includes(n)) { v.autoApps.push(n); save(); } $('#autoAppAdd').value = ''; paint(); };
    $('#autoAppAdd').addEventListener('focus', () => paint(true));
    paint(true);
  }, 400);
})();

// ---------- gallery: hover previews of videos ----------
function T(x) { return window.i18n ? window.i18n.t(x) : x; }
const spriteCache = new Map();
function hoverScrub(card, f) {
  let sp = null, bar = null;
  card.addEventListener('mouseenter', async () => {
    if (!spriteCache.has(f.file)) spriteCache.set(f.file, api.scrubSprite(f.file).catch(() => null));
    sp = await spriteCache.get(f.file);
  });
  card.addEventListener('mousemove', (e) => {
    if (!sp) return;
    const r = card.getBoundingClientRect(), p = Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width));
    let pv = card.querySelector('.scrub');
    if (!pv) {
      pv = document.createElement('div'); pv.className = 'scrub';
      pv.style.backgroundImage = `url("${fileUrl(sp.file)}")`; pv.style.backgroundSize = `${sp.n * 100}% 100%`;
      bar = document.createElement('i'); pv.append(bar); card.append(pv);
    }
    const i = Math.floor(p * sp.n);
    pv.style.backgroundPosition = `${(i / (sp.n - 1)) * 100}% 0`;
    bar.style.width = p * 100 + '%';
  });
  card.addEventListener('mouseleave', () => { const pv = card.querySelector('.scrub'); if (pv) pv.remove(); });
}
(() => {
  window.__galTimeline = (() => { try { return localStorage.getItem('rx-gal-timeline') === '1'; } catch (_) { return false; } })();
  const paintTl = () => $('#galTimeline').classList.toggle('on', !!window.__galTimeline);
  $('#galTimeline').onclick = () => {
    window.__galTimeline = !window.__galTimeline; try { localStorage.setItem('rx-gal-timeline', window.__galTimeline ? '1' : '0'); } catch (_) {}
    if (window.__galTimeline && !['new', 'old'].includes($('#galSort').value)) $('#galSort').value = 'new';
    paintTl(); renderGallery();
  };
  paintTl();
  $('#galRate').onchange = () => renderGallery();
  $('#galLabel').onchange = () => renderGallery();
})();

// ---------- gallery: batch tools for a selection ----------
async function batchAction(a, files) {
  const done = (r, what) => {
    if (!r) return;
    const n = (r.out || []).length, bad = (r.failed || []).length;
    toast(bad ? `${n} ${T(what)}, ${bad} ${T('failed')}` : `${n} ${T(what)}`, bad ? 'error' : 'ok');
    LIB.sel.clear(); loadRecent();
  };
  if (a === 'rate') {
    const v = await pickOne(T('Star rating'), [['5', '★★★★★'], ['4', '★★★★'], ['3', '★★★'], ['2', '★★'], ['1', '★'], ['0', T('No rating')]]); if (v === null || v === undefined || v === false) return;
    LIB.setRating(files, +v); LIB.sel.clear(); return renderGallery();
  }
  if (a === 'label') {
    const v = await pickOne(T('Colour label'), [['red', T('Red')], ['orange', T('Orange')], ['yellow', T('Yellow')], ['green', T('Green')], ['blue', T('Blue')], ['purple', T('Purple')], ['none', T('No colour')]]); if (!v) return;
    LIB.setLabel(files, v === 'none' ? '' : v); LIB.sel.clear(); return renderGallery();
  }
  if (a === 'convert') {
    const vids = files.some((f) => /\.(mp4|mkv|mov|webm|avi|m4v)$/i.test(f));
    const opts = [['jpg', T('Pictures to JPG')], ['png', T('Pictures to PNG')], ['webp', T('Pictures to WebP')]];
    if (vids) opts.push(['mp4', T('Videos to MP4')], ['gif', T('Videos to GIF (first 15 seconds)')]);
    const v = await pickOne(T('Convert to'), opts); if (!v) return;
    toast(T('Converting… (the progress is shown at the bottom)'), 'info');
    return done(await api.convertFiles(files, v), 'converted');
  }
  if (a === 'resize') {
    const v = await pickOne(T('Resize'), [['p50', T('Pictures: half size')], ['w1920', T('Pictures: max 1920 px wide')], ['w1280', T('Pictures: max 1280 px wide')], ['h1080', T('Videos: 1080p')], ['h720', T('Videos: 720p')]]); if (!v) return;
    const o = v[0] === 'p' ? { percent: +v.slice(1) } : v[0] === 'w' ? { width: +v.slice(1) } : { height: +v.slice(1) };
    toast(T('Resizing… (the progress is shown at the bottom)'), 'info');
    return done(await api.resizeFiles(files, o), 'resized (copies saved next to the originals)');
  }
  if (a === 'rename') {
    const base = await ask({ title: `${T('Rename')} ${files.length}`, text: T('The captures get this name with a number, oldest first - for example "Tutorial 01", "Tutorial 02"…'), input: 'Capture', ok: T('Rename') });
    if (!base) return;
    const list = (recent || []).filter((f) => files.includes(f.file)).sort((x, y) => x.mtime - y.mtime);
    const w = String(list.length).length < 2 ? 2 : String(list.length).length;
    let ok = 0;
    for (let i = 0; i < list.length; i++) {
      const name = `${base} ${String(i + 1).padStart(w, '0')}`;
      const r = await api.renameFile(list[i].file, name);
      if (r && !r.error) { ok++; if (r.file) LIB.fileRenamed(list[i].file, r.file); }
    }
    toast(`${ok} ${T('renamed')}`, ok === list.length ? 'ok' : 'error'); LIB.sel.clear(); return loadRecent();
  }
  if (a === 'zip') { const r = await api.zipFiles(files); if (r && r.error) toast(r.error, 'error'); else if (r && r.file) toast(T('ZIP file saved'), 'ok'); return; }
  if (a === 'compare') return openCompare(files.map((x) => (recent || []).find((f) => f.file === x)).filter(Boolean));
}

// ---------- compare two captures with a slider ----------
function openCompare(pair) {
  if (pair.length !== 2) return;
  const [a, b] = pair.sort((x, y) => x.mtime - y.mtime);
  const vid = (f) => f.type === 'video';
  const el = (f) => vid(f) ? `<video src="${fileUrl(f.file)}" muted loop playsinline></video>` : `<img src="${fileUrl(f.file)}">`;
  const m = document.createElement('div'); m.className = 'cmp-wrap';
  m.innerHTML = `<div class="cmp-top"><b>${esc(a.name)}</b><span>⇆</span><b>${esc(b.name)}</b><button class="icon-x">✕</button></div>
    <div class="cmp"><div class="cmp-a">${el(a)}</div><div class="cmp-b">${el(b)}</div><div class="cmp-line"><span>⇆</span></div></div>
    <div class="cmp-hint s">${esc(T('Drag across the picture to compare. Videos play together.'))}</div>`;
  document.body.append(m);
  const box = $('.cmp', m), top = $('.cmp-b', m), line = $('.cmp-line', m);
  const set = (p) => { p = Math.max(0, Math.min(1, p)); top.style.clipPath = `inset(0 0 0 ${p * 100}%)`; line.style.left = p * 100 + '%'; };
  set(0.5);
  let drag = false;
  const at = (e) => { const r = box.getBoundingClientRect(); set((e.clientX - r.left) / r.width); };
  box.addEventListener('pointerdown', (e) => { drag = true; box.setPointerCapture(e.pointerId); at(e); });
  box.addEventListener('pointermove', (e) => { if (drag) at(e); });
  box.addEventListener('pointerup', () => { drag = false; });
  const vs = $$('video', m);
  if (vs.length) { vs.forEach((v) => v.play().catch(() => {})); if (vs.length === 2) vs[0].addEventListener('timeupdate', () => { if (Math.abs(vs[1].currentTime - vs[0].currentTime) > 0.25) vs[1].currentTime = vs[0].currentTime; }); }
  const close = () => { m.remove(); document.removeEventListener('keydown', key); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  $('.icon-x', m).onclick = close; document.addEventListener('keydown', key);
}

// ---------- gallery: a window built on the fly ----------
function reframeDialog(f) {
  const { m, close } = sheet('Reframe for social', `
    <p class="s">${esc(T('Pad this screenshot to a social-friendly shape, keeping the whole image.'))}</p>
    <p class="s" style="margin-bottom:4px;opacity:.8">${esc(T('Shape'))}</p>
    <div class="row gap seg" id="rfAspect"><button class="btn ghost on" data-a="9:16">9:16</button><button class="btn ghost" data-a="1:1">1:1</button><button class="btn ghost" data-a="4:5">4:5</button></div>
    <p class="s" style="margin:12px 0 4px;opacity:.8">${esc(T('Background'))}</p>
    <div class="row gap seg" id="rfBg"><button class="btn ghost on" data-b="blur">${esc(T('Blurred'))}</button><button class="btn ghost" data-b="white">${esc(T('White'))}</button><button class="btn ghost" data-b="black">${esc(T('Black'))}</button></div>
    <div class="row gap modal-actions"><button class="btn ghost" data-x="no">${esc(T('Cancel'))}</button><button class="btn" data-x="go">${esc(T('Create'))}</button></div>`);
  let aspect = '9:16', bg = 'blur';
  const pick = (sel, attr, set) => m.querySelectorAll(sel + ' button').forEach((b) => b.onclick = () => { m.querySelectorAll(sel + ' button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); set(b.dataset[attr]); });
  pick('#rfAspect', 'a', (v) => aspect = v); pick('#rfBg', 'b', (v) => bg = v);
  $('[data-x="no"]', m).onclick = close;
  $('[data-x="go"]', m).onclick = async () => { close(); toast(T('Reframing…')); const r = await api.reframe(f.file, aspect, bg); if (r && r.error) toast(r.error, 'error'); else toast(T('Saved a reframed copy'), 'ok'); };
}

function sheet(title, body) {
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<div class="modal-box wide"><div class="modal-h"><b>${esc(T(title))}</b><button class="icon-x">✕</button></div><div class="sheet-body">${body}</div></div>`;
  document.body.append(m);
  const close = () => { m.remove(); document.removeEventListener('keydown', key); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', key); $('.icon-x', m).onclick = close;
  return { m, close };
}

// ---------- duplicate finder ----------
$('#galDupes').onclick = async () => {
  const items = galItems().filter((f) => f.type === 'image' || f.type === 'video').map((f) => ({ file: f.file, name: f.name, size: f.size, mtime: f.mtime, thumb: f.thumb, type: f.type }));
  if (items.length < 2) return toast(T('There are not enough captures here to compare.'), 'info');
  toast(T('Looking for duplicates… (the progress is shown at the bottom)'), 'info');
  const groups = await api.findDuplicates(items);
  if (!groups || !groups.length) return toast(T('No duplicates found.'), 'ok');
  const extra = groups.reduce((s, g) => s + g.slice(1).reduce((a, f) => a + f.size, 0), 0);
  const { m, close } = sheet('Duplicates', `<p class="s">${groups.length} ${esc(T('groups of near-identical captures'))} · ${fmtBytes(extra)} ${esc(T('could be freed'))}. ${esc(T('The newest one in each group is kept; untick any you want to keep too.'))}</p>
    <div class="dup-list">${groups.map((g, gi) => `<div class="dup-g">${g.map((f, i) => `<label class="dup-i${i === 0 ? ' keep' : ''}"><img src="${fileUrl(f.thumb || f.file)}"><span>${esc(f.name)}<br><em>${fmtBytes(f.size)} · ${new Date(f.mtime).toLocaleString()}</em></span><input type="checkbox" data-g="${gi}" data-i="${i}" ${i ? 'checked' : ''}><b>${i === 0 ? esc(T('Kept')) : esc(T('Delete'))}</b></label>`).join('')}</div>`).join('')}</div>
    <div class="row gap modal-actions"><button class="btn ghost" data-x="no">Cancel</button><button class="btn danger" data-x="go">${esc(T('Move the ticked ones to the Recycle Bin'))}</button></div>`);
  $$('input[type=checkbox]', m).forEach((c) => (c.onchange = () => { c.parentElement.classList.toggle('keep', !c.checked); $('b', c.parentElement).textContent = c.checked ? T('Delete') : T('Kept'); }));
  $('[data-x=no]', m).onclick = close;
  $('[data-x=go]', m).onclick = async () => {
    const del = $$('input:checked', m).map((c) => groups[+c.dataset.g][+c.dataset.i].file);
    close(); if (del.length && await deleteFiles(del) !== false) loadRecent();
  };
};

// ---------- storage overview and clean-up ----------
$('#galStorage').onclick = () => {
  const all = recent || [], now = Date.now(), DAY = 864e5;
  const sum = (l) => l.reduce((s, f) => s + (f.size || 0), 0);
  const vids = all.filter((f) => f.type === 'video'), imgs = all.filter((f) => f.type === 'image'), other = all.filter((f) => f.type !== 'video' && f.type !== 'image');
  const total = Math.max(1, sum(all));
  const ages = [['Last 30 days', 0, 30], ['1-6 months old', 30, 182], ['6-12 months old', 182, 365], ['Over a year old', 365, 1e9]].map(([l, a, b]) => [l, all.filter((f) => now - f.mtime >= a * DAY && now - f.mtime < b * DAY)]);
  const bar = (n, c) => `<i style="width:${(n / total) * 100}%;background:${c}"></i>`;
  const { m, close } = sheet('Storage', `
    <div class="stor-total"><b>${fmtBytes(sum(all))}</b> ${esc(T('in'))} ${all.length} ${esc(T('captures'))}</div>
    <div class="stor-bar">${bar(sum(vids), '#2f7bff')}${bar(sum(imgs), '#38c8ff')}${bar(sum(other), '#7c8db5')}</div>
    <div class="stor-legend"><span><i style="background:#2f7bff"></i>${esc(T('Videos'))} ${fmtBytes(sum(vids))}</span><span><i style="background:#38c8ff"></i>${esc(T('Screenshots'))} ${fmtBytes(sum(imgs))}</span><span><i style="background:#7c8db5"></i>${esc(T('Other'))} ${fmtBytes(sum(other))}</span></div>
    <table class="stor-ages">${ages.map(([l, list]) => `<tr><td>${esc(T(l))}</td><td>${list.length}</td><td>${fmtBytes(sum(list))}</td></tr>`).join('')}</table>
    <h4>${esc(T('Free up space'))}</h4>
    <div class="row gap"><label class="field">${esc(T('Captures older than'))}<select id="stAge"><option value="30">30 ${esc(T('days'))}</option><option value="90" selected>3 ${esc(T('months'))}</option><option value="182">6 ${esc(T('months'))}</option><option value="365">1 ${esc(T('year'))}</option></select></label>
      <label class="tg"><input type="checkbox" id="stKeep" checked><i></i>${esc(T('Leave favourites and rated captures alone'))}</label></div>
    <p class="s" id="stInfo"></p>
    <div class="row gap modal-actions"><button class="btn ghost" data-x="shrink">${esc(T('Shrink old videos'))}</button><button class="btn ghost" data-x="move">${esc(T('Move old captures to…'))}</button><button class="btn ghost danger" data-x="del">${esc(T('Move old captures to the Recycle Bin'))}</button></div>
    <p class="hint">${esc(T('Shrinking keeps the picture quality close to the original but uses a newer, smaller video format; the original goes to the Recycle Bin. Automatic clean-up can be set up under Settings → Storage.'))}</p>`);
  const pick = () => {
    const days = +$('#stAge', m).value, keep = $('#stKeep', m).checked;
    return all.filter((f) => now - f.mtime > days * DAY && !(keep && (LIB.isFav(f.file) || LIB.ratingOf(f.file))));
  };
  const info = () => { const l = pick(), v = l.filter((f) => f.type === 'video'); $('#stInfo', m).textContent = `${l.length} ${T('captures')} (${fmtBytes(sum(l))}), ${T('of which')} ${v.length} ${T('videos')} (${fmtBytes(sum(v))})`; };
  $('#stAge', m).onchange = info; $('#stKeep', m).onchange = info; info();
  $('[data-x=shrink]', m).onclick = async () => {
    const l = pick().filter((f) => f.type === 'video').map((f) => f.file); if (!l.length) return toast(T('No old videos to shrink.'), 'info');
    if (!(await ask({ title: `${T('Shrink')} ${l.length} ${T('videos')}?`, text: T('Each video is made smaller; the original goes to the Recycle Bin. This can take a while.'), ok: T('Shrink') }))) return;
    close(); toast(T('Shrinking… (the progress is shown at the bottom)'), 'info');
    const r = await api.shrinkVideos(l); const saved = (r.out || []).reduce((s, x) => s + (x.saved || 0), 0);
    toast(`${(r.out || []).length} ${T('videos shrunk')} · ${fmtBytes(saved)} ${T('freed')}`, 'ok'); loadRecent();
  };
  $('[data-x=move]', m).onclick = async () => {
    const l = pick().map((f) => f.file); if (!l.length) return toast(T('Nothing to move.'), 'info');
    const dir = await api.pickFolder(''); if (!dir) return;
    close(); toast(T('Moving… (the progress is shown at the bottom)'), 'info');
    const r = await api.moveFiles(l, dir); (r.out || []).forEach((x) => LIB.fileRenamed(x.from, x.to));
    toast(`${(r.out || []).length} ${T('moved')}`, 'ok'); loadRecent();
  };
  $('[data-x=del]', m).onclick = async () => { const l = pick().map((f) => f.file); if (!l.length) return toast(T('Nothing to remove.'), 'info'); close(); if (await deleteFiles(l) !== false) loadRecent(); };
};

// ---------- slideshow ----------
$('#galShow').onclick = () => {
  const list = galItems().filter((f) => f.type === 'image' || f.type === 'video');
  if (!list.length) return toast(T('Nothing to show here.'), 'info');
  let i = 0, paused = false, timer = null;
  const ov = document.createElement('div'); ov.className = 'slideshow';
  ov.innerHTML = `<div class="ss-stage"></div><div class="ss-bar"><span class="ss-n"></span><span class="ss-name"></span><span class="ss-keys">${esc(T('← → to browse · Space to pause · Esc to close'))}</span></div><div class="ss-prog"><i></i></div>`;
  document.body.append(ov);
  try { ov.requestFullscreen && ov.requestFullscreen().catch(() => {}); } catch (_) {}
  const stage = $('.ss-stage', ov), prog = $('.ss-prog i', ov);
  const show = () => {
    clearTimeout(timer); const f = list[i];
    const el = f.type === 'video' ? Object.assign(document.createElement('video'), { src: fileUrl(f.file), autoplay: true, muted: false, playsInline: true }) : Object.assign(document.createElement('img'), { src: fileUrl(f.file) });
    el.className = 'ss-item'; stage.innerHTML = ''; stage.append(el); requestAnimationFrame(() => el.classList.add('in'));
    $('.ss-n', ov).textContent = `${i + 1} / ${list.length}`; $('.ss-name', ov).textContent = f.name;
    prog.style.transition = 'none'; prog.style.width = '0%';
    if (f.type === 'video') { el.onended = () => { if (!paused) next(); }; el.ontimeupdate = () => { if (el.duration) prog.style.width = (el.currentTime / el.duration) * 100 + '%'; }; }
    else if (!paused) { requestAnimationFrame(() => { prog.style.transition = 'width 5s linear'; prog.style.width = '100%'; }); timer = setTimeout(next, 5000); }
  };
  const next = () => { i = (i + 1) % list.length; show(); }, prev = () => { i = (i - 1 + list.length) % list.length; show(); };
  const close = () => { clearTimeout(timer); document.removeEventListener('keydown', key); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); ov.remove(); };
  const key = (e) => {
    if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight') next(); else if (e.key === 'ArrowLeft') prev();
    else if (e.key === ' ') { e.preventDefault(); paused = !paused; const v = $('video', stage); if (v) { if (paused) v.pause(); else v.play().catch(() => {}); } if (paused) { clearTimeout(timer); prog.style.transition = 'none'; } else show(); }
  };
  document.addEventListener('keydown', key);
  ov.addEventListener('click', (e) => { if (e.target.closest('.ss-bar')) return; const x = e.clientX / innerWidth; if (x < 0.3) prev(); else next(); });
  show();
};

// ---------- capture a chosen window as a screenshot ----------
(() => {
  const btn = $('#winShotBtn'); if (!btn) return;
  btn.onclick = async () => {
    const list = (await api.listWindows().catch(() => [])).filter((n) => n && n !== 'Reelix Pro');
    if (!list.length) return toast(T('No open windows were found.'), 'info');
    const title = await pickOne(T('Which window?'), list.map((n) => [n, n.length > 60 ? n.slice(0, 58) + '…' : n]));
    if (!title) return;
    toast(T('Capturing the window…'), 'info');
    const r = await api.screenshotWindow(title);
    if (r && r.error) toast(r.error, 'error'); else if (r) { toast(T('Window screenshot saved'), 'ok'); loadRecent(); }
  };
})();

// visible Delete button next to Storage, shown when captures are selected
if ($('#galDelete')) $('#galDelete').onclick = () => { if (LIB.sel.size) deleteFiles([...LIB.sel]); };
