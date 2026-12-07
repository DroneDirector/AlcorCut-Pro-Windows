/* Reelix Pro — Live page + Settings → Live stream (uses ReelixStudio). */
'use strict';
(function () {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const api = window.reelix, ST = window.ReelixStudio;
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const getS = () => window.__reelixSettings();
  const saveS = () => window.__reelixSave();
  let started = false, meterTimer = 0, liveT0 = 0, liveOuts = [];
  const PLAT = { youtube: 'YouTube', twitch: 'Twitch', facebook: 'Facebook', custom: 'Custom server' };
  const KEYHELP = {
    youtube: 'YouTube Studio → Create → Go live → Stream → copy "Stream key".',
    twitch: 'Twitch Creator Dashboard → Settings → Stream → copy "Primary Stream key".',
    facebook: 'facebook.com/live/producer → Go live → Streaming software → copy "Stream key" (tick "Use a persistent stream key" to keep it).',
    custom: 'Any RTMP/RTMPS server: paste its server address and stream key.',
  };

  // ---------- start the studio the first time the Live page opens ----------
  async function ensure() {
    if (started) return; started = true;
    await ST.init($('#studioCanvas'), getS(), (what) => {
      if (what === 'transform') return renderProps(true);
      const typing = (sel) => $(sel).contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      renderScenes(); renderLayers();
      if (!typing('#props') || what === 'widget-error') renderProps();
      if (!typing('#mixer')) renderMixer();
    });
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: true }); s.getTracks().forEach((t) => t.stop()); } catch (_) {}
    await ST.startAudio();
    if (ST.doc.studio) { ST.setStudioMode(true, $('#studioNext')); paintStudio(); }
    renderAll(); paintDest();
    meterTimer = setInterval(meters, 60);
  }
  document.querySelector('.nav[data-page="live"]').addEventListener('click', () => { ensure(); setTimeout(() => window.__reelixPaintStudio && window.__reelixPaintStudio(), 60); });

  // ---------- projects: each remembers its own layout, graphics, mixer, devices, destinations and quality ----------
  let P = { active: null, list: [] };
  async function loadProjects() { P = await api.projectList(); paintProjects(); }
  function paintProjects() {
    const sel = $('#projSel'); if (!sel) return;
    sel.innerHTML = [...P.list].sort((a, b) => a.name.localeCompare(b.name)).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    sel.value = P.active; $('#projDel').disabled = P.list.length < 2;
    const nm = $('#liveProjName'); if (nm) { const a = P.list.find((p) => p.id === P.active); nm.textContent = a ? a.name : ''; }
  }
  const liveNow = () => ST.live && ST.live.on;
  async function applyProject(r) {
    if (!r) return; if (r.error) { window.__reelixToast(r.error, 'error'); paintProjects(); return; }
    P = { active: r.active, list: r.list };
    window.__reelixReplaceSettings(r.settings);
    if (started) { await ST.load(r.active, r.studio, r.settings); ST.setStudioMode(!!ST.doc.studio, $('#studioNext')); renderAll(); paintDest(); }
    paintProjects(); paintSettings(); fillDevices();
    const a = P.list.find((p) => p.id === P.active); window.__reelixToast(`Project "${a ? a.name : ''}" loaded`, 'ok', 2200);
  }
  async function beforeChange() { if (liveNow()) { window.__reelixToast('End the live stream first.', 'error'); paintProjects(); return false; } if (started) await ST.flush(); return true; }
  $('#projSel').onchange = async (e) => { const id = e.target.value; if (id === P.active) return; if (!(await beforeChange())) return; applyProject(await api.projectSwitch(id)); };
  $('#projNew').onclick = async () => {
    if (!(await beforeChange())) return;
    const n = await window.__reelixAsk({ title: 'New live project', text: 'Starts with an empty layout. Your devices, destinations and quality are copied from the current project, and you can change them for this project.', input: `Stream ${P.list.length + 1}` });
    if (n) applyProject(await api.projectCreate(n, null));
  };
  $('#projDup').onclick = async () => {
    if (!(await beforeChange())) return;
    const cur = P.list.find((p) => p.id === P.active);
    const n = await window.__reelixAsk({ title: 'Duplicate project', input: (cur ? cur.name : 'Project') + ' copy' });
    if (n) applyProject(await api.projectCreate(n, P.active));
  };
  $('#projRen').onclick = async () => {
    const cur = P.list.find((p) => p.id === P.active); if (!cur) return;
    const n = await window.__reelixAsk({ title: 'Rename project', input: cur.name });
    if (n && n !== cur.name) { P = await api.projectRename(cur.id, n); paintProjects(); }
  };
  $('#projDel').onclick = async () => {
    const others = P.list.filter((p) => p.id !== P.active); if (!others.length) return;
    const pick = await choose('Delete which project?', others.map((p) => ({ id: p.id, name: p.name })));
    if (!pick) return;
    if (!(await window.__reelixAsk({ title: `Delete the project "${pick.name}"?`, text: 'Are you sure? Its scenes, layers and settings are removed. Your image and video files are not deleted.', ok: 'Delete', danger: true }))) return;
    const r = await api.projectDelete(pick.id); if (r.error) window.__reelixToast(r.error, 'error'); else { P = r; paintProjects(); }
  };
  $('#projExp').onclick = async () => { if (started) await ST.flush(); const f = await api.projectExport(P.active); if (f) window.__reelixToast('Project saved (stream keys left out)', 'ok'); };
  $('#projImp').onclick = async () => { if (!(await beforeChange())) return; applyProject(await api.projectImport()); };
  loadProjects();

  // ---------- studio mode: NEXT UP + ON AIR feeds ----------
  function paintStudio() {
    const on = ST.studioMode;
    $('#studioMode').checked = on;
    $('#pvNext').hidden = $('#pvMid').hidden = $('#pvAirLbl').hidden = !on;
    $('#pvWrap').classList.toggle('studio', on);
    $('#studioHint').textContent = on ? 'Edit the next scene, then press Transition to send it on air' : 'Show the next scene beside the one on air';
    if (on) {
      const D = ST.doc, nx = ST.scene(ST.previewId), air = ST.scene();
      $('#pvNextName').textContent = nx ? nx.name : ''; $('#pvAirName').textContent = air ? air.name : '';
      $('#pvGo').disabled = !nx || nx.id === D.current;
      $('#pvTrans').value = getS().live.transition || 'fade';
      $('#pvAir').classList.toggle('live', !!(ST.live && ST.live.on));
    }
  }
  $('#studioMode').onchange = async (e) => { await ensure(); ST.setStudioMode(e.target.checked, $('#studioNext')); renderAll(); paintStudio(); };
  $('#pvGo').onclick = () => { ST.transitionNow(); renderAll(); paintStudio(); };
  addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !ST.studioMode || !$('.page[data-page="live"]').classList.contains('active') || /INPUT|TEXTAREA|SELECT|BUTTON/.test(document.activeElement.tagName)) return;
    e.preventDefault(); ST.transitionNow(); renderAll(); paintStudio();
  });
  window.__reelixPaintStudio = paintStudio;

  // ---------- previews always fill the space they have (any window size), keeping the canvas shape ----------
  function fitPreviews() {
    const big = matchMedia('(min-width:1251px) and (min-height:620px)').matches;
    for (const cv of [$('#studioCanvas'), $('#studioNext')]) {
      const pane = cv.parentElement; if (!pane || pane.hidden || !cv.width) continue;
      if (!big) { cv.style.width = '100%'; cv.style.height = 'auto'; continue; }
      const lbl = pane.querySelector('.pv-lbl'), lh = lbl && !lbl.hidden ? lbl.offsetHeight + 6 : 0;
      const aw = pane.clientWidth, ah = pane.clientHeight - lh, r = cv.width / cv.height || 16 / 9;
      let w = aw, h = w / r; if (h > ah) { h = Math.max(60, ah); w = h * r; }
      cv.style.width = Math.floor(w) + 'px'; cv.style.height = Math.floor(h) + 'px';
    }
  }
  new ResizeObserver(() => requestAnimationFrame(fitPreviews)).observe($('#pvWrap'));
  addEventListener('resize', () => requestAnimationFrame(fitPreviews));
  const _ps = paintStudio; window.__reelixPaintStudio = () => { _ps(); requestAnimationFrame(fitPreviews); };
  // project "More" menu closes after a choice or a click elsewhere
  $$('.proj-pop .btn').forEach((b) => b.addEventListener('click', () => (b.closest('details').open = false)));
  document.addEventListener('mousedown', (e) => { const d = document.querySelector('.proj-menu'); if (d && d.open && !d.contains(e.target)) d.open = false; });

  function renderAll() { renderScenes(); renderLayers(); renderProps(); renderMixer(); if (window.__reelixPaintStudio) window.__reelixPaintStudio(); }

  // ---------- scenes ----------
  function renderScenes() {
    const box = $('#sceneList'), D = ST.doc; box.innerHTML = '';
    D.scenes.forEach((s, i) => {
      const r = document.createElement('div'); r.className = 'li' + (s.id === D.current ? ' on' : '');
      r.innerHTML = `<span class="nm">${i + 1}. ${esc(s.name)}</span><span class="ops"><button title="Rename">✎</button><button title="Duplicate">⧉</button><button title="Delete">✕</button></span>`;
      if (ST.studioMode && s.id === ST.previewId && s.id !== D.current) r.classList.add('next');
      r.onclick = () => { if (ST.studioMode) ST.previewScene(s.id); else ST.switchScene(s.id); renderAll(); };
      r.ondblclick = () => { if (ST.studioMode) { ST.previewScene(s.id); ST.transitionNow(); renderAll(); } };
      r.title = ST.studioMode ? 'Click: show as next up · double-click: send on air' : '';
      const [ren, dup, del] = $$('.ops button', r);
      ren.onclick = async (e) => { e.stopPropagation(); const n = await window.__reelixAsk({ title: 'Rename scene', input: s.name }); if (n) { ST.renameScene(s.id, n); renderScenes(); } };
      dup.onclick = (e) => { e.stopPropagation(); ST.duplicateScene(s.id); renderScenes(); };
      del.onclick = async (e) => { e.stopPropagation(); if (D.scenes.length < 2) return; if (await window.__reelixAsk({ title: `Delete the scene "${s.name}"?`, text: 'Are you sure? Its layers are removed too.', ok: 'Delete', danger: true })) { ST.removeScene(s.id); renderAll(); } };
      box.append(r);
    });
  }
  $('#addScene').onclick = async () => { const n = await window.__reelixAsk({ title: 'New scene', input: `Scene ${ST.doc.scenes.length + 1}` }); if (n) { ST.addScene(n); renderScenes(); } };
  // scene hotkeys 1-9 while the Live page is open
  addEventListener('keydown', (e) => {
    if (!$('.page[data-page="live"]').classList.contains('active') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    const n = +e.key; if (n >= 1 && n <= 9 && ST.doc.scenes[n - 1]) { ST.switchScene(ST.doc.scenes[n - 1].id); renderAll(); }
    if (e.key === 'Delete' && ST.selected) { ST.removeLayer(ST.selected); renderAll(); }
  });

  // ---------- sources ----------
  const ICON = { display: 'S', window: 'W', camera: 'C', image: 'I', media: 'V', text: 'T', color: 'B', widget: 'Wg', overlay: 'O' };
  function renderLayers() {
    const box = $('#layerList'), sc = ST.editScene(); box.innerHTML = '';
    if (!sc.layers.length) box.innerHTML = '<div class="s">No sources yet. Use "+ Add source".</div>';
    [...sc.layers].reverse().forEach((l) => {
      const r = document.createElement('div'); r.className = 'li' + (l.id === ST.selected ? ' on' : '') + (l.visible ? '' : ' off');
      const kb = l.keys && (l.keys.toggle || l.keys.show || l.keys.hide);
      r.innerHTML = `<span class="ic">${ICON[l.type] || '•'}</span><span class="nm">${esc(l.name)}${kb ? `<small class="li-key">${esc(prettyKey(kb))}</small>` : ''}</span><span class="ops"><button title="Show / hide">${l.visible ? '◉' : '○'}</button><button title="Lock">${l.locked ? '■' : '□'}</button><button title="Up">▲</button><button title="Down">▼</button><button title="Remove">✕</button><button class="li-more" title="More: hotkeys, show for a while, fade, duplicate…">⋮</button></span>`;
      r.onclick = () => { ST.selected = l.id; renderLayers(); renderProps(); };
      const [vis, lock, up, down, del] = $$('.ops button', r);
      vis.onclick = (e) => { e.stopPropagation(); showLayer(l, !l.visible); };
      $('.li-more', r).onclick = (e) => { e.stopPropagation(); layerMenu(l, e.currentTarget); };
      lock.onclick = (e) => { e.stopPropagation(); l.locked = !l.locked; ST.save(); renderLayers(); };
      up.onclick = (e) => { e.stopPropagation(); ST.moveLayer(l.id, 1); renderLayers(); };
      down.onclick = (e) => { e.stopPropagation(); ST.moveLayer(l.id, -1); renderLayers(); };
      del.onclick = async (e) => { e.stopPropagation(); if (await window.__reelixAsk({ title: `Remove "${l.name}"?`, text: 'Are you sure?', ok: 'Remove', danger: true })) { ST.removeLayer(l.id); renderAll(); } };
      box.append(r);
    });
  }
  // ---------- ⋮ layer menu ----------
  const prettyKey = (a) => String(a || '').replace(/CommandOrControl/g, 'Ctrl').replace(/\+/g, ' + ');
  function captureKey(title) {
    return new Promise((res) => {
      const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<div class="modal-box narrow"><div class="modal-h"><b>${esc(title)}</b></div>
        <p class="s">Press the key combination now (for example Ctrl + Shift + 1 or F6). Esc cancels, Backspace removes the hotkey.</p><div class="key-cap" id="kcap">…</div></div>`;
      document.body.append(m); api.hotkeysSuspend(true);
      const done = (v) => { removeEventListener('keydown', kd, true); m.remove(); api.hotkeysSuspend(false); res(v); };
      const kd = (e) => {
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') return done(undefined);
        if (e.key === 'Backspace' || e.key === 'Delete') return done('');
        if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
        const k = e.code.startsWith('Key') ? e.code.slice(3) : e.code.startsWith('Digit') ? e.code.slice(5) : e.code.startsWith('Numpad') ? 'num' + e.code.slice(6).toLowerCase() : /^F\d+$/.test(e.key) ? e.key : e.key.length === 1 ? e.key.toUpperCase() : e.key;
        done([e.ctrlKey && 'CommandOrControl', e.altKey && 'Alt', e.shiftKey && 'Shift', k].filter(Boolean).join('+'));
      };
      addEventListener('keydown', kd, true);
    });
  }
  function closeMenu() { const o = document.getElementById('layerMenu'); if (o) o.remove(); }
  function layerMenu(l, anchor) {
    closeMenu();
    const k = l.keys || {}, menu = document.createElement('div'); menu.id = 'layerMenu'; menu.className = 'layer-menu';
    const item = (a, label, sub) => `<button data-a="${a}"><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
    menu.innerHTML = `<div class="lm-h">${esc(l.name)}</div>
      ${item('kToggle', 'Hotkey: show / hide', k.toggle ? prettyKey(k.toggle) : 'not set')}
      ${item('kShow', 'Hotkey: show', k.show ? prettyKey(k.show) : 'not set')}
      ${item('kHide', 'Hotkey: hide', k.hide ? prettyKey(k.hide) : 'not set')}
      ${item('flash', 'Show for a while', l.autoHide ? `hides after ${l.autoHide} s` : 'off')}
      ${item('fade', l.fade ? 'Fade in and out: on' : 'Fade in and out: off', '')}
      ${item('lock', l.locked ? 'Unlock position' : 'Lock position', '')}
      <hr>${item('front', 'Bring to front', '')}${item('back', 'Send to back', '')}
      ${item('dup', 'Duplicate', '')}${item('rename', 'Rename…', '')}${item('all', 'Copy to all scenes', '')}
      <hr>${item('del', 'Delete', '')}`;
    document.body.append(menu);
    const r = anchor.getBoundingClientRect(); menu.style.top = Math.min(innerHeight - menu.offsetHeight - 8, r.bottom + 4) + 'px'; menu.style.left = Math.max(8, r.right - menu.offsetWidth) + 'px';
    setTimeout(() => addEventListener('mousedown', function off(e) { if (!menu.contains(e.target)) { closeMenu(); removeEventListener('mousedown', off); } }), 0);
    $$('button', menu).forEach((b) => (b.onclick = async () => {
      const a = b.dataset.a; closeMenu(); l.keys = l.keys || {};
      if (a === 'kToggle' || a === 'kShow' || a === 'kHide') {
        const which = { kToggle: 'toggle', kShow: 'show', kHide: 'hide' }[a];
        const v = await captureKey(`${{ toggle: 'Show / hide', show: 'Show', hide: 'Hide' }[which]} "${l.name}"`); if (v === undefined) return;
        if (v) { const clash = ST.allLayers().find((o) => o.id !== l.id && o.keys && Object.values(o.keys).includes(v)); if (clash) return window.__reelixToast(`${prettyKey(v)} is already used for "${clash.name}"`, 'error'); }
        l.keys[which] = v; ST.save(); pushLiveKeys(); renderLayers();
        if (v) window.__reelixToast(`${prettyKey(v)} now ${which === 'toggle' ? 'shows and hides' : which + 's'} "${l.name}" while you are in Live`, 'ok');
      } else if (a === 'flash') {
        const v = await window.__reelixAsk({ title: 'Show for a while', text: 'When this layer is shown (with its hotkey, the phone remote or the eye button), hide it again after this many seconds. 0 turns it off.', input: String(l.autoHide || 10) });
        if (v === null) return; l.autoHide = Math.max(0, Math.min(600, parseInt(v, 10) || 0)); ST.save(); renderLayers();
      } else if (a === 'fade') { l.fade = !l.fade; ST.save(); }
      else if (a === 'lock') { l.locked = !l.locked; ST.save(); renderLayers(); }
      else if (a === 'front' || a === 'back') { ST.toEdge(l.id, a === 'front'); renderLayers(); }
      else if (a === 'dup') { ST.duplicateLayer(l.id); renderAll(); }
      else if (a === 'rename') { const v = await window.__reelixAsk({ title: 'Rename', input: l.name }); if (v) { l.name = v; ST.save(); renderAll(); } }
      else if (a === 'all') { const n = ST.copyToAllScenes(l.id); window.__reelixToast(n ? `Added to ${n} more scene${n > 1 ? 's' : ''}` : 'It is already in every scene', 'ok'); }
      else if (a === 'del') { if (await window.__reelixAsk({ title: `Remove "${l.name}"?`, text: 'Are you sure?', ok: 'Remove', danger: true })) { ST.removeLayer(l.id); renderAll(); pushLiveKeys(); } }
    }));
  }
  // layer hotkeys work while the Live page is open or a stream is on, and then win over every other Reelix shortcut
  function liveKeysActive() { const pg = document.querySelector('section[data-page="live"]'); return !!((pg && pg.classList.contains('active')) || (ST.live && ST.live.on)); }
  function pushLiveKeys() {
    if (!ST.doc) return;
    const list = []; for (const l of ST.allLayers()) for (const [action, acc] of Object.entries(l.keys || {})) if (acc) list.push({ acc, id: l.id, action });
    api.liveKeys(liveKeysActive() ? list : []);
  }
  function showLayer(l, on) {
    ST.setVisible(l.id, on);
    clearTimeout(l._autoT);
    if (on && l.autoHide > 0) l._autoT = setTimeout(() => { ST.setVisible(l.id, false); renderLayers(); }, l.autoHide * 1000);
    renderLayers();
  }
  window.addEventListener('reelix-countdown-done', () => {   // "When the countdown ends, switch to the next scene"
    const sc = (ST.doc && ST.doc.scenes) || []; if (sc.length < 2) return;
    const i = sc.findIndex((x) => x.id === ST.doc.current), j = (i + 1) % sc.length;
    if (ST.studioMode) { ST.previewScene(sc[j].id); ST.transitionNow(); } else ST.switchScene(sc[j].id);
    renderAll();
  });
  api.on('live-key', (d) => {
    const l = ST.allLayers().find((x) => x.id === d.id); if (!l) return;
    if (d.action === 'show') showLayer(l, true); else if (d.action === 'hide') showLayer(l, false); else showLayer(l, !l.visible);
  });
  new MutationObserver(pushLiveKeys).observe(document.querySelector('section[data-page="live"]'), { attributes: true, attributeFilter: ['class'] });
  setInterval(pushLiveKeys, 4000);
  $('#addSource').onchange = async (e) => {
    const t = e.target.value; e.target.value = ''; if (!t) return;
    const { W, H } = ST.size;
    if (t === 'display' || t === 'window') {
      const list = (await api.desktopSources()).filter((s) => s.type === (t === 'display' ? 'screen' : 'window'));
      const pick = await choose(t === 'display' ? 'Choose a screen' : 'Choose a window', list.map((s) => ({ id: s.id, name: s.name, thumb: s.thumb })));
      if (!pick) return;
      const l = ST.addLayer(t, { name: pick.name, src: { sourceId: pick.id } }); setTimeout(() => { ST.fit(l.id, 'fit'); renderProps(); }, 800);
    } else if (t === 'camera') {
      const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      const pick = await choose('Choose a camera', cams.map((c, i) => ({ id: c.deviceId, name: c.label || `Camera ${i + 1}` })));
      if (!pick) return;
      ST.addLayer('camera', { name: pick.name, x: Math.round(W * 0.68), y: Math.round(H * 0.62), w: Math.round(W * 0.3), h: Math.round(H * 0.3), shape: 'rounded', src: { deviceId: pick.id, res: getS().live.cameraRes } });
    } else if (t === 'image' || t === 'media') {
      const p = await api.pickMedia(t); if (!p) return;
      const l = ST.addLayer(t, { name: p.split(/[\\/]/).pop(), src: { path: p, loop: true, audio: false } }); setTimeout(() => { ST.fit(l.id, 'fit'); renderProps(); }, 600);
    } else if (t === 'overlay') {
      const O = window.ReelixOverlays, items = O.list(), tt = (x) => (window.i18n ? window.i18n.t(x) : x);
      const pick = await choose('Add an overlay', items.map((o) => ({ id: o.id, name: `${tt(o.group)} · ${tt(o.name)}` })));
      if (!pick) return;
      ST.addLayer('overlay', O.create(pick.id, W, H)); renderAll();
    } else if (t === 'overlayFile') {
      const p = await api.pickMedia('overlay'); if (!p) return;
      const vid = /\.(webm|mp4|mov)$/i.test(p);
      const l = ST.addLayer(vid ? 'media' : 'image', { name: p.split(/[\\/]/).pop(), src: { path: p, loop: true, audio: false } });
      setTimeout(() => { ST.fit(l.id, 'fit'); renderProps(); }, 600);
    } else if (t === 'text') {
      ST.addLayer('text', { name: 'Text', x: Math.round(W * 0.05), y: Math.round(H * 0.05), w: Math.round(W * 0.4), h: Math.round(H * 0.1), src: { text: 'Live now', size: Math.round(H / 14), color: '#ffffff', outline: '#000000', bg: '', font: 'Segoe UI', bold: true } });
    } else if (t === 'widget') {
      const kind = await choose('Add a widget', [
        { id: 'twitch', name: 'Twitch chat: see what your followers write' },
        { id: 'youtube', name: 'YouTube live chat' },
        { id: 'url', name: 'Alerts, goals, chat box from StreamElements, Streamlabs and others (paste its widget link)' },
        { id: 'web', name: 'Any web page' },
      ]);
      if (!kind) return;
      let url = '', name = 'Widget';
      if (kind.id === 'twitch') {
        const ch = await window.__reelixAsk({ title: 'Twitch chat', text: 'Your Twitch channel name (as in twitch.tv/yourname).', input: '' });
        if (!ch) return; const c = ch.trim().replace(/^.*twitch\.tv\//i, '').replace(/[^A-Za-z0-9_]/g, '');
        url = `https://www.twitch.tv/popout/${c}/chat?popout=&darkpopout`; name = 'Twitch chat';
      } else if (kind.id === 'youtube') {
        const v = await window.__reelixAsk({ title: 'YouTube live chat', text: 'Paste the link of your live stream (or its video ID). You find it in YouTube Studio → Go live → Share.', input: '' });
        if (!v) return; const m = String(v).match(/(?:v=|youtu\.be\/|live\/)([A-Za-z0-9_-]{11})/) || String(v).trim().match(/^([A-Za-z0-9_-]{11})$/);
        if (!m) { window.__reelixToast('That does not look like a YouTube video link.', 'error'); return; }
        url = `https://www.youtube.com/live_chat?is_popout=1&v=${m[1]}`; name = 'YouTube chat';
      } else {
        const u = await window.__reelixAsk({ title: kind.id === 'url' ? 'Widget link' : 'Web page', text: kind.id === 'url' ? 'In StreamElements / Streamlabs, open the overlay or widget and copy its URL (the one made for OBS "Browser source"), then paste it here.' : 'Web address (https://…)', input: 'https://' });
        if (!u || !/^https?:\/\/./i.test(u.trim())) return; url = u.trim(); name = kind.id === 'url' ? 'Alerts / widget' : (() => { try { return new URL(url).hostname; } catch (_) { return 'Web page'; } })();
      }
      const chat = kind.id === 'twitch' || kind.id === 'youtube';
      ST.addLayer('widget', { name, x: chat ? Math.round(W * 0.72) : 0, y: chat ? Math.round(H * 0.08) : 0, w: chat ? Math.round(W * 0.26) : W, h: chat ? Math.round(H * 0.6) : H,
        src: { url, css: '', transparent: true, audio: kind.id === 'url', fps: 30, refreshMin: 0, kind: kind.id } });
    } else if (t === 'color') {
      ST.addLayer('color', { name: 'Background', src: { color: '#0b2556', color2: '#1f5fd6' } }); ST.moveLayer(ST.selected, -999);
    }
    renderAll();
  };
  function choose(title, items) {
    return new Promise((res) => {
      const m = $('#albumModal'); m.hidden = false; $('#albumModal .modal-h b').textContent = title; $('#albumPickNew').hidden = true;
      const box = $('#albumPick'); box.innerHTML = '';
      if (!items.length) box.innerHTML = '<div class="s">Nothing found.</div>';
      items.forEach((it) => {
        const b = document.createElement('button'); b.className = 'gal-node pick';
        b.innerHTML = `${it.thumb ? `<img src="${it.thumb}" alt="">` : ''}<span>${esc(it.name)}</span>`;
        b.onclick = () => { m.hidden = true; $('#albumPickNew').hidden = false; res(it); }; box.append(b);
      });
      $$('[data-close]', m).forEach((x) => (x.onclick = () => { m.hidden = true; $('#albumPickNew').hidden = false; res(null); }));
    });
  }

  // ---------- properties of the selected source ----------
  function renderProps(onlyNumbers) {
    const box = $('#props'), l = ST.selected && ST.layer(ST.selected);
    if (!l) { box.innerHTML = '<div class="s">Select a source to change it.</div>'; return; }
    if (onlyNumbers) { for (const k of ['x', 'y', 'w', 'h']) { const i = $(`[data-k="${k}"]`, box); if (i && document.activeElement !== i) i.value = l[k]; } return; }
    const f = l.filters, c = f.color, k = f.chroma; if (!f.bg) f.bg = { mode: 'off', blur: 14 }; const bgf = f.bg;
    const num = (key, label, v) => `<label class="field sm">${label}<input type="number" data-k="${key}" value="${v}"></label>`;
    const rng = (path, label, min, max, step, v) => `<label class="field wide">${label}<input type="range" class="slider" data-p="${path}" min="${min}" max="${max}" step="${step}" value="${v}"></label>`;
    let typeBox = '';
    if (l.type === 'text') typeBox = `<div class="sub-h">Text</div><textarea data-p="src.text" class="big-text small">${esc(l.src.text)}</textarea>
      <div class="row gap"><label class="field sm">Size<input type="number" data-p="src.size" value="${l.src.size}"></label><label class="field sm">Font<input data-p="src.font" value="${esc(l.src.font || 'Segoe UI')}"></label>
      <label class="field sm">Colour<input type="color" data-p="src.color" value="${l.src.color || '#ffffff'}"></label><label class="field sm">Outline<input type="color" data-p="src.outline" value="${l.src.outline || '#000000'}"></label>
      <label class="field sm">Background<input type="color" data-p="src.bg" value="${l.src.bg || '#000000'}"></label></div>
      <div class="toggles"><label class="tg"><input type="checkbox" data-c="src.bgOn" ${l.src.bg ? 'checked' : ''}><i></i>Background box</label></div>
      <p class="hint">Tip: {time} and {date} show the live clock and date.</p>`;
    if (l.type === 'color') typeBox = `<div class="sub-h">Colour</div><div class="row gap"><label class="field sm">Colour<input type="color" data-p="src.color" value="${l.src.color}"></label><label class="field sm">Gradient to<input type="color" data-p="src.color2" value="${l.src.color2 || l.src.color}"></label></div>`;
    if (l.type === 'overlay') {
      const fl = window.ReelixOverlays.fields(l);
      typeBox = `<div class="sub-h">Overlay</div>` + fl.map(([k, label, type]) => {
        const v = l.src[k] ?? '';
        if (type === 'color') return `<label class="field sm">${label}<input type="color" data-o="${k}" value="${esc(v)}"></label>`;
        if (type === 'number') return `<label class="field sm">${label}<input type="number" min="0" data-o="${k}" value="${esc(v)}"></label>`;
        if (type === 'range') return `<label class="field wide">${label}<input type="range" class="slider" min="0.2" max="3" step="0.1" data-o="${k}" value="${v || 1}"></label>`;
        if (type === 'check') return `<div class="toggles"><label class="tg"><input type="checkbox" data-o="${k}" ${v ? 'checked' : ''}><i></i>${label}</label></div>`;
        if (type === 'textarea') return `<label class="field wide">${label}<textarea class="big-text small" data-o="${k}">${esc(v)}</textarea></label>`;
        return `<label class="field wide">${label}<input data-o="${k}" value="${esc(v)}"></label>`;
      }).join('') + (l.src.overlay === 'poll' ? `<div class="row gap"><button class="btn ghost small" id="pollReset">Start a new vote</button><button class="btn ghost small" id="pollClose">Stop voting</button></div><p class="hint">Viewers vote by typing 1, 2, 3… (or the answer) in Twitch or YouTube chat; each viewer has one vote and can change it. Chat must be connected in Live → Chat.</p>` : '') + `<div class="row gap"><button class="btn ghost small" id="oReplay">Replay animation</button></div>
        <p class="hint">Tip: hide and show this overlay (the eye in the list) to play its animation again on stream.</p>`;
    }
    if (l.type === 'media') typeBox = `<div class="toggles"><label class="tg"><input type="checkbox" data-c="src.loop" ${l.src.loop !== false ? 'checked' : ''}><i></i>Loop</label></div>`;
    if (l.type === 'widget') {
      const er = ST.widgetError(l.id);
      typeBox = `<div class="sub-h">Widget</div>${er ? `<p class="hint">Could not load: ${esc(er)}</p>` : ''}
      <label class="field wide">Web address<input data-w="url" value="${esc(l.src.url || '')}"></label>
      <div class="row gap"><label class="field sm">Frame rate<select data-w="fps"><option value="10">10</option><option value="15">15</option><option value="30">30</option><option value="60">60</option></select></label>
        <label class="field sm">Reload every<select data-w="refreshMin"><option value="0">Never</option><option value="5">5 min</option><option value="15">15 min</option><option value="60">1 hour</option></select></label></div>
      <div class="toggles"><label class="tg"><input type="checkbox" data-wc="transparent" ${l.src.transparent !== false ? 'checked' : ''}><i></i>Transparent background</label>
        <label class="tg"><input type="checkbox" data-wc="audio" ${l.src.audio ? 'checked' : ''}><i></i>Play widget sounds (alerts), heard in the stream through Desktop audio</label></div>
      <label class="field wide">Custom CSS (optional, changes how the page looks)<textarea data-w="css" class="big-text small" placeholder="e.g. body { font-size: 22px; }">${esc(l.src.css || '')}</textarea></label>
      <div class="row gap"><button class="btn ghost small" id="wReload">Reload page</button><button class="btn ghost small" id="wInteract">Interact / sign in</button></div>
      <p class="hint">Chat shows what your viewers and followers write. "Interact / sign in" opens the page in a window so you can log in, scroll or click. Logins are remembered.</p>`;
    }
    if (l.type === 'camera' || l.type === 'display' || l.type === 'window') typeBox = `<button class="btn ghost small" id="pReopen">Reconnect source</button>`;
    box.innerHTML = `
      <div class="sub-h">${esc(l.name)}</div>
      <label class="field wide">Name<input data-p="name" value="${esc(l.name)}"></label>
      <div class="row gap">${num('x', 'X', l.x)}${num('y', 'Y', l.y)}${num('w', 'Width', l.w)}${num('h', 'Height', l.h)}</div>
      <div class="row gap"><button class="btn ghost small" data-fit="fit">Fit</button><button class="btn ghost small" data-fit="fill">Fill</button><button class="btn ghost small" data-fit="stretch">Stretch</button><button class="btn ghost small" data-flip>Flip</button></div>
      ${rng('rot', 'Rotation', -180, 180, 1, l.rot)}${rng('opacity', 'Opacity', 0, 1, 0.01, l.opacity)}
      <div class="row gap"><label class="field sm">Shape<select data-p="shape"><option value="rect">Rectangle</option><option value="rounded">Rounded</option><option value="circle">Circle</option></select></label>
        <label class="field sm">Corner<input type="number" data-p="radius" value="${l.radius}"></label>
        <label class="field sm">Border<input type="number" data-p="border.w" value="${l.border.w}"></label><label class="field sm">Border colour<input type="color" data-p="border.color" value="${l.border.color}"></label>
        <label class="field sm">Blend<select data-p="blend"><option value="source-over">Normal</option><option value="screen">Screen</option><option value="multiply">Multiply</option><option value="overlay">Overlay</option><option value="lighter">Add</option></select></label></div>
      <div class="toggles"><label class="tg"><input type="checkbox" data-c="shadow" ${l.shadow ? 'checked' : ''}><i></i>Drop shadow</label></div>
      ${typeBox}
      <details><summary class="sub-h">Crop</summary>${rng('crop.l', 'Left', 0, 0.45, 0.005, l.crop.l)}${rng('crop.r', 'Right', 0, 0.45, 0.005, l.crop.r)}${rng('crop.t', 'Top', 0, 0.45, 0.005, l.crop.t)}${rng('crop.b', 'Bottom', 0, 0.45, 0.005, l.crop.b)}</details>
      <details><summary class="sub-h">Colour correction</summary>${rng('filters.color.bright', 'Brightness', 0, 200, 1, c.bright)}${rng('filters.color.contrast', 'Contrast', 0, 200, 1, c.contrast)}${rng('filters.color.sat', 'Saturation', 0, 200, 1, c.sat)}${rng('filters.color.hue', 'Hue', -180, 180, 1, c.hue)}${rng('filters.color.blur', 'Blur', 0, 30, 0.5, c.blur)}</details>
      ${['camera', 'media', 'image', 'display', 'window'].includes(l.type) ? `<details class="gs" ${k.on || l.type === 'camera' ? 'open' : ''}><summary class="sub-h">Green screen</summary>
        <div class="toggles"><label class="tg"><input type="checkbox" data-c="filters.chroma.on" ${k.on ? 'checked' : ''}><i></i>Remove the green (or blue) background</label></div>
        <div class="row gap"><label class="field sm">Key colour<input type="color" data-p="filters.chroma.color" value="${k.color}"></label><button class="btn ghost small" data-key="#00ff00">Green</button><button class="btn ghost small" data-key="#0047bb">Blue</button>
          <button class="btn ghost small" id="gsAuto" title="Detects your backdrop colour from the edges of the picture">Auto-detect</button><button class="btn ghost small" id="gsPick" title="Then click on the backdrop in the preview">Pick from preview</button></div>
        ${rng('filters.chroma.sim', 'Similarity', 0.05, 1, 0.01, k.sim)}${rng('filters.chroma.smooth', 'Smoothness', 0.01, 0.5, 0.01, k.smooth)}${rng('filters.chroma.spill', 'Spill reduction', 0, 1, 0.01, k.spill)}
        <div class="row gap"><button class="btn ghost small" id="gsBg">Add a background behind it…</button></div>
        <p class="hint">Even light on the backdrop and no green clothing give the cleanest result. Raise Similarity if bits of green remain, lower it if parts of you disappear.</p></details>` : ''}
      ${l.type === 'camera' ? `<div class="toggles"><label class="tg"><input type="checkbox" data-c="autoFrame" ${l.autoFrame ? 'checked' : ''}><i></i>Auto-frame my face (keeps you centred when you move)</label></div>
        <label class="field">Framing<select data-c="frameZoom"><option value="1.2" ${l.frameZoom == 1.2 ? 'selected' : ''}>Wide</option><option value="1.6" ${!l.frameZoom || l.frameZoom == 1.6 ? 'selected' : ''}>Normal</option><option value="2.2" ${l.frameZoom == 2.2 ? 'selected' : ''}>Close</option></select></label>` : ''}
      ${l.type === 'camera' ? `<details class="gs" ${bgf.mode !== 'off' ? 'open' : ''}><summary class="sub-h">Background (no green screen)</summary>
        <div class="row gap"><label class="field">Background<select data-p="filters.bg.mode"><option value="off">Keep as is</option><option value="blur">Blur it</option><option value="remove">Remove it</option></select></label></div>
        ${rng('filters.bg.blur', 'Blur strength', 4, 40, 1, bgf.blur || 14)}
        <div class="row gap"><button class="btn ghost small" id="segBg">Add a background behind me…</button></div>
        <p class="hint">Finds you in the picture automatically. "Remove it" lets the layers underneath show through. Works best with you clearly in front of the camera.</p></details>` : ''}`;
    $$('select[data-p]', box).forEach((s) => (s.value = get(l, s.dataset.p)));
    const set = (p, v) => { const ks = p.split('.'); let o = l; ks.slice(0, -1).forEach((x) => (o = o[x])); o[ks.at(-1)] = v; ST.save(); if (p === 'name') renderLayers(); };
    $$('[data-k]', box).forEach((i) => (i.oninput = () => { l[i.dataset.k] = +i.value || 0; ST.save(); }));
    $$('[data-p]', box).forEach((i) => (i.oninput = () => { let v = i.type === 'range' || i.type === 'number' ? +i.value : i.value; if (i.dataset.p === 'src.bg' && !$('[data-c="src.bgOn"]', box).checked) return; set(i.dataset.p, v); }));
    $$('[data-c]', box).forEach((i) => (i.onchange = () => { if (i.dataset.c === 'src.bgOn') set('src.bg', i.checked ? $('[data-p="src.bg"]', box).value : ''); else set(i.dataset.c, i.tagName === 'SELECT' ? +i.value : i.checked); }));
    $$('[data-fit]', box).forEach((b) => (b.onclick = () => { ST.fit(l.id, b.dataset.fit); renderProps(); }));
    const sb = $('#segBg', box); if (sb) sb.onclick = async () => { const p = await api.pickMedia('background'); if (!p) return; if (l.filters.bg.mode !== 'remove') set('filters.bg.mode', 'remove');
      const vid = /\.(mp4|webm|mov)$/i.test(p); const bg = ST.addLayerBelow(l.id, vid ? 'media' : 'image', { name: 'Background · ' + p.split(/[\\/]/).pop(), src: { path: p, loop: true, audio: false } }); setTimeout(() => ST.fit(bg.id, 'fill'), 600); renderLayers(); renderProps(); };
    const fl = $('[data-flip]', box); if (fl) fl.onclick = () => { l.flipH = !l.flipH; ST.save(); };
    $$('[data-key]', box).forEach((b) => (b.onclick = () => { set('filters.chroma.color', b.dataset.key); renderProps(); }));
    const ro = $('#pReopen'); if (ro) ro.onclick = () => ST.reopen(l.id);
    // overlay fields
    $$('[data-o]', box).forEach((i) => (i.oninput = i.onchange = () => { l.src[i.dataset.o] = i.type === 'checkbox' ? i.checked : i.type === 'number' || i.type === 'range' ? +i.value : i.value; ST.save(); }));
    const rp = $('#oReplay'); if (rp) rp.onclick = () => { l.visible = false; setTimeout(() => { l.visible = true; ST.save(); }, 400); };
    const pr = $('#pollReset'); if (pr) pr.onclick = () => { window.__reelixPoll.reset(l.id); window.__reelixToast('New vote started', 'ok'); };
    const pc = $('#pollClose'); if (pc) pc.onclick = () => { window.__reelixPoll.close(l.id); window.__reelixToast('Voting stopped. The result stays on screen.', 'ok'); };
    // green screen tools
    const keyOn = (col) => { set('filters.chroma.color', col); if (!l.filters.chroma.on) set('filters.chroma.on', true); renderProps(); };
    const ga = $('#gsAuto'); if (ga) ga.onclick = () => { const c = ST.autoKeyColor(l.id); if (c) { keyOn(c); window.__reelixToast('Backdrop colour detected', 'ok', 2000); } else window.__reelixToast('No green or blue backdrop found at the edges. Use "Pick from preview" instead.', 'info'); };
    const gp = $('#gsPick'); if (gp) gp.onclick = () => { window.__reelixToast('Click on the backdrop in the preview', 'info', 3000); ST.pickColor((c) => { if (c) keyOn(c); else window.__reelixToast('Click inside the selected source in the preview.', 'info'); }); };
    const gb = $('#gsBg'); if (gb) gb.onclick = async () => {
      const kind = await choose('Background behind the green screen', [{ id: 'file', name: 'Image or video from my PC' }, { id: 'color', name: 'Colour / gradient' }]);
      if (!kind) return; const { W, H } = ST.size;
      if (kind.id === 'color') ST.addLayerBelow(l.id, 'color', { name: 'Background', src: { color: '#0b2556', color2: '#1f6bff' } });
      else { const p = await api.pickMedia('background'); if (!p) return; const vid = /\.(mp4|webm|mov)$/i.test(p); const bg = ST.addLayerBelow(l.id, vid ? 'media' : 'image', { name: 'Background · ' + p.split(/[\\/]/).pop(), src: { path: p, loop: true, audio: false } }); setTimeout(() => ST.fit(bg.id, 'fill'), 600); }
      if (!l.filters.chroma.on) set('filters.chroma.on', true);
      renderAll();
    };
    if (l.type === 'widget') {
      $$('select[data-w]', box).forEach((s) => (s.value = String(l.src[s.dataset.w] || (s.dataset.w === 'fps' ? 30 : 0))));
      let wt = 0;
      $$('[data-w]', box).forEach((i) => (i.oninput = i.onchange = () => {
        const k = i.dataset.w, v = i.tagName === 'SELECT' ? +i.value : i.value;
        clearTimeout(wt); wt = setTimeout(() => {
          if (k === 'url') { if (!/^https?:\/\/./i.test(v)) return; l.src.url = v.trim(); ST.save(); ST.reopen(l.id); }
          else if (k === 'refreshMin') { l.src.refreshMin = v; ST.save(); ST.reopen(l.id); }
          else ST.widgetUpdate(l.id, { [k]: v });
        }, k === 'url' ? 900 : 300);
      }));
      $$('[data-wc]', box).forEach((i) => (i.onchange = () => ST.widgetUpdate(l.id, { [i.dataset.wc]: i.checked })));
      $('#wReload').onclick = () => api.widgetReload(l.id);
      $('#wInteract').onclick = () => api.widgetInteract(l.src.url);
    }
  }
  const get = (o, p) => p.split('.').reduce((a, k) => (a ? a[k] : undefined), o);

  // ---------- audio mixer ----------
  // recording devices plugged in right now; the list refreshes when something is plugged in or out
  let audioIns = [];
  async function loadAudioIns() {
    try { audioIns = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications'); } catch (_) { audioIns = []; }
    const ae = document.activeElement;
    if (ST.doc && !($('#mixer').contains(ae) && /INPUT|TEXTAREA|SELECT/.test(ae.tagName))) renderMixer();
  }
  navigator.mediaDevices.addEventListener('devicechange', async () => {
    await loadAudioIns();
    if (!ST.doc) return;
    for (const a of ST.doc.audio) {
      if (a.kind !== 'mic' && !(a.kind === 'desktop' && a.deviceId)) continue;
      const want = a.deviceId && a.deviceId !== 'default' ? a.deviceId : null;
      const there = want ? audioIns.some((d) => d.deviceId === want) : audioIns.some((d) => d.deviceId !== 'default');
      if (there && !liveDevice(a)) ST.updateAudio(a, true);   // plugged (back) in: start using it
    }
    setTimeout(loadAudioIns, 1200);
  });
  let devT = 0; document.addEventListener('reelix-audio-dev', () => { clearTimeout(devT); devT = setTimeout(() => { const ae = document.activeElement; if (ST.doc && !($('#mixer').contains(ae) && ae.tagName === 'SELECT')) renderMixer(); }, 150); });
  setTimeout(loadAudioIns, 500);
  // which device a channel really has open right now (null when nothing is connected and running)
  function liveDevice(a) {
    const c = ST.channelState ? ST.channelState(a.id) : { live: false };
    if (!c.live) return null;
    if (a.kind === 'desktop' && !a.deviceId) return { loopback: true, label: 'All PC sound (what you hear)' };
    const plugged = audioIns.filter((d) => d.deviceId !== 'default');
    const dev = plugged.find((d) => d.deviceId === c.deviceId) || (c.groupId && plugged.find((d) => d.groupId === c.groupId));
    return dev ? { deviceId: dev.deviceId, label: dev.label || c.label } : null;   // not in the plugged-in list = not connected
  }
  function devOptions(a) {
    const cur = a.deviceId || '', lab = (d, i) => (d.label || `Recording device ${i + 1}`).replace(/^Default - /, '');
    const def = audioIns.find((d) => d.deviceId === 'default'), list = audioIns.filter((d) => d.deviceId !== 'default');
    const act = liveDevice(a), isAct = (id) => !!(act && !act.loopback && act.deviceId === id);
    const mark = (on) => (on ? '● ' : '');
    let o = '';
    if (a.kind === 'desktop') o += `<option value="" ${!cur ? 'selected' : ''}>${mark(!!(act && act.loopback))}All PC sound (what you hear)</option>`;
    else o += `<option value="" ${!cur || cur === 'default' ? 'selected' : ''}>${mark((!cur || cur === 'default') && !!act)}Windows default${def ? ' (' + esc(lab(def, 0)) + ')' : ''}</option>`;
    o += list.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === cur ? 'selected' : ''}>${mark(isAct(d.deviceId))}${esc(lab(d, i))}</option>`).join('');
    if (cur && cur !== 'default' && !list.some((d) => d.deviceId === cur)) o += `<option value="${esc(cur)}" selected>Not plugged in</option>`;
    return o;
  }
  function devStatus(a) {
    const act = liveDevice(a), cur = a.deviceId || '';
    if (act) return `<span class="ch-active on" title="The device this channel is using right now">● Active: ${esc(act.label.replace(/^Default - /, ''))}</span>`;
    if (cur && cur !== 'default' && !audioIns.some((d) => d.deviceId === cur)) return '<span class="ch-active off" title="The chosen device is not connected">○ Not plugged in</span>';
    if (!audioIns.filter((d) => d.deviceId !== 'default').length && !(a.kind === 'desktop' && !cur)) return '<span class="ch-active off">○ No recording device plugged in</span>';
    return `<span class="ch-active off">○ ${a.error ? 'Not working' : 'Not connected'}</span>`;
  }
  function renderMixer() {
    const box = $('#mixer'); box.innerHTML = '';
    ST.doc.audio.forEach((a) => {
      const f = a.filters, r = document.createElement('div'); r.className = 'ch';
      r.innerHTML = `<div class="ch-top"><b>${esc(a.name)}</b>${a.error ? `<span class="s"> · ${esc(a.error)}</span>` : ''}
        <span class="ops"><button class="tbtn ${a.muted ? 'on' : ''}" data-a="mute" title="Mute">${a.muted ? 'Muted' : 'Mute'}</button><button class="tbtn ${a.monitor ? 'on' : ''}" data-a="mon" title="Hear this source in your headphones">Monitor</button><button class="tbtn" data-a="fx">Filters</button>${a.kind !== 'desktop' ? '<button class="tbtn" data-a="del" title="Remove">✕</button>' : ''}</span></div>
        ${a.kind === 'desktop' || a.kind === 'mic' ? `<div class="ch-dev"><label class="field sm">${a.kind === 'desktop' ? 'Desktop audio device' : 'Microphone'}<select data-a="dev">${devOptions(a)}</select></label>${devStatus(a)}</div>` : ''}
        <div class="meter-l"><i data-m="${a.id}"></i></div>
        <input type="range" class="slider" min="0" max="2" step="0.01" value="${a.vol}" data-a="vol">
        <div class="ch-fx" hidden>
          <div class="toggles"><label class="tg"><input type="checkbox" data-f="noise" ${f.noise ? 'checked' : ''}><i></i>Noise suppression</label><label class="tg"><input type="checkbox" data-f="echo" ${f.echo ? 'checked' : ''}><i></i>Echo cancellation</label>
          <label class="tg"><input type="checkbox" data-f="gate" ${f.gate ? 'checked' : ''}><i></i>Noise gate</label><label class="tg"><input type="checkbox" data-f="comp" ${f.comp ? 'checked' : ''}><i></i>Compressor</label><label class="tg"><input type="checkbox" data-f="limit" ${f.limit ? 'checked' : ''}><i></i>Limiter (no clipping)</label></div>
          <div class="row gap"><label class="field sm">Gate at (dB)<input type="number" data-n="gateDb" value="${f.gateDb}"></label><label class="field sm">Gain (dB)<input type="number" data-n="gain" value="${f.gain}"></label><label class="field sm">Sync delay (ms)<input type="number" data-n="delay" value="${f.delay}"></label></div>
          <div class="row gap"><label class="field sm">Bass<input type="range" class="slider" min="-12" max="12" data-eq="low" value="${f.eq.low}"></label><label class="field sm">Mids<input type="range" class="slider" min="-12" max="12" data-eq="mid" value="${f.eq.mid}"></label><label class="field sm">Treble<input type="range" class="slider" min="-12" max="12" data-eq="high" value="${f.eq.high}"></label></div>
        </div>`;
      $('[data-a="mute"]', r).onclick = () => { a.muted = !a.muted; ST.updateAudio(a); renderMixer(); };
      $('[data-a="mon"]', r).onclick = () => { a.monitor = !a.monitor; ST.updateAudio(a); renderMixer(); };
      $('[data-a="fx"]', r).onclick = () => { const x = $('.ch-fx', r); x.hidden = !x.hidden; };
      const del = $('[data-a="del"]', r); if (del) del.onclick = async () => { if (await window.__reelixAsk({ title: `Remove "${a.name}"?`, text: 'Are you sure?', ok: 'Remove', danger: true })) { ST.removeAudio(a.id); renderMixer(); } };
      const dv = $('[data-a="dev"]', r); if (dv) dv.onchange = () => { a.deviceId = dv.value; a.activeLabel = ''; ST.updateAudio(a, true); renderMixer(); setTimeout(renderMixer, 1200); };
      $('[data-a="vol"]', r).oninput = (e) => { a.vol = +e.target.value; ST.updateAudio(a); };
      $$('[data-f]', r).forEach((i) => (i.onchange = () => { f[i.dataset.f] = i.checked; ST.updateAudio(a, i.dataset.f === 'noise' || i.dataset.f === 'echo'); }));
      $$('[data-n]', r).forEach((i) => (i.oninput = () => { f[i.dataset.n] = +i.value || 0; ST.updateAudio(a); }));
      $$('[data-eq]', r).forEach((i) => (i.oninput = () => { f.eq[i.dataset.eq] = +i.value; ST.updateAudio(a); }));
      box.append(r);
    });
  }
  function meters() { const lv = ST.levels(); for (const [id, v] of Object.entries(lv)) { const m = document.querySelector(`[data-m="${id}"]`); if (m) m.style.width = (v * 100).toFixed(1) + '%'; } }
  $('#addAudio').onclick = async () => {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
    const pick = await choose('Add an audio device', devs.map((d, i) => ({ id: d.deviceId, name: d.label || `Microphone ${i + 1}` }))); if (!pick) return;
    ST.addAudio('mic', pick.id, pick.name); renderMixer();
  };
  window.reelix.on('studio-action', (a) => {
    if (a === 'live') $('#goLive').click();
    if (a === 'liveEnd' && ST.live && ST.live.on) { ST.endLive(); paintLive(false); api.chatStop(); endOnYouTube(); }   // from the in-game overlay: no question in a hidden window
    if (a === 'nextScene' || a === 'prevScene') {   // remote, MIDI and hotkeys: step through the scenes
      const sc = (ST.doc && ST.doc.scenes) || []; if (!sc.length) return;
      const i = sc.findIndex((x) => x.id === ST.doc.current), j = (i + (a === 'nextScene' ? 1 : -1) + sc.length) % sc.length;
      if (ST.studioMode) { ST.previewScene(sc[j].id); ST.transitionNow(); } else ST.switchScene(sc[j].id);
      renderAll(); window.__reelixPaintStudio && window.__reelixPaintStudio();
    }
    if (a === 'micMute') { const m = ST.doc && ST.doc.audio.find((x) => x.kind === 'mic'); if (m) { m.muted = !m.muted; ST.updateAudio(m); renderMixer(); } }
  });

  // ---------- going live ----------
  function cfg() { const L = getS().live; return { canvas: L.canvas, dest: L.dest, record: L.record, recordCodec: L.recordCodec, recordKbps: L.recordKbps }; }
  // ---------- Broadcast panel: one tile per platform ----------
  // original Reelix icons (official logos can be dropped into renderer/platform-icons/, see the README there)
  const ICONS = {
    youtube: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="13" height="12" rx="3"/><path d="M16 10l5-3v10l-5-3z"/></svg>',
    twitch: '<svg viewBox="0 0 24 24"><path d="M4 5h16v10a2 2 0 01-2 2h-6l-4 3v-3H6a2 2 0 01-2-2z"/><path d="M9 10h.01M12 10h.01M15 10h.01" stroke-width="2.6" stroke-linecap="round"/></svg>',
    facebook: '<svg viewBox="0 0 24 24"><circle cx="9" cy="9" r="3"/><circle cx="16.5" cy="10" r="2.4"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5M14 15.2c.8-.6 1.6-.9 2.5-.9 2.1 0 3.6 1.5 4 4.7"/></svg>',
    custom: '<svg viewBox="0 0 24 24"><circle cx="12" cy="10" r="2"/><path d="M8.5 6.5a5 5 0 000 7M15.5 6.5a5 5 0 010 7M5.6 3.6a9 9 0 000 12.8M18.4 3.6a9 9 0 010 12.8M12 12v9M9 21h6"/></svg>',
  };
  // official logo files found in platform-icons/ (checked by the app, no inline scripts needed)
  let LOGOS = {};
  api.platformLogos().then((l) => { LOGOS = l || {}; paintDest(); }).catch(() => {});
  const logo = (k) => LOGOS[k]
    ? `<span class="bc-mono has-logo"><img class="bc-logo" src="platform-icons/${LOGOS[k]}" alt=""></span>`
    : `<span class="bc-mono">${ICONS[k].replace('<svg ', '<svg fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="22" height="22" ')}</span>`;
  function paintDest() {
    const L = getS().live, box = $('#liveDest');
    $('#ytNote').hidden = !(L.dest.youtube && L.dest.youtube.enabled);
    box.innerHTML = Object.keys(PLAT).map((k) => {
      const d = L.dest[k], ready = !!(d.key || (k === 'custom' && (d.url || d.server)));
      const q = d.quality === 'max' ? 'Platform max' : `${d.height || 1080}p · ${Math.round((d.kbps || 6000) / 100) / 10} Mbps`;
      return `<div class="bc-tile ${d.enabled && ready ? 'on' : ''} ${ready ? '' : 'nokey'}" data-d="${k}">
        ${logo(k)}
        <span class="bc-info"><b>${PLAT[k]}</b><span class="s">${ready ? (d.enabled ? q : 'Off') : 'No stream key'}</span></span>
        ${ready ? `<label class="bc-sw" title="Stream to ${PLAT[k]}"><input type="checkbox" ${d.enabled ? 'checked' : ''}><i></i></label>` : `<button class="link bc-setup">Set up</button>`}
      </div>`;
    }).join('');
    $$('.bc-tile', box).forEach((t) => {
      const k = t.dataset.d, d = L.dest[k], cb = $('input', t), su = $('.bc-setup', t);
      if (cb) { cb.onchange = () => { d.enabled = cb.checked; saveS(); paintDest(); paintSettingsPlan(); }; t.onclick = (e) => { if (e.target.closest('.bc-sw')) return; cb.checked = !cb.checked; cb.onchange(); }; }
      if (su) t.onclick = () => { document.querySelector('.nav[data-page="general"]').click(); setTimeout(() => { const c = $('#liveSettingsCard'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 120); };
    });
    const n = Object.keys(PLAT).filter((k) => L.dest[k].enabled && (L.dest[k].key || (k === 'custom' && (L.dest[k].url || L.dest[k].server)))).length;
    if (!(ST && ST.live && ST.live.on)) $('#goLive').textContent = n > 1 ? `Go live on ${n} platforms` : 'Go live';
  }
  $('#goLive').onclick = async () => {
    await ensure();
    if (ST.live.on) { if (await window.__reelixAsk({ title: 'End the stream?', text: 'Are you sure you want to stop streaming?', ok: 'End stream', danger: true })) { ST.endLive(); paintLive(false); api.chatStop(); endOnYouTube(); } return; }
    const plan = await api.streamPlan(cfg()); if (plan.error) return window.__reelixToast(plan.error, 'error');
    if (getS().live.connCheck) return openConnCheck(plan);
    start();
  };
  async function start() {
    const r = await ST.goLive(cfg());
    if (r.error) return window.__reelixToast(r.error, 'error');
    liveT0 = Date.now(); liveOuts = r.outputs || []; health.reset(); paintLive(true); api.chatStart();
    window.__reelixToast(`You're live: ${r.outputs.filter((o) => o.id !== 'record').map((o) => `${o.name} ${o.res}@${o.fps} ${(o.kbps / 1000).toFixed(1)} Mbps`).join(' · ')}`, 'ok', 7000);
  }
  function paintLive(on, st) {
    const el = $('#liveStatus'); el.classList.toggle('on', on);
    $('#goLive').classList.toggle('ending', on);
    if (!on) $('#goLive').classList.remove('go-clicked');
    if (on) $('#goLive').textContent = 'End stream'; else paintDest();
    const t = on ? new Date(Date.now() - liveT0).toISOString().slice(11, 19) : '';
    $('span', el).textContent = on ? `LIVE ${t}` : 'Offline';
    $('#liveStats').textContent = ''; health.paint(on, st);
    document.querySelector('.bc').classList.toggle('on', on);
    $('#pvAir').classList.toggle('live', on);
  }
  // ---- stream health: actual vs planned bitrate and frame rate, dropped frames, encoder speed, PC load ----
  const health = (() => {
    const hist = []; let last = null, sysT = 0;
    const kb = (b) => { const m = String(b || '').match(/([\d.]+)\s*kbits/); return m ? +m[1] : 0; };
    function reset() { hist.length = 0; last = null; }
    async function sys() { if (Date.now() - sysT < 2500) return; sysT = Date.now(); const l = await api.sysLoad().catch(() => null); if (!l) return;
      $('#hCpu').textContent = l.cpu + '%'; $('#hCpu').className = l.cpu >= 92 ? 'bad' : l.cpu >= 75 ? 'warn' : ''; $('#hRam').textContent = l.ram + '%'; $('#hRam').className = l.ram >= 95 ? 'bad' : l.ram >= 85 ? 'warn' : ''; }
    function paint(on, st) {
      $('#liveHealth').hidden = !on; if (!on || !st) return;
      const target = liveOuts.reduce((a, o) => a + (o.kbps || 0), 0), fpsT = liveOuts.length ? Math.max(...liveOuts.map((o) => o.fps || 0)) : 0;
      const br = kb(st.bitrate), spd = parseFloat(st.speed) || 0, drops = st.dropped || 0, frames = st.frame || 1;
      const dropPct = (drops / Math.max(1, frames + drops)) * 100;
      hist.push(br); if (hist.length > 90) hist.shift();
      $('#hBr').textContent = br ? `${(br / 1000).toFixed(1)} / ${(target / 1000).toFixed(1)} Mbps` : (st.bitrate || '–');
      $('#hFps').textContent = `${Math.round(st.fps || 0)}${fpsT ? ' / ' + fpsT : ''}`;
      $('#hDrop').textContent = `${drops} (${dropPct.toFixed(1)}%)`; $('#hDrop').className = dropPct > 2 ? 'bad' : dropPct > 0.3 ? 'warn' : '';
      $('#hSpd').textContent = spd ? spd.toFixed(2) + '×' : '–'; $('#hSpd').className = spd && spd < 0.95 ? 'bad' : spd && spd < 0.99 ? 'warn' : '';
      const bad = dropPct > 2 || (spd && spd < 0.95), warn = dropPct > 0.3 || (spd && spd < 0.99) || (fpsT && st.fps < fpsT * 0.9);
      $('#hRate').textContent = bad ? 'Poor' : warn ? 'Fair' : 'Excellent'; $('#hRate').className = bad ? 'bad' : warn ? 'warn' : 'good';
      const c = $('#hSpark'), w = c.clientWidth || 240, h = c.clientHeight || 36; if (c.width !== w * 2) { c.width = w * 2; c.height = h * 2; }
      const x = c.getContext('2d'), mx = Math.max(target, ...hist) * 1.1 || 1, acc = getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb') || '31,95,214';
      x.clearRect(0, 0, c.width, c.height);
      if (target) { const ty = c.height - (target / mx) * c.height; x.strokeStyle = 'rgba(255,255,255,.25)'; x.setLineDash([6, 6]); x.beginPath(); x.moveTo(0, ty); x.lineTo(c.width, ty); x.stroke(); x.setLineDash([]); }
      x.beginPath(); hist.forEach((v, i) => { const px = (i / 89) * c.width, py = c.height - (v / mx) * c.height; i ? x.lineTo(px, py) : x.moveTo(px, py); });
      x.strokeStyle = `rgb(${acc})`; x.lineWidth = 3; x.stroke(); x.lineTo((hist.length - 1) / 89 * c.width, c.height); x.lineTo(0, c.height); x.closePath(); x.fillStyle = `rgba(${acc},.18)`; x.fill();
      sys();
    }
    return { reset, paint };
  })();
  api.on('stream-stats', (st) => paintLive(true, st));
  api.on('stream-ended', (d) => { ST.endLive(); paintLive(false); api.chatStop(); if (d.error) window.__reelixToast('The stream stopped: ' + d.error, 'error', 12000); });

  // ---------- connection check (red → green) ----------
  let lastNet = null;
  function connHtml(plan, net) {
    const need = plan.outputs.reduce((a, o) => a + o.kbps, 0) / 1000 + 0.2 * plan.outputs.length;
    if (!net) return `<div class="s">Testing your upload speed…</div>`;
    if (net.error) return `<div class="s">${esc(net.error)}</div>`;
    const ratio = net.up / (need * 1.5);
    const pos = Math.max(2, Math.min(98, ratio * 66));
    const verdict = ratio >= 1.3 ? 'Very good: your connection easily handles this.' : ratio >= 1 ? 'Good: this should run smoothly.' : ratio >= 0.75 ? 'Risky: viewers may see buffering when your connection dips.' : 'Too much for your connection right now: expect dropped frames.';
    const rec = recommend(net.up, plan);
    return `<div class="conn-nums"><div><span>Your upload</span><b>${net.up} Mbps</b></div><div><span>This stream needs</span><b>${need.toFixed(1)} Mbps</b></div><div><span>Ping</span><b>${net.ping} ms</b></div></div>
      <div class="conn-bar"><i style="left:${pos}%"></i></div><div class="conn-scale"><span>Poor</span><span>OK</span><span>Excellent</span></div>
      <div class="conn-verdict">${verdict}</div>
      <div class="s">Recommended for you: <b>${rec.text}</b>. This is only a suggestion; you can stream with any settings.</div>`;
  }
  function recommend(up, plan) {
    const budget = up / 1.5 / Math.max(1, plan.outputs.filter((o) => o.id !== 'record').length);
    const steps = [[2160, 60, 35], [1440, 60, 18], [1080, 60, 9], [1080, 30, 6], [720, 60, 4.5], [720, 30, 3], [480, 30, 1.5]];
    const pick = steps.find(([, , mb]) => mb <= budget) || steps.at(-1);
    return { h: pick[0], fps: pick[1], kbps: Math.round(Math.min(pick[2], budget) * 1000), text: `${pick[0]}p at ${pick[1]} fps, about ${Math.min(pick[2], budget).toFixed(1)} Mbps per platform` };
  }
  async function openConnCheck(plan) {
    const m = $('#connModal'); m.hidden = false; $('#connBox').innerHTML = connHtml(plan, null);
    lastNet = await api.netTest(); $('#connBox').innerHTML = connHtml(plan, lastNet);
    $('#connGo').onclick = () => { m.hidden = true; start(); };
    $('#connNever').onclick = () => { getS().live.connCheck = false; saveS(); window.__reelixToast('Connection check hidden. Turn it back on in Settings → Live stream.', 'info'); m.hidden = true; start(); };
    $('#connUseRec').onclick = () => { if (lastNet && !lastNet.error) applyRec(recommend(lastNet.up, plan)); m.hidden = true; };
  }
  function applyRec(rec) {
    const L = getS().live;
    for (const k of Object.keys(L.dest)) { const d = L.dest[k]; if (!d.enabled) continue; d.quality = 'custom'; d.height = rec.h; d.kbps = rec.kbps; }
    if (rec.fps < L.canvas.fps) L.canvas.fps = rec.fps;
    saveS(); paintSettings(); window.__reelixToast('Recommended settings applied', 'ok');
  }

  // ---------- Settings → Live stream ----------
  async function fillDevices() {
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: true }); s.getTracks().forEach((t) => t.stop()); } catch (_) {}
    const d = await navigator.mediaDevices.enumerateDevices(), L = getS().live;
    const opt = (list, cur, none) => `<option value="">${none}</option>` + list.map((x, i) => `<option value="${x.deviceId}" ${x.deviceId === cur ? 'selected' : ''}>${esc(x.label || `Device ${i + 1}`)}</option>`).join('');
    $('#lsCam').innerHTML = opt(d.filter((x) => x.kind === 'videoinput'), L.camera, 'Default camera');
    $('#lsMic').innerHTML = opt(d.filter((x) => x.kind === 'audioinput'), L.mic, 'Default microphone');
    $('#lsOut').innerHTML = opt(d.filter((x) => x.kind === 'audiooutput'), L.monitorDevice, 'Default speakers / headphones');
  }
  function paintSettings() {
    const L = getS().live, box = $('#lsDest');
    $('#lsCanvas').value = `${L.canvas.w}x${L.canvas.h}`;
    box.innerHTML = Object.keys(PLAT).map((k) => {
      const d = L.dest[k];
      return `<div class="dest" data-k="${k}">
        <div class="card-h"><b>${PLAT[k]}</b><label class="tg"><input type="checkbox" data-v="enabled" ${d.enabled ? 'checked' : ''}><i></i>Stream here</label></div>
        <div class="row gap">
          ${k === 'custom' ? `<label class="field">Server (rtmp:// or rtmps://)<input data-v="url" value="${esc(d.url || '')}"></label>` : `<label class="field">Server (leave empty for automatic)<input data-v="server" value="${esc(d.server || '')}" placeholder="automatic"></label>`}
          <label class="field">Stream key<input type="password" data-v="key" value="${esc(d.key || '')}" autocomplete="off"></label>
          <label class="field sm">Quality<select data-v="quality"><option value="max">Platform maximum</option><option value="custom">Custom</option></select></label>
          ${k === 'youtube' || k === 'custom' ? `<label class="field sm">Codec<select data-v="codec"><option value="h264">H.264</option><option value="hevc">HEVC (H.265)</option><option value="av1">AV1</option></select></label>` : ''}
          <label class="field sm">Resolution<select data-v="height" data-num><option value="720">720p</option><option value="1080">1080p</option><option value="1440">1440p</option><option value="2160">2160p (4K)</option></select></label>
          <label class="field sm">Bitrate (kbps)<input type="number" data-v="kbps" data-num value="${d.kbps}"></label>
        </div>
        <p class="hint">${KEYHELP[k]}</p></div>`;
    }).join('');
    $$('.dest', box).forEach((el) => {
      const d = L.dest[el.dataset.k];
      $$('[data-v]', el).forEach((i) => {
        if (i.tagName === 'SELECT') i.value = String(d[i.dataset.v]);
        const upd = () => { d[i.dataset.v] = i.type === 'checkbox' ? i.checked : i.hasAttribute('data-num') ? +i.value : i.value; saveS(); paintSettingsPlan(); if (started) paintDest(); };
        i.addEventListener(i.type === 'checkbox' || i.tagName === 'SELECT' ? 'change' : 'input', upd);
      });
    });
    paintSettingsPlan();
  }
  let planT = 0;
  function paintSettingsPlan() {
    clearTimeout(planT);
    planT = setTimeout(async () => {
      const p = await api.streamPlan(cfg());
      $('#lsPlan').innerHTML = p.error ? esc(p.error) : 'Will send: ' + p.outputs.map((o) => `<b>${o.name}</b> ${o.res} @ ${o.fps} fps, ${o.codec.toUpperCase()}, ${(o.kbps / 1000).toFixed(1)} Mbps`).join(' · ');
      $('#lsConn').innerHTML = !p.error && getS().live.connCheck ? (lastNet ? connHtml(p, lastNet) : '<button class="btn ghost small" id="lsTest">Check my connection</button>') : '';
      const t = $('#lsTest'); if (t) t.onclick = async () => { $('#lsConn').innerHTML = connHtml(p, null); lastNet = await api.netTest(); paintSettingsPlan(); };
    }, 250);
  }
  $('#lsCanvas').onchange = (e) => { const [w, h] = e.target.value.split('x').map(Number); const L = getS().live; L.canvas.w = w; L.canvas.h = h; saveS(); paintSettingsPlan(); if (started) ST.applySettings(getS()); };
  document.querySelector('.nav[data-page="general"]').addEventListener('click', () => { fillDevices(); paintSettings(); });
  window.__reelixLiveSettingsChanged = () => { if (started) ST.applySettings(getS()); paintSettingsPlan(); };

  // Go live: the animated ring disappears as soon as you click (and while you are live); it comes back if you did not go live after all
  $('#goLive').addEventListener('click', () => {
    const b = $('#goLive'); b.classList.add('go-clicked'); clearTimeout(b._rt);
    b._rt = setTimeout(() => { if (!(ST && ST.live && ST.live.on)) b.classList.remove('go-clicked'); }, 6000);
  }, true);

  // ---- end the broadcast on YouTube too (after the stream to it has stopped) ----
  async function endOnYouTube() {
    const L = getS().live; if (!(L.dest.youtube && L.dest.youtube.enabled) || getS().youtube.endLive === false) return;
    await new Promise((r) => setTimeout(r, 1500));
    const r = await api.ytEndLive().catch(() => null); if (!r || r.skipped) return;
    if (r.ended) window.__reelixToast('The live stream was also ended on YouTube', 'ok');
    else if (r.error === 'not-connected') window.__reelixToast('To end the stream on YouTube automatically, connect your channel in Settings → YouTube', 'info', 9000);
    else if (r.error === 'scope') window.__reelixToast('Reconnect your channel in Settings → YouTube to let Reelix end streams on YouTube', 'info', 9000);
    else if (r.error) window.__reelixToast('Could not end the stream on YouTube: ' + r.error, 'error', 9000);
  }

  // ---- pinned message ----
  function paintPin() { const p = getS().live.pinned || {}; $('#pinText').value = p.text || ''; $('#pinPlace').value = p.place || 'bc'; $('#pinShow').textContent = p.show ? 'Unpin' : 'Pin'; $('#pinShow').classList.toggle('glow', !!p.show); }
  const pinSet = (o) => { const L = getS().live; L.pinned = { ...(L.pinned || {}), ...o }; saveS(); paintPin(); };
  $('#pinShow').onclick = () => { const p = getS().live.pinned || {}; const text = $('#pinText').value.trim(); pinSet({ text, show: !p.show && !!text }); };
  $('#pinText').addEventListener('input', () => pinSet({ text: $('#pinText').value.trim() }));
  $('#pinText').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); pinSet({ text: $('#pinText').value.trim(), show: !!$('#pinText').value.trim() }); } });
  $('#pinPlace').onchange = (e) => pinSet({ place: e.target.value });
  paintPin();

  // ---- chat commands ----
  const lastUse = {};
  function paintCmds() {
    const C = getS().live.chat, layers = ST.allLayers ? ST.allLayers() : [];
    $('#chatCmds').innerHTML = (C.commands || []).map((c, i) => `<div class="row gap chat-cmd" data-i="${i}">
      <label class="field">Command<input data-k="cmd" value="${esc(c.cmd || '')}" placeholder="!socials"></label>
      <label class="field wide">Show layer<select data-k="layer"><option value="">Choose a layer…</option>${layers.map((l) => `<option value="${l.id}" ${l.id === c.layer ? 'selected' : ''}>${esc(l.name)} · ${esc(l.scene)}</option>`).join('')}</select></label>
      <label class="field">For<select data-k="seconds">${[5, 10, 15, 30, 60].map((n) => `<option value="${n}" ${+c.seconds === n ? 'selected' : ''}>${n} s</option>`).join('')}</select></label>
      <button class="btn ghost small danger" data-del>Remove</button></div>`).join('');
    $$('#chatCmds .chat-cmd').forEach((r) => {
      const c = C.commands[+r.dataset.i];
      $$('[data-k]', r).forEach((el) => el.addEventListener('change', () => { c[el.dataset.k] = el.dataset.k === 'seconds' ? +el.value : el.dataset.k === 'cmd' ? el.value.trim().toLowerCase() : el.value; saveS(); }));
      $('[data-del]', r).onclick = () => { C.commands.splice(+r.dataset.i, 1); saveS(); paintCmds(); };
    });
  }
  $('#chatAdd').onclick = () => { const C = getS().live.chat; (C.commands = C.commands || []).push({ cmd: '!', layer: '', seconds: 10 }); saveS(); paintCmds(); };
  document.querySelector('.nav[data-page="general"]').addEventListener('click', paintCmds);
  api.on('chat-msg', (m) => {
    const C = getS().live.chat; if (!C.enabled) return;
    const word = String(m.text || '').trim().split(/\s+/)[0].toLowerCase(); if (!word.startsWith('!')) return;
    const c = (C.commands || []).find((x) => x.cmd && x.cmd.toLowerCase() === word && x.layer); if (!c) return;
    if (Date.now() - (lastUse[word] || 0) < (C.cooldown || 20) * 1000) return;
    lastUse[word] = Date.now(); ST.flashLayer(c.layer, c.seconds);
  });
  const chatSt = {};
  api.on('chat-state', (d) => {
    chatSt[d.platform] = d;
    $('#chatState').textContent = Object.values(chatSt).filter((x) => x.state !== 'off').map((x) => `${x.platform === 'twitch' ? 'Twitch' : 'YouTube'} chat: ${x.state === 'on' ? 'listening' : x.state === 'retry' ? 'reconnecting…' : x.detail || x.state}`).join(' · ');
  });

  // ---- stinger transition ----
  function paintStinger() {
    const st = getS().live.stinger || {}; $('#stingerFile').value = st.file ? st.file.split(/[\\/]/).pop() : ''; $('#stingerCut').value = String(st.cut || 500);
    $('#stingerClear').hidden = !st.file;
  }
  $('#stingerPick').onclick = async () => { const p = await api.pickMedia('stinger'); if (!p) return; const L = getS().live; L.stinger = { ...(L.stinger || {}), file: p }; if (L.transition !== 'stinger') L.transition = 'stinger'; saveS(); paintStinger(); window.__reelixBind && window.__reelixBind(); };
  $('#stingerClear').onclick = () => { const L = getS().live; L.stinger = { ...(L.stinger || {}), file: '' }; if (L.transition === 'stinger') L.transition = 'fade'; saveS(); paintStinger(); window.__reelixBind && window.__reelixBind(); };
  $('#stingerCut').onchange = (e) => { const L = getS().live; L.stinger = { ...(L.stinger || {}), cut: +e.target.value }; saveS(); };
  document.querySelector('.nav[data-page="general"]').addEventListener('click', paintStinger);
  paintStinger();
})();
