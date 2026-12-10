// Phone as a camera: the phone opens a page served by Reelix Pro over the local Wi-Fi (HTTPS, because phone
// browsers only allow the camera on secure pages), and sends its camera picture as JPEG frames.
// The frames are offered on 127.0.0.1 as a motion-JPEG stream that FFmpeg (recordings) and the app (preview) read.
const https = require('https');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { app } = require('electron');

const DEVICE = '@phone';   // the value stored in settings.webcam.device for the phone camera
const LAN_PORT = 53710;
let lan = null, local = null, localPort = 0, token = '', last = null, lastAt = 0, frames = 0;
const raw = new Set(), multi = new Set();
const shared = new Map();   // id -> file, for "Send to phone"

function lanIp() {
  const all = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) all.push({ name, ip: a.address });
  }
  const priv = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  const skip = (n) => /vEthernet|VirtualBox|VMware|Hyper-V|WSL|Loopback|Tailscale|ZeroTier/i.test(n);
  const best = all.find((a) => priv(a.ip) && !skip(a.name)) || all.find((a) => priv(a.ip)) || all[0];
  return best ? best.ip : '127.0.0.1';
}

/** A self-signed certificate made once with Windows' own tools, kept in the app's data folder. */
function cert() {
  const file = path.join(app.getPath('userData'), 'phonecam.pfx'), passFile = file + '.pw';
  if (fs.existsSync(file) && fs.existsSync(passFile)) return Promise.resolve({ pfx: fs.readFileSync(file), passphrase: fs.readFileSync(passFile, 'utf8') });
  const pass = crypto.randomBytes(18).toString('hex');
  const ps = `$c = New-SelfSignedCertificate -DnsName 'reelix-pro.local' -FriendlyName 'Reelix Pro phone camera' -CertStoreLocation 'Cert:\\CurrentUser\\My' -NotAfter (Get-Date).AddYears(10) -KeyExportPolicy Exportable;
$p = ConvertTo-SecureString -String '${pass}' -Force -AsPlainText;
Export-PfxCertificate -Cert $c -FilePath '${file.replace(/'/g, "''")}' -Password $p | Out-Null;
Remove-Item -Path ('Cert:\\CurrentUser\\My\\' + $c.Thumbprint) -Force`;
  return new Promise((res, rej) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true, timeout: 30000 }, (err) => {
    if (err || !fs.existsSync(file)) return rej(new Error('Could not create the secure connection for the phone.'));
    fs.writeFileSync(passFile, pass);
    res({ pfx: fs.readFileSync(file), passphrase: pass });
  }));
}

function onFrame(buf) {
  if (!buf || buf.length < 200 || buf[0] !== 0xff || buf[1] !== 0xd8) return;
  last = buf; lastAt = Date.now(); frames++;
  for (const r of raw) { try { r.write(buf); } catch (_) { raw.delete(r); } }
  for (const r of multi) { try { r.write(`--rxframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${buf.length}\r\n\r\n`); r.write(buf); r.write('\r\n'); } catch (_) { multi.delete(r); } }
}

async function start() {
  if (!token) token = crypto.randomBytes(9).toString('base64url');
  if (!local) {
    local = http.createServer((req, res) => {
      if (req.url.startsWith('/cam.mjpg')) {          // for FFmpeg: JPEG frames one after another
        res.writeHead(200, { 'Content-Type': 'video/x-motion-jpeg', 'Cache-Control': 'no-store' });
        raw.add(res); req.on('close', () => raw.delete(res));
        if (last) res.write(last);
      } else if (req.url.startsWith('/view')) {      // for the app's preview <img>
        res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=rxframe', 'Cache-Control': 'no-store' });
        multi.add(res); req.on('close', () => multi.delete(res));
      } else { res.writeHead(404); res.end(); }
    });
    await new Promise((r) => local.listen(0, '127.0.0.1', r));
    localPort = local.address().port;
  }
  if (!lan) {
    const c = await cert();
    lan = https.createServer({ pfx: c.pfx, passphrase: c.passphrase }, (req, res) => {
      const u = new URL(req.url, 'https://x');
      if (u.searchParams.get('t') !== token) { res.writeHead(403); return res.end('This link is not valid any more. Scan the QR code in Reelix Pro again.'); }
      if (req.method === 'POST' && u.pathname === '/frame') {
        const parts = []; let n = 0;
        req.on('data', (d) => { n += d.length; if (n < 4e6) parts.push(d); });
        req.on('end', () => { onFrame(Buffer.concat(parts)); res.writeHead(204); res.end(); });
        return;
      }
      if (u.pathname === '/get') {          // "Send to phone": the phone downloads one capture
        const f = shared.get(u.searchParams.get('f') || '');
        if (!f || !fs.existsSync(f)) { res.writeHead(404); return res.end('This file is no longer shared.'); }
        const st = fs.statSync(f), name = path.basename(f);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': st.size, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'Cache-Control': 'no-store' });
        return fs.createReadStream(f).pipe(res);
      }
      if (u.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(PAGE); }
      res.writeHead(404); res.end();
    });
    await new Promise((r, j) => { lan.once('error', j); lan.listen(LAN_PORT, '0.0.0.0', r); });
  }
  return { url: `https://${lanIp()}:${LAN_PORT}/?t=${token}`, local: `http://127.0.0.1:${localPort}` };
}

function stop() {
  for (const r of [...raw, ...multi]) { try { r.end(); } catch (_) {} }
  raw.clear(); multi.clear();
  if (lan) { lan.close(); lan = null; }
  last = null; lastAt = 0; token = ''; shared.clear();
}

const live = () => !!lan && Date.now() - lastAt < 2500;
const ffmpegUrl = () => (localPort ? `http://127.0.0.1:${localPort}/cam.mjpg` : '');
const viewUrl = () => (localPort ? `http://127.0.0.1:${localPort}/view` : '');

function init({ ipcMain }) {
  ipcMain.handle('phone-start', async () => {
    try {
      const s = await start();
      const qr = await require('qrcode').toDataURL(s.url, { margin: 1, width: 360 });
      return { url: s.url, qr, view: viewUrl() };
    } catch (e) { return { error: e.code === 'EADDRINUSE' ? `Port ${LAN_PORT} is in use by another program.` : e.message }; }
  });
  ipcMain.handle('phone-send', async (_e, file) => {
    try {
      if (!file || !fs.existsSync(file)) return { error: 'The file was not found.' };
      const s = await start();
      const id = crypto.randomBytes(6).toString('base64url'); shared.set(id, file);
      const url = s.url.replace('/?t=', '/get?t=') + '&f=' + id;
      const qr = await require('qrcode').toDataURL(url, { margin: 1, width: 360 });
      return { url, qr, name: path.basename(file) };
    } catch (e) { return { error: e.code === 'EADDRINUSE' ? `Port ${LAN_PORT} is in use by another program.` : e.message }; }
  });
  ipcMain.handle('phone-status', () => ({ running: !!lan, live: live(), frames, view: viewUrl() }));
  ipcMain.handle('phone-stop', () => { stop(); return true; });
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Reelix Pro camera</title><style>
html,body{margin:0;height:100%;background:#0b0f19;color:#fff;font:16px system-ui,sans-serif}
video{position:fixed;inset:0;width:100%;height:100%;object-fit:contain;background:#000}
.bar{position:fixed;left:0;right:0;bottom:0;display:flex;gap:10px;justify-content:center;padding:14px 14px calc(14px + env(safe-area-inset-bottom));background:linear-gradient(transparent,rgba(0,0,0,.75))}
button{height:48px;padding:0 20px;border:0;border-radius:14px;background:#2563eb;color:#fff;font:600 16px system-ui}
button.ghost{background:rgba(255,255,255,.16)}
#st{position:fixed;top:0;left:0;right:0;padding:12px calc(14px + env(safe-area-inset-right)) 12px 14px;background:rgba(0,0,0,.55);font-size:14px;text-align:center}
</style></head><body>
<video id="v" playsinline muted autoplay></video>
<div id="st">Tap Start to use this phone as a camera in Reelix Pro.</div>
<div class="bar"><button id="go">Start</button><button class="ghost" id="flip">Switch camera</button><button class="ghost" id="hd">720p</button></div>
<script>
const v=document.getElementById('v'),st=document.getElementById('st'),c=document.createElement('canvas'),x=c.getContext('2d');
let facing='environment',stream=null,running=false,h=720,sent=0,t0=Date.now();
const q=location.search;
async function open(){
  if(stream)stream.getTracks().forEach(t=>t.stop());
  stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:facing,width:{ideal:h*16/9},height:{ideal:h},frameRate:{ideal:30}}});
  v.srcObject=stream;await v.play();
}
async function loop(){
  while(running){
    const s=performance.now();
    if(v.videoWidth){
      const k=Math.min(1,h/Math.min(v.videoWidth,v.videoHeight));c.width=Math.round(v.videoWidth*k);c.height=Math.round(v.videoHeight*k);
      x.drawImage(v,0,0,c.width,c.height);
      const b=await new Promise(r=>c.toBlob(r,'image/jpeg',0.72));
      try{await fetch('/frame'+q,{method:'POST',body:b,cache:'no-store'});sent++;}catch(e){st.textContent='Lost the connection to Reelix Pro. Check that the phone and PC are on the same Wi-Fi.';await new Promise(r=>setTimeout(r,1000));}
      if(Date.now()-t0>1000){st.textContent='Sending to Reelix Pro: '+sent+' frames per second';sent=0;t0=Date.now();}
    }
    const wait=1000/24-(performance.now()-s);if(wait>0)await new Promise(r=>setTimeout(r,wait));
  }
}
document.getElementById('go').onclick=async e=>{
  if(running){running=false;e.target.textContent='Start';st.textContent='Stopped.';return;}
  try{await open();running=true;e.target.textContent='Stop';if('wakeLock' in navigator)navigator.wakeLock.request('screen').catch(()=>{});loop();}
  catch(err){st.textContent='The camera could not be opened: '+err.message;}
};
document.getElementById('flip').onclick=async()=>{facing=facing==='environment'?'user':'environment';if(running)await open().catch(()=>{});};
document.getElementById('hd').onclick=async e=>{h=h===720?1080:h===1080?480:720;e.target.textContent=h+'p';if(running)await open().catch(()=>{});};
</script></body></html>`;

module.exports = { init, start, stop, live, ffmpegUrl, viewUrl, DEVICE };
