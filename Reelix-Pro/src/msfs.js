// Reelix Pro - Microsoft Flight Simulator 2024 integration.
// Reelix stays a normal tray app; when this is on it installs a tiny in-game toolbar panel into the sim's
// Community folder. That panel is a thin remote that talks to Reelix's local server (same machine, localhost),
// so recording/screenshots still happen in the one Reelix app. Off by default: nothing shows unless turned on.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

let ctx = null;                 // { settings, saveSettings, send, serverPort, serverKey }
const PKG = 'pixel-norma-reelix-panel';   // folder name inside Community
let watchTimer = null, simRunning = false, lastPanelPing = 0;

const S = () => ctx.settings();
const home = () => os.homedir();
const LOCALAPPDATA = () => process.env.LOCALAPPDATA || path.join(home(), 'AppData', 'Local');
const APPDATA = () => process.env.APPDATA || path.join(home(), 'AppData', 'Roaming');

// ---- find the MSFS 2024 Community folder ----
// First the sim's UserCfg.opt (it holds the real InstalledPackagesPath, so moved folders are covered),
// then the default Store/Steam locations.
function findCommunity() {
  const cfgs = [
    path.join(LOCALAPPDATA(), 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe', 'LocalCache', 'UserCfg.opt'),
    path.join(APPDATA(), 'Microsoft Flight Simulator 2024', 'UserCfg.opt'),
  ];
  for (const c of cfgs) {
    try {
      if (!fs.existsSync(c)) continue;
      const m = fs.readFileSync(c, 'utf8').match(/InstalledPackagesPath\s+"([^"]+)"/i);
      if (m && m[1]) { const comm = path.join(m[1], 'Community'); if (fs.existsSync(comm)) return comm; }
    } catch (_) {}
  }
  const defaults = [
    path.join(LOCALAPPDATA(), 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe', 'LocalCache', 'Packages', 'Community'),
    path.join(APPDATA(), 'Microsoft Flight Simulator 2024', 'Packages', 'Community'),
  ];
  for (const d of defaults) { try { if (fs.existsSync(d)) return d; } catch (_) {} }
  return '';
}

// ---- the in-game package (written into Community) ----
function toolbarIcon() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="40" height="40"><circle cx="12" cy="12" r="9" fill="none" stroke="#fff" stroke-width="2"/><circle cx="12" cy="12" r="3.3" fill="#fff"/></svg>`;
}
function panelHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="ReelixPanel.css"></head>
<body><div id="reelix-ingame" class="rx">
  <div class="rx-top"><span class="rx-dot" id="dot"></span><b>Reelix Pro</b><span id="st">Connecting…</span></div>
  <div class="rx-grid">
    <button class="rx-b big" data-a="record">● Record</button>
    <button class="rx-b" data-a="screenshot">Screenshot</button>
    <button class="rx-b" data-a="replay">Save replay</button>
    <button class="rx-b" data-a="marker">Marker</button>
    <button class="rx-b" data-a="pause">Pause</button>
    <button class="rx-b" data-a="scrollShot">Scrolling shot</button>
  </div>
  <div class="rx-note" id="note">Make sure Reelix Pro is running on this PC.</div>
</div><script src="config.js"></script><script src="ReelixPanel.js"></script></body></html>`;
}
function panelCss() {
  // deep-blue Aero look, matching Reelix; CoherentGT-friendly (flexbox, no backdrop-filter)
  return `:root{--a:#2f6bff}*{box-sizing:border-box}body{margin:0;font-family:"Segoe UI",Arial,sans-serif;color:#eaf2ff;background:linear-gradient(180deg,#0f2a63,#070f24)}
.rx{padding:12px}.rx-top{display:flex;align-items:center;gap:8px;font-size:15px;margin-bottom:10px}
.rx-top #st{margin-left:auto;opacity:.8;font-size:12px}
.rx-dot{width:11px;height:11px;border-radius:50%;background:#7c8aa8}.rx-dot.on{background:#22c55e;box-shadow:0 0 10px #22c55e}
.rx-grid{display:flex;flex-wrap:wrap;gap:8px}
.rx-b{flex:1 1 44%;min-height:58px;border:1px solid rgba(255,255,255,.18);border-radius:14px;background:linear-gradient(180deg,rgba(255,255,255,.14),rgba(255,255,255,.05));color:#fff;font:600 14px "Segoe UI",sans-serif}
.rx-b.big{flex:1 1 100%;min-height:66px;font-size:16px;background:linear-gradient(180deg,#3d7bff,#1d3fb0)}
.rx-b:active{background:var(--a)}
.rx-note{margin-top:10px;font-size:12px;opacity:.7}`;
}
function panelJs() {
  // CoherentGT supports fetch; talk to Reelix on localhost. (Confirmed supported for in-game JS panels.)
  return `(function(){
  var C = window.REELIX || {}, base = 'http://localhost:' + (C.port||8765), K = C.key||'';
  function act(a){ try{ fetch(base+'/api/do?a='+a+'&k='+K,{method:'POST'}); }catch(e){} }
  function ping(){ try{ fetch(base+'/api/ping?k='+K).then(function(r){return r.json();}).then(function(j){ ok(j&&j.state); }).catch(fail); }catch(e){ fail(); } }
  function ok(state){ var d=document.getElementById('dot'); d.className='rx-dot on'; document.getElementById('st').textContent = state && state!=='idle' ? 'Recording' : 'Connected'; document.getElementById('note').style.display='none'; }
  function fail(){ var d=document.getElementById('dot'); d.className='rx-dot'; document.getElementById('st').textContent='Not connected'; document.getElementById('note').style.display='block'; }
  var btns=document.querySelectorAll('.rx-b'); for(var i=0;i<btns.length;i++){ btns[i].onclick=(function(b){return function(){ act(b.getAttribute('data-a')); };})(btns[i]); }
  ping(); setInterval(ping,1500);
})();`;
}
function manifestJson() {
  return JSON.stringify({
    dependencies: [], content_type: 'MISC', title: 'Reelix Pro Panel', manufacturer: 'Pixel Norma',
    creator: 'Pixel Norma', package_version: '1.0.0', minimum_game_version: '1.0.0',
    release_notes: { neutral: { LastUpdate: '', OlderHistory: '' } },
  }, null, 2);
}
function panelXml() {
  // registers the toolbar in-game panel; url points at the HTML inside this package's VFS
  return `<?xml version="1.0" encoding="utf-8"?>
<ModelInfo>
  <InGamePanels>
    <InGamePanel id="REELIX_PANEL" Name="Reelix Pro" url="coui://html_ui/InGamePanels/ReelixPanel/ReelixPanel.html"
      iconUrl="coui://html_ui/icons/toolbar/REELIX.svg" resizeDirections="both" minWidth="320" minHeight="260" />
  </InGamePanels>
</ModelInfo>`;
}

// write every file, then a layout.json listing them (MSFS needs the layout to see the files)
function writeFiles(root) {
  const base = path.join(root, PKG);
  const content = path.join(base, 'reelix-panel');
  const files = {
    [path.join(content, 'html_ui', 'InGamePanels', 'ReelixPanel', 'ReelixPanel.html')]: panelHtml(),
    [path.join(content, 'html_ui', 'InGamePanels', 'ReelixPanel', 'ReelixPanel.css')]: panelCss(),
    [path.join(content, 'html_ui', 'InGamePanels', 'ReelixPanel', 'ReelixPanel.js')]: panelJs(),
    [path.join(content, 'html_ui', 'InGamePanels', 'ReelixPanel', 'config.js')]: `window.REELIX={port:${Number(ctx.serverPort()) || 8765},key:${JSON.stringify(ctx.serverKey() || '')}};`,
    [path.join(content, 'html_ui', 'icons', 'toolbar', 'REELIX.svg')]: toolbarIcon(),
    [path.join(content, 'InGamePanels', 'ReelixPanel.xml')]: panelXml(),
    [path.join(base, 'manifest.json')]: manifestJson(),
  };
  for (const [f, data] of Object.entries(files)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); }
  // layout.json
  const content_items = [];
  const walk = (dir) => { for (const n of fs.readdirSync(dir)) { const p = path.join(dir, n); const st = fs.statSync(p); if (st.isDirectory()) walk(p); else if (path.basename(p) !== 'layout.json' && path.basename(p) !== 'manifest.json') content_items.push({ path: path.relative(base, p).replace(/\\/g, '/'), size: st.size, date: st.mtimeMs * 10000 }); } };
  walk(base);
  fs.writeFileSync(path.join(base, 'layout.json'), JSON.stringify({ content: content_items }, null, 2));
  return base;
}

function installPackage(communityPath) {
  const root = communityPath || findCommunity();
  if (!root || !fs.existsSync(root)) throw new Error('MSFS 2024 Community folder not found. Set it manually in Settings.');
  removePackage(root);
  writeFiles(root);
  return root;
}
function removePackage(communityPath) {
  const root = communityPath || S().msfs.communityPath || findCommunity();
  if (!root) return;
  try { fs.rmSync(path.join(root, PKG), { recursive: true, force: true }); } catch (_) {}
}

// ---- sim running watch ----
function procRunning() {
  return new Promise((res) => execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 8000 }, (e, out) => {
    if (e || !out) return res(false);
    res(/"(FlightSimulator2024|FlightSimulator)\.exe"/i.test(out));
  }));
}
function state() {
  const connected = simRunning && (Date.now() - lastPanelPing < 6000);
  return { enabled: !!(S().msfs && S().msfs.enabled), running: simRunning, connected, path: (S().msfs && S().msfs.communityPath) || '' };
}
function emit() { ctx.send('msfs', state()); }
async function tick() {
  if (process.platform !== 'win32') return;
  const was = simRunning;
  simRunning = await procRunning();
  if (was !== simRunning) { if (ctx.onRun) ctx.onRun(simRunning); ctx.send('msfs-run', simRunning); emit(); }   // main uses this to suppress/restore hotkeys
  else emit();
}
function notePing() { lastPanelPing = Date.now(); }

// ---- enable / disable ----
function apply() {
  const on = !!(S().msfs && S().msfs.enabled);
  if (watchTimer) { clearInterval(watchTimer); watchTimer = null; }
  if (!on) { simRunning = false; emit(); return; }
  if (ctx.ensureServer) { try { ctx.ensureServer(); } catch (_) {} }   // start the local server so config.js gets a live port+key
  // reinstall the package so the port/key in config.js is always current
  try { const root = installPackage(S().msfs.communityPath); S().msfs.communityPath = root; S().msfs.autoInstalled = true; ctx.saveSettings(); }
  catch (e) { S().msfs.autoInstalled = false; ctx.saveSettings(); ctx.send('toast', { kind: 'error', text: e.message }); }
  tick(); watchTimer = setInterval(tick, 4000);
}

function detect() {
  const p = findCommunity();
  if (p) { S().msfs.communityPath = p; ctx.saveSettings(); if (S().msfs.enabled) { if (ctx.ensureServer) { try { ctx.ensureServer(); } catch (_) {} } try { installPackage(p); S().msfs.autoInstalled = true; ctx.saveSettings(); } catch (_) {} } }
  return { path: p, found: !!p };
}

function init(c) {
  ctx = c;
  const { ipcMain } = require('electron');
  if (!S().msfs) S().msfs = { enabled: false, communityPath: '', autoInstalled: false };
  ipcMain.handle('msfs-state', () => state());
  ipcMain.handle('msfs-detect', () => detect());
  ipcMain.handle('msfs-set-path', (_e, p) => { S().msfs.communityPath = p || ''; ctx.saveSettings(); if (S().msfs.enabled && p) { try { installPackage(p); } catch (err) { ctx.send('toast', { kind: 'error', text: err.message }); } } return state(); });
  ipcMain.handle('msfs-enable', (_e, on) => { S().msfs.enabled = !!on; ctx.saveSettings(); if (!on) removePackage(); apply(); return state(); });
  apply();
}

module.exports = { init, state, notePing, running: () => simRunning, apply, removePackage, findCommunity };
