// Reelix Pro - opt-in anonymous usage statistics.
// Off by default. When the user turns it on, Reelix counts how often each feature is used per day
// (numbers only: no file names, no text, no screen content, no account details) and sends yesterday's
// counts to Pixel Norma once a day with a random install ID that is not linked to the licence.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const URL_ = 'https://nztvepxayxybcbnktvja.supabase.co/functions/v1/usage';
let file = '', data = null, getS = () => ({}), version = '', timer = null, dirty = false;

const today = () => new Date().toISOString().slice(0, 10);
function load() {
  if (data) return data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { data = {}; }
  if (!data.id) data.id = crypto.randomUUID();
  if (!data.days) data.days = {};
  return data;
}
function flush() { if (!dirty || !file) return; dirty = false; try { fs.writeFileSync(file, JSON.stringify(data)); } catch (_) {} }
function enabled() { const s = getS(); return !!(s.privacy && s.privacy.stats); }

function bump(key, n = 1) {
  if (!enabled() || !key) return;
  load();
  const d = (data.days[today()] = data.days[today()] || {});
  d[key] = (d[key] || 0) + n; dirty = true;
}

async function sendPending() {
  if (!enabled()) return;
  load(); flush();
  const t = today();
  const days = Object.keys(data.days).filter((d) => d < t).sort().slice(-31).map((day) => ({ day, counts: data.days[day] }));
  if (!days.length) return;
  try {
    const s = getS();
    const r = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: data.id, version, os: `win ${os.release()}`, arch: process.arch, lang: (s.general && s.general.language) || '', days }) });
    if (r.ok) { for (const d of days) delete data.days[d.day]; dirty = true; flush(); }
  } catch (_) {}
}

// counts which features are used, by the name of the request the window makes (never its contents)
const FEATURES = /^(export|silence|subtitle|music|gif|trim|ocr|scroll|pin|replay|stream-start|chat-start|thumbnail|qr|prompter|timer|youtube|upload|timelapse|window-shot|draw|annotate|edit|render|audio|monitor|remote|brand|support|feedback|vertical|redact|beautify|gamepad|midi|schedule)/i;
function wrapIpc(ipcMain) {
  const h = ipcMain.handle.bind(ipcMain), o = ipcMain.on.bind(ipcMain);
  ipcMain.handle = (ch, fn) => h(ch, (...a) => { if (FEATURES.test(ch)) bump('f.' + ch); return fn(...a); });
  ipcMain.on = (ch, fn) => o(ch, (...a) => { if (FEATURES.test(ch)) bump('f.' + ch); return fn(...a); });
}

function init({ userData, settings, appVersion, ipcMain }) {
  file = path.join(userData, 'usage-stats.json'); getS = settings; version = appVersion;
  if (ipcMain) wrapIpc(ipcMain);
  setTimeout(() => sendPending(), 60000);
  timer = setInterval(() => { flush(); sendPending(); }, 6 * 3600 * 1000);
  setInterval(flush, 60000);
}
function forget() { data = { id: crypto.randomUUID(), days: {} }; dirty = true; flush(); }

module.exports = { init, bump, flush, forget, sendPending };
