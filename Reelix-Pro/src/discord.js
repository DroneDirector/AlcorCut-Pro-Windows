// Reelix Pro - posts new screenshots and clips to a Discord channel through a channel webhook
// (Discord → channel settings → Integrations → Webhooks → Copy Webhook URL). No Discord login needed.
// Videos over the size limit are made smaller first (the "Discord" export preset), or skipped.
'use strict';
const fs = require('fs');
const path = require('path');
const engine = require('./engine');

const VALID = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
let ctx = null, queue = Promise.resolve();

async function post(url, file, message) {
  const fd = new FormData();
  fd.append('payload_json', JSON.stringify({ content: String(message || '').slice(0, 1900), allowed_mentions: { parse: [] } }));
  if (file) fd.append('files[0]', new Blob([fs.readFileSync(file)]), path.basename(file));
  const r = await fetch(url + '?wait=true', { method: 'POST', body: fd });
  if (r.status === 413) throw new Error('The file is too big for this Discord server.');
  if (r.status === 401 || r.status === 404) throw new Error('The Discord webhook link no longer works. Copy a new one in Discord.');
  if (r.status === 429) throw new Error('Discord says too many uploads right now. Try again in a minute.');
  if (!r.ok) throw new Error('Discord did not accept the upload (' + r.status + ').');
  return true;
}

async function send(type, file, opts = {}) {
  const d = (ctx.settings().share || {}).discord || {};
  if (!opts.test && (!d.enabled || !VALID.test(d.url || ''))) return;
  if (!opts.test && ((type === 'image' && d.images === false) || (type === 'video' && d.videos === false) || type === 'audio')) return;
  const limit = Math.max(1, Number(d.limitMB) || 10) * 1048576;
  let up = file, tmp = null;
  if (file && fs.statSync(file).size > limit) {
    if (type !== 'video' || d.shrink === false) { ctx.toast('error', `Not sent to Discord: ${path.basename(file)} is bigger than ${d.limitMB || 10} MB.`); return; }
    const id = 'dc' + Date.now(), lbl = 'Making the clip smaller for Discord';
    try { tmp = await engine.exportPreset(file, (d.limitMB || 10) > 20 ? 'email' : 'discord', (p) => ctx.progress(id, lbl, p)); } finally { ctx.progress(id, lbl, 1, true); }
    if (!tmp || !fs.existsSync(tmp) || fs.statSync(tmp).size > limit) { ctx.toast('error', 'Not sent to Discord: the clip could not be made small enough.'); if (tmp) fs.rm(tmp, { force: true }, () => {}); return; }
    up = tmp;
  }
  try {
    const msg = (d.message || '').replace(/\{file\}/g, path.basename(file || '')).replace(/\{type\}/g, type === 'image' ? 'Screenshot' : 'Clip');
    await post(d.url, up, msg);
    ctx.log('discord: sent ' + path.basename(file || 'test'));
    if (!opts.quiet) ctx.toast('ok', opts.test ? 'Test message sent to Discord' : `Sent to Discord: ${path.basename(file)}`);
  } finally { if (tmp) fs.rm(tmp, { force: true }, () => {}); }
}

/** one upload at a time, in order */
function queueSend(type, file) {
  queue = queue.then(() => send(type, file)).catch((e) => ctx.toast('error', 'Discord: ' + e.message));
  return queue;
}

function init(c) {
  ctx = c;
  c.ipcMain.handle('discord-test', async (_e, url) => {
    if (!VALID.test(String(url || ''))) return { error: 'This is not a Discord webhook link. In Discord: channel settings → Integrations → Webhooks → Copy Webhook URL.' };
    try { await post(url, null, 'Reelix Pro is connected to this channel.'); return { ok: true }; } catch (e) { return { error: e.message }; }
  });
}
module.exports = { init, queueSend, VALID };
