// More recording tools:
//  - clean desktop while recording (desktop icons hidden, notifications held back, all put back afterwards)
//  - record automatically while a chosen game or app is open
//  - blur private details (e-mail addresses, phone and card numbers) shown on screen in a video
//  - chapters from what is said in a recording
//  - reaction mode: a window with a video or web page, recorded together with your webcam and voice
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

let ctx = null;
const S = () => ctx.settings();
const progress = (id, label, p, done, extra) => ctx.send('task-progress', { id, label, p, done: !!done, ...(extra || {}) });
const psFile = (name) => path.join(__dirname, 'win', name).replace('app.asar', 'app.asar.unpacked');
const ps = (file, args) => new Promise((res) => {
  try {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psFile(file), ...args], { windowsHide: true });
    p.on('close', () => res()); p.on('error', () => res());
    setTimeout(() => { try { p.kill(); } catch (_) {} res(); }, 15000);
  } catch (_) { res(); }
});

// ---------------- clean desktop ----------------
let cleaned = false;
const stateFile = () => path.join(ctx.app.getPath('userData'), 'cleandesk.json');
async function cleanStart() {
  if (process.platform !== 'win32' || cleaned || !S().video.cleanDesktop) return;
  cleaned = true;
  await ps('cleandesk.ps1', ['-Hide', '-StateFile', stateFile()]);
}
async function cleanStop() {
  if (process.platform !== 'win32') return;
  if (!cleaned && !fs.existsSync(stateFile())) return;
  cleaned = false;
  await ps('cleandesk.ps1', ['-Show', '-StateFile', stateFile()]);
}

// ---------------- record while an app is open ----------------
let watchTimer = null, autoBy = '', seen = new Set();
function watchStart() {
  clearInterval(watchTimer);
  watchTimer = setInterval(async () => {
    const list = (S().video.autoApps || []).filter(Boolean);
    if (!list.length || process.platform !== 'win32' || !ctx.activated()) { seen = new Set(); return; }
    const running = new Set();
    for (const name of list) { const pid = await ctx.winh.rootPid(name).catch(() => 0); if (pid) running.add(name); }
    if (!ctx.recording()) {
      // only an app that has just opened starts a recording (not one that was already open)
      const opened = [...running].find((n) => !seen.has(n));
      if (opened) { autoBy = opened; ctx.send('toast', { kind: 'info', text: `${opened} opened - recording started` }); await ctx.startRecording(); }
    } else if (autoBy && !running.has(autoBy)) {
      ctx.send('toast', { kind: 'info', text: `${autoBy} closed - recording stopped` }); autoBy = ''; await ctx.stopRecording();
    }
    seen = running;
  }, 4000);
}
const recordingStopped = () => { autoBy = ''; };

// ---------------- blur private details in a video ----------------
const PATTERNS = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,                        // e-mail addresses
  /\b(?:\d[ -]?){13,19}\b/g,                                         // card numbers
  /\+?\d[\d ()-]{7,}\d/g,                                            // phone numbers
  /\b[A-Z]{2}\d{2}[ ]?(?:[A-Z0-9]{4}[ ]?){2,7}[A-Z0-9]{1,4}\b/g,   // IBAN bank account numbers
];
async function privateBlur(file) {
  const id = 'pb' + Date.now(), P = (l, p) => progress(id, l, p);
  try {
    const engine = ctx.engine, info = await engine.probe(file);
    if (!info.w) throw new Error('This video could not be read.');
    const dur = info.duration || 0, step = dur > 900 ? 3 : dur > 300 ? 2 : 1;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reelix_pb_'));
    await engine.runProgress(['-hide_banner', '-loglevel', 'error', '-stats', '-y', '-i', file, '-vf', `fps=1/${step}`, '-q:v', '2', path.join(dir, 'f_%05d.jpg')], dur, (p) => P('Looking for private details', p * 0.2));
    const frames = fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).sort();
    const boxes = [];
    for (let i = 0; i < frames.length; i++) {
      P('Looking for private details', 0.2 + (i / Math.max(1, frames.length)) * 0.5);
      const words = await ctx.winh.ocrBoxes(path.join(dir, frames[i])).catch(() => []);
      const lines = new Map();
      for (const w of words) { if (!lines.has(w.l)) lines.set(w.l, []); lines.get(w.l).push(w); }
      for (const ws of lines.values()) {
        // the line's text, with where each word starts and ends in it
        let text = ''; const spans = [];
        for (const w of ws) { if (text) text += ' '; spans.push([text.length, text.length + w.t.length, w]); text += w.t; }
        for (const re of PATTERNS) {
          re.lastIndex = 0; let m;
          while ((m = re.exec(text))) {
            const digits = m[0].replace(/\D/g, '');
            if (re === PATTERNS[1] && digits.length < 13) continue;
            if (re === PATTERNS[2] && (digits.length < 8 || digits.length > 15)) continue;
            const hit = spans.filter(([a, b]) => b > m.index && a < m.index + m[0].length).map((s) => s[2]);
            if (!hit.length) continue;
            const x0 = Math.min(...hit.map((w) => w.x)), y0 = Math.min(...hit.map((w) => w.y)), x1 = Math.max(...hit.map((w) => w.x + w.w)), y1 = Math.max(...hit.map((w) => w.y + w.h));
            const pad = (y1 - y0) * 0.35;
            boxes.push({ x: (x0 - pad) / info.w, y: (y0 - pad) / info.h, w: (x1 - x0 + pad * 2) / info.w, h: (y1 - y0 + pad * 2) / info.h, a: Math.max(0, i * step - step / 2), b: i * step + step * 1.5 });
          }
        }
      }
    }
    fs.rm(dir, { recursive: true, force: true }, () => {});
    if (!boxes.length) { progress(id, 'No private details were found', 1, true); return { none: true }; }
    // join the same box over following moments into one longer blur
    boxes.sort((p, q) => p.a - q.a);
    const merged = [];
    for (const b of boxes) {
      const same = merged.find((m) => Math.abs(m.x - b.x) < 0.01 && Math.abs(m.y - b.y) < 0.01 && Math.abs(m.w - b.w) < 0.02 && b.a <= m.b + 0.1);
      if (same) same.b = Math.max(same.b, b.b); else merged.push({ ...b });
    }
    const out = await engine.blurBoxes(file, merged, (p) => P('Blurring private details', 0.7 + p * 0.3), '_private_blurred');
    progress(id, `${merged.length} private detail${merged.length === 1 ? '' : 's'} blurred`, 1, true);
    ctx.captured('video', out);
    return { file: out, count: merged.length };
  } catch (e) { progress(id, e.message, 1, true, { error: true }); return { error: e.message }; }
}

// ---------------- chapters from what is said ----------------
const ts = (s) => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(x).padStart(2, '0')}`; };
async function speechChapters(file) {
  const id = 'ch' + Date.now(), P = (l, p) => progress(id, l, p);
  try {
    const w = await ctx.textedit.words(file, P);
    const dur = (await ctx.engine.probe(file)).duration || (w.length ? w[w.length - 1].b : 0);
    if (w.length < 20 || dur < 90) { progress(id, 'The recording is too short for chapters', 1, true); return { none: true }; }
    // a new chapter starts at a clear pause, at least about a minute after the last one
    const minLen = Math.max(45, Math.min(240, dur / 12));
    const starts = [0];
    for (let i = 1; i < w.length; i++) {
      const gap = w[i].a - w[i - 1].b, last = starts[starts.length - 1];
      if (gap > 1.1 && w[i].a - last >= minLen && dur - w[i].a > minLen / 2) starts.push(w[i].a);
    }
    const titleAt = (t) => {
      const ws = w.filter((x) => x.a >= t - 0.05).slice(0, 7).map((x) => x.t.trim().replace(/[.,!?;:]+$/, ''));
      const s = ws.join(' ').replace(/\s+/g, ' ').trim();
      return s ? s.charAt(0).toUpperCase() + s.slice(1) + '…' : 'Chapter';
    };
    const chapters = starts.map((t, i) => ({ t: i === 0 ? 0 : t, title: i === 0 ? 'Intro' : titleAt(t) }));
    // a copy of the video with the chapters inside (players and YouTube Studio show them)
    const meta = path.join(os.tmpdir(), `reelix_ch_${Date.now()}.txt`);
    fs.writeFileSync(meta, ';FFMETADATA1\n' + chapters.map((c, i) => `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${Math.round(c.t * 1000)}\nEND=${Math.round((chapters[i + 1] ? chapters[i + 1].t : dur) * 1000)}\ntitle=${c.title.replace(/[=;#\\\n]/g, ' ')}\n`).join(''));
    const out = ctx.engine.uniquePath(path.dirname(file), path.basename(file, path.extname(file)) + '_chapters', path.extname(file).slice(1) || 'mp4');
    P('Adding the chapters', 0.95);
    const r = await ctx.engine.run(['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-f', 'ffmetadata', '-i', meta, '-map', '0', '-map_chapters', '1', '-c', 'copy', ...(/\.(mp4|mov)$/i.test(out) ? ['-movflags', '+faststart'] : []), out]);
    fs.rm(meta, { force: true }, () => {});
    if (r.code !== 0) throw new Error('Adding chapters failed: ' + r.err.slice(-300));
    const list = chapters.map((c) => `${ts(c.t)} ${c.title}`).join('\n');
    ctx.clipboard.writeText(list);
    progress(id, `${chapters.length} chapters made - the list is copied for YouTube`, 1, true);
    ctx.captured('video', out);
    return { file: out, list, count: chapters.length };
  } catch (e) { progress(id, e.message, 1, true, { error: true }); return { error: e.message }; }
}

// ---------------- reaction mode ----------------
let reactWin = null;
async function reaction(src) {
  if (ctx.recording()) return { error: 'A recording is already running.' };
  const { BrowserWindow, screen } = require('electron');
  const all = screen.getAllDisplays(), d = all[Math.min(S().video.display || 0, all.length - 1)] || screen.getPrimaryDisplay();
  const w = Math.min(1280, Math.round(d.workArea.width * 0.7)), h = Math.round(w * 9 / 16);
  const x = d.workArea.x + Math.round((d.workArea.width - w) / 2), y = d.workArea.y + Math.round((d.workArea.height - h) / 2);
  if (reactWin && !reactWin.isDestroyed()) reactWin.close();
  reactWin = new BrowserWindow({ x, y, width: w, height: h, useContentSize: true, title: 'Reelix Pro - reaction', autoHideMenuBar: true, backgroundColor: '#000000',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required' } });
  if (src.file) {
    const url = 'file:///' + src.file.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace(/%3A/, ':');
    const html = `<!doctype html><html><body style="margin:0;background:#000;height:100vh;display:grid;place-items:center"><video src="${url}" controls autoplay style="width:100%;height:100%;object-fit:contain"></video></body></html>`;
    await reactWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  } else {
    let u = String(src.url || '').trim(); if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    reactWin.loadURL(u).catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!reactWin || reactWin.isDestroyed()) return { error: 'The window was closed.' };
  // record the window's area of the screen, with the webcam on
  const b = reactWin.getContentBounds();
  const region = { x: b.x - d.bounds.x, y: b.y - d.bounds.y, w: b.width, h: b.height };
  const wc = S().webcam, wasOn = wc.enabled;
  if (wc.device) wc.enabled = true;
  try { await ctx.startRecording(region); } finally { wc.enabled = wasOn; }
  reactWin.on('closed', () => { reactWin = null; if (ctx.recording()) ctx.stopRecording(); });
  return { ok: true, webcam: !!wc.device };
}

function init(c) {
  ctx = c;
  const { ipcMain } = c;
  ipcMain.handle('private-blur', (_e, f) => privateBlur(f));
  ipcMain.handle('speech-chapters', (_e, f) => speechChapters(f));
  ipcMain.handle('reaction-start', (_e, src) => reaction(src || {}).catch((e) => ({ error: e.message })));
  watchStart();
  cleanStop();   // after a crash during a recording: put the desktop back
}

module.exports = { init, cleanStart, cleanStop, recordingStopped };
