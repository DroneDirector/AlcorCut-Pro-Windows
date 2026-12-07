/* Reelix Pro — in-game overlay screen. Redraws only the small parts that change, once every 1.5 s. */
'use strict';
(function () {
  const api = window.reelix, $ = (q) => document.querySelector(q);
  const T = (s) => (window.ReelixT ? window.ReelixT(s) : s);
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const q = new URLSearchParams(location.search);
  if (q.get('accent')) document.documentElement.style.setProperty('--a', q.get('accent'));
  const setOpacity = (v) => document.documentElement.style.setProperty('--bgA', String(Math.max(0.1, Math.min(0.9, (Number(v) || 30) / 100))));
  setOpacity(q.get('opacity'));

  let S = null, openTile = '', recent = [];
  const close = () => api.goClose();
  $('#close').onclick = close;
  addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const act = (a, v) => api.goAct(a, v);
  const dur = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h ? h + ':' : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`; };
  const pct = (v) => (v == null ? '–' : v + '%');

  // ---------- tiles: one per area, each opens its own panel ----------
  const TILES = [
    { id: 'perf', name: 'Performance', status: (s) => (s.perf.enabled ? ['ON', 'on'] : ['OFF', '']), value: (s) => (s.game && s.game.fps != null ? `${s.game.fps} FPS · ` : '') + (s.net && s.net.ping != null ? `${s.net.ping} ms · ` : '') + `CPU ${pct(s.sys.cpu)} · GPU ${pct(s.sys.gpu)}`,
      go: (s) => [s.perf.enabled ? 'Hide stats overlay' : 'Show stats overlay', s.perf.enabled ? 'on' : '', () => act('perf')] },
    { id: 'boost', name: 'Game Booster', status: (s) => (s.booster.on ? ['ON', 'on'] : ['OFF', '']), value: (s) => (s.booster.on ? `Boosted ${dur(Date.now() - s.booster.since)}` : 'Ready'),
      go: (s) => [s.booster.on ? 'Stop boosting' : 'Boost now', s.booster.on ? 'on' : '', () => act('boost')] },
    { id: 'live', name: 'Live', status: (s) => (s.live.on ? ['LIVE', 'rec'] : ['OFF', '']), value: (s) => (s.live.on ? `${(s.live.platforms || []).join(', ')} · ${dur(Date.now() - s.live.started)}` : 'Not streaming'),
      go: (s) => [s.live.on ? 'End stream' : 'Go live', s.live.on ? 'stop' : '', () => act('live')] },
    { id: 'capture', name: 'Capture', status: (s) => (s.rec.state === 'recording' ? ['REC', 'rec'] : s.rec.state === 'paused' ? ['PAUSED', 'on'] : ['OFF', '']),
      value: (s) => (s.rec.state !== 'idle' ? dur(s.rec.elapsed) : s.replay ? 'Instant replay is on' : 'Ready'),
      go: (s) => [s.rec.state !== 'idle' ? 'Stop recording' : 'Start recording', s.rec.state !== 'idle' ? 'stop' : '', () => act('record')] },
    { id: 'gallery', name: 'Gallery', status: () => ['', ''], value: () => (recent.length ? `${recent.length} latest captures` : 'No captures yet'), go: () => ['Open gallery', '', () => toggle('gallery')] },
    { id: 'settings', name: 'Settings', status: () => ['', ''], value: (s) => `Overlay ${100 - s.general.opacity}% see-through`, go: () => ['Quick settings', '', () => toggle('settings')] },
  ];
  function paintTiles() {
    const box = $('#tiles');
    if (!box.children.length) {
      box.innerHTML = TILES.map((t) => `<div class="tile" data-t="${t.id}"><div class="h"><span>${T(t.name)}</span><span class="st"></span></div><div class="v"></div><button class="go"></button></div>`).join('');
      box.querySelectorAll('.tile').forEach((el) => {
        el.addEventListener('click', (e) => { if (e.target.closest('.go')) return; toggle(el.dataset.t); });
        el.querySelector('.go').onclick = () => TILES.find((t) => t.id === el.dataset.t).go(S)[2]();
      });
    }
    for (const t of TILES) {
      const el = box.querySelector(`[data-t="${t.id}"]`), [st, cls] = t.status(S), [label, gcls] = t.go(S);
      const stEl = el.querySelector('.st'); stEl.textContent = st; stEl.className = 'st ' + cls; stEl.hidden = !st;
      el.querySelector('.v').textContent = t.value(S);
      const g = el.querySelector('.go'); if (g.textContent !== T(label)) g.textContent = T(label); g.className = 'go ' + gcls;
      el.classList.toggle('open', openTile === t.id);
    }
  }
  function toggle(id) { openTile = openTile === id ? '' : id; paintTiles(); paintPanel(true); }

  // ---------- the open panel: more features for that area ----------
  const B = (label, a, v, cls = '') => `<button class="btn ${cls}" data-a="${a}" ${v != null ? `data-v="${esc(v)}"` : ''}>${T(label)}</button>`;
  function panelHtml(s) {
    switch (openTile) {
      case 'perf': {
        const bar = (k, v) => `<div class="m"><span>${T(k)}</span><b>${pct(v)}</b><i><em style="width:${v || 0}%"></em></i></div>`;
        const places = [['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']];
        const items = [['gamefps', 'Game FPS'], ['ping', 'Ping'], ['gputemp', 'GPU temperature'], ['fps', 'Recording frame rate'], ['cpu', 'Processor'], ['gpu', 'Graphics card'], ['ram', 'Memory'], ['dropped', 'Dropped frames'], ['bitrate', 'Bitrate'], ['time', 'Clock']];
        const g = s.game || {};
        const fpsBox = g.fps != null ? `<div class="meters"><div class="m"><span>${T('Game FPS')} · ${esc(g.app)}</span><b>${g.fps}</b></div><div class="m"><span>${T('1% low')}</span><b>${g.low}</b></div><div class="m"><span>${T('Frame time')}</span><b>${g.ms} ms</b></div></div>`
          : g.status === 'permission' ? `<div class="row"><span class="s">${T('Windows needs to allow Reelix to measure game frame rates (once).')}</span>${B('Allow game FPS', 'fpsAllow', null, 'on')}</div><p class="s">${T('Windows asks for admin rights once. Sign out of Windows and in again afterwards.')}</p>`
          : `<p class="s">${g.status === 'missing' ? T('Game FPS is not available on this PC.') : T('Measuring the game frame rate… switch to your game for a moment.')}</p>`;
        const n = s.net || {};
        const netBox = `<div class="meters"><div class="m"><span>${T('Network ping')}</span><b>${n.ping != null ? n.ping + ' ms' : '–'}</b></div><div class="m"><span>${T('Packet loss')}</span><b>${n.loss != null ? n.loss + '%' : '–'}</b></div><div class="m"><span>${T('GPU temperature')}</span><b>${n.gpuTemp != null ? n.gpuTemp + ' °C' : '–'}</b></div></div>`;
        return `<h3>${T('Performance')}</h3>${fpsBox}${netBox}<div class="meters">${bar('Processor', s.sys.cpu)}${bar('Graphics card', s.sys.gpu)}${bar('Memory', s.sys.ram)}</div>
          <div class="row">${B(s.perf.enabled ? 'Hide stats overlay' : 'Show stats overlay', 'perf', null, s.perf.enabled ? 'on' : '')}<span class="s">${T('Place')}:</span>${places.map(([v, l]) => B(l, 'perfPlace', v, s.perf.place === v ? 'on' : '')).join('')}</div>
          <div class="row">${items.map(([k, l]) => `<label class="chip"><input type="checkbox" data-show="${k}" ${s.perf.show[k] ? 'checked' : ''}>${T(l)}</label>`).join('')}</div>
          <p class="s">${T('The stats overlay stays on screen after you close this overlay. Frame rate and bitrate show while recording or streaming.')}</p>`;
      }
      case 'boost': {
        const r = s.booster.result || {};
        return `<h3>${T('Game Booster')}</h3><div class="row">${B(s.booster.on ? 'Stop boosting' : 'Boost now', 'boost', null, s.booster.on ? 'on' : '')}
          ${B(s.launch.enabled ? 'Start game with boost: on' : 'Start game with boost: off', 'launchToggle', null, s.launch.enabled ? 'on' : '')}${B(s.booster.auto ? 'Auto-boost: on' : 'Auto-boost: off', 'autoBoost', null, s.booster.auto ? 'on' : '')}</div>
          ${s.booster.on ? `<div class="row">${r.freedMB > 0 ? `<span class="chip">${r.freedMB} MB ${T('freed')}</span>` : ''}${(r.closed || []).length ? `<span class="chip">${T('Closed')}: ${esc(r.closed.join(', '))}</span>` : ''}<span class="chip">${T('Boosted for')} ${dur(Date.now() - s.booster.since)}</span></div>` : ''}
          <p class="s">${s.launch.active ? `${T('Active game')}: ${esc(s.launch.active)}` : T('No active game chosen. Choose one under Booster in Reelix.')}</p>
          <div class="row">${B('Open Booster in Reelix', 'openApp', 'booster')}</div>`;
      }
      case 'live':
        return `<h3>${T('Live')}</h3><div class="row">${B(s.live.on ? 'End stream' : 'Go live', 'live', null, s.live.on ? 'stop' : 'on')}${B('Mute / unmute microphone', 'micMute')}${B('Previous scene', 'prevScene')}${B('Next scene', 'nextScene')}</div>
          <p class="s">${s.live.on ? `${T('Live on')} ${esc((s.live.platforms || []).join(', '))} · ${dur(Date.now() - s.live.started)}` : T('Goes live with your current Live project and destinations.')}</p>
          <div class="row">${B('Open Live in Reelix', 'openApp', 'live')}</div>`;
      case 'capture':
        return `<h3>${T('Capture')}</h3><div class="row">${B(s.rec.state !== 'idle' ? 'Stop recording' : 'Start recording', 'record', null, s.rec.state !== 'idle' ? 'stop' : 'on')}
          ${s.rec.state !== 'idle' ? B(s.rec.state === 'paused' ? 'Resume' : 'Pause', 'pause') + B('Add a marker', 'marker') : ''}${B('Screenshot', 'screenshot')}${B('Region screenshot', 'region')}${B('Window screenshot', 'windowShot')}</div>
          <div class="row">${B(s.replay ? 'Instant replay: on' : 'Instant replay: off', 'replayToggle', null, s.replay ? 'on' : '')}${s.replay ? B('Save the last moments', 'replay') : ''}</div>
          <p class="s">${T('Screenshots and recordings start after this overlay closes, so it is never in them.')}</p>`;
      case 'gallery':
        return `<h3>${T('Gallery')}</h3>${recent.length ? `<div class="shots">${recent.map((f) => `<div class="shot" data-file="${esc(f.file)}" title="${esc(f.name)}">${f.thumb ? `<img src="${esc('file:///' + f.thumb.replace(/\\/g, '/').replace(/#/g, '%23'))}" alt="" loading="lazy">` : `<span class="ph">${f.type === 'video' ? '▶' : '▣'}</span>`}<span>${esc(f.name)}</span></div>`).join('')}</div>` : `<p class="s">${T('No captures yet')}</p>`}
          <div class="row" style="margin-top:10px">${B('Open the full gallery in Reelix', 'openApp', 'gallery')}</div><p class="s">${T('Click a capture to open it, right-click to show it in its folder.')}</p>`;
      case 'settings':
        return `<h3>${T('Quick settings')}</h3>
          <div class="row"><span class="s">${T('See-through')}:</span><input type="range" id="opac" min="10" max="90" step="5" value="${100 - s.general.opacity}"><span class="s" id="opacV">${100 - s.general.opacity}%</span></div>
          <div class="row">${B(s.general.notifications ? 'Notifications: on' : 'Notifications: off', 'notifications', null, s.general.notifications ? 'on' : '')}${B(s.sound.capture === -1 && s.sound.record === -1 ? 'Sounds: off' : 'Sounds: on', 'sounds', null, s.sound.capture === -1 && s.sound.record === -1 ? '' : 'on')}${B('Mute / unmute microphone', 'micMute')}${B(s.crosshair ? 'Crosshair: on' : 'Crosshair: off', 'crosshair', null, s.crosshair ? 'on' : '')}</div>
          <p class="s">${s.general.hotkey ? `${T('Open or close this overlay with')} ${esc(s.general.hotkey.replace('CommandOrControl', 'Ctrl'))}. ` : ''}${T('While it is open, the other Reelix shortcuts are paused.')}</p>
          <div class="row">${B('All settings in Reelix', 'openApp', 'general')}</div>`;
    }
    return '';
  }
  let lastHtml = '';
  function paintPanel(force) {
    const p = $('#panel');
    if (!openTile) { p.hidden = true; lastHtml = ''; return; }
    // don't rebuild while a slider is being dragged
    if (!force && document.activeElement && document.activeElement.id === 'opac') return;
    const h = panelHtml(S); if (!force && h === lastHtml) return; lastHtml = h;
    p.innerHTML = h; p.hidden = false;
    p.querySelectorAll('[data-a]').forEach((b) => (b.onclick = async () => { const r = await act(b.dataset.a, b.dataset.v); if (b.dataset.a === 'fpsAllow') { const m = document.createElement('p'); m.className = 's'; m.textContent = r && r.ok ? T('Done. Sign out of Windows and in again, then game FPS works.') : (r && r.error) || ''; b.after(m); } }));
    p.querySelectorAll('[data-show]').forEach((c) => (c.onchange = () => act('perfShow', { k: c.dataset.show, on: c.checked })));
    p.querySelectorAll('.shot').forEach((el) => { el.onclick = () => act('open', el.dataset.file); el.oncontextmenu = (e) => { e.preventDefault(); act('showFile', el.dataset.file); }; });
    const o = $('#opac'); if (o) { o.oninput = () => { $('#opacV').textContent = o.value + '%'; setOpacity(100 - o.value); }; o.onchange = () => act('opacity', 100 - o.value); }
  }
  function clock() { $('#clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function paint() { if (!S) return; clock(); paintTiles(); paintPanel(false);
    $('#keyHint').textContent = S.general.hotkey ? `${S.general.hotkey.replace('CommandOrControl', 'Ctrl')} / Esc ${T('to close')}` : `Esc ${T('to close')}`; }

  api.on('go-state', (s) => { S = Object.assign(S || {}, s); if (s.general) setOpacity(s.general.opacity); paint(); });

  // ---------- start: first check for other overlays ----------
  async function start() { $('#warn').hidden = true; $('#top').hidden = false; const s = await api.goState(); S = s; recent = s.recent || []; paint(); }
  function showWarn(list) {
    $('#warnList').innerHTML = `<p class="s">${T('Reelix found these overlays running')}:</p><ul>${list.map((o) => `<li>${esc(o.name)}</li>`).join('')}</ul>`;
    $('#warn').hidden = false; $('#top').hidden = true;
  }
  $('#warnClose').onclick = close;
  $('#killOthers').onclick = async () => { $('#warnMsg').textContent = T('Shutting them down…'); const left = await api.goCloseOthers(current); current = left;
    if (!left.length) start(); else { showWarn(left); $('#warnMsg').textContent = T('Some could not be shut down. Close them yourself, or turn their overlay off in their settings.'); } };
  $('#recheck').onclick = async () => { const left = await api.goOthers(); current = left; if (!left.length) start(); else { showWarn(left); $('#warnMsg').textContent = T('They are still running.'); } };
  let current = [];
  api.goOthers().then((list) => { current = list || []; if (current.length) showWarn(current); else start(); }).catch(start);
})();
