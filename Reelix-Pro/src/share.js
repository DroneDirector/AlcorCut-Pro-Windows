// Reelix Pro - share links through the user's own storage: Dropbox, OneDrive, Google Drive, a Synology NAS
// (File Station: upload + real share link, with expiry and password) or any NAS / cloud that speaks WebDAV
// (QNAP, TrueNAS, Asustor, WD, Nextcloud / ownCloud with share links).
// Security: passwords and sign-in tokens are stored encrypted with Windows DPAPI (see main.js seal), all traffic
// is HTTPS, and a NAS with its own self-made certificate is trusted only after the user confirms its fingerprint
// once; after that only that exact certificate is accepted.
'use strict';
const https = require('https');
const http = require('http');
const tls = require('tls');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { shell } = require('electron');

let ctx = null;
const S = () => ctx.settings().share || {};

// ---------------- HTTPS with optional certificate pinning ----------------
function certOf(u) {
  return new Promise((res, rej) => {
    const x = new URL(u), s = tls.connect({ host: x.hostname, port: +x.port || 443, servername: /^\d+\.\d+\.\d+\.\d+$/.test(x.hostname) ? undefined : x.hostname, rejectUnauthorized: false }, () => {
      const c = s.getPeerCertificate(); s.end();
      res({ trusted: s.authorized, fingerprint: c.fingerprint256, subject: (c.subject && c.subject.CN) || '', issuer: (c.issuer && (c.issuer.O || c.issuer.CN)) || '', until: c.valid_to });
    });
    s.setTimeout(8000, () => { s.destroy(); rej(new Error('The NAS did not answer. Check the address and that it is switched on.')); });
    s.on('error', (e) => rej(new Error('Could not reach the NAS: ' + e.message)));
  });
}
/** request; `pin` = the fingerprint the user accepted for a self-made certificate */
function req(method, u, { headers = {}, body = null, pin = '', json = true } = {}) {
  return new Promise((res, rej) => {
    const x = new URL(u);
    if (x.protocol !== 'https:') return rej(new Error('Only secure https:// addresses are allowed.'));
    const r = https.request(x, { method, headers, rejectUnauthorized: !pin, timeout: 60000 }, (resp) => {
      const chunks = []; resp.on('data', (d) => chunks.push(d));
      resp.on('end', () => { const t = Buffer.concat(chunks).toString('utf8'); let j = null; if (json) { try { j = JSON.parse(t); } catch (_) {} } res({ status: resp.statusCode, headers: resp.headers, text: t, json: j }); });
    });
    r.on('socket', (s) => s.once('secureConnect', () => {
      if (pin && s.getPeerCertificate().fingerprint256 !== pin) r.destroy(new Error('The NAS certificate has changed. For your safety Reelix stopped. Check the NAS, then connect it again in Settings.'));
    }));
    r.on('timeout', () => r.destroy(new Error('The connection timed out.')));
    r.on('error', (e) => rej(/self.signed|certificate/i.test(e.message) && !pin ? new Error('The NAS uses its own certificate. Press "Connect" in Settings to check and trust it.') : e));
    if (body && typeof body.pipe === 'function') body.pipe(r); else r.end(body || undefined);
  });
}
function multipart(fields, fileField, file) {
  const b = '----Reelix' + crypto.randomBytes(12).toString('hex'), parts = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  const head = Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${path.basename(file).replace(/"/g, '')}"\r\nContent-Type: application/octet-stream\r\n\r\n`), tail = Buffer.from(`\r\n--${b}--\r\n`);
  const size = parts.reduce((s, p) => s + p.length, 0) + head.length + fs.statSync(file).size + tail.length;
  const { PassThrough } = require('stream'), st = new PassThrough();
  (async () => { for (const p of parts) st.write(p); st.write(head); for await (const c of fs.createReadStream(file)) { if (!st.write(c)) await new Promise((r) => st.once('drain', r)); } st.end(tail); })().catch((e) => st.destroy(e));
  return { body: st, headers: { 'Content-Type': `multipart/form-data; boundary=${b}`, 'Content-Length': String(size) } };
}
const expiryDate = (days) => (days > 0 ? new Date(Date.now() + days * 86400000) : null);

// ---------------- Synology (File Station API) ----------------
async function synoLogin(n, otp) {
  const q = new URLSearchParams({ api: 'SYNO.API.Auth', version: '6', method: 'login', account: n.user, passwd: n.pass, session: 'FileStation', format: 'sid' });
  if (otp) { q.set('otp_code', otp); q.set('enable_device_token', 'yes'); q.set('device_name', 'Reelix Pro'); }
  else if (n.did) q.set('device_id', n.did);
  const r = await req('GET', `${n.url}/webapi/entry.cgi?${q}`, { pin: n.pin });
  const j = r.json || {};
  if (!j.success) {
    const code = j.error && j.error.code;
    if (code === 403 || code === 406) { const e = new Error('Your NAS asks for the 6-digit code from your authenticator app.'); e.otp = true; throw e; }
    if (code === 404) throw new Error('The 6-digit code was not accepted. Try again with a new code.');
    if (code === 400) throw new Error('The NAS user name or password is wrong.');
    if (code === 407) throw new Error('The NAS blocked this PC after too many tries. Unblock it in DSM → Security, or wait.');
    throw new Error('The NAS refused the sign-in (code ' + code + ').');
  }
  return { sid: j.data.sid, did: j.data.did };
}
async function synoShare(file, n, o) {
  const { sid } = await synoLogin(n);
  try {
    const folder = '/' + String(n.folder || 'home/Reelix Pro').replace(/^\/+|\/+$/g, '');
    const mp = multipart({ api: 'SYNO.FileStation.Upload', version: '2', method: 'upload', path: folder, create_parents: 'true', overwrite: 'true' }, 'file', file);
    const up = await req('POST', `${n.url}/webapi/entry.cgi?api=SYNO.FileStation.Upload&version=2&method=upload&_sid=${encodeURIComponent(sid)}`, { pin: n.pin, headers: mp.headers, body: mp.body });
    if (!(up.json && up.json.success)) throw new Error('The upload to the NAS failed' + (up.json && up.json.error ? ' (code ' + up.json.error.code + ')' : '') + '. Check that the folder exists and that this user may write to it.');
    const q = new URLSearchParams({ api: 'SYNO.FileStation.Sharing', version: '3', method: 'create', path: JSON.stringify([`${folder}/${path.basename(file)}`]), _sid: sid });
    const exp = expiryDate(o.days); if (exp) q.set('date_expired', JSON.stringify(exp.toISOString().slice(0, 10)));
    if (o.password) q.set('password', JSON.stringify(o.password));
    const sh = await req('GET', `${n.url}/webapi/entry.cgi?${q}`, { pin: n.pin });
    const link = sh.json && sh.json.success && sh.json.data && sh.json.data.links && sh.json.data.links[0] && sh.json.data.links[0].url;
    if (!link) throw new Error('Uploaded, but the NAS did not make a share link. Turn on sharing for this user in DSM (Control Panel → Privileges).');
    return link;
  } finally { req('GET', `${n.url}/webapi/entry.cgi?api=SYNO.API.Auth&version=6&method=logout&session=FileStation&_sid=${encodeURIComponent(sid)}`, { pin: n.pin }).catch(() => {}); }
}

// ---------------- WebDAV (most NAS brands) + Nextcloud / ownCloud share links ----------------
async function davShare(file, n, o) {
  const auth = 'Basic ' + Buffer.from(`${n.user}:${n.pass}`).toString('base64');
  const base = n.url.replace(/\/+$/, ''), folder = String(n.folder || 'Reelix Pro').replace(/^\/+|\/+$/g, '');
  let acc = '';
  for (const seg of folder.split('/').filter(Boolean)) { acc += '/' + encodeURIComponent(seg); const m = await req('MKCOL', base + acc, { pin: n.pin, headers: { Authorization: auth }, json: false }); if (m.status === 401) throw new Error('The NAS user name or password is wrong.'); }
  const target = `${base}${acc}/${encodeURIComponent(path.basename(file))}`;
  const put = await req('PUT', target, { pin: n.pin, headers: { Authorization: auth, 'Content-Length': String(fs.statSync(file).size), 'Content-Type': 'application/octet-stream' }, body: fs.createReadStream(file), json: false });
  if (put.status === 401) throw new Error('The NAS user name or password is wrong.');
  if (put.status >= 300) throw new Error(`The upload to the NAS failed (${put.status}).`);
  // Nextcloud / ownCloud: make a public share link
  const m = base.match(/^(https:\/\/.+?)\/remote\.php\/(?:dav\/files\/[^/]+|webdav)/);
  if (m) {
    const form = new URLSearchParams({ path: `/${folder}/${path.basename(file)}`, shareType: '3', permissions: '1' });
    const exp = expiryDate(o.days); if (exp) form.set('expireDate', exp.toISOString().slice(0, 10));
    if (o.password) form.set('password', o.password);
    const r = await req('POST', `${m[1]}/ocs/v2.php/apps/files_sharing/api/v1/shares?format=json`, { pin: n.pin, headers: { Authorization: auth, 'OCS-APIRequest': 'true', 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
    const url = r.json && r.json.ocs && r.json.ocs.data && r.json.ocs.data.url; if (url) return url;
  }
  // plain WebDAV: a public address the user set up for the folder, otherwise the file's own address
  if (n.publicBase) return n.publicBase.replace(/\/+$/, '') + '/' + encodeURIComponent(path.basename(file));
  return target;
}

// ---------------- Dropbox / OneDrive / Google Drive (sign in once in the browser) ----------------
// Each customer uses their own app registration with Dropbox, Microsoft and Google: the app key / client ID (and Google's
// client secret) are entered in Settings → Share links and kept in settings.share.apps. Sign-in uses PKCE.
const APPS = {
  dropbox: { id: '', auth: 'https://www.dropbox.com/oauth2/authorize', token: 'https://api.dropboxapi.com/oauth2/token', scope: 'files.content.write sharing.write', extra: { token_access_type: 'offline' } },
  onedrive: { id: '', auth: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token', scope: 'Files.ReadWrite offline_access', extra: {} },
  gdrive: { id: '', secret: '', auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scope: 'https://www.googleapis.com/auth/drive.file', extra: { access_type: 'offline', prompt: 'consent' } },
};
const PORT = 53682, REDIRECT = `http://127.0.0.1:${PORT}/`;
function app(p) { if (!APPS[p]) return null; const own = (S().apps || {})[p] || {}; return { ...APPS[p], id: String(own.id || '').trim(), secret: String(own.secret || '').trim() }; }
function available(p) { const A = app(p); return !!(A && A.id && (p !== 'gdrive' || A.secret)); }
async function form(url, data) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data).toString() });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error_description || j.error_summary || j.error || 'Sign-in failed.'); return j;
}
function signIn(p) {
  const A = app(p); if (!available(p)) return Promise.reject(new Error('Enter your app key in Settings → Share links first.'));
  const verifier = crypto.randomBytes(48).toString('base64url'), challenge = crypto.createHash('sha256').update(verifier).digest('base64url'), state = crypto.randomBytes(16).toString('hex');
  return new Promise((res, rej) => {
    const srv = http.createServer(async (q, r) => {
      const u = new URL(q.url, REDIRECT); if (u.pathname !== '/') { r.writeHead(404); return r.end(); }
      const code = u.searchParams.get('code'), ok = code && u.searchParams.get('state') === state;
      r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end(`<body style="font-family:Segoe UI;background:#061633;color:#fff;display:grid;place-items:center;height:90vh"><h2>${ok ? 'Reelix Pro is connected. You can close this tab.' : 'Sign-in was cancelled.'}</h2></body>`);
      clearTimeout(t); srv.close();
      if (!ok) return rej(new Error('Sign-in was cancelled.'));
      try { const j = await form(A.token, { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: A.id, code_verifier: verifier, ...(A.secret ? { client_secret: A.secret } : {}) }); res({ refresh: j.refresh_token, access: j.access_token, exp: Date.now() + (j.expires_in || 3000) * 1000 }); } catch (e) { rej(e); }
    });
    const t = setTimeout(() => { srv.close(); rej(new Error('Sign-in took too long.')); }, 5 * 60 * 1000);
    srv.on('error', () => rej(new Error('Could not start the sign-in. Close other apps that use port ' + PORT + ' and try again.')));
    srv.listen(PORT, '127.0.0.1', () => {
      const q = new URLSearchParams({ client_id: A.id, response_type: 'code', redirect_uri: REDIRECT, scope: A.scope, state, code_challenge: challenge, code_challenge_method: 'S256', ...A.extra });
      shell.openExternal(`${A.auth}?${q}`);
    });
  });
}
async function access(p) {
  const c = (S().cloud || {})[p] || {}; if (!c.refresh) throw new Error('Connect your account in Settings → Share links first.');
  if (c.access && c.exp > Date.now() + 60000) return c.access;
  const A = app(p), j = await form(A.token, { grant_type: 'refresh_token', refresh_token: c.refresh, client_id: A.id, ...(A.secret ? { client_secret: A.secret } : {}) });
  ctx.patchSecret(`share.cloud.${p}`, { ...c, access: j.access_token, exp: Date.now() + (j.expires_in || 3000) * 1000, refresh: j.refresh_token || c.refresh });
  return j.access_token;
}
async function chunks(file, size, fn) { const fd = fs.openSync(file, 'r'); try { let off = 0; const total = fs.statSync(file).size; while (off < total) { const n = Math.min(size, total - off), b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, off); await fn(b, off, total); off += n; } } finally { fs.closeSync(fd); } }
async function dropboxShare(file) {
  const tok = await access('dropbox'), H = { Authorization: 'Bearer ' + tok }, dest = `/Reelix Pro/${path.basename(file)}`;
  let sid = null;
  await chunks(file, 8 * 1048576, async (b, off, total) => {
    const last = off + b.length >= total;
    const url = sid ? (last ? 'finish' : 'append_v2') : last ? 'upload' : 'start';
    const arg = url === 'upload' ? { path: dest, mode: 'overwrite' } : url === 'start' ? {} : url === 'append_v2' ? { cursor: { session_id: sid, offset: off } } : { cursor: { session_id: sid, offset: off }, commit: { path: dest, mode: 'overwrite' } };
    const r = await fetch(`https://content.dropboxapi.com/2/files/${url === 'upload' ? 'upload' : 'upload_session/' + url}`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': JSON.stringify(arg) }, body: b });
    if (!r.ok) throw new Error('Dropbox upload failed (' + r.status + ').');
    if (url === 'start') sid = (await r.json()).session_id;
  });
  let r = await fetch('https://api.dropboxapi.com/2/sharing/create_shared_link_with_settings', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ path: dest }) });
  let j = await r.json().catch(() => ({}));
  if (j.url) return j.url;
  r = await fetch('https://api.dropboxapi.com/2/sharing/list_shared_links', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ path: dest, direct_only: true }) });
  j = await r.json().catch(() => ({})); if (j.links && j.links[0]) return j.links[0].url;
  throw new Error('Uploaded to Dropbox, but no link could be made.');
}
async function onedriveShare(file, o) {
  const tok = await access('onedrive'), H = { Authorization: 'Bearer ' + tok };
  let r = await fetch(`https://graph.microsoft.com/v1.0/me/drive/root:/Reelix Pro/${encodeURIComponent(path.basename(file))}:/createUploadSession`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }) });
  const up = await r.json(); if (!up.uploadUrl) throw new Error('OneDrive refused the upload.');
  let item = null;
  await chunks(file, 320 * 1024 * 30, async (b, off, total) => {
    const x = await fetch(up.uploadUrl, { method: 'PUT', headers: { 'Content-Length': String(b.length), 'Content-Range': `bytes ${off}-${off + b.length - 1}/${total}` }, body: b });
    if (!x.ok && x.status !== 202) throw new Error('OneDrive upload failed (' + x.status + ').');
    if (x.status === 200 || x.status === 201) item = await x.json();
  });
  const body = { type: 'view', scope: 'anonymous' }, exp = expiryDate(o.days); if (exp) body.expirationDateTime = exp.toISOString();
  if (o.password) body.password = o.password;
  r = await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${item.id}/createLink`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let j = await r.json().catch(() => ({}));
  if (!(j.link && j.link.webUrl) && (exp || o.password)) {   // expiry / password need OneDrive Premium: fall back to a normal link
    r = await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${item.id}/createLink`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'view', scope: 'anonymous' }) });
    j = await r.json().catch(() => ({}));
  }
  if (j.link && j.link.webUrl) return j.link.webUrl;
  throw new Error('Uploaded to OneDrive, but no link could be made.');
}
async function gdriveShare(file) {
  const tok = await access('gdrive'), H = { Authorization: 'Bearer ' + tok }, size = fs.statSync(file).size;
  let r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size) }, body: JSON.stringify({ name: path.basename(file) }) });
  const loc = r.headers.get('location'); if (!loc) throw new Error('Google Drive refused the upload.');
  let id = null;
  await chunks(file, 256 * 1024 * 32, async (b, off, total) => {
    const x = await fetch(loc, { method: 'PUT', headers: { 'Content-Length': String(b.length), 'Content-Range': `bytes ${off}-${off + b.length - 1}/${total}` }, body: b });
    if (x.status !== 308 && !x.ok) throw new Error('Google Drive upload failed (' + x.status + ').');
    if (x.ok) id = (await x.json()).id;
  });
  r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}/permissions`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'reader', type: 'anyone' }) });
  if (!r.ok) throw new Error('Uploaded to Google Drive, but the link could not be made public.');
  return `https://drive.google.com/file/d/${id}/view`;
}

// ---------------- public ----------------
async function shareLink(file, opts = {}) {
  const s = S(), t = s.target, o = { days: Number(s.expiryDays) || 0, password: opts.password || '' };
  if (t === 'synology') return synoShare(file, s.nas.synology, o);
  if (t === 'webdav') return davShare(file, s.nas.webdav, o);
  if (t === 'dropbox') return dropboxShare(file);
  if (t === 'onedrive') return onedriveShare(file, o);
  if (t === 'gdrive') return gdriveShare(file);
  throw new Error('Choose where share links are made in Settings → Share links.');
}
function init(c) {
  ctx = c;
  const { ipcMain, clipboard } = require('electron');
  ipcMain.handle('share-cert', async (_e, url) => { try { if (!/^https:\/\//i.test(url || '')) return { error: 'Use the NAS address starting with https:// (for Synology usually https://<nas>:5001).' }; return await certOf(url); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('share-test', async (_e, kind, otp) => {
    try {
      const n = (S().nas || {})[kind] || {};
      if (kind === 'synology') { const r = await synoLogin(n, otp); if (r.did) ctx.patchSecret('share.nas.synology.did', r.did); req('GET', `${n.url}/webapi/entry.cgi?api=SYNO.API.Auth&version=6&method=logout&session=FileStation&_sid=${encodeURIComponent(r.sid)}`, { pin: n.pin }).catch(() => {}); return { ok: true }; }
      const r = await req('PROPFIND', n.url, { pin: n.pin, headers: { Authorization: 'Basic ' + Buffer.from(`${n.user}:${n.pass}`).toString('base64'), Depth: '0' }, json: false });
      if (r.status === 401) throw new Error('The NAS user name or password is wrong.');
      if (r.status >= 400) throw new Error(`The NAS answered ${r.status}. Check the WebDAV address and that WebDAV is turned on.`);
      return { ok: true };
    } catch (e) { return { error: e.message, otp: !!e.otp }; }
  });
  ipcMain.handle('share-signin', async (_e, p) => { try { const t = await signIn(p); ctx.patchSecret(`share.cloud.${p}`, t); return { ok: true }; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('share-available', () => Object.fromEntries(Object.keys(APPS).map((p) => [p, available(p)])));
  ipcMain.handle('share-link', async (_e, file, opts) => {
    const id = 'sl' + Date.now(), lbl = 'Making a share link';
    ctx.progress(id, lbl, 0.1);
    try { const url = await shareLink(String(file), opts || {}); clipboard.writeText(url); ctx.log('share link made (' + S().target + ')'); return { url }; }
    catch (e) { return { error: e.message, otp: !!e.otp }; } finally { ctx.progress(id, lbl, 1, true); }
  });
}
module.exports = { init };
