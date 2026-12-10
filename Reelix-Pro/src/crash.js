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

// ---------- error reports (opt-in: Settings → Support → "Send error reports to Pixel Norma automatically") ----------
// What is sent: the app and Windows version, where it went wrong (screenshot / recording / live / app), the error
// text with the Windows user name, e-mail addresses and keys taken out, and a one-way code for the PC.
const REPORT_URL = 'https://nztvepxayxybcbnktvja.supabase.co/functions/v1/report';
const sentToday = { day: '', n: 0 }, recent = new Map();
function clean(t) {
  return String(t || '').replace(/[A-Z]:\\Users\\[^\\\s]+/gi, 'C:\\Users\\<user>').replace(/\/Users\/[^/\s]+/g, '/Users/<user>')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '<e-mail>').replace(/\b(live|sk|rtmp|key)_[A-Za-z0-9_-]{8,}/g, '<key>')
    .replace(/(rtmps?:\/\/[^\s/]+\/[^\s/]+\/)[^\s'"]+/gi, '$1<stream key>').slice(0, 2000);
}
function report(where, message) {
  log(`error (${where}): ${String(message).slice(0, 600)}`);
  try {
    const s = getSettings() || {};
    if (!(s.privacy && s.privacy.errorReports)) return;
    const msg = clean(message), key = where + '|' + msg.slice(0, 200), now = Date.now();
    if (recent.has(key) && now - recent.get(key) < 10 * 60 * 1000) return;     // the same error again within 10 minutes
    recent.set(key, now);
    const day = new Date().toISOString().slice(0, 10); if (sentToday.day !== day) { sentToday.day = day; sentToday.n = 0; }
    if (++sentToday.n > 40) return;                                              // at most 40 a day
    const pc = crypto.createHash('sha256').update(os.hostname() + '|' + os.userInfo().username).digest('hex').slice(0, 16);
    fetch(REPORT_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app: 'Reelix Pro', version: app.getVersion(), os: `${os.type()} ${os.release()}`, where, message: msg, pc, log: clean(tailLog()).slice(-3000) }) }).catch(() => {});
  } catch (_) {}
}

// a small rolling log the report includes
const LOG = [];
// ...also kept in a file across sessions (logs/reelix.log, max ~1 MB, the older half is dropped when it is full)
const LOGFILE = () => path.join(dir, 'logs', 'reelix.log');
function log(line) {
  const l = `${new Date().toISOString().replace('T', ' ').slice(0, 19)} ${line}`;
  LOG.push(l.slice(11)); if (LOG.length > 200) LOG.shift();
  if (!dir) return;
  try {
    fs.mkdirSync(path.dirname(LOGFILE()), { recursive: true }); fs.appendFileSync(LOGFILE(), l + '\n');
    const st = fs.statSync(LOGFILE()); if (st.size > 1048576) { const t = fs.readFileSync(LOGFILE(), 'utf8'); fs.writeFileSync(LOGFILE(), t.slice(t.length / 2)); }
  } catch (_) {}
}
function tailLog() { return LOG.slice(-80).join('\n'); }

// ---------- support: all logs in one zip, e-mailed with the PC's mail program (attachment) or, if it has none, by mail link + zip ----------
const SECRET = /token|secret|key|password|pass|refresh|access|webhook|^url$|^did$|^pin$|^user$/i;
function scrub(o) { if (Array.isArray(o)) return o.map(scrub); if (o && typeof o === 'object') { const r = {}; for (const [k, v] of Object.entries(o)) r[k] = SECRET.test(k) && typeof v === 'string' && v ? '(hidden)' : scrub(v); return r; } return o; }
function bundle(note, extraReport, withSettings) {
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const work = path.join(os.tmpdir(), `reelix_logs_${Date.now()}`); fs.mkdirSync(path.join(work, 'crashes'), { recursive: true });
  fs.writeFileSync(path.join(work, 'system.json'), JSON.stringify({ ...info(), note: note || '' }, null, 2));
  try { fs.copyFileSync(LOGFILE(), path.join(work, 'reelix.log')); } catch (_) { fs.writeFileSync(path.join(work, 'reelix.log'), LOG.join('\n')); }
  try { const cd = path.join(dir, 'crashes'); fs.readdirSync(cd).filter((f) => f.endsWith('.json')).map((f) => ({ f, t: fs.statSync(path.join(cd, f)).mtimeMs })).sort((a, b) => b.t - a.t).slice(0, 10).forEach(({ f }) => fs.copyFileSync(path.join(cd, f), path.join(work, 'crashes', f))); } catch (_) {}
  if (extraReport) fs.writeFileSync(path.join(work, 'crashes', `${extraReport.code}_now.json`), JSON.stringify(extraReport, null, 2));
  if (withSettings) { try { fs.writeFileSync(path.join(work, 'settings.json'), JSON.stringify(scrub(getSettings()), null, 2)); } catch (_) {} }
  const zip = path.join(os.tmpdir(), `Reelix Pro logs ${stamp}.zip`);
  return new Promise((resolve) => {
    const p = require('child_process').spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Compress-Archive -Path '${work.replace(/'/g, "''")}\\*' -DestinationPath '${zip.replace(/'/g, "''")}' -Force`], { windowsHide: true });
    p.on('close', (c) => { fs.rm(work, { recursive: true, force: true }, () => {}); resolve(c === 0 && fs.existsSync(zip) ? zip : null); });
    p.on('error', () => resolve(null));
  });
}
function mapiMail(to, subject, body, file) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(false);
    const script = path.join(__dirname, 'win', 'mail.ps1').replace('app.asar', 'app.asar.unpacked');
    const p = require('child_process').spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-To', to, '-Subject', subject, '-Body', body, '-File', file || ''], { windowsHide: true });
    const t = setTimeout(() => resolve(true), 15000);   // the mail window is open and waiting for the user
    p.on('close', (c) => { clearTimeout(t); resolve(c === 0); }); p.on('error', () => { clearTimeout(t); resolve(false); });
  });
}
async function sendLogs({ note, report, withSettings }) {
  const zip = await bundle(note, report, withSettings !== false);
  const subject = report ? `Reelix Pro crash ${report.code}` : `Reelix Pro logs ${app.getVersion()}`;
  const i = info();
  const body = `${note ? note + '\n\n' : ''}${i.app} · ${i.os}\nCPU: ${i.cpu} · RAM ${i.ramGB} GB${report ? `\nCrash code: ${report.code}\n\n${String(report.message).slice(0, 600)}` : ''}\n\nThe logs are in the attached file.`;
  if (zip && await mapiMail(REPORT_EMAIL, subject, body, zip)) return { ok: true, via: 'mailapp', zip };
  // no desktop mail program: open a mail (web mail works too) and show the zip so it can be attached by hand
  await shell.openExternal(`mailto:${REPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace('The logs are in the attached file.', zip ? 'Please attach the log file: ' + path.basename(zip) : ''))}`);
  if (zip) shell.showItemInFolder(zip);
  return { ok: true, via: 'mail', zip, attachByHand: !!zip };
}

async function send(rep, note, email) {
  const body = { ...rep, note: note || '', reply_to: email || '' };
  if (REPORT_ENDPOINT) {
    const r = await fetch(REPORT_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ subject: `Reelix Pro crash ${rep.code}`, email: email || undefined, message: JSON.stringify(body, null, 2) }) });
    if (!r.ok) throw new Error(`Report server answered ${r.status}`);
    return { ok: true, via: 'web' };
  }
  if (REPORT_EMAIL) return sendLogs({ note: (note || '') + (email ? `\n\nReply to: ${email}` : ''), report: rep, withSettings: true });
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
  ipcMain.handle('support-send', (_e, o) => sendLogs(o || {}).catch((e) => ({ error: e.message })));
  ipcMain.handle('support-save', async (_e, o) => {
    const zip = await bundle((o || {}).note, null, (o || {}).withSettings !== false); if (!zip) return { error: 'Could not collect the logs.' };
    const r = await dialog.showSaveDialog({ defaultPath: path.join(app.getPath('desktop'), path.basename(zip)), filters: [{ name: 'Zip', extensions: ['zip'] }] });
    if (r.canceled || !r.filePath) return null; fs.copyFileSync(zip, r.filePath); shell.showItemInFolder(r.filePath); return { file: r.filePath };
  });
  ipcMain.handle('support-folder', () => { fs.mkdirSync(path.dirname(LOGFILE()), { recursive: true }); return shell.openPath(path.dirname(LOGFILE())); });
  ipcMain.handle('support-feedback', (_e, o) => {
    const subj = `[${(o && o.type) || 'Feedback'}] Reelix Pro ${app.getVersion()}`;
    const body = `${(o && o.text) || ''}\n\n---\nReelix Pro ${app.getVersion()} · Windows ${require('os').release()} ${process.arch}`;
    return shell.openExternal(`mailto:${REPORT_EMAIL}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(body)}`).then(() => ({ ok: true }), (e) => ({ error: 'Could not open your mail program: ' + e.message }));
  });
  ipcMain.handle('support-address', () => REPORT_EMAIL);
  ipcMain.on('crash-restart', () => { cleanExit(); app.relaunch(); app.exit(0); });
}
/** Call before app.exit(): app.exit skips 'will-quit', so mark this run as closed normally first. */
function cleanExit() { try { fs.rmSync(RUN(), { force: true }); } catch (_) {} }
function dumpList() {
  try { const d = path.join(app.getPath('crashDumps')); return fs.readdirSync(d, { recursive: true }).filter((f) => /\.dmp$/i.test(f)).slice(-3); } catch (_) { return []; }
}
module.exports = { init, log, show, cleanExit, report };
