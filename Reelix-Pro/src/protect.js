// One switch for whether Reelix's own on-screen overlays show up in recordings, screenshots and streams.
// 'each' = every overlay follows its own setting (default), 'hide' = none are captured, 'show' = all are captured.
'use strict';
let getSettings = () => ({ general: {} });
const wins = new Map();   // BrowserWindow -> function giving that overlay's own default (true = hidden from capture)

function mode() { const m = (getSettings().general || {}).overlayCapture; return m === 'hide' || m === 'show' ? m : 'each'; }
function hiddenFor(own) { const m = mode(); return m === 'hide' ? true : m === 'show' ? false : !!own(); }
function apply(win, own) {
  if (!win || win.isDestroyed()) return win;
  const fn = typeof own === 'function' ? own : () => !!own;
  wins.set(win, fn);
  try { win.setContentProtection(hiddenFor(fn)); } catch (_) {}
  win.once('closed', () => wins.delete(win));
  return win;
}
function refresh() { for (const [w, fn] of wins) { if (w.isDestroyed()) { wins.delete(w); continue; } try { w.setContentProtection(hiddenFor(fn)); } catch (_) {} } }
module.exports = { init(gs) { getSettings = gs; }, apply, refresh, mode };
