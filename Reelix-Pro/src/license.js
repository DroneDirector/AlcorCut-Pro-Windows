// Reelix Pro - offline activation with installation keys.
// The app only ships SHA-256 hashes of valid keys (src/license-hashes.json), never the keys themselves,
// so new keys can't be derived from the app. New batches are added with `npm run keys -- <count>`
// and reach existing installs through a normal (delta) update.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I, L, O, U
const PREFIX = 'RLX';
const PEPPER = 'reelix-pro/activation/v1';

// ---- online activation (limits how many PCs one key can be used on) ----
// When ACTIVATION_URL is set, the first activation on a PC asks the Pixel Norma activation server, which counts
// the PCs per key and answers with an Ed25519-signed ticket. The ticket is checked offline with PUBLIC_KEY,
// so after activation Reelix Pro works without internet. Leave the URL empty to use offline-only activation.
const ACTIVATION_URL = 'https://nztvepxayxybcbnktvja.supabase.co/functions/v1/activate';
const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEACsQnUBoo8Cz9uCspSePeab1BmQnzZN8TGDIYOgIEmqE=
-----END PUBLIC KEY-----`;
function verifyTicket(t, keyHash, machine) {
  try {
    if (!t || !t.payload || !t.sig) return false;
    const ok = crypto.verify(null, Buffer.from(t.payload, 'utf8'), crypto.createPublicKey(PUBLIC_KEY), Buffer.from(t.sig, 'base64'));
    const p = JSON.parse(t.payload);
    return ok && p.key === keyHash && p.machine === machine;
  } catch (_) { return false; }
}
async function post(action, body) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(ACTIVATION_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }), signal: ctl.signal });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  } finally { clearTimeout(to); }
}

function normalize(input) {
  let s = String(input || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (s.startsWith(PREFIX)) s = s.slice(PREFIX.length);
  return s.replace(/O/g, '0').replace(/[IL]/g, '1'); // forgive look-alike letters
}
function checkChar(body) {
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum = (sum + (ALPHABET.indexOf(body[i]) + 1) * (i + 7)) % 32;
  return ALPHABET[sum];
}
function format(body20) { return `${PREFIX}-${body20.match(/.{5}/g).join('-')}`; }
function hashKey(body20) { return crypto.createHash('sha256').update(PEPPER + ':' + body20).digest('hex'); }

/** Generate a fresh random key: 19 random chars + 1 check char (~95 bits of randomness). */
function generate() {
  const bytes = crypto.randomBytes(19);
  let body = '';
  for (const b of bytes) body += ALPHABET[b & 31];
  return format(body + checkChar(body));
}

function machineId() {
  const parts = [os.hostname(), os.userInfo().username, os.platform(), os.arch(), (os.cpus()[0] || {}).model || ''];
  return crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 32);
}

class License {
  constructor(userDataDir) {
    this.file = path.join(userDataDir, 'activation.json');
    this.hashes = new Set(require('./license-hashes.json'));
  }
  /** -> { ok, reason } reason: 'format' | 'typo' | 'unknown' */
  check(input) {
    const body = normalize(input);
    if (body.length !== 20 || [...body].some((c) => !ALPHABET.includes(c))) return { ok: false, reason: 'format' };
    if (checkChar(body.slice(0, 19)) !== body[19]) return { ok: false, reason: 'typo' };
    if (!this.hashes.has(hashKey(body))) return { ok: false, reason: 'unknown' };
    return { ok: true, body };
  }
  get online() { return !!ACTIVATION_URL; }
  /** Online activation: the server checks how many PCs already use this key. */
  async activateAsync(input, appVersion) {
    if (!ACTIVATION_URL) return this.activate(input);
    const r = this.check(input);
    if (!r.ok) return r;
    const key = hashKey(r.body), machine = machineId();
    let res;
    try { res = await post('activate', { key, machine, name: os.hostname(), version: appVersion || '' }); }
    catch (_) { res = null; }
    // server unreachable (no internet, or the server is asleep): activate now and register this PC later
    if (!res || res.status >= 500 || (!res.ticket && !res.error)) { const a = this.activate(input, null, true); return a.ok ? { ...a, pending: true } : a; }
    if (res.error === 'limit') return { ok: false, reason: 'limit', max: res.max };
    if (res.error === 'revoked') return { ok: false, reason: 'revoked' };
    if (res.error === 'unknown') return { ok: false, reason: 'unknown' };
    if (!res.ticket || !verifyTicket(res.ticket, key, machine)) return { ok: false, reason: 'server' };
    return this.activate(input, res.ticket);
  }
  activate(input, ticket, pending) {
    const r = this.check(input);
    if (!r.ok) return r;
    const rec = { key: hashKey(r.body), hint: format(r.body).slice(-5), machine: machineId(), date: new Date().toISOString() };
    if (ticket) rec.ticket = ticket;
    if (pending) rec.pending = true;
    rec.seal = crypto.createHmac('sha256', PEPPER).update(rec.key + rec.machine).digest('hex');
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(rec, null, 2));
    return { ok: true, hint: rec.hint };
  }
  status() {
    try {
      const rec = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const sealOk = rec.seal === crypto.createHmac('sha256', PEPPER).update(rec.key + rec.machine).digest('hex');
      let ok = sealOk && rec.machine === machineId() && this.hashes.has(rec.key);
      // with online activation on, a ticket from the server is needed (activations made before it stay valid)
      if (ok && ACTIVATION_URL && rec.ticket) ok = verifyTicket(rec.ticket, rec.key, rec.machine);
      return ok ? { active: true, hint: rec.hint, date: rec.date, online: !!rec.ticket } : { active: false };
    } catch (_) { return { active: false }; }
  }
  deactivate() { try { fs.rmSync(this.file, { force: true }); } catch (_) {} return { active: false }; }
  /** A PC activated while the server was unreachable registers itself here (called at start-up).
   *  -> 'ok' | 'none' | 'offline' | 'limit' | 'revoked' (the last two deactivate this PC) */
  async syncPending(appVersion) {
    if (!ACTIVATION_URL) return 'none';
    let rec; try { rec = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (_) { return 'none'; }
    if (!rec.pending || rec.ticket) return 'none';
    let res; try { res = await post('activate', { key: rec.key, machine: rec.machine, name: os.hostname(), version: appVersion || '' }); } catch (_) { return 'offline'; }
    if (res.error === 'limit' || res.error === 'revoked') { this.deactivate(); return res.error; }
    if (!res.ticket || !verifyTicket(res.ticket, rec.key, rec.machine)) return 'offline';
    rec.ticket = res.ticket; delete rec.pending;
    fs.writeFileSync(this.file, JSON.stringify(rec, null, 2));
    return 'ok';
  }
  /** Frees this PC's place on the server too, so the key can be used on another PC. */
  async deactivateAsync() {
    try {
      const rec = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (ACTIVATION_URL && rec.ticket) await post('release', { key: rec.key, machine: rec.machine, ticket: rec.ticket }).catch(() => {});
    } catch (_) {}
    return this.deactivate();
  }
}

module.exports = { License, generate, normalize, hashKey, format, checkChar, ALPHABET, PREFIX };
