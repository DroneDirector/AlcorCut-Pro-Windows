// Reelix Pro - live streaming engine.
// The studio (renderer) composes the scene and sends a high-bitrate intermediate stream (Matroska, H.264 + Opus)
// to FFmpeg here, which encodes one output per destination with that platform's own limits and pushes it over RTMP(S).
'use strict';
const { ipcMain, desktopCapturer, dialog, app } = require('electron');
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

let ff = null, stats = {}, send = () => {}, startedAt = 0, outputsInfo = [];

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
    if (m) { const dr = buf.match(/drop=\s*(\d+)/); stats = { frame: +m[1], fps: +m[2], bitrate: m[3], speed: m[4], dropped: dr ? +dr[1] : 0, time: Date.now() - startedAt }; buf = ''; send('stream-stats', stats); }
    if (/error|failed|refused|denied|invalid|unauthor|forbidden/i.test(t)) errTail = (errTail + t).slice(-1200);
    if (buf.length > 6000) buf = buf.slice(-2000);
  });
  ff.stdin.on('error', () => {});
  ff.on('close', (code) => {
    const wasPurpose = ff && ff.stopping;
    ff = null;
    send('stream-ended', { code, error: !wasPurpose && code !== 0 ? (errTail || 'The stream stopped.').trim().split('\n').slice(-3).join(' ') : null });
  });
  return { ok: true, outputs: outputsInfo };
}
function stop() { if (!ff) return; ff.stopping = true; try { ff.stdin.end(); } catch (_) {} setTimeout(() => { if (ff) try { ff.kill(); } catch (_) {} }, 6000); }

function init(ctx) {
  send = ctx.send;
  const STUDIO = () => path.join(app.getPath('userData'), 'studio.json');
  ipcMain.handle('desktop-sources', async () => (await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: false }))
    .filter((s) => s.name !== 'Reelix Pro').map((s) => ({ id: s.id, name: s.name, type: s.id.startsWith('screen') ? 'screen' : 'window', thumb: s.thumbnail.toDataURL() })));
  ipcMain.handle('studio-get', () => { try { return JSON.parse(fs.readFileSync(STUDIO(), 'utf8')); } catch (_) { return null; } });
  ipcMain.handle('studio-save', (_e, s) => { fs.writeFileSync(STUDIO(), JSON.stringify(s)); return true; });
  ipcMain.handle('pick-media', async (_e, kind) => {
    const filters = kind === 'image' ? [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'] }] : [{ name: 'Video', extensions: ['mp4', 'webm', 'mov', 'mkv'] }];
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
module.exports = { init, PLATFORMS, isLive: () => !!ff };
