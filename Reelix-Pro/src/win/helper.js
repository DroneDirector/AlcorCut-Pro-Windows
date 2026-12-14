// Talks to helper.ps1 (one long-running PowerShell), so Windows-only bits need no native modules.
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const readline = require('readline');

let ps = null, seq = 0;
const waiting = new Map();
function start() {
  if (ps) return ps;
  const script = path.join(__dirname, 'helper.ps1').replace('app.asar', 'app.asar.unpacked');
  ps = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true });
  readline.createInterface({ input: ps.stdout }).on('line', (l) => {
    let m; try { m = JSON.parse(l.replace(/^\uFEFF/, '')); } catch (_) { return; }
    const w = waiting.get(m.id); if (!w) return;
    waiting.delete(m.id); clearTimeout(w.t);
    m.ok ? w.res(m.data) : w.rej(new Error(m.error || 'helper error'));
  });
  ps.on('exit', () => { ps = null; for (const w of waiting.values()) w.rej(new Error('helper stopped')); waiting.clear(); });
  return ps;
}
function call(cmd, args = {}, timeout = 20000) {
  if (process.platform !== 'win32') return Promise.reject(new Error('Windows only'));
  start();
  const id = ++seq;
  return new Promise((res, rej) => {
    const t = setTimeout(() => { waiting.delete(id); rej(new Error('helper timed out')); }, timeout);
    waiting.set(id, { res, rej, t });
    ps.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n');
  });
}
module.exports = {
  foreground: () => call('fg', {}, 4000).catch(() => ({ title: '', process: '' })),
  scroll: (x, y, clicks, horiz) => call('scroll', { x, y, clicks, horiz: horiz ? 1 : 0 }, 8000),
  gpu: () => call('gpu', {}, 6000).catch(() => null),
  winRect: (title, front, proc) => call('winrect', { title, front: !!front, process: proc || '' }, 8000).catch(() => ({ found: false })),
  windows: () => call('windows', {}, 7000).then((d) => d.windows || []).catch(() => []),
  ocr: (p) => call('ocr', { path: p }, 60000).then((d) => d.text || ''),
  ocrBoxes: (p) => call('ocrboxes', { path: p }, 60000).then((d) => d.words || []),
  apps: () => call('apps', {}, 10000).then((d) => d.apps || []).catch(() => []),
  privRects: (names) => call('privrects', { names }, 6000).then((d) => d.rects || []).catch(() => []),
  rootPid: (name) => call('rootpid', { name }, 10000).then((d) => d.pid || 0).catch(() => 0),
  /** Capture one app's sound (mode 'include') or everything except one app ('exclude') to a WAV file. */
  appAudio(pid, mode, out) {
    if (process.platform !== 'win32') return null;
    const script = path.join(__dirname, 'appaudio.ps1').replace('app.asar', 'app.asar.unpacked');
    const p = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-ProcessId', String(pid), '-Mode', mode, '-Out', out], { windowsHide: true });
    let err = '';
    const done = new Promise((res) => p.on('close', () => res()));
    readline.createInterface({ input: p.stdout }).on('line', (l) => { if (l.startsWith('error:')) err = l.slice(6).trim(); });
    const cmd = (c) => { try { p.stdin.write(c + '\n'); } catch (_) {} };
    return { pause: () => cmd('pause'), resume: () => cmd('resume'),
      end() { cmd('stop'); setTimeout(() => { try { p.kill(); } catch (_) {} }, 8000); return done; }, done, error: () => err };
  },
};
