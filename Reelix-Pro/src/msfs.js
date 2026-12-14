// Reelix Pro - Microsoft Flight Simulator integration (2024 and 2020, each handled separately).
// Reelix stays a normal tray app; when on it installs a tiny in-game toolbar panel into each sim's Community
// folder. The panel is a thin remote that talks to Reelix's local server (localhost). Off by default.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

let ctx = null;                 // { settings, saveSettings, send, serverPort, serverKey, ensureServer, onRun }
const PKG = 'pixel-norma-reelix-panel';
let watchTimer = null, simRunning = false, lastPanelPing = 0;

const S = () => ctx.settings();
const home = () => os.homedir();
const LOCALAPPDATA = () => process.env.LOCALAPPDATA || path.join(home(), 'AppData', 'Local');
const APPDATA = () => process.env.APPDATA || path.join(home(), 'AppData', 'Roaming');

// per-sim UserCfg.opt locations (Store + Steam) and default Community folders
function simPaths() {
  return {
    '2024': {
      cfgs: [path.join(LOCALAPPDATA(), 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe', 'LocalCache', 'UserCfg.opt'), path.join(APPDATA(), 'Microsoft Flight Simulator 2024', 'UserCfg.opt')],
      defaults: [path.join(LOCALAPPDATA(), 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe', 'LocalCache', 'Packages', 'Community'), path.join(APPDATA(), 'Microsoft Flight Simulator 2024', 'Packages', 'Community')],
    },
    '2020': {
      cfgs: [path.join(LOCALAPPDATA(), 'Packages', 'Microsoft.FlightSimulator_8wekyb3d8bbwe', 'LocalCache', 'UserCfg.opt'), path.join(APPDATA(), 'Microsoft Flight Simulator', 'UserCfg.opt')],
      defaults: [path.join(LOCALAPPDATA(), 'Packages', 'Microsoft.FlightSimulator_8wekyb3d8bbwe', 'LocalCache', 'Packages', 'Community'), path.join(APPDATA(), 'Microsoft Flight Simulator', 'Packages', 'Community')],
    },
  };
}
function findCommunity(sim) {
  const p = simPaths()[sim]; if (!p) return '';
  for (const c of p.cfgs) {
    try { if (!fs.existsSync(c)) continue; const m = fs.readFileSync(c, 'utf8').match(/InstalledPackagesPath\s+"([^"]+)"/i); if (m && m[1]) { const comm = path.join(m[1], 'Community'); if (fs.existsSync(comm)) return comm; } } catch (_) {}
  }
  for (const d of p.defaults) { try { if (fs.existsSync(d)) return d; } catch (_) {} }
  return '';
}

// per-sim config in settings: S().msfs.v2024 / v2020 = { path, installed, use }
function cfg(sim) { const m = S().msfs; if (!m['v' + sim]) m['v' + sim] = { path: '', installed: false, use: true }; if (m['v' + sim].use === undefined) m['v' + sim].use = true; return m['v' + sim]; }
function simFound(sim) { const c = cfg(sim); try { if (c.path && fs.existsSync(c.path)) return true; } catch (_) {} return !!findCommunity(sim); }

// ---- the in-game package files (same for both sims) ----
function toolbarIcon() { return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="40" height="40"><circle cx="12" cy="12" r="9" fill="none" stroke="#fff" stroke-width="2"/><circle cx="12" cy="12" r="3.3" fill="#fff"/></svg>`; }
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
  return `:root{--a:#2f6bff}*{box-sizing:border-box}body{margin:0;font-family:"Segoe UI",Arial,sans-serif;color:#eaf2ff;background:linear-gradient(180deg,#0f2a63,#070f24)}
.rx{padding:12px}.rx-top{display:flex;align-items:center;gap:8px;font-size:15px;margin-bottom:10px}.rx-top #st{margin-left:auto;opacity:.8;font-size:12px}
.rx-dot{width:11px;height:11px;border-radius:50%;background:#7c8aa8}.rx-dot.on{background:#22c55e;box-shadow:0 0 10px #22c55e}
.rx-grid{display:flex;flex-wrap:wrap;gap:8px}
.rx-b{flex:1 1 44%;min-height:58px;border:1px solid rgba(255,255,255,.18);border-radius:14px;background:linear-gradient(180deg,rgba(255,255,255,.14),rgba(255,255,255,.05));color:#fff;font:600 14px "Segoe UI",sans-serif}
.rx-b.big{flex:1 1 100%;min-height:66px;font-size:16px;background:linear-gradient(180deg,#3d7bff,#1d3fb0)}.rx-b:active{background:var(--a)}
.rx-note{margin-top:10px;font-size:12px;opacity:.7}`;
}
function panelJs() {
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
function manifestJson() { return JSON.stringify({ dependencies: [], content_type: 'MISC', title: 'Reelix Pro Panel', manufacturer: 'Pixel Norma', creator: 'Pixel Norma', package_version: '1.0.0', minimum_game_version: '1.0.0', release_notes: { neutral: { LastUpdate: '', OlderHistory: '' } } }, null, 2); }
function panelXml() { return `<?xml version="1.0" encoding="utf-8"?>
<ModelInfo>
  <InGamePanels>
    <InGamePanel id="REELIX_PANEL" Name="Reelix Pro" url="coui://html_ui/InGamePanels/ReelixPanel/ReelixPanel.html"
      iconUrl="coui://html_ui/icons/toolbar/REELIX.svg" resizeDirections="both" minWidth="320" minHeight="260" />
  </InGamePanels>
</ModelInfo>`; }

function writeFiles(root) {
  const base = path.join(root, PKG), content = path.join(base, 'reelix-panel');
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
  const items = [];
  const walk = (dir) => { for (const n of fs.readdirSync(dir)) { const p = path.join(dir, n); const st = fs.statSync(p); if (st.isDirectory()) walk(p); else if (path.basename(p) !== 'layout.json' && path.basename(p) !== 'manifest.json') items.push({ path: path.relative(base, p).replace(/\\/g, '/'), size: st.size, date: st.mtimeMs * 10000 }); } };
  walk(base);
  fs.writeFileSync(path.join(base, 'layout.json'), JSON.stringify({ content: items }, null, 2));
  return base;
}

function installInto(root) { if (!root || !fs.existsSync(root)) return false; try { fs.rmSync(path.join(root, PKG), { recursive: true, force: true }); } catch (_) {} writeFiles(root); return true; }
function installSim(sim) {
  const c = cfg(sim);
  if (c.use === false) { removeSim(sim); return false; }   // the user chose not to add it to this sim
  const root = (c.path && fs.existsSync(c.path)) ? c.path : findCommunity(sim);
  if (!root) { c.installed = false; return false; }
  c.path = root; c.installed = installInto(root); return c.installed;
}
function removeSim(sim) { const c = cfg(sim); const root = c.path || findCommunity(sim); if (root) { try { fs.rmSync(path.join(root, PKG), { recursive: true, force: true }); } catch (_) {} } c.installed = false; }

// ---- sim running watch (either 2020 or 2024) ----
function procRunning() { return new Promise((res) => execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 8000 }, (e, out) => { if (e || !out) return res(false); res(/"(FlightSimulator2024|FlightSimulator)\.exe"/i.test(out)); })); }
function state() {
  const connected = simRunning && (Date.now() - lastPanelPing < 6000);
  const one = (sim) => ({ ...cfg(sim), found: simFound(sim) });
  return { enabled: !!(S().msfs && S().msfs.enabled), running: simRunning, connected, v2024: one('2024'), v2020: one('2020') };
}
function emit() { ctx.send('msfs', state()); }
async function tick() {
  if (process.platform !== 'win32') return;
  const was = simRunning; simRunning = await procRunning();
  if (was !== simRunning) { if (ctx.onRun) ctx.onRun(simRunning); ctx.send('msfs-run', simRunning); emit(); } else emit();
}
function notePing() { lastPanelPing = Date.now(); }

function apply() {
  const on = !!(S().msfs && S().msfs.enabled);
  if (watchTimer) { clearInterval(watchTimer); watchTimer = null; }
  if (!on) { simRunning = false; emit(); return; }
  if (ctx.ensureServer) { try { ctx.ensureServer(); } catch (_) {} }
  try { installSim('2024'); installSim('2020'); ctx.saveSettings(); } catch (e) { ctx.send('toast', { kind: 'error', text: e.message }); }
  tick(); watchTimer = setInterval(tick, 4000);
}
function detect(sim) {
  const p = findCommunity(sim);
  if (p) { cfg(sim).path = p; ctx.saveSettings(); if (S().msfs.enabled) { if (ctx.ensureServer) { try { ctx.ensureServer(); } catch (_) {} } installSim(sim); ctx.saveSettings(); } }
  return { sim, path: p, found: !!p };
}

function init(c) {
  ctx = c;
  const { ipcMain } = require('electron');
  const m = S().msfs = S().msfs || {};
  if (!m.v2024) m.v2024 = { path: (m.communityPath || ''), installed: false };   // migrate the old single path to 2024
  if (!m.v2020) m.v2020 = { path: '', installed: false };
  delete m.communityPath;
  ipcMain.handle('msfs-state', () => state());
  ipcMain.handle('msfs-detect', (_e, sim) => detect(sim === '2020' ? '2020' : '2024'));
  ipcMain.handle('msfs-set-path', (_e, sim, p) => { const s = sim === '2020' ? '2020' : '2024'; cfg(s).path = p || ''; ctx.saveSettings(); if (S().msfs.enabled && p) { if (ctx.ensureServer) { try { ctx.ensureServer(); } catch (_) {} } installSim(s); ctx.saveSettings(); } return state(); });
  ipcMain.handle('msfs-enable', (_e, on) => { S().msfs.enabled = !!on; ctx.saveSettings(); if (!on) { removeSim('2024'); removeSim('2020'); } apply(); return state(); });
  ipcMain.handle('msfs-use', (_e, sim, on) => { const s = sim === '2020' ? '2020' : '2024'; cfg(s).use = !!on; ctx.saveSettings(); if (S().msfs.enabled) { if (ctx.ensureServer) { try { ctx.ensureServer(); } catch (_) {} } if (on) installSim(s); else removeSim(s); ctx.saveSettings(); } return state(); });
  apply();
}

module.exports = { init, state, notePing, running: () => simRunning, apply, findCommunity };
