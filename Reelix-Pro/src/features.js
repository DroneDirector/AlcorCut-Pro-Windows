// Reelix Pro - extra capture tools, sharing and history (wired into main.js through ctx).
'use strict';
const { BrowserWindow, ipcMain, clipboard, nativeImage, shell, screen, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const engine = require('./engine');
const winh = require('./win/helper');
const input = require('./input');

let ctx = null;
const R = (...p) => path.join(__dirname, 'renderer', ...p);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmpPng = (n) => path.join(os.tmpdir(), `reelix_${n}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.png`);
const S = () => ctx.settings();

// ============ history (searchable by date, app, text) ============
const HIST = () => path.join(ctx.app.getPath('userData'), 'history.json');
let history = null;
function loadHistory() { if (history) return history; try { history = JSON.parse(fs.readFileSync(HIST(), 'utf8')); } catch (_) { history = {}; } return history; }
let histT = null;
function saveHistory() { clearTimeout(histT); histT = setTimeout(() => { try { fs.writeFileSync(HIST(), JSON.stringify(history)); } catch (_) {} }, 400); }
async function record(file, type, fg) {
  loadHistory();
  history[file] = { type, date: Date.now(), app: (fg && fg.title) || '', process: (fg && fg.process) || '', text: '' };
  saveHistory();
  if (type === 'image' && S().history.ocr && /\.(png|jpe?g|bmp|tiff?|gif)$/i.test(file)) {
    winh.ocr(file).then((t) => { if (history[file]) { history[file].text = t.slice(0, 4000); saveHistory(); } }).catch(() => {});
  }
}
function historyFor(file) { loadHistory(); return history[file] || null; }
function historyText(file, text) { loadHistory(); const h = history[file] || (history[file] = { type: 'video', date: Date.now(), app: '', process: '', text: '' }); h.text = text; saveHistory(); }

// ============ overlay: clicks, keys, spotlight (visible IN recordings) ============
let overlay = null, unsub = null, clickLog = [], captureRect = null, cursorLog = [], lastCur = 0;
function overlayNeeded() { const v = S().video; return v.showClicks || v.showKeys || v.spotlight || v.cursorHalo || v.autoZoom || v.cursorTrack !== false; }
function startOverlay(displayIndex, rectDip) {
  stopOverlay();
  const v = S().video;
  captureRect = rectDip; clickLog = []; cursorLog = []; lastCur = 0;
  if (!overlayNeeded() || !input.available()) return;
  const d = screen.getAllDisplays()[Math.min(displayIndex || 0, screen.getAllDisplays().length - 1)];
  if (v.showClicks || v.showKeys || v.spotlight || v.cursorHalo) {
    overlay = new BrowserWindow({ ...d.bounds, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, resizable: false,
      hasShadow: false, show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: false } });
    overlay.setIgnoreMouseEvents(true);
    require('./protect').apply(overlay, false);   // clicks, keys and spotlight are meant to be in the video
    overlay.setAlwaysOnTop(true, 'screen-saver');
    overlay.loadFile(R('overlay.html'));
    overlay.once('ready-to-show', () => { overlay.showInactive(); overlay.webContents.send('overlay', { type: 'opts', opts: { clicks: !!v.showClicks, keys: !!v.showKeys, spotlight: !!v.spotlight, spotSize: v.spotSize || 170, halo: !!v.cursorHalo, haloSize: v.haloSize || 26, haloColor: v.haloColor || '' } }); });
    overlay.on('closed', () => { overlay = null; });
  }
  const ob = d.bounds;
  unsub = input.subscribe((e) => {
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send('overlay', e.x !== undefined ? { ...e, x: e.x - ob.x, y: e.y - ob.y } : e);
    if ((e.type === 'move' || e.type === 'click') && v.cursorTrack !== false && captureRect && ctx.recording()) {
      const now = Date.now();
      if (now - lastCur >= 200 && cursorLog.length < 40000) { lastCur = now;
        const fx = (e.x - captureRect.x) / captureRect.width, fy = (e.y - captureRect.y) / captureRect.height;
        if (fx >= -0.05 && fx <= 1.05 && fy >= -0.05 && fy <= 1.05) cursorLog.push({ t: +(ctx.partElapsed() / 1000).toFixed(2), x: +Math.min(1, Math.max(0, fx)).toFixed(4), y: +Math.min(1, Math.max(0, fy)).toFixed(4) }); }
    }
    if (e.type === 'click' && v.autoZoom && captureRect && ctx.recording()) {
      const fx = (e.x - captureRect.x) / captureRect.width, fy = (e.y - captureRect.y) / captureRect.height;
      if (fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1) clickLog.push({ t: ctx.partElapsed() / 1000, x: fx, y: fy });
    }
  });
}
function stopOverlay() { if (unsub) { unsub(); unsub = null; } input.stop(); if (overlay && !overlay.isDestroyed()) overlay.close(); overlay = null; }
function takeClicks() { const c = clickLog.concat(zoomLog); clickLog = []; zoomLog = []; zoomStop(); return c.sort((x, y) => x.t - y.t); }
// Live zoom hotkey: while on, the pointer position is noted every 0.8 s; the zoom is added when the recording is saved.
let zoomLog = [], zoomTimer = null;
function zoomStop() { clearInterval(zoomTimer); zoomTimer = null; }
function zoomToggle() {
  if (zoomTimer) { zoomStop(); return false; }
  if (!captureRect || !ctx.recording()) return false;
  const note = () => {
    if (!captureRect || !ctx.recording() || zoomLog.length > 400) return zoomStop();
    const p = screen.getCursorScreenPoint();
    const fx = (p.x - captureRect.x) / captureRect.width, fy = (p.y - captureRect.y) / captureRect.height;
    zoomLog.push({ t: ctx.partElapsed() / 1000, x: Math.min(1, Math.max(0, fx)), y: Math.min(1, Math.max(0, fy)), d: 0.9, live: true });
  };
  note(); zoomTimer = setInterval(note, 800);
  return true;
}
function takeCursor() { const c = cursorLog; cursorLog = []; return c; }

// ============ scrolling capture ============
async function scrollingCapture() {
  const region = await ctx.selectRegion('Select the area to scroll through');
  if (!region) return null;
  const geo = ctx.geoFor(region);
  const s = S();
  ctx.hideMain(true, true); // must be out of the way: the scroll wheel goes to whatever is under the cursor
  await sleep(250);
  // centre of the area in physical screen pixels (where the wheel turns)
  const cx = Math.round(geo.physX + geo.physW / 2), cy = Math.round(geo.physY + geo.physH / 2);
  const horiz = s.scroll.dir === 'right';   // scroll sideways through a wide page instead of down a long one
  const frames = [];
  let stale = 0;
  try {
    for (let i = 0; i < (s.scroll.maxSteps || 40); i++) {
      const f = await engine.grabFrame(geo, tmpPng('scroll'), s.video.engine);
      const img = nativeImage.createFromPath(f); fs.rm(f, { force: true }, () => {});
      let bmp = img.toBitmap(), sz = img.getSize(), fw = sz.width, fh = sz.height;
      // for a sideways capture, turn each frame on its side so the same row-matching stitch appends new
      // columns; the finished image is turned back the right way up at the end.
      if (horiz) { const t = transposeBGRA(bmp, fw, fh); bmp = t.buf; fw = t.w; fh = t.h; }
      if (frames.length && Buffer.compare(bmp, frames[frames.length - 1].bmp) === 0) {
        // nothing new this turn — because the user paused, or the end is reached. Give them a moment
        // (they control the mouse now) before deciding the capture is finished.
        if (++stale >= 3) break;
      } else {
        stale = 0;
        frames.push({ bmp, w: fw, h: fh });
        ctx.send('toast', { kind: 'info', text: `Scrolling capture… ${frames.length}` });
      }
      // Aim the cursor at the area for the first turn of the wheel, then leave it alone: from there the wheel
      // turns wherever the user's mouse is, so they stay in control of the cursor during the capture.
      await winh.scroll(i === 0 ? cx : -1, i === 0 ? cy : -1, s.scroll.clicks || 5, horiz);
      await sleep(s.scroll.delay || 450);
    }
  } finally { ctx.hideMain(false, true); }
  if (!frames.length) return null;
  const stitched = stitch(frames);
  // a sideways capture was stitched on its side — turn the finished image back upright
  let sbuf = stitched.buf, sw = stitched.w, sh = stitched.h;
  if (horiz) { const t = transposeBGRA(stitched.buf, stitched.w, stitched.h); sbuf = t.buf; sw = t.w; sh = t.h; }
  // feed the raw BGRA pixels straight to the encoder: a tall stitched page overflows nativeImage and came out black
  const raw = tmpPng('stitched').replace(/\.png$/, '.bgra');
  fs.writeFileSync(raw, sbuf);
  const out = await engine.screenshot({ geo: { raw, physW: sw, physH: sh }, settings: s, dir: ctx.outDir('image') });
  fs.rm(raw, { force: true }, () => {});
  ctx.captured('image', out);
  return out;
}
// ============ change monitor: watch an area and capture/alert when it changes ============
let watchTimer = null, watchLast = null, watchGeo = null;
function watchActive() { return !!watchTimer; }
function watchStop(quiet) {
  if (!watchTimer) return false;
  clearInterval(watchTimer); watchTimer = null; watchLast = null; watchGeo = null;
  if (!quiet) ctx.send('toast', { kind: 'ok', text: 'Change monitor stopped' });
  ctx.send('watch', { on: false });
  return false;
}
// rough share of the area that changed, sampling every few pixels for speed
function diffPct(a, b) {
  if (!a || !b || a.length !== b.length) return 100;
  let diff = 0, total = 0;
  for (let i = 0; i < a.length; i += 16) { total++; if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 45) diff++; }
  return total ? (diff / total) * 100 : 0;
}
async function changeMonitor() {
  if (watchTimer) return watchStop(false);
  const region = await ctx.selectRegion('Select the area to watch for changes');
  if (!region) return false;
  watchGeo = ctx.geoFor(region);
  watchLast = null;
  const w = () => S().watch || {};
  ctx.send('toast', { kind: 'ok', text: 'Watching this area for changes…' });
  ctx.send('watch', { on: true });
  const tick = async () => {
    if (!watchGeo) return;
    try {
      const f = await engine.grabFrame(watchGeo, tmpPng('watch'), S().video.engine);
      const img = nativeImage.createFromPath(f); fs.rm(f, { force: true }, () => {});
      const bmp = img.toBitmap();
      if (watchLast) {
        const pct = diffPct(watchLast, bmp);
        if (pct >= (w().threshold || 5)) {
          if (w().save !== false) { try { const out = await engine.screenshot({ geo: watchGeo, settings: S(), dir: ctx.outDir('image') }); ctx.captured('image', out); } catch (_) {} }
          else if (w().notify !== false) ctx.notify('Change detected', `${Math.round(pct)}% of the watched area changed`);
          if (w().save !== false && w().notify === false) { /* saved, no extra alert */ }
        }
      }
      watchLast = bmp;
    } catch (_) {}
  };
  await tick();
  watchTimer = setInterval(tick, Math.max(2, w().interval || 10) * 1000);
  return true;
}

/** Turn a BGRA image on its side (pixel (x,y) -> (y,x)) so a sideways scroll can reuse the row-based stitch. */
function transposeBGRA(buf, w, h) {
  const out = Buffer.allocUnsafe(w * h * 4);
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      const s = row + x * 4, d = (x * h + y) * 4;
      out[d] = buf[s]; out[d + 1] = buf[s + 1]; out[d + 2] = buf[s + 2]; out[d + 3] = buf[s + 3];
    }
  }
  return { buf: out, w: h, h: w };
}

/** Find how far each frame moved (matching row fingerprints) and append only the new rows. */
function stitch(frames) {
  const w = frames[0].w, h = frames[0].h, stride = w * 4;
  const rowKey = (bmp, y) => { let a = 0; const o = y * stride; for (let x = 0; x < stride; x += 16) a = (a * 31 + bmp[o + x] + (bmp[o + x + 1] << 8) + (bmp[o + x + 2] << 16)) >>> 0; return a; };
  const rows = [];
  for (let y = 0; y < h; y++) rows.push(frames[0].bmp.subarray(y * stride, (y + 1) * stride));
  for (let i = 1; i < frames.length; i++) {
    const A = frames[i - 1].bmp, B = frames[i].bmp;
    const ka = Array.from({ length: h }, (_, y) => rowKey(A, y)), kb = Array.from({ length: h }, (_, y) => rowKey(B, y));
    let best = 0, bestScore = -1;
    for (let dy = 1; dy < h - 8; dy++) {           // B row r == A row r+dy
      let score = 0, n = 0;
      for (let r = 0; r + dy < h; r += 3) { n++; if (ka[r + dy] === kb[r]) score++; }
      const ratio = score / Math.max(1, n);
      if (ratio > bestScore) { bestScore = ratio; best = dy; }
    }
    if (bestScore < 0.6) best = h; // no overlap found: append the whole frame
    for (let y = h - best; y < h; y++) rows.push(B.subarray(y * stride, (y + 1) * stride));
  }
  const H = Math.min(rows.length, 30000);
  const buf = Buffer.allocUnsafe(w * 4 * H);
  for (let y = 0; y < H; y++) rows[y].copy(buf, y * stride);
  return { buf, w, h: H };
}

// ============ copy text from the screen (OCR) ============
async function ocrCapture() {
  const region = await ctx.selectRegion('Select the text to copy');
  if (!region) return null;
  const geo = ctx.geoFor(region);
  await sleep(150);
  const f = await engine.grabFrame(geo, tmpPng('ocr'), S().video.engine);
  try {
    const text = (await winh.ocr(f)).trim();
    if (text) clipboard.writeText(text);
    ctx.send('ocr-result', { text });
    return text;
  } catch (e) { ctx.send('toast', { kind: 'error', text: 'Text recognition failed: ' + e.message }); return null; }
  finally { fs.rm(f, { force: true }, () => {}); }
}
async function ocrFile(file) { try { return await winh.ocr(file); } catch (e) { return { error: e.message }; } }

// ============ colour picker + ruler ============
async function tool(mode) {
  const all = screen.getAllDisplays();
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const idx = all.findIndex((x) => x.id === d.id);
  ctx.hideMain(true); await sleep(220);
  const f = await engine.grabFrame(ctx.geoFor(null, idx), tmpPng('tool'), S().video.engine).finally(() => ctx.hideMain(false));
  const w = new BrowserWindow({ ...d.bounds, frame: false, alwaysOnTop: true, skipTaskbar: true, resizable: false, movable: false, hasShadow: false, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
  w.setAlwaysOnTop(true, 'screen-saver'); require('./protect').apply(w, true);
  w.loadFile(R('tools.html'), { query: { mode, img: f, scale: String(d.scaleFactor) } });
  w.once('ready-to-show', () => { w.show(); w.moveTop(); w.focus(); w.webContents.focus(); setTimeout(() => { if (!w.isDestroyed()) { w.focus(); w.webContents.focus(); } }, 150); });
  // Esc always closes it, even if Windows didn't give the tool window keyboard focus
  const esc = () => { if (!w.isDestroyed()) w.close(); };
  try { globalShortcut.register('Escape', esc); } catch (_) {}
  w.on('closed', () => { try { globalShortcut.unregister('Escape'); } catch (_) {} fs.rm(f, { force: true }, () => {}); });
}

// ============ pin a capture on top ============
function pin(file) {
  const img = nativeImage.createFromPath(file); const sz = img.isEmpty() ? { width: 640, height: 360 } : img.getSize();
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const k = Math.min(1, (d.workArea.width * 0.45) / sz.width, (d.workArea.height * 0.45) / sz.height) / d.scaleFactor * d.scaleFactor;
  const w = new BrowserWindow({ width: Math.round(sz.width * k / d.scaleFactor) || 480, height: Math.round(sz.height * k / d.scaleFactor) || 270, frame: false, alwaysOnTop: true,
    resizable: true, skipTaskbar: false, title: 'Pinned - Reelix Pro', minWidth: 80, minHeight: 60, backgroundColor: '#000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
  w.setAlwaysOnTop(true, 'floating');
  require('./protect').apply(w, false);
  w.loadFile(R('pin.html'), { query: { img: file } });
}

// ============ window screenshot with shadow ============
async function windowShot(title) {
  let t = title;
  if (!t) { const fg = await winh.foreground(); t = fg.title; }
  if (!t || /^Reelix Pro$/.test(t)) { ctx.send('toast', { kind: 'info', text: 'Click the window you want first, then press the hotkey.' }); return null; }
  const f = await engine.grabFrame({ windowTitle: t, displayIndex: 0, physX: 0, physY: 0, physW: 1920, physH: 1080 }, tmpPng('win'), 'gdigrab');
  ctx.send('window-shot', { file: f, title: t }); // the app adds rounded corners + shadow, then saves
  return f;
}

// ============ timelapse (auto-capture every X seconds) ============
let tl = null;
function timelapseStatus() { return tl ? { on: true, count: tl.n, dir: tl.dir } : { on: false }; }
async function timelapseToggle() {
  if (tl) {
    const t = tl; tl = null; clearInterval(t.timer);
    ctx.send('timelapse', timelapseStatus());
    if (S().timelapse.makeVideo && t.n > 1) {
      ctx.send('toast', { kind: 'info', text: 'Making the timelapse video…' });
      try {
        const out = engine.uniquePath(ctx.outDir('video'), path.basename(t.dir), 'mp4');
        await engine.imagesToVideo(t.dir, 'tl_%05d.png', S().timelapse.fps || 30, out, S());
        ctx.captured('video', out);
      } catch (e) { ctx.send('toast', { kind: 'error', text: e.message }); }
    }
    return timelapseStatus();
  }
  const n = new Date(), p2 = (x) => String(x).padStart(2, '0');
  const dir = path.join(ctx.outDir('image'), `Timelapse_${n.getFullYear()}-${p2(n.getMonth() + 1)}-${p2(n.getDate())}_${p2(n.getHours())}-${p2(n.getMinutes())}`);
  fs.mkdirSync(dir, { recursive: true });
  tl = { dir, n: 0, busy: false };
  const shoot = async () => {
    if (!tl || tl.busy) return; tl.busy = true;
    try { tl.n++; await engine.screenshot({ geo: ctx.geoFor(null), settings: S(), dir: tl.dir, name: `tl_${String(tl.n).padStart(5, '0')}`, forceFormat: 'png' }); ctx.send('timelapse', timelapseStatus()); }
    catch (_) {} finally { if (tl) tl.busy = false; }
  };
  shoot();
  tl.timer = setInterval(shoot, Math.max(1, S().timelapse.interval || 5) * 1000);
  ctx.send('timelapse', timelapseStatus());
  return timelapseStatus();
}

// ============ scheduled recordings ============
let schedTimer = null;
function schedules() {
  clearInterval(schedTimer);
  schedTimer = setInterval(() => {
    const list = S().schedules || [], now = Date.now();
    for (const sc of list) {
      if (!sc.enabled || !sc.at) continue;
      let start = new Date(sc.at).getTime();
      if (sc.repeat === 'daily') { const d = new Date(sc.at); const t = new Date(); t.setHours(d.getHours(), d.getMinutes(), 0, 0); start = t.getTime(); }
      const end = start + (sc.minutes || 30) * 60000;
      const key = `${sc.id}:${new Date(start).toDateString()}`;
      if (now >= start && now < start + 60000 && !ctx.recording() && sc.lastRun !== key) {
        sc.lastRun = key; ctx.saveSettings(); ctx.startRecording(); sc._stopAt = end;
        ctx.notify('Scheduled recording started', sc.name || 'Reelix Pro');
      }
      if (sc._stopAt && now >= sc._stopAt && ctx.recording()) { sc._stopAt = 0; ctx.stopRecording(); }
    }
  }, 15000);
}

// ============ cloud folder ============
async function sendToCloud(file) {
  const dir = S().storage.cloudDir;
  if (!dir || !fs.existsSync(dir)) return { error: 'Choose your cloud folder (OneDrive, Dropbox, Google Drive…) in Storage first.' };
  const out = engine.uniquePath(dir, path.basename(file, path.extname(file)), path.extname(file).slice(1));
  await fs.promises.copyFile(file, out);
  return { file: out };
}

// ============ Facebook ============
const GRAPH = 'https://graph.facebook.com/v21.0';
const fbSession = () => require('electron').session.fromPartition('persist:facebook');
async function fbConnect() {
  const fb = S().facebook;
  if (!fb.appId) return { error: 'Add your Facebook App ID first (Settings → Sharing).' };
  const redirect = 'https://www.facebook.com/connect/login_success.html';
  const url = `https://www.facebook.com/v21.0/dialog/oauth?client_id=${encodeURIComponent(fb.appId)}&redirect_uri=${encodeURIComponent(redirect)}&response_type=token&scope=pages_show_list,pages_manage_posts,pages_read_engagement`;
  const w = new BrowserWindow({ width: 560, height: 720, title: 'Connect Facebook', autoHideMenuBar: true, webPreferences: { session: fbSession(), contextIsolation: true } });
  return new Promise((resolve) => {
    let done = false;
    const check = async (u) => {
      if (done || !u.startsWith(redirect)) return;
      done = true;
      const hash = new URLSearchParams(u.split('#')[1] || '');
      const token = hash.get('access_token');
      w.close();
      if (!token) return resolve({ error: hash.get('error_description') || 'Facebook login was cancelled.' });
      try {
        const me = await (await fetch(`${GRAPH}/me?fields=name&access_token=${token}`)).json();
        const acc = await (await fetch(`${GRAPH}/me/accounts?fields=name,access_token&limit=100&access_token=${token}`)).json();
        fb.userName = me.name || ''; fb.token = token;
        fb.pages = (acc.data || []).map((p) => ({ id: p.id, name: p.name, token: p.access_token }));
        ctx.saveSettings();
        resolve({ ok: true, name: fb.userName, pages: fb.pages.map((p) => ({ id: p.id, name: p.name })) });
      } catch (e) { resolve({ error: e.message }); }
    };
    w.webContents.on('will-redirect', (_e, u) => check(u));
    w.webContents.on('did-navigate', (_e, u) => check(u));
    w.on('closed', () => { if (!done) resolve({ error: 'Facebook login was closed.' }); });
    w.loadURL(url);
  });
}
function fbDisconnect() { const fb = S().facebook; fb.token = ''; fb.userName = ''; fb.pages = []; ctx.saveSettings(); fbSession().clearStorageData(); return { ok: true }; }

async function fbUploadPage(file, pageId, message, progress) {
  const page = (S().facebook.pages || []).find((p) => p.id === pageId);
  if (!page) throw new Error('That Page is not connected.');
  const isVideo = /\.(mp4|mov|mkv)$/i.test(file);
  if (!isVideo) {
    const fd = new FormData();
    fd.append('source', new Blob([await fs.promises.readFile(file)]), path.basename(file));
    fd.append('caption', message || ''); fd.append('access_token', page.token);
    const r = await (await fetch(`${GRAPH}/${pageId}/photos`, { method: 'POST', body: fd })).json();
    if (r.error) throw new Error(r.error.message);
    return r;
  }
  // videos: resumable upload in chunks (works for big recordings)
  const size = (await fs.promises.stat(file)).size;
  const V = 'https://graph-video.facebook.com/v21.0';
  const post = async (fields, blob) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
    if (blob) fd.append('video_file_chunk', blob, 'chunk');
    const r = await (await fetch(`${V}/${pageId}/videos`, { method: 'POST', body: fd })).json();
    if (r.error) throw new Error(r.error.message);
    return r;
  };
  const st = await post({ upload_phase: 'start', file_size: size, access_token: page.token });
  let start = +st.start_offset, end = +st.end_offset;
  const fh = await fs.promises.open(file, 'r');
  try {
    while (start < end) {
      const len = end - start, buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, start);
      const r = await post({ upload_phase: 'transfer', upload_session_id: st.upload_session_id, start_offset: start, access_token: page.token }, new Blob([buf]));
      start = +r.start_offset; end = +r.end_offset;
      if (progress) progress(Math.round((start / size) * 100));
    }
  } finally { await fh.close(); }
  return post({ upload_phase: 'finish', upload_session_id: st.upload_session_id, description: message || '', access_token: page.token });
}
/** Profile and groups: Facebook no longer lets apps post there, so open Facebook with the capture ready to paste/drag. */
function fbOpenComposer(file, target) {
  const isVideo = /\.(mp4|mov|mkv)$/i.test(file);
  if (!isVideo) { const img = nativeImage.createFromPath(file); if (!img.isEmpty()) clipboard.writeImage(img); }
  else shell.showItemInFolder(file);
  const url = target && /^https:\/\/(www\.|m\.)?facebook\.com\//i.test(target) ? target : 'https://www.facebook.com/';
  const w = new BrowserWindow({ width: 1100, height: 860, title: 'Facebook', autoHideMenuBar: true, webPreferences: { session: fbSession(), contextIsolation: true } });
  w.loadURL(url);
  return { ok: true, pasted: !isVideo };
}

// ============ wiring ============
function init(c) {
  ctx = c;
  schedules();
  ipcMain.handle('scroll-capture', () => scrollingCapture().catch((e) => ({ error: e.message })));
  ipcMain.handle('watch-toggle', () => changeMonitor().catch((e) => ({ error: e.message })));
  ipcMain.handle('watch-active', () => watchActive());
  ipcMain.handle('ocr-capture', () => ocrCapture());
  ipcMain.handle('ocr-file', (_e, f) => ocrFile(f));
  ipcMain.handle('tool', (_e, mode) => tool(mode));
  ipcMain.handle('pin', (_e, f) => pin(f));
  ipcMain.handle('window-shot', (_e, title) => windowShot(title).catch((e) => ({ error: e.message })));
  ipcMain.handle('timelapse-toggle', () => timelapseToggle());
  ipcMain.handle('timelapse-status', () => timelapseStatus());
  ipcMain.handle('cloud', (_e, f) => sendToCloud(f).catch((e) => ({ error: e.message })));
  ipcMain.handle('history', () => loadHistory());
  ipcMain.handle('fb-connect', () => fbConnect());
  ipcMain.handle('fb-disconnect', () => fbDisconnect());
  ipcMain.handle('fb-status', () => { const fb = S().facebook; return { appId: fb.appId, name: fb.userName, pages: (fb.pages || []).map((p) => ({ id: p.id, name: p.name })) }; });
  ipcMain.handle('fb-page', async (_e, f, pageId, msg) => {
    try { await fbUploadPage(f, pageId, msg, (pc) => ctx.send('fb-progress', pc)); return { ok: true }; } catch (e) { return { error: e.message }; }
  });
  ipcMain.handle('fb-composer', (_e, f, target) => fbOpenComposer(f, target));
  ipcMain.on('tool-done', (e, res) => {
    const w = BrowserWindow.fromWebContents(e.sender); if (w) w.close();
    if (res && res.hex) { clipboard.writeText(res.hex); ctx.send('toast', { kind: 'ok', text: `Colour ${res.hex} copied` }); }
    if (res && res.size) { clipboard.writeText(res.size); ctx.send('toast', { kind: 'ok', text: `Measured ${res.size} px (copied)` }); }
  });
  ipcMain.on('pin-close', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.close(); });
  ipcMain.on('pin-opacity', (e, o) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.setOpacity(Math.max(0.2, Math.min(1, o))); });
}

module.exports = { historyText, zoomToggle, zoomActive: () => !!zoomTimer, init, record, historyFor, startOverlay, stopOverlay, takeClicks, takeCursor, scrollingCapture, changeMonitor, watchActive, watchStop, ocrCapture, tool, pin, windowShot, timelapseToggle, foreground: () => winh.foreground(), stopHelper: () => winh.stop() };
