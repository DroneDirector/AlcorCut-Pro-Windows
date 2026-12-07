// Reelix Pro - crosshair overlay: a small see-through, click-through window in the middle of the screen.
// It never touches the game (no injection), and by default it is hidden from recordings and streams.
'use strict';
const { BrowserWindow, screen } = require('electron');
const path = require('path');
let win = null, ctx = null;

function cfg() { return ctx.settings().crosshair || {}; }
function show() {
  const c = cfg(), size = 200;
  const d = (c.display === 'cursor' ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) : screen.getPrimaryDisplay()).bounds;
  const x = Math.round(d.x + d.width / 2 - size / 2 + (c.offsetX || 0)), y = Math.round(d.y + d.height / 2 - size / 2 + (c.offsetY || 0));
  if (win && !win.isDestroyed()) { win.setBounds({ x, y, width: size, height: size }); win.webContents.send('crosshair', c); ctx.protect(win, () => !c.inRecording); return; }
  win = new BrowserWindow({ x, y, width: size, height: size, frame: false, transparent: true, resizable: false, movable: false, focusable: false, alwaysOnTop: true,
    skipTaskbar: true, hasShadow: false, show: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: true } });
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, 'screen-saver');
  ctx.protect(win, () => !cfg().inRecording);
  win.loadFile(path.join(__dirname, 'renderer', 'crosshair.html'));
  win.once('ready-to-show', () => { if (win && !win.isDestroyed()) { win.showInactive(); win.webContents.send('crosshair', cfg()); } });
  win.on('closed', () => { win = null; });
}
function hide() { if (win && !win.isDestroyed()) win.destroy(); win = null; }
function apply() { if (cfg().enabled) show(); else hide(); }
function toggle() { const s = ctx.settings(); s.crosshair = s.crosshair || {}; ctx.patch('crosshair.enabled', !s.crosshair.enabled); }
function init(c) { ctx = c; setTimeout(apply, 3000); }
module.exports = { init, apply, toggle };
