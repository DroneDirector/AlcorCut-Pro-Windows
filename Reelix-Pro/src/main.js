// Reelix Pro - main process
'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, screen, globalShortcut, Tray, Menu, nativeImage,
  clipboard, Notification, desktopCapturer, session, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const { autoUpdater } = require('electron-updater');
const engine = require('./engine');
const { License } = require('./license');
let license = null;
const activated = () => !!(license && license.status().active);

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setAppUserModelId('fo.dronedirector.reelixpro');

const R = (...p) => path.join(__dirname, 'renderer', ...p);
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');
const THUMBS = () => path.join(app.getPath('userData'), 'thumbs');

let win = null, hud = null, regionWin = null, tray = null, recorder = null, audioStream = null;
let recStart = 0, pausedTotal = 0, pausedAt = 0, quitting = false;

// ---------------- settings ----------------
function defaults() {
  return {
    video: { resolution: 'native', fps: 60, bitrate: 60, rateControl: 'vbr', codec: 'hevc', accel: 'auto', container: 'mp4',
      engine: 'ddagrab', scaleMode: 'fit', cursor: true, quality: 'balanced', display: 0, systemAudio: true, mic: false,
      micDevice: '', audioBitrate: 192, countdownEnabled: false, countdown: 3, showHud: false, target: 'display', windowTitle: '', maxMinutes: 0 },
    webcam: { enabled: false, device: '', size: 22, position: 'bl', shape: 'rounded', mirror: true },
    replay: { enabled: false, seconds: 60 },
    image: { format: 'png', quality: 92, cursor: false, delay: 0, copyToClipboard: true },
    watermark: { enabled: false, applyImages: true, applyVideos: true, type: 'text', text: '© DroneDirector', timestamp: false,
      color: '#ffffff', opacity: 0.8, fontSize: 3, bold: true, shadow: true, box: false, imagePath: '', imageScale: 12,
      position: 'br', textPosition: 'bl', margin: 3 },
    storage: { videoDir: path.join(app.getPath('videos'), 'Reelix Pro'), imageDir: path.join(app.getPath('pictures'), 'Reelix Pro'),
      nameTemplate: 'Reelix_{date}_{time}', sortByDate: false },
    hotkeys: { record: 'F9', pause: 'F10', screenshot: 'F8', region: 'CommandOrControl+Shift+F8', replay: 'Alt+F10' },
    // Gamepad combos are lists of standard-mapping button indices, e.g. [4,5,0] = LB + RB + A
    gamepad: { enabled: false, record: [8, 0], pause: [8, 1], screenshot: [8, 3], region: [8, 2], replay: [8, 5] },
    general: { hideOnCapture: true, minimizeOnRecord: true, hideFromCapture: true, captureSound: -1, recordSound: -1, soundVolume: 0.7, notifications: true,
      autoUpdate: true, startMinimized: false, startWithWindows: false, minimizeToTray: false, closeToTray: true,
      themeMode: 'dark', look: 'deep-blue', accent: '#1f5fd6' }
  };
}
function merge(a, b) { for (const k of Object.keys(b || {})) a[k] = (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) ? merge(a[k] || {}, b[k]) : b[k]; return a; }
let settings = defaults();
try { settings = merge(defaults(), JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8'))); } catch (_) {}
function saveSettings() { fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true }); fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(settings, null, 2)); }

function outDir(kind) {
  let d = kind === 'video' ? settings.storage.videoDir : settings.storage.imageDir;
  if (settings.storage.sortByDate) { const n = new Date(); d = path.join(d, `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`); }
  fs.mkdirSync(d, { recursive: true });
  return d;
}

// ---------------- geometry ----------------
function displays() {
  return screen.getAllDisplays().map((d, i) => ({ index: i, id: d.id, label: `Display ${i + 1}${d.id === screen.getPrimaryDisplay().id ? ' (main)' : ''}`,
    w: Math.round(d.size.width * d.scaleFactor), h: Math.round(d.size.height * d.scaleFactor), scale: d.scaleFactor }));
}
function geoFor(region) {
  const all = screen.getAllDisplays();
  if (!region && settings.video.target === 'window' && settings.video.windowTitle) return { windowTitle: settings.video.windowTitle, displayIndex: 0, physX: 0, physY: 0, physW: 1920, physH: 1080, relX: 0, relY: 0 };
  if (!region && settings.video.target === 'all') {
    const rs = all.map((d) => (process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : d.bounds));
    const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y));
    const x1 = Math.max(...rs.map((r) => r.x + r.width)), y1 = Math.max(...rs.map((r) => r.y + r.height));
    return { allDisplays: true, displayIndex: 0, physX: x0, physY: y0, physW: engine.even(x1 - x0), physH: engine.even(y1 - y0), relX: 0, relY: 0 };
  }
  const idx = Math.min(settings.video.display || 0, all.length - 1);
  const d = all[idx];
  const phys = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : { ...d.bounds };
  const pw = Math.round(d.size.width * d.scaleFactor), ph = Math.round(d.size.height * d.scaleFactor);
  let g = { displayIndex: idx, physX: phys.x, physY: phys.y, physW: pw, physH: ph, relX: 0, relY: 0 };
  if (region) {
    const s = d.scaleFactor;
    const rx = Math.round(region.x * s), ry = Math.round(region.y * s);
    g = { ...g, relX: rx, relY: ry, physX: phys.x + rx, physY: phys.y + ry,
      physW: engine.even(Math.min(region.w * s, pw - rx)), physH: engine.even(Math.min(region.h * s, ph - ry)) };
  }
  return g;
}

// ---------------- windows ----------------
function createMain() {
  // Fit the window to the screen's work area, so it never opens larger than the screen at 125-200% scaling.
  const wa = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1320, Math.round(wa.width * 0.92)), height: Math.min(840, Math.round(wa.height * 0.92)),
    minWidth: Math.min(820, wa.width), minHeight: Math.min(520, wa.height), center: true, frame: false, show: false, backgroundColor: '#07060f',
    icon: R('icon.png'), title: 'Reelix Pro',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  win.loadFile(R('index.html'));
  const launchedHidden = process.argv.includes('--hidden');
  win.once('ready-to-show', () => { if (!settings.general.startMinimized && !launchedHidden) win.show(); });
  win.on('close', (e) => {
    if (quitting) return;
    if (!settings.general.closeToTray) { quitting = true; app.quit(); return; }
    e.preventDefault(); win.hide(); notify('Reelix is still running', 'Find it in the system tray. Hotkeys stay active.');
  });
  win.on('minimize', (e) => {
    // optional: minimize to the system tray instead of the taskbar (not while recording, so the window stays reachable)
    if (settings.general.minimizeToTray && !recorder) { e.preventDefault(); win.hide(); }
  });
  win.on('maximize', () => send('win-state', 'max'));
  win.on('unmaximize', () => send('win-state', 'normal'));
  applyContentProtection();
}
function applyContentProtection() { if (win) win.setContentProtection(!!settings.general.hideFromCapture); }
function send(ch, data) { if (win && !win.isDestroyed()) win.webContents.send(ch, data); }

function createHud() {
  const d = screen.getAllDisplays()[Math.min(settings.video.display || 0, screen.getAllDisplays().length - 1)];
  hud = new BrowserWindow({
    width: 340, height: 64, x: d.workArea.x + Math.round(d.workArea.width / 2 - 170), y: d.workArea.y + 18,
    frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, focusable: true, show: false, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true }
  });
  hud.setAlwaysOnTop(true, 'screen-saver');
  hud.setContentProtection(true); // the HUD never shows up in your recordings
  hud.loadFile(R('hud.html'));
  hud.once('ready-to-show', () => hud.showInactive());
  hud.on('closed', () => { hud = null; });
}

function countdown(sec) {
  return new Promise((resolve) => {
    if (!sec) return resolve();
    const d = screen.getAllDisplays()[Math.min(settings.video.display || 0, screen.getAllDisplays().length - 1)];
    const cw = new BrowserWindow({ ...d.bounds, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false,
      resizable: false, hasShadow: false, webPreferences: { contextIsolation: true } });
    cw.setIgnoreMouseEvents(true);
    cw.setContentProtection(true);
    cw.setAlwaysOnTop(true, 'screen-saver');
    cw.loadFile(R('countdown.html'), { query: { s: String(sec), accent: settings.general.accent } });
    setTimeout(() => { if (!cw.isDestroyed()) cw.close(); resolve(); }, sec * 1000 + 150);
  });
}

function selectRegion() {
  return new Promise((resolve) => {
    if (regionWin) { regionWin.focus(); return resolve(null); }
    const all = screen.getAllDisplays();
    const d = all[Math.min(settings.video.display || 0, all.length - 1)];
    regionWin = new BrowserWindow({ ...d.bounds, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: false,
      movable: false, hasShadow: false, fullscreenable: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
    regionWin.setAlwaysOnTop(true, 'screen-saver');
    regionWin.setContentProtection(true);
    regionWin.loadFile(R('region.html'), { query: { accent: settings.general.accent } });
    regionWin.once('ready-to-show', () => { regionWin.show(); regionWin.focus(); });
    const done = (_e, rect) => { ipcMain.removeListener('region-done', done); if (regionWin && !regionWin.isDestroyed()) regionWin.close(); regionWin = null; resolve(rect || null); };
    ipcMain.on('region-done', done);
    regionWin.on('closed', () => { regionWin = null; ipcMain.removeListener('region-done', done); resolve(null); });
  });
}

function notify(title, body, file) {
  if (!settings.general.notifications || !Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: R('icon.png'), silent: true });
  if (file) n.on('click', () => shell.showItemInFolder(file));
  n.show();
}

// ---------------- capture actions ----------------
async function doScreenshot(region) {
  if (!activated()) { needActivation(); return null; }
  const wasVisible = win && win.isVisible() && !settings.general.hideFromCapture && settings.general.hideOnCapture;
  if (region === true) { region = await selectRegion(); if (!region) return null; await sleep(120); }
  if (wasVisible) { win.hide(); await sleep(280); }
  if (settings.image.delay) await sleep(settings.image.delay * 1000);
  try {
    const file = await engine.screenshot({ geo: geoFor(region || null), settings, dir: outDir('image') });
    if (settings.image.copyToClipboard) { const img = nativeImage.createFromPath(file); if (!img.isEmpty()) clipboard.writeImage(img); }
    send('captured', { type: 'image', file });
    notify('Screenshot saved', path.basename(file), file);
    return file;
  } catch (e) { send('toast', { kind: 'error', text: e.message }); throw e; }
  finally { if (wasVisible) win.show(); }
}

async function startRecording(region) {
  if (recorder) return;
  if (!activated()) { needActivation(); return; }
  if (region === true) { region = await selectRegion(); if (!region) return; }
  const geo = geoFor(region || null);
  if (settings.video.countdownEnabled) await countdown(settings.video.countdown || 3);
  await stopReplay();
  recorder = new engine.Recorder({ geo, settings: JSON.parse(JSON.stringify(settings)), dir: outDir('video'), onLog: (l) => send('log', l) });
  const info = recorder.start();
  recStart = Date.now(); pausedTotal = 0; pausedAt = 0;
  const wantAudio = settings.video.systemAudio || settings.video.mic;
  if (wantAudio) {
    const ap = path.join(recorder.tmpDir, 'audio.webm');
    audioStream = fs.createWriteStream(ap);
    recorder.setAudio(ap);
  }
  send('rec-state', { state: 'recording', info, audio: wantAudio });
  if (info.note) send('toast', { kind: 'info', text: info.note });
  if (settings.video.showHud) createHud();
  // let the start effect play, then get out of the way (the window is hidden from recordings anyway)
  if (settings.general.minimizeOnRecord && win && win.isVisible()) setTimeout(() => { if (recorder && win.isVisible()) win.minimize(); }, 1100);
  clearTimeout(autoStopTimer);
  if (settings.video.maxMinutes > 0) autoStopTimer = setInterval(() => { if (recorder && elapsed() >= settings.video.maxMinutes * 60000) { clearInterval(autoStopTimer); stopRecording(); } }, 1000);
  updateTray();
}
async function pauseRecording() {
  if (!recorder) return;
  if (recorder.state === 'recording') { pausedAt = Date.now(); await recorder.pause(); }
  else if (recorder.state === 'paused') { pausedTotal += Date.now() - pausedAt; pausedAt = 0; recorder.resume(); }
  broadcastState();
}
async function stopRecording() {
  if (!recorder || recorder.state === 'finishing') return;
  const r = recorder;
  send('rec-state', { state: 'finishing' });
  if (hud) hud.close();
  if (audioStream) { send('audio-stop'); await waitAudioClosed(); }
  try {
    const file = await r.stop();
    send('captured', { type: 'video', file });
    notify('Recording saved', path.basename(file), file);
  } catch (e) { send('toast', { kind: 'error', text: e.message }); r.cleanup(); }
  recorder = null;
  clearInterval(autoStopTimer);
  send('rec-state', { state: 'idle' });
  startReplay();
  updateTray();
  if (win && win.isMinimized()) win.restore();
}
let audioClosedResolve = null, autoStopTimer = null, replay = null;

// ---------------- instant replay ----------------
function needActivation() { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } send('need-activation'); }
async function startReplay() {
  if (replay || recorder || !settings.replay.enabled || !activated()) return;
  try {
    replay = new engine.ReplayBuffer({ geo: geoFor(null), settings: JSON.parse(JSON.stringify({ ...settings, webcam: { enabled: false } })), dir: outDir('video'), onLog: (l) => send('log', l) });
    replay.start();
    send('replay-state', { on: true, seconds: settings.replay.seconds });
  } catch (e) { replay = null; send('toast', { kind: 'error', text: 'Replay buffer: ' + e.message }); }
}
async function stopReplay() { if (!replay) return; const r = replay; replay = null; await r.stop(); send('replay-state', { on: false }); }
async function saveReplay() {
  if (!replay) { send('toast', { kind: 'info', text: 'Instant replay is off - turn it on in the Video page.' }); return; }
  try { const f = await replay.save(); send('captured', { type: 'video', file: f }); notify('Replay saved', path.basename(f), f); }
  catch (e) { send('toast', { kind: 'error', text: e.message }); }
}
function waitAudioClosed() {
  return new Promise((res) => {
    audioClosedResolve = res;
    setTimeout(() => { if (audioStream) { audioStream.end(); audioStream = null; } res(); }, 4000);
  });
}
function elapsed() { if (!recorder) return 0; const p = pausedAt ? Date.now() - pausedAt : 0; return Date.now() - recStart - pausedTotal - p; }
function broadcastState() {
  const st = { state: recorder ? recorder.state : 'idle', elapsed: elapsed(), stats: recorder ? recorder.stats : {} };
  send('rec-tick', st);
  if (hud && !hud.isDestroyed()) hud.webContents.send('rec-tick', st);
}
setInterval(() => { if (recorder) broadcastState(); }, 250);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- hotkeys + tray ----------------
function registerHotkeys() {
  globalShortcut.unregisterAll();
  const h = settings.hotkeys, bad = [];
  const reg = (acc, fn) => { if (!acc) return; try { if (!globalShortcut.register(acc, fn)) bad.push(acc); } catch (_) { bad.push(acc); } };
  if (hotkeysSuspended || !activated()) return bad;
  for (const a of ['record', 'pause', 'screenshot', 'region', 'replay']) reg(h[a], () => runAction(a));
  return bad;
}
function updateTray() {
  if (!tray) return;
  const rec = !!recorder;
  tray.setToolTip(rec ? 'Reelix Pro - recording' : 'Reelix Pro');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Reelix', click: () => { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } },
    { type: 'separator' },
    { label: rec ? 'Stop recording' : 'Start recording', accelerator: settings.hotkeys.record, click: () => (rec ? stopRecording() : startRecording()) },
    { label: 'Record region…', enabled: !rec, click: () => startRecording(true) },
    { label: 'Pause / resume', enabled: rec, click: () => pauseRecording() },
    { label: 'Screenshot', accelerator: settings.hotkeys.screenshot, click: () => doScreenshot().catch(() => {}) },
    { label: 'Screenshot region…', click: () => doScreenshot(true).catch(() => {}) },
    { label: 'Save instant replay', enabled: !!replay, accelerator: settings.hotkeys.replay, click: () => saveReplay() },
    { type: 'separator' },
    { label: 'Open videos folder', click: () => shell.openPath(outDir('video')) },
    { label: 'Open screenshots folder', click: () => shell.openPath(outDir('image')) },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } }
  ]));
}

// ---------------- gamepad hotkeys ----------------
// A tiny invisible (but "visible" to Chromium) window polls the Gamepad API even while games have focus.
let padWin = null;
function setupGamepad() {
  if (padWin && !padWin.isDestroyed()) return;
  padWin = new BrowserWindow({ width: 1, height: 1, x: -10, y: -10, frame: false, transparent: true, skipTaskbar: true, focusable: false,
    resizable: false, hasShadow: false, show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: false } });
  padWin.setIgnoreMouseEvents(true);
  padWin.setContentProtection(true);
  padWin.loadFile(R('gamepad.html'));
  padWin.once('ready-to-show', () => { padWin.showInactive(); pushPadConfig(); });
  padWin.on('closed', () => { padWin = null; });
}
function pushPadConfig() { if (padWin && !padWin.isDestroyed()) padWin.webContents.send('pad-config', settings.gamepad); }
let hotkeysSuspended = false;
function runAction(a) {
  if (hotkeysSuspended) return;
  if (!activated()) return needActivation();
  if (a === 'record') recorder ? stopRecording() : startRecording();
  else if (a === 'pause') pauseRecording();
  else if (a === 'screenshot') doScreenshot().catch(() => {});
  else if (a === 'region') doScreenshot(true).catch(() => {});
  else if (a === 'replay') saveReplay();
}

// ---------------- start with Windows ----------------
function applyLoginItem() {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: !!settings.general.startWithWindows, path: process.execPath, args: ['--hidden'] });
}

// ---------------- theme ----------------
function resolvedTheme() { const m = settings.general.themeMode; return m === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : m; }
function applyTheme() {
  nativeTheme.themeSource = settings.general.themeMode === 'system' ? 'system' : settings.general.themeMode;
  if (win) win.setBackgroundColor(resolvedTheme() === 'light' ? '#eef0f8' : '#07060f');
  send('theme', resolvedTheme());
}

// ---------------- updater (differential / delta via blockmap) ----------------
function setupUpdater() {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.disableDifferentialDownload = false; // delta patching: only changed blocks are downloaded
  autoUpdater.on('checking-for-update', () => send('update', { state: 'checking' }));
  autoUpdater.on('update-available', (i) => send('update', { state: 'available', version: i.version, notes: i.releaseNotes, date: i.releaseDate }));
  autoUpdater.on('update-not-available', () => send('update', { state: 'none', version: app.getVersion() }));
  autoUpdater.on('download-progress', (p) => send('update', { state: 'downloading', percent: p.percent, speed: p.bytesPerSecond, transferred: p.transferred, total: p.total }));
  autoUpdater.on('update-downloaded', (i) => send('update', { state: 'ready', version: i.version }));
  autoUpdater.on('error', (e) => send('update', { state: 'error', message: String(e && e.message || e).split('\n')[0] }));
}

// ---------------- recent gallery ----------------
const VIDEO_EXT = new Set(['.mp4', '.mkv', '.mov']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.tiff', '.bmp', '.gif', '.jp2', '.tga', '.qoi']);
function walk(dir, depth = 1, out = []) {
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth > 0) walk(p, depth - 1, out);
    else if (e.isFile()) { const ext = path.extname(e.name).toLowerCase(); if (VIDEO_EXT.has(ext) || IMAGE_EXT.has(ext)) { const st = fs.statSync(p); out.push({ file: p, name: e.name, size: st.size, mtime: st.mtimeMs, type: VIDEO_EXT.has(ext) ? 'video' : 'image', ext: ext.slice(1) }); } }
  }
  return out;
}
async function recent() {
  const seen = new Set();
  const list = [...walk(settings.storage.videoDir), ...walk(settings.storage.imageDir)].filter((f) => !seen.has(f.file) && seen.add(f.file))
    .sort((a, b) => b.mtime - a.mtime).slice(0, 80);
  fs.mkdirSync(THUMBS(), { recursive: true });
  for (const f of list) {
    const previewable = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'].includes(f.ext);
    if (f.type === 'image' && previewable) { f.thumb = f.file; continue; }
    const t = path.join(THUMBS(), Buffer.from(f.file + f.mtime).toString('base64url').slice(-60) + '.png');
    f.thumb = fs.existsSync(t) ? t : await engine.thumbnail(f.file, t);
  }
  return list;
}

// ---------------- IPC ----------------
function ipc() {
  ipcMain.handle('init', async () => ({
    settings, displays: displays(), resolutions: engine.RESOLUTIONS, formats: engine.IMAGE_FORMATS,
    encoders: await engine.detectEncoders(), version: app.getVersion(), recording: !!recorder, license: license.status()
  }));
  ipcMain.handle('license-status', () => license.status());
  ipcMain.handle('license-activate', async (_e, key) => {
    const r = license.activate(key);
    if (r.ok) { registerHotkeys(); updateTray(); startReplay(); return { ok: true, status: license.status() }; }
    // A key from a newer batch needs the newer app version that knows it.
    if (r.reason === 'unknown' && app.isPackaged) {
      try {
        const u = await autoUpdater.checkForUpdates();
        if (u && u.updateInfo && u.updateInfo.version !== app.getVersion()) return { ok: false, reason: 'update', version: u.updateInfo.version };
      } catch (_) {}
    }
    return r;
  });
  ipcMain.handle('license-deactivate', () => { const s = license.deactivate(); registerHotkeys(); stopReplay(); updateTray(); return s; });
  ipcMain.handle('save-settings', (_e, s) => {
    // arrays (gamepad combos) must replace, not merge
    if (s && s.gamepad) for (const k of Object.keys(s.gamepad)) if (Array.isArray(s.gamepad[k])) settings.gamepad[k] = s.gamepad[k];
    const replayKey = JSON.stringify([settings.replay, settings.video]);
    settings = merge(settings, s); saveSettings();
    if (replayKey !== JSON.stringify([settings.replay, settings.video])) stopReplay().then(startReplay); applyContentProtection(); updateTray(); applyTheme(); pushPadConfig(); applyLoginItem();
    return { badHotkeys: registerHotkeys() };
  });
  ipcMain.handle('reset-settings', () => { settings = defaults(); saveSettings(); registerHotkeys(); applyContentProtection(); applyTheme(); pushPadConfig(); return settings; });
  ipcMain.handle('theme', () => resolvedTheme());
  ipcMain.handle('list-windows', async () => (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } }))
    .map((s) => s.name).filter((n) => n && n !== 'Reelix Pro'));
  ipcMain.handle('list-webcams', () => engine.listWebcams());
  ipcMain.handle('replay-save', () => saveReplay());
  ipcMain.handle('trim', async (_e, f, a, b) => { try { const o = await engine.trim(f, a, b); send('captured', { type: 'video', file: o }); return o; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('gif', async (_e, f, o) => { try { const g = await engine.toGif(f, o); send('captured', { type: 'image', file: g }); return g; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('save-edited', async (_e, orig, dataUrl) => {
    const b64 = String(dataUrl).split(',')[1]; const ext = path.extname(orig);
    const out = engine.uniquePath(path.dirname(orig), path.basename(orig, ext) + '_edited', 'png');
    fs.writeFileSync(out, Buffer.from(b64, 'base64'));
    if (settings.image.copyToClipboard) clipboard.writeImage(nativeImage.createFromPath(out));
    send('captured', { type: 'image', file: out }); return out;
  });
  ipcMain.on('hotkeys-suspend', (_e, on) => { hotkeysSuspended = !!on; registerHotkeys(); });
  ipcMain.on('pad-action', (_e, a) => { if (settings.gamepad.enabled) runAction(a); });
  ipcMain.handle('replay-status', () => ({ on: !!replay }));
  ipcMain.on('pad-input', (_e, d) => send('pad-input', d));
  ipcMain.handle('pick-folder', async (_e, current) => {
    const r = await dialog.showOpenDialog(win, { defaultPath: current, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('pick-image', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Logo image', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('open-path', (_e, p) => shell.openPath(p));
  ipcMain.handle('show-in-folder', (_e, p) => shell.showItemInFolder(p));
  ipcMain.handle('trash', async (_e, p) => { await shell.trashItem(p); return true; });
  ipcMain.handle('copy-image', (_e, p) => { const img = nativeImage.createFromPath(p); if (img.isEmpty()) return false; clipboard.writeImage(img); return true; });
  ipcMain.handle('screenshot', (_e, region) => doScreenshot(region).catch((e) => ({ error: e.message })));
  ipcMain.handle('rec-start', (_e, region) => startRecording(region));
  ipcMain.handle('rec-pause', () => pauseRecording());
  ipcMain.handle('rec-stop', () => stopRecording());
  ipcMain.handle('recent', () => recent());
  ipcMain.handle('disk', async () => {
    const out = {};
    for (const [k, d] of [['video', settings.storage.videoDir], ['image', settings.storage.imageDir]]) {
      try { fs.mkdirSync(d, { recursive: true }); const s = await fs.promises.statfs(d); out[k] = { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch (_) { out[k] = null; }
    }
    return out;
  });
  ipcMain.on('audio-chunk', (_e, buf) => { if (audioStream) audioStream.write(Buffer.from(buf)); });
  ipcMain.on('audio-closed', () => { if (audioStream) { const s = audioStream; audioStream = null; s.end(() => audioClosedResolve && audioClosedResolve()); } else if (audioClosedResolve) audioClosedResolve(); });
  ipcMain.on('win', (_e, a) => { if (!win) return; if (a === 'min') win.minimize(); else if (a === 'max') (win.isMaximized() ? win.unmaximize() : win.maximize()); else if (a === 'close') win.close(); });
  ipcMain.on('hud', (_e, a) => { if (a === 'stop') stopRecording(); else if (a === 'pause') pauseRecording(); });
  ipcMain.handle('update-check', () => autoUpdater.checkForUpdates().catch((e) => send('update', { state: 'error', message: String(e.message || e).split('\n')[0] })));
  ipcMain.handle('update-download', () => autoUpdater.downloadUpdate().catch(() => {}));
  ipcMain.handle('update-install', () => { quitting = true; autoUpdater.quitAndInstall(false, true); });
  ipcMain.handle('open-external', (_e, u) => { if (/^https:\/\//.test(u)) shell.openExternal(u); });
}

// ---------------- boot ----------------
app.whenReady().then(async () => {
  license = new License(app.getPath('userData'));
  // System-audio loopback for recordings (renderer asks for getDisplayMedia, we hand it the screen + loopback audio)
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ['screen'] }).then((s) => cb({ video: s[0], audio: 'loopback' })).catch(() => cb({}));
  });
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(['media', 'display-capture'].includes(perm)));
  ipc();
  createMain();
  tray = new Tray(nativeImage.createFromPath(R('tray.png')));
  tray.on('click', () => { if (win.isMinimized()) win.restore(); win.show(); win.focus(); });
  updateTray();
  registerHotkeys();
  setupGamepad();
  nativeTheme.on('updated', () => send('theme', resolvedTheme()));
  applyTheme();
  setupUpdater();
  engine.detectEncoders().then((d) => { send('encoders', d); setTimeout(startReplay, 1500); });
  if (settings.general.autoUpdate && app.isPackaged) setTimeout(() => autoUpdater.checkForUpdates().catch(() => {}), 4000);
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
app.on('before-quit', () => { quitting = true; if (replay) replay.stop(); });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', (e) => e.preventDefault());
