// Reelix Pro - password-protected captures. A locked capture is encrypted with AES-256-GCM using a key made
// from the password with scrypt; only the encrypted file (.rlxlock) stays on disk. Without the password it
// cannot be opened by anyone, Pixel Norma included.
// File layout: "RLXLOCK1" | salt (16) | iv (12) | original name length (2) | original name | ciphertext | tag (16)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');

const MAGIC = Buffer.from('RLXLOCK1');
const keyFor = (pw, salt) => crypto.scryptSync(String(pw), salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const EXT = '.rlxlock';

async function lock(file, password) {
  if (!password || String(password).length < 6) throw new Error('Use a password with at least 6 characters.');
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), key = keyFor(password, salt);
  const name = Buffer.from(path.basename(file), 'utf8');
  const out = path.join(path.dirname(file), path.basename(file) + EXT), part = out + '.part';
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const len = Buffer.alloc(2); len.writeUInt16BE(name.length);
  const w = fs.createWriteStream(part);
  w.write(Buffer.concat([MAGIC, salt, iv, len, name]));
  await pipeline(fs.createReadStream(file), c, w, { end: false }).catch(async (e) => { w.destroy(); throw e; });
  await new Promise((res, rej) => w.end(c.getAuthTag(), (e) => (e ? rej(e) : res())));
  // check it opens before the original goes away
  await unlockTo(part, password, null, true);
  fs.renameSync(part, out);
  // overwrite the original once, then remove it, so it can't simply be restored from disk
  try { const sz = fs.statSync(file).size, fd = fs.openSync(file, 'r+'), z = Buffer.alloc(Math.min(sz, 1 << 20)); for (let o = 0; o < sz; o += z.length) fs.writeSync(fd, z, 0, Math.min(z.length, sz - o), o); fs.closeSync(fd); } catch (_) {}
  fs.rmSync(file, { force: true });
  return out;
}

function header(fd) {
  const h = Buffer.alloc(8 + 16 + 12 + 2); fs.readSync(fd, h, 0, h.length, 0);
  if (!h.subarray(0, 8).equals(MAGIC)) throw new Error('This is not a Reelix Pro locked file.');
  const n = h.readUInt16BE(36), nb = Buffer.alloc(n); fs.readSync(fd, nb, 0, n, 38);
  return { salt: h.subarray(8, 24), iv: h.subarray(24, 36), name: nb.toString('utf8'), start: 38 + n };
}
/** decrypts to `outFile` (or a private temp file); verifyOnly reads it through without writing */
async function unlockTo(file, password, outFile, verifyOnly) {
  const fd = fs.openSync(file, 'r'); let h, size;
  try { h = header(fd); size = fs.fstatSync(fd).size; } finally { fs.closeSync(fd); }
  const tagBuf = Buffer.alloc(16); { const f2 = fs.openSync(file, 'r'); fs.readSync(f2, tagBuf, 0, 16, size - 16); fs.closeSync(f2); }
  const d = crypto.createDecipheriv('aes-256-gcm', keyFor(password, h.salt), h.iv); d.setAuthTag(tagBuf);
  const src = fs.createReadStream(file, { start: h.start, end: size - 17 });
  const out = verifyOnly ? null : (outFile || path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reelix_open_')), h.name));
  try {
    if (verifyOnly) { await pipeline(src, d, new (require('stream').Writable)({ write(_c, _e, cb) { cb(); } })); return true; }
    await pipeline(src, d, fs.createWriteStream(out));
  } catch (_) { if (out) fs.rmSync(out, { force: true }); throw new Error('Wrong password, or the file is damaged.'); }
  return out;
}
/** opens a copy for viewing; the copy is removed again after a while */
async function view(file, password) {
  const out = await unlockTo(file, password);
  setTimeout(() => fs.rm(path.dirname(out), { recursive: true, force: true }, () => {}), 30 * 60 * 1000);
  return out;
}
/** removes the lock for good: the normal file comes back next to it */
async function unlock(file, password) {
  const fd = fs.openSync(file, 'r'); let name; try { name = header(fd).name; } finally { fs.closeSync(fd); }
  let out = path.join(path.dirname(file), name);
  if (fs.existsSync(out)) out = path.join(path.dirname(file), path.parse(name).name + ' (unlocked)' + path.parse(name).ext);
  await unlockTo(file, password, out);
  fs.rmSync(file, { force: true });
  return out;
}
module.exports = { lock, view, unlock, EXT };
