// Reelix Pro - real game frame rate, measured with Intel PresentMon (MIT licence, bundled as win/presentmon.exe).
// It only runs while something needs it (in-game overlay open, stats overlay showing game FPS, Booster page),
// and it measures the app in front: frames per second, the 1 % low and the average frame time.
// Windows only lets members of "Performance Log Users" (or admins) measure frames; Reelix can add the user
// to that group once, with one Windows admin prompt.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

let ctx = null, proc = null, want = new Set(), cols = null, frames = new Map(), fgName = '', fgTimer = null, result = null, status = 'off', stopT = null;
const exe = () => path.join(__dirname, 'win', 'presentmon.exe').replace('app.asar', 'app.asar.unpacked');
const available = () => process.platform === 'win32' && fs.existsSync(exe());

function start() {
  if (proc || !available()) { if (!available()) status = 'missing'; return; }
  status = 'starting'; cols = null; frames = new Map();
  proc = spawn(exe(), ['--output_stdout', '--no_console_stats', '--v1_metrics', '--session_name', 'ReelixFPS', '--stop_existing_session',
    '--exclude', 'dwm.exe', '--exclude', 'Reelix Pro.exe'], { windowsHide: true });
  let errText = '';
  proc.stderr.on('data', (d) => { errText += d; if (errText.length > 4000) errText = errText.slice(-2000); });
  readline.createInterface({ input: proc.stdout }).on('line', (l) => {
    if (!cols) { if (/Application/.test(l) && /MsBetweenPresents/.test(l)) { const c = l.split(','); cols = { app: c.indexOf('Application'), pid: c.indexOf('ProcessID'), ms: c.indexOf('MsBetweenPresents') }; status = 'on'; } return; }
    const c = l.split(','); const app = (c[cols.app] || '').replace(/\.exe$/i, '').toLowerCase(), ms = parseFloat(c[cols.ms]);
    if (!app || !(ms > 0) || ms > 1000) return;
    let a = frames.get(app); if (!a) frames.set(app, (a = []));
    a.push([Date.now(), ms]); if (a.length > 4000) a.splice(0, a.length - 3000);
  });
  proc.on('close', (code) => {
    proc = null;
    if (status !== 'off') status = /access|denied|elevat|privilege|permission|administrator|Performance Log Users/i.test(errText) || code === 5 ? 'permission' : 'error';
    if (status === 'error' && errText) ctx.log('fps: ' + errText.trim().split('\n').slice(-1)[0].slice(0, 200));
  });
  clearInterval(fgTimer);
  fgTimer = setInterval(async () => { const f = await ctx.foreground().catch(() => null); if (f && f.process) fgName = String(f.process).toLowerCase(); compute(); }, 1000);
}
function stop() { clearInterval(fgTimer); fgTimer = null; if (proc) { status = 'off'; try { proc.kill(); } catch (_) {} } proc = null; frames = new Map(); result = null; }

let lastGame = '';
const SELF = /^(reelix pro|explorer|searchhost|startmenuexperiencehost|shellexperiencehost|applicationframehost|textinputhost)$/;
function compute() {
  const now = Date.now();
  if (fgName && !SELF.test(fgName) && frames.has(fgName)) lastGame = fgName;
  const name = SELF.test(fgName) || !frames.has(fgName) ? lastGame : fgName;
  const a = name && frames.get(name);
  if (!a) { result = null; return; }
  const recent = a.filter((x) => now - x[0] < 2000); frames.set(name, recent);
  if (recent.length < 5) { result = null; return; }
  const ms = recent.map((x) => x[1]), avg = ms.reduce((s, v) => s + v, 0) / ms.length;
  const sorted = ms.slice().sort((x, y) => y - x), worst = sorted.slice(0, Math.max(1, Math.floor(sorted.length / 100)));
  const low = 1000 / (worst.reduce((s, v) => s + v, 0) / worst.length);
  result = { app: name, fps: Math.round(1000 / avg), low: Math.round(low), ms: Math.round(avg * 10) / 10, at: now };
}

/** something wants game FPS (tag) on or off; PresentMon runs only while at least one wants it */
function need(tag, on) {
  if (on) want.add(tag); else want.delete(tag);
  clearTimeout(stopT);
  if (want.size) start(); else stopT = setTimeout(() => { if (!want.size) stop(); }, 3000);
}
const history = [];   // [time, app, fps] once a second
setInterval(() => { if (result && Date.now() - result.at < 3000) { history.push([Date.now(), result.app, result.fps]); if (history.length > 120) history.shift(); } }, 1000);
function average(app, seconds) { const t = Date.now() - seconds * 1000, v = history.filter((h) => h[0] >= t && (!app || h[1] === app)).map((h) => h[2]); return v.length >= 3 ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; }
function get() { return { status: available() ? status : 'missing', ...(result && Date.now() - result.at < 3000 ? result : {}) }; }

/** adds this Windows user to "Performance Log Users" (by its fixed SID, so it works in any Windows language) */
function allow() {
  if (process.platform !== 'win32') return Promise.resolve({ error: 'Windows only.' });
  const user = `${process.env.USERDOMAIN || ''}\\${process.env.USERNAME || ''}`.replace(/'/g, "''");
  const script = path.join(require('os').tmpdir(), 'reelix_fps_allow.ps1');
  fs.writeFileSync(script, `try { Add-LocalGroupMember -SID 'S-1-5-32-559' -Member '${user}' -ErrorAction Stop } catch [Microsoft.PowerShell.Commands.MemberExistsException] { exit 0 } catch { exit 1 }\r\nexit 0\r\n`);
  const cmd = `$p = Start-Process powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','"${script.replace(/'/g, "''")}"'; exit $p.ExitCode`;
  return new Promise((res) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true });
    let err = ''; p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => { fs.rm(script, { force: true }, () => {});
      res(code === 0 && !err.trim() ? { ok: true } : { error: /cancel|abgebrochen|annul/i.test(err) ? 'Windows permission was not given.' : 'Could not change the Windows setting.' }); });
  });
}

function init(c) { ctx = c; }
module.exports = { init, need, get, allow, available, average };
