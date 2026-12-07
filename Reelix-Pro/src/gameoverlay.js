// Reelix Pro - in-game overlay (opened with a hotkey, Alt+G by default).
// Built to cost the game as little as possible: the window only exists while the overlay is open and is
// destroyed when it closes, it has no blur or animations, and it only updates once every 1.5 seconds.
'use strict';
const { BrowserWindow, ipcMain, screen, shell } = require('electron');
const { execFile } = require('child_process');
const path = require('path');

let ctx = null, ov = null, timer = null, sysPrev = null, gpuAt = 0, gpuVal = null, recentCache = null, recentAt = 0;

// other overlays that draw over games (process name without .exe → what the user knows it as)
const OTHERS = {
  'nvidia overlay': 'NVIDIA overlay (NVIDIA app / GeForce Experience)', 'nvidia share': 'NVIDIA GeForce Experience overlay',
  'amdrsserv': 'AMD Radeon overlay', 'amdrssrcext': 'AMD Radeon overlay', 'radeonsoftware': 'AMD Radeon Software overlay',
  'gamebar': 'Xbox Game Bar', 'gamebarftserver': 'Xbox Game Bar',
  'gameoverlayui': 'Steam overlay', 'overwolf': 'Overwolf', 'rtss': 'RivaTuner / MSI Afterburner overlay', 'msiafterburner': 'MSI Afterburner',
  'discordoverlayhost': 'Discord overlay', 'medal': 'Medal overlay', 'outplayed': 'Outplayed overlay', 'razercortex': 'Razer Cortex overlay',
};
function running() {
  return new Promise((res) => execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 8000 }, (e, out) => {
    if (e || !out) return res([]);
    res(out.split(/\r?\n/).map((l) => (l.split('","')[0] || '').replace(/^"/, '').replace(/\.exe$/i, '').toLowerCase()).filter(Boolean));
  }));
}
async function otherOverlays() {
  if (process.platform !== 'win32') return [];
  const procs = new Set(await running()), found = new Map();
  for (const [p, name] of Object.entries(OTHERS)) if (procs.has(p)) found.set(name, [...(found.get(name) || []), p]);
  return [...found].map(([name, procs]) => ({ name, procs }));
}
function closeOthers(list) {
  const procs = [...new Set((list || []).flatMap((o) => o.procs || []))].filter((p) => Object.prototype.hasOwnProperty.call(OTHERS, p));
  return Promise.all(procs.map((p) => new Promise((res) => execFile('taskkill', ['/im', p + '.exe', '/f'], { windowsHide: true, timeout: 8000 }, (e) => res({ p, ok: !e })))));
}

function cpu() {
  const c = require('os').cpus(); let idle = 0, tot = 0; for (const x of c) { for (const k in x.times) tot += x.times[k]; idle += x.times.idle; }
  const now = { idle, tot }, p = sysPrev; sysPrev = now;
  return p ? Math.max(0, Math.min(100, Math.round(100 * (1 - (now.idle - p.idle) / Math.max(1, now.tot - p.tot))))) : null;
}

async function state(full) {
  const S = ctx.settings(), os = require('os');
  if (Date.now() - gpuAt > 4500) { gpuAt = Date.now(); ctx.gpu().then((g) => { gpuVal = g && g.gpu != null ? g.gpu : null; }).catch(() => {}); }
  const r = ctx.recState(), b = ctx.boosterState(), live = ctx.liveState();
  const st = {
    sys: { cpu: cpu(), ram: Math.round(100 * (1 - os.freemem() / os.totalmem())), gpu: gpuVal },
    game: ctx.fps.get(), net: ctx.sensors.get(), crosshair: !!(S.crosshair && S.crosshair.enabled), rec: r, replay: !!(S.replay && S.replay.enabled),
    perf: { enabled: !!S.perf.enabled, place: S.perf.place || 'bar', show: S.perf.show || {} },
    booster: { ...b, auto: !!(S.booster && S.booster.auto) }, live,
    sound: { capture: S.general.captureSound, record: S.general.recordSound },
    general: { notifications: S.general.notifications !== false, opacity: S.general.overlayOpacity ?? 30, hotkey: (S.hotkeys && S.hotkeys.gameOverlay) || '' },
    launch: (() => { const l = (S.booster && S.booster.launch) || {}; const g = (l.games || []).find((x) => x.id === l.active); return { enabled: !!l.enabled, active: g ? g.name : '' }; })(),
  };
  if (full) {
    if (!recentCache || Date.now() - recentAt > 20000) { recentAt = Date.now(); try { recentCache = (await ctx.recent()).slice(0, 8).map((f) => ({ file: f.file, type: f.type, name: path.basename(f.file), thumb: f.thumb || '' })); } catch (_) { recentCache = []; } }
    st.recent = recentCache;
  }
  return st;
}
function push() { if (ov && !ov.isDestroyed()) state(false).then((s) => { if (ov && !ov.isDestroyed()) ov.webContents.send('go-state', s); }).catch(() => {}); }

function open() {
  if (ov && !ov.isDestroyed()) return;
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
  ov = new BrowserWindow({ x: d.x, y: d.y, width: d.width, height: d.height, frame: false, transparent: true, resizable: false, movable: false, alwaysOnTop: true,
    skipTaskbar: true, hasShadow: false, fullscreenable: false, show: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: true, spellcheck: false } });
  ov.setAlwaysOnTop(true, 'screen-saver');
  ctx.protect(ov);                          // never visible in recordings, screenshots or the stream
  ov.loadFile(path.join(__dirname, 'renderer', 'gameoverlay.html'), { query: { accent: ctx.settings().general.accent || '', opacity: String(ctx.settings().general.overlayOpacity ?? 30) } });
  ov.once('ready-to-show', () => { if (ov && !ov.isDestroyed()) { ov.show(); ov.focus(); } });
  ctx.fps.need('overlay', true); ctx.sensors.need('overlay', true);
  ov.on('closed', () => { ctx.fps.need('overlay', false); ctx.sensors.need('overlay', false); ov = null; clearInterval(timer); timer = null; sysPrev = null; recentCache = null; ctx.hotkeys(); });   // shortcuts back to normal
  clearInterval(timer); timer = setInterval(push, 1500);
  ctx.hotkeys();   // only the overlay key stays active while open
}
function close() { const was = !!(ov && !ov.isDestroyed()); if (was) ov.destroy(); ov = null; clearInterval(timer); timer = null; if (was) ctx.hotkeys(); }
function toggle() { if (ov && !ov.isDestroyed()) close(); else open(); }

function init(c) {
  ctx = c;
  ipcMain.handle('go-state', () => state(true));
  ipcMain.handle('go-others', () => otherOverlays());
  ipcMain.handle('go-close-others', async (_e, list) => { await closeOthers(list); await new Promise((r) => setTimeout(r, 800)); return otherOverlays(); });
  ipcMain.on('go-close', () => close());
  ipcMain.handle('go-act', async (_e, a, v) => {
    const S = ctx.settings();
    switch (a) {
      case 'record': case 'pause': case 'screenshot': case 'region': case 'replay': case 'marker': case 'windowShot': case 'micMute': case 'nextScene': case 'prevScene': ctx.runAction(a); break;
      case 'live': if (ctx.liveState().on) ctx.studio('liveEnd'); else ctx.runAction('live'); break;
      case 'boost': if (ctx.booster.active()) await ctx.booster.restore(); else await ctx.booster.boost({}); break;
      case 'perf': ctx.patch('perf.enabled', !S.perf.enabled); if (!S.perf.enabled && (S.perf.place || 'bar') === 'bar') ctx.patch('perf.place', 'tl'); break;
      case 'perfPlace': ctx.patch('perf.place', String(v)); break;
      case 'perfShow': ctx.patch('perf.show.' + String(v.k), !!v.on); break;
      case 'replayToggle': ctx.patch('replay.enabled', !(S.replay && S.replay.enabled)); break;
      case 'launchToggle': ctx.patch('booster.launch.enabled', !(S.booster.launch && S.booster.launch.enabled)); break;
      case 'autoBoost': ctx.patch('booster.auto', !S.booster.auto); break;
      case 'notifications': ctx.patch('general.notifications', !(S.general.notifications !== false)); break;
      case 'sounds': ctx.patch('general.captureSound', S.general.captureSound === -1 ? 0 : -1); ctx.patch('general.recordSound', S.general.recordSound === -1 ? 0 : -1); break;
      case 'crosshair': ctx.patch('crosshair.enabled', !(S.crosshair && S.crosshair.enabled)); break;
      case 'opacity': ctx.patch('general.overlayOpacity', Math.max(10, Math.min(90, Number(v) || 30))); break;
      case 'open': if (v && typeof v === 'string' && recentCache && recentCache.some((f) => f.file === v)) shell.openPath(v); break;
      case 'showFile': if (v && recentCache && recentCache.some((f) => f.file === v)) shell.showItemInFolder(v); break;
      case 'fpsAllow': { const r = await ctx.fps.allow(); setTimeout(push, 250); return r; }
      case 'openApp': close(); ctx.showApp(String(v || '')); break;
    }
    setTimeout(push, 250);
    return true;
  });
}
module.exports = { init, toggle, close, isOpen: () => !!(ov && !ov.isDestroyed()) };
