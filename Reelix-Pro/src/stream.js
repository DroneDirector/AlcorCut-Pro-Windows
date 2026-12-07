// Reelix Pro - live streaming engine.
// The studio (renderer) composes the scene and sends a high-bitrate intermediate stream (Matroska, H.264 + Opus)
// to FFmpeg here, which encodes one output per destination with that platform's own limits and pushes it over RTMP(S).
'use strict';
const { ipcMain, desktopCapturer, dialog, app, BrowserWindow, shell } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const engine = require('./engine');

// Highest quality each platform accepts over standard RTMP(S) ingest.
// YouTube: up to 2160p60 (H.264, HEVC, AV1). Twitch: 1080p60 at 6000 kbps with H.264 on the standard pipeline.
// Facebook: 1080p60 at up to 9000 kbps with H.264 over RTMPS.
const PLATFORMS = {
  youtube: { name: 'YouTube', url: 'rtmps://a.rtmps.youtube.com:443/live2', maxH: 2160, maxFps: 60, codecs: ['h264', 'hevc', 'av1'],
    kbps: (h, fps, codec) => { const t = { 2160: [45000, 35000], 1440: [24000, 18000], 1080: [12000, 9000], 720: [7500, 5000] }; const k = t[h] || t[1080]; const v = codec === 'h264' ? k[0] : k[1]; return fps > 30 ? v : Math.round(v * 0.75); } },
  twitch: { name: 'Twitch', url: 'rtmps://live.twitch.tv:443/app', maxH: 1080, maxFps: 60, codecs: ['h264'], kbps: () => 6000 },
  facebook: { name: 'Facebook', url: 'rtmps://live-api-s.facebook.com:443/rtmp', maxH: 1080, maxFps: 60, codecs: ['h264'], kbps: (h, fps) => (fps > 30 ? 9000 : 6000) },
  custom: { name: 'Custom server', url: '', maxH: 2160, maxFps: 60, codecs: ['h264', 'hevc', 'av1'], kbps: (h, fps) => (h >= 2160 ? 30000 : h >= 1440 ? 16000 : 8000) },
};

let ff = null, stats = {}, send = () => {}, startedAt = 0, outputsInfo = [], onAir = () => {};

/** The plan for each destination: resolution, fps, codec, bitrate. */
function plan(cfg) {
  const canvas = cfg.canvas || { w: 1920, h: 1080, fps: 60 };
  const out = [];
  for (const [id, d] of Object.entries(cfg.dest || {})) {
    if (!d.enabled) continue;
    const P = PLATFORMS[id]; if (!P) continue;
    const url = id === 'custom' ? (d.url || '').trim() : (d.server && d.server.trim()) || P.url;
    const key = (d.key || '').trim();
    if (!url || (!key && id !== 'custom')) throw new Error(`${P.name}: please enter your stream key.`);
    const h = Math.min(canvas.h, d.quality === 'max' || !d.height ? P.maxH : Math.min(d.height, P.maxH));
    const w = Math.round((h * canvas.w) / canvas.h / 2) * 2;
    const fps = Math.min(canvas.fps, P.maxFps);
    const codec = P.codecs.includes(d.codec) ? d.codec : 'h264';
    const kbps = d.quality === 'max' || !d.kbps ? P.kbps(h, fps, codec) : Math.min(d.kbps, P.kbps(h, fps, codec) * (id === 'custom' ? 10 : 1));
    out.push({ id, name: P.name, target: key ? `${url.replace(/\/$/, '')}/${key}` : url, w, h, fps, codec, kbps });
  }
  if (cfg.record && cfg.recordPath) out.push({ id: 'record', name: 'Recording', target: cfg.recordPath, w: canvas.w, h: canvas.h, fps: canvas.fps, codec: cfg.recordCodec || 'hevc', kbps: cfg.recordKbps || 40000, file: true });
  if (!out.length) throw new Error('Turn on at least one platform (or local recording) first.');
  return out;
}

function encArgs(o, i, settings) {
  const { enc } = engine.pickEncoder(o.codec, settings.video.accel || 'auto', o.w);
  const v = { ...settings.video, bitrate: o.kbps / 1000, rateControl: 'cbr', quality: 'balanced' };
  const a = engine.encoderArgs(v, enc, o.fps);
  // live: 2-second keyframes, no B-frame surprises for older ingest, CBR
  return { enc, args: [...a.map((x) => x), '-g', String(o.fps * 2), '-keyint_min', String(o.fps * 2), '-sc_threshold', '0'] };
}

function start(cfg, settings) {
  if (ff) throw new Error('Already live.');
  const outs = plan(cfg);
  const n = outs.length;
  const fc = [`[0:v]split=${n}${outs.map((_, i) => `[v${i}]`).join('')}`];
  const args = ['-hide_banner', '-loglevel', 'error', '-stats', '-fflags', '+genpts+nobuffer', '-thread_queue_size', '4096', '-f', 'matroska', '-i', 'pipe:0'];
  const tail = [];
  outs.forEach((o, i) => {
    const { enc, args: ea } = encArgs(o, i, settings);
    const hw = /_(nvenc|amf|qsv)$/.test(enc);
    fc.push(`[v${i}]fps=${o.fps},scale=${o.w}:${o.h}:flags=bicubic,format=${hw ? 'nv12' : 'yuv420p'}[o${i}]`);
    tail.push('-map', `[o${i}]`, '-map', '0:a?', ...ea, '-c:a', 'aac', '-b:a', o.id === 'record' ? '256k' : '160k', '-ar', '48000', '-ac', '2');
    if (o.file) tail.push('-movflags', '+faststart', o.target);
    else tail.push('-flvflags', 'no_duration_filesize', '-f', 'flv', o.target);
    o.encoder = enc;
  });
  args.push('-filter_complex', fc.join(';'), ...tail);
  outputsInfo = outs.map((o) => ({ id: o.id, name: o.name, res: `${o.w}x${o.h}`, fps: o.fps, kbps: o.kbps, codec: o.codec, encoder: o.encoder }));
  ff = spawn(engine.FFMPEG, args, { windowsHide: true });
  startedAt = Date.now(); stats = {};
  let buf = '', errTail = '';
  ff.stderr.on('data', (d) => {
    const t = d.toString(); buf += t;
    const m = buf.match(/frame=\s*(\d+).*?fps=\s*([\d.]+).*?bitrate=\s*(\S+).*?speed=\s*(\S+)/s);
    if (m) { const dr = buf.match(/drop=\s*(\d+)/); stats = { frame: +m[1], fps: +m[2], bitrate: m[3], speed: m[4], dropped: dr ? +dr[1] : 0, time: Date.now() - startedAt }; buf = ''; send('stream-stats', stats); onAir('stats', { stats }); }
    if (/error|failed|refused|denied|invalid|unauthor|forbidden/i.test(t)) errTail = (errTail + t).slice(-1200);
    if (buf.length > 6000) buf = buf.slice(-2000);
  });
  ff.stdin.on('error', () => {});
  ff.on('close', (code) => {
    const wasPurpose = ff && ff.stopping;
    ff = null;
    send('stream-ended', { code, error: !wasPurpose && code !== 0 ? (errTail || 'The stream stopped.').trim().split('\n').slice(-3).join(' ') : null });
    onAir('off', {});
  });
  // "on air" only when something actually goes out to a platform (a local recording alone is not)
  const live = outs.filter((o) => !o.file).map((o) => o.name);
  if (live.length) onAir('on', { platforms: live, started: startedAt });
  return { ok: true, outputs: outputsInfo };
}
function stop() { if (!ff) return; ff.stopping = true; try { ff.stdin.end(); } catch (_) {} setTimeout(() => { if (ff) try { ff.kill(); } catch (_) {} }, 6000); }

// ---------------- live stream projects (like OBS scene collections + profiles) ----------------
// Each project keeps its own studio document (scenes, layers, graphics, mixer) AND its own live settings
// (canvas, devices, filters, destinations, quality). The active project's live settings live in settings.live;
// they are written back into the project file whenever you switch away.
const projects = (() => {
  let ctx, dir, idxFile, idx;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const file = (id) => path.join(dir, id + '.json');
  const writeIdx = () => fs.writeFileSync(idxFile, JSON.stringify(idx, null, 2));
  const read = (id) => { try { return JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch (_) { return { studio: null, live: null }; } };
  const write = (id, p) => fs.writeFileSync(file(id), JSON.stringify({ studio: p.studio || null, live: ctx.sealLive(p.live || ctx.settings().live) }));
  const entry = (id) => idx.list.find((p) => p.id === id);
  const touch = (id) => { const e = entry(id); if (e) { e.updated = Date.now(); writeIdx(); } };
  const uniqueName = (n) => { let name = String(n || 'Project').trim().slice(0, 60) || 'Project', i = 2; const base = name; while (idx.list.some((p) => p.name.toLowerCase() === name.toLowerCase())) name = `${base} (${i++})`; return name; };
  const list = () => ({ active: idx.active, list: idx.list.map((p) => ({ ...p })) });
  function storeActiveLive() { const p = read(idx.active); p.live = ctx.settings().live; write(idx.active, p); }
  function activate(id) {
    const p = read(id);
    const settings = ctx.setLive(p.live ? ctx.unsealLive(p.live) : ctx.settings().live);
    idx.active = id; touch(id);
    return { ...list(), settings, studio: p.studio };
  }
  function init(c) {
    ctx = c; dir = path.join(app.getPath('userData'), 'live-projects'); idxFile = path.join(dir, 'projects.json');
    fs.mkdirSync(dir, { recursive: true });
    try { idx = JSON.parse(fs.readFileSync(idxFile, 'utf8')); } catch (_) { idx = null; }
    if (!idx || !Array.isArray(idx.list) || !idx.list.length) {
      // first run (or upgrade from 1.0.0): turn the single studio into the first project
      let studio = null; const old = path.join(app.getPath('userData'), 'studio.json');
      try { studio = JSON.parse(fs.readFileSync(old, 'utf8')); } catch (_) {}
      const id = uid(); idx = { active: id, list: [{ id, name: 'My stream', created: Date.now(), updated: Date.now() }] };
      write(id, { studio, live: ctx.settings().live }); writeIdx();
    }
    if (!entry(idx.active)) { idx.active = idx.list[0].id; writeIdx(); }

    ipcMain.handle('studio-get', () => read(idx.active).studio);
    // the renderer passes the project id with every save, so a late save can never land in another project
    ipcMain.handle('studio-save', (_e, doc, id) => { id = id || idx.active; if (!entry(id)) return false; const p = read(id); p.studio = doc; write(id, p); return true; });
    ipcMain.handle('project-list', () => list());
    ipcMain.handle('project-create', (_e, name, fromId) => {
      if (isLive()) return { error: 'End the live stream first.' };
      storeActiveLive();
      const src = fromId ? read(fromId) : { studio: null, live: null };
      const id = uid(); idx.list.push({ id, name: uniqueName(name), created: Date.now(), updated: Date.now() });
      // a new empty project starts from the current devices/destinations so you don't have to type your stream keys again
      write(id, { studio: src.studio, live: src.live ? ctx.unsealLive(src.live) : ctx.settings().live }); writeIdx();
      return activate(id);
    });
    ipcMain.handle('project-switch', (_e, id) => {
      if (isLive()) return { error: 'End the live stream before switching project.' };
      if (!entry(id)) return { error: 'That project no longer exists.' };
      if (id !== idx.active) storeActiveLive();
      return activate(id);
    });
    ipcMain.handle('project-rename', (_e, id, name) => { const e = entry(id); if (!e) return list(); e.name = '\0'; e.name = uniqueName(name); touch(id); return list(); });
    ipcMain.handle('project-delete', (_e, id) => {
      if (id === idx.active) return { error: 'Switch to another project before deleting this one.' };
      if (idx.list.length < 2) return { error: 'You need at least one project.' };
      idx.list = idx.list.filter((p) => p.id !== id); writeIdx(); try { fs.unlinkSync(file(id)); } catch (_) {}
      return list();
    });
    // export / import a project as a single file to move it to another PC or share a layout. Stream keys are never exported.
    ipcMain.handle('project-export', async (_e, id) => {
      const e = entry(id); if (!e) return null;
      if (id === idx.active) storeActiveLive();
      const p = read(id), live = ctx.unsealLive(p.live || ctx.settings().live);
      for (const d of Object.values(live.dest || {})) if (d) d.key = '';
      const r = await dialog.showSaveDialog({ defaultPath: e.name.replace(/[\\/:*?"<>|]/g, '_') + '.reelixlive', filters: [{ name: 'Reelix Pro live project', extensions: ['reelixlive'] }] });
      if (r.canceled) return null;
      fs.writeFileSync(r.filePath, JSON.stringify({ app: 'Reelix Pro', type: 'live-project', version: 1, name: e.name, studio: p.studio, live }, null, 2));
      return r.filePath;
    });
    ipcMain.handle('project-import', async () => {
      if (isLive()) return { error: 'End the live stream first.' };
      const r = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Reelix Pro live project', extensions: ['reelixlive', 'json'] }] });
      if (r.canceled) return null;
      let j; try { j = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); } catch (_) { return { error: 'That file could not be read.' }; }
      if (!j || j.type !== 'live-project') return { error: 'That is not a Reelix Pro live project.' };
      storeActiveLive();
      // keep this PC's stream keys for platforms the imported project doesn't carry
      const live = merge(ctx.defaults(), j.live || {}), cur = ctx.settings().live;
      for (const k of Object.keys(live.dest || {})) if (!live.dest[k].key && cur.dest[k]) live.dest[k].key = cur.dest[k].key;
      const id = uid(); idx.list.push({ id, name: uniqueName(j.name || 'Imported project'), created: Date.now(), updated: Date.now() });
      write(id, { studio: j.studio || null, live }); writeIdx();
      return activate(id);
    });
    app.on('before-quit', () => { try { storeActiveLive(); } catch (_) {} });
  }
  return { init };
})();
function merge(a, b) { for (const k of Object.keys(b || {})) a[k] = (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) ? merge(a[k] || {}, b[k]) : b[k]; return a; }
const isLive = () => !!ff;

// ---------------- widgets (like OBS "Browser source") ----------------
// A hidden offscreen browser renders any web page (Twitch/YouTube chat, StreamElements/Streamlabs alerts,
// follower goals, tickers...) with a transparent background; each painted frame is sent to the studio as raw pixels.
const widgets = (() => {
  const wins = new Map();   // layer id -> { win, css, key }
  const PART = 'persist:reelix-widgets';   // logins (e.g. Twitch to chat) are remembered between sessions
  const BASE_CSS = 'html,body{background-color:rgba(0,0,0,0)!important;margin:0 auto;overflow:hidden}';
  let send = () => {};
  function safeUrl(u) { try { const x = new URL(String(u)); return /^https?:$/.test(x.protocol) ? x.toString() : null; } catch (_) { return null; } }
  function applyCss(w) { const wc = w.win.webContents; if (w.cssKey) wc.removeInsertedCSS(w.cssKey).catch(() => {}); wc.insertCSS((w.transparent ? BASE_CSS : '') + '\n' + (w.css || '')).then((k) => (w.cssKey = k)).catch(() => {}); }
  function open(id, o) {
    close(id);
    const url = safeUrl(o.url); if (!url) return { error: 'Enter a web address that starts with https://' };
    const width = Math.max(32, Math.min(3840, Math.round(o.w || 800))), height = Math.max(32, Math.min(2160, Math.round(o.h || 600)));
    const win = new BrowserWindow({ show: false, width, height, frame: false, transparent: true, backgroundColor: '#00000000', useContentSize: true,
      webPreferences: { offscreen: true, partition: PART, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const w = { win, css: o.css || '', transparent: o.transparent !== false };
    wins.set(id, w);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.setFrameRate(Math.max(1, Math.min(60, o.fps || 30)));
    win.webContents.setAudioMuted(!o.audio);   // widget sounds play to your speakers, so "Desktop audio" carries them into the stream
    win.webContents.on('did-finish-load', () => applyCss(w));
    win.webContents.on('did-fail-load', (_e, code, desc, u, main) => { if (main && code !== -3) send('widget-error', { id, error: desc || 'Could not load the page' }); });
    win.webContents.on('paint', (_e, _dirty, img) => {
      const sz = img.getSize(); if (!sz.width || !sz.height) return;
      send('widget-frame', { id, w: sz.width, h: sz.height, data: img.toBitmap() });   // BGRA
    });
    win.loadURL(url).catch(() => {});
    if (o.refreshMin > 0) w.timer = setInterval(() => { if (!win.isDestroyed()) win.webContents.reload(); }, o.refreshMin * 60000);
    return { ok: true };
  }
  function close(id) { const w = wins.get(id); if (!w) return; clearInterval(w.timer); wins.delete(id); if (!w.win.isDestroyed()) w.win.destroy(); }
  function init(c) {
    send = c.send;
    ipcMain.handle('widget-open', (_e, id, o) => open(id, o || {}));
    ipcMain.handle('widget-close', (_e, id) => { close(id); return true; });
    ipcMain.handle('widget-resize', (_e, id, ww, hh) => { const w = wins.get(id); if (w && !w.win.isDestroyed()) w.win.setContentSize(Math.max(32, Math.round(ww)), Math.max(32, Math.round(hh))); return true; });
    ipcMain.handle('widget-reload', (_e, id) => { const w = wins.get(id); if (w && !w.win.isDestroyed()) w.win.webContents.reloadIgnoringCache(); return true; });
    ipcMain.handle('widget-update', (_e, id, o) => {
      const w = wins.get(id); if (!w || w.win.isDestroyed()) return false;
      if ('css' in o) w.css = o.css; if ('transparent' in o) w.transparent = o.transparent; if ('css' in o || 'transparent' in o) applyCss(w);
      if ('audio' in o) w.win.webContents.setAudioMuted(!o.audio);
      if ('fps' in o) w.win.webContents.setFrameRate(Math.max(1, Math.min(60, o.fps || 30)));
      return true;
    });
    // "Interact": open the same page in a normal window (same login session) to sign in, scroll or click
    ipcMain.handle('widget-interact', (_e, url) => {
      url = safeUrl(url); if (!url) return false;
      const iw = new BrowserWindow({ width: 520, height: 760, title: 'Widget — sign in or interact', autoHideMenuBar: true,
        webPreferences: { partition: PART, sandbox: true, contextIsolation: true, nodeIntegration: false } });
      iw.webContents.setWindowOpenHandler(({ url: u }) => { if (/^https:\/\//.test(u)) shell.openExternal(u); return { action: 'deny' }; });
      iw.loadURL(url).catch(() => {});
      iw.on('closed', () => { for (const w of wins.values()) if (!w.win.isDestroyed()) w.win.webContents.reload(); });
      return true;
    });
    app.on('before-quit', () => { for (const id of [...wins.keys()]) close(id); });
  }
  return { init, closeAll: () => { for (const id of [...wins.keys()]) close(id); } };
})();

function init(ctx) {
  widgets.init(ctx);
  if (ctx.onAir) onAir = ctx.onAir;
  send = ctx.send;
  projects.init(ctx);
  ipcMain.handle('desktop-sources', async () => (await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: false }))
    .filter((s) => s.name !== 'Reelix Pro').map((s) => ({ id: s.id, name: s.name, type: s.id.startsWith('screen') ? 'screen' : 'window', thumb: s.thumbnail.toDataURL() })));

  ipcMain.handle('pick-media', async (_e, kind) => {
    const filters = kind === 'image' ? [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'] }]
      : kind === 'overlay' ? [{ name: 'Overlays with transparency', extensions: ['png', 'gif', 'webp', 'apng', 'svg', 'webm'] }]
      : kind === 'audio' ? [{ name: 'Music or sound', extensions: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'] }]
      : kind === 'stinger' ? [{ name: 'Stinger video', extensions: ['webm', 'mp4', 'mov'] }]
      : kind === 'background' ? [{ name: 'Background image or video', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'mp4', 'webm', 'mov'] }]
      : [{ name: 'Video', extensions: ['mp4', 'webm', 'mov', 'mkv'] }];
    const r = await dialog.showOpenDialog({ properties: ['openFile'], filters }); return r.canceled ? null : r.filePaths[0];
  });
  // Upload speed check (like OBS's bandwidth test): a few uploads to a public speed-test endpoint.
  ipcMain.handle('net-test', async () => {
    const base = 'https://speed.cloudflare.com';
    try {
      const pings = [];
      for (let i = 0; i < 4; i++) { const t = performance.now(); await fetch(`${base}/__down?bytes=0`, { cache: 'no-store' }); pings.push(performance.now() - t); }
      const rates = [];
      for (const mb of [2, 6, 12]) {
        const body = new Uint8Array(mb * 1024 * 1024); require('crypto').randomFillSync(body.subarray(0, 65536));
        const t = performance.now(); await fetch(`${base}/__up`, { method: 'POST', body, cache: 'no-store' });
        rates.push((mb * 8 * 1.048576) / ((performance.now() - t) / 1000));
      }
      rates.sort((a, b) => b - a);
      return { up: Math.round(((rates[0] + rates[1]) / 2) * 10) / 10, ping: Math.round(Math.min(...pings)) };
    } catch (e) { return { error: 'Could not test the connection: ' + e.message }; }
  });
  ipcMain.handle('stream-plan', (_e, cfg) => { try { return { outputs: plan(cfg).map((o) => ({ name: o.name, res: `${o.w}x${o.h}`, fps: o.fps, kbps: o.kbps, codec: o.codec })) }; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('stream-start', (_e, cfg) => {
    try {
      if (cfg.record) cfg.recordPath = engine.uniquePath(ctx.outDir('video'), engine.expandName(ctx.settings().storage.nameTemplate, { type: 'LIVE', res: '' }), 'mp4');
      return start(cfg, ctx.settings());
    } catch (e) { return { error: e.message }; }
  });
  ipcMain.on('stream-chunk', (_e, b) => { if (ff && ff.stdin.writable) ff.stdin.write(Buffer.from(b)); });
  ipcMain.handle('stream-stop', () => { stop(); return true; });
  app.on('before-quit', stop);
}
module.exports = { init, PLATFORMS, isLive, stopNow: () => { try { stop(); } catch (_) {} } };
