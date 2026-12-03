// Reelix Pro - FFmpeg capture engine
// Video recording (up to 5.1K and beyond), screenshots in many formats, watermarking.
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const FFMPEG = require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');

// ---------- presets ----------
const RESOLUTIONS = [
  { id: 'native', label: 'Native (screen)', w: 0, h: 0 },
  { id: '1280x720', label: '720p HD', w: 1280, h: 720 },
  { id: '1920x1080', label: '1080p Full HD', w: 1920, h: 1080 },
  { id: '2560x1440', label: '1440p QHD', w: 2560, h: 1440 },
  { id: '2720x1530', label: '2.7K', w: 2720, h: 1530 },
  { id: '3840x2160', label: '4K UHD', w: 3840, h: 2160 },
  { id: '4096x2160', label: '4K DCI', w: 4096, h: 2160 },
  { id: '5120x2700', label: '5.1K (17:9)', w: 5120, h: 2700 },
  { id: '5120x2880', label: '5.1K / 5K (16:9)', w: 5120, h: 2880 }
];

const IMAGE_FORMATS = [
  { id: 'png', label: 'PNG', ext: 'png', lossy: false },
  { id: 'jpg', label: 'JPEG', ext: 'jpg', lossy: true },
  { id: 'webp', label: 'WebP', ext: 'webp', lossy: true },
  { id: 'avif', label: 'AVIF', ext: 'avif', lossy: true },
  { id: 'tiff', label: 'TIFF', ext: 'tiff', lossy: false },
  { id: 'bmp', label: 'BMP', ext: 'bmp', lossy: false },
  { id: 'gif', label: 'GIF', ext: 'gif', lossy: false },
  { id: 'jp2', label: 'JPEG 2000', ext: 'jp2', lossy: true },
  { id: 'tga', label: 'TGA', ext: 'tga', lossy: false },
  { id: 'qoi', label: 'QOI', ext: 'qoi', lossy: false }
];

const HW_ENCODERS = {
  h264: ['h264_nvenc', 'h264_amf', 'h264_qsv'],
  hevc: ['hevc_nvenc', 'hevc_amf', 'hevc_qsv'],
  av1: ['av1_nvenc', 'av1_amf', 'av1_qsv']
};
const CPU_ENCODERS = { h264: 'libx264', hevc: 'libx265', av1: 'libaom-av1' };

let detected = null; // { h264_nvenc: true, ... }

function run(args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(FFMPEG, args, { windowsHide: true, ...opts });
    let err = '';
    p.stderr.on('data', (d) => { err += d.toString(); if (err.length > 20000) err = err.slice(-20000); });
    p.on('error', (e) => resolve({ code: -1, err: String(e) }));
    p.on('close', (code) => resolve({ code, err }));
  });
}

async function detectEncoders() {
  if (detected) return detected;
  const all = [...HW_ENCODERS.h264, ...HW_ENCODERS.hevc, ...HW_ENCODERS.av1];
  const results = await Promise.all(all.map(async (enc) => {
    const r = await run(['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30',
      '-frames:v', '3', '-pix_fmt', 'nv12', '-c:v', enc, '-f', 'null', '-']);
    return [enc, r.code === 0];
  }));
  detected = Object.fromEntries(results);
  for (const c of Object.values(CPU_ENCODERS)) detected[c] = true;
  return detected;
}

function pickEncoder(codec, accel, width) {
  const d = detected || {};
  let enc;
  if (accel === 'cpu') enc = CPU_ENCODERS[codec];
  else if (accel && accel !== 'auto') enc = d[accel] ? accel : null;
  if (!enc) enc = HW_ENCODERS[codec].find((e) => d[e]) || CPU_ENCODERS[codec];
  let note = '';
  // Hardware H.264 tops out at 4096 px wide. 5.1K needs HEVC/AV1 on GPU.
  if (/^h264_/.test(enc) && width > 4096) {
    const vendor = enc.split('_')[1];
    const alt = d['hevc_' + vendor] ? 'hevc_' + vendor : 'libx264';
    note = `H.264 on GPU is limited to 4096px wide - switched to ${alt} for ${width}px.`;
    enc = alt;
  }
  return { enc, note };
}

// ---------- helpers ----------
const even = (n) => Math.max(2, Math.round(n / 2) * 2);
function escPath(p) { return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'"); }

function fontFile(bold) {
  const dir = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
  const cands = bold ? ['segoeuib.ttf', 'arialbd.ttf', 'arial.ttf'] : ['segoeui.ttf', 'arial.ttf'];
  for (const c of cands) { const f = path.join(dir, c); if (fs.existsSync(f)) return f; }
  return path.join(dir, 'arial.ttf');
}

function hexToFf(hex, alpha) {
  const h = (hex || '#ffffff').replace('#', '');
  return `0x${h.padEnd(6, 'f').slice(0, 6)}@${Math.max(0, Math.min(1, alpha)).toFixed(2)}`;
}

function posExpr(pos, margin, kind) {
  // kind: 'overlay' uses W,H,w,h ; 'text' uses w,h,text_w,text_h
  const [v, hz] = [pos[0], pos[1]]; // e.g. 'br' -> bottom right, 'mc' -> middle center
  const W = kind === 'overlay' ? 'W' : 'w', H = kind === 'overlay' ? 'H' : 'h';
  const w = kind === 'overlay' ? 'w' : 'text_w', h = kind === 'overlay' ? 'h' : 'text_h';
  const x = hz === 'l' ? `${margin}` : hz === 'c' ? `(${W}-${w})/2` : `${W}-${w}-${margin}`;
  const y = v === 't' ? `${margin}` : v === 'm' ? `(${H}-${h})/2` : `${H}-${h}-${margin}`;
  return { x, y };
}

function expandName(template, vars) {
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const map = {
    date: `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`,
    time: `${p2(now.getHours())}-${p2(now.getMinutes())}-${p2(now.getSeconds())}`,
    ...vars
  };
  return (template || 'Reelix_{date}_{time}').replace(/\{(\w+)\}/g, (_, k) => (map[k] ?? '')).replace(/[<>:"/\\|?*]/g, '_');
}

function uniquePath(dir, base, ext) {
  fs.mkdirSync(dir, { recursive: true });
  let p = path.join(dir, `${base}.${ext}`), i = 2;
  while (fs.existsSync(p)) p = path.join(dir, `${base}_${i++}.${ext}`);
  return p;
}

// ---------- graph building ----------
/**
 * geo: { displayIndex, physX, physY, physW, physH, relX, relY } capture area in physical pixels
 */
function inputArgs(engine, geo, fps, cursor, single) {
  const w = even(geo.physW), h = even(geo.physH);
  if (geo.windowTitle) {
    return { args: ['-f', 'gdigrab', '-framerate', String(single ? 30 : fps), '-draw_mouse', cursor ? '1' : '0', '-i', 'title=' + geo.windowTitle],
      pre: 'scale=trunc(iw/2)*2:trunc(ih/2)*2,', w: 1920, h: 1080, unknownSize: true };
  }
  if (engine === 'gdigrab' || geo.allDisplays) {
    return { args: ['-f', 'gdigrab', '-framerate', String(single ? 30 : fps), '-draw_mouse', cursor ? '1' : '0',
      '-offset_x', String(geo.physX), '-offset_y', String(geo.physY), '-video_size', `${w}x${h}`, '-i', 'desktop'], pre: '', w, h };
  }
  const opts = [`output_idx=${geo.displayIndex}`, `framerate=${single ? 30 : fps}`, `draw_mouse=${cursor ? 1 : 0}`, 'dup_frames=1',
    `offset_x=${geo.relX}`, `offset_y=${geo.relY}`, `video_size=${w}x${h}`];
  return { args: ['-f', 'lavfi', '-i', `ddagrab=${opts.join(':')}`], pre: 'hwdownload,format=bgra,', w, h };
}

/** Returns { filter, inputs[], outLabel, tmpFiles[] } */
function buildGraph({ pre, srcW, srcH, outW, outH, scaleMode, wm, isVideo, firstExtraInput, finalFmt, cam }) {
  const parts = [];
  const inputs = [];
  const tmp = [];
  let chain = `[0:v]${pre}`;
  if (outW && outH && (outW !== srcW || outH !== srcH)) {
    if (scaleMode === 'stretch') chain += `scale=${outW}:${outH}:flags=lanczos,setsar=1,`;
    else if (scaleMode === 'fill') chain += `scale=${outW}:${outH}:flags=lanczos:force_original_aspect_ratio=increase,crop=${outW}:${outH},setsar=1,`;
    else chain += `scale=${outW}:${outH}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,`;
  } else { outW = srcW; outH = srcH; }

  const wmOn = wm && wm.enabled && (isVideo ? wm.applyVideos : wm.applyImages);
  const margin = Math.round(((wm && wm.margin) || 3) / 100 * Math.min(outW, outH));
  let label = 'base';

  if (wmOn && (wm.type === 'text' || wm.type === 'both') && (wm.text || wm.timestamp)) {
    let txt = (wm.text || '').replace(/%/g, '%%');
    if (wm.timestamp) txt += (txt ? '  •  ' : '') + '%{localtime:%Y-%m-%d %X}';
    const tf = path.join(os.tmpdir(), `reelix_wm_${Date.now()}_${Math.random().toString(36).slice(2)}.txt`);
    fs.writeFileSync(tf, txt, 'utf8');
    tmp.push(tf);
    const size = Math.max(10, Math.round((wm.fontSize || 3) / 100 * outH));
    const pos = (wm.type === 'both' && wm.textPosition) ? wm.textPosition : wm.position;
    const { x, y } = posExpr(pos || 'br', margin, 'text');
    const op = wm.opacity ?? 0.8;
    let dt = `drawtext=fontfile='${escPath(fontFile(wm.bold !== false))}':textfile='${escPath(tf)}':expansion=normal:fontsize=${size}:fontcolor=${hexToFf(wm.color, op)}:x=${x}:y=${y}`;
    if (wm.shadow !== false) dt += `:shadowcolor=0x000000@${(op * 0.6).toFixed(2)}:shadowx=${Math.max(1, Math.round(size / 18))}:shadowy=${Math.max(1, Math.round(size / 18))}`;
    if (wm.box) dt += `:box=1:boxcolor=0x000000@${(op * 0.45).toFixed(2)}:boxborderw=${Math.round(size / 3)}`;
    chain += dt + ',';
  }
  chain = chain.replace(/,$/, '') || chain;
  if (chain.endsWith(']')) chain += 'null';
  parts.push(`${chain}[${label}]`);

  if (wmOn && (wm.type === 'image' || wm.type === 'both') && wm.imagePath && fs.existsSync(wm.imagePath)) {
    const idx = firstExtraInput;
    inputs.push(...(isVideo ? ['-loop', '1'] : []), '-i', wm.imagePath);
    const lw = even(Math.max(8, (wm.imageScale || 12) / 100 * outW));
    const op = wm.opacity ?? 0.8;
    parts.push(`[${idx}:v]format=rgba,scale=${lw}:-2:flags=lanczos,colorchannelmixer=aa=${op.toFixed(2)}[logo]`);
    const { x, y } = posExpr(wm.position || 'br', margin, 'overlay');
    parts.push(`[${label}][logo]overlay=x=${x}:y=${y}:shortest=1:format=auto[wmo]`);
    label = 'wmo';
  }
  if (cam && cam.enabled && cam.device) {
    const idx = firstExtraInput + (inputs.includes('-i') ? 1 : 0);
    inputs.push('-f', 'dshow', '-rtbufsize', '256M', '-i', `video=${cam.device}`);
    const cw = even((cam.size || 22) / 100 * outW);
    const cm = Math.round(0.025 * Math.min(outW, outH));
    let camChain = `[${idx}:v]scale=${cw}:-2:flags=lanczos,format=rgba`;
    if (cam.shape === 'circle') camChain += `,crop='min(iw,ih)':'min(iw,ih)',geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-W/2,Y-H/2),W/2),255,0)'`;
    if (cam.mirror) camChain += ',hflip';
    parts.push(camChain + '[cam]');
    const { x, y } = posExpr(cam.position || 'bl', cm, 'overlay');
    parts.push(`[${label}][cam]overlay=x=${x}:y=${y}:eof_action=pass:format=auto[camo]`);
    label = 'camo';
  }
  if (finalFmt) { parts.push(`[${label}]${finalFmt}[vout]`); label = 'vout'; }
  return { filter: parts.join(';'), inputs, outLabel: `[${label}]`, tmpFiles: tmp, outW, outH };
}

// ---------- screenshots ----------
async function screenshot({ geo, settings, dir }) {
  const img = settings.image, fmt = IMAGE_FORMATS.find((f) => f.id === img.format) || IMAGE_FORMATS[0];
  const q = Math.max(1, Math.min(100, img.quality || 92));
  const base = expandName(settings.storage.nameTemplate, { type: 'IMG', res: `${geo.physW}x${geo.physH}` });
  const out = uniquePath(dir, base, fmt.ext);

  const tryEngine = async (engine) => {
    const inp = inputArgs(engine, geo, 30, settings.image.cursor, true);
    let pixFmt = { png: 'format=rgb24', jpg: 'format=yuvj444p', webp: 'format=yuv420p', avif: 'format=yuv444p', tiff: 'format=rgb24', bmp: 'format=bgr24', gif: null, jp2: 'format=rgb24', tga: 'format=bgr24', qoi: 'format=rgba' }[fmt.id];
    const g = buildGraph({ pre: inp.pre, srcW: inp.w, srcH: inp.h, outW: 0, outH: 0, wm: settings.watermark, isVideo: false, firstExtraInput: 1, finalFmt: pixFmt });
    let filter = g.filter, outLabel = g.outLabel;
    if (fmt.id === 'gif') { filter += `;${outLabel}split[g1][g2];[g1]palettegen=stats_mode=full[pal];[g2][pal]paletteuse=dither=sierra2_4a[gif]`; outLabel = '[gif]'; }
    const codec = {
      png: ['-c:v', 'png'],
      jpg: ['-c:v', 'mjpeg', '-q:v', String(Math.round(31 - (q / 100) * 29))],
      webp: ['-c:v', 'libwebp', '-quality', String(q), ...(q >= 100 ? ['-lossless', '1'] : [])],
      avif: ['-c:v', 'libaom-av1', '-still-picture', '1', '-crf', String(Math.round(63 - (q / 100) * 60)), '-cpu-used', '6', '-row-mt', '1', '-f', 'avif'],
      tiff: ['-c:v', 'tiff', '-compression_algo', 'lzw'],
      bmp: ['-c:v', 'bmp'],
      gif: ['-c:v', 'gif'],
      jp2: ['-c:v', 'libopenjpeg', '-compression_level', String(Math.round(20 - (q / 100) * 19))],
      tga: ['-c:v', 'targa'],
      qoi: ['-c:v', 'qoi']
    }[fmt.id];
    const args = ['-hide_banner', '-loglevel', 'error', '-y', ...inp.args, ...g.inputs, '-filter_complex', filter, '-map', outLabel,
      '-frames:v', '1', ...codec, ...(fmt.id === 'avif' ? [] : ['-update', '1']), out];
    const r = await run(args);
    g.tmpFiles.forEach((f) => fs.rm(f, { force: true }, () => {}));
    return r;
  };

  let r = await tryEngine(settings.video.engine || 'ddagrab');
  if (r.code !== 0 && settings.video.engine !== 'gdigrab') r = await tryEngine('gdigrab');
  if (r.code !== 0 || !fs.existsSync(out)) throw new Error('Screenshot failed: ' + r.err.slice(-400));
  return out;
}

// ---------- video recorder (segments make pause/resume possible) ----------
class Recorder {
  constructor({ geo, settings, dir, onLog }) {
    this.geo = geo; this.s = settings; this.dir = dir; this.onLog = onLog || (() => {});
    this.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reelix_rec_'));
    this.segments = []; this.proc = null; this.state = 'idle'; this.note = '';
    this.audioPath = null; this.stats = {};
  }

  _videoArgs(segPath) {
    const v = this.s.video;
    const fps = v.fps || 60;
    const inp = inputArgs(v.engine || 'ddagrab', this.geo, fps, v.cursor !== false, false);
    const res = RESOLUTIONS.find((r) => r.id === v.resolution) || RESOLUTIONS[0];
    const outW = res.w || inp.w, outH = res.h || inp.h;
    const { enc, note } = pickEncoder(v.codec || 'hevc', v.accel || 'auto', outW);
    this.note = note; this.encoder = enc; this.outSize = `${outW}x${outH}`;
    const hw = /_(nvenc|amf|qsv)$/.test(enc);
    const g = buildGraph({ pre: inp.pre, srcW: inp.w, srcH: inp.h, outW: res.w, outH: res.h, scaleMode: v.scaleMode, wm: this.s.watermark,
      isVideo: true, firstExtraInput: 1, finalFmt: `format=${hw ? 'nv12' : 'yuv420p'}`, cam: this.s.webcam });
    this.tmpFiles = (this.tmpFiles || []).concat(g.tmpFiles);

    const br = Math.max(1, v.bitrate || 50); // Mbps
    const cbr = v.rateControl === 'cbr';
    const rate = ['-b:v', `${br}M`, '-maxrate', `${cbr ? br : Math.round(br * 1.5)}M`, '-bufsize', `${br * 2}M`];
    if (cbr && !hw) rate.push('-minrate', `${br}M`);
    const gop = String(fps * 2);
    let encArgs;
    if (enc.endsWith('_nvenc')) encArgs = ['-c:v', enc, '-preset', v.quality === 'max' ? 'p6' : 'p4', '-tune', 'hq', '-rc', cbr ? 'cbr' : 'vbr', ...rate, '-g', gop, '-bf', '2'];
    else if (enc.endsWith('_amf')) encArgs = ['-c:v', enc, '-quality', v.quality === 'max' ? 'quality' : 'balanced', '-rc', cbr ? 'cbr' : 'vbr_peak', ...rate, '-g', gop];
    else if (enc.endsWith('_qsv')) encArgs = ['-c:v', enc, '-preset', v.quality === 'max' ? 'slower' : 'medium', ...rate, '-g', gop];
    else if (enc === 'libx264') encArgs = ['-c:v', 'libx264', '-preset', v.quality === 'max' ? 'fast' : 'veryfast', ...rate, '-g', gop, ...(cbr ? ['-x264-params', 'nal-hrd=cbr'] : [])];
    else if (enc === 'libx265') encArgs = ['-c:v', 'libx265', '-preset', v.quality === 'max' ? 'fast' : 'ultrafast', ...rate, '-g', gop];
    else encArgs = ['-c:v', 'libaom-av1', '-cpu-used', '8', '-row-mt', '1', '-usage', 'realtime', ...rate, '-g', gop];
    if (enc.startsWith('hevc') || enc === 'libx265') encArgs.push('-tag:v', 'hvc1');

    return ['-hide_banner', '-loglevel', 'error', '-stats', '-y', '-thread_queue_size', '1024', ...inp.args, ...g.inputs,
      '-filter_complex', g.filter, '-map', g.outLabel, '-r', String(fps), ...encArgs, '-an', '-f', 'matroska', segPath];
  }

  _startSegment() {
    const seg = path.join(this.tmpDir, `seg_${String(this.segments.length).padStart(3, '0')}.mkv`);
    this.segments.push(seg);
    const args = this._videoArgs(seg);
    this.onLog('ffmpeg ' + args.join(' '));
    const p = spawn(FFMPEG, args, { windowsHide: true });
    this.proc = p;
    let buf = '';
    p.stderr.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/frame=\s*(\d+).*?fps=\s*([\d.]+).*?size=\s*(\S+).*?bitrate=\s*(\S+).*?speed=\s*(\S+)/s);
      if (m) { this.stats = { frame: +m[1], fps: +m[2], size: m[3], bitrate: m[4], speed: m[5] }; buf = ''; }
      if (buf.length > 8000) { this.lastErr = buf.slice(-2000); buf = buf.slice(-2000); }
    });
    p.on('close', (code) => { if (this.proc === p) this.proc = null; this.lastCode = code; });
    return p;
  }

  _stopProc() {
    return new Promise((resolve) => {
      const p = this.proc;
      if (!p) return resolve();
      const t = setTimeout(() => { try { p.kill(); } catch (_) {} }, 8000);
      p.once('close', () => { clearTimeout(t); resolve(); });
      try { p.stdin.write('q'); } catch (_) { try { p.kill(); } catch (__) {} }
    });
  }

  start() { this.state = 'recording'; this._startSegment(); return { encoder: this.encoder, note: this.note, size: this.outSize }; }
  async pause() { if (this.state !== 'recording') return; this.state = 'paused'; await this._stopProc(); }
  resume() { if (this.state !== 'paused') return; this.state = 'recording'; this._startSegment(); }
  setAudio(p) { this.audioPath = p; }

  async stop() {
    if (this.state === 'recording') await this._stopProc();
    this.state = 'finishing';
    const v = this.s.video;
    const ext = v.container || 'mp4';
    const base = expandName(this.s.storage.nameTemplate, { type: 'VID', res: this.outSize });
    const out = uniquePath(this.dir, base, ext);
    const segs = this.segments.filter((f) => fs.existsSync(f) && fs.statSync(f).size > 1024);
    if (!segs.length) throw new Error('Recording failed - no video data. ' + (this.lastErr || ''));
    const list = path.join(this.tmpDir, 'list.txt');
    fs.writeFileSync(list, segs.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
    const hasAudio = this.audioPath && fs.existsSync(this.audioPath) && fs.statSync(this.audioPath).size > 512;
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list];
    if (hasAudio) args.push('-i', this.audioPath, '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', `${this.s.video.audioBitrate || 192}k`, '-shortest');
    else args.push('-map', '0:v');
    args.push('-c:v', 'copy');
    if (ext === 'mp4' || ext === 'mov') args.push('-movflags', '+faststart');
    args.push(out);
    const r = await run(args);
    if (r.code !== 0) throw new Error('Finalizing failed: ' + r.err.slice(-400));
    this.cleanup();
    this.state = 'idle';
    return out;
  }

  cleanup() {
    (this.tmpFiles || []).forEach((f) => fs.rm(f, { force: true }, () => {}));
    fs.rm(this.tmpDir, { recursive: true, force: true }, () => {});
    if (this.audioPath) fs.rm(this.audioPath, { force: true }, () => {});
  }
}

// ---------- instant replay buffer (ShadowPlay-style "save the last N seconds") ----------
class ReplayBuffer extends Recorder {
  constructor(opts) { super(opts); this.seconds = (opts.settings.replay && opts.settings.replay.seconds) || 60; this.segLen = 5; }
  start() {
    const wrap = Math.ceil(this.seconds / this.segLen) + 2;
    const pattern = path.join(this.tmpDir, 'rb_%03d.ts');
    const args = this._videoArgs(pattern);
    const i = args.indexOf('matroska');
    args.splice(i - 1, 3, '-f', 'segment', '-segment_time', String(this.segLen), '-segment_wrap', String(wrap), '-reset_timestamps', '1', '-segment_format', 'mpegts', pattern);
    // keyframes on segment boundaries
    args.splice(args.indexOf('-an'), 0, '-force_key_frames', `expr:gte(t,n_forced*${this.segLen})`);
    this.onLog('replay ffmpeg ' + args.join(' '));
    this.proc = spawn(FFMPEG, args, { windowsHide: true });
    this.proc.stderr.on('data', (d) => { this.lastErr = d.toString().slice(-1500); });
    this.proc.on('close', () => { this.proc = null; });
    this.state = 'buffering';
    return { encoder: this.encoder, note: this.note, size: this.outSize };
  }
  async save() {
    const files = fs.readdirSync(this.tmpDir).filter((f) => f.startsWith('rb_')).map((f) => path.join(this.tmpDir, f))
      .map((f) => ({ f, t: fs.statSync(f).mtimeMs, sz: fs.statSync(f).size })).filter((x) => x.sz > 1024).sort((a, b) => a.t - b.t);
    const need = Math.ceil(this.seconds / this.segLen) + 1;
    const pick = files.slice(-need);
    if (!pick.length) throw new Error('Replay buffer is still empty.');
    const snapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reelix_rs_'));
    const copies = pick.map((x, i) => { const c = path.join(snapDir, `p${i}.ts`); fs.copyFileSync(x.f, c); return c; });
    const list = path.join(snapDir, 'list.txt');
    fs.writeFileSync(list, copies.map((c) => `file '${c.replace(/\\/g, '/')}'`).join('\n'));
    const ext = this.s.video.container || 'mp4';
    const out = uniquePath(this.dir, expandName(this.s.storage.nameTemplate, { type: 'REPLAY', res: this.outSize }), ext);
    const total = pick.length * this.segLen;
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list,
      '-ss', String(Math.max(0, total - this.seconds - this.segLen)), '-c', 'copy'];
    if (ext !== 'mkv') args.push('-movflags', '+faststart');
    args.push(out);
    const r = await run(args);
    fs.rm(snapDir, { recursive: true, force: true }, () => {});
    if (r.code !== 0) throw new Error('Saving replay failed: ' + r.err.slice(-300));
    return out;
  }
  async stop() { await this._stopProc(); this.cleanup(); this.state = 'idle'; }
}

// ---------- post tools ----------
async function trim(file, start, end) {
  const ext = path.extname(file);
  const out = uniquePath(path.dirname(file), path.basename(file, ext) + '_trim', ext.slice(1));
  const r = await run(['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(start), '-to', String(end), '-i', file, '-c', 'copy', '-avoid_negative_ts', 'make_zero', out]);
  if (r.code !== 0) throw new Error('Trim failed: ' + r.err.slice(-300));
  return out;
}
async function toGif(file, { fps = 15, width = 800, start = 0, duration = 15 } = {}) {
  const out = uniquePath(path.dirname(file), path.basename(file, path.extname(file)), 'gif');
  const vf = `fps=${fps},scale=${width}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`;
  const r = await run(['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(start), '-t', String(duration), '-i', file, '-filter_complex', vf, out]);
  if (r.code !== 0) throw new Error('GIF export failed: ' + r.err.slice(-300));
  return out;
}
async function listWebcams() {
  const r = await run(['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy']);
  const cams = [];
  for (const line of r.err.split(/\r?\n/)) { const m = line.match(/"([^"]+)"\s*\(video\)/); if (m) cams.push(m[1]); }
  return cams;
}

async function thumbnail(file, outPng) {
  const r = await run(['-hide_banner', '-loglevel', 'error', '-y', '-ss', '0.5', '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', outPng]);
  return r.code === 0 ? outPng : null;
}

module.exports = { FFMPEG, RESOLUTIONS, IMAGE_FORMATS, detectEncoders, pickEncoder, screenshot, Recorder, ReplayBuffer, thumbnail, trim, toGif, listWebcams, expandName, uniquePath, even };
