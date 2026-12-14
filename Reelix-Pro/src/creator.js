// Reelix Pro - creator tools: teleprompter, on-screen timer, phone remote + local control API (Stream Deck),
// QR code reader and automatic uploads after a capture.
'use strict';
const { BrowserWindow, ipcMain, clipboard, shell, nativeImage, screen } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const protect = require('./protect');

let ctx = null;
const S = () => ctx.settings();
const R = (...p) => path.join(__dirname, 'renderer', ...p);
const wpref = () => ({ preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: false });

// ======================= teleprompter =======================
// Your script scrolls in a window near the camera. It is hidden from recordings and streams unless overlays are set to be recorded.
let prompter = null;
function prompterToggle() {
  if (prompter && !prompter.isDestroyed()) { prompter.close(); prompter = null; ctx.send('prompter-state', { on: false }); return false; }
  const p = S().prompter, d = screen.getPrimaryDisplay().workArea;
  const w = Math.round(Math.min(d.width * 0.7, Math.max(360, p.width || 760))), h = Math.round(Math.min(d.height * 0.6, Math.max(160, p.height || 300)));
  const b = p.bounds && p.bounds.width ? p.bounds : { x: d.x + Math.round((d.width - w) / 2), y: d.y + 12, width: w, height: h };
  prompter = new BrowserWindow({ ...b, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: true, hasShadow: false, show: false, minWidth: 320, minHeight: 120, webPreferences: wpref() });
  prompter.setAlwaysOnTop(true, 'screen-saver');
  protect.apply(prompter, true);
  prompter.loadFile(R('prompter.html'), { query: { accent: S().general.accent } });
  prompter.once('ready-to-show', () => { prompter.showInactive(); prompter.webContents.send('prompter-config', S().prompter); });
  const keep = () => { if (prompter && !prompter.isDestroyed()) { S().prompter.bounds = prompter.getBounds(); ctx.saveSettings(); } };
  prompter.on('moved', keep); prompter.on('resized', keep);
  prompter.on('closed', () => { prompter = null; ctx.send('prompter-state', { on: false }); });
  ctx.send('prompter-state', { on: true });
  return true;
}
function prompterCmd(c) { if (prompter && !prompter.isDestroyed()) prompter.webContents.send('prompter-config', { ...S().prompter, cmd: c }); }

// ======================= on-screen timer =======================
// Stopwatch, countdown or clock in a corner. Shown in recordings and streams by default (it is meant for viewers).
let timerWin = null;
function timerToggle() {
  if (timerWin && !timerWin.isDestroyed()) { timerWin.close(); timerWin = null; ctx.send('timer-state', { on: false }); return false; }
  const t = S().timer, all = screen.getAllDisplays(), d = all[Math.min(S().video.display || 0, all.length - 1)].bounds;
  const W = { small: 190, normal: 260, large: 360 }[t.size || 'normal'] || 260, H = Math.round(W * 0.36), m = 20, pos = t.place || 'tr';
  const x = pos.endsWith('l') ? d.x + m : pos.endsWith('r') ? d.x + d.width - W - m : d.x + Math.round((d.width - W) / 2);
  const y = pos.startsWith('t') ? d.y + m : d.y + d.height - H - m;
  timerWin = new BrowserWindow({ x, y, width: W, height: H, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: false, hasShadow: false, show: false, focusable: false, webPreferences: wpref() });
  timerWin.setAlwaysOnTop(true, 'screen-saver');
  protect.apply(timerWin, () => !S().timer.capture);
  timerWin.loadFile(R('timer.html'), { query: { accent: S().general.accent } });
  timerWin.once('ready-to-show', () => { timerWin.showInactive(); timerWin.webContents.send('timer-config', { ...S().timer, cmd: 'start' }); });
  timerWin.on('closed', () => { timerWin = null; ctx.send('timer-state', { on: false }); });
  ctx.send('timer-state', { on: true });
  return true;
}
function timerCmd(c) { if (timerWin && !timerWin.isDestroyed()) timerWin.webContents.send('timer-config', { ...S().timer, cmd: c }); }

// ======================= QR code reader =======================
async function qrRead() {
  const region = await ctx.selectRegion('Draw around the QR code');
  if (!region) return null;
  const file = await ctx.grab(region);
  const img = nativeImage.createFromPath(file); const { width, height } = img.getSize();
  const bgra = img.toBitmap(); const rgba = Buffer.alloc(bgra.length);
  for (let i = 0; i < bgra.length; i += 4) { rgba[i] = bgra[i + 2]; rgba[i + 1] = bgra[i + 1]; rgba[i + 2] = bgra[i]; rgba[i + 3] = 255; }
  require('fs').rm(file, { force: true }, () => {});
  const r = require('jsqr')(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length), width, height, { inversionAttempts: 'attemptBoth' });
  if (!r || !r.data) { ctx.send('toast', { kind: 'info', text: 'No QR code found in that area. Try drawing a little bigger around it.' }); return null; }
  clipboard.writeText(r.data);
  ctx.send('qr-result', { text: r.data, link: /^https?:\/\//i.test(r.data) });
  return r.data;
}

// ======================= phone remote + local control API =======================
// One small web server. Phone remote (same Wi-Fi) and tools like Stream Deck use the same addresses; every call needs the secret key.
let server = null, serverInfo = null;
const ACTIONS = ['record', 'pause', 'marker', 'screenshot', 'replay', 'live', 'micMute', 'nextScene', 'prevScene', 'timer', 'timerReset', 'prompter', 'prompterPause', 'draw', 'kill', 'death', 'sound1', 'sound2', 'sound3', 'sound4', 'sound5', 'sound6', 'sound7', 'sound8'];
function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal && !/^169\.254\./.test(a.address)) return a.address;
  return '127.0.0.1';
}
function doAction(a) {
  if (a === 'nextScene' || a === 'prevScene') return ctx.send('studio-action', a);
  if (a === 'timer') return timerToggle();
  if (a === 'timerReset') return timerCmd('reset');
  if (a === 'prompter') return prompterToggle();
  if (a === 'prompterPause') return prompterCmd('toggle');
  ctx.runAction(a);
}
function soundButtons() {
  const sb = S().soundboard || {}; if (!sb.enabled) return '';
  const names = { airhorn: 'Air horn', applause: 'Applause', ding: 'Ding', rimshot: 'Ba-dum-tss', sad: 'Sad trombone', fanfare: 'Victory', whoosh: 'Whoosh', laser: 'Laser', drumroll: 'Drum roll', boing: 'Boing' };
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const b = (sb.slots || []).slice(0, 8).map((x, i) => x && (x.file || x.synth) ? `<button data-a="sound${i + 1}">${esc(x.name || (x.file ? require('path').basename(x.file).replace(/\.[^.]+$/, '') : names[x.synth] || 'Sound ' + (i + 1)))}</button>` : '').join('');
  return b ? `<div class="h">Soundboard</div><div class="g">${b}</div>` : '';
}
function page(key) {
  // the phone page: big buttons in Reelix's look, polls the state every second
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Reelix remote</title>
<style>:root{--a:#2f6bff}*{box-sizing:border-box}body{margin:0;font-family:system-ui,"Segoe UI",sans-serif;background:radial-gradient(120% 80% at 50% 0,#163a8a,#070f24 70%);color:#fff;min-height:100vh;padding:18px 16px 28px}
h1{margin:4px 0 2px;font-size:20px}.s{opacity:.7;font-size:13px;margin-bottom:14px}#st{display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:16px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);margin-bottom:14px;font-variant-numeric:tabular-nums}
#dot{width:12px;height:12px;border-radius:50%;background:#7c8aa8}.on #dot{background:#ff4d4d;box-shadow:0 0 12px #ff4d4d}#tm{font-size:22px;font-weight:700;margin-left:auto}
.g{display:grid;grid-template-columns:1fr 1fr;gap:10px}button{min-height:74px;border:1px solid rgba(255,255,255,.16);border-radius:18px;background:linear-gradient(180deg,rgba(255,255,255,.14),rgba(255,255,255,.05));color:#fff;font:600 16px system-ui,sans-serif;touch-action:manipulation}
button:active{transform:scale(.97);background:var(--a)}button.big{grid-column:1/-1;min-height:96px;font-size:20px;background:linear-gradient(180deg,#3d7bff,#1d3fb0)}.h{margin:18px 2px 8px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;opacity:.6}</style></head>
<body><h1>Reelix Pro</h1><div class="s">Remote control</div><div id="st"><i id="dot"></i><span id="lb">Connecting…</span><span id="tm"></span></div>
<div class="g"><button class="big" data-a="record">● Start / stop recording</button><button data-a="pause">Pause</button><button data-a="marker">Marker</button><button data-a="screenshot">Screenshot</button><button data-a="replay">Save replay</button><a class="big" style="display:flex;align-items:center;justify-content:center;text-decoration:none" href="/gallery?k=${encodeURIComponent(key)}">🖼 Gallery — view &amp; download</a></div>
<div class="h">Live</div><div class="g"><button data-a="live">Go live / end</button><button data-a="micMute">Mute mic</button><button data-a="prevScene">◀ Scene</button><button data-a="nextScene">Scene ▶</button></div>
${soundButtons()}<div class="h">Tools</div><div class="g"><button data-a="prompter">Teleprompter</button><button data-a="prompterPause">Prompter pause</button><button data-a="timer">Timer</button><button data-a="timerReset">Reset timer</button></div>
<script>const K=${JSON.stringify(key)};document.querySelectorAll('button').forEach(b=>b.onclick=()=>{fetch('/api/do?a='+b.dataset.a+'&k='+K,{method:'POST'});if(navigator.vibrate)navigator.vibrate(15)});
const f=s=>{s=Math.floor(s/1000);return[s/3600|0,(s/60|0)%60,s%60].map(n=>String(n).padStart(2,'0')).join(':')};
async function poll(){try{const r=await fetch('/api/state?k='+K);const j=await r.json();document.body.classList.toggle('on',j.state!=='idle');document.getElementById('lb').textContent=j.state==='idle'?(j.live?'Live':'Ready'):j.state==='paused'?'Paused':'Recording';document.getElementById('tm').textContent=j.state==='idle'?'':f(j.elapsed)}catch(e){document.getElementById('lb').textContent='Not connected'}setTimeout(poll,1000)}poll();</script></body></html>`;
}
// ---- phone gallery: view and download recent captures over the LAN ----
function mediaDirs() { return [S().storage.imageDir, S().storage.videoDir].filter(Boolean); }
function recentMedia() {
  const out = [];
  for (const d of mediaDirs()) {
    let names = []; try { names = fs.readdirSync(d); } catch (_) { continue; }
    for (const n of names) {
      if (!/\.(png|jpe?g|webp|gif|bmp|mp4|mkv|mov|webm)$/i.test(n)) continue;
      try { const st = fs.statSync(path.join(d, n)); if (st.isFile()) out.push({ path: path.join(d, n), name: n, mtime: st.mtimeMs, video: /\.(mp4|mkv|mov|webm)$/i.test(n) }); } catch (_) {}
    }
  }
  out.sort((a, b) => b.mtime - a.mtime);
  return out.slice(0, 80);
}
const CTYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', mp4: 'video/mp4', mkv: 'video/x-matroska', mov: 'video/quicktime', webm: 'video/webm' };
function galleryPage(key) {
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const items = recentMedia().map((m) => {
    const src = `/file?k=${encodeURIComponent(key)}&p=${encodeURIComponent(m.name)}`;
    const thumb = m.video ? `<div class="vid">▶</div>` : `<img loading="lazy" src="${src}">`;
    return `<a class="it" href="${src}&dl=1" download="${esc(m.name)}">${thumb}<span>${esc(m.name)}</span></a>`;
  }).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Reelix gallery</title>
<style>*{box-sizing:border-box}body{margin:0;font-family:system-ui,"Segoe UI",sans-serif;background:radial-gradient(120% 80% at 50% 0,#163a8a,#070f24 70%);color:#fff;min-height:100vh;padding:16px}
h1{font-size:19px;margin:2px 0 2px}.s{opacity:.7;font-size:13px;margin-bottom:12px}a.back{color:#9fc0ff;text-decoration:none;font-size:14px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-top:12px}
.it{display:block;border-radius:14px;overflow:hidden;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);text-decoration:none;color:#dfe9ff}
.it img,.it .vid{width:100%;height:120px;object-fit:cover;display:flex;align-items:center;justify-content:center;font-size:30px;background:#0c1836}
.it span{display:block;padding:7px 9px;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.empty{opacity:.7;margin-top:30px;text-align:center}</style></head>
<body><a class="back" href="/?k=${encodeURIComponent(key)}">‹ Remote</a><h1>Reelix Pro gallery</h1><div class="s">Tap a capture to download it to your phone</div>
${items ? `<div class="grid">${items}</div>` : '<div class="empty">No captures yet.</div>'}</body></html>`;
}

function stopServer() { if (server) { try { server.close(); } catch (_) {} server = null; serverInfo = null; } }
function startServer() {
  stopServer();
  const r = S().remote;
  const msfsOn = !!(S().msfs && S().msfs.enabled);
  if (!r.enabled && !r.api && !msfsOn) return null;
  if (!r.key) { r.key = crypto.randomBytes(9).toString('base64url'); ctx.saveSettings(); }
  const host = r.enabled ? '0.0.0.0' : '127.0.0.1', port = Math.max(1024, Math.min(65535, +r.port || 8765));
  server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), key = u.searchParams.get('k');
    const local = /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || '');
    res.setHeader('Access-Control-Allow-Origin', '*');   // the MSFS in-game panel (CoherentGT) needs CORS to call us
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (!local && !r.enabled) { res.writeHead(403); return res.end(); }
    if (key !== r.key) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('Wrong or missing key'); }
    if (u.pathname === '/api/ping') { if (ctx.panelPing) ctx.panelPing(); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(ctx.state())); }
    if (u.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(page(key)); }
    if (u.pathname === '/gallery') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(galleryPage(key)); }
    if (u.pathname === '/file') {
      const name = u.searchParams.get('p') || '';
      const item = recentMedia().find((m) => m.name === name);   // only files in the gallery list can be served (no path tricks)
      if (!item || !fs.existsSync(item.path)) { res.writeHead(404); return res.end(); }
      const ext = path.extname(item.path).slice(1).toLowerCase();
      const headers = { 'Content-Type': CTYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' };
      if (u.searchParams.get('dl')) headers['Content-Disposition'] = `attachment; filename="${encodeURIComponent(item.name)}"`;
      res.writeHead(200, headers); return fs.createReadStream(item.path).pipe(res);
    }
    if (u.pathname === '/api/state') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(ctx.state())); }
    if (u.pathname === '/api/do') {
      const a = u.searchParams.get('a');
      if (!ACTIONS.includes(a)) { res.writeHead(400); return res.end('Unknown action'); }
      try { doAction(a); } catch (_) {}
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":true}');
    }
    res.writeHead(404); res.end();
  });
  server.on('error', (e) => { ctx.send('toast', { kind: 'error', text: `Remote control could not start on port ${port}: ${e.code || e.message}` }); server = null; serverInfo = null; });
  server.listen(port, host);
  const ip = r.enabled ? lanAddress() : '127.0.0.1';
  serverInfo = { url: `http://${ip}:${port}/?k=${r.key}`, api: `http://127.0.0.1:${port}/api/do?a=ACTION&k=${r.key}`, port, lan: !!r.enabled, actions: ACTIONS };
  return serverInfo;
}

// ======================= automatic uploads after a capture =======================
async function afterCapture(type, file) {
  const a = S().autoUpload || {};
  if (type === 'video' && a.youtube) {
    try {
      if (a.minSeconds) { const info = await require('./engine').probe(file); if (info && info.duration < a.minSeconds) return; }
      const extras = require('./extras');
      ctx.send('toast', { kind: 'info', text: 'Uploading to YouTube…' });
      const r = await extras.ytUpload(file, { title: path.basename(file, path.extname(file)), privacy: a.privacy || 'unlisted' });
      if (r && r.link) { ctx.send('toast', { kind: 'ok', text: 'Uploaded to YouTube' }); if (a.copyLink) clipboard.writeText(r.link); }
    } catch (e) { ctx.send('toast', { kind: 'error', text: 'Automatic YouTube upload failed: ' + e.message }); }
  }
}

function init(c) {
  ctx = c;
  ipcMain.handle('prompter-toggle', () => prompterToggle());
  ipcMain.on('prompter-cmd', (_e, c2) => prompterCmd(c2));
  ipcMain.on('prompter-close', () => { if (prompter && !prompter.isDestroyed()) prompter.close(); });
  ipcMain.on('prompter-save', (_e, o) => { Object.assign(S().prompter, o); ctx.saveSettings(); });
  ipcMain.handle('timer-toggle', () => timerToggle());
  ipcMain.on('timer-cmd', (_e, c2) => timerCmd(c2));
  ipcMain.on('timer-close', () => { if (timerWin && !timerWin.isDestroyed()) timerWin.close(); });
  ipcMain.handle('qr-read', () => qrRead().catch((e) => ({ error: e.message })));
  ipcMain.handle('remote-start', () => startServer());
  ipcMain.handle('remote-info', () => serverInfo);
  ipcMain.handle('remote-qr', async (_e, text) => require('qrcode').toDataURL(text, { margin: 1, width: 260, color: { dark: '#0b1a3a', light: '#ffffff' } }));
  ipcMain.handle('remote-newkey', () => { S().remote.key = crypto.randomBytes(9).toString('base64url'); ctx.saveSettings(); return startServer(); });
  startServer();
}
module.exports = { init, afterCapture, prompterToggle, timerToggle, qrRead, startServer, doAction };
