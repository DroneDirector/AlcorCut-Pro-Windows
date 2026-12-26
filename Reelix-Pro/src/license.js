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
const GRACE_MS = 7 * 24 * 60 * 60 * 1000;    // offline grace before a re-check is prompted (not enforced as a lock)

// ---- online activation (limits how many PCs one key can be used on) ----
// When ACTIVATION_URL is set, the first activation on a PC asks the Pixel Norma activation server, which counts
// the PCs per key and answers with an Ed25519-signed ticket. The ticket is checked offline with PUBLIC_KEY,
// so after activation Reelix Pro works without internet. Leave the URL empty to use offline-only activation.
// Activation goes through Supabase. Keys never expire and can be used on any number of PCs (no limit);
// after the first activation the signed ticket keeps working offline, so users don't have to stay online.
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
  // sealer (optional): { seal(str)->str, unseal(str)->str } backed by Windows DPAPI, so the activation
  // record only decrypts for the same Windows user on the same PC. A copied folder is useless elsewhere.
  constructor(userDataDir, sealer) {
    this.file = path.join(userDataDir, 'activation.json');
    this.hashes = new Set(require('./license-hashes.json'));
    this.sealer = sealer && typeof sealer.seal === 'function' ? sealer : null;
  }
  _read() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      if (raw.startsWith('enc:') && this.sealer) { const dec = this.sealer.unseal(raw); return dec && !dec.startsWith('enc:') ? JSON.parse(dec) : null; }
      if (raw.startsWith('enc:')) return null;   // sealed, but no DPAPI here: treat as not activated
      return JSON.parse(raw);                     // legacy plain record (re-sealed on next write)
    } catch (_) { return null; }
  }
  _write(rec) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const txt = JSON.stringify(rec, null, 2);
    // DPAPI available: store the whole record sealed to this machine+user; otherwise plain (dev / non-Windows)
    if (this.sealer) { const sealed = this.sealer.seal(txt); fs.writeFileSync(this.file, sealed && sealed.startsWith('enc:') ? sealed : txt); }
    else fs.writeFileSync(this.file, txt);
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
  /** Online activation through the account server. The key activates on any number of PCs (no limit). */
  async activateAsync(input, appVersion, account) {
    const r = this.check(input);
    if (!r.ok) return r;
    const email = account && String(account.email || '').trim().toLowerCase();
    const password = account && String(account.password || '');
    if (!ACTIVATION_URL) return this.activate(input, null, false, email);
    if (!email || !password) return { ok: false, reason: 'account', detail: 'missing' };   // account is required
    const key = hashKey(r.body), machine = machineId();
    let res;
    try { res = await post('activate', { email, password, key, machine, name: os.hostname(), version: appVersion || '' }); }
    catch (_) { res = null; }
    if (!res) return { ok: false, reason: 'offline' };          // first activation needs internet (to make the account)
    if (res.status >= 500) return { ok: false, reason: 'server' };
    if (res.error === 'account') return { ok: false, reason: 'account', detail: res.reason };
    if (res.error === 'revoked') return { ok: false, reason: 'revoked' };
    if (res.error === 'unknown') return { ok: false, reason: 'unknown' };
    if (!res.ticket || !verifyTicket(res.ticket, key, machine)) return { ok: false, reason: 'server' };
    return this.activate(input, res.ticket, false, email);
  }
  activate(input, ticket, pending, email) {
    const r = this.check(input);
    if (!r.ok) return r;
    const rec = { key: hashKey(r.body), hint: format(r.body).slice(-5), machine: machineId(), date: new Date().toISOString() };
    if (email) rec.email = email;
    if (ticket) { rec.ticket = ticket; rec.lastCheck = Date.now(); }
    if (pending) rec.pending = true;
    rec.seal = crypto.createHmac('sha256', PEPPER).update(rec.key + rec.machine).digest('hex');
    this._write(rec);
    return { ok: true, hint: rec.hint };
  }
  status() {
    try {
      const rec = this._read();
      if (!rec) return { active: false };
      const sealOk = rec.seal === crypto.createHmac('sha256', PEPPER).update(rec.key + rec.machine).digest('hex');
      let ok = sealOk && rec.machine === machineId() && this.hashes.has(rec.key);
      // with online activation on, a ticket from the server is needed (activations made before it stay valid)
      if (ok && ACTIVATION_URL && rec.ticket) ok = verifyTicket(rec.ticket, rec.key, rec.machine);
      if (!ok) return { active: false };
      // Offline grace: if the last successful online re-check is older than the window, flag it as stale so the
      // app can prompt a reconnect. Staleness never deactivates on its own - only a blocked key or the PC limit do.
      const stale = !!(ACTIVATION_URL && rec.ticket && rec.lastCheck && Date.now() - rec.lastCheck > GRACE_MS);
      return { active: true, hint: rec.hint, date: rec.date, online: !!rec.ticket, stale };
    } catch (_) { return { active: false }; }
  }
  deactivate() { try { fs.rmSync(this.file, { force: true }); } catch (_) {} return { active: false }; }
  /** Periodic online re-check: enforces the blacklist and the PC limit on an already-activated PC.
   *  -> 'ok' | 'offline' | 'none' | 'revoked' | 'limit' | 'gone'  (the last three deactivate this PC). */
  async revalidate(appVersion) {
    if (!ACTIVATION_URL) return 'none';
    const rec = this._read();
    if (!rec || !rec.ticket) return 'none';
    let res; try { res = await post('validate', { key: rec.key, machine: rec.machine, name: os.hostname(), version: appVersion || '' }); } catch (_) { return 'offline'; }
    if (!res || res.status >= 500) return 'offline';
    if (res.error === 'revoked' || res.revoked) { this.deactivate(); return 'revoked'; }
    if (res.error === 'limit') { this.deactivate(); return 'limit'; }       // re-added elsewhere, this PC lost its place
    if (res.error === 'unknown' || res.error === 'gone') { this.deactivate(); return 'gone'; }
    if (!res.ok) return 'offline';
    rec.lastCheck = Date.now();
    if (res.ticket && verifyTicket(res.ticket, rec.key, rec.machine)) rec.ticket = res.ticket;
    this._write(rec);
    return 'ok';
  }
  /** A PC activated while the server was unreachable registers itself here (called at start-up).
   *  -> 'ok' | 'none' | 'offline' | 'limit' | 'revoked' (the last two deactivate this PC) */
  async syncPending(appVersion) {
    if (!ACTIVATION_URL) return 'none';
    const rec = this._read();
    if (!rec) return 'none';
    if (!rec.pending || rec.ticket) return 'none';
    let res; try { res = await post('activate', { key: rec.key, machine: rec.machine, name: os.hostname(), version: appVersion || '' }); } catch (_) { return 'offline'; }
    if (res.error === 'limit' || res.error === 'revoked') { this.deactivate(); return res.error; }
    if (!res.ticket || !verifyTicket(res.ticket, rec.key, rec.machine)) return 'offline';
    rec.ticket = res.ticket; delete rec.pending; rec.lastCheck = Date.now();
    this._write(rec);
    return 'ok';
  }
  /** Frees this PC's place on the server too, so the key can be used on another PC. */
  async deactivateAsync() {
    try {
      const rec = this._read();
      if (rec && ACTIVATION_URL && rec.ticket) await post('release', { key: rec.key, machine: rec.machine, ticket: rec.ticket }).catch(() => {});
    } catch (_) {}
    return this.deactivate();
  }
}

module.exports = { License, generate, normalize, hashKey, format, checkChar, ALPHABET, PREFIX };
