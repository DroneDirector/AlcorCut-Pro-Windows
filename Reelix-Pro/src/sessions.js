// Reelix Pro - game session summary. Notices when one of your games (Booster games, Game mode, game profiles,
// the game launcher) is played, and when it closes shows play time, average FPS and what you captured.
'use strict';
let ctx = null, cur = null, goneAt = 0, caps = [];

function games() {
  const s = ctx.settings(), b = s.booster || {}, out = new Set();
  for (const n of [...(b.games || []), ...((s.game && s.game.list) || [])]) out.add(String(n).replace(/\.exe$/i, '').toLowerCase());
  for (const p of ((s.profiles && s.profiles.list) || [])) out.add(p.game);
  for (const g of ((b.launch && b.launch.games) || [])) if (/\.exe$/i.test(g.path)) out.add(require('path').basename(g.path).replace(/\.exe$/i, '').toLowerCase());
  out.delete(''); return out;
}
function noteCapture(type, file) { caps.push({ t: Date.now(), type, file }); if (caps.length > 500) caps.shift(); }

async function tick() {
  if ((ctx.settings().general || {}).sessionSummary === false) { cur = null; return; }
  if (!cur) {
    const fg = await ctx.foreground().catch(() => null), n = fg && String(fg.process || '').toLowerCase();
    if (n && games().has(n)) { cur = { game: n, name: fg.process, start: Date.now(), fps: [] }; ctx.fps.need('session', true); ctx.heat.heatStart(); }
    return;
  }
  const g = ctx.fps.get(); if (g && g.fps != null && g.app === cur.game) cur.fps.push(g.fps);
  const apps = await ctx.apps().catch(() => null); if (!apps) return;
  if (apps.some((a) => String(a.name).toLowerCase() === cur.game)) { goneAt = 0; return; }
  if (!goneAt) { goneAt = Date.now(); return; }
  if (Date.now() - goneAt < 12000) return;
  const s = cur; cur = null; goneAt = 0; ctx.fps.need('session', false); const hm = ctx.heat.heatStop();
  const end = Date.now() - 12000, mins = (end - s.start) / 60000;
  if (mins < 3) return;   // short starts and menus: no summary
  const got = caps.filter((c) => c.t >= s.start && c.t <= Date.now());
  const fps = s.fps.length >= 5 ? Math.round(s.fps.reduce((a, b) => a + b, 0) / s.fps.length) : null;
  ctx.send('session-summary', { game: s.name, start: s.start, end, minutes: Math.round(mins), fps, low: s.fps.length >= 5 ? Math.min(...s.fps) : null,
    heat: hm && hm.pts.length >= 20 ? hm : null,
    shots: got.filter((c) => c.type === 'image').map((c) => c.file), clips: got.filter((c) => c.type === 'video').map((c) => c.file) });
  ctx.log(`session: ${s.name} ${Math.round(mins)} min`);
}

function init(c) { ctx = c; setInterval(() => { tick().catch(() => {}); }, 5000); }
module.exports = { init, noteCapture };
