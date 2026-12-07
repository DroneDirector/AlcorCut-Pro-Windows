// Reelix Pro - crash catching and reporting.
// Catches: errors in the app's main process, errors in its windows, windows that die (renderer/GPU crash),
// and hard crashes of the whole app (detected on the next start). Shows a crash window with a crash code;
// the user can add a note and send the report.
'use strict';
const { app, BrowserWindow, ipcMain, clipboard, shell, crashReporter, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

// Where reports go. Fill in the address (and optionally a form endpoint that emails it, e.g. a Formspree/Web3Forms URL).
const REPORT_EMAIL = 'official.pixelnorma@gmail.com';
const REPORT_ENDPOINT = '';     // optional https endpoint that accepts JSON and emails it on

let dir = null, getSettings = () => ({}), shownFor = new Set(), win = null;
const RUN = () => path.join(dir, 'running.flag');

function code(kind, msg) {
  const h = crypto.createHash('sha1').update(kind + '|' + String(msg).split('\n').slice(0, 3).join('|')).digest('hex').slice(0, 6).toUpperCase();
  return `RX-${kind.slice(0, 3).toUpperCase()}-${h}`;
}
function info() {
  const gpu = (() => { try { return app.getGPUFeatureStatus(); } catch (_) { return {}; } })();
  return {
    app: `Reelix Pro ${app.getVersion()}`, electron: process.versions.electron, os: `${os.type()} ${os.release()} (${os.arch()})`,
    cpu: (os.cpus()[0] || {}).model, ramGB: Math.round(os.totalmem() / 1073741824), gpu: gpu && gpu.gpu_compositing,
    time: new Date().toISOString(),
  };
}
function save(rep) {
  fs.mkdirSync(path.join(dir, 'crashes'), { recursive: true });
  const f = path.join(dir, 'crashes', `${rep.code}_${Date.now()}.json`);
  fs.writeFileSync(f, JSON.stringify(rep, null, 2));
  return f;
}
function show(kind, err, extra) {
  const msg = err && (err.stack || err.message) ? (err.stack || err.message) : String(err);
  const c = code(kind, msg);
  if (shownFor.has(c)) return; // one window per problem
  shownFor.add(c);
  const rep = { code: c, kind, message: msg, extra: extra || null, ...info(), log: tailLog() };
  const file = save(rep);
  if (!app.isReady()) return;
  if (win && !win.isDestroyed()) { win.webContents.send('crash', rep); win.focus(); return; }
  win = new BrowserWindow({ width: 620, height: 640, minWidth: 480, minHeight: 480, title: 'Reelix Pro - something went wrong', autoHideMenuBar: true,
    backgroundColor: '#061633', alwaysOnTop: true, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
  win.loadFile(path.join(__dirname, 'renderer', 'crash.html'));
  win.webContents.once('did-finish-load', () => win.webContents.send('crash', { ...rep, file, canSend: !!(REPORT_ENDPOINT || REPORT_EMAIL) }));
  win.on('closed', () => { win = null; });
}

// a small rolling log the report includes
const LOG = [];
function log(line) { LOG.push(`${new Date().toISOString().slice(11, 19)} ${line}`); if (LOG.length > 200) LOG.shift(); }
function tailLog() { return LOG.slice(-80).join('\n'); }

async function send(rep, note, email) {
  const body = { ...rep, note: note || '', reply_to: email || '' };
  if (REPORT_ENDPOINT) {
    const r = await fetch(REPORT_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ subject: `Reelix Pro crash ${rep.code}`, email: email || undefined, message: JSON.stringify(body, null, 2) }) });
    if (!r.ok) throw new Error(`Report server answered ${r.status}`);
    return { ok: true, via: 'web' };
  }
  if (REPORT_EMAIL) {
    // No server: open the user's mail app with the report filled in.
    const text = `Crash code: ${rep.code}\n${note ? `\nWhat happened: ${note}\n` : ''}\n${rep.app} · ${rep.os}\nCPU: ${rep.cpu} · RAM ${rep.ramGB} GB\n\n${rep.message}\n\n--- log ---\n${rep.log}`.slice(0, 1800);
    await shell.openExternal(`mailto:${REPORT_EMAIL}?subject=${encodeURIComponent(`Reelix Pro crash ${rep.code}`)}&body=${encodeURIComponent(text)}`);
    return { ok: true, via: 'mail' };
  }
  throw new Error('Crash reporting address is not set up yet.');
}

function init({ userData, settings }) {
  dir = userData; getSettings = settings || getSettings;
  fs.mkdirSync(dir, { recursive: true });
  // native crash dumps are kept locally (not uploaded anywhere)
  try { crashReporter.start({ uploadToServer: false }); } catch (_) {}

  // hard crash last time? (the flag is removed on a normal exit)
  if (fs.existsSync(RUN())) {
    let prev = {}; try { prev = JSON.parse(fs.readFileSync(RUN(), 'utf8')); } catch (_) {}
    // A different version last time means an update installer closed it: not a crash.
    if (!prev.version || prev.version === app.getVersion()) app.whenReady().then(() => setTimeout(() => show('hard', new Error('Reelix Pro closed unexpectedly the last time it ran.'), { previous: prev, dumps: dumpList() }), 1500));
  }
  fs.writeFileSync(RUN(), JSON.stringify({ started: new Date().toISOString(), version: app.getVersion() }));
  app.on('will-quit', () => { try { fs.rmSync(RUN(), { force: true }); } catch (_) {} });

  process.on('uncaughtException', (e) => { log('uncaught: ' + (e && e.message)); show('main', e); });
  process.on('unhandledRejection', (e) => { log('unhandled: ' + (e && e.message)); show('promise', e || new Error('Unhandled rejection')); });
  app.on('render-process-gone', (_e, wc, d) => { if (d.reason !== 'clean-exit') show('window', new Error(`A window stopped: ${d.reason} (exit code ${d.exitCode})`), { url: wc && wc.getURL && wc.getURL().split('/').pop() }); });
  app.on('child-process-gone', (_e, d) => { if (d.type === 'GPU' && d.reason !== 'clean-exit') show('gpu', new Error(`Graphics process stopped: ${d.reason} (exit code ${d.exitCode})`)); });

  ipcMain.on('renderer-error', (_e, d) => { log('renderer: ' + d.message); show('ui', Object.assign(new Error(d.message), { stack: d.stack || d.message })); });
  ipcMain.handle('crash-send', async (_e, rep, note, email) => { try { return await send(rep, note, email); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('crash-copy', (_e, rep) => { clipboard.writeText(JSON.stringify(rep, null, 2)); return true; });
  ipcMain.handle('crash-save', async (_e, rep) => {
    const r = await dialog.showSaveDialog({ defaultPath: path.join(app.getPath('desktop'), `${rep.code}.txt`) });
    if (r.canceled) return false; fs.writeFileSync(r.filePath, JSON.stringify(rep, null, 2)); return true;
  });
  ipcMain.on('crash-restart', () => { cleanExit(); app.relaunch(); app.exit(0); });
}
/** Call before app.exit(): app.exit skips 'will-quit', so mark this run as closed normally first. */
function cleanExit() { try { fs.rmSync(RUN(), { force: true }); } catch (_) {} }
function dumpList() {
  try { const d = path.join(app.getPath('crashDumps')); return fs.readdirSync(d, { recursive: true }).filter((f) => /\.dmp$/i.test(f)).slice(-3); } catch (_) { return []; }
}
module.exports = { init, log, show, cleanExit };
