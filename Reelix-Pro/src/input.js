// Global mouse/keyboard events (uiohook, MIT) for click rings, keystroke labels, spotlight and auto-zoom.
'use strict';
const { screen } = require('electron');
let hook = null, keyNames = null, started = false;
const listeners = new Set();

function load() {
  if (hook) return hook;
  try {
    const m = require('uiohook-napi');
    hook = m.uIOhook;
    keyNames = {};
    for (const [name, code] of Object.entries(m.UiohookKey)) keyNames[code] = name;
  } catch (e) { hook = null; }
  return hook;
}
const MOD = { Ctrl: 'Ctrl', CtrlRight: 'Ctrl', Shift: 'Shift', ShiftRight: 'Shift', Alt: 'Alt', AltRight: 'Alt', Meta: 'Win', MetaRight: 'Win' };
const NICE = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: 'Space', Enter: 'Enter', Escape: 'Esc', Backspace: '⌫', Tab: 'Tab', Delete: 'Del', PrintScreen: 'PrtSc' };

function dip(p) { try { return process.platform === 'win32' ? screen.screenToDipPoint(p) : p; } catch (_) { return p; } }
function emit(e) { for (const l of listeners) l(e); }

function startHook() {
  if (started || !load()) return !!hook;
  let lastMove = 0;
  hook.on('mousemove', (e) => { const t = Date.now(); if (t - lastMove < 14) return; lastMove = t; const p = dip({ x: e.x, y: e.y }); emit({ type: 'move', x: p.x, y: p.y }); });
  hook.on('mousedown', (e) => { const p = dip({ x: e.x, y: e.y }); emit({ type: 'click', x: p.x, y: p.y, button: e.button }); });
  hook.on('keydown', (e) => {
    const n = keyNames[e.keycode] || ''; if (!n || MOD[n]) return;
    const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Win'].filter(Boolean);
    const k = NICE[n] || n.replace(/^Numpad/, 'Num ');
    // Plain letters while typing are shown too, but grouped by the overlay.
    emit({ type: 'key', label: [...mods, k.length === 1 ? k.toUpperCase() : k].join(' + ') });
  });
  try { hook.start(); started = true; } catch (_) { started = false; }
  return started;
}
module.exports = {
  available: () => !!load(),
  subscribe(fn) { listeners.add(fn); startHook(); return () => listeners.delete(fn); },
  stop() { if (listeners.size) return; if (started && hook) { try { hook.stop(); } catch (_) {} started = false; hook.removeAllListeners && hook.removeAllListeners(); } },
};
