// Reelix Pro - per-game profiles. A profile stores the recording, audio, stats overlay, replay and camera
// settings for one game. When that game comes to the front, Reelix switches to them; when the game closes,
// the user's own settings come back. Never switches in the middle of a recording.
'use strict';
const KEYS = ['video', 'perf', 'replay', 'webcam'];
let ctx = null, timer = null, goneAt = 0, busy = false;
const S = () => ctx.settings();
const P = () => { const s = S(); s.profiles = s.profiles || { enabled: true, list: [], active: null }; s.profiles.list = s.profiles.list || []; return s.profiles; };
const copy = (o) => JSON.parse(JSON.stringify(o || {}));
const snapshot = () => Object.fromEntries(KEYS.map((k) => [k, copy(S()[k])]));

async function tick() {
  const p = P(); if (busy) return;
  if (p.active) {
    const prof = p.list.find((x) => x.id === p.active.id);
    const apps = await ctx.apps().catch(() => null); if (!apps) return;
    const running = prof && apps.some((a) => String(a.name).toLowerCase() === prof.game);
    if (running && p.enabled !== false) { goneAt = 0; return; }
    if (!goneAt) { goneAt = Date.now(); return; }
    if (Date.now() - goneAt < 10000 || ctx.recording()) return;
    // game closed: the user's own settings come back
    const back = p.active.backup, name = prof ? prof.name : '';
    ctx.apply({ ...back, profiles: { ...copy(p), active: null } });
    goneAt = 0;
    ctx.toast('info', name ? `${name} closed: your normal settings are back` : 'Your normal settings are back');
    return;
  }
  if (p.enabled === false || !p.list.length || ctx.recording()) return;
  const fg = await ctx.foreground().catch(() => null); const name = fg && String(fg.process || '').toLowerCase(); if (!name) return;
  const prof = p.list.find((x) => x.game === name && x.enabled !== false); if (!prof) return;
  busy = true;
  try {
    ctx.apply({ ...copy(prof.data), profiles: { ...copy(p), active: { id: prof.id, backup: snapshot() } } });
    ctx.toast('ok', `Using the ${prof.name} profile`);
  } finally { setTimeout(() => { busy = false; }, 2000); }
}

function init(c) {
  ctx = c;
  timer = setInterval(() => { tick().catch(() => {}); }, 4000);
}
module.exports = { init, snapshot, KEYS };
