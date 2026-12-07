/* Reelix Pro — command palette (Ctrl+K): run any action or open any page by typing. */
'use strict';
(function () {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const click = (sel) => () => { const el = $(sel); if (el) el.click(); };
  const page = (p) => () => { const n = $(`.nav[data-page="${p}"]`); if (n) n.click(); };
  const tr = (t) => (window.i18n && window.i18n.t ? window.i18n.t(t) : t);
  const CMDS = [
    ['Start or stop recording', 'record video rec', click('#recBtn')],
    ['Record a region', 'record area part', click('#btnRegionRec')],
    ['Pause or resume recording', 'pause', click('#pauseBtn')],
    ['Take a screenshot', 'screenshot capture picture full', click('#btnShot')],
    ['Region screenshot', 'screenshot area part', click('#btnRegionShot')],
    ['Window screenshot', 'screenshot window', click('[data-act="windowShot"]')],
    ['Scrolling screenshot', 'scroll long page', click('[data-act="scrollShot"]')],
    ['Repeat screenshots', 'interval repeat', click('[data-act="repeat"]')],
    ['Step-by-step guide', 'guide steps tutorial', click('[data-act="guide"]')],
    ['Copy text from the screen', 'ocr text read', click('[data-act="ocr"]')],
    ['Colour picker', 'color colour pick eyedropper', click('[data-act="picker"]')],
    ['Ruler', 'measure pixels', click('[data-act="ruler"]')],
    ['Draw on screen', 'draw annotate pen', click('[data-act="draw"]')],
    ['Start or stop timelapse', 'timelapse', click('#tlBtn')],
    ['Teleprompter', 'teleprompter script prompter read', click('[data-act="prompter"]')],
    ['On-screen timer', 'timer stopwatch countdown clock', click('[data-act="timer"]')],
    ['Read a QR code', 'qr code scan link', click('[data-act="qr"]')],
    ['Record audio only', 'audio podcast voice mp3 microphone', () => { window.__reelixGo('home'); setTimeout(() => { const b = document.querySelector('#capMode [data-v="audio"]'); if (b) b.click(); }, 60); }],
    ['Show all shortcuts', 'shortcuts hotkeys keys cheat sheet', () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '?' }))],
    ['Phone remote', 'phone remote stream deck control', () => { page('general')(); }],
    ['Go live or end the stream', 'stream live broadcast', () => { page('live')(); setTimeout(click('#goLive'), 150); }],
    ['Transition to the next scene', 'scene studio transition', click('#pvGo')],
    ['Check for updates', 'update version', () => { page('update')(); setTimeout(click('#updCheck'), 150); }],
    ['Export settings', 'backup settings export', click('#setExport')],
    ['Import settings', 'restore settings import', click('#setImport')],
    ['Clean up old captures now', 'cleanup delete old space', click('#cleanNow')],
    ['Open Capture', 'home capture', page('home')], ['Open Video settings', 'video quality bitrate recording', () => window.__reelixGo('recSettings')],
    ['Open Screenshots settings', 'image screenshot format', () => window.__reelixGo('image')], ['Open Live', 'live stream studio scenes', page('live')],
    ['Open Game Booster', 'boost game booster performance fps speed', page('booster')], ['Boost now', 'boost game booster performance', () => { page('booster')(); setTimeout(() => document.getElementById('bstBtn').click(), 300); }], ['Open Watermark', 'watermark logo', page('watermark')], ['Open Storage', 'folder storage save', page('storage')],
    ['Open Gallery', 'gallery captures files', page('gallery')], ['Open Settings', 'settings options hotkeys', page('general')],
    ['Open Updates', 'updates', page('update')],
  ];
  const box = document.createElement('div'); box.className = 'palette'; box.hidden = true;
  box.innerHTML = '<div class="pal-box"><input id="palIn" autocomplete="off" spellcheck="false"><div class="pal-list" id="palList"></div><div class="pal-foot"><kbd>↑</kbd><kbd>↓</kbd> <span>choose</span> <kbd>Enter</kbd> <span>run</span> <kbd>Esc</kbd> <span>close</span></div></div>';
  document.body.append(box);
  const inp = $('#palIn', box), list = $('#palList', box);
  let shown = [], idx = 0;
  function score(q, c) {
    if (!q) return 1;
    const hay = (tr(c[0]) + ' ' + c[0] + ' ' + c[1]).toLowerCase();
    let total = 0;
    for (const w of q.split(/\s+/)) {
      if (!w) continue;
      const i = hay.indexOf(w); if (i >= 0) { total += 10 - Math.min(9, i / 6); continue; }
      let p = 0, ok = true; for (const ch of w) { p = hay.indexOf(ch, p); if (p < 0) { ok = false; break; } p++; }   // letters in order (typos, abbreviations)
      if (!ok) return 0; total += 1;
    }
    return total;
  }
  function render() {
    const q = inp.value.trim().toLowerCase();
    shown = CMDS.map((c) => [score(q, c), c]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).map(([, c]) => c).slice(0, 12);
    idx = Math.min(idx, Math.max(0, shown.length - 1));
    list.innerHTML = shown.length ? shown.map((c, i) => `<button class="pal-i ${i === idx ? 'on' : ''}" data-i="${i}">${tr(c[0])}</button>`).join('') : `<div class="pal-none">${tr('Nothing found')}</div>`;
    $$('.pal-i', list).forEach((b) => { b.onmouseenter = () => { idx = +b.dataset.i; paint(); }; b.onclick = () => run(+b.dataset.i); });
  }
  const paint = () => $$('.pal-i', list).forEach((b, i) => b.classList.toggle('on', i === idx));
  function run(i) { const c = shown[i]; close(); if (c) setTimeout(c[2], 30); }
  function open() { box.hidden = false; inp.value = ''; inp.placeholder = tr('Type a command…'); idx = 0; render(); setTimeout(() => inp.focus(), 10); }
  function close() { box.hidden = true; }
  inp.addEventListener('input', () => { idx = 0; render(); });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(shown.length - 1, idx + 1); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, idx - 1); paint(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(idx); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  box.addEventListener('mousedown', (e) => { if (e.target === box) close(); });
  addEventListener('keydown', (e) => { if (document.querySelector('.listening')) return; if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); box.hidden ? open() : close(); } }, true);
  window.ReelixPalette = { open, close };
})();
