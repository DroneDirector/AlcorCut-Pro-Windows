// Reelix Pro - Game Booster: frees the PC for a game and puts everything back afterwards.
// The Windows work is done by win/boost.ps1; what was changed is saved to disk, so a restart or crash
// while boosted still restores the power plan, notifications and Game Mode next time Reelix starts.
'use strict';
const { ipcMain, dialog, shell, app } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const MAX_GAMES = 12;

// ---------- game launcher: up to 12 games, one can be set to start together with the boost ----------
function launcher() { const b = cfg(); b.launch = b.launch || { enabled: false, active: '', games: [] }; b.launch.games = b.launch.games || []; return b.launch; }
function exeName(p) { return path.basename(String(p || '')).replace(/\.(exe|lnk|url)$/i, ''); }
function startGame(g) {
  if (!g || !g.path) return { error: 'No game chosen.' };
  if (!/^[a-z]+:\/\//i.test(g.path) && !fs.existsSync(g.path)) return { error: `"${g.name}" was not found. It may have been moved or uninstalled.` };
  try {
    if (/\.exe$/i.test(g.path) && !/"/.test(g.path)) {
      // "start" goes through Windows like a double-click: games that ask for admin rights get their prompt,
      // and the game runs from its own folder
      const p = spawn('cmd.exe', ['/d /s /c start "" /D "' + path.dirname(g.path) + '" "' + g.path + '"'], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
      p.on('error', () => {}); p.unref();
    }
    else shell.openPath(g.path).then((e) => { if (e) ctx.send('toast', { kind: 'error', text: e }); });
    ctx.log('booster: started game ' + g.name);
    return { ok: true };
  } catch (e) { return { error: e.message }; }
}

let ctx = null, stateFile = '', boosted = null, watchTimer = null, gameGoneAt = 0, lock = null;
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
  if (lock) { await lock.catch(() => {}); }
  if (boosted) return { ok: true, already: true, ...boosted.result };
  let release; lock = new Promise((r) => (release = r));
  try { return await doBoost(opts); } finally { lock = null; release(); }
}
async function doBoost(opts) {
  const b = cfg();
  const req = { plan: b.plan || 'high', close: b.closeApps || [], force: !!b.force, memory: b.memory !== false, gameMode: b.gameMode !== false,
    quiet: b.quiet !== false, dns: !!b.dns, temp: !!b.temp, game: b.priority !== false ? opts.game || '' : '' };
  ctx.send('booster', { state: 'boosting' });
  try {
    const r = await ps('boost', req);
    const fpsBefore = ctx.fps ? ctx.fps.average(null, 30) : null;
    boosted = { before: r.before, game: req.game, since: Date.now(), auto: !!opts.auto, result: r, seen: !!opts.auto, fpsBefore };
    if (ctx.fps) {
      ctx.fps.need('boosted', true);   // measure the game while boosted, to show the difference
      const since = boosted.since;
      setTimeout(() => { if (!boosted || boosted.since !== since) return; boosted.fpsAfter = ctx.fps.average(null, 20); saveState(); ctx.send('booster-fps', { before: boosted.fpsBefore, after: boosted.fpsAfter }); }, 35000);
    }
    saveState();
    ctx.log(`booster: on (${(r.steps || []).join(', ')}; closed ${(r.closed || []).join(', ') || 'none'}; freed ${r.freedMB} MB)`);
    ctx.send('booster', { state: 'on', result: r, since: boosted.since, auto: boosted.auto, game: req.game });
    const L = launcher(), g = L.enabled && L.games.find((x) => x.id === L.active);
    if (g && !opts.auto) {
      const st = startGame(g);
      if (st.error) ctx.send('toast', { kind: 'error', text: st.error });
      else {
        ctx.send('toast', { kind: 'ok', text: `Starting ${g.name}` });
        if (/\.exe$/i.test(g.path)) {
          boosted.game = exeName(g.path); boosted.auto = true; saveState();   // restore by itself when the game is closed
          if (b.priority !== false) setTimeout(() => ps('priority', { name: boosted && boosted.game, level: 'High' }).catch(() => {}), 10000);
        }
      }
    }
    return { ok: true, ...r };
  } catch (e) { ctx.send('booster', { state: 'off', error: e.message }); return { error: e.message }; }
}

async function restore() {
  if (lock) { await lock.catch(() => {}); }
  let release; lock = new Promise((r) => (release = r));
  try { return await doRestore(); } finally { lock = null; release(); }
}
async function doRestore() {
  const saved = boosted || (() => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch (_) { return null; } })();
  if (!saved) { ctx.send('booster', { state: 'off' }); return { ok: true }; }
  try { await ps('restore', { before: saved.before, game: saved.game }); } catch (e) { ctx.log('booster restore failed: ' + e.message); }
  boosted = null; saveState(); gameGoneAt = 0; if (ctx.fps) ctx.fps.need('boosted', false);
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
  if (running) { gameGoneAt = 0; if (!boosted.seen) { boosted.seen = true; saveState(); } return; }
  if (!boosted.seen) return;   // never seen yet (still loading, or started through a launcher): don't end the boost
  if (!gameGoneAt) { gameGoneAt = Date.now(); return; }
  if (Date.now() - gameGoneAt > 15000) { await restore(); ctx.send('toast', { kind: 'info', text: 'Game closed: your PC settings are back to normal' }); }
}

function init(c) {
  ctx = c; stateFile = path.join(c.userData, 'boost-state.json');
  // left boosted by a crash or restart → put things back
  if (fs.existsSync(stateFile)) setTimeout(() => restore(), 4000);
  let ticking = false;
  watchTimer = setInterval(() => { if (ticking || lock) return; ticking = true; tick().catch(() => {}).finally(() => { ticking = false; }); }, 5000);
  ipcMain.handle('booster-state', async () => { try { const st = await ps('state', {}, 30000); return { ...st, boosted: !!boosted, fpsBefore: boosted && boosted.fpsBefore, fpsAfter: boosted && boosted.fpsAfter, since: boosted && boosted.since, result: boosted && boosted.result, auto: boosted && boosted.auto, game: boosted && boosted.game }; } catch (e) { return { error: e.message, boosted: !!boosted }; } });
  ipcMain.handle('booster-boost', (_e, o) => boost(o || {}));
  ipcMain.handle('booster-restore', () => restore());
  // only picks the file; the page adds it to the list and saves the settings
  ipcMain.handle('booster-game-pick', async () => {
    const r = await dialog.showOpenDialog({ title: 'Choose the game to start', properties: ['openFile'], filters: [{ name: 'Games and shortcuts', extensions: ['exe', 'lnk', 'url'] }] });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    return { path: r.filePaths[0], name: exeName(r.filePaths[0]) };
  });
  ipcMain.handle('booster-game-icon', async (_e, p) => { try { return (await app.getFileIcon(p, { size: 'large' })).toDataURL(); } catch (_) { return ''; } });
  ipcMain.handle('booster-game-start', (_e, g) => startGame(g && { name: String(g.name || ''), path: String(g.path || '') }));
}
function active() { return !!boosted; }
function state() { return { on: !!boosted, since: boosted ? boosted.since : 0, result: boosted ? boosted.result : null, fpsBefore: boosted ? boosted.fpsBefore : null, fpsAfter: boosted ? boosted.fpsAfter : null }; }
function top() { return ps('top', {}, 15000).catch(() => null); }
module.exports = { init, boost, restore, active, state, top };
