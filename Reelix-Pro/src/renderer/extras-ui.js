/* Reelix Pro - UI for presets, per-app audio, draw, markers, step guides, repeat shots, privacy, beautify,
 * export presets, the video editor, automatic subtitles, YouTube and background task progress. */
'use strict';
(function () {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const api = window.reelix;
  const S = () => window.__reelixSettings();
  const save = () => window.__reelixSave();
  const toast = (t, k, ms) => window.__reelixToast(t, k, ms);
  const ask = (o) => window.__reelixAsk(o);
  const T = (t) => (window.i18n ? window.i18n.t(t) : t);
  const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fileUrl = (p) => window.__reelixFileUrl(p);
  const fmtT = (t) => { t = Math.max(0, t || 0); const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(1).padStart(4, '0')}`; };
  const uid = () => Math.random().toString(36).slice(2, 9);

  // ---------- background task progress (exports, subtitles, uploads) ----------
  const tasks = new Map();
  api.on('task-progress', (d) => {
    let el = tasks.get(d.id);
    if (!el) { el = document.createElement('div'); el.className = 'task'; el.innerHTML = '<b></b><div class="task-bar"><i></i></div><span></span>'; $('#tasks').append(el); tasks.set(d.id, el); }
    $('b', el).textContent = T(d.label); $('i', el).style.width = Math.round((d.p || 0) * 100) + '%'; $('span', el).textContent = Math.round((d.p || 0) * 100) + '%';
    el.classList.toggle('err', !!d.error);
    if (d.done) {
      if (d.link) { const a = document.createElement('button'); a.className = 'btn small ghost'; a.textContent = T('Copy link'); a.onclick = () => { navigator.clipboard.writeText(d.link); toast(T('Link copied'), 'ok'); }; el.append(a); }
      setTimeout(() => { el.classList.add('out'); setTimeout(() => { el.remove(); tasks.delete(d.id); }, 400); }, d.error ? 9000 : 6000);
    }
  });

  // generic chooser
  function choose(title, items) {
    return new Promise((res) => {
      const m = document.createElement('div'); m.className = 'modal';
      m.innerHTML = `<div class="modal-box"><div class="modal-h"><b>${esc(T(title))}</b><button class="icon-x">✕</button></div><div class="choose-list">${items.map((it, i) => `<button class="btn ghost choose-it" data-i="${i}">${esc(T(it.label))}</button>`).join('')}</div></div>`;
      document.body.append(m);
      const done = (v) => { m.remove(); res(v); };
      $('.icon-x', m).onclick = () => done(null); m.onmousedown = (e) => { if (e.target === m) done(null); };
      $$('[data-i]', m).forEach((b) => (b.onclick = () => done(items[+b.dataset.i])));
    });
  }

  // ---------- recording presets ----------
  const PRESET_KEYS = ['video', 'webcam', 'perf'];
  function paintPresets() {
    const sel = $('#presetSel'), list = S().presets || [];
    sel.innerHTML = `<option value="">${esc(T('— choose a preset —'))}</option>` + list.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    sel.value = S()._presetId && list.some((p) => p.id === S()._presetId) ? S()._presetId : '';
    $('#presetUpd').disabled = $('#presetDel').disabled = !sel.value;
  }
  const snapshot = () => { const o = {}; PRESET_KEYS.forEach((k) => (o[k] = JSON.parse(JSON.stringify(S()[k])))); delete o.video.blurAreas; return o; };
  window.__reelixPresets = () => S().presets || [];
  window.__reelixApplyPreset = (id) => { const p = (S().presets || []).find((x) => x.id === id); if (!p) return false; for (const k of PRESET_KEYS) if (p.data[k]) Object.assign(S()[k], JSON.parse(JSON.stringify(p.data[k]))); S()._presetId = id; window.__reelixBind(); save(); paintPresets(); return p.name; };
  $('#presetSel').onchange = (e) => {
    const p = (S().presets || []).find((x) => x.id === e.target.value); S()._presetId = e.target.value;
    if (p) { for (const k of PRESET_KEYS) if (p.data[k]) Object.assign(S()[k], JSON.parse(JSON.stringify(p.data[k]))); window.__reelixBind(); save(); toast(T('Preset loaded') + ': ' + p.name, 'ok', 2200); }
    paintPresets(); paintApps();
  };
  $('#presetSave').onclick = async () => {
    const n = await ask({ title: T('Save recording preset'), text: T('Saves quality, audio, cameras and overlays. Example names: Gaming, Tutorial, Meeting.'), input: '' });
    if (!n) return; const p = { id: uid(), name: n.trim().slice(0, 40), data: snapshot() };
    (S().presets = S().presets || []).push(p); S()._presetId = p.id; save(); paintPresets(); toast(T('Preset saved'), 'ok');
  };
  $('#presetUpd').onclick = () => { const p = (S().presets || []).find((x) => x.id === $('#presetSel').value); if (!p) return; p.data = snapshot(); save(); toast(T('Preset updated'), 'ok'); };
  $('#presetDel').onclick = async () => {
    const p = (S().presets || []).find((x) => x.id === $('#presetSel').value); if (!p) return;
    if (!(await ask({ title: T('Delete the preset') + ` "${p.name}"?`, text: T('Are you sure?'), ok: T('Delete'), danger: true }))) return;
    S().presets = S().presets.filter((x) => x !== p); S()._presetId = ''; save(); paintPresets();
  };

  // ---------- per-app audio ----------
  let appsLoaded = false;
  async function paintApps(force) {
    const sel = $('#appSel'), cur = S().video.appAudio.app;
    if (force || !appsLoaded) {
      appsLoaded = true;
      const apps = await api.appsList();
      const names = [...new Set(apps.map((a) => a.name))].filter((n) => !/^(Reelix Pro|explorer|ApplicationFrameHost|TextInputHost|SystemSettings)$/i.test(n));
      if (cur && !names.includes(cur)) names.unshift(cur);
      sel.innerHTML = `<option value="">${esc(T('— choose an app —'))}</option>` + names.map((n) => { const a = apps.find((x) => x.name === n); return `<option value="${esc(n)}">${esc(n)}${a && a.title ? ' — ' + esc(a.title.slice(0, 40)) : ''}</option>`; }).join('');
    }
    sel.value = cur || ''; sel.disabled = S().video.appAudio.mode === 'all';
    // extra app tracks
    const v = S().video; v.appTracks = v.appTracks || [];
    const add = $('#appTrackAdd');
    add.innerHTML = `<option value="">${esc(T('Add a running app…'))}</option>` + [...sel.options].filter((o) => o.value).map((o) => `<option value="${esc(o.value)}">${esc(o.value)}</option>`).join('');
    const box = $('#appTrackList');
    box.innerHTML = v.appTracks.length ? v.appTracks.map((n, i) => `<span class="chip">${esc(n)}<button data-i="${i}" title="${esc(T('Remove'))}">✕</button></span>`).join('') : `<span class="hint">${esc(T('No extra app tracks.'))}</span>`;
    box.querySelectorAll('button').forEach((b) => (b.onclick = () => { v.appTracks.splice(+b.dataset.i, 1); save(); paintApps(); }));
    add.onchange = () => { const n = add.value; if (n && !v.appTracks.includes(n) && v.appTracks.length < 4) { v.appTracks.push(n); save(); } paintApps(); };
  }
  $('#appRefresh').onclick = () => paintApps(true);
  $('#appMode').addEventListener('change', () => paintApps());
  document.addEventListener('reelix-capmode', (e) => { if (e.detail === 'video') { paintApps(); paintPresets(); paintTips(); } });

  // ---------- draw, markers, guide, repeat ----------
  const pretty = (k) => window.__reelixPretty(k) || T('no hotkey set');
  function paintTips() {
    const h = S().hotkeys;
    $('#hkMarkerTip').textContent = pretty(h.marker); $('#hkDrawTip').textContent = pretty(h.draw); $('#hkGuideTip').textContent = pretty(h.guide);
  }
  $('#drawBtn').onclick = () => api.drawToggle();
  $('#repBtn').onclick = () => api.repeatToggle();
  api.on('repeat-state', (r) => { $('#repBtn').textContent = r.on ? `${T('Stop')} (${r.count})` : T('Start'); $('#repBtn').classList.toggle('glow', r.on); const q = $('[data-act="repeat"]'); if (q) { q.classList.toggle('glow', r.on); q.querySelector('.qa-t').textContent = r.on ? `${T('Stop')} (${r.count})` : T('Repeat screenshots'); } });
  $('#guideBtn').onclick = () => api.guideToggle();
  api.on('guide-state', (g) => {
    $('#guideBtn').textContent = g.on ? `${T('Finish guide')} (${g.count})` : T('Start guide'); $('#guideBtn').classList.toggle('glow', g.on); { const q = $('[data-act="guide"]'); if (q) { q.classList.toggle('glow', g.on); q.querySelector('.qa-t').textContent = g.on ? `${T('Finish guide')} (${g.count})` : T('Step guide'); } }
    if (!g.on && g.steps) { if (!g.steps.length) toast(T('No steps were captured.'), 'info'); else openGuide(g.steps); }
  });
  document.addEventListener('reelix-capmode', (e) => { if (e.detail === 'image') { paintTips(); paintBg(); } });

  // ---------- step guide editor + export ----------
  let GD = [];
  function openGuide(steps) {
    GD = steps.map((s) => ({ ...s })); window.__reelixClose(); $('#guideEd').hidden = false; $('#gdTitle').value = T('How to');
    renderGuide();
  }
  function renderGuide() {
    const box = $('#gdList'); box.innerHTML = '';
    GD.forEach((st, i) => {
      const r = document.createElement('div'); r.className = 'gd-step';
      r.innerHTML = `<div class="gd-img"><img src="${fileUrl(st.file)}"><i style="left:${st.x * 100}%;top:${st.y * 100}%">${i + 1}</i></div>
        <div class="gd-txt"><b>${T('Step')} ${i + 1}</b><textarea class="big-text small">${esc(st.text)}</textarea>
        <div class="row gap"><button class="btn ghost small" data-a="up">▲</button><button class="btn ghost small" data-a="down">▼</button><button class="btn ghost small danger" data-a="del">${T('Remove')}</button></div></div>`;
      $('textarea', r).oninput = (e) => (st.text = e.target.value);
      $('[data-a="up"]', r).onclick = () => { if (i) { [GD[i - 1], GD[i]] = [GD[i], GD[i - 1]]; renderGuide(); } };
      $('[data-a="down"]', r).onclick = () => { if (i < GD.length - 1) { [GD[i + 1], GD[i]] = [GD[i], GD[i + 1]]; renderGuide(); } };
      $('[data-a="del"]', r).onclick = () => { GD.splice(i, 1); renderGuide(); };
      box.append(r);
    });
  }
  function loadImg(src) { return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; }); }
  async function stepImage(st, n) {
    const im = await loadImg(fileUrl(st.file)), k = Math.min(1, 1600 / im.naturalWidth);
    const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    const x = c.getContext('2d'); x.drawImage(im, 0, 0, c.width, c.height);
    const cx = st.x * c.width, cy = st.y * c.height, r = Math.max(16, c.width / 70);
    x.beginPath(); x.arc(cx, cy, r * 1.9, 0, 7); x.strokeStyle = 'rgba(31,95,214,.9)'; x.lineWidth = r / 3; x.stroke();
    x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fillStyle = '#1f5fd6'; x.fill(); x.lineWidth = 3; x.strokeStyle = '#fff'; x.stroke();
    x.fillStyle = '#fff'; x.font = `700 ${Math.round(r * 1.1)}px Segoe UI`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(n), cx, cy + 1);
    return c.toDataURL('image/jpeg', 0.86);
  }
  async function guideHtml() {
    const title = $('#gdTitle').value.trim() || T('Guide');
    const steps = [];
    for (let i = 0; i < GD.length; i++) steps.push(`<section><h2><span>${i + 1}</span>${esc(GD[i].text)}</h2><img src="${await stepImage(GD[i], i + 1)}"></section>`);
    return { title, html: `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
      body{font-family:"Segoe UI",Arial,sans-serif;color:#0b1f40;max-width:980px;margin:32px auto;padding:0 24px}
      h1{font-size:30px;border-bottom:3px solid #1f5fd6;padding-bottom:10px} section{page-break-inside:avoid;margin:26px 0}
      h2{font-size:18px;font-weight:600;display:flex;gap:12px;align-items:center}
      h2 span{flex:none;width:32px;height:32px;border-radius:50%;background:#1f5fd6;color:#fff;display:grid;place-items:center;font-size:16px}
      img{width:100%;border-radius:10px;box-shadow:0 4px 18px rgba(11,31,64,.25)}</style></head>
      <body><h1>${esc(title)}</h1>${steps.join('')}</body></html>` };
  }
  async function exportGuide(pdf) {
    if (!GD.length) return; toast(T('Creating the guide…'));
    const g = await guideHtml(); const r = await api.guideExport(g.html, g.title, pdf);
    toast(r.error || T('Guide saved'), r.error ? 'error' : 'ok');
  }
  $('#gdPdf').onclick = () => exportGuide(true); $('#gdHtml').onclick = () => exportGuide(false);

  // ---------- beautify ----------
  const BGS = {
    ocean: ['#0b3a8c', '#1f7bff'], midnight: ['#050d24', '#1a3a8f'], sky: ['#3b8dff', '#a9d4ff'], glacier: ['#d7ecff', '#8fc1ff'],
    aurora: ['#062a4f', '#0f8fb8'], indigo: ['#1a1f6e', '#4a5bd6'], graphite: ['#1b2230', '#4a5567'], white: ['#f4f7fc', '#ffffff'],
  };
  function paintBg() {
    const box = $('#bgPresets'); const cur = S().beautify.bg;
    box.innerHTML = Object.entries(BGS).map(([k, [a, b]]) => `<button class="bg-sw ${k === cur ? 'on' : ''}" data-bg="${k}" style="background:linear-gradient(135deg,${a},${b})" title="${k}"></button>`).join('');
    $$('[data-bg]', box).forEach((b) => (b.onclick = () => { S().beautify.bg = b.dataset.bg; save(); paintBg(); }));
  }
  async function beautify(file, replace) {
    const o = S().beautify, [ca, cb] = BGS[o.bg] || BGS.ocean;
    const im = await loadImg(fileUrl(file) + '?t=' + Date.now());
    const scale = Math.max(1, im.naturalWidth / 1600), pad = Math.round((o.padding || 64) * scale), rad = Math.round((o.radius ?? 18) * scale);
    const c = document.createElement('canvas'); c.width = im.naturalWidth + pad * 2; c.height = im.naturalHeight + pad * 2;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, c.width, c.height); g.addColorStop(0, ca); g.addColorStop(1, cb); x.fillStyle = g; x.fillRect(0, 0, c.width, c.height);
    if (o.shadow) { x.save(); x.shadowColor = 'rgba(0,10,30,.5)'; x.shadowBlur = pad * 0.6; x.shadowOffsetY = pad * 0.15; x.beginPath(); x.roundRect(pad, pad, im.naturalWidth, im.naturalHeight, rad); x.fillStyle = '#000'; x.fill(); x.restore(); }
    x.save(); x.beginPath(); x.roundRect(pad, pad, im.naturalWidth, im.naturalHeight, rad); x.clip(); x.drawImage(im, pad, pad); x.restore();
    return api.saveEdited(file, c.toDataURL('image/png'), replace ? { replace: true } : { suffix: 'beautified' });
  }
  api.on('captured', async (d) => {
    if (d.type !== 'image' || d.replaced || !S().image.beautify || /_beautified|_edited|_private/.test(d.file)) return;
    if (!/\.(png|jpe?g|webp|bmp)$/i.test(d.file)) return;
    try { await beautify(d.file, /\.png$/i.test(d.file)); } catch (_) {}
  });

  // ---------- viewer actions ----------
  window.__reelixViewerActs = (f, acts) => {
    const img = f.type === 'image' && /\.(png|jpe?g|webp|bmp)$/i.test(f.file);
    if (img) {
      acts.push([T('Hide private info'), async () => {
        toast(T('Looking for private info…')); const r = await api.redact(f.file);
        if (r.error) toast(r.error, 'error'); else if (!r.count) toast(T('No private info was found.'), 'info'); else { toast(`${T('Hidden')}: ${r.count} · ${T('saved as a copy')}`, 'ok'); window.__reelixClose(); }
      }]);
      acts.push([T('Beautify'), async () => { await beautify(f.file, false); toast(T('Beautified copy saved'), 'ok'); window.__reelixClose(); }]);
    }
    if (f.type === 'video') {
      acts.push([T('Edit video'), () => openClipEditor([f.file])]);
      acts.push([T('Export for…'), async () => {
        const list = await api.exportPresets(); const p = await choose('Export for', list.map((x) => ({ ...x, label: x.label })));
        if (!p) return; const r = await api.exportPreset(f.file, p.id); if (r.error) toast(r.error, 'error');
      }]);
      acts.push([T('Subtitles'), async () => {
        const st = S().subtitles, models = await api.speechModels(), m = models.find((x) => x.id === st.model);
        if (m && !m.installed && !(await ask({ title: T('Automatic subtitles'), text: T('The speech engine is downloaded once (about') + ` ${st.model === 'small' ? 500 : 150} MB). ` + T('After that, subtitles are made offline on your PC. Continue?'), ok: T('Download and start') }))) return;
        toast(T('Making subtitles…')); const r = await api.subtitles(f.file, {}); if (r.error) toast(r.error, 'error');
      }]);
      acts.push([T('Upload to YouTube'), () => openYt(f)]);
    }
  };

  // ---------- YouTube ----------
  function paintYt() { const s = S().youtube; $('#ytState').textContent = s.channel ? `${T('Connected')}: ${s.channel}` : T('Not connected'); $('#ytDisconnect').disabled = !s.channel; }
  $('#ytConnect').onclick = async () => { toast(T('Sign in to Google in your browser…')); const r = await api.ytConnect(); if (r.error) toast(r.error, 'error'); else { S().youtube.channel = r.channel; paintYt(); toast(T('Connected to') + ' ' + r.channel, 'ok'); } };
  $('#ytDisconnect').onclick = async () => { await api.ytDisconnect(); S().youtube.channel = ''; S().youtube.token = ''; paintYt(); };
  document.querySelector('.nav[data-page="general"]').addEventListener('click', paintYt);
  let ytFile = null;
  function openYt(f) {
    if (!S().youtube.channel) { toast(T('Connect your YouTube channel first (Settings → YouTube).'), 'error'); return; }
    ytFile = f.file; window.__reelixClose(); $('#ytModal').hidden = false;
    $('#ytTitle').value = f.name.replace(/\.[^.]+$/, ''); $('#ytDesc').value = ''; $('#ytTags').value = ''; $('#ytPriv').value = S().youtube.privacy || 'unlisted';
    $('#thOn').checked = false; $('#thBox').hidden = true; $('#thText').value = ''; thVid = null;
  }
  // ---- thumbnail maker: a frame from the video + big text in the brand kit look ----
  let thVid = null, thT = 0;
  function thLoad() {
    if (thVid) return thDraw();
    thVid = document.createElement('video'); thVid.muted = true; thVid.preload = 'auto'; thVid.src = window.__reelixFileUrl(ytFile);
    thVid.addEventListener('loadeddata', thSeek); thVid.addEventListener('seeked', thDraw);
  }
  function thSeek() { if (thVid && thVid.duration) thVid.currentTime = Math.min(thVid.duration - 0.1, thVid.duration * (+$('#thPos').value / 1000)); }
  async function thDraw() {
    const c = $('#thCanvas'), x = c.getContext('2d'), b = S().brand || {}, W = 1280, H = 720, style = $('#thStyle').value, txt = $('#thText').value.trim();
    x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
    if (thVid && thVid.videoWidth) { const k = Math.max(W / thVid.videoWidth, H / thVid.videoHeight), w = thVid.videoWidth * k, h = thVid.videoHeight * k; x.drawImage(thVid, (W - w) / 2, (H - h) / 2, w, h); }
    const font = `"${b.font || 'Segoe UI'}",sans-serif`;
    if (txt && style === 'band') {
      const g = x.createLinearGradient(0, H * 0.58, 0, H); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.35, (b.secondary || '#0b1a3a') + 'e6'); g.addColorStop(1, b.secondary || '#0b1a3a');
      x.fillStyle = g; x.fillRect(0, H * 0.5, W, H * 0.5);
      x.fillStyle = b.primary || '#1f5fd6'; x.fillRect(64, H - 196, 14, 132);
      x.fillStyle = b.text || '#fff'; x.font = `800 96px ${font}`; x.textBaseline = 'alphabetic';
      let fs = 96; while (x.measureText(txt).width > W - 200 && fs > 40) { fs -= 4; x.font = `800 ${fs}px ${font}`; }
      x.fillText(txt, 100, H - 100);
    } else if (txt && style === 'bold') {
      let fs = 130; x.font = `900 ${fs}px ${font}`; while (x.measureText(txt.toUpperCase()).width > W - 120 && fs > 48) { fs -= 6; x.font = `900 ${fs}px ${font}`; }
      x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round'; x.lineWidth = fs / 7; x.strokeStyle = b.secondary || '#0b1a3a'; x.strokeText(txt.toUpperCase(), W / 2, H * 0.72);
      x.fillStyle = b.text || '#fff'; x.fillText(txt.toUpperCase(), W / 2, H * 0.72); x.textAlign = 'left';
      x.fillStyle = b.primary || '#1f5fd6'; x.fillRect(W / 2 - 120, H * 0.72 + fs * 0.62, 240, 12);
    }
    if ($('#thLogo').checked && b.logo) {
      await new Promise((res) => { const im = new Image(); im.onload = () => { const h = 110, w = im.naturalWidth * h / im.naturalHeight; x.drawImage(im, W - w - 48, 44, w, h); res(); }; im.onerror = res; im.src = window.__reelixFileUrl(b.logo); });
    }
  }
  $('#thOn').onchange = () => { $('#thBox').hidden = !$('#thOn').checked; if ($('#thOn').checked) { if (!$('#thText').value) $('#thText').value = $('#ytTitle').value; thLoad(); } };
  $('#thPos').oninput = () => { clearTimeout(thT); thT = setTimeout(thSeek, 80); };
  $('#thText').oninput = () => thDraw(); $('#thStyle').onchange = () => thDraw(); $('#thLogo').onchange = () => thDraw();
  $('#ytGo').onclick = async () => {
    $('#ytModal').hidden = true;
    let thumb = null; if ($('#thOn').checked) { await thDraw(); thumb = $('#thCanvas').toDataURL('image/jpeg', 0.92); }
    const r = await api.ytUpload(ytFile, { title: $('#ytTitle').value, description: $('#ytDesc').value, privacy: $('#ytPriv').value, tags: $('#ytTags').value.split(',').map((t) => t.trim()).filter(Boolean), thumb });
    if (r.error) toast(r.error, 'error'); else toast(T('Uploaded. Link copied') + ': ' + r.link, 'ok', 9000);
  };

  // ---------- video editor (cut, join, titles, intro/outro) ----------
  let CE = { items: [], sel: 0, cutA: null };
  const ceItem = () => CE.items[CE.sel];
  async function addVideo(file) {
    const p = await api.probe(file), marks = await api.markersGet(file);
    CE.items.push({ id: uid(), type: 'video', file, name: file.split(/[\\/]/).pop(), dur: p.duration || 0, in: 0, out: p.duration || 0, cuts: [], marks: marks || [] });
  }
  async function openClipEditor(files) {
    window.__reelixClose(); CE = { items: [], sel: 0, cutA: null };
    for (const f of files) await addVideo(f);
    $('#ceName').value = (CE.items[0] ? CE.items[0].name.replace(/\.[^.]+$/, '') : 'Edit') + '_edit';
    $('#clipEd').hidden = false; selectItem(0);
  }
  function selectItem(i) {
    CE.sel = Math.max(0, Math.min(i, CE.items.length - 1)); CE.cutA = null;
    const it = ceItem(), v = $('#ceVideo'); if (!it) { renderCE(); return; }
    $('#ceVidTools').hidden = it.type !== 'video'; $('#ceFxTools').hidden = it.type !== 'video'; $('#ceTitleTools').hidden = it.type !== 'title';
    if (it.type === 'video') { $('#ceSpeed').value = String(it.speed || 1); $('#ceRev').checked = !!it.reverse; $('#ceVideo').playbackRate = it.speed || 1; }
    $('.ce-time').hidden = it.type !== 'video'; v.hidden = it.type !== 'video'; $('#ceTitlePrev').hidden = it.type !== 'title';
    if (it.type === 'video') { if (v.dataset.f !== it.file) { v.src = fileUrl(it.file); v.dataset.f = it.file; } v.currentTime = it.in || 0; }
    else {
      v.pause(); $('#ceTText').value = it.text; $('#ceTSub').value = it.sub; $('#ceTSec').value = it.seconds; $('#ceTBg').value = it.bg; $('#ceTCol').value = it.color;
      paintTitle();
    }
    renderCE();
  }
  function paintTitle() { const it = ceItem(); if (!it || it.type !== 'title') return; const p = $('#ceTitlePrev'); p.style.background = it.bg; p.style.color = it.color; p.innerHTML = `<b>${esc(it.text)}</b><span>${esc(it.sub)}</span>`; }
  ['#ceTText', '#ceTSub', '#ceTSec', '#ceTBg', '#ceTCol'].forEach((id) => ($(id).oninput = () => {
    const it = ceItem(); if (!it || it.type !== 'title') return;
    it.text = $('#ceTText').value; it.sub = $('#ceTSub').value; it.seconds = Math.max(0.5, +$('#ceTSec').value || 3); it.bg = $('#ceTBg').value; it.color = $('#ceTCol').value;
    paintTitle(); renderList();
  }));
  const keptDur = (it) => it.type === 'title' ? it.seconds : Math.max(0, (it.out - it.in) - it.cuts.reduce((s, [a, b]) => s + Math.max(0, Math.min(b, it.out) - Math.max(a, it.in)), 0));
  function renderList() {
    const box = $('#ceList'); box.innerHTML = '';
    CE.items.forEach((it, i) => {
      const r = document.createElement('div'); r.className = 'ce-it' + (i === CE.sel ? ' on' : '');
      r.innerHTML = `<span class="nm">${i + 1}. ${it.type === 'title' ? '▣ ' + esc(it.text || T('Title card')) : esc(it.name)}</span><span class="s">${fmtT(keptDur(it))}</span>
        <span class="ops"><button title="Up">▲</button><button title="Down">▼</button><button title="Remove">✕</button></span>`;
      r.onclick = () => selectItem(i);
      const [up, dn, del] = $$('.ops button', r);
      up.onclick = (e) => { e.stopPropagation(); if (i) { [CE.items[i - 1], CE.items[i]] = [CE.items[i], CE.items[i - 1]]; selectItem(i - 1); } };
      dn.onclick = (e) => { e.stopPropagation(); if (i < CE.items.length - 1) { [CE.items[i + 1], CE.items[i]] = [CE.items[i], CE.items[i + 1]]; selectItem(i + 1); } };
      del.onclick = (e) => { e.stopPropagation(); CE.items.splice(i, 1); selectItem(Math.min(i, CE.items.length - 1)); };
      box.append(r);
    });
    $('#ceSum').textContent = `${T('Total length')}: ${fmtT(CE.items.reduce((s, it) => s + keptDur(it), 0))}`;
  }
  function renderTrack() {
    const it = ceItem(), tr = $('#ceTrack'); if (!it || it.type !== 'video' || !it.dur) { tr.innerHTML = ''; return; }
    const pc = (t) => (t / it.dur) * 100;
    tr.innerHTML = `<div class="ce-keep" style="left:${pc(it.in)}%;width:${pc(it.out - it.in)}%"></div>` +
      it.cuts.map(([a, b], k) => `<div class="ce-cut" data-k="${k}" title="${T('Click to undo this cut')}" style="left:${pc(Math.min(a, b))}%;width:${pc(Math.abs(b - a))}%"></div>`).join('') +
      it.marks.map((t) => `<div class="ce-mark" style="left:${pc(t)}%" title="${T('Marker')} ${fmtT(t)}"></div>`).join('') +
      (CE.cutA != null ? `<div class="ce-mark a" style="left:${pc(CE.cutA)}%"></div>` : '') + '<div class="ce-head" id="ceHead"></div>';
    $$('.ce-cut', tr).forEach((c) => (c.onclick = (e) => { e.stopPropagation(); it.cuts.splice(+c.dataset.k, 1); renderCE(); }));
    $$('.ce-mark', tr).forEach((m, k) => (m.onclick = (e) => { e.stopPropagation(); if (it.marks[k] != null) $('#ceVideo').currentTime = it.marks[k]; }));
    tr.onclick = (e) => { const r = tr.getBoundingClientRect(); $('#ceVideo').currentTime = ((e.clientX - r.left) / r.width) * it.dur; };
    headPos();
  }
  function headPos() { const it = ceItem(), h = $('#ceHead'), v = $('#ceVideo'); if (h && it && it.dur) h.style.left = (v.currentTime / it.dur) * 100 + '%'; $('#cePos').textContent = fmtT(v.currentTime) + ' / ' + fmtT(it && it.dur); }
  $('#ceVideo').ontimeupdate = headPos;
  function renderCE() { renderList(); renderTrack(); }
  const now = () => $('#ceVideo').currentTime || 0;
  $('#ceIn').onclick = () => { const it = ceItem(); it.in = Math.min(now(), it.out - 0.1); renderCE(); };
  $('#ceOut').onclick = () => { const it = ceItem(); it.out = Math.max(now(), it.in + 0.1); renderCE(); };
  $('#ceCutA').onclick = () => { CE.cutA = now(); renderTrack(); toast(T('Now go to where the cut should end and click "…to here".'), 'info', 3000); };
  $('#ceCutB').onclick = () => { if (CE.cutA == null) return toast(T('Click "Cut from here" first.'), 'info'); const a = CE.cutA, b = now(); if (Math.abs(b - a) < 0.1) return; ceItem().cuts.push([Math.min(a, b), Math.max(a, b)]); CE.cutA = null; renderCE(); };
  $('#ceAddClip').onclick = async () => { const fs = await api.pickVideos(); for (const f of fs) await addVideo(f); selectItem(CE.items.length - 1); };
  $('#ceAddTitle').onclick = () => { CE.items.splice(CE.sel + 1, 0, { id: uid(), type: 'title', text: T('My video'), sub: (S().brand && S().brand.name) || '', seconds: 3, bg: (S().brand && S().brand.secondary) || '#0b1f40', color: (S().brand && S().brand.text) || '#ffffff' }); selectItem(CE.sel + 1); };
  $('#ceSpeed').onchange = () => { const it = ceItem(); if (!it || it.type !== 'video') return; it.speed = +$('#ceSpeed').value; $('#ceVideo').playbackRate = it.speed; renderCE(); };
  $('#ceRev').onchange = () => { const it = ceItem(); if (!it || it.type !== 'video') return; it.reverse = $('#ceRev').checked; renderCE(); };
  $('#ceExport').onclick = async () => {
    if (!CE.items.length) return;
    $('#clipEd').hidden = true; $('#ceVideo').pause();
    const spec = { name: $('#ceName').value.trim().replace(/[\\/:*?"<>|]/g, '_') || undefined, items: CE.items.map((it) => it.type === 'title' ? it : { type: 'video', file: it.file, in: it.in, out: it.out, cuts: it.cuts, speed: it.speed || 1, reverse: !!it.reverse }) };
    const r = await api.editRender(spec); if (r.error) toast(r.error, 'error');
  };
  window.__reelixOpenEditor = openClipEditor;

  // ---------- ON AIR indicator in the title bar ----------
  let airT = null;
  api.on('onair-state', (d) => {
    const pill = $('#tbOnAir'); clearInterval(airT);
    pill.hidden = !d.on; document.body.classList.toggle('on-air', !!d.on);
    if (!d.on) return;
    pill.title = T('Live on') + ' ' + (d.platforms || []).join(', ');
    const two = (n) => String(n).padStart(2, '0');
    const tick = () => { const s = Math.floor((Date.now() - d.started) / 1000); $('#tbOnAirT').textContent = `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`; };
    tick(); airT = setInterval(tick, 1000);
  });
  pill_click: { const p = $('#tbOnAir'); p.onclick = () => document.querySelector('.nav[data-page="live"]').click(); }
  // sign settings take effect right away
  $('#onAirOpts').addEventListener('change', () => setTimeout(() => api.onAirRefresh(), 150));
  $('#onAirPos').addEventListener('change', () => setTimeout(() => api.onAirRefresh(), 150));
  // keep the interface language in step with the saved setting
  (function syncLang() { const s = window.__reelixSettings && window.__reelixSettings(); if (!s || !window.i18n) return setTimeout(syncLang, 300); window.i18n.setLang(s.general.language || 'auto'); })();
})();
