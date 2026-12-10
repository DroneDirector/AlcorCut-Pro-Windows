// Gallery tools that need the PC: hover previews of videos, the duplicate finder, shrinking and moving old
// captures, and batch convert / resize / ZIP export for a selection.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

let ctx = null;
const progress = (id, label, p, done, extra) => ctx.send('task-progress', { id, label, p, done: !!done, ...(extra || {}) });
const isVideo = (f) => /\.(mp4|mkv|mov|webm|avi|m4v)$/i.test(f);
const isImage = (f) => /\.(png|jpe?g|webp|bmp|gif|avif|tiff?)$/i.test(f);

// ---------------- hover previews: a strip of small frames per video, made once ----------------
const SPRITE_N = 12;
const making = new Map();
async function sprite(file) {
  const st = fs.statSync(file);
  const out = path.join(ctx.thumbsDir(), 'scrub_' + crypto.createHash('sha1').update(file + st.size + st.mtimeMs).digest('hex').slice(0, 20) + '.jpg');
  if (fs.existsSync(out)) return { file: out, n: SPRITE_N };
  if (making.has(out)) return making.get(out);
  const job = (async () => {
    const info = await ctx.engine.probe(file);
    const dur = Math.max(1, info.duration || 1), every = dur / SPRITE_N;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const r = await ctx.engine.run(['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vf', `fps=1/${every.toFixed(3)},scale=320:-2,tile=${SPRITE_N}x1`, '-frames:v', '1', '-q:v', '5', out]);
    return r.code === 0 && fs.existsSync(out) ? { file: out, n: SPRITE_N } : null;
  })();
  making.set(out, job);
  try { return await job; } finally { making.delete(out); }
}

// ---------------- duplicates: a 64-bit picture fingerprint (difference hash) per capture ----------------
async function dhash(file, at) {
  const args = ['-hide_banner', '-loglevel', 'error', ...(at ? ['-ss', String(at)] : []), '-i', file, '-frames:v', '1', '-vf', 'scale=9:8:flags=area,format=gray', '-f', 'rawvideo', '-'];
  const buf = await new Promise((res) => {
    const p = spawn(ctx.engine.FFMPEG, args, { windowsHide: true }); const parts = [];
    p.stdout.on('data', (d) => parts.push(d)); p.on('close', () => res(Buffer.concat(parts))); p.on('error', () => res(Buffer.alloc(0)));
  });
  if (buf.length < 72) return null;
  let h = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) h = (h << 1n) | (buf[y * 9 + x] > buf[y * 9 + x + 1] ? 1n : 0n);
  return h;
}
const bits = (v) => { let n = 0; while (v) { n += Number(v & 1n); v >>= 1n; } return n; };
async function duplicates(files) {
  const id = 'dup' + Date.now(), list = files.filter((f) => isVideo(f.file) || isImage(f.file)).slice(0, 4000);
  const items = [];
  for (let i = 0; i < list.length; i++) {
    if (i % 5 === 0) progress(id, 'Looking for duplicates', i / Math.max(1, list.length));
    const f = list[i];
    let dur = 0, h = null;
    if (isVideo(f.file)) { const info = await ctx.engine.probe(f.file).catch(() => ({})); dur = info.duration || 0; h = await dhash(f.file, Math.max(0, dur * 0.3)); }
    else h = await dhash(f.file);
    if (h !== null) items.push({ ...f, h, dur });
  }
  // group: same kind, nearly the same picture (and, for videos, the same length)
  const groups = [], used = new Set();
  for (let i = 0; i < items.length; i++) {
    if (used.has(i)) continue;
    const g = [items[i]];
    for (let j = i + 1; j < items.length; j++) {
      if (used.has(j)) continue;
      const a = items[i], b = items[j];
      if (isVideo(a.file) !== isVideo(b.file)) continue;
      if (isVideo(a.file) && Math.abs(a.dur - b.dur) > 1.5) continue;
      if (bits(a.h ^ b.h) <= (isVideo(a.file) ? 4 : 3)) { g.push(b); used.add(j); }
    }
    if (g.length > 1) groups.push(g.sort((x, y) => y.mtime - x.mtime).map(({ h, ...rest }) => rest));
  }
  progress(id, groups.length ? `${groups.length} group${groups.length === 1 ? '' : 's'} of duplicates found` : 'No duplicates found', 1, true);
  return groups;
}

// ---------------- shrink, move, convert, resize, zip ----------------
async function each(files, label, fn) {
  const id = 'b' + Date.now(), out = [], failed = [];
  for (let i = 0; i < files.length; i++) {
    progress(id, `${label} (${i + 1} of ${files.length})`, i / files.length);
    try { const r = await fn(files[i], (p) => progress(id, `${label} (${i + 1} of ${files.length})`, (i + p) / files.length)); if (r) out.push(r); } catch (e) { failed.push({ file: files[i], error: e.message }); }
  }
  progress(id, failed.length ? `${label}: ${out.length} done, ${failed.length} failed` : `${label}: done`, 1, true, failed.length ? { error: true } : null);
  return { out, failed };
}
const stem = (f) => path.basename(f, path.extname(f));

async function shrink(files) {
  return each(files.filter(isVideo), 'Shrinking videos', async (f, P) => {
    const info = await ctx.engine.probe(f);
    const tmp = path.join(path.dirname(f), `.${stem(f)}.shrinking.mp4`);
    const r = await ctx.engine.runProgress(['-hide_banner', '-loglevel', 'error', '-stats', '-y', '-i', f, '-map', '0:v:0', '-map', '0:a?', '-c:v', 'libx265', '-preset', 'medium', '-crf', '27', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', tmp], info.duration, P);
    if (r.code !== 0 || !fs.existsSync(tmp)) { fs.rm(tmp, { force: true }, () => {}); throw new Error('Could not shrink'); }
    const before = fs.statSync(f).size, after = fs.statSync(tmp).size;
    if (after >= before * 0.92) { fs.rmSync(tmp, { force: true }); return null; }          // not worth it: keep the original
    await require('electron').shell.trashItem(f).catch(() => fs.rmSync(f, { force: true }));
    const want = path.join(path.dirname(f), stem(f) + '.mp4');
    const out = fs.existsSync(want) ? ctx.engine.uniquePath(path.dirname(f), stem(f), 'mp4') : want;
    fs.renameSync(tmp, out);
    return { from: f, to: out, saved: before - after };
  });
}

async function move(files, dir) {
  fs.mkdirSync(dir, { recursive: true });
  return each(files, 'Moving captures', async (f) => {
    let to = path.join(dir, path.basename(f));
    if (fs.existsSync(to)) to = ctx.engine.uniquePath(dir, stem(f), path.extname(f).slice(1));
    try { fs.renameSync(f, to); } catch (_) { fs.copyFileSync(f, to); fs.rmSync(f, { force: true }); }   // another drive: copy, then remove
    return { from: f, to };
  });
}

const IMG_ARGS = { jpg: ['-q:v', '2'], png: [], webp: ['-c:v', 'libwebp', '-quality', '90'] };
async function convert(files, fmt) {
  return each(files, 'Converting', async (f, P) => {
    if (isImage(f) && IMG_ARGS[fmt]) {
      const out = ctx.engine.uniquePath(path.dirname(f), stem(f), fmt);
      const r = await ctx.engine.run(['-hide_banner', '-loglevel', 'error', '-y', '-i', f, ...(fmt === 'jpg' ? ['-vf', 'format=yuvj444p'] : []), ...IMG_ARGS[fmt], '-frames:v', '1', out]);
      if (r.code !== 0) throw new Error('Could not convert'); return { from: f, to: out };
    }
    if (isVideo(f) && fmt === 'mp4') {
      const info = await ctx.engine.probe(f), out = ctx.engine.uniquePath(path.dirname(f), stem(f), 'mp4');
      const r = await ctx.engine.runProgress(['-hide_banner', '-loglevel', 'error', '-stats', '-y', '-i', f, '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out], info.duration, P);
      if (r.code !== 0) throw new Error('Could not convert'); return { from: f, to: out };
    }
    if (isVideo(f) && fmt === 'gif') { const out = await ctx.engine.toGif(f); return { from: f, to: out && out.file ? out.file : out }; }
    return null;
  });
}

async function resize(files, o) {
  return each(files, 'Resizing', async (f, P) => {
    if (isImage(f)) {
      const vf = o.percent ? `scale=iw*${o.percent / 100}:-2:flags=lanczos` : `scale='min(${o.width},iw)':-2:flags=lanczos`;
      const ext = path.extname(f).slice(1).toLowerCase().replace('jpeg', 'jpg');
      const out = ctx.engine.uniquePath(path.dirname(f), stem(f) + '_small', ext);
      const r = await ctx.engine.run(['-hide_banner', '-loglevel', 'error', '-y', '-i', f, '-vf', vf, ...(ext === 'jpg' ? ['-q:v', '2'] : []), '-frames:v', '1', out]);
      if (r.code !== 0) throw new Error('Could not resize'); return { from: f, to: out };
    }
    if (isVideo(f)) {
      const h = o.height || 1080, info = await ctx.engine.probe(f);
      const out = ctx.engine.uniquePath(path.dirname(f), `${stem(f)}_${h}p`, 'mp4');
      const r = await ctx.engine.runProgress(['-hide_banner', '-loglevel', 'error', '-stats', '-y', '-i', f, '-vf', `scale=-2:'min(${h},ih)':flags=lanczos`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out], info.duration, P);
      if (r.code !== 0) throw new Error('Could not resize'); return { from: f, to: out };
    }
    return null;
  });
}

async function zip(files, out) {
  const id = 'zip' + Date.now();
  progress(id, 'Making the ZIP file', 0.1);
  const list = path.join(os.tmpdir(), `reelix_zip_${Date.now()}.txt`);
  fs.writeFileSync(list, files.join('\n'), 'utf8');
  const script = `$f = Get-Content -LiteralPath '${list.replace(/'/g, "''")}' -Encoding UTF8; Compress-Archive -LiteralPath $f -DestinationPath '${out.replace(/'/g, "''")}' -CompressionLevel Optimal -Force`;
  const code = await new Promise((res) => { const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true }); p.on('close', res); p.on('error', () => res(1)); });
  fs.rm(list, { force: true }, () => {});
  const ok = code === 0 && fs.existsSync(out);
  progress(id, ok ? 'ZIP file saved' : 'The ZIP file could not be made', 1, true, ok ? null : { error: true });
  return ok ? { file: out } : { error: 'The ZIP file could not be made.' };
}

function init(c) {
  ctx = c;
  const { ipcMain, dialog } = c;
  ipcMain.handle('scrub-sprite', async (_e, f) => { try { return await sprite(f); } catch (_) { return null; } });
  ipcMain.handle('find-duplicates', (_e, files) => duplicates(files || []));
  ipcMain.handle('shrink-videos', (_e, files) => shrink(files || []));
  ipcMain.handle('move-files', (_e, files, dir) => move(files || [], dir));
  ipcMain.handle('convert-files', (_e, files, fmt) => convert(files || [], fmt));
  ipcMain.handle('resize-files', (_e, files, o) => resize(files || [], o || {}));
  ipcMain.handle('zip-files', async (_e, files) => {
    const r = await dialog.showSaveDialog(c.win(), { title: 'Save as ZIP', defaultPath: path.join(path.dirname(files[0] || os.homedir()), `Reelix Pro captures ${new Date().toISOString().slice(0, 10)}.zip`), filters: [{ name: 'ZIP file', extensions: ['zip'] }] });
    if (r.canceled || !r.filePath) return { canceled: true };
    return zip(files, r.filePath);
  });
}

module.exports = { init };
