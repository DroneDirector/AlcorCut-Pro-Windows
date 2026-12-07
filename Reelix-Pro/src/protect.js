// One switch for Reelix's own on-screen overlays:
// 'each' = every overlay follows its own setting (default), 'hide' = none are captured,
// 'show' = all are captured, 'off' = none are captured AND the hideable ones are not shown on screen either.
'use strict';
let getSettings = () => ({ general: {} });
const wins = new Map();   // BrowserWindow -> { own, hideable, interactive }

function mode() { const m = (getSettings().general || {}).overlayCapture; return ['hide', 'show', 'off'].includes(m) ? m : 'each'; }
function hiddenFor(own) { const m = mode(); return m === 'hide' || m === 'off' ? true : m === 'show' ? false : !!own(); }
function set(win, o) {
  try { win.setContentProtection(hiddenFor(o.own)); } catch (_) {}
  if (!o.hideable) return;
  const gone = mode() === 'off';
  try { win.setOpacity(gone ? 0 : 1); } catch (_) {}
  if (o.interactive) { try { win.setIgnoreMouseEvents(gone); } catch (_) {} }
}
/** opts.hideable: may disappear from the screen in 'off' mode; opts.interactive: takes clicks when visible */
function apply(win, own, opts = {}) {
  if (!win || win.isDestroyed()) return win;
  const o = { own: typeof own === 'function' ? own : () => !!own, hideable: !!opts.hideable, interactive: !!opts.interactive };
  wins.set(win, o); set(win, o);
  win.once('closed', () => wins.delete(win));
  return win;
}
function refresh() { for (const [w, o] of wins) { if (w.isDestroyed()) { wins.delete(w); continue; } set(w, o); } }
module.exports = { init(gs) { getSettings = gs; }, apply, refresh, mode };
