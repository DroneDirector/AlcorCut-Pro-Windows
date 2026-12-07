// Reelix Pro - network ping / packet loss and graphics card temperature, measured only while something shows them.
// Ping: a quick connection to a well-known server every 2 s (works in every Windows language, no admin).
// GPU temperature and clock: NVIDIA cards through nvidia-smi, which comes with the NVIDIA driver.
'use strict';
const net = require('net');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

let want = new Set(), pingT = null, gpuT = null, stopT = null;
const pings = [];          // [time, ms | null]
let gpu = null;           // { temp, clock, name }
const HOSTS = [['1.1.1.1', 443], ['8.8.8.8', 443]];

function pingOnce() {
  const [host, port] = HOSTS[0], t0 = process.hrtime.bigint();
  const s = net.connect({ host, port });
  let done = false;
  const end = (ok) => { if (done) return; done = true; s.destroy(); pings.push([Date.now(), ok ? Number(process.hrtime.bigint() - t0) / 1e6 : null]); if (pings.length > 60) pings.shift(); };
  s.setTimeout(1500, () => end(false)); s.once('connect', () => end(true)); s.once('error', () => end(false));
}
const SMI = ['C:\\Windows\\System32\\nvidia-smi.exe', 'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe'];
function gpuOnce() {
  const exe = SMI.find((p) => { try { return fs.existsSync(p); } catch (_) { return false; } });
  if (!exe) { gpu = { none: true }; return; }
  execFile(exe, ['--query-gpu=temperature.gpu,clocks.gr,name', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 4000 }, (e, out) => {
    if (e || !out) { gpu = { none: true }; return; }
    const [t, c, ...n] = String(out).split('\n')[0].split(',').map((x) => x.trim());
    gpu = { temp: Number(t) || null, clock: Number(c) || null, name: n.join(',') };
  });
}

function start() {
  if (!pingT) { pingOnce(); pingT = setInterval(pingOnce, 2000); }
  if (!gpuT && process.platform === 'win32') { gpuOnce(); gpuT = setInterval(() => { if (!(gpu && gpu.none)) gpuOnce(); }, 3000); }
}
function stop() { clearInterval(pingT); clearInterval(gpuT); pingT = gpuT = null; pings.length = 0; }
function need(tag, on) {
  if (on) want.add(tag); else want.delete(tag);
  clearTimeout(stopT);
  if (want.size) start(); else stopT = setTimeout(() => { if (!want.size) stop(); }, 5000);
}
function get() {
  const now = Date.now(), last = pings.filter((p) => now - p[0] < 60000), ok = last.filter((p) => p[1] != null);
  const recent = ok.slice(-5).map((p) => p[1]);
  return {
    ping: recent.length ? Math.round(recent.reduce((a, b) => a + b, 0) / recent.length) : null,
    jitter: recent.length > 1 ? Math.round(Math.max(...recent) - Math.min(...recent)) : null,
    loss: last.length >= 5 ? Math.round((100 * (last.length - ok.length)) / last.length) : null,
    gpuTemp: gpu && !gpu.none ? gpu.temp : null, gpuClock: gpu && !gpu.none ? gpu.clock : null, gpuName: gpu && gpu.name, gpuNone: !!(gpu && gpu.none),
  };
}
module.exports = { need, get };
