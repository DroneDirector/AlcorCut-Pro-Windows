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

// ---------- watermark animation (videos only) ----------
// in / out: none, fade, slide, rise, drop, pop, spin (pop/spin scale or turn the logo; text gets a fade/rise instead)
// while shown: none, pulse, float, wander, swing, heartbeat
// mode: 'always' (comes in once and stays) or 'cycle' (comes in every `every` s, stays `show` s, goes out)
function wmAnim(wm, isVideo) {
  const a = (wm && wm.anim) || {};
  if (!isVideo || ((!a.in || a.in === 'none') && (!a.loop || a.loop === 'none') && (!a.out || a.out === 'none') && a.mode !== 'cycle')) return null;
  const sp = Math.max(0.4, Math.min(2.5, +a.speed || 1)), D = (0.8 / sp).toFixed(3);
  const cycle = a.mode === 'cycle', P = Math.max(4, +a.every || 30), S = Math.min(P - 0.5, Math.max(1.5, +a.show || 8));
  const inF = a.in || 'none', outF = cycle ? (a.out || 'none') : 'none', loop = a.loop || 'none';
  return {
    // every expression is built for a variable name for time ('t' in most filters, 'T' in geq)
    build(tv, kind) {
      const u = cycle ? `mod(${tv},${P})` : `(${tv}-0.3)`;
      const step = (x) => `gte(${x},0)`;
      const sm = (x) => `(${x})*(${x})*(3-2*(${x}))`;
      const pin = inF === 'none' ? (cycle ? step(u) : '1') : `clip(${u}/${D},0,1)`;
      const pout = !cycle ? '1' : outF === 'none' ? `lt(${u},${S})` : `clip((${S}-(${u}))/${D},0,1)`;
      const ei = inF === 'none' ? pin : sm(pin), eo = (!cycle || outF === 'none') ? pout : sm(pout);
      const logoOnly = (f) => kind === 'logo' && (f === 'pop' || f === 'spin');
      let alpha = `(${ei})*(${eo})`, dx = '0', dy = '0', ang = '0', sc = '1';
      const slideSign = (pos) => (pos && pos[1] === 'l' ? -1 : 1);
      const moveIn = (f, e, out) => {
        const H = kind === 'text' ? 'h' : 'H', W = kind === 'text' ? 'w' : 'W', ww = kind === 'text' ? 'text_w' : 'w';
        if (f === 'slide') return { dx: `${slideSign(wm.position)}*(1-(${e}))*(${ww}+${W}*0.06)` };
        if (f === 'rise' || (f === 'pop' && kind === 'text')) return { dy: `(${out ? '0-' : ''}(1-(${e}))*${H}*0.05)` };
        if (f === 'drop' && !out) return { dy: `(0-${H}*0.12*(1-(${e}))*(1-(${e}))*cos((${e})*PI*2.5))` };
        if (f === 'drop' && out) return { dy: `(1-(${e}))*${H}*0.08` };
        return {};
      };
      for (const [f, e, out] of [[inF, ei, false], [outF, eo, true]]) {
        const m = moveIn(f, e, out); if (m.dx) dx += `+${m.dx}`; if (m.dy) dy += `+${m.dy}`;
        if (logoOnly(f) && f === 'pop') sc = `(${sc})*max(0.02,(${e})*(1+0.22*sin((${e})*PI)))`;
        if (logoOnly(f) && f === 'spin') ang += `+(${out ? '' : '0-'}(1-(${e}))*2*PI)`;
      }
      const amp = kind === 'text' ? 'h*0.006' : 'H*0.006';
      if (loop === 'pulse' || (loop === 'heartbeat' && kind === 'text')) alpha = `(${alpha})*(0.7+0.3*(0.5+0.5*cos(2*PI*${tv}/2.4)))`;
      if (loop === 'float' || (loop === 'swing' && kind === 'text')) dy += `+${amp}*sin(2*PI*${tv}/3.2)`;
      if (loop === 'wander') { dx += `+${amp}*1.6*sin(2*PI*${tv}/7)`; dy += `+${amp}*sin(2*PI*${tv}/3.5)`; }
      if (loop === 'swing' && kind === 'logo') ang += `+0.12*sin(2*PI*${tv}/2.8)`;
      if (loop === 'heartbeat' && kind === 'logo') sc = `(${sc})*(1+0.08*(max(0,sin(2*PI*${tv}/1.3)))*(max(0,sin(2*PI*${tv}/1.3)))*(max(0,sin(2*PI*${tv}/1.3)))*(max(0,sin(2*PI*${tv}/1.3))))`;
      return { alpha, dx, dy, ang: ang === '0' ? null : ang, sc: sc === '1' ? null : sc };
    },
  };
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
function inputArgs(engine, geo, fps, cursor, single, hdr) {
  const w = even(geo.physW), h = even(geo.physH);
  // raw BGRA pixels fed straight from memory (scrolling capture) — avoids re-encoding a huge bitmap in the renderer
  if (geo.raw) return { args: ['-f', 'rawvideo', '-pixel_format', 'bgra', '-video_size', `${geo.physW}x${geo.physH}`, '-i', geo.raw], pre: '', w: geo.physW, h: geo.physH };
  if (geo.file) return { args: ['-i', geo.file], pre: geo.crop ? `crop=${geo.physW}:${geo.physH}:${geo.crop.x}:${geo.crop.y},` : '', w: geo.physW, h: geo.physH };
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
  // HDR: with Windows HDR on, Desktop Duplication hands over 10-bit BT.2020 / PQ frames
  if (hdr) { opts.push('output_fmt=10bit'); return { args: ['-f', 'lavfi', '-i', `ddagrab=${opts.join(':')}`], pre: 'hwdownload,format=x2bgr10,', w, h, hdr: true }; }
  return { args: ['-f', 'lavfi', '-i', `ddagrab=${opts.join(':')}`], pre: 'hwdownload,format=bgra,', w, h };
}

/** Returns { filter, inputs[], outLabel, tmpFiles[] } */
function buildGraph({ pre, srcW, srcH, outW, outH, scaleMode, wm, isVideo, firstExtraInput, finalFmt, cam, blur, idle, camFile }) {
  const parts = [];
  const inputs = [];
  const tmp = [];
  let chain = `[0:v]${pre}`;
  // Pause on idle: drop frames while nothing on screen changes.
  if (idle) chain += 'mpdecimate=hi=768:lo=320:frac=0.33,setpts=N/FRAME_RATE/TB,';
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
    const an = wmAnim(wm, isVideo), ta = an && an.build('t', 'text');
    let dt = `drawtext=fontfile='${escPath(fontFile(wm.bold !== false))}':textfile='${escPath(tf)}':expansion=normal:fontsize=${size}:fontcolor=${hexToFf(wm.color, op)}:x=${x}:y=${y}`;
    if (ta) dt = dt.replace(`:x=${x}:y=${y}`, `:x='${x}+(${ta.dx})':y='${y}+(${ta.dy})':alpha='${ta.alpha}'`);
    if (wm.shadow !== false) dt += `:shadowcolor=0x000000@${(op * 0.6).toFixed(2)}:shadowx=${Math.max(1, Math.round(size / 18))}:shadowy=${Math.max(1, Math.round(size / 18))}`;
    if (wm.box) dt += `:box=1:boxcolor=0x000000@${(op * 0.45).toFixed(2)}:boxborderw=${Math.round(size / 3)}`;
    chain += dt + ',';
  }
  chain = chain.replace(/,$/, '') || chain;
  if (chain.endsWith(']')) chain += 'null';
  // Privacy blur areas (fractions of the picture): blurred before the watermark is drawn.
  const areas = (blur || []).filter((b) => b && b.w > 0.005 && b.h > 0.005);
  if (areas.length) {
    // split the scaled picture off before the text, blur the areas, then continue the chain
    const m = chain.match(/^(.*?)(,?drawtext=.*)?$/s);
    let head = m[1], tail = m[2] ? m[2].replace(/^,/, '') : '';
    if (!head || head.endsWith(']')) head += 'null';
    parts.push(`${head}[bz0]`);
    let cur = 'bz0';
    areas.forEach((b, i) => {
      const bx = even(b.x * outW), by = even(b.y * outH), bw = even(Math.min(b.w * outW, outW - bx)), bh = even(Math.min(b.h * outH, outH - by));
      const rad = Math.max(6, Math.round(Math.min(bw, bh) / 6));
      if (b.solid) { parts.push(`[${cur}]drawbox=x=${bx}:y=${by}:w=${bw}:h=${bh}:color=0x202024@1:t=fill[bz${i + 1}]`); cur = `bz${i + 1}`; return; }
      parts.push(`[${cur}]split[bzm${i}][bzc${i}]`, `[bzc${i}]crop=${bw}:${bh}:${bx}:${by},boxblur=${Math.min(rad, Math.floor(Math.min(bw, bh) / 2) - 1)}:3[bzb${i}]`, `[bzm${i}][bzb${i}]overlay=${bx}:${by}[bz${i + 1}]`);
      cur = `bz${i + 1}`;
    });
    chain = `[${cur}]` + (tail || 'null');
  }
  parts.push(`${chain}[${label}]`);

  if (wmOn && (wm.type === 'image' || wm.type === 'both') && wm.imagePath && fs.existsSync(wm.imagePath)) {
    const idx = firstExtraInput;
    inputs.push(...(isVideo ? ['-loop', '1'] : []), '-i', wm.imagePath);
    const lw = even(Math.max(8, (wm.imageScale || 12) / 100 * outW));
    const op = wm.opacity ?? 0.8;
    const an = wmAnim(wm, isVideo), la = an && an.build('t', 'logo'), lg = an && an.build('T', 'logo');
    let lc = `[${idx}:v]format=rgba,scale=${lw}:-2:flags=lanczos`;
    if (!la) lc += `,colorchannelmixer=aa=${op.toFixed(2)}`;
    else {
      // fade per frame on the (small) logo only; then turn and/or scale it if the animation asks for it
      lc += `,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*${op.toFixed(2)}*(${lg.alpha})'`;
      if (la.ang) lc += `,rotate=a='${la.ang}':c=none:ow='hypot(iw,ih)':oh='ow'`;
      if (la.sc) lc += `,scale=w='max(2,trunc(iw*(${la.sc})/2)*2)':h='max(2,trunc(ih*(${la.sc})/2)*2)':eval=frame:flags=bicubic`;
    }
    parts.push(`${lc}[logo]`);
    const { x, y } = posExpr(wm.position || 'br', margin, 'overlay');
    const ox = la ? `'${x}+(${la.dx})'` : x, oy = la ? `'${y}+(${la.dy})'` : y;
    parts.push(`[${label}][logo]overlay=x=${ox}:y=${oy}:shortest=1:format=auto[wmo]`);
    label = 'wmo';
  }
  // one or more webcams, each with its own size, corner, shape and mirror
  const camList = (Array.isArray(cam) ? cam : [cam]).filter((c) => c && c.enabled && c.device);
  const usedDev = new Set();
  const camOuts = [];
  camList.forEach((c, n) => {
    if (usedDev.has(c.device)) return; usedDev.add(c.device);       // a camera can only be opened once
    const idx = firstExtraInput + inputs.filter((a) => a === '-i').length;
    if (c.device === '@phone') inputs.push('-use_wallclock_as_timestamps', '1', '-f', 'mjpeg', '-thread_queue_size', '512', '-i', require('./phonecam').ffmpegUrl());
    else inputs.push('-f', 'dshow', '-rtbufsize', '256M', '-i', `video=${c.device}`);
    const cw = even((c.size || 22) / 100 * outW);
    const cm = Math.round(0.025 * Math.min(outW, outH));
    // "Also save the webcam as its own file": the first camera is split off untouched for a second output
    let src = `[${idx}:v]`;
    if (camFile) { parts.push(`[${idx}:v]split=2[camsrc${n}][camfile${n}]`, `[camfile${n}]scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p[camfileo${n}]`); src = `[camsrc${n}]`; camOuts.push(`[camfileo${n}]`); }
    let camChain = `${src}scale=${cw}:-2:flags=lanczos,format=rgba`;
    if (c.shape === 'circle') camChain += `,crop='min(iw,ih)':'min(iw,ih)',geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-W/2,Y-H/2),W/2),255,0)'`;
    if (c.mirror) camChain += ',hflip';
    parts.push(camChain + `[cam${n}]`);
    const { x, y } = posExpr(c.position || 'bl', cm, 'overlay');
    parts.push(`[${label}][cam${n}]overlay=x=${x}:y=${y}:eof_action=pass:format=auto[camo${n}]`);
    label = `camo${n}`;
  });
  if (finalFmt) { parts.push(`[${label}]${finalFmt}[vout]`); label = 'vout'; }
  return { filter: parts.join(';'), inputs, outLabel: `[${label}]`, tmpFiles: tmp, outW, outH, camOuts };
}

// ---------- screenshots ----------
async function screenshot({ geo, settings, dir, name, forceFormat }) {
  const img = settings.image, fmt = IMAGE_FORMATS.find((f) => f.id === (forceFormat || img.format)) || IMAGE_FORMATS[0];
  const q = Math.max(1, Math.min(100, img.quality || 92));
  const base = name || expandName(settings.storage.nameTemplate, { type: 'IMG', res: `${geo.physW}x${geo.physH}`, ...(settings._nameVars || {}) });
  const out = uniquePath(dir, base, fmt.ext);

  const tryEngine = async (engine) => {
    const inp = inputArgs(engine, geo, 30, settings.image.cursor, true);
    let pixFmt = { png: 'format=rgb24', jpg: 'format=yuvj444p', webp: 'format=yuv420p', avif: 'format=yuv444p', tiff: 'format=rgb24', bmp: 'format=bgr24', gif: null, jp2: 'format=rgb24', tga: 'format=bgr24', qoi: 'format=rgba' }[fmt.id];
    const g = buildGraph({ pre: inp.pre, srcW: inp.w, srcH: inp.h, outW: 0, outH: 0, wm: settings.watermark, isVideo: false, firstExtraInput: 1, finalFmt: pixFmt, blur: settings._privBlur });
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
  if (r.code !== 0 && settings.video.engine !== 'gdigrab' && !geo.file && !geo.raw && !geo.windowTitle) r = await tryEngine('gdigrab');
  if (r.code !== 0 || !fs.existsSync(out)) throw new Error('Screenshot failed: ' + r.err.slice(-400));
  return out;
}

function encoderArgs(v, enc, fps) {
  const hw = /_(nvenc|amf|qsv)$/.test(enc);
  const br = Math.max(1, v.bitrate || 50);
  const cbr = v.rateControl === 'cbr';
  const rate = ['-b:v', `${br}M`, '-maxrate', `${cbr ? br : Math.round(br * 1.5)}M`, '-bufsize', `${br * 2}M`];
  if (cbr && !hw) rate.push('-minrate', `${br}M`);
  const gop = String(fps * 2);
  let a;
  if (enc.endsWith('_nvenc')) a = ['-c:v', enc, '-preset', v.quality === 'max' ? 'p6' : 'p4', '-tune', 'hq', '-rc', cbr ? 'cbr' : 'vbr', ...rate, '-g', gop, '-bf', '2'];
  else if (enc.endsWith('_amf')) a = ['-c:v', enc, '-quality', v.quality === 'max' ? 'quality' : 'balanced', '-rc', cbr ? 'cbr' : 'vbr_peak', ...rate, '-g', gop];
  else if (enc.endsWith('_qsv')) a = ['-c:v', enc, '-preset', v.quality === 'max' ? 'slower' : 'medium', ...rate, '-g', gop];
  else if (enc === 'libx264') a = ['-c:v', 'libx264', '-preset', v.quality === 'max' ? 'fast' : 'veryfast', ...rate, '-g', gop, ...(cbr ? ['-x264-params', 'nal-hrd=cbr'] : [])];
  else if (enc === 'libx265') a = ['-c:v', 'libx265', '-preset', v.quality === 'max' ? 'fast' : 'ultrafast', ...rate, '-g', gop];
  else a = ['-c:v', 'libaom-av1', '-cpu-used', '8', '-row-mt', '1', '-usage', 'realtime', ...rate, '-g', gop];
  if (enc.startsWith('hevc') || enc === 'libx265') a.push('-tag:v', 'hvc1');
  return a;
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
    const wantHdr = !!v.hdr && !this.forceGdi && !this.geo.windowTitle && !this.geo.allDisplays && (v.engine || 'ddagrab') === 'ddagrab';
    const inp = inputArgs(v.engine || 'ddagrab', this.geo, fps, v.cursor !== false, false, wantHdr);
    const wc = this.s.webcam;
    const camFile = !this.noCamFile && !!(wc && wc.enabled && wc.device && wc.separateFile);
    const hdr = !!inp.hdr;
    const codec = hdr && (v.codec || 'hevc') === 'h264' ? 'hevc' : (v.codec || 'hevc');   // H.264 can't carry HDR
    const res = RESOLUTIONS.find((r) => r.id === v.resolution) || RESOLUTIONS[0];
    const outW = res.w || inp.w, outH = res.h || inp.h;
    let { enc, note } = this.forceCpu ? { enc: CPU_ENCODERS[codec === 'av1' ? 'av1' : codec === 'h264' ? 'h264' : 'hevc'], note: '' } : pickEncoder(codec, v.accel || 'auto', outW);
    this.hdr = hdr;
    if (this.forceCpu) note = 'The graphics card could not encode this format, so Reelix switched to CPU encoding.';
    if (this.forceGdi) inp.args.length = 0, Object.assign(inp, inputArgs('gdigrab', this.geo, fps, v.cursor !== false, false));
    this.note = note; this.encoder = enc; this.outSize = `${outW}x${outH}`;
    const hw = /_(nvenc|amf|qsv)$/.test(enc);
    const idle = !!v.idlePause && !(v.systemAudio || v.mic);
    const g = buildGraph({ pre: inp.pre, srcW: inp.w, srcH: inp.h, outW: res.w, outH: res.h, scaleMode: v.scaleMode, wm: this.s.watermark,
      isVideo: true, firstExtraInput: 1, finalFmt: hdr ? `scale=out_color_matrix=bt2020:out_range=tv,format=${hw ? 'p010le' : 'yuv420p10le'}` : `format=${hw ? 'nv12' : 'yuv420p'}`, cam: this.s.webcam && this.s.webcam.enabled ? [this.s.webcam, ...(this.s.webcam.extra || []).map((c) => ({ ...c, enabled: c.enabled !== false }))] : null, blur: v.blurAreas, idle, camFile });
    this.tmpFiles = (this.tmpFiles || []).concat(g.tmpFiles);
    this.fps = fps;
    const encArgs = encoderArgs(v, enc, fps);
    if (hdr) {
      if (/^hevc_|libx265/.test(enc)) encArgs.push('-profile:v', 'main10');
      encArgs.push('-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc', '-color_range', 'tv');
    }

    const extraOut = [];
    (g.camOuts || []).forEach((lbl, n) => {
      const camSeg = segPath.replace(/seg_(\d+)\.mkv$/, `cam${n}_$1.mkv`);
      this.camSegs = this.camSegs || []; (this.camSegs[n] = this.camSegs[n] || []).push(camSeg);
      extraOut.push('-map', lbl, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-an', '-f', 'matroska', camSeg);
    });
    return ['-hide_banner', '-loglevel', 'error', '-stats', '-y', '-thread_queue_size', '1024', ...inp.args, ...g.inputs,
      '-filter_complex', g.filter, '-map', g.outLabel, '-r', String(fps), ...encArgs, '-an', '-f', 'matroska', segPath, ...extraOut];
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
      if (m) { const dr = buf.match(/drop=\s*(\d+)/); this.stats = { frame: +m[1], fps: +m[2], size: m[3], bitrate: m[4], speed: m[5], dropped: dr ? +dr[1] : (this.stats.dropped || 0) }; buf = ''; }
      if (/error|failed|cannot|invalid/i.test(buf)) this.lastErr = buf.slice(-2000);
      if (buf.length > 8000) { this.lastErr = buf.slice(-2000); buf = buf.slice(-2000); }
    });
    const started = Date.now();
    p.on('close', (code) => {
      if (this.proc === p) this.proc = null; this.lastCode = code;
      // Any graphics card: if the capture or GPU encoder can't start, fall back automatically and keep recording.
      if (code !== 0 && this.state === 'recording' && Date.now() - started < 6000 && !p.killedOnPurpose) {
        const err = (this.lastErr || buf || '').toLowerCase();
        if (!this.forceGdi && /ddagrab|d3d11|duplicat|dxgi/.test(err) && !this.forceCpu) this.forceGdi = true;
        else if (!this.forceCpu) this.forceCpu = true;
        else if (!this.forceGdi) this.forceGdi = true;
        else return;
        this.segments.pop();
        (this.camSegs || []).forEach((list) => { if (list && list.length > this.segments.length) list.pop(); });
        this.onLog('restarting capture with fallback: ' + (this.forceCpu ? 'cpu ' : '') + (this.forceGdi ? 'gdi' : ''));
        this._startSegment();
        if (this.onFallback) this.onFallback(this.note);
      }
    });
    return p;
  }

  _stopProc() {
    return new Promise((resolve) => {
      const p = this.proc;
      if (!p) return resolve();
      const t = setTimeout(() => { try { p.kill(); } catch (_) {} }, 8000);
      p.once('close', () => { clearTimeout(t); resolve(); });
      p.killedOnPurpose = true;
      try { p.stdin.write('q'); } catch (_) { try { p.kill(); } catch (__) {} }
    });
  }

  start() { this.state = 'recording'; this._startSegment(); return { encoder: this.encoder, note: this.note, size: this.outSize }; }
  async pause() { if (this.state !== 'recording') return; this.state = 'paused'; await this._stopProc(); }
  resume() { if (this.state !== 'paused') return; this.state = 'recording'; this._startSegment(); }
  setAudio(a) { this.audio = a || {}; } // { sys: path, mic: path }
  /** Marker at t seconds into the current part (shown as chapters in players and as ticks in the editor). */
  addMarker(t) { (this.markers = this.markers || []).push({ part: this.partNo || 1, t: Math.max(0, t) }); }
  /** Auto-split: close the current part (finalised in the background) and continue in a new one. */
  async rotate(newAudio) {
    if (this.state !== 'recording') return null;
    await this._stopProc();
    const part = { segs: this.segments, audio: this.audio, n: (this.partNo = (this.partNo || 1)) };
    this.partNo++;
    this.segments = []; this.audio = newAudio || {};
    this._startSegment();
    return this._finalizePart(part, true);
  }

  async stop() {
    if (this.state === 'recording') await this._stopProc();
    this.state = 'finishing';
    const out = await this._finalizePart({ segs: this.segments, audio: this.audio, n: this.partNo || 1 }, !!this.partNo);
    this.camFileOuts = [];
    for (let n = 0; n < (this.camSegs || []).length; n++) { const f = await this._finalizeCam(out, n).catch(() => null); if (f) this.camFileOuts.push(f); }
    this.camFileOut = this.camFileOuts[0] || null;
    this.cleanup();
    this.state = 'idle';
    return out;
  }

  async _finalizePart(part, numbered) {
    const v = this.s.video;
    const ext = v.container || 'mp4';
    let base = expandName(this.s.storage.nameTemplate, { type: 'VID', res: this.outSize });
    if (!this.baseName) this.baseName = base;
    base = numbered ? `${this.baseName}_part${part.n}` : this.baseName;
    const out = uniquePath(this.dir, base, ext);
    const segs = part.segs.filter((f) => fs.existsSync(f) && fs.statSync(f).size > 1024);
    if (!segs.length) throw new Error('Recording failed - no video data. ' + (this.lastErr || ''));
    const list = path.join(this.tmpDir, `list_${part.n}.txt`);
    fs.writeFileSync(list, segs.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
    const ok = (p) => p && fs.existsSync(p) && fs.statSync(p).size > 512;
    const sys = ok(part.audio && part.audio.sys) ? part.audio.sys : null, mic = ok(part.audio && part.audio.mic) ? part.audio.mic : null;
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list];
    const ab = `${v.audioBitrate || 192}k`;
    // apps recorded on their own tracks (Settings → Recording → Also record these apps on their own tracks)
    const apps = Object.keys((part.audio) || {}).filter((k) => /^app\d+$/.test(k) && ok(part.audio[k])).sort();
    let fc = [], maps = ['-map', '0:v'], meta = [];
    let idx = 1;
    const si = sys ? idx++ : 0, mi = mic ? idx++ : 0;
    if (sys) args.push('-i', sys);
    if (mic) args.push('-i', mic);
    const marks = (this.markers || []).filter((m) => m.part === part.n).map((m) => m.t).sort((a, b) => a - b);
    let chapIdx = 0;
    if (marks.length) {
      const pts = [0, ...marks.filter((t) => t > 0.5)];
      const meta = path.join(this.tmpDir, `chapters_${part.n}.txt`);
      fs.writeFileSync(meta, ';FFMETADATA1\n' + pts.map((t, i) => `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${Math.round(t * 1000)}\nEND=${Math.round((pts[i + 1] ?? t + 1) * 1000)}\ntitle=${i === 0 ? 'Start' : 'Marker ' + i}\n`).join(''));
      args.push('-f', 'ffmetadata', '-i', meta); chapIdx = idx++;
    }
    part.markers = marks;
    const micChain = [v.micNoise ? 'afftdn=nr=18:nf=-35' : null, v.micGate ? 'agate=threshold=0.02:ratio=4:attack=5:release=250' : null, v.micLevel ? 'dynaudnorm=f=150:g=15' : null].filter(Boolean).join(',') || 'anull';
    if (sys && mic) {
      fc.push(`[${mi}:a]${micChain},asplit=2[m1][m2]`, `[${si}:a]asplit=2[s1][s2]`, `[s1][m1]amix=inputs=2:normalize=0:dropout_transition=0[mix]`);
      maps.push('-map', '[mix]'); meta.push('-metadata:s:a:0', 'title=System + microphone');
      if (v.separateTracks) { maps.push('-map', '[s2]', '-map', '[m2]'); meta.push('-metadata:s:a:1', 'title=System audio', '-metadata:s:a:2', 'title=Microphone'); }
      else fc.push('[s2]anullsink', '[m2]anullsink');
    } else if (mic) { fc.push(`[${mi}:a]${micChain}[ma]`); maps.push('-map', '[ma]'); meta.push('-metadata:s:a:0', 'title=Microphone'); }
    else if (sys) { maps.push('-map', `${si}:a`); meta.push('-metadata:s:a:0', 'title=System audio'); }
    let tr = meta.filter((x) => /^-metadata:s:a:/.test(x)).length;
    for (const k of apps) {
      args.push('-i', part.audio[k]);
      const ai = idx++, name = (this.appTrackNames || [])[+k.slice(3)] || 'App';
      maps.push('-map', `${ai}:a`); meta.push(`-metadata:s:a:${tr++}`, `title=${name}`);
    }
    if (fc.length) args.push('-filter_complex', fc.join(';'));
    if (chapIdx) args.push('-map_chapters', String(chapIdx));
    args.push(...maps, ...meta, '-c:v', 'copy');
    if (sys || mic || apps.length) args.push('-c:a', 'aac', '-b:a', ab, '-shortest');
    if (ext === 'mp4' || ext === 'mov') args.push('-movflags', '+faststart');
    args.push(out);
    const r = await run(args);
    if (r.code !== 0) throw new Error('Finalizing failed: ' + r.err.slice(-400));
    [sys, mic, ...apps.map((k) => part.audio[k])].forEach((f) => f && fs.rm(f, { force: true }, () => {}));
    segs.forEach((f) => fs.rm(f, { force: true }, () => {}));
    if (this.onPart) this.onPart(out, part.markers || []);
    return out;
  }

  /** The separate webcam file (when switched on): all webcam pieces joined next to the recording. */
  async _finalizeCam(out, n = 0) {
    const segs = ((this.camSegs || [])[n] || []).filter((f) => fs.existsSync(f) && fs.statSync(f).size > 1024);
    if (!segs.length) return null;
    const list = path.join(this.tmpDir, `list_cam${n}.txt`);
    fs.writeFileSync(list, segs.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
    const camOut = uniquePath(path.dirname(out), path.basename(out, path.extname(out)) + (n ? `_webcam${n + 1}` : '_webcam'), 'mp4');
    const r = await run(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', camOut]);
    return r.code === 0 && fs.existsSync(camOut) ? camOut : null;
  }

  cleanup() {
    (this.tmpFiles || []).forEach((f) => fs.rm(f, { force: true }, () => {}));
    fs.rm(this.tmpDir, { recursive: true, force: true }, () => {});
    for (const f of Object.values(this.audio || {})) if (f) fs.rm(f, { force: true }, () => {});
  }
}

// ---------- instant replay buffer (ShadowPlay-style "save the last N seconds") ----------
class ReplayBuffer extends Recorder {
  constructor(opts) { super(opts); this.noCamFile = true; this.seconds = (opts.settings.replay && opts.settings.replay.seconds) || 60; this.segLen = 5; }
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

// ---------- raw frame grab (no watermark), for scrolling capture / OCR / colour picker ----------
async function grabFrame(geo, out, engine) {
  const tryOne = async (eng) => {
    const inp = inputArgs(eng, geo, 30, false, true);
    const vf = (inp.pre || '') + 'format=rgb24';
    return run(['-hide_banner', '-loglevel', 'error', '-y', ...inp.args, '-frames:v', '1', '-vf', vf.replace(/,format=rgb24$/, ',format=rgb24'), '-update', '1', out]);
  };
  let r = await tryOne(engine || 'ddagrab');
  if (r.code !== 0 && !geo.windowTitle) r = await tryOne('gdigrab');
  if (r.code !== 0 || !fs.existsSync(out)) throw new Error('Capture failed: ' + r.err.slice(-300));
  return out;
}
/** Image sequence -> timelapse video. */
async function imagesToVideo(dir, pattern, fps, out, settings) {
  const { enc } = pickEncoder(settings.video.codec || 'hevc', settings.video.accel || 'auto', 1920);
  const hw = /_(nvenc|amf|qsv)$/.test(enc);
  const r = await run(['-hide_banner', '-loglevel', 'error', '-y', '-framerate', String(fps), '-i', path.join(dir, pattern),
    '-vf', `scale=trunc(iw/2)*2:trunc(ih/2)*2,format=${hw ? 'nv12' : 'yuv420p'}`, ...encoderArgs(settings.video, enc, fps), '-movflags', '+faststart', out]);
  if (r.code !== 0) throw new Error('Timelapse video failed: ' + r.err.slice(-300));
  return out;
}

// ---------- auto-zoom: smooth zoom towards each click (re-encode after recording) ----------
async function autoZoom(file, clicks, settings, size) {
  if (!clicks || !clicks.length) return file;
  const [W, H] = String(size || '1920x1080').split('x').map(Number);
  const Z = Math.max(1.2, Math.min(3, settings.video.zoomLevel || 1.8));
  // clicks zoom for about 2 s; live-zoom points (from the zoom hotkey) carry their own length and are thinned out
  const live = clicks.filter((c) => c.live), clk = clicks.filter((c) => !c.live).slice(0, 60);
  const liveList = live.length > 180 ? live.filter((_, i) => i % Math.ceil(live.length / 180) === 0).map((c) => ({ ...c, d: c.d * Math.ceil(live.length / 180) })) : live;
  const list = clk.concat(liveList);
  const env = (c) => `clip((it-${(c.t - 0.35).toFixed(3)})/0.35,0,1)*clip((${(c.t + (c.d || 2.2)).toFixed(3)}-it)/0.35,0,1)`;
  const mx = (arr) => arr.reduce((a, b) => (a ? `max(${a},${b})` : b), '');
  const e = list.map(env);
  const zoomE = `1+${(Z - 1).toFixed(3)}*${mx(e)}`;
  const den = e.join('+');
  const cx = `if(gt(${den},0.0001),(${list.map((c, i) => `${e[i]}*${c.x.toFixed(4)}`).join('+')})/(${den}),0.5)`;
  const cy = `if(gt(${den},0.0001),(${list.map((c, i) => `${e[i]}*${c.y.toFixed(4)}`).join('+')})/(${den}),0.5)`;
  const fps = settings.video.fps || 60;
  const zp = `zoompan=z='${zoomE}':x='max(0,min(iw-iw/zoom,(${cx})*iw-iw/zoom/2))':y='max(0,min(ih-ih/zoom,(${cy})*ih-ih/zoom/2))':d=1:s=${W}x${H}:fps=${fps}`;
  const { enc } = pickEncoder(settings.video.codec || 'hevc', settings.video.accel || 'auto', W);
  const hw = /_(nvenc|amf|qsv)$/.test(enc);
  const tmp = file.replace(/(\.[^.]+)$/, '.zoom$1');
  const script = path.join(os.tmpdir(), `reelix_zoom_${Date.now()}.txt`);
  fs.writeFileSync(script, `[0:v]${zp},format=${hw ? 'nv12' : 'yuv420p'}[v]`);
  const r = await run(['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-filter_complex_script', script, '-map', '[v]', '-map', '0:a?', '-c:a', 'copy',
    ...encoderArgs(settings.video, enc, fps), ...(/\.(mp4|mov)$/i.test(file) ? ['-movflags', '+faststart'] : []), tmp]);
  fs.rm(script, { force: true }, () => {});
  if (r.code !== 0 || !fs.existsSync(tmp)) { fs.rm(tmp, { force: true }, () => {}); throw new Error('Auto-zoom failed: ' + r.err.slice(-300)); }
  fs.renameSync(tmp, file);
  return file;
}

// ---------- background music with auto-ducking: the music drops whenever someone speaks ----------
async function musicMix(file, music, opts = {}, onProgress) {
  const info = await probe(file); if (!info) throw new Error('Could not read the video.');
  const vol = Math.max(0.05, Math.min(1, +opts.volume || 0.25)), ext = path.extname(file), isAudio = /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i.test(file);
  const out = uniquePath(path.dirname(file), path.basename(file, ext) + '_music', ext.slice(1));
  const voice = info.audio ? '[0:a]asplit=2[v1][v2];' : '';
  const fc = info.audio
    ? `${voice}[1:a]aloop=loop=-1:size=2e9,volume=${vol},afade=t=in:d=1.5[m0];[m0][v1]sidechaincompress=threshold=0.02:ratio=9:attack=25:release=450:makeup=1[md];[v2][md]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[a]`
    : `[1:a]aloop=loop=-1:size=2e9,volume=${vol},afade=t=in:d=1.5,atrim=0:${info.duration.toFixed(2)},afade=t=out:st=${Math.max(0, info.duration - 2).toFixed(2)}:d=2[a]`;
  const args = ['-hide_banner', '-y', '-i', file, '-i', music, '-filter_complex', fc, ...(isAudio ? [] : ['-map', '0:v', '-c:v', 'copy']), '-map', '[a]',
    ...(/\.mp3$/i.test(out) ? ['-c:a', 'libmp3lame', '-b:a', '256k'] : /\.wav$/i.test(out) ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '256k']), '-shortest', ...(/\.(mp4|mov|m4a)$/i.test(out) ? ['-movflags', '+faststart'] : []), out];
  const r = await runProgress(args, info.duration, onProgress);
  if (!r || r.code !== 0 || !fs.existsSync(out)) { fs.rm(out, { force: true }, () => {}); throw new Error('Adding the music failed.'); }
  return out;
}
// ---------- audio-only recording: tidy and convert what the app recorded ----------
async function audioFinish(webm, outFile, opts = {}) {
  const af = [opts.noise ? 'afftdn=nr=14:nf=-38' : null, opts.level ? 'dynaudnorm=f=200:g=11' : null, 'alimiter=limit=0.97'].filter(Boolean).join(',');
  const codec = /\.mp3$/i.test(outFile) ? ['-c:a', 'libmp3lame', '-b:a', '256k'] : /\.wav$/i.test(outFile) ? ['-c:a', 'pcm_s16le'] : /\.flac$/i.test(outFile) ? ['-c:a', 'flac'] : ['-c:a', 'aac', '-b:a', '256k'];
  const r = await run(['-hide_banner', '-loglevel', 'error', '-y', '-i', webm, '-vn', '-af', af, '-ar', '48000', ...codec, outFile]);
  if (r.code !== 0 || !fs.existsSync(outFile)) throw new Error('Saving the audio failed: ' + String(r.err || '').slice(-200));
  return outFile;
}

// ---------- silence auto-cut: drops pauses longer than `minGap` seconds ----------
async function silenceCut(file, settings, opts = {}, onProgress) {
  const minGap = Math.max(0.5, +opts.minGap || 1.2), pad = 0.18, noise = opts.noise || '-38dB';
  const info = await probe(file); if (!info || !info.audio) throw new Error('This video has no sound, so there are no silences to remove.');
  const det = await run(['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', `silencedetect=n=${noise}:d=${minGap}`, '-f', 'null', '-']);
  const sil = []; let st = null;
  for (const line of String(det.err || '').split(/\r?\n/)) {
    const a = line.match(/silence_start: (-?[\d.]+)/); if (a) st = Math.max(0, +a[1]);
    const b = line.match(/silence_end: ([\d.]+)/); if (b && st != null) { sil.push([st, +b[1]]); st = null; }
  }
  if (st != null) sil.push([st, info.duration]);
  if (opts.edges) {   // only the quiet part at the very start and the very end
    const head = sil.find(([a]) => a <= 0.05), tail = sil.find(([, b]) => b >= info.duration - 0.05);
    sil.length = 0; if (head) sil.push(head); if (tail && tail !== head) sil.push(tail);
  }
  const keep = []; let cur = 0;
  for (const [a, b] of sil) { const e = a + pad; if (e > cur + 0.05) keep.push([cur, e]); cur = Math.max(cur, b - pad); }
  if (info.duration > cur + 0.05) keep.push([cur, info.duration]);
  const removed = info.duration - keep.reduce((t, [a, b]) => t + (b - a), 0);
  if (!sil.length || removed < 0.5) return { file, removed: 0 };
  const sel = keep.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join('+');
  const fps = info.fps || settings.video.fps || 60;
  const { enc } = pickEncoder(settings.video.codec || 'hevc', settings.video.accel || 'auto', info.w || 1920);
  const hw = /_(nvenc|amf|qsv)$/.test(enc);
  const ext = path.extname(file), out = opts.inPlace ? file.replace(/(\.[^.]+)$/, '.cut$1') : uniquePath(path.dirname(file), path.basename(file, ext) + '_tight', ext.slice(1));
  const script = path.join(os.tmpdir(), `reelix_cut_${Date.now()}.txt`);
  fs.writeFileSync(script, `[0:v]select='${sel}',setpts=N/FRAME_RATE/TB,format=${hw ? 'nv12' : 'yuv420p'}[v];[0:a]aselect='${sel}',asetpts=N/SR/TB[a]`);
  const args = ['-hide_banner', '-y', '-i', file, '-filter_complex_script', script, '-map', '[v]', '-map', '[a]', ...encoderArgs(settings.video, enc, fps),
    '-c:a', 'aac', '-b:a', `${settings.video.audioBitrate || 192}k`, ...(/\.(mp4|mov)$/i.test(out) ? ['-movflags', '+faststart'] : []), out];
  const r = await runProgress(args, info.duration - removed, onProgress);
  fs.rm(script, { force: true }, () => {});
  if (!r || r.code !== 0 || !fs.existsSync(out)) { fs.rm(out, { force: true }, () => {}); throw new Error('Removing silences failed.'); }
  if (opts.inPlace) { fs.renameSync(out, file); return { file, removed }; }
  return { file: out, removed };
}

// ---------- post tools ----------
async function trim(file, start, end) {
  const ext = path.extname(file);
  const out = uniquePath(path.dirname(file), path.basename(file, ext) + '_trim', ext.slice(1));
  const r = await run(['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(start), '-to', String(end), '-i', file, '-c', 'copy', '-avoid_negative_ts', 'make_zero', out]);
  if (r.code !== 0) throw new Error('Trim failed: ' + r.err.slice(-300));
  return out;
}
// Cut the selected part OUT and join the two ends back together (frame-accurate, re-encoded).
async function cutOut(file, start, end, settings, onProgress) {
  const info = await probe(file);
  const s = Math.max(0, +start || 0), e = Math.min(info.duration || (+end || 0), +end || 0);
  if (!(e > s + 0.05)) throw new Error('Select a part to remove first.');
  const keep = [];
  if (s > 0.05) keep.push([0, s]);
  if ((info.duration || e) > e + 0.05) keep.push([e, info.duration || e]);
  if (!keep.length) throw new Error('That would remove the whole clip.');
  const sel = keep.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join('+');
  const v = (settings && settings.video) || {};
  const fps = info.fps || v.fps || 60;
  const { enc } = pickEncoder(v.codec || 'hevc', v.accel || 'auto', info.w || 1920);
  const hw = /_(nvenc|amf|qsv)$/.test(enc);
  const hasAudio = info.audio;
  const ext = path.extname(file), out = uniquePath(path.dirname(file), path.basename(file, ext) + '_cut', ext.slice(1));
  const script = path.join(os.tmpdir(), `reelix_cutout_${Date.now()}.txt`);
  fs.writeFileSync(script, `[0:v]select='${sel}',setpts=N/FRAME_RATE/TB,format=${hw ? 'nv12' : 'yuv420p'}[v]` + (hasAudio ? `;[0:a]aselect='${sel}',asetpts=N/SR/TB[a]` : ''));
  const args = ['-hide_banner', '-y', '-i', file, '-filter_complex_script', script, '-map', '[v]',
    ...(hasAudio ? ['-map', '[a]'] : []), ...encoderArgs(v, enc, fps),
    ...(hasAudio ? ['-c:a', 'aac', '-b:a', `${v.audioBitrate || 192}k`] : []),
    ...(/\.(mp4|mov)$/i.test(out) ? ['-movflags', '+faststart'] : []), out];
  const r = await runProgress(args, keep.reduce((t, [a, b]) => t + (b - a), 0), onProgress);
  fs.rm(script, { force: true }, () => {});
  if (!r || r.code !== 0 || !fs.existsSync(out)) { fs.rm(out, { force: true }, () => {}); throw new Error('Removing the selected part failed.'); }
  return out;
}
async function toGif(file, { fps = 15, width = 800, start = 0, duration = 15 } = {}) {
  const out = uniquePath(path.dirname(file), path.basename(file, path.extname(file)), 'gif');
  const vf = `fps=${fps},scale=${width}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`;
  const r = await run(['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(start), '-t', String(duration), '-i', file, '-filter_complex', vf, out]);
  if (r.code !== 0) throw new Error('GIF export failed: ' + r.err.slice(-300));
  return out;
}
// ---------- probe (ffmpeg -i, no ffprobe needed) ----------
async function probe(file) {
  const r = await run(['-hide_banner', '-i', file]);
  const d = r.err.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  const v = r.err.match(/Stream #\S+.*Video:.*?(\d{2,5})x(\d{2,5})/);
  const f = r.err.match(/(\d+(?:\.\d+)?) fps/);
  return { duration: d ? (+d[1]) * 3600 + (+d[2]) * 60 + parseFloat(d[3]) : 0, w: v ? +v[1] : 0, h: v ? +v[2] : 0,
    fps: f ? parseFloat(f[1]) : 30, audio: /Stream #\S+.*Audio:/.test(r.err),
    chapters: [...r.err.matchAll(/Chapter #\S+: start ([\d.]+)/g)].map((m) => parseFloat(m[1])).filter((t) => t > 0.5) };
}
// h.264 encoder for exports: GPU when available (fast), else x264
function exportEncoder(kbps) {
  const { enc } = pickEncoder('h264', 'auto', 1920);
  if (enc === 'libx264') return kbps ? ['-c:v', 'libx264', '-preset', 'medium', '-b:v', `${kbps}k`, '-maxrate', `${Math.round(kbps * 1.2)}k`, '-bufsize', `${kbps * 2}k`] : ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18'];
  return ['-c:v', enc, ...(kbps ? ['-b:v', `${kbps}k`, '-maxrate', `${Math.round(kbps * 1.1)}k`, '-bufsize', `${kbps * 2}k`] : ['-b:v', '16M', '-maxrate', '24M', '-bufsize', '32M'])];
}

// ---------- export presets: Discord / WhatsApp (size limit), vertical 9:16, YouTube ----------
const EXPORT_PRESETS = {
  discord: { label: 'Discord (under 10 MB)', limitMB: 9.4, suffix: 'discord' },
  whatsapp: { label: 'WhatsApp (under 16 MB)', limitMB: 15, suffix: 'whatsapp' },
  email: { label: 'E-mail (under 20 MB)', limitMB: 19, suffix: 'email' },
  vertical: { label: 'Vertical 9:16 - crop (TikTok, Reels, Shorts)', vertical: 'crop', suffix: 'vertical' },
  verticalFollow: { label: 'Vertical 9:16 - follows the cursor (TikTok, Reels, Shorts)', vertical: 'follow', suffix: 'vertical' },
  verticalBlur: { label: 'Vertical 9:16 - full picture on blurred background', vertical: 'blur', suffix: 'vertical' },
  youtube: { label: 'YouTube (high quality H.264)', youtube: true, suffix: 'youtube' },
};
/** Two recordings next to each other in one video (same height), with the sound of the first. */
// ---------- reframe a screenshot to a social aspect (pad/crop to 9:16, 1:1, 4:5) ----------
const REFRAME = { '9:16': [1080, 1920], '1:1': [1440, 1440], '4:5': [1280, 1600] };
async function reframe(file, aspect, bg, dir) {
  const [CW, CH] = REFRAME[aspect] || REFRAME['9:16'];
  const fw = Math.round(CW * 0.92), fh = Math.round(CH * 0.92);
  const out = uniquePath(dir, path.basename(file, path.extname(file)) + '_' + String(aspect).replace(':', 'x'), 'png');
  let filter;
  if (bg === 'blur') {
    filter = `[0:v]split=2[b][f];[b]scale=${CW}:${CH}:force_original_aspect_ratio=increase,crop=${CW}:${CH},boxblur=40:4,eq=brightness=-0.05[bg];[f]scale=${fw}:${fh}:force_original_aspect_ratio=decrease:flags=lanczos[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,format=rgb24[v]`;
  } else {
    const color = bg === 'white' ? 'white' : bg === 'black' ? 'black' : (/^#?[0-9a-fA-F]{6}$/.test(bg || '') ? '0x' + String(bg).replace('#', '') : 'black');
    filter = `[0:v]scale=${fw}:${fh}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${CW}:${CH}:(ow-iw)/2:(oh-ih)/2:color=${color},setsar=1,format=rgb24[v]`;
  }
  const r = await run(['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-filter_complex', filter, '-map', '[v]', '-frames:v', '1', '-c:v', 'png', '-update', '1', out]);
  if (r.code !== 0 || !fs.existsSync(out)) throw new Error('Reframe failed: ' + (r.err || '').slice(-300));
  return out;
}

async function sideBySide(a, b, onProgress) {
  const [ia, ib] = await Promise.all([probe(a), probe(b)]);
  const h = even(Math.min(1440, ia.h || 1080, ib.h || 1080));
  const out = uniquePath(path.dirname(a), path.basename(a, path.extname(a)) + '_both', 'mp4');
  const r = await runProgress(['-hide_banner', '-loglevel', 'error', '-stats', '-y', '-i', a, '-i', b,
    '-filter_complex', `[0:v]scale=-2:${h}:flags=lanczos,setsar=1[l];[1:v]scale=-2:${h}:flags=lanczos,setsar=1[r];[l][r]hstack=inputs=2:shortest=1,format=yuv420p[v]`,
    '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'copy', '-movflags', '+faststart', out], ia.duration || 0, onProgress);
  if (r.code !== 0) throw new Error('Putting the monitors side by side failed: ' + r.err.slice(-300));
  return out;
}

async function exportPreset(file, id, onProgress) {
  const P = EXPORT_PRESETS[id]; if (!P) throw new Error('Unknown preset');
  const info = await probe(file);
  const out = uniquePath(path.dirname(file), path.basename(file, path.extname(file)) + '_' + P.suffix, 'mp4');
  const args = ['-hide_banner', '-loglevel', 'error', '-stats', '-y', '-i', file];
  let vf = [], enc, aud = ['-c:a', 'aac', '-b:a', '160k', '-ac', '2'];
  if (P.limitMB) {
    const dur = Math.max(1, info.duration);
    const totalK = (P.limitMB * 8192) / dur;           // kbit/s that fit the size
    const aK = totalK > 600 ? 128 : totalK > 250 ? 96 : 48;
    let vK = Math.floor(totalK - aK - 8);
    if (vK < 60) throw new Error(`This video is too long to fit in ${Math.ceil(P.limitMB)} MB. Trim it first (about ${Math.floor((P.limitMB * 8192) / 200)} seconds max).`);
    const maxH = vK > 4000 ? 1080 : vK > 1800 ? 720 : vK > 700 ? 540 : vK > 300 ? 360 : 240;
    if (info.h > maxH) vf.push(`scale=-2:${maxH}:flags=lanczos`);
    if (info.fps > 30 && vK < 2500) vf.push('fps=30');
    enc = ['-c:v', 'libx264', '-preset', 'medium', '-b:v', `${vK}k`, '-maxrate', `${vK}k`, '-bufsize', `${vK * 2}k`];   // CPU for exact size
    aud = ['-c:a', 'aac', '-b:a', `${aK}k`, '-ac', '2'];
  } else if (P.vertical) {
    const W = 1080, H = 1920;
    const sw = Math.round(((info.w || 1920) * H) / (info.h || 1080) / 2) * 2;
    const path_ = P.vertical === 'follow' ? cursorLookup(file) : null;
    if (P.vertical === 'follow' && path_ && path_.length > 3 && sw > W) {
      // smooth camera: follows the cursor with a calm dead zone, never jumps
      const maxX = sw - W, dur = Math.max(info.duration, path_[path_.length - 1].t), step = 0.1;
      let j = 0, cam = Math.min(maxX, Math.max(0, path_[0].x * sw - W / 2)), lines = [];
      for (let t = 0; t <= dur; t += step) {
        while (j < path_.length - 1 && path_[j + 1].t <= t) j++;
        const a = path_[j], b = path_[Math.min(j + 1, path_.length - 1)], k = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
        const cx = (a.x + (b.x - a.x) * k) * sw, left = cam + W * 0.3, right = cam + W * 0.7;
        const want = cx < left ? cx - W * 0.3 : cx > right ? cx - W * 0.7 : cam;
        cam += (Math.min(maxX, Math.max(0, want)) - cam) * 0.12;
        lines.push(`${t.toFixed(2)} crop@follow x ${Math.round(cam)};`);
      }
      const cmd = path.join(os.tmpdir(), `reelix_follow_${Date.now()}.txt`); fs.writeFileSync(cmd, lines.join('\n'));
      vf.push(`scale=${sw}:${H}:flags=lanczos,sendcmd=f='${escPath(cmd)}',crop@follow=${W}:${H}:${Math.round(Math.min(maxX, Math.max(0, path_[0].x * sw - W / 2)))}:0`);
      setTimeout(() => fs.rm(cmd, { force: true }, () => {}), 30 * 60 * 1000);
    } else if (P.vertical === 'crop' || P.vertical === 'follow') vf.push(`scale=-2:${H}:flags=lanczos,crop=${W}:${H}`);
    else { args.push('-filter_complex', `[0:v]split=2[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=40:4,eq=brightness=-0.08[bg];[b]scale=${W}:-2:flags=lanczos[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]`, '-map', '[v]', '-map', '0:a?'); }
    enc = exportEncoder(12000);
  } else if (P.youtube) {
    if (info.h > 2160) vf.push('scale=-2:2160:flags=lanczos');
    enc = exportEncoder(info.h > 1440 ? 45000 : info.h > 1080 ? 24000 : 14000); aud = ['-c:a', 'aac', '-b:a', '384k', '-ar', '48000'];
  }
  if (vf.length) args.push('-vf', vf.concat('format=yuv420p').join(','));
  args.push(...enc, '-pix_fmt', 'yuv420p', ...aud, '-movflags', '+faststart', out);
  const r = await runProgress(args, info.duration, onProgress);
  if (r.code !== 0) throw new Error('Export failed: ' + r.err.slice(-300));
  return out;
}
// run ffmpeg and report 0..1 progress from "time=" lines
function runProgress(args, duration, onProgress) {
  return new Promise((resolve) => {
    const p = spawn(FFMPEG, args, { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => {
      const s = d.toString(); err += s; if (err.length > 20000) err = err.slice(-20000);
      const m = s.match(/time=(\d+):(\d+):([\d.]+)/);
      if (m && duration && onProgress) onProgress(Math.min(1, ((+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3])) / duration));
    });
    p.on('error', (e) => resolve({ code: -1, err: String(e) }));
    p.on('close', (code) => resolve({ code, err }));
  });
}

// ---------- clip editor: keep ranges, cuts, joins, title cards, intro/outro ----------
// spec = { items: [ {type:'video', file, in, out, cuts:[[a,b],...]} | {type:'title', text, sub, seconds, bg, color} ], w, h, fps, name }
async function renderEdit(spec, dir, onProgress) {
  const vids = spec.items.filter((i) => i.type === 'video');
  if (!spec.items.length) throw new Error('Nothing to export.');
  const first = vids.length ? await probe(vids[0].file) : { w: 1920, h: 1080, fps: 30 };
  const W = even(spec.w || first.w || 1920), H = even(spec.h || first.h || 1080), FPS = Math.min(120, Math.round(spec.fps || first.fps || 30));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelix_edit_'));
  const pieces = [];   // [{kind, file, a, b} or title]
  for (const it of spec.items) {
    if (it.type === 'title') { pieces.push(it); continue; }
    const info = await probe(it.file);
    let a = Math.max(0, it.in || 0), b = Math.min(info.duration || 1e9, it.out || info.duration || 0);
    const cuts = (it.cuts || []).map(([x, y]) => [Math.min(x, y), Math.max(x, y)]).filter(([x, y]) => y > x).sort((p, q) => p[0] - q[0]);
    const fx = { speed: Math.max(0.25, Math.min(4, Number(it.speed) || 1)), reverse: !!it.reverse };
    for (const [x, y] of cuts) { if (y <= a || x >= b) continue; if (x > a) pieces.push({ type: 'video', file: it.file, a, b: Math.min(x, b), audio: info.audio, ...fx }); a = Math.max(a, y); }
    if (b - a > 0.05) pieces.push({ type: 'video', file: it.file, a, b, audio: info.audio, ...fx });
  }
  const total = pieces.reduce((s, p) => s + (p.type === 'title' ? (p.seconds || 3) : (p.b - p.a) / (p.speed || 1)), 0) || 1;
  const fit = `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${FPS},format=yuv420p`;
  const enc = exportEncoder(0);
  const font = 'C\\:/Windows/Fonts/segoeuib.ttf';
  let done = 0; const files = [];
  try {
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i], out = path.join(tmp, `p${String(i).padStart(3, '0')}.mp4`);
      let args;
      if (p.type === 'title') {
        const sec = Math.max(0.5, p.seconds || 3);
        const t1 = path.join(tmp, `t${i}a.txt`), t2 = path.join(tmp, `t${i}b.txt`);
        fs.writeFileSync(t1, p.text || '', 'utf8'); fs.writeFileSync(t2, p.sub || '', 'utf8');
        const col = (p.color || '#ffffff').replace('#', '0x'), bg = (p.bg || '#0b1f40').replace('#', '0x');
        const fade = `fade=t=in:st=0:d=0.4,fade=t=out:st=${Math.max(0, sec - 0.4)}:d=0.4`;
        let vf = `drawtext=fontfile='${font}':textfile='${escPath(t1)}':fontcolor=${col}:fontsize=${Math.round(H / 11)}:x=(w-text_w)/2:y=(h-text_h)/2-${p.sub ? Math.round(H / 18) : 0}`;
        if (p.sub) vf += `,drawtext=fontfile='${font}':textfile='${escPath(t2)}':fontcolor=${col}@0.8:fontsize=${Math.round(H / 24)}:x=(w-text_w)/2:y=(h/2)+${Math.round(H / 22)}`;
        args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${bg}:s=${W}x${H}:r=${FPS}:d=${sec}`, '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo`,
          '-vf', `${vf},${fade},format=yuv420p`, '-t', String(sec), ...enc, '-c:a', 'aac', '-b:a', '192k', '-shortest', out];
        done += sec;
      } else {
        const d = p.b - p.a;
        args = ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(p.a), '-t', String(d), '-i', p.file];
        if (!p.audio) args.push('-f', 'lavfi', '-t', String(d), '-i', 'anullsrc=r=48000:cl=stereo');
        // slow motion / fast forward (0.25x-4x) and reverse, per part
        const sp = p.speed || 1, rv = p.reverse && d <= 120;   // reversing holds the part in memory: up to 2 minutes
        const tempo = (x) => { const a = []; while (x > 2) { a.push('atempo=2'); x /= 2; } while (x < 0.5) { a.push('atempo=0.5'); x /= 0.5; } a.push(`atempo=${x.toFixed(4)}`); return a.join(','); };
        const vfx = [rv ? 'reverse' : '', sp !== 1 ? `setpts=PTS/${sp}` : '', fit].filter(Boolean).join(',');
        const afx = [rv ? 'areverse' : '', sp !== 1 ? tempo(sp) : ''].filter(Boolean).join(',');
        args.push('-vf', vfx, '-map', '0:v:0', '-map', p.audio ? '0:a:0' : '1:a:0');
        if (afx) args.push('-af', afx);
        args.push(...enc, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', out);
        done += d / sp;
      }
      const r = await run(args);
      if (r.code !== 0) throw new Error('Editing failed: ' + r.err.slice(-300));
      files.push(out); if (onProgress) onProgress(Math.min(0.95, done / total));
    }
    const list = path.join(tmp, 'list.txt');
    fs.writeFileSync(list, files.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'));
    const out = uniquePath(dir, spec.name || ('Edit_' + new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')), 'mp4');
    const r = await run(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out]);
    if (r.code !== 0) throw new Error('Joining failed: ' + r.err.slice(-300));
    if (onProgress) onProgress(1);
    return out;
  } finally { fs.rm(tmp, { recursive: true, force: true }, () => {}); }
}

async function listWebcams() {
  const r = await run(['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy']);
  const cams = [];
  for (const line of r.err.split(/\r?\n/)) { const m = line.match(/"([^"]+)"\s*\(video\)/); if (m) cams.push(m[1]); }
  return cams;
}

async function thumbnail(file, outPng) {
  // video previews at the video's full resolution, lossless PNG
  const r = await run(['-hide_banner', '-loglevel', 'error', '-y', '-ss', '0.5', '-i', file, '-frames:v', '1', '-vf', "scale=iw:ih:flags=lanczos:in_color_matrix=auto:out_color_matrix=bt709,format=rgb24", '-compression_level', '3', outPng]);
  return r.code === 0 ? outPng : null;
}
/** Full-resolution PNG copy of an image Chromium can't show itself (TIFF, JPEG 2000, ...), for the viewer. */
async function fullPreview(file, outPng) {
  const r = await run(['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-frames:v', '1', '-compression_level', '3', outPng]);
  return r.code === 0 ? outPng : null;
}

let cursorLookup = () => null;
function setCursorLookup(fn) { cursorLookup = fn; }
// ---------- loudness levelling (EBU R128, two passes): YouTube / TikTok -14 LUFS, podcast -16, broadcast -23 ----------
const LOUDNESS = { youtube: { I: -14, TP: -1, label: 'youtube' }, tiktok: { I: -14, TP: -1, label: 'tiktok' }, podcast: { I: -16, TP: -1.5, label: 'podcast' }, broadcast: { I: -23, TP: -2, label: 'broadcast' } };
async function loudnorm(file, target, onProgress) {
  const T = LOUDNESS[target] || LOUDNESS.youtube, info = await probe(file);
  if (!info.audio) throw new Error('This video has no sound to level.');
  const m = await runProgress(['-hide_banner', '-nostats', '-i', file, '-vn', '-af', `loudnorm=I=${T.I}:TP=${T.TP}:LRA=11:print_format=json`, '-f', 'null', '-'], info.duration, (p) => onProgress && onProgress(p * 0.45));
  const j = (m.err.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/) || [])[0];
  if (!j) throw new Error('Could not measure the loudness.');
  const v = JSON.parse(j);
  const af = `loudnorm=I=${T.I}:TP=${T.TP}:LRA=11:measured_I=${v.input_i}:measured_TP=${v.input_tp}:measured_LRA=${v.input_lra}:measured_thresh=${v.input_thresh}:offset=${v.target_offset}:linear=true,aresample=48000`;
  const ext = path.extname(file).slice(1).toLowerCase(), outExt = ['mp4', 'mov', 'mkv'].includes(ext) ? ext : 'mp4';
  const out = uniquePath(path.dirname(file), path.basename(file, path.extname(file)) + '_' + T.label, outExt);
  const r = await runProgress(['-hide_banner', '-loglevel', 'error', '-stats', '-y', '-i', file, '-map', '0:v?', '-map', '0:a:0', '-c:v', 'copy', '-af', af, '-c:a', 'aac', '-b:a', '256k',
    ...(outExt === 'mkv' ? [] : ['-movflags', '+faststart']), out], info.duration, (p) => onProgress && onProgress(0.45 + p * 0.55));
  if (r.code !== 0) throw new Error('Levelling failed: ' + r.err.slice(-300));
  return out;
}
// ---------- blur faces in a video: time ranges with boxes (0-1) found on the PC by renderer/faces.js ----------
async function blurBoxes(file, segs, onProgress, suffix) {
  const info = await probe(file); if (!info.w) throw new Error('This video could not be read.');
  let list = (segs || []).filter((b) => b.b > b.a && b.w > 0 && b.h > 0).slice(0, 400);
  if (!list.length) throw new Error(suffix ? 'Nothing to blur was found in this video.' : 'No faces were found in this video.');
  const W = info.w, H = info.h, rad = Math.max(8, Math.round(Math.min(W, H) / 28));
  const parts = [`[0:v]split=2[base][bt]`, `[bt]boxblur=luma_radius=${rad}:luma_power=3:chroma_radius=${Math.max(4, Math.round(rad / 2))}:chroma_power=2[bl]`, `[bl]split=${list.length}${list.map((_, i) => `[s${i}]`).join('')}`];
  let cur = 'base';
  list.forEach((b, i) => {
    const w = even(Math.max(4, Math.round(b.w * W))), h = even(Math.max(4, Math.round(b.h * H))), x = Math.max(0, Math.min(W - w, Math.round(b.x * W))), y = Math.max(0, Math.min(H - h, Math.round(b.y * H)));
    parts.push(`[s${i}]crop=${w}:${h}:${x}:${y}[c${i}]`, `[${cur}][c${i}]overlay=${x}:${y}:enable='between(t,${b.a.toFixed(2)},${b.b.toFixed(2)})'[v${i}]`);
    cur = `v${i}`;
  });
  const script = path.join(os.tmpdir(), `reelix_faces_${Date.now()}.txt`); fs.writeFileSync(script, parts.join(';\n'));
  const out = uniquePath(path.dirname(file), path.basename(file, path.extname(file)) + (suffix || '_faces_blurred'), 'mp4');
  const r = await runProgress(['-hide_banner', '-loglevel', 'error', '-stats', '-y', '-i', file, '-filter_complex_script', script, '-map', `[${cur}]`, '-map', '0:a?', ...exportEncoder(0), '-c:a', 'copy', '-movflags', '+faststart', out], info.duration, onProgress);
  fs.rm(script, { force: true }, () => {});
  if (r.code !== 0) throw new Error('Blurring failed: ' + r.err.slice(-300));
  return out;
}
module.exports = { sideBySide, blurBoxes, loudnorm, LOUDNESS, setCursorLookup, musicMix, audioFinish, silenceCut, probe, exportPreset, EXPORT_PRESETS, renderEdit, runProgress, escPath, grabFrame, imagesToVideo, autoZoom, encoderArgs, run, FFMPEG, RESOLUTIONS, IMAGE_FORMATS, detectEncoders, pickEncoder, screenshot, reframe, Recorder, ReplayBuffer, thumbnail, fullPreview, trim, cutOut, toGif, listWebcams, expandName, uniquePath, even };
