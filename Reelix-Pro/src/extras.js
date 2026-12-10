// Reelix Pro - recording & screenshot extras:
// draw on screen, step-by-step guides, repeating screenshots, hide private info, markers,
// export presets, clip editor, automatic subtitles (offline) and YouTube upload.
'use strict';
const { BrowserWindow, ipcMain, screen, clipboard, shell, net, dialog, app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const engine = require('./engine');
const input = require('./input');
const winh = require('./win/helper');

let ctx = null;
const S = () => ctx.settings();
const R = (f) => path.join(__dirname, 'renderer', f);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const toast = (text, kind = 'info') => ctx.send('toast', { kind, text });
const progress = (id, label, p, done, extra) => ctx.send('task-progress', { id, label, p, done: !!done, ...(extra || {}) });

// ======================= markers =======================
const MARKS = () => path.join(ctx.app.getPath('userData'), 'markers.json');
function readMarks() { try { return JSON.parse(fs.readFileSync(MARKS(), 'utf8')); } catch (_) { return {}; } }
function saveMarkers(file, marks) {
  if (!marks || !marks.length) return;
  const all = readMarks(); all[file] = marks;
  const keys = Object.keys(all); if (keys.length > 2000) keys.slice(0, keys.length - 2000).forEach((k) => delete all[k]);
  try { fs.writeFileSync(MARKS(), JSON.stringify(all)); } catch (_) {}
}
async function markersFor(file) {
  const m = readMarks()[file]; if (m && m.length) return m;
  try { return (await engine.probe(file)).chapters; } catch (_) { return []; }
}

// ======================= draw on screen while recording =======================
let draw = null, drawBar = null, drawMode = 'draw';
// "Done" stops drawing but keeps the drawings on screen (mouse works normally again); only ✕ Close removes them.
function setDrawMode(mode) {
  drawMode = mode;
  if (draw && !draw.isDestroyed()) {
    draw.setIgnoreMouseEvents(mode === 'view');
    draw.setFocusable(mode === 'draw');
    if (mode === 'draw') draw.focus();
    draw.webContents.send('draw-config', { ...S().draw, mode });
  }
  if (drawBar && !drawBar.isDestroyed()) drawBar.webContents.send('draw-config', { ...S().draw, mode });
}
function drawToggle() {
  if (draw) { setDrawMode(drawMode === 'draw' ? 'view' : 'draw'); return; }   // the hotkey switches between drawing and using the mouse
  drawMode = 'draw';
  const d = ctx.displayFor();
  draw = new BrowserWindow({ ...d.bounds, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: false, hasShadow: false, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: false } });
  draw.setAlwaysOnTop(true, 'screen-saver');
  require('./protect').apply(draw, false);   // drawings appear in the recording by default
  draw.loadFile(R('draw.html'));
  draw.once('ready-to-show', () => { draw.show(); draw.focus(); draw.webContents.send('draw-config', S().draw); });
  draw.on('closed', () => { draw = null; if (drawBar && !drawBar.isDestroyed()) drawBar.close(); });
  drawBar = new BrowserWindow({ width: 860, height: 58, x: d.workArea.x + Math.round(d.workArea.width / 2 - 430), y: d.workArea.y + d.workArea.height - 80,
    frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: false, hasShadow: false, show: false, focusable: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
  drawBar.setAlwaysOnTop(true, 'screen-saver', 2);
  require('./protect').apply(drawBar, true);   // the toolbar stays out of recordings (unless all overlays are recorded)
  drawBar.loadFile(R('drawbar.html'));
  drawBar.once('ready-to-show', () => { drawBar.showInactive(); drawBar.webContents.send('draw-config', { ...S().draw, mode: drawMode }); });
  drawBar.on('closed', () => { drawBar = null; });
}
function closeDraw() { if (draw && !draw.isDestroyed()) draw.close(); draw = null; drawMode = 'draw'; }

// ======================= step-by-step guide =======================
let guide = null;
function guideToggle() {
  if (guide) return guideStop();
  if (!input.available()) { toast('Click capture is not available on this PC.', 'error'); return; }
  const dir = path.join(ctx.app.getPath('userData'), 'guides', 'g' + Date.now());
  fs.mkdirSync(dir, { recursive: true });
  guide = { dir, steps: [], busy: false, started: Date.now() };
  guide.unsub = input.subscribe(async (e) => {
    if (!guide || e.type !== 'click' || e.button !== 1 || guide.busy) return;
    // ignore clicks on Reelix Pro's own windows
    const w = ctx.win(); if (w && w.isVisible() && !w.isMinimized()) { const b = w.getBounds(); if (e.x >= b.x && e.x < b.x + b.width && e.y >= b.y && e.y < b.y + b.height) return; }
    guide.busy = true;
    try {
      const all = screen.getAllDisplays();
      const d = screen.getDisplayNearestPoint({ x: e.x, y: e.y }), di = all.findIndex((x) => x.id === d.id);
      const phys = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : d.bounds;
      const pw = Math.round(d.size.width * d.scaleFactor), ph = Math.round(d.size.height * d.scaleFactor);
      const geo = { displayIndex: Math.max(0, di), physX: phys.x, physY: phys.y, physW: pw, physH: ph, relX: 0, relY: 0 };
      await sleep(S().guide.delay || 250);   // let the click take effect
      const n = guide.steps.length + 1, file = path.join(guide.dir, `step_${String(n).padStart(3, '0')}.png`);
      await engine.grabFrame(geo, file, S().video.engine);
      const fg = await winh.foreground();
      guide.steps.push({ n, file, x: (e.x - d.bounds.x) / d.bounds.width, y: (e.y - d.bounds.y) / d.bounds.height, text: fg.title ? `Click in "${fg.title}"` : 'Click here' });
      ctx.send('guide-state', { on: true, count: guide.steps.length });
    } catch (err) { toast(err.message, 'error'); }
    guide.busy = false;
  });
  ctx.send('guide-state', { on: true, count: 0 });
  ctx.notify('Step guide started', 'Every click is captured as a step. Press the guide hotkey again to finish.');
  const w = ctx.win(); if (w && w.isVisible()) w.minimize();
}
function guideStop() {
  if (!guide) return;
  guide.unsub && guide.unsub();
  const g = guide; guide = null;
  ctx.send('guide-state', { on: false, count: g.steps.length, steps: g.steps, dir: g.dir });
  const w = ctx.win(); if (w) { w.show(); w.focus(); }
}
// export the edited guide (HTML built by the renderer) as PDF + HTML
async function guideExport(html, title, wantPdf) {
  const base = engine.uniquePath(ctx.outDir('image'), (title || 'Guide').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80), wantPdf ? 'pdf' : 'html');
  if (!wantPdf) { fs.writeFileSync(base, html, 'utf8'); return base; }
  const tmp = path.join(os.tmpdir(), `reelix_guide_${Date.now()}.html`);
  fs.writeFileSync(tmp, html, 'utf8');
  const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true, javascript: false } });
  try {
    await w.loadFile(tmp);
    const pdf = await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { marginType: 'default' } });
    fs.writeFileSync(base, pdf); return base;
  } finally { w.destroy(); fs.rm(tmp, { force: true }, () => {}); }
}

// ======================= repeating screenshots =======================
let rep = null;
function repeatToggle() {
  if (rep) { clearInterval(rep.t); const n = rep.n; rep = null; ctx.send('repeat-state', { on: false, count: n }); ctx.notify('Repeat screenshots stopped', `${n} screenshots taken`); return; }
  const r = S().repeat, sec = Math.max(1, r.seconds || 5);
  rep = { n: 0 };
  const shot = async () => {
    if (!rep) return;
    try { await ctx.doScreenshot(); rep.n++; ctx.send('repeat-state', { on: true, count: rep.n }); } catch (_) {}
    if (rep && r.count > 0 && rep.n >= r.count) repeatToggle();
  };
  rep.t = setInterval(shot, sec * 1000); shot();
  ctx.notify('Repeat screenshots', `One screenshot every ${sec} s${r.count ? `, ${r.count} in total` : ''}. Press the hotkey again to stop.`);
}

// ======================= hide private info (OCR + patterns) =======================
function luhn(d) { let s = 0, alt = false; for (let i = d.length - 1; i >= 0; i--) { let n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } s += n; alt = !alt; } return s % 10 === 0; }
function findPrivate(words, o) {
  const lines = new Map();
  for (const w of words) { if (!lines.has(w.l)) lines.set(w.l, []); lines.get(w.l).push(w); }
  const rects = [];
  const pats = [];
  if (o.emails) pats.push({ re: /[\w.+-]+@[\w-]+(\.[\w-]+)+/g });
  if (o.cards) pats.push({ re: /\b(?:\d[ -]?){12,18}\d\b/g, ok: (m) => luhn(m.replace(/\D/g, '')) });
  if (o.ibans) pats.push({ re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g });
  if (o.phones) pats.push({ re: /(?:\+|00)?\d[\d ().-]{6,}\d/g, ok: (m) => { const n = m.replace(/\D/g, '').length; return n >= 7 && n <= 15 && !/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(m.trim()); } });
  if (o.ips) pats.push({ re: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g });
  if (o.urls) pats.push({ re: /\b(?:https?:\/\/|www\.)\S+/gi });
  for (const ws of lines.values()) {
    let text = '', spans = [];
    ws.sort((a, b) => a.x - b.x).forEach((w) => { if (text) text += ' '; spans.push({ a: text.length, b: text.length + w.t.length, w }); text += w.t; });
    for (const p of pats) {
      for (const m of text.matchAll(p.re)) {
        if (p.ok && !p.ok(m[0])) continue;
        const a = m.index, b = m.index + m[0].length;
        const hit = spans.filter((s) => s.b > a && s.a < b).map((s) => s.w);
        if (!hit.length) continue;
        const x0 = Math.min(...hit.map((w) => w.x)), y0 = Math.min(...hit.map((w) => w.y));
        const x1 = Math.max(...hit.map((w) => w.x + w.w)), y1 = Math.max(...hit.map((w) => w.y + w.h));
        rects.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      }
    }
  }
  return rects;
}
async function redact(file, inPlace) {
  const o = S().redact;
  const words = await winh.ocrBoxes(file);
  const rects = findPrivate(words, o);
  if (!rects.length) return { file, count: 0 };
  const ext = path.extname(file).slice(1).toLowerCase() || 'png';
  const out = inPlace ? path.join(os.tmpdir(), `reelix_red_${Date.now()}.${ext}`) : engine.uniquePath(path.dirname(file), path.basename(file, path.extname(file)) + '_private', ext);
  const parts = [`[0:v]split=${rects.length + 1}[b0]${rects.map((_, i) => `[c${i}]`).join('')}`];
  let last = 'b0';
  rects.forEach((r0, i) => {
    const pad = Math.round(r0.h * 0.25);
    const r = { x: Math.max(0, r0.x - pad), y: Math.max(0, r0.y - pad), w: r0.w + pad * 2, h: r0.h + pad * 2 };
    const fx = o.style === 'box' ? `drawbox=x=0:y=0:w=iw:h=ih:color=0x0b1f40:t=fill` : o.style === 'pixel' ? `scale=max(2\\,iw/12):max(2\\,ih/12):flags=neighbor,scale=${r.w}:${r.h}:flags=neighbor` : `boxblur=${Math.max(4, Math.round(r.h / 3))}:3`;
    parts.push(`[c${i}]crop=min(${r.w}\\,iw-${r.x}):min(${r.h}\\,ih-${r.y}):${r.x}:${r.y},${fx}[r${i}]`, `[${last}][r${i}]overlay=${r.x}:${r.y}[o${i}]`);
    last = `o${i}`;
  });
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-filter_complex', parts.join(';'), '-map', `[${last}]`, '-frames:v', '1'];
  if (/jpe?g/.test(ext)) args.push('-q:v', '2');
  args.push('-update', '1', out);
  const r = await engine.run(args);
  if (r.code !== 0) throw new Error('Hiding private info failed: ' + r.err.slice(-300));
  if (inPlace) { fs.copyFileSync(out, file); fs.rm(out, { force: true }, () => {}); return { file, count: rects.length }; }
  return { file: out, count: rects.length };
}

// ======================= automatic subtitles (offline speech recognition) =======================
const SPEECH_BIN = 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.6/whisper-bin-x64.zip';
const SPEECH_MODELS = {
  base: { url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin', mb: 148, label: 'Fast (148 MB download)' },
  small: { url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin', mb: 488, label: 'Accurate (488 MB download)' },
};
const speechDir = () => path.join(ctx.app.getPath('userData'), 'speech');
function findExe(dir) {
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop(); let list = []; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { continue; }
    for (const e of list) { const p = path.join(d, e.name); if (e.isDirectory()) stack.push(p); else if (/^(whisper-cli|main)\.exe$/i.test(e.name)) return p; }
  }
  return null;
}
async function download(url, dest, onP) {
  const res = await net.fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const total = +res.headers.get('content-length') || 0;
  const tmp = dest + '.part', out = fs.createWriteStream(tmp);
  const reader = res.body.getReader(); let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; got += value.length; if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r)); if (total && onP) onP(got / total); }
  await new Promise((r) => out.end(r)); fs.renameSync(tmp, dest);
}
async function ensureSpeech(model, onP) {
  const dir = speechDir(); fs.mkdirSync(dir, { recursive: true });
  let exe = findExe(path.join(dir, 'bin'));
  if (!exe) {
    const zip = path.join(dir, 'bin.zip');
    await download(SPEECH_BIN, zip, (p) => onP('Downloading the speech engine', p * 0.15));
    await new Promise((res, rej) => {
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${path.join(dir, 'bin').replace(/'/g, "''")}' -Force`], { windowsHide: true });
      p.on('close', (c) => (c === 0 ? res() : rej(new Error('Could not unpack the speech engine.'))));
    });
    fs.rm(zip, { force: true }, () => {});
    exe = findExe(path.join(dir, 'bin'));
    if (!exe) throw new Error('The speech engine could not be installed.');
  }
  const M = SPEECH_MODELS[model] || SPEECH_MODELS.base;
  const mfile = path.join(dir, path.basename(M.url));
  if (!fs.existsSync(mfile)) await download(M.url, mfile, (p) => onP('Downloading the speech model', 0.15 + p * 0.35));
  return { exe, model: mfile };
}
async function subtitles(file, opts) {
  const o = { ...S().subtitles, ...(opts || {}) };
  const id = 'subs_' + Date.now();
  const P = (label, p) => progress(id, label, p);
  try {
    const tools = await ensureSpeech(o.model, P);
    P('Preparing the audio', 0.52);
    const wav = path.join(os.tmpdir(), `reelix_subs_${Date.now()}.wav`);
    let r = await engine.run(['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
    if (r.code !== 0) throw new Error('This video has no sound to make subtitles from.');
    const info = await engine.probe(file);
    const base = wav.replace(/\.wav$/, '');
    P('Writing subtitles', 0.55);
    await new Promise((res, rej) => {
      const args = ['-m', tools.model, '-f', wav, '-osrt', '-of', base, '-l', o.lang || 'auto', '-t', String(Math.max(2, Math.min(16, os.cpus().length - 1))), '-pp'];
      const p = spawn(tools.exe, args, { windowsHide: true, cwd: path.dirname(tools.exe) });
      let err = '';
      const onData = (d) => { const s = d.toString(); err = (err + s).slice(-3000); const m = s.match(/progress\s*=\s*(\d+)%/); if (m) P('Writing subtitles', 0.55 + (+m[1] / 100) * 0.35); };
      p.stdout.on('data', onData); p.stderr.on('data', onData);
      p.on('error', (e) => rej(e));
      p.on('close', (c) => (c === 0 ? res() : rej(new Error('Subtitles failed: ' + err.split('\n').slice(-3).join(' ')))));
    });
    fs.rm(wav, { force: true }, () => {});
    const srtTmp = base + '.srt';
    if (!fs.existsSync(srtTmp)) throw new Error('No speech was found in this video.');
    const stem = path.join(path.dirname(file), path.basename(file, path.extname(file)));
    const srt = engine.uniquePath(path.dirname(file), path.basename(stem), 'srt');
    fs.copyFileSync(srtTmp, srt); fs.rm(srtTmp, { force: true }, () => {});
    P('Adding subtitles to the video', 0.92);
    const out = engine.uniquePath(path.dirname(file), path.basename(stem) + '_subtitled', 'mp4');
    if (o.burn === true || o.burn === 'true') {
      const style = "FontName=Segoe UI,FontSize=22,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00402010,BorderStyle=1,Outline=2,Shadow=1,MarginV=28";
      r = await engine.runProgress(['-hide_banner', '-loglevel', 'error', '-stats', '-y', '-i', file, '-vf', `subtitles='${engine.escPath(srt)}':force_style='${style}'`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-c:a', 'copy', '-movflags', '+faststart', out],
        info.duration, (p) => P('Adding subtitles to the video', 0.92 + p * 0.08));
    } else {
      r = await engine.run(['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-i', srt, '-map', '0', '-map', '1', '-c', 'copy', '-c:s', 'mov_text', '-metadata:s:s:0', `language=${o.lang && o.lang !== 'auto' ? o.lang : 'und'}`, '-movflags', '+faststart', out]);
    }
    if (r.code !== 0) throw new Error('Could not add the subtitles: ' + r.err.slice(-300));
    progress(id, 'Subtitles ready', 1, true);
    ctx.captured('video', out);
    return { file: out, srt };
  } catch (e) { progress(id, e.message, 1, true, { error: true }); throw e; }
}

// ======================= bleep bad words (word timing from the offline speech engine) =======================
const BAD = ['fuck', 'fucking', 'fucked', 'fucker', 'motherfucker', 'shit', 'shitty', 'bullshit', 'bitch', 'bitches', 'cunt', 'asshole', 'dick', 'dickhead', 'bastard', 'twat', 'wanker', 'prick', 'slut', 'whore', 'piss', 'pissed', 'cock', 'pussy', 'nigga', 'nigger', 'faggot', 'retard',
  'fanden', 'satan', 'lort', 'pis', 'kraftedeme', 'røvhul', 'kælling', 'luder', 'pik', 'fisse', 'scheiße', 'scheisse', 'arschloch', 'ficken', 'fick', 'fotze', 'hurensohn', 'wichser', 'schlampe',
  'mierda', 'puta', 'puto', 'joder', 'cabrón', 'cabron', 'coño', 'gilipollas', 'pendejo', 'merde', 'putain', 'connard', 'connasse', 'salope', 'enculé', 'encule', 'bordel'];
function parseSrt(t) {
  const ts = (x) => { const m = x.match(/(\d+):(\d+):(\d+)[,.](\d+)/); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000 : 0; };
  return String(t).replace(/\r/g, '').split(/\n\n+/).map((b) => { const l = b.split('\n'); const i = l.findIndex((x) => x.includes('-->')); if (i < 0) return null; const [a, z] = l[i].split('-->'); return { a: ts(a), b: ts(z), text: l.slice(i + 1).join(' ').trim() }; }).filter(Boolean);
}
async function bleep(file, opts) {
  const o = { ...S().subtitles, ...(opts || {}) }, id = 'bleep_' + Date.now(), P = (label, p) => progress(id, label, p);
  try {
    const tools = await ensureSpeech(o.model, P);
    P('Listening for bad words', 0.52);
    const wav = path.join(os.tmpdir(), `reelix_bleep_${Date.now()}.wav`), base = wav.replace(/\.wav$/, '');
    let r = await engine.run(['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
    if (r.code !== 0) throw new Error('This video has no sound.');
    await new Promise((res, rej) => {
      const p = spawn(tools.exe, ['-m', tools.model, '-f', wav, '-osrt', '-of', base, '-l', o.lang || 'auto', '-ml', '1', '-sow', '-t', String(Math.max(2, Math.min(16, os.cpus().length - 1))), '-pp'], { windowsHide: true, cwd: path.dirname(tools.exe) });
      const on = (d) => { const m = d.toString().match(/progress\s*=\s*(\d+)%/); if (m) P('Listening for bad words', 0.52 + (+m[1] / 100) * 0.35); };
      p.stdout.on('data', on); p.stderr.on('data', on); p.on('error', rej); p.on('close', (c) => (c === 0 ? res() : rej(new Error('The speech engine stopped.'))));
    });
    fs.rm(wav, { force: true }, () => {});
    const words = fs.existsSync(base + '.srt') ? parseSrt(fs.readFileSync(base + '.srt', 'utf8')) : []; fs.rm(base + '.srt', { force: true }, () => {});
    const extra = String(o.bleepWords || '').toLowerCase().split(/[,\n]/).map((w) => w.trim()).filter(Boolean);
    const list = new Set([...BAD, ...extra]);
    const hits = words.filter((w) => { const t = w.text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, ''); return t && [...list].some((b) => t === b || (b.length >= 4 && t.startsWith(b))); })
      .map((w) => [Math.max(0, w.a - 0.06), w.b + 0.06]).slice(0, 300);
    if (!hits.length) { progress(id, 'No bad words found', 1, true); return { none: true }; }
    const info = await engine.probe(file), cond = hits.map(([a, b]) => `between(t,${a.toFixed(2)},${b.toFixed(2)})`).join('+');
    const script = path.join(os.tmpdir(), `reelix_bleep_${Date.now()}.txt`);
    fs.writeFileSync(script, `[0:a]volume=0:enable='${cond}'[m];sine=f=1000:sample_rate=48000:d=${Math.ceil(info.duration + 1)},volume='0.28*(${cond})':eval=frame[bp];[m][bp]amix=inputs=2:normalize=0:duration=first[a]`);
    const out = engine.uniquePath(path.dirname(file), path.basename(file, path.extname(file)) + '_bleeped', 'mp4');
    P('Adding the bleeps', 0.9);
    r = await engine.run(['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-filter_complex_script', script, '-map', '0:v?', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out]);
    fs.rm(script, { force: true }, () => {});
    if (r.code !== 0) throw new Error('Bleeping failed: ' + r.err.slice(-300));
    progress(id, `${hits.length} word${hits.length > 1 ? 's' : ''} bleeped`, 1, true);
    ctx.captured('video', out);
    return { file: out, count: hits.length };
  } catch (e) { progress(id, e.message, 1, true, { error: true }); throw e; }
}

// ======================= translate subtitles (on this PC, M2M100 through Transformers.js) =======================
let trWin = null, trJobs = new Map();
function translator() {
  if (trWin && !trWin.isDestroyed()) return trWin;
  const { BrowserWindow } = require('electron');
  trWin = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: false } });
  trWin.loadURL('reelix-asset://tf/translator.html');
  trWin.on('closed', () => { trWin = null; for (const j of trJobs.values()) j.rej(new Error('The translator stopped.')); trJobs.clear(); });
  return trWin;
}
async function translateSubs(file, src, tgt) {
  const id = 'tr_' + Date.now(), P = (label, p) => progress(id, label, p);
  try {
    const stem = path.join(path.dirname(file), path.basename(file, path.extname(file)).replace(/_subtitled$/, ''));
    let srt = /\.srt$/i.test(file) ? file : fs.existsSync(stem + '.srt') ? stem + '.srt' : null;
    if (!srt) { P('Making subtitles first', 0.02); const r = await subtitles(file, { burn: false, lang: src && src !== 'auto' ? src : 'auto' }); srt = r.srt; }
    const entries = String(fs.readFileSync(srt, 'utf8')).replace(/\r/g, '').split(/\n\n+/).map((b) => b.split('\n')).filter((l) => l.some((x) => x.includes('-->')));
    const texts = entries.map((l) => l.slice(l.findIndex((x) => x.includes('-->')) + 1).join(' ').trim());
    P('Preparing the translator (downloaded once, about 500 MB)', 0.05);
    const w = translator();
    await new Promise((res) => (w.webContents.isLoading() ? w.webContents.once('did-finish-load', res) : res()));
    const out = await new Promise((res, rej) => { trJobs.set(id, { res, rej, P }); w.webContents.send('tr-job', { id, lines: texts, src: src && src !== 'auto' ? src : 'en', tgt }); });
    const txt = entries.map((l, i) => { const k = l.findIndex((x) => x.includes('-->')); return [...l.slice(0, k + 1), out[i] || texts[i]].join('\n'); }).join('\n\n') + '\n';
    const outSrt = engine.uniquePath(path.dirname(file), path.basename(stem) + '_' + tgt, 'srt'); fs.writeFileSync(outSrt, txt, 'utf8');
    let video = null;
    if (!/\.srt$/i.test(file)) {
      const src2 = fs.existsSync(file) ? file : null;
      if (src2) {
        video = engine.uniquePath(path.dirname(file), path.basename(stem) + '_' + tgt, 'mp4');
        const r = await engine.run(['-hide_banner', '-loglevel', 'error', '-y', '-i', src2, '-i', outSrt, '-map', '0:v?', '-map', '0:a?', '-map', '1', '-c', 'copy', '-c:s', 'mov_text', '-metadata:s:s:0', `language=${tgt}`, '-movflags', '+faststart', video]);
        if (r.code !== 0) video = null; else ctx.captured('video', video);
      }
    }
    progress(id, 'Translated subtitles ready', 1, true);
    return { srt: outSrt, file: video };
  } catch (e) { progress(id, e.message, 1, true, { error: true }); throw e; }
}

// ======================= YouTube upload =======================
// youtube = manage the channel's live broadcasts (end them together with Reelix); upload = video uploads
const YT_SCOPE = 'https://www.googleapis.com/auth/youtube https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly';
const b64url = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function ytTok() { try { return JSON.parse(S().youtube.token || 'null'); } catch (_) { return null; } }
function ytSave(t) { S().youtube.token = t ? JSON.stringify(t) : ''; ctx.saveSettings(); }
async function ytConnect() {
  const y = S().youtube;
  if (!y.clientId || !y.clientSecret) throw new Error('Enter your Google OAuth client ID and secret first (Settings → YouTube).');
  const verifier = b64url(crypto.randomBytes(48)), challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));
  const { code, redirect } = await new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/cb') { res.writeHead(404); res.end(); return; }
      const ok = u.searchParams.get('state') === state && u.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<html><body style="font-family:Segoe UI;background:#061633;color:#e3f0ff;display:grid;place-items:center;height:100vh"><h2>${ok ? 'Reelix Pro is connected to YouTube. You can close this tab.' : 'Connection cancelled.'}</h2></body></html>`);
      clearTimeout(to); srv.close();
      ok ? resolve({ code: u.searchParams.get('code'), redirect: `http://127.0.0.1:${srv.address().port}/cb` }) : reject(new Error('YouTube sign-in was cancelled.'));
    });
    const to = setTimeout(() => { srv.close(); reject(new Error('YouTube sign-in timed out.')); }, 5 * 60000);
    srv.listen(0, '127.0.0.1', () => {
      const redirectUri = `http://127.0.0.1:${srv.address().port}/cb`;
      const q = new URLSearchParams({ client_id: y.clientId, redirect_uri: redirectUri, response_type: 'code', scope: YT_SCOPE, access_type: 'offline', prompt: 'consent', state, code_challenge: challenge, code_challenge_method: 'S256' });
      shell.openExternal('https://accounts.google.com/o/oauth2/v2/auth?' + q);
    });
  });
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: y.clientId, client_secret: y.clientSecret, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier }) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error_description || j.error || 'YouTube sign-in failed.');
  ytSave({ refresh: j.refresh_token, access: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 });
  const ch = await ytApi('GET', 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true');
  S().youtube.channel = (ch.items && ch.items[0] && ch.items[0].snippet.title) || 'YouTube'; ctx.saveSettings();
  return { channel: S().youtube.channel };
}
async function ytAccess() {
  const t = ytTok(); if (!t || !t.refresh) throw new Error('Connect your YouTube channel first (Settings → YouTube).');
  if (t.access && t.exp > Date.now()) return t.access;
  const y = S().youtube;
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: y.clientId, client_secret: y.clientSecret, refresh_token: t.refresh, grant_type: 'refresh_token' }) });
  const j = await r.json(); if (!r.ok) { if (j.error === 'invalid_grant') ytSave(null); throw new Error('YouTube connection expired. Connect again in Settings → YouTube.'); }
  t.access = j.access_token; t.exp = Date.now() + (j.expires_in - 60) * 1000; ytSave(t); return t.access;
}
async function ytApi(method, url, body) {
  const r = await fetch(url, { method, headers: { Authorization: 'Bearer ' + (await ytAccess()), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error((j.error && j.error.message) || `YouTube error ${r.status}`); return j;
}
// End the YouTube broadcast that this stream key feeds, right after the stream is ended in Reelix.
async function ytEndBroadcast() {
  const y = S().youtube, dest = ((S().live || {}).dest || {}).youtube || {};
  if (y.endLive === false || !dest.enabled) return { skipped: true };
  if (!ytTok()) return { error: 'not-connected' };
  const API = 'https://www.googleapis.com/youtube/v3', key = String(dest.key || '').trim();
  const scopeErr = (e) => /insufficient|scope|forbidden/i.test(e.message || '');
  try {
    let streamId = '';
    try {
      const st = await ytApi('GET', `${API}/liveStreams?part=id,cdn&mine=true&maxResults=50`);
      const m = (st.items || []).find((x) => x.cdn && x.cdn.ingestionInfo && x.cdn.ingestionInfo.streamName === key); if (m) streamId = m.id;
    } catch (e) { if (scopeErr(e)) return { error: 'scope' }; }
    const b = await ytApi('GET', `${API}/liveBroadcasts?part=id,status,contentDetails&broadcastStatus=active&broadcastType=all&maxResults=50`);
    const list = b.items || [];
    const mine = streamId ? list.filter((x) => x.contentDetails && x.contentDetails.boundStreamId === streamId) : [];
    const targets = mine.length ? mine : list.length === 1 ? list : [];   // never end someone else's broadcast by guessing
    let ended = 0;
    for (const t of targets) {
      if (!t.status || !['live', 'liveStarting', 'testing'].includes(t.status.lifeCycleStatus)) continue;
      await ytApi('POST', `${API}/liveBroadcasts/transition?broadcastStatus=complete&id=${encodeURIComponent(t.id)}&part=status`); ended++;
    }
    return { ended };
  } catch (e) { return { error: scopeErr(e) ? 'scope' : e.message }; }
}
async function ytUpload(file, meta) {
  const id = 'yt_' + Date.now(), size = fs.statSync(file).size;
  // markers set while recording become YouTube chapters (YouTube needs 0:00 first, at least 3, each 10 s or longer)
  if (S().youtube.chapters !== false && !/\n0:00 /.test('\n' + (meta.description || ''))) {
    try {
      const info = await require('./engine').probe(file), pts = [0, ...(info.chapters || [])].filter((t, i, a) => i === 0 || t - a[i - 1] >= 10);
      if (pts.length >= 3 && info.duration - pts[pts.length - 1] >= 10) {
        const ts = (t) => { const s = Math.floor(t), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
        meta = { ...meta, description: ((meta.description || '') + '\n\n' + pts.map((t, i) => `${ts(t)} ${i === 0 ? 'Start' : 'Part ' + (i + 1)}`).join('\n')).trim() };
      }
    } catch (_) {}
  }
  try {
    progress(id, 'Uploading to YouTube', 0);
    const token = await ytAccess();
    const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/*' },
      body: JSON.stringify({ snippet: { title: (meta.title || path.basename(file, path.extname(file))).slice(0, 100), description: meta.description || '', tags: meta.tags || [], categoryId: meta.category || '20' },
        status: { privacyStatus: meta.privacy || S().youtube.privacy || 'unlisted', selfDeclaredMadeForKids: false } }) });
    if (!init.ok) { const j = await init.json().catch(() => ({})); throw new Error((j.error && j.error.message) || `YouTube error ${init.status}`); }
    const loc = init.headers.get('location');
    const CH = 16 * 1024 * 1024, fd = fs.openSync(file, 'r'); let sent = 0, result = null;
    try {
      while (sent < size) {
        const n = Math.min(CH, size - sent), buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, sent);
        let tries = 0, r;
        for (;;) {
          try { r = await fetch(loc, { method: 'PUT', headers: { Authorization: 'Bearer ' + (await ytAccess()), 'Content-Range': `bytes ${sent}-${sent + n - 1}/${size}` }, body: buf }); break; }
          catch (e) { if (++tries > 4) throw e; await sleep(2000 * tries); }
        }
        if (r.status === 308) { const rg = r.headers.get('range'); sent = rg ? +rg.split('-')[1] + 1 : sent + n; }
        else if (r.ok) { result = await r.json(); sent = size; }
        else { const j = await r.json().catch(() => ({})); throw new Error((j.error && j.error.message) || `Upload failed (${r.status})`); }
        progress(id, 'Uploading to YouTube', sent / size);
      }
    } finally { fs.closeSync(fd); }
    if (meta.thumb && /^data:image\/(jpeg|png);base64,/.test(meta.thumb)) {   // custom thumbnail (verified channels only)
      try {
        const buf = Buffer.from(meta.thumb.split(',')[1], 'base64');
        const t = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(result.id)}&uploadType=media`, { method: 'POST', headers: { Authorization: 'Bearer ' + (await ytAccess()), 'Content-Type': 'image/jpeg' }, body: buf });
        if (!t.ok) { const j = await t.json().catch(() => ({})); toast('Video uploaded, but YouTube refused the thumbnail: ' + ((j.error && j.error.message) || t.status), 'info'); }
      } catch (e) { toast('Video uploaded, but the thumbnail could not be set: ' + e.message, 'info'); }
    }
    const link = `https://youtu.be/${result.id}`;
    clipboard.writeText(link);
    progress(id, 'Uploaded to YouTube - link copied', 1, true, { link });
    return { id: result.id, link };
  } catch (e) { progress(id, e.message, 1, true, { error: true }); throw e; }
}

// ======================= init / IPC =======================
function init(c) {
  ctx = c;
  ipcMain.handle('markers-get', (_e, f) => markersFor(f));
  ipcMain.handle('probe', (_e, f) => engine.probe(f));
  ipcMain.handle('export-presets', () => Object.entries(engine.EXPORT_PRESETS).map(([id, p]) => ({ id, label: p.label })));
  ipcMain.handle('export-preset', async (_e, f, id) => {
    const tid = 'exp_' + Date.now(), lbl = 'Exporting: ' + engine.EXPORT_PRESETS[id].label;
    try { progress(tid, lbl, 0); const out = await engine.exportPreset(f, id, (p) => progress(tid, lbl, p)); progress(tid, 'Export ready', 1, true); ctx.captured('video', out); return { file: out }; }
    catch (e) { progress(tid, e.message, 1, true, { error: true }); return { error: e.message }; }
  });
  ipcMain.handle('edit-render', async (_e, spec) => {
    const tid = 'edit_' + Date.now();
    try { progress(tid, 'Exporting your edit', 0); const out = await engine.renderEdit(spec, ctx.outDir('video'), (p) => progress(tid, 'Exporting your edit', p)); progress(tid, 'Edit saved', 1, true); ctx.captured('video', out); return { file: out }; }
    catch (e) { progress(tid, e.message, 1, true, { error: true }); return { error: e.message }; }
  });
  ipcMain.handle('pick-videos', async () => { const r = await dialog.showOpenDialog(ctx.win(), { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Video', extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi'] }] }); return r.canceled ? [] : r.filePaths; });
  ipcMain.handle('subtitles', async (_e, f, o) => { try { return await subtitles(f, o); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('bleep', async (_e, f, o) => { try { return await bleep(f, o); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('translate-subs', async (_e, f, src, tgt) => { try { return await translateSubs(f, String(src || 'en'), String(tgt || 'en')); } catch (e) { return { error: e.message }; } });
  // the translator's model files, kept in the app's data folder after the first download
  const trCache = () => path.join(ctx.app.getPath('userData'), 'translator');
  const trName = (u) => require('crypto').createHash('sha1').update(String(u)).digest('hex');
  ipcMain.handle('tr-cache-get', (_e, u) => (fs.existsSync(path.join(trCache(), trName(u))) ? 'reelix-asset://trc/' + trName(u) : null));
  ipcMain.handle('tr-cache-chunk', (_e, u, chunk, first, last) => {
    fs.mkdirSync(trCache(), { recursive: true }); const f = path.join(trCache(), trName(u) + '.part');
    if (first) fs.writeFileSync(f, Buffer.alloc(0));
    if (chunk) fs.appendFileSync(f, Buffer.from(chunk));
    if (last) fs.renameSync(f, path.join(trCache(), trName(u)));
    return true;
  });
  ipcMain.on('tr-progress', (_e, d) => { const j = d && trJobs.get(d.id); if (j && d.p != null) j.P(d.label || 'Translating', 0.1 + d.p * 0.85); });
  ipcMain.on('tr-done', (_e, d) => { const j = d && trJobs.get(d.id); if (!j) return; trJobs.delete(d.id); if (d.error) j.rej(new Error('Translation failed: ' + d.error)); else j.res(d.out || []); });
  ipcMain.handle('speech-models', () => Object.entries(SPEECH_MODELS).map(([id, m]) => ({ id, label: m.label, installed: fs.existsSync(path.join(speechDir(), path.basename(m.url))) })));
  ipcMain.handle('redact', async (_e, f) => { try { return await redact(f, false); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('yt-connect', async () => { try { return await ytConnect(); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('yt-disconnect', () => { ytSave(null); S().youtube.channel = ''; ctx.saveSettings(); return true; });
  ipcMain.handle('yt-end-live', () => ytEndBroadcast());
  ipcMain.handle('yt-upload', async (_e, f, meta) => { try { return await ytUpload(f, meta || {}); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('apps-list', () => winh.apps());
  ipcMain.handle('guide-toggle', () => { guideToggle(); return !!guide; });
  ipcMain.handle('guide-export', async (_e, html, title, pdf) => { try { const f = await guideExport(html, title, pdf); shell.showItemInFolder(f); return { file: f }; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('repeat-toggle', () => { repeatToggle(); return !!rep; });
  ipcMain.handle('draw-toggle', () => { drawToggle(); return !!draw; });
  ipcMain.on('draw-cmd', (_e, cmd) => {
    if (cmd && cmd.type === 'close') return closeDraw();
    if (cmd && cmd.type === 'done') return setDrawMode('view');
    if (cmd && cmd.type === 'resume') return setDrawMode('draw');
    if (cmd && cmd.type === 'save') {   // a screenshot of the screen with the drawings on it (the toolbar is never in it)
      return ctx.doScreenshot().then((f) => { if (drawBar && !drawBar.isDestroyed()) drawBar.webContents.send('draw-config', { ...S().draw, mode: drawMode, saved: !!f, then: cmd.then || '' }); if (f && cmd.then === 'close') closeDraw(); }).catch(() => {});
    }
    if (cmd && cmd.type === 'count') { if (drawBar && !drawBar.isDestroyed()) drawBar.webContents.send('draw-config', { ...S().draw, mode: drawMode, count: cmd.n }); return; }
    if (cmd && cmd.type === 'config') { Object.assign(S().draw, cmd.cfg); ctx.saveSettings(); }
    if (draw && !draw.isDestroyed()) draw.webContents.send('draw-config', { ...S().draw, mode: drawMode, cmd });
    if (drawBar && !drawBar.isDestroyed() && cmd && cmd.type === 'config') drawBar.webContents.send('draw-config', { ...S().draw, mode: drawMode });
  });
  ctx.app.on('before-quit', () => { if (guide) guide.unsub && guide.unsub(); if (rep) clearInterval(rep.t); });
}
// auto "hide private info" right after a screenshot (if switched on)
async function afterScreenshot(file) {
  if (!S().redact.auto) return;
  try { const r = await redact(file, true); if (r.count) toast(`Hid ${r.count} private item${r.count > 1 ? 's' : ''} in the screenshot`, 'ok'); } catch (_) {}
}
module.exports = { ytApi, ytUpload, init, saveMarkers, drawToggle, guideToggle, repeatToggle, afterScreenshot, redact, ensureSpeech, parseSrt };
