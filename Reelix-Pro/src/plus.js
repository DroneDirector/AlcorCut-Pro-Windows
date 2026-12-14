// Reelix Pro - gaming extras (kill / death counter, controller input overlay, mouse heatmap), soundboard hotkeys,
// macros, screenshot clipboard history and screenshot-to-PDF guides.
'use strict';
const { BrowserWindow, ipcMain, screen, clipboard, nativeImage, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

let ctx = null;
const S = () => ctx.settings();
const R = (f) => path.join(__dirname, 'renderer', f);

// ---------------- small corner windows (counter, controller) ----------------
const wins = {};
function corner(name, file, w, h, place, show, inRec, payload) {
  const cur = wins[name];
  if (!show) { if (cur && !cur.isDestroyed()) cur.destroy(); wins[name] = null; return; }
  const d = screen.getPrimaryDisplay().bounds, m = 18;
  const x = place.endsWith('l') ? d.x + m : place.endsWith('r') ? d.x + d.width - w - m : d.x + Math.round((d.width - w) / 2);
  const y = place.startsWith('t') ? d.y + m : d.y + d.height - h - m;
  if (cur && !cur.isDestroyed()) { cur.setBounds({ x, y, width: w, height: h }); ctx.protect(cur, () => !inRec()); cur.webContents.send(name + '-state', payload()); return; }
  const win = new BrowserWindow({ x, y, width: w, height: h, frame: false, transparent: true, resizable: false, movable: false, focusable: false, alwaysOnTop: true,
    skipTaskbar: true, hasShadow: false, show: false, backgroundColor: '#00000000', webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: false } });
  win.setIgnoreMouseEvents(true); win.setAlwaysOnTop(true, 'screen-saver');
  ctx.protect(win, () => !inRec());
  win.loadFile(R(file), { query: { accent: S().general.accent || '' } });
  win.once('ready-to-show', () => { if (!win.isDestroyed()) { win.showInactive(); win.webContents.send(name + '-state', payload()); } });
  win.on('closed', () => { if (wins[name] === win) wins[name] = null; });
  wins[name] = win;
}
const G = () => { const s = S(); s.gaming = s.gaming || {}; return s.gaming; };
function applyWindows() {
  const g = G(), kd = g.kd || {}, pad = g.pad || {};
  corner('kd', 'kd.html', 240, 74, kd.place || 'tr', !!kd.enabled, () => kd.inRecording !== false, () => ({ kills: kd.kills || 0, deaths: kd.deaths || 0, label: kd.label || '' }));
  const sz = pad.size === 'large' ? 1.4 : pad.size === 'small' ? 0.75 : 1;
  corner('pad', 'padviz.html', Math.round(300 * sz), Math.round(200 * sz), pad.place || 'bl', !!pad.enabled, () => pad.inRecording !== false, () => ({ opacity: pad.opacity ?? 85 }));
}
function kd(action) {
  const g = G(); g.kd = g.kd || {}; if (!g.kd.enabled) return;
  if (action === 'kill') g.kd.kills = (g.kd.kills || 0) + 1;
  else if (action === 'death') g.kd.deaths = (g.kd.deaths || 0) + 1;
  else if (action === 'kdReset') { g.kd.kills = 0; g.kd.deaths = 0; }
  ctx.patch('gaming.kd', { ...g.kd });
  applyWindows();
}

// ---------------- mouse heatmap (only while a game session runs, only if turned on) ----------------
let heat = null, unsub = null;
function heatStart() {
  if (unsub || !(G().heatmap && G().heatmap.enabled) || !ctx.input.available()) return;
  const b = screen.getPrimaryDisplay().bounds; heat = { w: b.width, h: b.height, pts: [] };
  unsub = ctx.input.subscribe((e) => { if (e.type !== 'click' || !heat || heat.pts.length > 50000) return; const fx = (e.x - b.x) / b.width, fy = (e.y - b.y) / b.height; if (fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1) heat.pts.push([+fx.toFixed(4), +fy.toFixed(4)]); });
}
function heatStop() { if (unsub) { unsub(); unsub = null; ctx.input.stop(); } const h = heat; heat = null; return h; }

// ---------------- macros: one hotkey runs several actions with short pauses ----------------
const MACRO_ACTIONS = ['record', 'pause', 'screenshot', 'region', 'replay', 'marker', 'windowShot', 'live', 'micMute', 'nextScene', 'prevScene', 'gameOverlay', 'crosshair', 'boost', 'unboost', 'timer', 'prompter', 'draw', 'kill', 'death', 'sound1', 'sound2', 'sound3', 'sound4', 'sound5', 'sound6', 'sound7', 'sound8', 'wait'];
const runningMacros = new Set();
async function runMacro(id) {
  const m = ((S().macros && S().macros.list) || []).find((x) => x.id === id); if (!m || runningMacros.has(id)) return;
  runningMacros.add(id);
  try {
    for (const st of (m.steps || []).slice(0, 20)) {
      if (!MACRO_ACTIONS.includes(st.a)) continue;
      if (st.a === 'wait') { await new Promise((r) => setTimeout(r, Math.max(100, Math.min(60000, (st.ms || 1000))))); continue; }
      ctx.doAction(st.a);
      await new Promise((r) => setTimeout(r, 300));
    }
  } finally { runningMacros.delete(id); }
}

// ---------------- screenshot clipboard history ----------------
const history = [];   // newest first: file paths of screenshots taken this session and before
function noteCapture(type, file) { if (type !== 'image') return; const i = history.indexOf(file); if (i >= 0) history.splice(i, 1); history.unshift(file); history.length = Math.min(history.length, 20); }
let pickWin = null;
function clipPicker() {
  if (pickWin && !pickWin.isDestroyed()) { pickWin.close(); return; }
  const list = history.filter((f) => fs.existsSync(f)); if (!list.length) { ctx.toast('info', 'No screenshots yet: take one first.'); return; }
  const p = screen.getCursorScreenPoint(), d = screen.getDisplayNearestPoint(p).workArea, W = 760, H = 470;
  pickWin = new BrowserWindow({ x: Math.round(d.x + (d.width - W) / 2), y: Math.round(d.y + (d.height - H) / 2), width: W, height: H, frame: false, transparent: true, resizable: false, alwaysOnTop: true,
    skipTaskbar: true, show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
  pickWin.setAlwaysOnTop(true, 'screen-saver'); ctx.protect(pickWin, () => true);
  pickWin.loadFile(R('cliphistory.html'), { query: { accent: S().general.accent || '' } });
  pickWin.once('ready-to-show', () => { if (pickWin && !pickWin.isDestroyed()) { pickWin.show(); pickWin.focus(); pickWin.webContents.send('clip-list', list); } });
  pickWin.on('blur', () => { if (pickWin && !pickWin.isDestroyed()) pickWin.close(); });
  pickWin.on('closed', () => { pickWin = null; });
}

// ---------------- screenshots → PDF step-by-step guide ----------------
async function pdfGuide(spec) {
  const esc = (t) => String(t || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const steps = (spec.steps || []).filter((s) => s && s.file && fs.existsSync(s.file)).slice(0, 200);
  if (!steps.length) throw new Error('Choose at least one screenshot.');
  const img = (f) => 'data:image/' + (/\.png$/i.test(f) ? 'png' : 'jpeg') + ';base64,' + fs.readFileSync(f).toString('base64');
  const accent = spec.accent || '#1f6bff', today = new Date().toLocaleDateString();
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    @page{size:A4;margin:16mm 14mm}body{font-family:"Segoe UI",sans-serif;color:#12182b;margin:0}
    .cover{height:240mm;display:flex;flex-direction:column;justify-content:center;border-left:8px solid ${accent};padding-left:18mm;page-break-after:always}
    .cover h1{font-size:34pt;margin:0 0 6mm}.cover p{font-size:13pt;color:#556}
    .step{page-break-inside:avoid;margin:0 0 9mm}.step h2{display:flex;align-items:center;gap:4mm;font-size:15pt;margin:0 0 3mm}
    .n{display:inline-grid;place-items:center;width:10mm;height:10mm;border-radius:50%;background:${accent};color:#fff;font-size:12pt;flex:none}
    .step img{max-width:100%;max-height:150mm;border:1px solid #dde;border-radius:2mm;display:block}
    .step p{font-size:11pt;margin:3mm 0 0;white-space:pre-wrap}</style></head><body>
    <div class="cover"><h1>${esc(spec.title || 'Step-by-step guide')}</h1><p>${esc(spec.subtitle || '')}</p><p>${steps.length} steps · ${esc(today)}</p></div>
    ${steps.map((s, i) => `<div class="step"><h2><span class="n">${i + 1}</span>${esc(s.title || 'Step ' + (i + 1))}</h2><img src="${img(s.file)}"><p>${esc(s.note || '')}</p></div>`).join('')}
    </body></html>`;
  const tmp = path.join(require('os').tmpdir(), `reelix_guide_${Date.now()}.html`); fs.writeFileSync(tmp, html);
  const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true, javascript: false } });
  try {
    await w.loadFile(tmp);
    const pdf = await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { marginType: 'none' } });
    const out = ctx.uniquePath(path.dirname(steps[0].file), (spec.title || 'Guide').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80), 'pdf');
    fs.writeFileSync(out, pdf); return out;
  } finally { w.destroy(); fs.rm(tmp, { force: true }, () => {}); }
}

function init(c) {
  ctx = c;
  setTimeout(applyWindows, 3500);
  ipcMain.on('clip-pick', (_e, f) => { if (history.includes(f) && fs.existsSync(f)) { clipboard.writeImage(nativeImage.createFromPath(f)); ctx.toast('ok', 'Screenshot copied: paste it with Ctrl+V'); } if (pickWin && !pickWin.isDestroyed()) pickWin.close(); });
  ipcMain.on('clip-close', () => { if (pickWin && !pickWin.isDestroyed()) pickWin.close(); });
  ipcMain.handle('pdf-guide', async (_e, spec) => { try { const out = await pdfGuide(spec || {}); shell.openPath(out); return { file: out }; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('macro-actions', () => MACRO_ACTIONS);
  ipcMain.handle('save-png', (_e, dataUrl, name) => {
    const m = /^data:image\/png;base64,(.+)$/.exec(String(dataUrl || '')); if (!m) return { error: 'Nothing to save.' };
    const dir = S().storage.imageDir; fs.mkdirSync(dir, { recursive: true });
    const out = ctx.uniquePath(dir, String(name || 'Reelix image').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80), 'png'); fs.writeFileSync(out, Buffer.from(m[1], 'base64'));
    return { file: out };
  });
  ipcMain.handle('macro-run', (_e, id) => runMacro(String(id)));
}
module.exports = { init, applyWindows, kd, runMacro, noteCapture, clipPicker, heatStart, heatStop, pdfGuide };
