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
  activate(input) {
    const r = this.check(input);
    if (!r.ok) return r;
    const rec = { key: hashKey(r.body), hint: format(r.body).slice(-5), machine: machineId(), date: new Date().toISOString() };
    rec.seal = crypto.createHmac('sha256', PEPPER).update(rec.key + rec.machine).digest('hex');
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(rec, null, 2));
    return { ok: true, hint: rec.hint };
  }
  status() {
    try {
      const rec = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const sealOk = rec.seal === crypto.createHmac('sha256', PEPPER).update(rec.key + rec.machine).digest('hex');
      const ok = sealOk && rec.machine === machineId() && this.hashes.has(rec.key);
      return ok ? { active: true, hint: rec.hint, date: rec.date } : { active: false };
    } catch (_) { return { active: false }; }
  }
  deactivate() { try { fs.rmSync(this.file, { force: true }); } catch (_) {} return { active: false }; }
}

module.exports = { License, generate, normalize, hashKey, format, checkChar, ALPHABET, PREFIX };
