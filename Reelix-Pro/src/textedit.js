// Spoken-word tools, all offline with the speech engine Reelix Pro already uses for subtitles:
//  - edit a video by editing its text (delete words → those parts are cut out)
//  - remove filler words ("um", "uh"…) and long pauses
//  - make recordings searchable by what was said and what was on screen, and jump to the moment
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

let ctx = null, engine = null, extras = null, winh = null;
const S = () => ctx.settings();
const progress = (id, label, p, done, extra) => ctx.send('task-progress', { id, label, p, done: !!done, ...(extra || {}) });
const DIR = () => path.join(ctx.app.getPath('userData'), 'transcripts');
const keyOf = (file) => { try { const st = fs.statSync(file); return crypto.createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}`).digest('hex'); } catch (_) { return null; } };
const cacheFile = (file) => { const k = keyOf(file); return k ? path.join(DIR(), k + '.json') : null; };
function readCache(file) { const c = cacheFile(file); try { return c ? JSON.parse(fs.readFileSync(c, 'utf8')) : null; } catch (_) { return null; } }
function writeCache(file, data) { const c = cacheFile(file); if (!c) return; fs.mkdirSync(DIR(), { recursive: true }); fs.writeFileSync(c, JSON.stringify({ file, ...data })); }

// the speech engine leaves out "um" and "uh" unless it is shown that they are wanted
const FILLER_PROMPT = 'Umm, uh, let me think, hmm... Okay, so, uh, here is what I am, like, thinking. Er, mm.';
const FILLERS = new Set(['um', 'umm', 'ummm', 'uh', 'uhh', 'uhm', 'uhhm', 'er', 'erm', 'ah', 'ahh', 'hmm', 'hm', 'hmmm', 'mm', 'mmm', 'eh', 'ehm', 'øh', 'øhm', 'øhh', 'äh', 'ähm', 'öh', 'öhm', 'euh', 'heu', 'eeh', 'mmh']);
const norm = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

/** Every spoken word with its start and end time, made once per file and kept. */
async function words(file, P) {
  const c = readCache(file);
  if (c && c.words) return c.words;
  const o = S().subtitles || {};
  const tools = await extras.ensureSpeech(o.model, P);
  P('Listening to the recording', 0.52);
  const wav = path.join(os.tmpdir(), `reelix_words_${Date.now()}.wav`), base = wav.replace(/\.wav$/, '');
  const r = await engine.run(['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
  if (r.code !== 0) throw new Error('This recording has no sound.');
  await new Promise((res, rej) => {
    const p = spawn(tools.exe, ['-m', tools.model, '-f', wav, '-osrt', '-of', base, '-l', o.lang || 'auto', '-ml', '1', '-sow', '--prompt', FILLER_PROMPT,
      '-t', String(Math.max(2, Math.min(16, os.cpus().length - 1))), '-pp'], { windowsHide: true, cwd: path.dirname(tools.exe) });
    const on = (d) => { const m = d.toString().match(/progress\s*=\s*(\d+)%/); if (m) P('Listening to the recording', 0.52 + (+m[1] / 100) * 0.4); };
    p.stdout.on('data', on); p.stderr.on('data', on); p.on('error', rej);
    p.on('close', (code) => (code === 0 ? res() : rej(new Error('The speech engine stopped.'))));
  });
  fs.rm(wav, { force: true }, () => {});
  const list = fs.existsSync(base + '.srt') ? extras.parseSrt(fs.readFileSync(base + '.srt', 'utf8')) : [];
  fs.rm(base + '.srt', { force: true }, () => {});
  const w = list.map((x) => ({ a: +x.a.toFixed(2), b: +x.b.toFixed(2), t: x.text.trim() })).filter((x) => x.t);
  writeCache(file, { ...(c || {}), words: w });
  return w;
}

/** A new video made of only the kept time ranges. */
async function cutKeep(file, keep, suffix, P) {
  const info = await engine.probe(file);
  const dur = info.duration || 0;
  const ranges = keep.map(([a, b]) => [Math.max(0, a), Math.min(dur || b, b)]).filter(([a, b]) => b - a > 0.04).sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const r of ranges) { const l = merged[merged.length - 1]; if (l && r[0] <= l[1] + 0.02) l[1] = Math.max(l[1], r[1]); else merged.push([...r]); }
  if (!merged.length) throw new Error('Nothing would be left of the video.');
  const cond = merged.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join('+');
  const script = path.join(os.tmpdir(), `reelix_cut_${Date.now()}.txt`);
  fs.writeFileSync(script, `[0:v]select='${cond}',setpts=N/FRAME_RATE/TB[v]` + (info.audio ? `;[0:a]aselect='${cond}',asetpts=N/SR/TB[a]` : ''));
  const out = engine.uniquePath(path.dirname(file), path.basename(file, path.extname(file)) + suffix, 'mp4');
  const kept = merged.reduce((s, [a, b]) => s + b - a, 0);
  const r = await engine.runProgress(['-hide_banner', '-loglevel', 'error', '-stats', '-y', '-i', file, '-filter_complex_script', script, '-map', '[v]', ...(info.audio ? ['-map', '[a]', '-c:a', 'aac', '-b:a', '192k'] : []),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], kept, (p) => P('Making the edited video', 0.05 + p * 0.95));
  fs.rm(script, { force: true }, () => {});
  if (r.code !== 0) throw new Error('Editing failed: ' + r.err.slice(-300));
  return { out, removed: Math.max(0, dur - kept) };
}

/** Keep ranges for a whole video minus the given cut ranges. */
function minus(dur, cuts) {
  const keep = []; let at = 0;
  for (const [a, b] of cuts.sort((x, y) => x[0] - y[0])) { if (a > at) keep.push([at, a]); at = Math.max(at, b); }
  if (at < dur) keep.push([at, dur]);
  return keep;
}

async function removeFillers(file, opts) {
  const id = 'fill_' + Date.now(), P = (l, p) => progress(id, l, p);
  try {
    const w = await words(file, P);
    const dur = (await engine.probe(file)).duration || (w.length ? w[w.length - 1].b : 0);
    const pause = Math.max(0.5, (opts && opts.pause) || 0.9), keepPause = 0.35;
    const cuts = [];
    w.forEach((x) => { if (FILLERS.has(norm(x.t))) cuts.push([Math.max(0, x.a - 0.03), x.b + 0.03]); });
    let fillers = cuts.length, pauses = 0;
    for (let i = 1; i < w.length; i++) {
      const gap = w[i].a - w[i - 1].b;
      if (gap > pause) { cuts.push([w[i - 1].b + keepPause / 2, w[i].a - keepPause / 2]); pauses++; }
    }
    if (!cuts.length) { progress(id, 'No filler words or long pauses found', 1, true); return { none: true }; }
    const r = await cutKeep(file, minus(dur, cuts), '_tidy', P);
    progress(id, `Removed ${fillers} filler word${fillers === 1 ? '' : 's'} and ${pauses} long pause${pauses === 1 ? '' : 's'}`, 1, true);
    ctx.captured('video', r.out);
    return { file: r.out, fillers, pauses, removed: r.removed };
  } catch (e) { progress(id, e.message, 1, true, { error: true }); return { error: e.message }; }
}

// ---------------- searchable recordings ----------------
async function screenText(file, P) {
  const c = readCache(file);
  if (c && c.screen) return c.screen;
  const info = await engine.probe(file);
  const dur = info.duration || 0, step = Math.max(6, Math.ceil(dur / 300));    // at most about 300 pictures per video
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reelix_ocr_'));
  const r = await engine.runProgress(['-hide_banner', '-loglevel', 'error', '-stats', '-y', '-i', file, '-vf', `fps=1/${step},scale='min(1920,iw)':-2`, '-q:v', '3', path.join(dir, 'f_%05d.jpg')],
    dur, (p) => P('Reading the text on screen', 0.05 + p * 0.25));
  const frames = r.code === 0 ? fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).sort() : [];
  const out = []; let prev = '';
  for (let i = 0; i < frames.length; i++) {
    P('Reading the text on screen', 0.3 + (i / Math.max(1, frames.length)) * 0.65);
    const t = await winh.ocr(path.join(dir, frames[i])).catch(() => '');
    const txt = String(t || '').replace(/\s+/g, ' ').trim().slice(0, 1500);
    if (txt && txt !== prev) out.push({ a: i * step, t: txt });
    prev = txt;
  }
  fs.rm(dir, { recursive: true, force: true }, () => {});
  writeCache(file, { ...(readCache(file) || {}), screen: out });
  return out;
}

/** Make one recording searchable: what was said (and, if wanted, what was on screen). */
async function index(file, opts) {
  const id = 'idx_' + Date.now(), P = (l, p) => progress(id, l, p);
  try {
    const w = await words(file, (l, p) => P(l, p * 0.6));
    let sc = [];
    if (!opts || opts.screen !== false) sc = await screenText(file, (l, p) => P(l, 0.6 + p * 0.4));
    ctx.historyText(file, (w.map((x) => x.t).join(' ') + ' ' + sc.map((x) => x.t).join(' ')).slice(0, 60000));
    progress(id, 'The recording is searchable now', 1, true);
    return { ok: true, words: w.length };
  } catch (e) { progress(id, e.message, 1, true, { error: true }); return { error: e.message }; }
}

/** Moments matching a search: each hit with its time, so the video can open right there. */
function find(query, limit = 60) {
  const q = norm(query) ? String(query).toLowerCase().trim() : '';
  if (q.length < 2) return [];
  const hits = [];
  let files = []; try { files = fs.readdirSync(DIR()).filter((f) => f.endsWith('.json')); } catch (_) { return []; }
  for (const f of files) {
    let d; try { d = JSON.parse(fs.readFileSync(path.join(DIR(), f), 'utf8')); } catch (_) { continue; }
    if (!d.file || !fs.existsSync(d.file)) continue;
    // spoken: look through a sliding window of words so phrases are found too
    const w = d.words || [];
    for (let i = 0; i < w.length; i++) {
      const first = w[i].t.trim().toLowerCase();
      const win = w.slice(i, i + 12).map((x) => x.t.trim()).join(' ').toLowerCase();
      const at = win.indexOf(q);
      if (at < 0 || at > first.length) continue;
      hits.push({ file: d.file, t: w[i].a, kind: 'said', text: w.slice(Math.max(0, i - 4), i + 12).map((x) => x.t.trim()).join(' ') });
      i += 10;
      if (hits.length >= limit) return hits;
    }
    for (const s of d.screen || []) {
      const at = s.t.toLowerCase().indexOf(q);
      if (at < 0) continue;
      hits.push({ file: d.file, t: s.a, kind: 'screen', text: s.t.slice(Math.max(0, at - 50), at + q.length + 70) });
      if (hits.length >= limit) return hits;
    }
  }
  return hits;
}

function init(c) {
  ctx = c; engine = c.engine; extras = c.extras; winh = c.winh;
  const { ipcMain } = c;
  ipcMain.handle('transcript-words', async (_e, file) => {
    const id = 'tw_' + Date.now();
    try { const w = await words(file, (l, p) => progress(id, l, p)); progress(id, 'Text ready', 1, true); return { words: w }; }
    catch (e) { progress(id, e.message, 1, true, { error: true }); return { error: e.message }; }
  });
  ipcMain.handle('transcript-cut', async (_e, file, keep) => {
    const id = 'tc_' + Date.now();
    try { const r = await cutKeep(file, keep, '_edited', (l, p) => progress(id, l, p)); progress(id, 'Edited video saved', 1, true); ctx.captured('video', r.out); return { file: r.out }; }
    catch (e) { progress(id, e.message, 1, true, { error: true }); return { error: e.message }; }
  });
  // live captions: one short piece of microphone sound (16 kHz mono) → text
  let capBusy = false;
  ipcMain.handle('caption-piece', async (_e, pcm, o) => {
    if (capBusy) return { text: '' };
    capBusy = true;
    const wav = path.join(os.tmpdir(), `reelix_cap_${process.pid}.wav`);
    try {
      const tools = await extras.ensureSpeech((S().subtitles || {}).model === 'small' ? 'base' : 'base', (l, p) => progress('capdl', l, p));
      const data = Buffer.from(pcm), h = Buffer.alloc(44);
      h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
      h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
      fs.writeFileSync(wav, Buffer.concat([h, data]));
      const lang = (S().subtitles || {}).lang || 'auto';
      const text = await new Promise((res) => {
        const p = spawn(tools.exe, ['-m', tools.model, '-f', wav, '-nt', '-np', '-l', lang, ...(o && o.translate ? ['-tr'] : []), '-t', String(Math.max(2, Math.min(8, os.cpus().length - 2)))], { windowsHide: true, cwd: path.dirname(tools.exe) });
        let out = ''; p.stdout.on('data', (d) => { out += d.toString(); });
        p.on('error', () => res('')); p.on('close', () => res(out));
        setTimeout(() => { try { p.kill(); } catch (_) {} }, 15000);
      });
      return { text: text.trim() };
    } catch (e) { return { text: '', error: e.message }; }
    finally { capBusy = false; fs.rm(wav, { force: true }, () => {}); }
  });
  ipcMain.handle('remove-fillers', (_e, file, o) => removeFillers(file, o));
  ipcMain.handle('index-recording', (_e, file, o) => index(file, o));
  ipcMain.handle('find-moments', (_e, q) => find(q));
  ipcMain.handle('is-indexed', (_e, file) => { const c = readCache(file); return !!(c && c.words); });
}

/** Called after each new recording when "make new recordings searchable" is on. */
function auto(file) {
  const h = S().history || {};
  if (!h.indexVideos || !/\.(mp4|mkv|mov|webm)$/i.test(file)) return;
  setTimeout(() => index(file, { screen: h.indexScreen !== false }).catch(() => {}), 1500);
}

module.exports = { init, auto, find, words };
