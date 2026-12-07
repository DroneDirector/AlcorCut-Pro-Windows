// Reelix Pro - Game Booster: frees the PC for a game and puts everything back afterwards.
// The Windows work is done by win/boost.ps1; what was changed is saved to disk, so a restart or crash
// while boosted still restores the power plan, notifications and Game Mode next time Reelix starts.
'use strict';
const { ipcMain } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

let ctx = null, stateFile = '', boosted = null, watchTimer = null, gameGoneAt = 0;
const S = () => ctx.settings();

function ps(action, data, timeout = 90000) {
  if (process.platform !== 'win32') return Promise.reject(new Error('The Game Booster works on Windows only.'));
  const script = path.join(__dirname, 'win', 'boost.ps1').replace('app.asar', 'app.asar.unpacked');
  const b64 = Buffer.from(JSON.stringify(data || {}), 'utf8').toString('base64');
  return new Promise((res, rej) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', action, '-Data', b64], { windowsHide: true });
    let out = '', err = '';
    const t = setTimeout(() => { try { p.kill(); } catch (_) {} rej(new Error('The booster took too long.')); }, timeout);
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
    p.on('close', () => {
      clearTimeout(t);
      const line = out.trim().split(/\r?\n/).filter(Boolean).pop() || '';
      try { res(JSON.parse(line.replace(/^﻿/, ''))); } catch (_) { rej(new Error((err || 'The booster did not answer.').trim().split('\n').slice(-2).join(' ').slice(0, 300))); }
    });
  });
}

function saveState() { try { if (boosted) fs.writeFileSync(stateFile, JSON.stringify(boosted)); else fs.rmSync(stateFile, { force: true }); } catch (_) {} }
function cfg() { const b = S().booster || {}; return b; }
function gameList() { const b = cfg(), g = S().game || {}; return [...new Set([...(b.games || []), ...(g.list || [])].map((n) => String(n).replace(/\.exe$/i, '').toLowerCase()))].filter(Boolean); }

async function boost(opts = {}) {
  if (boosted) return { ok: true, already: true, ...boosted.result };
  const b = cfg();
  const req = { plan: b.plan || 'high', close: b.closeApps || [], force: !!b.force, memory: b.memory !== false, gameMode: b.gameMode !== false,
    quiet: b.quiet !== false, dns: !!b.dns, temp: !!b.temp, game: b.priority !== false ? opts.game || '' : '' };
  ctx.send('booster', { state: 'boosting' });
  try {
    const r = await ps('boost', req);
    boosted = { before: r.before, game: req.game, since: Date.now(), auto: !!opts.auto, result: r };
    saveState();
    ctx.log(`booster: on (${(r.steps || []).join(', ')}; closed ${(r.closed || []).join(', ') || 'none'}; freed ${r.freedMB} MB)`);
    ctx.send('booster', { state: 'on', result: r, since: boosted.since, auto: boosted.auto, game: req.game });
    return { ok: true, ...r };
  } catch (e) { ctx.send('booster', { state: 'off', error: e.message }); return { error: e.message }; }
}

async function restore() {
  const saved = boosted || (() => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch (_) { return null; } })();
  if (!saved) { ctx.send('booster', { state: 'off' }); return { ok: true }; }
  try { await ps('restore', { before: saved.before, game: saved.game }); } catch (e) { ctx.log('booster restore failed: ' + e.message); }
  boosted = null; saveState(); gameGoneAt = 0;
  ctx.log('booster: off');
  ctx.send('booster', { state: 'off' });
  return { ok: true };
}

// auto-boost: watches for a listed game in front, restores a little while after it has closed
async function tick() {
  const b = cfg(); if (!b.auto) return;
  const list = gameList(); if (!list.length) return;
  if (!boosted) {
    const fg = await ctx.foreground().catch(() => null);
    const name = fg && String(fg.process || '').toLowerCase();
    if (name && list.includes(name)) { await boost({ auto: true, game: fg.process }); ctx.send('toast', { kind: 'ok', text: `Game Booster is on for ${fg.process}` }); }
    return;
  }
  if (!boosted.auto || !boosted.game) return;
  const apps = await ctx.apps().catch(() => null); if (!apps) return;
  const running = apps.some((a) => String(a.name).toLowerCase() === boosted.game.toLowerCase());
  if (running) { gameGoneAt = 0; return; }
  if (!gameGoneAt) { gameGoneAt = Date.now(); return; }
  if (Date.now() - gameGoneAt > 15000) { await restore(); ctx.send('toast', { kind: 'info', text: 'Game closed: your PC settings are back to normal' }); }
}

function init(c) {
  ctx = c; stateFile = path.join(c.userData, 'boost-state.json');
  // left boosted by a crash or restart → put things back
  if (fs.existsSync(stateFile)) setTimeout(() => restore(), 4000);
  watchTimer = setInterval(() => { tick().catch(() => {}); }, 5000);
  ipcMain.handle('booster-state', async () => { try { const st = await ps('state', {}, 30000); return { ...st, boosted: !!boosted, since: boosted && boosted.since, result: boosted && boosted.result, auto: boosted && boosted.auto, game: boosted && boosted.game }; } catch (e) { return { error: e.message, boosted: !!boosted }; } });
  ipcMain.handle('booster-boost', (_e, o) => boost(o || {}));
  ipcMain.handle('booster-restore', () => restore());
}
function active() { return !!boosted; }
module.exports = { init, boost, restore, active };
