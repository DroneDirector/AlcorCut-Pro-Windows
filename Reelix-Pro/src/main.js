// Reelix Pro - main process
'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, screen, globalShortcut, Tray, Menu, nativeImage,
  clipboard, Notification, desktopCapturer, session, nativeTheme, safeStorage, protocol, net } = require('electron');
// Bundled on-device model files (camera background blur) are served from the app, read-only.
protocol.registerSchemesAsPrivileged([{ scheme: 'reelix-asset', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
const path = require('path');
const fs = require('fs');
const stats = require('./stats');
// cursor paths of recordings (for the follow-the-cursor vertical export), kept in the app's data folder
const cursorStore = (() => {
  const dir = () => path.join(app.getPath('userData'), 'cursor');
  const name = (f) => path.join(dir(), require('crypto').createHash('sha1').update(String(f).toLowerCase()).digest('hex') + '.json');
  return {
    save(f, list) { try { fs.mkdirSync(dir(), { recursive: true }); fs.writeFileSync(name(f), JSON.stringify(list)); } catch (_) {} },
    load(f) { try { return JSON.parse(fs.readFileSync(name(f), 'utf8')); } catch (_) { return null; } },
  };
})();
let settings;
stats.init({ userData: app.getPath('userData'), settings: () => settings || {}, appVersion: app.getVersion(), ipcMain });
const { autoUpdater } = require('electron-updater');
const engine = require('./engine');
engine.setCursorLookup((f) => cursorStore.load(f));
const { License } = require('./license');
const features = require('./features');
const stream = require('./stream');
const crash = require('./crash');
const extras = require('./extras');
const textedit = require('./textedit');
const plus2 = require('./plus2');
const gallery2 = require('./gallery2');
const chat = require('./chat');
const creator = require('./creator');
const protect = require('./protect');
const i18n = require('./renderer/i18n');
const tr = (t) => i18n.translator(settings.general.language, app.getLocale())(t);
const winHelper = require('./win/helper');
crash.init({ userData: app.getPath('userData'), settings: () => settings });
const booster = require('./booster');
booster.init({ userData: app.getPath('userData'), settings: () => settings, send: (ch, d) => send(ch, d), log: (l) => crash.log(l),
  foreground: () => winHelper.foreground(), apps: () => winHelper.apps(), get fps() { return fps; } });
const gameOverlay = require('./gameoverlay');
const recovery = require('./recovery');
const fps = require('./fps');
const profiles = require('./profiles');
const discord = require('./discord');
const msfs = require('./msfs');
const sensors = require('./sensors');
const crosshair = require('./crosshair');
const sessions = require('./sessions');
const vault = require('./vault');
const share = require('./share');
const phonecam = require('./phonecam');
const plus = require('./plus');
const activeTmp2 = () => [recorder && recorder.tmpDir, replay && replay.tmpDir];
fps.init({ foreground: () => winHelper.foreground(), log: (l) => crash.log(l) });
discord.init({ ipcMain, settings: () => settings, log: (l) => crash.log(l), toast: (kind, text) => send('toast', { kind, text }),
  progress: (id, label, p, done) => send('task-progress', { id, label, p, done: !!done }) });
crosshair.init({ settings: () => settings, patch: (p, v) => send('settings-patch', { path: p, value: v }), protect: (w, hide) => protect.apply(w, hide) });
sessions.init({ heat: plus, settings: () => settings, foreground: () => winHelper.foreground(), apps: () => winHelper.apps(), fps, send: (ch, d) => send(ch, d), log: (l) => crash.log(l) });
share.init({ settings: () => settings, log: (l) => crash.log(l), progress: (id, label, p, done) => send('task-progress', { id, label, p, done: !!done }),
  patchSecret: (p, v) => { const ks = p.split('.'); let o = settings; ks.slice(0, -1).forEach((k) => (o = o[k] = o[k] || {})); o[ks.at(-1)] = v; saveSettings(); send('settings-patch', { path: p, value: v }); } });
plus.init({ settings: () => settings, protect: (w, hide) => protect.apply(w, hide), patch: (p, v) => send('settings-patch', { path: p, value: v }),
  toast: (kind, text) => send('toast', { kind, text }), input: require('./input'), uniquePath: engine.uniquePath,
  doAction: (a) => { if (a === 'boost') booster.boost({}); else if (a === 'unboost') booster.restore(); else runAction(a, true); } });
profiles.init({ settings: () => settings, apps: () => winHelper.apps(), foreground: () => winHelper.foreground(), recording: () => !!recorder,
  apply: (d) => send('settings-apply', d), toast: (kind, text) => send('toast', { kind, text }) });
gameOverlay.init({
  settings: () => settings, gpu: () => winHelper.gpu(), recent: () => recent(), runAction: (a) => runAction(a, true), booster,
  recState: () => ({ state: recorder ? recorder.state : 'idle', elapsed: elapsed() }),
  boosterState: () => booster.state(),
  liveState: () => (onAirState ? { on: true, platforms: onAirState.platforms, started: onAirState.started } : { on: false }),
  patch: (p, v) => send('settings-patch', { path: p, value: v }),   // the main window saves it, so everything reacts as if changed there
  fps, sensors, protect: (w) => protect.apply(w, () => true), studio: (a) => send('studio-action', a),
  showApp: (page) => { if (win && !win.isDestroyed()) { win.show(); win.focus(); if (page) send('go-page', page); } },
});
// the log file keeps what happened (errors, recordings, streams, updates) so it can be sent to support
crash.log(`start Reelix Pro ${app.getVersion()} · ${process.platform} ${require('os').release()} ${process.arch}`);
{ const ce = console.error.bind(console); console.error = (...a) => { try { crash.log('error: ' + a.map((x) => (x && x.stack) || String(x)).join(' ').slice(0, 800)); } catch (_) {} ce(...a); }; }
let license = null;
const activated = () => !!(license && license.status().active);

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setAppUserModelId('fo.dronedirector.reelixpro');

const R = (...p) => path.join(__dirname, 'renderer', ...p);
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');
const THUMBS = () => path.join(app.getPath('userData'), 'thumbs');

let win = null, hud = null, regionWin = null, tray = null, recorder = null, recorder2 = null;
let recStart = 0, pausedTotal = 0, pausedAt = 0, quitting = false;

// ---------------- settings ----------------
function defaults() {
  return {
    video: { resolution: 'native', fps: 60, bitrate: 60, rateControl: 'vbr', codec: 'hevc', accel: 'auto', container: 'mp4',
      engine: 'ddagrab', scaleMode: 'fit', cursor: true, quality: 'balanced', display: 0, systemAudio: true, mic: false,
      micDevice: '', audioBitrate: 192, countdownEnabled: false, countdown: 3, showHud: false, target: 'display', windowTitle: '', activeWindow: false, maxMinutes: 0,
      showClicks: false, showKeys: false, spotlight: false, cursorHalo: false, haloSize: 26, haloColor: '', silenceCut: false, silenceMin: 1.2, trimEdges: false, cursorTrack: true, micGate: false, spotSize: 170, autoZoom: false, zoomLevel: 1.8, idlePause: false, secondScreen: 'off', cleanDesktop: false, autoApps: [], idleCursor: false, idleCursorSec: 3, alsoVertical: 'off',
      splitMinutes: 0, splitGB: 0, separateTracks: false, micNoise: true, micLevel: true, blurAreas: [], extraMics: [],
      hdr: false, appAudio: { mode: 'all', app: '' }, appTracks: [] },
    presets: [],
    repeat: { seconds: 5, count: 0 },
    draw: { color: '#3d8bff', size: 6, fade: false },
    guide: { delay: 250 },
    subtitles: { model: 'base', lang: 'auto', burn: false },
    youtube: { chapters: true, clientId: '', clientSecret: '', token: '', channel: '', privacy: 'unlisted', endLive: true },
    redact: { auto: false, emails: true, phones: true, cards: true, ibans: true, ips: true, urls: false, style: 'blur' },
    beautify: { bg: 'ocean', padding: 64, radius: 18, shadow: true },
    scroll: { clicks: 5, delay: 450, maxSteps: 40, dir: 'down' },
    watch: { interval: 10, threshold: 5, save: true, notify: true },
    timelapse: { interval: 5, makeVideo: true, fps: 30 },
    schedules: [],
    history: { ocr: true, indexVideos: false, indexScreen: true },
    facebook: { appId: '', token: '', userName: '', pages: [], groups: [] },
    webcam: { enabled: false, device: '', size: 22, position: 'bl', shape: 'rounded', mirror: true, extra: [], separateFile: false },
    replay: { enabled: false, seconds: 60, auto: { enabled: false, sensitivity: 'normal', cooldown: 30 } },
    privacy: { stats: false, apps: [], mode: 'blur', errorReports: false },
    profiles: { enabled: true, list: [], active: null },
    crosshair: { enabled: false, style: 'cross', color: '#00ff66', size: 10, thickness: 2, gap: 4, outline: true, opacity: 100, inRecording: false, display: 'primary', offsetX: 0, offsetY: 0 },
    battery: { enabled: true, fps: 30, background: false },
    gaming: { kd: { enabled: false, kills: 0, deaths: 0, place: 'tr', inRecording: true, label: '' }, pad: { enabled: false, place: 'bl', inRecording: true, size: 'normal', opacity: 85 }, heatmap: { enabled: false } },
    soundboard: { enabled: false, volume: 80, slots: [{ synth: 'airhorn' }, { synth: 'applause' }, { synth: 'rimshot' }, { synth: 'sad' }, { synth: 'fanfare' }, { synth: 'ding' }, { synth: 'drumroll' }, { synth: 'boing' }] },
    tts: { enabled: false, mode: 'all', command: '!say', onlyLive: true, sayName: true, gap: 3, maxLen: 150, blocked: '', voice: '', rate: 1, volume: 80 },
    macros: { list: [] },
    a11y: { colorblind: 'off' },
    share: { discord: { enabled: false, url: '', images: true, videos: true, shrink: true, limitMB: 10, message: '' },
      target: 'off', expiryDays: 0, cloud: {}, apps: { dropbox: { id: '' }, onedrive: { id: '' }, gdrive: { id: '', secret: '' } },
      nas: { synology: { url: '', user: '', pass: '', folder: 'home/Reelix Pro', pin: '', did: '' }, webdav: { url: '', user: '', pass: '', folder: 'Reelix Pro', pin: '', publicBase: '' } } },
    booster: { plan: 'high', closeApps: [], force: false, memory: true, gameMode: true, quiet: true, dns: false, temp: false, priority: true, auto: false, games: [], sound: true, launch: { enabled: false, active: '', games: [] } },
    live: {
      canvas: { w: 1920, h: 1080, fps: 60 },
      camera: '', cameraRes: '1920x1080', mic: '', monitorDevice: '', desktopAudio: true,
      micNoise: true, micGate: false, gateDb: -45, micComp: true, micGain: 0, monitor: false,
      transition: 'fade', transitionMs: 400, record: false, connCheck: true, recordCodec: 'hevc', recordKbps: 40000,
      onAir: { show: true, position: 'tr', hide: true, compact: false, title: true },
      monitor: { show: false, place: 'br', size: 'm', display: 0, fps: 24, capture: false },
      stinger: { file: '', cut: 500 },
      chat: { enabled: false, twitch: '', youtube: false, commands: [{ cmd: '!socials', layer: '', seconds: 10 }], cooldown: 20 },
      pinned: { text: '', show: false, place: 'bc' },
      dest: {
        youtube: { enabled: false, key: '', server: '', quality: 'max', codec: 'h264', height: 1080, kbps: 12000 },
        twitch: { enabled: false, key: '', server: '', quality: 'max', codec: 'h264', height: 1080, kbps: 6000 },
        facebook: { enabled: false, key: '', server: '', quality: 'max', codec: 'h264', height: 1080, kbps: 9000 },
        custom: { enabled: false, url: '', key: '', quality: 'custom', codec: 'h264', height: 1080, kbps: 8000 },
      },
    },
    prompter: { text: '', speed: 40, size: 42, mirror: false, opacity: 0.85, width: 760, height: 300, bounds: null, align: 'center' },
    timer: { mode: 'stopwatch', minutes: 10, place: 'tr', size: 'normal', capture: true, label: '' },
    remote: { enabled: false, api: false, port: 8765, key: '' },
    msfs: { enabled: false, v2024: { path: '', installed: false }, v2020: { path: '', installed: false } },
    midi: { enabled: false, map: {} },
    autoUpload: { youtube: false, privacy: 'unlisted', minSeconds: 0, copyLink: true },
    brand: { name: '', primary: '#1f5fd6', secondary: '#0b1a3a', text: '#ffffff', logo: '', font: 'Segoe UI' },
    game: { enabled: false, list: [], replay: true, preset: '' },
    audio: { format: 'mp3', system: false, mic: true, micDevice: '', noise: true, level: true, music: '', musicVolume: 0.25 },
    perf: { enabled: false, place: 'bar', capture: false, size: 'normal', layout: 'column', bg: 72, show: { gamefps: true, ping: false, gputemp: false, time: false, fps: true, dropped: true, bitrate: true, size: true, cpu: true, gpu: true, encoder: false, ram: true, disk: false, speed: false } },
    image: { format: 'png', quality: 92, cursor: false, delay: 0, copyToClipboard: true, beautify: false, loupe: true, freeze: false, reviewAfter: false },
    watermark: { enabled: false, applyImages: true, applyVideos: true, type: 'text', text: '© DroneDirector', timestamp: false,
      color: '#ffffff', opacity: 0.8, fontSize: 3, bold: true, shadow: true, box: false, imagePath: '', imageScale: 12,
      position: 'br', textPosition: 'bl', margin: 3,
      anim: { preset: 'none', in: 'none', loop: 'none', out: 'none', mode: 'always', every: 30, show: 8, speed: 1 } },
    storage: { videoDir: path.join(app.getPath('videos'), 'Reelix Pro'), imageDir: path.join(app.getPath('pictures'), 'Reelix Pro'),
      nameTemplate: 'Reelix_{date}_{time}', sortByDate: false, cloudDir: '', autoCloud: false,
      guard: { enabled: true, warnGB: 5, stopGB: 1 },
      backup: { enabled: true, dir: '', every: 7, keep: 8, last: 0 },
      cleanup: { enabled: false, byAge: true, days: 90, bySpace: false, minFreeGB: 20, what: 'all', keepFavs: true, keepAlbums: true, lastRun: 0 } },
    hotkeys: { record: 'F9', pause: 'F10', screenshot: 'F8', region: 'CommandOrControl+Shift+F8', replay: 'Alt+F10',
      ocr: 'CommandOrControl+Shift+T', scrollShot: 'CommandOrControl+Shift+S', windowShot: 'Alt+F8', picker: '', ruler: '', timelapse: '', live: '', micMute: '', gameOverlay: 'Alt+G', crosshair: '', kill: '', death: '', kdReset: '', clipHistory: '', sound1: '', sound2: '', sound3: '', sound4: '', sound5: '', sound6: '', sound7: '', sound8: '', marker: 'CommandOrControl+Shift+M', draw: 'CommandOrControl+Shift+D', guide: 'CommandOrControl+Shift+G', repeatShot: '', prompter: '', timer: '', qr: '', nextScene: '', prevScene: '', liveZoom: 'CommandOrControl+Alt+Z' },
    // Gamepad combos are lists of standard-mapping button indices, e.g. [4,5,0] = LB + RB + A
    gamepad: { enabled: false, record: [8, 0], pause: [8, 1], screenshot: [8, 3], region: [8, 2], replay: [8, 5], ocr: [], scrollShot: [], windowShot: [] },
    general: { hideCursor: false, uiScale: 1, sessionSummary: true, diagnose: true, background: 'dots', bgSpeed: 1, bgStrength: 1, overlayOpacity: 30, hideOnCapture: true, minimizeOnRecord: true, hideFromCapture: true, captureSound: -1, recordSound: -1, soundVolume: 0.7, notifications: true,
      autoUpdate: true, startMinimized: false, startWithWindows: false, minimizeToTray: false, closeToTray: true,
      themeMode: 'dark', look: 'deep-blue', windowMode: 'windowed', accent: '#1f5fd6', language: 'auto', overlayCapture: 'each', captureMode: 'video' }
  };
}
function merge(a, b) { for (const k of Object.keys(b || {})) a[k] = (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) ? merge(a[k] || {}, b[k]) : b[k]; return a; }
settings = defaults();
let downloadedInstaller = '';   // the update installer electron-updater downloaded
protect.init(() => settings);
try { settings = merge(defaults(), JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8'))); } catch (_) {}
// Secrets (stream keys, Facebook token) are stored encrypted with Windows DPAPI via safeStorage:
// they only decrypt for the same Windows user on the same PC.
function seal(v) {
  if (!v || typeof v !== 'string' || v.startsWith('enc:')) return v;
  try { if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(v).toString('base64'); } catch (_) {}
  return v;
}
function unseal(v) {
  if (typeof v !== 'string' || !v.startsWith('enc:')) return v;
  try { return safeStorage.decryptString(Buffer.from(v.slice(4), 'base64')); } catch (_) { return ''; }
}
function mapLiveKeys(live, fn) { const c = JSON.parse(JSON.stringify(live || {})); for (const d of Object.values(c.dest || {})) if (d && 'key' in d) d.key = fn(d.key); return c; }
const sealLive = (live) => mapLiveKeys(live, seal);
const unsealLive = (live) => mapLiveKeys(live, unseal);
function saveSettings() {
  fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true });
  const sh = settings.share || {}, nas = sh.nas || {}, cloud = {};
  for (const [k, v] of Object.entries(sh.cloud || {})) cloud[k] = { ...v, refresh: seal(v && v.refresh), access: seal(v && v.access) };
  const apps = { ...(sh.apps || {}), gdrive: { ...((sh.apps || {}).gdrive || {}), secret: seal(((sh.apps || {}).gdrive || {}).secret) } };
  const out = { ...settings, share: { ...sh, discord: { ...sh.discord, url: seal((sh.discord || {}).url) }, cloud, apps,
    nas: { synology: { ...nas.synology, pass: seal((nas.synology || {}).pass), did: seal((nas.synology || {}).did) }, webdav: { ...nas.webdav, pass: seal((nas.webdav || {}).pass) } } }, live: sealLive(settings.live), facebook: { ...settings.facebook, token: seal(settings.facebook.token) }, youtube: { ...settings.youtube, token: seal(settings.youtube.token), clientSecret: seal(settings.youtube.clientSecret) } };
  fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(out, null, 2));
}
function unsealSettings() {
  const sh = settings.share || {};
  if (sh.discord) sh.discord.url = unseal(sh.discord.url);
  if (sh.apps && sh.apps.gdrive) sh.apps.gdrive.secret = unseal(sh.apps.gdrive.secret);
  if (sh.nas && sh.nas.synology) { sh.nas.synology.pass = unseal(sh.nas.synology.pass); sh.nas.synology.did = unseal(sh.nas.synology.did); }
  if (sh.nas && sh.nas.webdav) sh.nas.webdav.pass = unseal(sh.nas.webdav.pass);
  for (const v of Object.values(sh.cloud || {})) if (v) { v.refresh = unseal(v.refresh); v.access = unseal(v.access); } settings.live = unsealLive(settings.live); settings.facebook.token = unseal(settings.facebook.token); settings.youtube.token = unseal(settings.youtube.token); settings.youtube.clientSecret = unseal(settings.youtube.clientSecret); }

function outDir(kind) {
  let d = kind === 'video' ? settings.storage.videoDir : settings.storage.imageDir;
  if (settings.storage.sortByDate) { const n = new Date(); d = path.join(d, `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`); }
  fs.mkdirSync(d, { recursive: true });
  return d;
}

// ---------------- geometry ----------------
/** The capture area in screen DIP coordinates (for click positions). */
function captureRectDip(region) {
  const all = screen.getAllDisplays();
  if (!region && !forceDisplay && settings.video.target === 'window') return null;
  if (!region && !forceDisplay && settings.video.target === 'all') { const b = all.map((d) => d.bounds); const x0 = Math.min(...b.map((r) => r.x)), y0 = Math.min(...b.map((r) => r.y)); return { x: x0, y: y0, width: Math.max(...b.map((r) => r.x + r.width)) - x0, height: Math.max(...b.map((r) => r.y + r.height)) - y0 }; }
  const d = all[Math.min(settings.video.display || 0, all.length - 1)];
  return region ? { x: d.bounds.x + region.x, y: d.bounds.y + region.y, width: region.w, height: region.h } : d.bounds;
}
function displays() {
  return screen.getAllDisplays().map((d, i) => ({ index: i, id: d.id, label: `Display ${i + 1}${d.id === screen.getPrimaryDisplay().id ? ' (main)' : ''}`,
    w: Math.round(d.size.width * d.scaleFactor), h: Math.round(d.size.height * d.scaleFactor), scale: d.scaleFactor }));
}
let forceDisplay = false;   // "Record full screen": capture the whole display whatever the Source setting is
function geoFor(region, displayOverride, forceScreen) {
  const all = screen.getAllDisplays();
  if (!region && !forceScreen && !forceDisplay && settings.video.target === 'window' && settings.video.windowTitle) return { windowTitle: settings.video.windowTitle, displayIndex: 0, physX: 0, physY: 0, physW: 1920, physH: 1080, relX: 0, relY: 0 };
  if (!region && !forceDisplay && !forceScreen && settings.video.target === 'all') {
    const rs = all.map((d) => (process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : d.bounds));
    const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y));
    const x1 = Math.max(...rs.map((r) => r.x + r.width)), y1 = Math.max(...rs.map((r) => r.y + r.height));
    return { allDisplays: true, displayIndex: 0, physX: x0, physY: y0, physW: engine.even(x1 - x0), physH: engine.even(y1 - y0), relX: 0, relY: 0 };
  }
  const idx = Math.min(displayOverride ?? settings.video.display ?? 0, all.length - 1);
  const d = all[idx];
  const phys = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : { ...d.bounds };
  const pw = Math.round(d.size.width * d.scaleFactor), ph = Math.round(d.size.height * d.scaleFactor);
  let g = { displayIndex: idx, physX: phys.x, physY: phys.y, physW: pw, physH: ph, relX: 0, relY: 0 };
  if (region) {
    const s = d.scaleFactor;
    const rx = Math.round(region.x * s), ry = Math.round(region.y * s);
    g = { ...g, relX: rx, relY: ry, physX: phys.x + rx, physY: phys.y + ry,
      physW: engine.even(Math.min(region.w * s, pw - rx)), physH: engine.even(Math.min(region.h * s, ph - ry)) };
  }
  return g;
}

// Window recording: capture the window's area of the screen (works for every app, also GPU-drawn ones like
// browsers, games and Reelix itself, which the old window-title capture showed as black).
let recordingSelf = false;
function isOwnWindowTitle(t) { return !!(win && t && t === win.getTitle()); }
async function windowGeo(title) {
  let rect = null;
  if (isOwnWindowTitle(title)) {
    if (win.isMinimized()) win.restore(); if (!win.isVisible()) win.show();
    const b = win.getBounds(); rect = process.platform === 'win32' ? screen.dipToScreenRect(win, b) : b;
  } else {
    const r = await winHelper.winRect(title, true, settings.video.windowProcess);
    if (!r || !r.found || r.w < 16 || r.h < 16) return null;
    if (r.process && r.process !== settings.video.windowProcess) { settings.video.windowProcess = r.process; saveSettings(); }   // remembered, so the window is found again after its title changes
    rect = { x: r.x, y: r.y, width: r.w, height: r.h };
  }
  const all = screen.getAllDisplays(), cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
  let idx = 0, phys = null;
  all.forEach((d, i) => { const p = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : d.bounds; if (cx >= p.x && cx < p.x + p.width && cy >= p.y && cy < p.y + p.height) { idx = i; phys = p; } });
  if (!phys) { const d = all[0]; phys = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : d.bounds; idx = 0; }
  const relX = Math.max(0, rect.x - phys.x), relY = Math.max(0, rect.y - phys.y);
  const w = engine.even(Math.min(rect.width - Math.max(0, phys.x - rect.x), phys.width - relX)), h = engine.even(Math.min(rect.height - Math.max(0, phys.y - rect.y), phys.height - relY));
  return { displayIndex: idx, physX: phys.x + relX, physY: phys.y + relY, physW: w, physH: h, relX, relY, windowArea: title };
}

// ---------------- windows ----------------
function createMain() {
  // Fit the window to the screen's work area, so it never opens larger than the screen at 125-200% scaling.
  const wa = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1320, Math.round(wa.width * 0.92)), height: Math.min(840, Math.round(wa.height * 0.92)),
    minWidth: Math.min(820, wa.width), minHeight: Math.min(520, wa.height), center: true, frame: false, show: false, backgroundColor: '#07060f',
    icon: R('icon.png'), title: 'Reelix Pro',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  win.loadFile(R('index.html'));
  win.webContents.on('did-finish-load', () => { try { win.webContents.setZoomFactor(Math.max(0.8, Math.min(1.6, +settings.general.uiScale || 1))); } catch (_) {} });
  const launchedHidden = process.argv.includes('--hidden');
  win.once('ready-to-show', () => { if (!settings.general.startMinimized && !launchedHidden) win.show(); if (settings.general.windowMode !== 'windowed') applyWindowMode(settings.general.windowMode); });
  // video full screen (the player's full-screen button): make sure the window may go full screen in every window mode,
  // and put the window back exactly as it was afterwards
  let htmlFs = null;
  win.webContents.on('enter-html-full-screen', () => {
    htmlFs = { resizable: win.isResizable(), movable: win.isMovable(), wasFull: win.isFullScreen() };
    win.setResizable(true); win.setMovable(true);
    if (!win.isFullScreen()) win.setFullScreen(true);
  });
  win.webContents.on('leave-html-full-screen', () => {
    const st = htmlFs; htmlFs = null; if (!st) return;
    if (!st.wasFull && win.isFullScreen()) win.setFullScreen(false);
    setTimeout(() => { if (settings.general.windowMode !== 'windowed') applyWindowMode(settings.general.windowMode); else { win.setResizable(st.resizable); win.setMovable(st.movable); } }, 250);
  });
  win.on('leave-full-screen', () => { if (htmlFs) return; if (settings.general.windowMode === 'fullscreen') { settings.general.windowMode = 'windowed'; saveSettings(); send('window-mode', 'windowed'); } });
  win.on('close', (e) => {
    if (quitting) return;
    if (!settings.general.closeToTray) { quitting = true; app.quit(); return; }
    e.preventDefault(); win.hide(); notify('Reelix is still running', 'Find it in the system tray. Hotkeys stay active.');
  });
  win.on('minimize', (e) => {
    // optional: minimize to the system tray instead of the taskbar (not while recording, so the window stays reachable)
    if (settings.general.minimizeToTray && !recorder) { e.preventDefault(); win.hide(); }
  });
  win.on('maximize', () => send('win-state', 'max'));
  win.on('unmaximize', () => send('win-state', 'normal'));
  applyContentProtection();
}
// ---------------- window modes: windowed / borderless (whole monitor) / full screen ----------------
let normalBounds = null;
function applyWindowMode(mode) {
  if (!win) return;
  const d = screen.getDisplayMatching(win.getBounds());
  if (mode !== 'windowed' && !normalBounds && !win.isFullScreen()) normalBounds = win.isMaximized() ? null : win.getBounds();
  if (mode === 'fullscreen') { win.setResizable(true); win.setFullScreen(true); }
  else if (mode === 'borderless') { if (win.isFullScreen()) win.setFullScreen(false); if (win.isMaximized()) win.unmaximize(); win.setBounds(d.bounds); win.setResizable(false); win.setMovable(false); }
  else { if (win.isFullScreen()) win.setFullScreen(false); win.setResizable(true); win.setMovable(true); if (normalBounds) win.setBounds(normalBounds); else win.center(); normalBounds = null; }
  send('window-mode', mode);
}
function applyContentProtection() { if (win) win.setContentProtection(!!settings.general.hideFromCapture); protect.refresh(); }
function send(ch, data) {
  try {
    if (ch === 'captured' && data) stats.bump(data.type === 'image' ? 'screenshots' : data.type === 'audio' ? 'audio' : 'videos');
    else if (ch === 'stream-stats' && data && data.frame && data.frame < 120) stats.bump('streams');
    if (ch === 'toast' && data && data.kind === 'error') crash.report(recorder ? 'recording' : stream.isLive && stream.isLive() ? 'live' : 'app', data.text);
    if (ch === 'stream-ended' && data && data.error) crash.report('live', `The live stream stopped (code ${data.code}): ${data.error}`);
    else if (ch === 'rec-state' && data && data.state !== undefined) crash.log('recording: ' + data.state + (data.info ? ` (${data.info.res || ''} ${data.info.encoder || ''})` : ''));
    else if (ch === 'stream-ended') crash.log('stream ended' + (data && data.error ? ': ' + String(data.error).slice(0, 300) : ''));
    else if (ch === 'update' && data && (data.state === 'error' || data.state === 'ready' || data.state === 'installing')) crash.log('update: ' + data.state + (data.message ? ' ' + data.message : '') + (data.version ? ' ' + data.version : ''));
  } catch (_) {}
  if (win && !win.isDestroyed()) win.webContents.send(ch, data);
}

function createHud() {
  const d = screen.getAllDisplays()[Math.min(settings.video.display || 0, screen.getAllDisplays().length - 1)];
  hud = new BrowserWindow({
    width: perfInBar() ? 500 : 384, height: perfInBar() ? 112 : 64, x: d.workArea.x + Math.round(d.workArea.width / 2 - (perfInBar() ? 250 : 192)), y: d.workArea.y + 18,
    frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, focusable: true, show: false, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true }
  });
  hud.setAlwaysOnTop(true, 'screen-saver');
  protect.apply(hud, true); // the HUD stays out of recordings (unless all overlays are set to be recorded)
  hud.loadFile(R('hud.html'));
  hud.once('ready-to-show', () => hud.showInactive());
  hud.on('closed', () => { hud = null; });
}

function countdown(sec) {
  return new Promise((resolve) => {
    if (!sec) return resolve();
    const d = screen.getAllDisplays()[Math.min(settings.video.display || 0, screen.getAllDisplays().length - 1)];
    const cw = new BrowserWindow({ ...d.bounds, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false,
      resizable: false, hasShadow: false, webPreferences: { contextIsolation: true } });
    cw.setIgnoreMouseEvents(true);
    protect.apply(cw, true);
    cw.setAlwaysOnTop(true, 'screen-saver');
    cw.loadFile(R('countdown.html'), { query: { s: String(sec), accent: settings.general.accent } });
    setTimeout(() => { if (!cw.isDestroyed()) cw.close(); resolve(); }, sec * 1000 + 150);
  });
}

async function selectRegion(help, frozen) {
  if (frozen) return selectRegionWin(help, frozen, true);
  // A still frame of the display feeds the pixel loupe while the area is dragged.
  let bg = '';
  if (settings.image.loupe !== false && !regionWin) {
    try { bg = await engine.grabFrame(geoFor(null), path.join(require('os').tmpdir(), `reelix_loupe_${Date.now()}.png`), settings.video.engine); } catch (_) { bg = ''; }
  }
  const rect = await selectRegionWin(help, bg);
  if (bg) fs.unlink(bg, () => {});
  return rect;
}
function selectRegionWin(help, bg, freeze) {
  return new Promise((resolve) => {
    if (regionWin) { regionWin.focus(); return resolve(null); }
    const all = screen.getAllDisplays();
    const d = all[Math.min(settings.video.display || 0, all.length - 1)];
    regionWin = new BrowserWindow({ ...d.bounds, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: false,
      movable: false, hasShadow: false, fullscreenable: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
    regionWin.setAlwaysOnTop(true, 'screen-saver');
    regionWin.setContentProtection(true);
    regionWin.loadFile(R('region.html'), { query: { accent: settings.general.accent, help: help || '', bg: bg || '', freeze: freeze ? '1' : '' } });
    regionWin.once('ready-to-show', () => { regionWin.show(); regionWin.focus(); });
    const done = (_e, rect) => { ipcMain.removeListener('region-done', done); if (regionWin && !regionWin.isDestroyed()) regionWin.close(); regionWin = null; resolve(rect || null); };
    ipcMain.on('region-done', done);
    regionWin.on('closed', () => { regionWin = null; ipcMain.removeListener('region-done', done); resolve(null); });
  });
}

function hideMain(on, force) {
  if (!win || (!force && (settings.general.hideFromCapture || !settings.general.hideOnCapture))) return;
  if (on) { hideMain.was = win.isVisible(); if (hideMain.was) win.hide(); } else if (hideMain.was) { win.show(); hideMain.was = false; }
}
async function captured(type, file, fg) {
  send('captured', { type, file });
  notify(type === 'image' ? 'Screenshot saved' : type === 'audio' ? 'Audio saved' : 'Recording saved', path.basename(file), file);
  features.record(file, type, fg || (await features.foreground()));
  creator.afterCapture(type, file).catch(() => {});
  discord.queueSend(type, file);
  sessions.noteCapture(type, file);
  if (type === 'video') textedit.auto(file);
  plus.noteCapture(type, file);
  if (settings.storage.autoCloud && settings.storage.cloudDir) {
    try { fs.copyFileSync(file, engine.uniquePath(settings.storage.cloudDir, path.basename(file, path.extname(file)), path.extname(file).slice(1))); } catch (_) {}
  }
}
function notify(title, body, file) {
  if (!settings.general.notifications || !Notification.isSupported()) return;
  const n = new Notification({ title: tr(title), body: tr(body), icon: R('icon.png'), silent: true });
  if (file) n.on('click', () => shell.showItemInFolder(file));
  n.show();
}

// ---------------- capture actions ----------------
/** A copy of the settings for one capture: "Hide the mouse pointer" in Settings wins over the per-capture pointer switches. */
function capSettings() {
  const c = JSON.parse(JSON.stringify(settings));
  if (settings.general.hideCursor) { c.image.cursor = false; c.video.cursor = false; }
  return c;
}
/** Private apps: their windows inside the capture area, as blur (or cover) boxes in fractions of the picture. */
async function privateBoxes(geo) {
  const p = settings.privacy || {};
  if (!p.apps || !p.apps.length || process.platform !== 'win32' || !geo || geo.windowTitle) return [];
  const rects = await winHelper.privRects(p.apps);
  const out = [];
  for (const r of rects) {
    const x0 = Math.max(r.x, geo.physX), y0 = Math.max(r.y, geo.physY), x1 = Math.min(r.x + r.w, geo.physX + geo.physW), y1 = Math.min(r.y + r.h, geo.physY + geo.physH);
    if (x1 - x0 < 8 || y1 - y0 < 8) continue;
    out.push({ x: (x0 - geo.physX) / geo.physW, y: (y0 - geo.physY) / geo.physH, w: (x1 - x0) / geo.physW, h: (y1 - y0) / geo.physH, solid: p.mode === 'hide' });
  }
  return out;
}
// Hide the pointer after it has been still for a few seconds while recording (it comes back when the mouse moves).
let idleCur = null;
function idleCursorStart(s) {
  if (process.platform !== 'win32' || idleCur || !s.video.idleCursor || s.video.cursor === false) return;
  const script = path.join(__dirname, 'win', 'cursor.ps1').replace('app.asar', 'app.asar.unpacked');
  try { idleCur = require('child_process').spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Seconds', String(Math.max(1, s.video.idleCursorSec || 3)), '-ParentPid', String(process.pid)], { windowsHide: true }); } catch (_) { idleCur = null; }
}
function idleCursorStop() {
  if (!idleCur) return;
  try { idleCur.kill(); } catch (_) {}
  idleCur = null;
  const script = path.join(__dirname, 'win', 'cursor.ps1').replace('app.asar', 'app.asar.unpacked');
  try { require('child_process').spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Restore'], { windowsHide: true }); } catch (_) {}
}
// ---- step recorder: a numbered screenshot (with the cursor shown) on each click, exported as a PDF how-to ----
const stepRec = { on: false, steps: [], unsub: null, dir: null, last: 0 };
async function stepShot() {
  const now = Date.now(); if (now - stepRec.last < 350) return; stepRec.last = now;
  try {
    const g = geoFor(null, undefined, true);
    const s = capSettings(); s.image = { ...s.image, cursor: true, copyToClipboard: false, beautify: false, freeze: false }; s.watermark = { ...s.watermark, enabled: false };
    const f = await engine.screenshot({ geo: g, settings: s, dir: stepRec.dir });
    stepRec.steps.push({ file: f, title: `Step ${stepRec.steps.length + 1}`, note: '' });
    send('toast', { kind: 'info', text: `Step recorder — ${stepRec.steps.length} step${stepRec.steps.length > 1 ? 's' : ''} (click to add, stop to finish)` });
  } catch (_) {}
}
async function stepRecToggle() {
  if (stepRec.on) {
    stepRec.on = false; if (stepRec.unsub) { try { stepRec.unsub(); } catch (_) {} } stepRec.unsub = null;
    if (win && win.isMinimized()) win.restore();
    send('step-rec', { on: false });
    const steps = stepRec.steps.slice(); stepRec.steps = [];
    const cleanup = () => { steps.forEach((s) => fs.rm(s.file, { force: true }, () => {})); if (stepRec.dir) fs.rm(stepRec.dir, { recursive: true, force: true }, () => {}); };
    if (!steps.length) { send('toast', { kind: 'info', text: 'Step recorder: nothing was captured' }); cleanup(); return false; }
    send('toast', { kind: 'info', text: 'Building the step-by-step PDF…' });
    try {
      const tmpPdf = await plus.pdfGuide({ title: 'Step-by-step guide', subtitle: '', steps });
      const dest = engine.uniquePath(outDir('image'), engine.expandName('Steps_{date}_{time}', {}), 'pdf');
      fs.copyFileSync(tmpPdf, dest); fs.rm(tmpPdf, { force: true }, () => {});
      shell.openPath(dest); send('captured', { type: 'image', file: dest }); notify('Step guide saved', path.basename(dest), dest);
    } catch (e) { send('toast', { kind: 'error', text: e.message }); }
    finally { cleanup(); }
    return false;
  }
  if (!activated()) { needActivation(); return false; }
  stepRec.on = true; stepRec.steps = []; stepRec.last = 0;
  stepRec.dir = path.join(require('os').tmpdir(), `reelix_steps_${Date.now()}`); fs.mkdirSync(stepRec.dir, { recursive: true });
  if (win) win.minimize();
  try { stepRec.unsub = require('./input').subscribe((e) => { if (e.type === 'click') stepShot(); }); } catch (_) {}
  send('step-rec', { on: true });
  send('toast', { kind: 'ok', text: 'Step recorder on — click through your steps, then stop to make a PDF' });
  return true;
}

// Fill the {title} and {app} filename tokens from the window that was in front when the shot was taken.
function nameVars(title, proc) {
  const clean = (v) => String(v || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  let app = proc ? String(proc).replace(/\.exe$/i, '') : ((String(title || '').match(/[-–—]\s*([^-–—]+)$/) || [])[1] || '');
  app = app.trim(); if (app) app = app.charAt(0).toUpperCase() + app.slice(1);
  return { title: clean(title), app: clean(app) };
}

async function doScreenshot(region) {
  if (!activated()) { needActivation(); return null; }
  const fgP = features.foreground();
  // Reelix must never be in its own screenshot. Content protection should hide it, but it doesn't work on every
  // PC or capture mode, so for full-screen and area shots the app also hides its own window (unless turned off).
  // Reelix Pro must never appear in its own screenshot, and the screenshot button always captures the screen
  // (or the chosen area), never a window. To capture one window, use the window screenshot (Settings → Hotkeys).
  const wasVisible = win && win.isVisible() && !win.isMinimized();
  // Freeze the screen while selecting: the picture is taken first, then the area is picked on the still picture
  let frozen = '';
  if (region === true && settings.image.freeze && !regionWin) {
    if (wasVisible) { win.hide(); await sleep(280); }
    frozen = path.join(require('os').tmpdir(), `reelix_freeze_${Date.now()}.png`);
    try { await engine.grabFrame(geoFor(null, undefined, true), frozen, settings.video.engine); } catch (_) { frozen = ''; }
    if (frozen) {
      region = await selectRegion(null, frozen);
      if (!region) { fs.unlink(frozen, () => {}); if (wasVisible) win.show(); return null; }
    }
  }
  // Hide Reelix BEFORE the area is picked, like other snipping tools, so the app is never in the way (or in the
  // shot) while selecting; it's restored in the finally. The area shot is then taken automatically on selection.
  if (region === true) {
    if (wasVisible) { win.hide(); await sleep(200); }
    region = await selectRegion();
    if (!region) { if (wasVisible) win.show(); return null; }
    await sleep(120);
  }
  if (wasVisible && !frozen && win.isVisible()) { win.hide(); await sleep(320); }
  if (settings.image.delay && !frozen) { if (settings.image.delay >= 3) await countdown(settings.image.delay); else await sleep(settings.image.delay * 1000); }
  try {
    const s = capSettings();
    { const fg = await fgP; s._nameVars = nameVars(fg && fg.title, fg && fg.process); }
    const g = geoFor(region || null, undefined, true);   // force the screen/area, never a window, never Reelix
    s._privBlur = await privateBoxes(g);
    const geo = frozen ? { file: frozen, crop: { x: g.relX, y: g.relY }, displayIndex: g.displayIndex, physX: g.physX, physY: g.physY, physW: g.physW, physH: g.physH, relX: 0, relY: 0 } : g;
    const file = await engine.screenshot({ geo, settings: s, dir: outDir('image') });
    if (frozen) fs.unlink(frozen, () => {});
    await extras.afterScreenshot(file);
    if (settings.image.copyToClipboard) { const img = nativeImage.createFromPath(file); if (!img.isEmpty()) clipboard.writeImage(img); }
    captured('image', file, await fgP);
    if (settings.image.reviewAfter) { if (win) win.show(); send('review', { file }); }
    return file;
  } catch (e) { crash.log(`screenshot failed (${settings.video.target === 'window' ? 'window: ' + settings.video.windowTitle : region ? 'area' : 'screen'}): ${String(e && (e.stack || e.message) || e).slice(0, 1500)}`); send('toast', { kind: 'error', text: e.message }); throw e; }
  finally { if (wasVisible) win.show(); }
}

/** Capture one chosen window: bring it to the front, hide Reelix, grab the window's area of the screen. */
async function doWindowScreenshot(title) {
  if (!activated()) { needActivation(); return null; }
  if (!title || isOwnWindowTitle(title)) { send('toast', { kind: 'error', text: 'Choose a window other than Reelix Pro.' }); return null; }
  const fgP = features.foreground();
  const wasVisible = win && win.isVisible() && !win.isMinimized();
  try {
    const g = await windowGeo(title);
    if (!g) throw new Error(`The window "${title}" was not found. Open it and try again.`);
    if (wasVisible) { win.hide(); await sleep(260); }
    await sleep(120);
    const sset = capSettings();
    sset._nameVars = nameVars(title, '');
    sset._privBlur = await privateBoxes(g);
    const file = await engine.screenshot({ geo: g, settings: sset, dir: outDir('image') });
    await extras.afterScreenshot(file);
    if (settings.image.copyToClipboard) { const img = nativeImage.createFromPath(file); if (!img.isEmpty()) clipboard.writeImage(img); }
    captured('image', file, await fgP);
    if (settings.image.reviewAfter) { if (win) win.show(); send('review', { file }); }
    return file;
  } catch (e) { crash.log(`window screenshot failed (${title}): ${String(e && (e.stack || e.message) || e).slice(0, 1200)}`); send('toast', { kind: 'error', text: e.message }); throw e; }
  finally { if (wasVisible) win.show(); }
}

async function startRecording(region) {
  if (recorder) return;
  if (!activated()) { needActivation(); return; }
  if (region === true) {
    // hide Reelix while the area is picked (like a snipping tool), then restore so the normal record flow applies
    const vis = win && win.isVisible() && !win.isMinimized();
    if (vis) { win.hide(); await sleep(200); }
    region = await selectRegion();
    if (vis) win.show();
    if (!region) return;
  }
  forceDisplay = !!(region && region.full); if (forceDisplay) region = null;
  let geo = null;
  // "Record the active window": grab whichever window is in front when recording starts. Works best from the
  // record hotkey (clicking Reelix's own button focuses Reelix). If the window can't be found, fall back to the screen.
  if (!region && !forceDisplay && settings.video.activeWindow && settings.video.target !== 'window') {
    const fg = await features.foreground().catch(() => null);
    if (fg && fg.title && !isOwnWindowTitle(fg.title)) {
      geo = await windowGeo(fg.title);
      if (!geo) send('toast', { kind: 'info', text: `Couldn't find the active window — recording the screen instead.` });
    } else {
      send('toast', { kind: 'info', text: 'Tip: use the record hotkey while your app is focused to record the active window.' });
    }
  }
  if (!geo && !region && !forceDisplay && settings.video.target === 'window' && settings.video.windowTitle) {
    recordingSelf = isOwnWindowTitle(settings.video.windowTitle);
    geo = await windowGeo(settings.video.windowTitle);
    if (!geo) { crash.log(`recording: window not found: ${settings.video.windowTitle}`); send('toast', { kind: 'error', text: `The window "${settings.video.windowTitle}" was not found. Open it, or pick it again under Capture → Video → Source.` }); recordingSelf = false; forceDisplay = false; return; }
    if (recordingSelf) win.setContentProtection(false);   // Reelix records itself: let its own window be seen
  }
  geo = geo || geoFor(region || null);
  if (settings.video.countdownEnabled) await countdown(settings.video.countdown || 3);
  await stopReplay();
  const recSettings = capSettings();
  // phone camera: only used when the phone is sending pictures, otherwise the recording would wait for it
  if (recSettings.webcam && recSettings.webcam.enabled) {
    const usesPhone = recSettings.webcam.device === phonecam.DEVICE || (recSettings.webcam.extra || []).some((c) => c.device === phonecam.DEVICE);
    if (usesPhone && !phonecam.live()) {
      send('toast', { kind: 'info', text: 'The phone camera is not connected, so it is left out of this recording.' });
      if (recSettings.webcam.device === phonecam.DEVICE) recSettings.webcam.enabled = false;
      recSettings.webcam.extra = (recSettings.webcam.extra || []).filter((c) => c.device !== phonecam.DEVICE);
    }
  }
  const priv = await privateBoxes(geo);
  if (priv.length) recSettings.video.blurAreas = (recSettings.video.blurAreas || []).concat(priv);
  if (onBattery() && settings.battery && settings.battery.enabled !== false) {   // laptop on battery: lighter recording
    recSettings.video.fps = Math.min(recSettings.video.fps || 60, settings.battery.fps || 30);
    send('toast', { kind: 'info', text: `On battery: recording at ${recSettings.video.fps} fps to save power` });
  }
  recorder = new engine.Recorder({ geo, settings: recSettings, dir: outDir('video'), onLog: (l) => send('log', l) });
  const info = recorder.start();
  idleCursorStart(recSettings);
  plus2.cleanStart().catch(() => {});
  // two monitors at once: the other monitor is recorded at the same time (its own file, or side by side afterwards)
  recorder2 = null;
  const allD = screen.getAllDisplays();
  if (recSettings.video.secondScreen && recSettings.video.secondScreen !== 'off' && allD.length > 1 && !geo.windowTitle && !geo.allDisplays && !geo.file) {
    const other = allD.findIndex((_, i) => i !== geo.displayIndex);
    try {
      const g2 = geoFor(null, other);
      const s2 = JSON.parse(JSON.stringify(recSettings));
      s2.webcam = { ...s2.webcam, enabled: false }; s2.video.blurAreas = await privateBoxes(g2); s2.video.alsoVertical = 'off';
      recorder2 = new engine.Recorder({ geo: g2, settings: s2, dir: outDir('video'), onLog: (l) => send('log', l) });
      recorder2.noCamFile = true;
      recorder2.start();
    } catch (e) { recorder2 = null; send('toast', { kind: 'error', text: 'The second monitor could not be recorded: ' + e.message }); }
  }
  recStart = Date.now(); pausedTotal = 0; pausedAt = 0;
  recorder.onPart = (file, marks) => extras.saveMarkers(file, marks);
  recorder.onFallback = (note) => send('toast', { kind: 'info', text: note || 'Switched to a compatible capture mode.' });
  partStart = 0; recFg = features.foreground();
  const wantAudio = settings.video.systemAudio || settings.video.mic;
  appPid = appAudioOn() ? await winHelper.rootPid(settings.video.appAudio.app) : 0;
  if (appAudioOn() && !appPid) send('toast', { kind: 'info', text: `${settings.video.appAudio.app} is not running, so all sound is recorded.` });
  // extra app tracks: each chosen app (game, Discord, browser…) is also recorded on its own audio track
  appTracks = [];
  if (process.platform === 'win32') for (const name of (settings.video.appTracks || []).slice(0, 4)) {
    const pid = await winHelper.rootPid(name).catch(() => 0);
    if (pid) appTracks.push({ name, pid }); else send('toast', { kind: 'info', text: `${name} is not running, so it gets no track of its own.` });
  }
  recorder.appTrackNames = appTracks.map((a) => a.name);
  if (wantAudio || appTracks.length) recorder.setAudio(openAudio(++audioGen));
  send('rec-state', { state: 'recording', info, audio: wantAudio, gen: audioGen, sys: !!settings.video.systemAudio && !(appAudioOn() && appPid), mic: !!settings.video.mic });
  if (info.note) send('toast', { kind: 'info', text: info.note });
  features.startOverlay(settings.video.display || 0, captureRectDip(region || null));
  forceDisplay = false;
  startPerf();
  clearInterval(splitTimer);
  if (settings.video.splitMinutes > 0 || settings.video.splitGB > 0) splitTimer = setInterval(checkSplit, 2000);
  if (settings.video.showHud || settings.perf.enabled) createHud();
  // let the start effect play, then get out of the way (the window is hidden from recordings anyway)
  // never minimise when Reelix is recording its own window
  if (settings.general.minimizeOnRecord && !recordingSelf && win && win.isVisible()) setTimeout(() => { if (recorder && win.isVisible()) win.minimize(); }, 1100);
  clearTimeout(autoStopTimer);
  if (settings.video.maxMinutes > 0) autoStopTimer = setInterval(() => { if (recorder && elapsed() >= settings.video.maxMinutes * 60000) { clearInterval(autoStopTimer); stopRecording(); } }, 1000);
  updateTray();
}
async function pauseRecording() {
  if (!recorder) return;
  const st = audioOut[audioGen] || {};
  const caps = Object.keys(st).filter((k) => k !== '_pending' && st[k] && st[k].pause).map((k) => st[k]);
  if (recorder.state === 'recording') { pausedAt = Date.now(); caps.forEach((c) => c.pause()); await recorder.pause(); if (recorder2) recorder2.pause().catch(() => {}); }
  else if (recorder.state === 'paused') { pausedTotal += Date.now() - pausedAt; pausedAt = 0; recorder.resume(); caps.forEach((c) => c.resume()); if (recorder2) try { recorder2.resume(); } catch (_) {} }
  broadcastState();
}
async function stopRecording() {
  if (!recorder || recorder.state === 'finishing') return;
  const r = recorder;
  send('rec-state', { state: 'finishing' });
  if (hud) hud.close();
  if (recordingSelf) { recordingSelf = false; applyContentProtection(); }
  clearInterval(splitTimer); stopPerf(); idleCursorStop(); plus2.cleanStop().catch(() => {}); plus2.recordingStopped();
  const clicks = features.takeClicks(), cursorPath = features.takeCursor();
  features.stopOverlay();
  if (Object.keys(audioOut).length) { endAppAudio(audioGen); send('audio-stop'); await waitAudioClosed(audioGen); }
  try {
    const r2 = recorder2; recorder2 = null;
    let [file, file2] = await Promise.all([r.stop(), r2 ? r2.stop().catch(() => null) : null]);
    if (clicks.length) {
      send('toast', { kind: 'info', text: clicks.some((c) => c.live) ? 'Adding the zoom…' : 'Adding auto-zoom…' });
      try { file = await engine.autoZoom(file, clicks, settings, r.outSize); } catch (e) { send('toast', { kind: 'error', text: e.message }); }
    }
    if (settings.video.silenceCut) {
      const id = 'cut' + Date.now(), lbl = 'Removing pauses';
      try {
        const res = await engine.silenceCut(file, settings, { minGap: settings.video.silenceMin, inPlace: true }, (p) => send('task-progress', { id, label: lbl, p }));
        send('task-progress', { id, label: lbl, p: 1, done: true });
        if (res.removed > 0) send('toast', { kind: 'info', text: `Removed ${Math.round(res.removed)} s of silence` });
      } catch (e) { send('task-progress', { id, label: lbl, p: 1, done: true }); send('toast', { kind: 'error', text: e.message }); }
    }
    let edited = !!clicks.length;
    if (settings.video.silenceCut) edited = true;
    if (settings.video.trimEdges && !settings.video.silenceCut) {
      const id = 'edge' + Date.now(), lbl = 'Trimming quiet start and end';
      try {
        const res = await engine.silenceCut(file, settings, { minGap: 1, inPlace: true, edges: true }, (p) => send('task-progress', { id, label: lbl, p }));
        send('task-progress', { id, label: lbl, p: 1, done: true });
        if (res.removed > 0) { edited = true; send('toast', { kind: 'info', text: `Trimmed ${Math.round(res.removed)} s of quiet start and end` }); }
      } catch (e) { send('task-progress', { id, label: lbl, p: 1, done: true }); }
    }
    // the cursor path lets "Vertical 9:16 - follow the cursor" keep the action in frame later
    if (!edited && cursorPath.length > 3) cursorStore.save(file, cursorPath);
    captured('video', file, await recFg);
    for (const cf of r.camFileOuts || (r.camFileOut ? [r.camFileOut] : [])) captured('video', cf, await recFg);
    if (file2 && fs.existsSync(file2)) {
      // name the second monitor's recording after the main one
      const named = engine.uniquePath(path.dirname(file), path.basename(file, path.extname(file)) + '_screen2', path.extname(file2).slice(1) || 'mp4');
      try { fs.renameSync(file2, named); file2 = named; } catch (_) {}
      if (settings.video.secondScreen === 'side') {
        const id = 'both' + Date.now(), lbl = 'Putting both monitors side by side';
        engine.sideBySide(file, file2, (p) => send('task-progress', { id, label: lbl, p }))
          .then((out) => { send('task-progress', { id, label: lbl, p: 1, done: true }); if (out) { fs.rm(file2, { force: true }, () => {}); captured('video', out); } })
          .catch((e) => { send('task-progress', { id, label: lbl, p: 1, done: true }); send('toast', { kind: 'error', text: e.message }); captured('video', file2); });
      } else captured('video', file2, await recFg);
    }
    // Horizontal and vertical at the same time: a 9:16 copy is made right after the recording is saved
    const vert = settings.video.alsoVertical;
    if (vert && vert !== 'off') {
      const id = 'vert' + Date.now(), lbl = 'Making the vertical copy';
      engine.exportPreset(file, vert === 'follow' ? 'verticalFollow' : vert === 'crop' ? 'vertical' : 'verticalBlur', (p) => send('task-progress', { id, label: lbl, p }))
        .then((out) => { send('task-progress', { id, label: lbl, p: 1, done: true }); if (out) captured('video', out); })
        .catch((e) => { send('task-progress', { id, label: lbl, p: 1, done: true }); send('toast', { kind: 'error', text: e.message }); });
    }
  } catch (e) { send('toast', { kind: 'error', text: e.message }); r.cleanup(); }
  recorder = null;
  clearInterval(autoStopTimer);
  send('rec-state', { state: 'idle' });
  startReplay();
  updateTray();
  if (win && win.isMinimized()) win.restore();
}
let autoStopTimer = null, replay = null, splitTimer = null, partStart = 0, recFg = null, audioGen = 0;

// ---------------- audio: system + microphone as separate files, per part ----------------
const audioOut = {};          // gen -> { sys: stream, mic: stream }
const audioWaits = {};        // gen -> resolve
const appAudioOn = () => settings.video.systemAudio && settings.video.appAudio && settings.video.appAudio.mode !== 'all' && settings.video.appAudio.app;
let appPid = 0, appTracks = [];
function openAudio(gen) {
  const files = {}, streams = {};
  for (const k of ['sys', 'mic']) {
    if ((k === 'sys' && !settings.video.systemAudio) || (k === 'mic' && !settings.video.mic)) continue;
    if (k === 'sys' && appAudioOn() && appPid) {
      // one app only / everything except one app: captured here (Windows process loopback), not by the renderer
      files.sys = path.join(recorder.tmpDir, `sys_${gen}.wav`);
      const cap = winHelper.appAudio(appPid, settings.video.appAudio.mode === 'only' ? 'include' : 'exclude', files.sys);
      if (cap) {
        streams.sys = cap;
        cap.done.then(() => { const e = cap.error(); if (e) send('toast', { kind: 'error', text: e }); });
        continue;
      }
    }
    files[k] = path.join(recorder.tmpDir, `${k}_${gen}.webm`);
    streams[k] = fs.createWriteStream(files[k]);
  }
  appTracks.forEach((a, i) => {
    const f = path.join(recorder.tmpDir, `app${i}_${gen}.wav`);
    const cap = winHelper.appAudio(a.pid, 'include', f);
    if (!cap) return;
    files['app' + i] = f; streams['app' + i] = cap;
    cap.done.then(() => { const e = cap.error(); if (e) send('toast', { kind: 'error', text: `${a.name}: ${e}` }); });
  });
  audioOut[gen] = streams;
  return files;
}
function endAppAudio(gen) { const st = audioOut[gen]; if (!st) return; for (const k of Object.keys(st)) if (k !== '_pending' && st[k] && st[k].pause) closeAudio(gen, k); }
function waitAudioClosed(gen) {
  return new Promise((res) => {
    const streams = audioOut[gen];
    if (!streams || !Object.keys(streams).filter((x) => x !== '_pending').length) { delete audioOut[gen]; return res(); }
    audioWaits[gen] = res;
    setTimeout(() => closeAudio(gen), 5000);
  });
}
function closeAudio(gen, kind) {
  const streams = audioOut[gen]; if (!streams) return;
  const pending = streams._pending || (streams._pending = []);
  for (const k of kind ? [kind] : Object.keys(streams).filter((x) => x !== '_pending')) { if (streams[k]) { const p = streams[k].end(); if (p && p.then) pending.push(p); delete streams[k]; } }
  if (!Object.keys(streams).filter((x) => x !== '_pending').length) {
    delete audioOut[gen]; const r = audioWaits[gen]; delete audioWaits[gen];
    Promise.all(pending).then(() => { if (r) setTimeout(r, 120); });
  }
}
function partElapsed() { return elapsed() - partStart; }
function addMarker() {
  if (!recorder || recorder.state !== 'recording') return send('toast', { kind: 'info', text: 'Markers can be added while recording.' });
  const t = partElapsed() / 1000; recorder.addMarker(t);
  const n = recorder.markers.length, mm = Math.floor(t / 60), ss = String(Math.floor(t % 60)).padStart(2, '0');
  if (hud && !hud.isDestroyed()) hud.webContents.send('hud-marker', n);
  notify('Marker added', `Marker ${n} at ${mm}:${ss}`);
}
// ---------------- auto-split ----------------
let splitting = false;
async function checkSplit() {
  if (!recorder || recorder.state !== 'recording' || splitting) return;
  const v = settings.video;
  const byTime = v.splitMinutes > 0 && partElapsed() >= v.splitMinutes * 60000;
  let bytes = 0; try { for (const f of recorder.segments) bytes += fs.statSync(f).size; } catch (_) {}
  const bySize = v.splitGB > 0 && bytes >= v.splitGB * 1073741824;
  if (!byTime && !bySize) return;
  splitting = true;
  try {
    const old = audioGen, hasAudio = !!audioOut[old];
    const newFiles = hasAudio ? openAudio(++audioGen) : {};
    if (hasAudio) { endAppAudio(old); send('audio-rotate', { gen: audioGen }); await waitAudioClosed(old); }
    const clicks = features.takeClicks();
    partStart = elapsed();
    const file = await recorder.rotate(newFiles);
    let f = file;
    if (settings.video.autoZoom && clicks.length) { try { f = await engine.autoZoom(file, clicks, settings, recorder.outSize); } catch (_) {} }
    captured('video', f, await recFg);
  } catch (e) { send('toast', { kind: 'error', text: 'Split failed: ' + e.message }); }
  splitting = false;
}

// ---------------- instant replay ----------------
function needActivation(reason) { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } send('need-activation', reason ? { reason } : null); }
let revalTimer = null, lastReval = 0;
async function revalidateLicense() {
  if (!license || !license.status().active) return;
  if (Date.now() - lastReval < 60 * 1000) return;   // never hammer the server
  lastReval = Date.now();
  let r; try { r = await license.revalidate(app.getVersion()); } catch (_) { return; }
  if (r === 'revoked' || r === 'limit' || r === 'gone') {
    registerHotkeys(); stopReplay(); updateTray();
    needActivation(r);
    send('toast', { kind: 'error', text: r === 'limit'
      ? 'This installation key is now used on too many PCs, so this PC was signed out. Deactivate it on another PC and enter it again here.'
      : r === 'gone' ? 'This PC is no longer registered for this key. Please enter your key again.'
      : 'This installation key has been blocked. Please contact Pixel Norma.' });
  }
}
// Opens the user's e-mail program with a message to Pixel Norma about a blocked key (the "contact us" button).
function licenseContact(reason) {
  const st = license ? license.status() : {};
  const subj = `Blocked key - Reelix Pro (…${(st && st.hint) || '?????'})`;
  const body = `Hello Pixel Norma,\n\nMy Reelix Pro installation key (ending in …${(st && st.hint) || '?????'}) is shown as blocked. `
    + `I believe this is a mistake. Here is what happened:\n\n[ please describe ]\n\n---\nReelix Pro ${app.getVersion()} · Windows ${require('os').release()} ${process.arch}`;
  return shell.openExternal(`mailto:official.pixelnorma@gmail.com?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(body)}`)
    .then(() => ({ ok: true }), (e) => ({ error: 'Could not open your mail program: ' + e.message }));
}
async function startReplay() {
  if (replay || recorder || !settings.replay.enabled || !activated()) return;
  try {
    replay = new engine.ReplayBuffer({ geo: geoFor(null), settings: JSON.parse(JSON.stringify({ ...capSettings(), webcam: { enabled: false } })), dir: outDir('video'), onLog: (l) => send('log', l) });
    replay.start();
    send('replay-state', { on: true, seconds: settings.replay.seconds });
  } catch (e) { replay = null; send('toast', { kind: 'error', text: 'Replay buffer: ' + e.message }); }
}
async function stopReplay() { if (!replay) return; const r = replay; replay = null; await r.stop(); send('replay-state', { on: false }); }
async function saveReplay() {
  if (!replay) { send('toast', { kind: 'info', text: 'Instant replay is off - turn it on under Capture → Video.' }); return; }
  try { const f = await replay.save(); send('captured', { type: 'video', file: f }); notify('Replay saved', path.basename(f), f); }
  catch (e) { send('toast', { kind: 'error', text: e.message }); }
}

function elapsed() { if (!recorder) return 0; const p = pausedAt ? Date.now() - pausedAt : 0; return Date.now() - recStart - pausedTotal - p; }
// ---------------- performance overlay (video recording only) ----------------
let perf = null, perfTimer = null, cpuPrev = null;
function cpuNow() { const c = require('os').cpus(); let idle = 0, tot = 0; for (const x of c) { for (const k in x.times) tot += x.times[k]; idle += x.times.idle; } return { idle, tot }; }
async function samplePerf() {
  if (!recorder || !settings.perf.enabled) { perf = null; return; }
  const os = require('os'), sh = settings.perf.show, c = cpuNow();
  const p = { ...(perf || {}) };
  if (cpuPrev) p.cpu = Math.max(0, Math.min(100, Math.round(100 * (1 - (c.idle - cpuPrev.idle) / Math.max(1, c.tot - cpuPrev.tot)))));
  cpuPrev = c;
  if (sh.ram) p.ram = Math.round(100 * (1 - os.freemem() / os.totalmem()));
  if (sh.disk) { try { const st = await fs.promises.statfs(outDir('video')); p.disk = (st.bavail * st.bsize / 1073741824).toFixed(1) + ' GB'; } catch (_) {} }
  if (sh.gpu || sh.encoder) { const g = await require('./win/helper').gpu(); if (g) { p.gpu = g.gpu; p.enc = g.enc; } }
  perf = p;
}
function startPerf() { clearInterval(perfTimer); perf = null; cpuPrev = null; fps.need('perf', !!(settings.perf.enabled && settings.perf.show && settings.perf.show.gamefps)); sensors.need('perf', !!(settings.perf.enabled && settings.perf.show && (settings.perf.show.ping || settings.perf.show.gputemp))); if (settings.perf.enabled) { samplePerf(); perfTimer = setInterval(samplePerf, 2500); openPerfWin(); } }
function stopPerf() { clearInterval(perfTimer); perf = null; closePerfWin(); fps.need('perf', false); sensors.need('perf', false); }
// The performance numbers can also sit in a corner of the recorded display, in or out of the recording.
let perfWin = null, monitorWin = null, videoFsWas = false;
function perfInBar() { return settings.perf.enabled && (settings.perf.place || 'bar') === 'bar'; }
function openPerfWin() {
  closePerfWin();
  const pc = settings.perf; if (!pc.enabled || (pc.place || 'bar') === 'bar') return;
  const all = screen.getAllDisplays(), d = all[Math.min(settings.video.display || 0, all.length - 1)], wa = d.bounds, m = 16;
  const W = pc.layout === 'row' ? 760 : 240, H = pc.layout === 'row' ? 90 : 320;
  const pos = pc.place, x = pos.endsWith('l') ? wa.x + m : pos.endsWith('r') ? wa.x + wa.width - W - m : wa.x + Math.round((wa.width - W) / 2);
  const y = pos.startsWith('t') ? wa.y + m : wa.y + wa.height - H - m;
  perfWin = new BrowserWindow({ x, y, width: W, height: H, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, resizable: false,
    hasShadow: false, show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: false } });
  perfWin.setIgnoreMouseEvents(true);
  perfWin.setAlwaysOnTop(true, 'screen-saver');
  protect.apply(perfWin, () => !settings.perf.capture);
  perfWin.loadFile(R('perf.html'), { query: { accent: settings.general.accent, pos, size: pc.size || 'normal', layout: pc.layout || 'column', bg: String(pc.bg ?? 72) } });
  perfWin.once('ready-to-show', () => perfWin && perfWin.showInactive());
  perfWin.on('closed', () => { perfWin = null; });
}
function closePerfWin() { if (perfWin && !perfWin.isDestroyed()) perfWin.close(); perfWin = null; }
function perfPayload() {
  if (!perf || !recorder) return null;
  const st = recorder.stats || {};
  const g = fps.get(), n = sensors.get();
  return { ...perf, ping: n.ping, loss: n.loss, gpuTemp: n.gpuTemp, gpuClock: n.gpuClock, fps: st.fps, dropped: st.dropped, bitrate: st.bitrate, size: st.size, speed: st.speed, game: g.fps != null ? g : null };
}
function broadcastState() {
  const st = { state: recorder ? recorder.state : 'idle', elapsed: elapsed(), stats: recorder ? recorder.stats : {}, perf: perfPayload(), perfShow: settings.perf.enabled ? settings.perf.show : null };
  send('rec-tick', st);
  if (hud && !hud.isDestroyed()) hud.webContents.send('rec-tick', perfInBar() ? st : { ...st, perfShow: null });
  if (perfWin && !perfWin.isDestroyed()) perfWin.webContents.send('rec-tick', st);
}
setInterval(() => { if (recorder) broadcastState(); }, 250);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- hotkeys + tray ----------------
// Shortcuts another app already holds (NVIDIA, AMD, Discord…): remembered, retried quietly every minute,
// and reported once (not on every settings change).
let hkFailed = new Map(), hkReported = new Set(), hkRetry = null, liveKeys = [];
const HK_OWNERS = {
  'Alt+F10': 'NVIDIA overlay (save Instant Replay)', 'Alt+F9': 'NVIDIA overlay (record)', 'Alt+F1': 'NVIDIA overlay (screenshot)', 'Alt+Z': 'NVIDIA overlay', 'Alt+R': 'AMD overlay',
  'CommandOrControl+Shift+S': 'AMD Software (instant replay)', 'CommandOrControl+Shift+E': 'AMD Software (record)', 'CommandOrControl+Shift+I': 'AMD Software (screenshot)',
  'CommandOrControl+Shift+M': 'Discord (mute)', 'CommandOrControl+Shift+D': 'Discord (deafen)', 'Alt+F8': 'a game or graphics overlay',
};
function registerHotkeys() {
  globalShortcut.unregisterAll();
  const h = settings.hotkeys, bad = [];
  hkFailed = new Map();
  const reg = (acc, fn, action) => { if (!acc) return; let ok = false; try { ok = globalShortcut.register(acc, fn); } catch (_) {} if (!ok) { bad.push(acc); if (action) hkFailed.set(action, acc); } };
  if (hotkeysSuspended || msfsSuspend || !activated()) return bad;   // while MSFS runs, only the in-game panel triggers actions
  // while the in-game overlay is open it owns the keyboard: only its own key works (to close it), nothing else triggers
  if (gameOverlay.isOpen()) { reg(h.gameOverlay, () => runAction('gameOverlay'), 'gameOverlay'); return bad; }
  // Live layer hotkeys (show / hide overlays) come first while the Live page is open or a stream is on;
  // an app shortcut with the same keys is left out until Live is closed again.
  const liveTaken = new Set();
  for (const k of liveKeys) { if (liveTaken.has(k.acc)) continue; liveTaken.add(k.acc); reg(k.acc, () => send('live-key', { id: k.id, action: k.action })); }
  for (const a of ['record', 'pause', 'screenshot', 'region', 'replay', 'ocr', 'scrollShot', 'windowShot', 'picker', 'ruler', 'timelapse', 'live', 'micMute', 'gameOverlay', 'crosshair', 'kill', 'death', 'kdReset', 'clipHistory', 'sound1', 'sound2', 'sound3', 'sound4', 'sound5', 'sound6', 'sound7', 'sound8', 'marker', 'draw', 'guide', 'repeatShot', 'prompter', 'timer', 'qr', 'nextScene', 'prevScene', 'liveZoom']) { if (h[a] && liveTaken.has(h[a])) continue; reg(h[a], () => runAction(a), a); }
  for (const m of ((settings.macros && settings.macros.list) || [])) if (m.hotkey && !liveTaken.has(m.hotkey)) reg(m.hotkey, () => { if (!hotkeysSuspended && activated()) plus.runMacro(m.id); }, 'macro:' + m.id);
  if (hkFailed.size && !hkRetry) hkRetry = setInterval(() => { if (!hkFailed.size) { clearInterval(hkRetry); hkRetry = null; return; } if (!hotkeysSuspended && !gameOverlay.isOpen()) registerHotkeys(); }, 60000);
  return bad;
}
// conflicts not told yet; once told, a combination is not reported again until it is changed
function newHotkeyConflicts() {
  const out = [];
  for (const [action, acc] of hkFailed) { const k = action + '=' + acc; if (hkReported.has(k)) continue; hkReported.add(k); out.push({ action, acc, owner: HK_OWNERS[acc] || '' }); }
  return out;
}
function freeHotkey(action) {
  const used = new Set(Object.entries(settings.hotkeys).filter(([k]) => k !== action).map(([, v]) => v).filter(Boolean));
  const cur = settings.hotkeys[action] || '', key = cur.split('+').pop() || 'F9';
  const cands = [`CommandOrControl+Alt+${key}`, `CommandOrControl+Shift+Alt+${key}`, `Shift+Alt+${key}`, ...['F2', 'F3', 'F4', 'F6', 'F7', 'F11', 'F12'].flatMap((f) => [`CommandOrControl+Alt+${f}`, `Shift+Alt+${f}`])];
  for (const c of cands) {
    if (used.has(c) || c === cur) continue;
    let ok = false; try { ok = globalShortcut.register(c, () => {}); } catch (_) {} if (ok) { globalShortcut.unregister(c); return c; }
  }
  return '';
}
// ---------------- ON AIR sign (while live streaming) ----------------
let onAirWin = null, onAirState = null;   // { platforms, started }
function blueDot(size) {   // small glowing blue dot for the taskbar overlay
  const b = Buffer.alloc(size * size * 4), c = (size - 1) / 2, r = size / 2 - 0.5;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x - c, y - c), a = Math.max(0, Math.min(1, r - d + 0.5)), i = (y * size + x) * 4, edge = d > r - 2;
    b[i] = 255; b[i + 1] = edge ? 120 : 170; b[i + 2] = edge ? 20 : 60; b[i + 3] = Math.round(a * 255);   // BGRA
  }
  return nativeImage.createFromBitmap(b, { width: size, height: size });
}
function placeOnAir() {
  if (!onAirWin || onAirWin.isDestroyed()) return;
  const o = settings.live.onAir, d = screen.getPrimaryDisplay().workArea, [w, h] = onAirWin.getSize(), m = 14;
  const x = o.position.endsWith('l') ? d.x + m : d.x + d.width - w - m, y = o.position.startsWith('b') ? d.y + d.height - h - m : d.y + m;
  onAirWin.setPosition(Math.round(x), Math.round(y));
}
function showOnAir() {
  const o = settings.live.onAir;
  if (!o.show || !onAirState) return;
  if (onAirWin && !onAirWin.isDestroyed()) { protect.apply(onAirWin, () => settings.live.onAir.hide !== false); return; }
  onAirWin = new BrowserWindow({ width: o.compact ? 200 : 330, height: o.compact ? 66 : 84, frame: false, transparent: true, resizable: false, alwaysOnTop: true,
    skipTaskbar: true, focusable: false, hasShadow: false, show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
  onAirWin.setAlwaysOnTop(true, 'screen-saver');
  protect.apply(onAirWin, () => settings.live.onAir.hide !== false);   // by default never visible to viewers or in recordings
  onAirWin.loadFile(R('onair.html'));
  onAirWin.once('ready-to-show', () => { placeOnAir(); onAirWin.showInactive(); onAirWin.webContents.send('onair', { ...onAirState, compact: !!o.compact }); });
  onAirWin.on('closed', () => { onAirWin = null; });
}
function hideOnAir() {
  if (!onAirWin || onAirWin.isDestroyed()) return;
  const w = onAirWin; w.webContents.send('onair', { ending: true }); setTimeout(() => { if (!w.isDestroyed()) w.close(); }, 550);
}
function onAirEvent(kind, d) {
  if (kind === 'on') {
    onAirState = { platforms: d.platforms, started: d.started };
    showOnAir();
    if (win && settings.live.onAir.title !== false) { win.setTitle('ON AIR - Reelix Pro'); try { win.setOverlayIcon(blueDot(16), 'On air'); } catch (_) {} }
    send('onair-state', { on: true, ...onAirState });
    notify('You are on air', `Live on ${d.platforms.join(', ')}`);
  } else if (kind === 'off') {
    if (!onAirState) return;
    const mins = Math.round((Date.now() - onAirState.started) / 60000), wasYt = (onAirState.platforms || []).includes('YouTube');
    onAirState = null; hideOnAir();
    if (wasYt) setTimeout(() => notify('Saved on YouTube', 'YouTube keeps your stream as a video on your channel. Find it in YouTube Studio → Content → Live.'), 4000);
    if (win) { win.setTitle('Reelix Pro'); try { win.setOverlayIcon(null, ''); } catch (_) {} }
    send('onair-state', { on: false });
    notify('Off air', `The stream has ended (${mins} min).`);
  } else if (kind === 'stats') {
    if (onAirWin && !onAirWin.isDestroyed()) onAirWin.webContents.send('onair', { stats: d.stats });
  }
  updateTray();
}
ipcMain.on('onair-toggle', () => {   // double-click the sign: compact <-> full
  const o = settings.live.onAir; o.compact = !o.compact; saveSettings();
  if (onAirWin && !onAirWin.isDestroyed()) { onAirWin.setSize(o.compact ? 200 : 330, o.compact ? 66 : 84); placeOnAir(); onAirWin.webContents.send('onair', { compact: o.compact }); }
});
ipcMain.on('onair-refresh', () => {
  if (!onAirState) return;
  const o = settings.live.onAir;
  if (!o.show) return hideOnAir();
  showOnAir();
  if (onAirWin && !onAirWin.isDestroyed()) { onAirWin.setSize(o.compact ? 200 : 330, o.compact ? 66 : 84); onAirWin.webContents.send('onair', { compact: !!o.compact }); placeOnAir(); }
  if (win) { if (o.title !== false) { win.setTitle('ON AIR - Reelix Pro'); try { win.setOverlayIcon(blueDot(16), 'On air'); } catch (_) {} } else { win.setTitle('Reelix Pro'); try { win.setOverlayIcon(null, ''); } catch (_) {} } }
});

function updateTray() {
  if (!tray) return;
  const rec = !!recorder;
  tray.setToolTip(onAirState ? 'Reelix Pro - ON AIR' : rec ? 'Reelix Pro - recording' : 'Reelix Pro');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: tr('Open Reelix'), click: () => { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } },
    { type: 'separator' },
    { label: tr(rec ? 'Stop recording' : 'Start recording'), accelerator: settings.hotkeys.record, click: () => (rec ? stopRecording() : startRecording()) },
    { label: tr('Record region…'), enabled: !rec, click: () => startRecording(true) },
    { label: tr('Pause / resume'), enabled: rec, click: () => pauseRecording() },
    { label: tr('Screenshot'), accelerator: settings.hotkeys.screenshot, click: () => doScreenshot().catch(() => {}) },
    { label: tr('Screenshot region…'), click: () => doScreenshot(true).catch(() => {}) },
    { label: tr('Scrolling screenshot…'), click: () => runAction('scrollShot') },
    { label: tr('Copy text from screen…'), click: () => runAction('ocr') },
    { label: tr('Colour picker'), click: () => runAction('picker') },
    { label: tr('Screen ruler'), click: () => runAction('ruler') },
    { label: tr('Save instant replay'), enabled: !!replay, accelerator: settings.hotkeys.replay, click: () => saveReplay() },
    { type: 'separator' },
    { label: tr('Open videos folder'), click: () => shell.openPath(outDir('video')) },
    { label: tr('Open screenshots folder'), click: () => shell.openPath(outDir('image')) },
    { type: 'separator' },
    { label: tr('Quit'), click: () => { quitting = true; app.quit(); } }
  ]));
}

// ---------------- gamepad hotkeys ----------------
// A tiny invisible (but "visible" to Chromium) window polls the Gamepad API even while games have focus.
let padWin = null;
function setupGamepad() {
  if (padWin && !padWin.isDestroyed()) return;
  padWin = new BrowserWindow({ width: 1, height: 1, x: -10, y: -10, frame: false, transparent: true, skipTaskbar: true, focusable: false,
    resizable: false, hasShadow: false, show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: false } });
  padWin.setIgnoreMouseEvents(true);
  padWin.setContentProtection(true);
  padWin.loadFile(R('gamepad.html'));
  padWin.once('ready-to-show', () => { padWin.showInactive(); pushPadConfig(); });
  padWin.on('closed', () => { padWin = null; });
}
function pushPadConfig() { if (padWin && !padWin.isDestroyed()) padWin.webContents.send('pad-config', settings.gamepad); }
let hotkeysSuspended = false, msfsSuspend = false;
function runAction(a, fromOverlay) {
  if (hotkeysSuspended) return;
  if (gameOverlay.isOpen() && a !== 'gameOverlay' && !fromOverlay) return;   // overlay open: other shortcuts (keys, gamepad, MIDI) are paused
  if (!activated()) return needActivation();
  if (a === 'record') recorder ? stopRecording() : startRecording();
  else if (a === 'pause') pauseRecording();
  else if (a === 'screenshot') doScreenshot().catch(() => {});
  else if (a === 'region') doScreenshot(true).catch(() => {});
  else if (a === 'replay') saveReplay();
  else if (a === 'ocr') features.ocrCapture();
  else if (a === 'scrollShot') features.scrollingCapture().catch((e) => send('toast', { kind: 'error', text: e.message }));
  else if (a === 'stepRec') stepRecToggle();
  else if (a === 'windowShot') features.windowShot().catch((e) => send('toast', { kind: 'error', text: e.message }));
  else if (a === 'picker') features.tool('picker');
  else if (a === 'ruler') features.tool('ruler');
  else if (a === 'timelapse') features.timelapseToggle();
  else if (a === 'live' || a === 'micMute') send('studio-action', a);
  else if (a === 'gameOverlay') gameOverlay.toggle();
  else if (a === 'crosshair') crosshair.toggle();
  else if (a === 'kill' || a === 'death' || a === 'kdReset') plus.kd(a);
  else if (/^sound[1-8]$/.test(a)) send('sound-play', +a.slice(5) - 1);
  else if (a === 'clipHistory') plus.clipPicker();
  else if (a === 'boost') booster.boost({});
  else if (a === 'unboost') booster.restore();
  else if (a === 'marker') addMarker();
  else if (a === 'liveZoom') { if (recorder) send('toast', { kind: 'info', text: features.zoomToggle() ? 'Zoom on - it is added when the recording is saved' : 'Zoom off' }); }
  else if (a === 'draw') extras.drawToggle();
  else if (a === 'guide') extras.guideToggle();
  else if (a === 'repeatShot') extras.repeatToggle();
  else if (a === 'prompter') creator.prompterToggle();
  else if (a === 'timer') creator.timerToggle();
  else if (a === 'qr') creator.qrRead().catch(() => {});
  else if (['nextScene', 'prevScene', 'timerReset', 'prompterPause'].includes(a)) creator.doAction(a);
}

// ---------------- start with Windows ----------------
function applyLoginItem() {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: !!settings.general.startWithWindows, path: process.execPath, args: ['--hidden'] });
}

// ---------------- theme ----------------
function resolvedTheme() { const m = settings.general.themeMode; return m === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : m; }
function applyTheme() {
  nativeTheme.themeSource = settings.general.themeMode === 'system' ? 'system' : settings.general.themeMode;
  if (win) win.setBackgroundColor(resolvedTheme() === 'light' ? '#eef0f8' : '#07060f');
  send('theme', resolvedTheme());
}

// ---------------- updater (differential / delta via blockmap) ----------------
// latest.yml is read straight from GitHub's API (no 5-minute download-server cache), so a new version
// is seen the moment it is published; the public download folder is the fallback.
const UPD_API = 'https://api.github.com/repos/DroneDirector/Updates-for-Programs/contents/Reelix%20Pro';
const UPD_RAW = 'https://raw.githubusercontent.com/DroneDirector/Updates-for-Programs/main/Reelix%20Pro';
function useUpdateFeed(api) {
  try {
    autoUpdater.setFeedURL({ provider: 'generic', url: api ? UPD_API : UPD_RAW });
    autoUpdater.requestHeaders = api ? { Accept: 'application/vnd.github.raw', 'User-Agent': 'ReelixPro' } : null;
  } catch (_) {}
}
async function checkUpdatesFresh() {
  if (!app.isPackaged) return autoUpdater.checkForUpdates();
  useUpdateFeed(true);
  try { return await autoUpdater.checkForUpdates(); }
  catch (_) { useUpdateFeed(false); return autoUpdater.checkForUpdates(); }
}

function setupUpdater() {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.disableDifferentialDownload = false; // delta patching: only changed blocks are downloaded
  autoUpdater.on('checking-for-update', () => send('update', { state: 'checking' }));
  autoUpdater.on('update-available', (i) => send('update', { state: 'available', version: i.version, notes: i.releaseNotes, date: i.releaseDate }));
  autoUpdater.on('update-not-available', () => send('update', { state: 'none', version: app.getVersion() }));
  autoUpdater.on('download-progress', (p) => send('update', { state: 'downloading', percent: p.percent, speed: p.bytesPerSecond, transferred: p.transferred, total: p.total }));
  autoUpdater.on('update-downloaded', (i) => { downloadedInstaller = (i && i.downloadedFile) || ''; send('update', { state: 'ready', version: i.version }); });
  autoUpdater.on('error', (e) => send('update', { state: 'error', message: String(e && e.message || e).split('\n')[0] }));
}

// ---------------- recent gallery ----------------
const VIDEO_EXT = new Set(['.mp4', '.mkv', '.mov']);
const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.flac']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.tiff', '.bmp', '.gif', '.jp2', '.tga', '.qoi']);
function walk(dir, depth = 2, out = []) {
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth > 0) walk(p, depth - 1, out);
    else if (e.isFile()) { const ext = path.extname(e.name).toLowerCase(); if (VIDEO_EXT.has(ext) || IMAGE_EXT.has(ext) || AUDIO_EXT.has(ext) || ext === vault.EXT) { const st = fs.statSync(p); out.push({ file: p, name: e.name, size: st.size, mtime: st.mtimeMs, type: ext === vault.EXT ? 'locked' : VIDEO_EXT.has(ext) ? 'video' : AUDIO_EXT.has(ext) ? 'audio' : 'image', ext: ext.slice(1) }); } }
  }
  return out;
}
async function recent() {
  const seen = new Set();
  const list = [...walk(settings.storage.videoDir), ...walk(settings.storage.imageDir)].filter((f) => !seen.has(f.file) && seen.add(f.file))
    .sort((a, b) => b.mtime - a.mtime).slice(0, 1500);
  fs.mkdirSync(THUMBS(), { recursive: true });
  for (const f of list) {
    const previewable = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'].includes(f.ext);
    const h = features.historyFor(f.file); if (h) { f.app = h.app; f.process = h.process; f.text = h.text; }
    if (f.type === 'image' && previewable) { f.thumb = f.file; continue; }
    if (f.type === 'audio' || f.type === 'locked') { f.thumb = ''; continue; }
    const t = path.join(THUMBS(), 'max_' + Buffer.from(f.file + f.mtime).toString('base64url').slice(-60) + '.png');
    f.thumb = fs.existsSync(t) ? t : await engine.thumbnail(f.file, t);
  }
  return list;
}

// ---------------- auto-cleanup (off by default): old captures go to the Recycle Bin ----------------
async function runCleanup(manual) {
  const c = settings.storage.cleanup || {};
  if (!manual && !c.enabled) return { skipped: true };
  if (!c.byAge && !c.bySpace) return { moved: 0, freed: 0 };
  let lib = {}; try { lib = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'library.json'), 'utf8')); } catch (_) {}
  const protect = new Set([...(c.keepFavs !== false ? Object.keys(lib.favorites || {}) : []), ...(c.keepAlbums !== false ? (lib.albums || []).flatMap((a) => a.files || []) : [])]);
  const seen = new Set();
  let files = [...walk(settings.storage.videoDir, 3), ...walk(settings.storage.imageDir, 3)].filter((f) => !seen.has(f.file) && seen.add(f.file) && !protect.has(f.file));
  if (c.what === 'videos') files = files.filter((f) => f.type === 'video'); else if (c.what === 'images') files = files.filter((f) => f.type === 'image');
  files.sort((a, b) => a.mtime - b.mtime);   // oldest first
  const pick = new Set();
  if (c.byAge) { const lim = Date.now() - Math.max(1, c.days || 90) * 86400000; for (const f of files) if (f.mtime < lim) pick.add(f); }
  if (c.bySpace) {
    const want = Math.max(1, c.minFreeGB || 20) * 1073741824;
    const freeOf = async (d) => { try { const st = await fs.promises.statfs(d); return st.bavail * st.bsize; } catch (_) { return Infinity; } };
    for (const dir of [...new Set([settings.storage.videoDir, settings.storage.imageDir])]) {
      let free = await freeOf(dir); const root = path.parse(dir).root.toLowerCase();
      for (const f of files) { if (free >= want) break; if (pick.has(f) || !f.file.toLowerCase().startsWith(root)) continue; pick.add(f); free += f.size; }
    }
  }
  let moved = 0, freed = 0; const gone = [];
  for (const f of pick) { try { await shell.trashItem(f.file); moved++; freed += f.size; gone.push(f.file); } catch (_) {} }
  c.lastRun = Date.now(); saveSettings();
  if (moved) { send('cleanup-done', { moved, freed, files: gone }); if (!manual) notify('Old captures cleaned up', `${moved} moved to the Recycle Bin (${(freed / 1073741824).toFixed(1)} GB)`); }
  return { moved, freed };
}
setInterval(() => runCleanup(false).catch(() => {}), 6 * 3600 * 1000);

// ---------------- battery mode ----------------
function onBattery() { try { return require('electron').powerMonitor.isOnBatteryPower(); } catch (_) { return false; } }
app.whenReady().then(() => {
  const pm = require('electron').powerMonitor;
  const tell = () => send('power', { battery: onBattery() });
  pm.on('on-battery', tell); pm.on('on-ac', tell);
});

// ---------------- automatic settings backup (settings, live projects, gallery albums, game profiles) ----------------
function backupDir() { return (settings.storage.backup && settings.storage.backup.dir) || path.join(app.getPath('documents'), 'Reelix Pro backups'); }
function runBackup(force) {
  const b = settings.storage.backup || {};
  if (!force && (b.enabled === false || Date.now() - (b.last || 0) < Math.max(1, b.every || 7) * 86400000)) return { skipped: true };
  try {
    const dir = backupDir(); fs.mkdirSync(dir, { recursive: true });
    const name = `Reelix Pro settings ${new Date().toISOString().slice(0, 10)}.reelix-settings`;
    fs.writeFileSync(path.join(dir, name), JSON.stringify(exportBundle(), null, 1));
    const keep = Math.max(1, b.keep || 8);
    const old = fs.readdirSync(dir).filter((f) => /^Reelix Pro settings \d{4}-\d{2}-\d{2}\.reelix-settings$/.test(f)).sort().reverse().slice(keep);
    for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
    settings.storage.backup = { ...b, last: Date.now() }; saveSettings(); send('settings-patch', { path: 'storage.backup.last', value: settings.storage.backup.last });
    crash.log('backup: ' + name);
    return { ok: true, file: path.join(dir, name) };
  } catch (e) { crash.log('backup failed: ' + e.message); return { error: e.message }; }
}
setTimeout(() => runBackup(false), 120000);
setInterval(() => runBackup(false), 12 * 3600 * 1000);

// ---------------- "what's slowing my recording" helper ----------------
let diagLast = 0, diagPrev = null;
setInterval(async () => {
  if (!recorder || recorder.state !== 'recording' || settings.general.diagnose === false) { diagPrev = null; return; }
  const st = recorder.stats || {}; if (!st.frame) return;
  const now = { frame: st.frame, dropped: st.dropped || 0, speed: parseFloat(st.speed) || 1 };
  const prev = diagPrev; diagPrev = now; if (!prev) return;
  const frames = now.frame - prev.frame, dropped = now.dropped - prev.dropped;
  const bad = (frames > 0 && dropped / (frames + dropped) > 0.02) || now.speed < 0.94;
  if (!bad || Date.now() - diagLast < 120000) return;
  diagLast = Date.now();
  const c1 = cpuNow(); await sleep(700); const c2 = cpuNow();
  const cpu = Math.round(100 * (1 - (c2.idle - c1.idle) / Math.max(1, c2.tot - c1.tot)));
  const g = await winHelper.gpu().catch(() => null);
  let top = ''; try { const r = await require('./booster').top(); top = r && r.name; } catch (_) {}
  let why, fix;
  if (g && g.enc >= 90) { why = "The graphics card's video encoder is fully used."; fix = 'Record at a lower resolution or frame rate, or pick another encoder under Capture → Video.'; }
  else if (g && g.gpu >= 95) { why = 'Your game is using the whole graphics card, so there is nothing left for recording.'; fix = "Cap the game's frame rate (for example to your screen's refresh rate) or lower its graphics settings."; }
  else if (cpu >= 90) { why = `The processor is fully used${top ? ` (mostly by ${top})` : ''}.`; fix = top ? `Close ${top} if you don't need it, or press Boost in the Game Booster.` : 'Close apps you don\'t need, or press Boost in the Game Booster.'; }
  else if (now.speed < 0.94) { why = 'The drive cannot save the video fast enough.'; fix = 'Record to a faster drive (an SSD), or lower the quality under Capture → Video.'; }
  else { why = 'Frames are being dropped.'; fix = 'Try a lower resolution or frame rate, or press Boost in the Game Booster.'; }
  crash.log(`diagnose: ${why} (cpu ${cpu}%, gpu ${g ? g.gpu : '?'}%, enc ${g ? g.enc : '?'}%, speed ${now.speed})`);
  send('slowdown', { why, fix });
}, 5000);

// ---------------- settings export / import (for moving to a new PC) ----------------
function exportBundle() {
  const clean = JSON.parse(JSON.stringify(settings));
  for (const d of Object.values((clean.live && clean.live.dest) || {})) if (d) d.key = '';   // stream keys, tokens and secrets never leave this PC
  clean.facebook = { ...clean.facebook, token: '', userName: '', pages: [], groups: [] };
  clean.youtube = { ...clean.youtube, token: '', clientSecret: '', channel: '' };
  if (clean.share) {   // NAS passwords, cloud sign-ins and the Discord link stay on this PC
    const n = clean.share.nas || {};
    const ap = clean.share.apps || {};
    clean.share = { ...clean.share, cloud: {}, apps: { ...ap, gdrive: { ...(ap.gdrive || {}), secret: '' } }, discord: { ...(clean.share.discord || {}), url: '' },
      nas: { synology: { ...(n.synology || {}), pass: '', did: '' }, webdav: { ...(n.webdav || {}), pass: '' } } };
  }
  let library = null; try { library = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'library.json'), 'utf8')); } catch (_) {}
  const pdir = path.join(app.getPath('userData'), 'live-projects'), projects = {};
  try { for (const f of fs.readdirSync(pdir)) if (f.endsWith('.json')) { const j = JSON.parse(fs.readFileSync(path.join(pdir, f), 'utf8')); if (j && j.live) for (const d of Object.values(j.live.dest || {})) if (d) d.key = ''; projects[f] = j; } } catch (_) {}
  return { app: 'Reelix Pro', kind: 'settings', version: app.getVersion(), exported: new Date().toISOString(), settings: clean, library, projects };
}
async function importBundle(file) {
  const b = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!b || b.app !== 'Reelix Pro' || b.kind !== 'settings' || !b.settings) throw new Error('This is not a Reelix Pro settings file.');
  const keep = { live: settings.live, facebook: settings.facebook, youtube: settings.youtube };
  const next = merge(defaults(), b.settings);
  // secrets stay as they are on this PC; stream keys are matched per platform
  for (const [id, d] of Object.entries(next.live.dest || {})) if (d && !d.key && keep.live.dest && keep.live.dest[id]) d.key = keep.live.dest[id].key;
  next.facebook = { ...next.facebook, token: keep.facebook.token, userName: keep.facebook.userName, pages: keep.facebook.pages, groups: keep.facebook.groups };
  next.youtube = { ...next.youtube, token: keep.youtube.token, clientSecret: keep.youtube.clientSecret || next.youtube.clientSecret, channel: keep.youtube.channel };
  for (const k of ['videoDir', 'imageDir']) { try { fs.mkdirSync(next.storage[k], { recursive: true }); } catch (_) { next.storage[k] = settings.storage[k]; } }
  settings = next; saveSettings();
  if (b.library) fs.writeFileSync(path.join(app.getPath('userData'), 'library.json'), JSON.stringify(b.library));
  if (b.projects && Object.keys(b.projects).length) {
    const pdir = path.join(app.getPath('userData'), 'live-projects'); fs.mkdirSync(pdir, { recursive: true });
    for (const [f, j] of Object.entries(b.projects)) if (/^[\w.-]+\.json$/.test(f)) fs.writeFileSync(path.join(pdir, f), JSON.stringify(j));
  }
  return true;
}

// The newest downloaded installer in the updater's cache (if the download event was missed, e.g. after a restart).
function pendingInstaller() {
  try {
    const dir = path.join(process.env.LOCALAPPDATA || '', 'reelix-pro-updater', 'pending');
    const list = fs.readdirSync(dir).filter((n) => /\.exe$/i.test(n)).map((n) => path.join(dir, n));
    list.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    return list[0] || '';
  } catch (_) { return ''; }
}

// ---------------- IPC ----------------
function ipc() {
  // Screenshot started from inside the app: minimise, wait 1.5 s, capture, wait 1.5 s, bring Reelix back to the front.
  ipcMain.handle('shot-from-app', async () => {
    const was = win && !win.isDestroyed() && win.isVisible() && !win.isMinimized();
    if (was) win.minimize();
    await sleep(1500);
    let file = null;
    try { file = await doScreenshot(); } catch (_) {}
    await sleep(1500);
    if (was && win && !win.isDestroyed()) { win.restore(); win.show(); win.moveTop(); win.focus(); }
    return file;
  });
  // What's new: the changelog from the update channel (newest), merged with the one shipped in the app (works offline).
  ipcMain.on('hud-size', (_e, h) => { if (hud && !hud.isDestroyed()) { const [w] = hud.getSize(); hud.setResizable(true); hud.setSize(w, Math.max(64, Math.min(260, Math.round(h)))); hud.setResizable(false); } });
  ipcMain.handle('changelog', async () => {
    let local = []; try { local = JSON.parse(fs.readFileSync(path.join(__dirname, 'changelog.json'), 'utf8')).versions || []; } catch (_) {}
    let remote = [];
    try {
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 6000);
      let r = await fetch(UPD_API + '/changelog.json', { signal: ac.signal, cache: 'no-store', headers: { Accept: 'application/vnd.github.raw' } }).catch(() => null);
      if (!r || !r.ok) r = await fetch(UPD_RAW + '/changelog.json', { signal: ac.signal, cache: 'no-store' });
      clearTimeout(t); if (r.ok) remote = (await r.json()).versions || [];
    } catch (_) {}
    const byV = new Map(); for (const e of [...local, ...remote]) if (e && e.version) byV.set(e.version, e);
    const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0); return 0; };
    return { current: app.getVersion(), versions: [...byV.values()].sort((a, b) => cmp(a.version, b.version)).slice(0, 6) };
  });
  ipcMain.handle('cleanup-now', () => runCleanup(true).catch((e) => ({ error: e.message })));
  ipcMain.handle('settings-export', async () => {
    const r = await dialog.showSaveDialog(win, { title: 'Export settings', defaultPath: path.join(app.getPath('documents'), `Reelix Pro settings ${new Date().toISOString().slice(0, 10)}.reelix`), filters: [{ name: 'Reelix Pro settings', extensions: ['reelix'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, JSON.stringify(exportBundle(), null, 2)); return r.filePath;
  });
  ipcMain.handle('settings-import', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Import settings', properties: ['openFile'], filters: [{ name: 'Reelix Pro settings', extensions: ['reelix', 'json'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    try { await importBundle(r.filePaths[0]); } catch (e) { return { error: e.message }; }
    setTimeout(() => { app.relaunch(); (crash.cleanExit(), app.exit(0)); }, 1200);
    return { ok: true };
  });
  ipcMain.handle('platform-logos', () => {
    const dir = R('platform-icons'), out = {};
    for (const k of ['youtube', 'twitch', 'facebook', 'custom']) for (const ext of ['svg', 'png']) if (!out[k] && fs.existsSync(path.join(dir, `${k}.${ext}`))) out[k] = `${k}.${ext}`;
    return out;
  });
  ipcMain.handle('full-preview', async (_e, file) => {
    try {
      const st = fs.statSync(file); fs.mkdirSync(THUMBS(), { recursive: true });
      const t = path.join(THUMBS(), 'full_' + Buffer.from(file + st.mtimeMs).toString('base64url').slice(-60) + '.png');
      return fs.existsSync(t) ? t : await engine.fullPreview(file, t);
    } catch (_) { return null; }
  });
  ipcMain.handle('init', async () => ({
    settings, displays: displays(), resolutions: engine.RESOLUTIONS, formats: engine.IMAGE_FORMATS,
    encoders: await engine.detectEncoders(), version: app.getVersion(), recording: !!recorder, license: license.status()
  }));
  ipcMain.handle('license-status', () => license.status());
  ipcMain.handle('license-activate', async (_e, key, account) => {
    const r = await license.activateAsync(key, app.getVersion(), account);
    if (r.ok) { registerHotkeys(); updateTray(); startReplay(); return { ok: true, status: license.status() }; }
    // A key from a newer batch needs the newer app version that knows it.
    if (r.reason === 'unknown' && app.isPackaged) {
      try {
        const u = await checkUpdatesFresh();
        if (u && u.updateInfo && u.updateInfo.version !== app.getVersion()) return { ok: false, reason: 'update', version: u.updateInfo.version };
      } catch (_) {}
    }
    return r;
  });
  ipcMain.handle('license-contact', (_e, reason) => licenseContact(reason));
  ipcMain.handle('license-deactivate', async () => { const s = await license.deactivateAsync(); registerHotkeys(); stopReplay(); updateTray(); return s; });
  let lastHotkeys = JSON.stringify([settings.hotkeys, settings.macros]), lastCross = JSON.stringify(settings.crosshair), lastGaming = JSON.stringify(settings.gaming);
  ipcMain.handle('save-settings', (_e, s) => {
    // arrays (gamepad combos) must replace, not merge
    if (s && s.gamepad) for (const k of Object.keys(s.gamepad)) if (Array.isArray(s.gamepad[k])) settings.gamepad[k] = s.gamepad[k];
    const replayKey = JSON.stringify([settings.replay, settings.video]);
    settings = merge(settings, s); saveSettings();
    if (replayKey !== JSON.stringify([settings.replay, settings.video])) stopReplay().then(startReplay); applyContentProtection(); updateTray(); applyTheme(); pushPadConfig(); applyLoginItem();
    const ch = JSON.stringify(settings.crosshair); if (ch !== lastCross) { lastCross = ch; crosshair.apply(); }
    const pl = JSON.stringify(settings.gaming); if (pl !== lastGaming) { lastGaming = pl; plus.applyWindows(); }
    const hk = JSON.stringify([settings.hotkeys, settings.macros]);
    if (hk !== lastHotkeys) { lastHotkeys = hk; registerHotkeys(); }   // only when shortcuts changed, not on every setting
    return { hotkeyConflicts: newHotkeyConflicts() };
  });
  // ---------- interrupted recordings ----------
  const activeTmp = () => [recorder && recorder.tmpDir, replay && replay.tmpDir];
  ipcMain.handle('fps-need', (_e, tag, on) => { fps.need('ui-' + String(tag), !!on); return fps.get(); });
  ipcMain.handle('replay-on', () => !!replay);
  // password-protected captures (only files inside the capture folders)
  const inCaptures = (f) => { const r = path.resolve(String(f || '')).toLowerCase(); return [settings.storage.videoDir, settings.storage.imageDir].some((d) => d && r.startsWith(path.resolve(d).toLowerCase() + path.sep)); };
  ipcMain.handle('vault-lock', async (_e, file, pw) => { if (!inCaptures(file)) return { error: 'Only captures in your Reelix folders can be locked.' }; try { const out = await vault.lock(file, pw); crash.log('locked a capture'); return { file: out }; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('vault-view', async (_e, file, pw) => { if (!inCaptures(file)) return { error: 'Not found.' }; try { return { file: await vault.view(file, pw) }; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('vault-unlock', async (_e, file, pw) => { if (!inCaptures(file)) return { error: 'Not found.' }; try { return { file: await vault.unlock(file, pw) }; } catch (e) { return { error: e.message }; } });
  ipcMain.on('live-keys', (_e, list) => {
    const clean = (Array.isArray(list) ? list : []).filter((k) => k && typeof k.acc === 'string' && k.acc && typeof k.id === 'string' && ['show', 'hide', 'toggle'].includes(k.action)).slice(0, 100);
    if (JSON.stringify(clean) === JSON.stringify(liveKeys)) return;
    liveKeys = clean; registerHotkeys();
  });
  ipcMain.handle('sensors-need', (_e, tag, on) => { sensors.need('ui-' + String(tag), !!on); return sensors.get(); });
  ipcMain.handle('power-state', () => ({ battery: onBattery() }));
  ipcMain.handle('backup-now', () => runBackup(true));
  ipcMain.handle('blur-faces', async (_e, file, segs) => {
    const id = 'bf' + Date.now(), lbl = 'Blurring faces';
    try { const out = await engine.blurBoxes(file, segs, (p) => send('task-progress', { id, label: lbl, p })); send('task-progress', { id, label: lbl, p: 1, done: true }); captured('video', out, null); return { out }; }
    catch (e) { send('task-progress', { id, label: lbl, p: 1, done: true }); return { error: e.message }; }
  });
  ipcMain.handle('loudnorm', async (_e, file, target) => {
    const id = 'ln' + Date.now(), lbl = 'Levelling the volume';
    try { const out = await engine.loudnorm(file, target, (p) => send('task-progress', { id, label: lbl, p })); send('task-progress', { id, label: lbl, p: 1, done: true }); captured('video', out, null); return { out }; }
    catch (e) { send('task-progress', { id, label: lbl, p: 1, done: true }); return { error: e.message }; }
  });
  ipcMain.handle('profile-snapshot', () => profiles.snapshot());
  ipcMain.handle('fps-get', () => fps.get());
  ipcMain.handle('fps-allow', () => fps.allow());
  ipcMain.handle('recovery-list', () => recovery.scan(activeTmp()));
  ipcMain.handle('recovery-save', async (_e, id) => {
    const tid = 'rcv' + Date.now(), lbl = 'Saving the interrupted recording';
    try {
      const r = await recovery.save(id, settings, outDir('video'), (p) => send('task-progress', { id: tid, label: lbl, p }));
      send('task-progress', { id: tid, label: lbl, p: 1, done: true });
      crash.log('recovered recording: ' + path.basename(r.file)); captured('video', r.file, null);
      return r;
    } catch (e) { send('task-progress', { id: tid, label: lbl, p: 1, done: true }); return { error: e.message }; }
  });
  ipcMain.handle('recovery-discard', (_e, id) => recovery.discard(id));
  ipcMain.handle('hotkey-status', () => Object.fromEntries(hkFailed));
  ipcMain.handle('hotkey-fix', (_e, actions) => {
    const fixed = {};
    for (const a of actions || []) { if (!hkFailed.has(a)) continue; const c = freeHotkey(a); if (c) { settings.hotkeys[a] = c; fixed[a] = c; } }
    saveSettings(); lastHotkeys = JSON.stringify([settings.hotkeys, settings.macros]); registerHotkeys();
    return { fixed, hotkeys: settings.hotkeys, still: Object.fromEntries(hkFailed) };
  });
  ipcMain.handle('reset-settings', () => { settings = defaults(); saveSettings(); registerHotkeys(); applyContentProtection(); applyTheme(); pushPadConfig(); return settings; });
  ipcMain.handle('theme', () => resolvedTheme());
  phonecam.init({ ipcMain });
  ipcMain.handle('pick-video', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose a video', properties: ['openFile'], filters: [{ name: 'Videos', extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi', 'm4v'] }] });
    return r.canceled ? '' : r.filePaths[0];
  });
  ipcMain.on('report-error', (_e, where, text) => crash.report(where === 'app' && stream.isLive && stream.isLive() ? 'live' : String(where || 'app').slice(0, 20), String(text || '').slice(0, 2000)));
  ipcMain.handle('legal-text', (_e, kind) => { try { const f = kind === 'terms' ? 'TERMS-OF-SERVICE.txt' : kind === 'privacy' ? 'PRIVACY-POLICY.txt' : 'EULA.txt'; return fs.readFileSync(path.join(__dirname, 'legal', f), 'utf8'); } catch (_) { return ''; } });
  ipcMain.handle('licenses', () => { try { return fs.readFileSync(path.join(__dirname, 'licenses', 'THIRD-PARTY-NOTICES.txt'), 'utf8'); } catch (_) { return ''; } });
  ipcMain.handle('open-licenses', () => shell.openPath(path.join(__dirname, 'licenses').replace('app.asar', 'app.asar.unpacked')));
  // ---- library: favourites + albums (with sub-albums); files stay where they are ----
  const LIB = () => path.join(app.getPath('userData'), 'library.json');
  ipcMain.handle('library-get', () => { try { return JSON.parse(fs.readFileSync(LIB(), 'utf8')); } catch (_) { return { favorites: {}, albums: [] }; } });
  ipcMain.handle('library-save', (_e, lib) => { fs.writeFileSync(LIB(), JSON.stringify(lib)); return true; });
  // Delete: always to the Recycle Bin; files that can't go there are reported back so the user can confirm a permanent delete.
  ipcMain.handle('delete-files', async (_e, files) => {
    const trashed = [], failed = [];
    for (const f of files) { try { await shell.trashItem(f); trashed.push(f); } catch (_) { if (fs.existsSync(f)) failed.push(f); else trashed.push(f); } }
    return { trashed, failed };
  });
  ipcMain.handle('delete-permanent', async (_e, files) => {
    const done = [];
    for (const f of files) { try { await fs.promises.rm(f, { force: true }); done.push(f); } catch (_) {} }
    return { done };
  });
  ipcMain.handle('rename-file', async (_e, file, name) => {
    const clean = String(name || '').replace(/[<>:"/\\|?*]/g, '_').trim();
    if (!clean) return { error: 'Please type a name.' };
    const out = path.join(path.dirname(file), clean + path.extname(file));
    if (fs.existsSync(out)) return { error: 'A file with that name already exists.' };
    await fs.promises.rename(file, out);
    return { file: out };
  });
  ipcMain.handle('select-area', async () => {
    const all = screen.getAllDisplays(); const d = all[Math.min(settings.video.display || 0, all.length - 1)];
    const r = await selectRegion('Draw the area to blur in recordings');
    if (win) { win.show(); win.focus(); }
    return r ? { x: r.x / d.bounds.width, y: r.y / d.bounds.height, w: r.w / d.bounds.width, h: r.h / d.bounds.height } : null;
  });
  ipcMain.handle('silence-cut', async (_e, file, minGap, edges) => {
    const id = 'cut' + Date.now(), lbl = edges ? 'Trimming quiet start and end' : 'Removing pauses';
    try { const r = await engine.silenceCut(file, settings, { minGap: edges ? 1 : (minGap || settings.video.silenceMin), edges: !!edges }, (p) => send('task-progress', { id, label: lbl, p }));
      send('task-progress', { id, label: lbl, p: 1, done: true }); if (r.file !== file) captured('video', r.file); return r; }
    catch (e) { send('task-progress', { id, label: lbl, p: 1, done: true }); return { error: e.message }; }
  });
  ipcMain.handle('stats-forget', () => { stats.forget(); return true; });
  ipcMain.handle('stats-send', () => stats.sendPending());
  ipcMain.handle('list-windows', async () => {
    let list = [];
    try { list = (await winHelper.windows()).map((w) => w.title); } catch (_) {}
    if (!list.length) { try { list = (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } })).map((s) => s.name); } catch (_) {} }
    const seen = new Set();
    return list.filter((n) => n && n !== 'Reelix Pro' && !seen.has(n) && seen.add(n));
  });
  ipcMain.handle('list-webcams', () => engine.listWebcams());
  ipcMain.handle('replay-save', () => saveReplay());
  ipcMain.handle('trim', async (_e, f, a, b) => { try { const o = await engine.trim(f, a, b); send('captured', { type: 'video', file: o }); return o; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('cut-out', async (_e, f, a, b) => { try { const o = await engine.cutOut(f, a, b, settings, (p) => send('task-progress', { id: 'cutout', label: 'Removing the selected part…', p })); send('captured', { type: 'video', file: o }); return o; } catch (e) { return { error: e.message }; } });
  // Puts a file on the clipboard as a file, so it pastes into chats and folders (Discord, Teams, Explorer).
  // ---- live program monitor: a small view of the stream output in a chosen corner of the screen ----
  ipcMain.handle('chat-start', () => { chat.stop(); const c = settings.live.chat || {}; if (c.enabled) chat.start(c, extras.ytApi); return true; });
  ipcMain.on('chat-stop', () => chat.stop());
  ipcMain.handle('sys-load', async (_e, o) => {
    const os = require('os'), a = cpuNow(); const gp = o && o.gpu ? winHelper.gpu() : null; await sleep(300); const b = cpuNow();
    const cpu = Math.max(0, Math.min(100, Math.round(100 * (1 - (b.idle - a.idle) / Math.max(1, b.tot - a.tot)))));
    const g = gp ? await gp : null;
    return { cpu, ram: Math.round(100 * (1 - os.freemem() / os.totalmem())), gpu: g ? g.gpu : null };
  });
  ipcMain.handle('monitor-open', () => {
    const m = settings.live.monitor || {}; if (!m.show) return false;
    if (monitorWin && !monitorWin.isDestroyed()) return true;
    const all = screen.getAllDisplays(), d = all[Math.min(m.display || 0, all.length - 1)], wa = d.workArea, mg = 18;
    const cw = settings.live.canvas || { w: 1920, h: 1080 }, W = { s: 320, m: 448, l: 640, xl: 860 }[m.size || 'm'] || 448, H = Math.round(W * cw.h / cw.w);
    const pos = m.place || 'br', x = pos.endsWith('l') ? wa.x + mg : pos.endsWith('r') ? wa.x + wa.width - W - mg : wa.x + Math.round((wa.width - W) / 2);
    const y = pos.startsWith('t') ? wa.y + mg : pos.startsWith('m') ? wa.y + Math.round((wa.height - H) / 2) : wa.y + wa.height - H - mg;
    monitorWin = new BrowserWindow({ x, y, width: W, height: H, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, resizable: true,
      hasShadow: false, show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: false } });
    monitorWin.setAlwaysOnTop(true, 'screen-saver');
    monitorWin.setAspectRatio(cw.w / cw.h);
    protect.apply(monitorWin, () => !(settings.live.monitor || {}).capture);   // by default it never shows up in your stream or recordings (no picture-in-picture loop)
    if (m.opacity && m.opacity < 1) monitorWin.setOpacity(m.opacity);
    monitorWin.loadFile(R('monitor.html'), { query: { accent: settings.general.accent } });
    monitorWin.once('ready-to-show', () => monitorWin && monitorWin.showInactive());
    monitorWin.on('closed', () => { monitorWin = null; send('monitor-state', { on: false }); });
    return true;
  });
  ipcMain.on('monitor-close', () => { if (monitorWin && !monitorWin.isDestroyed()) monitorWin.close(); monitorWin = null; });
  ipcMain.on('monitor-frame', (_e, buf) => { if (monitorWin && !monitorWin.isDestroyed()) monitorWin.webContents.send('monitor-frame', buf); });
  ipcMain.handle('copy-as-file', (_e, f) => new Promise((resolve) => {
    if (process.platform !== 'win32' || !f || !fs.existsSync(f)) return resolve(false);
    const p = require('child_process').spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Set-Clipboard -LiteralPath '${String(f).replace(/'/g, "''")}'`], { windowsHide: true });
    p.on('close', (c) => resolve(c === 0)); p.on('error', () => resolve(false));
  }));
  ipcMain.handle('gif', async (_e, f, o) => { try { const g = await engine.toGif(f, o); send('captured', { type: 'image', file: g }); return g; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('save-edited', async (_e, orig, dataUrl, opt) => {
    const b64 = String(dataUrl).split(',')[1]; const ext = path.extname(orig);
    if (opt && opt.replace && /\.png$/i.test(orig)) { fs.writeFileSync(orig, Buffer.from(b64, 'base64')); send('captured', { type: 'image', file: orig, replaced: true }); return orig; }
    const out = opt && opt.windowShot ? engine.uniquePath(outDir('image'), engine.expandName(settings.storage.nameTemplate, { type: 'WIN', res: '' }), 'png')
      : engine.uniquePath(path.dirname(orig), path.basename(orig, ext) + '_' + ((opt && opt.suffix) || 'edited'), 'png');
    if (opt && opt.windowShot) { fs.writeFileSync(out, Buffer.from(b64, 'base64')); fs.rm(orig, { force: true }, () => {}); captured('image', out); return out; }
    fs.writeFileSync(out, Buffer.from(b64, 'base64'));
    if (settings.image.copyToClipboard) clipboard.writeImage(nativeImage.createFromPath(out));
    send('captured', { type: 'image', file: out }); return out;
  });
  ipcMain.on('hotkeys-suspend', (_e, on) => { hotkeysSuspended = !!on; registerHotkeys(); });
  ipcMain.on('pad-action', (_e, a) => { if (settings.gamepad.enabled) runAction(a); });
  ipcMain.on('midi-action', (_e, a) => { if (settings.midi && settings.midi.enabled) runAction(a); });
  ipcMain.handle('foreground', () => features.foreground());
  // audio-only recording: the app records in the window, Reelix tidies the sound and saves it in the chosen format
  ipcMain.handle('audio-save', async (_e, buf, opts = {}) => {
    const tmp = path.join(require('os').tmpdir(), `reelix_audio_${Date.now()}.webm`);
    try {
      fs.writeFileSync(tmp, Buffer.from(buf));
      const fmt = ['mp3', 'wav', 'm4a', 'flac'].includes(opts.format) ? opts.format : 'mp3';
      const out = engine.uniquePath(outDir('video'), engine.expandName(settings.storage.nameTemplate, { type: 'audio', res: '' }).replace(/[<>:"/\\|?*]/g, '_'), fmt);
      await engine.audioFinish(tmp, out, opts);
      let file = out;
      if (opts.music && fs.existsSync(opts.music)) { try { const m = await engine.musicMix(out, opts.music, { volume: opts.musicVolume }); fs.rmSync(out, { force: true }); fs.renameSync(m, out); } catch (_) {} }
      captured('audio', file);
      return { file };
    } catch (e) { return { error: e.message }; } finally { fs.rm(tmp, { force: true }, () => {}); }
  });
  ipcMain.handle('music-mix', async (_e, file, music, volume) => {
    const id = 'mus' + Date.now(), lbl = 'Adding background music';
    try { const out = await engine.musicMix(file, music, { volume }, (p) => send('task-progress', { id, label: lbl, p })); send('task-progress', { id, label: lbl, p: 1, done: true }); captured(/\.(mp3|wav|m4a|flac)$/i.test(out) ? 'audio' : 'video', out); return { file: out }; }
    catch (e) { send('task-progress', { id, label: lbl, p: 1, done: true }); return { error: e.message }; }
  });
  // backup for the video player's full screen: the whole window goes full screen and the video fills it
  ipcMain.on('video-fs', (_e, on) => { if (!win || win.isDestroyed()) return; if (on) { videoFsWas = win.isFullScreen(); win.setResizable(true); win.setFullScreen(true); } else if (!videoFsWas) { win.setFullScreen(false); setTimeout(() => applyWindowMode(settings.general.windowMode || 'windowed'), 250); } });
  ipcMain.on('ui-scale', (_e, z) => { if (win && !win.isDestroyed()) win.webContents.setZoomFactor(Math.max(0.8, Math.min(1.6, +z || 1))); });
  ipcMain.handle('replay-status', () => ({ on: !!replay }));
  ipcMain.on('pad-input', (_e, d) => send('pad-input', d));
  ipcMain.handle('pick-folder', async (_e, current) => {
    const r = await dialog.showOpenDialog(win, { defaultPath: current, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('pick-image', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Logo image', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('open-path', (_e, p) => shell.openPath(p));
  ipcMain.handle('show-in-folder', (_e, p) => shell.showItemInFolder(p));
  ipcMain.handle('trash', async (_e, p) => { await shell.trashItem(p); return true; });
  ipcMain.handle('copy-image', (_e, p) => { const img = nativeImage.createFromPath(p); if (img.isEmpty()) return false; clipboard.writeImage(img); return true; });
  ipcMain.handle('screenshot', (_e, region) => doScreenshot(region).catch((e) => ({ error: e.message })));
  ipcMain.handle('screenshot-window', (_e, title) => doWindowScreenshot(title).catch((e) => ({ error: e.message })));
  ipcMain.handle('reframe', async (_e, file, aspect, bg) => { try { const o = await engine.reframe(file, aspect, bg, outDir('image')); await captured('image', o); return o; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('step-rec-toggle', () => stepRecToggle());
  ipcMain.handle('step-rec-active', () => stepRec.on);
  ipcMain.handle('rec-start', (_e, region) => startRecording(region));
  ipcMain.handle('rec-pause', () => pauseRecording());
  ipcMain.handle('rec-stop', () => stopRecording());
  ipcMain.handle('recent', () => recent());
  const CACHE_NAMES = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'ShaderCache', 'GrShaderCache', 'Crashpad', 'blob_storage', 'thumbs'];
  function dirSize(dir) { let b = 0; try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); try { b += e.isDirectory() ? dirSize(p) : fs.statSync(p).size; } catch (_) {} } } catch (_) {} return b; }
  ipcMain.handle('storage-usage', async () => {
    const dirs = [...new Set([settings.storage.imageDir, settings.storage.videoDir].filter(Boolean))];
    let media = 0; for (const d of dirs) media += dirSize(d);
    const ud = app.getPath('userData'); let cache = 0;
    for (const n of CACHE_NAMES) cache += dirSize(path.join(ud, n));
    try { cache += dirSize(path.join(process.env.LOCALAPPDATA || '', 'reelix-pro-updater')); } catch (_) {}
    return { media, cache };
  });
  ipcMain.handle('clear-cache', () => {
    const ud = app.getPath('userData');
    for (const n of CACHE_NAMES) { try { fs.rmSync(path.join(ud, n), { recursive: true, force: true }); } catch (_) {} }
    try { fs.rmSync(path.join(process.env.LOCALAPPDATA || '', 'reelix-pro-updater'), { recursive: true, force: true }); } catch (_) {}
    return true;
  });
  ipcMain.handle('disk', async () => {
    const out = {};
    for (const [k, d] of [['video', settings.storage.videoDir], ['image', settings.storage.imageDir]]) {
      try { fs.mkdirSync(d, { recursive: true }); const s = await fs.promises.statfs(d); out[k] = { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch (_) { out[k] = null; }
    }
    return out;
  });
  ipcMain.on('audio-chunk2', (_e, kind, gen, buf) => { const st = audioOut[gen] && audioOut[gen][kind]; if (st) st.write(Buffer.from(buf)); });
  ipcMain.on('audio-closed2', (_e, kind, gen) => closeAudio(gen, kind));
  ipcMain.on('win', (_e, a) => { if (!win) return; if (a === 'min') win.minimize(); else if (a === 'max') { if (settings.general.windowMode !== 'windowed') { settings.general.windowMode = 'windowed'; saveSettings(); applyWindowMode('windowed'); } else (win.isMaximized() ? win.unmaximize() : win.maximize()); } else if (a === 'close') win.close(); });
  ipcMain.handle('window-mode', (_e, m) => { settings.general.windowMode = m; saveSettings(); applyWindowMode(m); return m; });
  ipcMain.on('hud', (_e, a) => { if (a === 'stop') stopRecording(); else if (a === 'pause') pauseRecording(); else if (a === 'marker') addMarker(); });
  ipcMain.handle('update-check', () => checkUpdatesFresh().catch((e) => send('update', { state: 'error', message: String(e.message || e).split('\n')[0] })));
  ipcMain.handle('update-download', () => { autoUpdater.requestHeaders = null; return autoUpdater.downloadUpdate().catch(() => {}); });
  // one click = install: close everything that could keep Reelix Pro alive, then hand over to the installer
  let installing = false;
  ipcMain.handle('update-install', async () => {
    if (installing) return; installing = true; quitting = true;
    send('update', { state: 'installing' });
    try { if (recorder) await stopRecording(); } catch (_) {}
    try { stream.stopNow && stream.stopNow(); } catch (_) {}
    try { if (replay) replay.stop(); } catch (_) {}
    try { features.stopOverlay(); features.stopHelper(); } catch (_) {}
    try { globalShortcut.unregisterAll(); } catch (_) {}
    try { if (tray) { tray.destroy(); tray = null; } } catch (_) {}
    for (const w of BrowserWindow.getAllWindows()) if (w !== win && !w.isDestroyed()) { try { w.destroy(); } catch (_) {} }
    // Start the downloaded installer ourselves through Windows ("start" = ShellExecute), which shows the
    // administrator prompt and the installer window at once, then leave immediately so nothing of Reelix is still running.
    const exe = (downloadedInstaller && fs.existsSync(downloadedInstaller)) ? downloadedInstaller : pendingInstaller();
    if (exe && process.platform === 'win32') {
      autoUpdater.autoInstallOnAppQuit = false;   // no second installer when we quit
      try {
        const p = require('child_process').spawn('cmd.exe', ['/d', '/c', `start "" "${exe}" --updated --force-run`],
          { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
        p.unref();
        setTimeout(() => (crash.cleanExit(), app.exit(0)), 700);
        return;
      } catch (_) { autoUpdater.autoInstallOnAppQuit = true; }
    }
    setTimeout(() => {   // fallback: the updater's own way
      try { autoUpdater.quitAndInstall(false, true); } catch (_) {}
      setTimeout(() => (crash.cleanExit(), app.exit(0)), 8000);
    }, 300);
  });
  ipcMain.handle('open-external', (_e, u) => { if (/^https?:\/\//.test(u)) shell.openExternal(u); });
}

// ---------------- boot ----------------
app.whenReady().then(async () => {
  const VENDOR = path.join(__dirname, 'renderer', 'vendor');
  protocol.handle('reelix-asset', (req) => {
    const u = new URL(req.url);
    const ROOT = u.hostname === 'trc' ? path.join(app.getPath('userData'), 'translator') : VENDOR;   // trc = the translator's stored model
    const f = u.hostname === 'trc' ? path.normalize(path.join(ROOT, path.basename(decodeURIComponent(u.pathname)))) : path.normalize(path.join(VENDOR, u.hostname, decodeURIComponent(u.pathname)));
    if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f)) return new Response('', { status: 404 });
    // correct types and CORS so module scripts (translation engine) and WebAssembly load from here
    const TYPES = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.data': 'application/octet-stream', '.tflite': 'application/octet-stream', '.binarypb': 'application/octet-stream' };
    return net.fetch(require('url').pathToFileURL(f).toString()).then((r) => new Response(r.body, { status: r.status, headers: { 'Content-Type': TYPES[path.extname(f).toLowerCase()] || r.headers.get('content-type') || 'application/octet-stream', 'Access-Control-Allow-Origin': '*' } }));
  });
  license = new License(app.getPath('userData'), { seal: (v) => seal(v), unseal: (v) => unseal(v) });
  unsealSettings(); saveSettings();
  // a PC activated while the activation server was unreachable registers itself now
  setTimeout(() => runCleanup(false).catch(() => {}), 90 * 1000);
  setTimeout(() => license.syncPending(app.getVersion()).then((r) => {
    if (r === 'limit' || r === 'revoked') { registerHotkeys(); updateTray(); send('toast', { kind: 'error', text: r === 'limit' ? 'This installation key is already used on the maximum number of PCs. Deactivate it on another PC (Settings → License) and enter it again here.' : 'This key has been blocked. Please contact Pixel Norma.' }); needActivation(); }
    else revalidateLicense();   // then do the periodic blacklist / PC-limit re-check
  }).catch(() => {}), 8000);   // decrypt for use; re-save so older plain-text keys become encrypted
  // Re-check the licence with the server now and then: this is what makes a blocked key stop working on a PC that
  // is already activated, and what catches a copied installation that lost its place. Honest offline PCs keep
  // working through the 7-day grace window.
  clearInterval(revalTimer);
  revalTimer = setInterval(() => revalidateLicense(), 6 * 60 * 60 * 1000);
  // System-audio loopback for recordings (renderer asks for getDisplayMedia, we hand it the screen + loopback audio)
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ['screen'] }).then((s) => cb({ video: s[0], audio: 'loopback' })).catch(() => cb({}));
  });
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(['media', 'display-capture', 'midi', 'fullscreen'].includes(perm)));
  ipc();
  features.init({
    app, settings: () => settings, saveSettings, send, notify, outDir, geoFor, selectRegion, hideMain, captured,
    recording: () => !!recorder && recorder.state === 'recording', partElapsed,
    startRecording: () => startRecording(), stopRecording: () => stopRecording(),
  });
  chat.init({ send });
  creator.init({ settings: () => settings, saveSettings, send, runAction, selectRegion, panelPing: () => msfs.notePing(),
    grab: (region) => engine.grabFrame(geoFor(region), path.join(require('os').tmpdir(), `reelix_qr_${Date.now()}.png`), settings.video.engine),
    state: () => ({ state: recorder ? recorder.state : 'idle', elapsed: elapsed(), live: !!(stream.isLive && stream.isLive()) }) });
  msfs.init({ settings: () => settings, saveSettings, send, serverPort: () => (settings.remote && settings.remote.port) || 8765, serverKey: () => (settings.remote && settings.remote.key) || '', ensureServer: () => creator.startServer(),
    onRun: (running) => { const s = !!(settings.msfs && settings.msfs.enabled) && running; if (s !== msfsSuspend) { msfsSuspend = s; registerHotkeys(); } } });
  extras.init({ app, win: () => win, settings: () => settings, saveSettings, send, notify, outDir, captured, doScreenshot, recording: () => !!recorder,
    displayFor: () => screen.getAllDisplays()[settings.video.display || 0] || screen.getPrimaryDisplay(), seal, unseal, license: () => license, activated });
  gallery2.init({ ipcMain, dialog, send, engine, win: () => win, thumbsDir: THUMBS });
  plus2.init({ ipcMain, app, send, settings: () => settings, captured, engine, textedit, winh: winHelper, clipboard, activated, recording: () => !!recorder, startRecording, stopRecording });
  textedit.init({ ipcMain, app, send, settings: () => settings, captured, engine, extras, winh: winHelper, historyText: features.historyText });
  stream.init({ send, settings: () => settings, outDir, onAir: onAirEvent, defaults: () => defaults().live, sealLive, unsealLive,
    setLive: (live) => { settings.live = merge(defaults().live, live || {}); saveSettings(); return settings; } });
  createMain();
  tray = new Tray(nativeImage.createFromPath(R('tray.png')));
  tray.on('click', () => { if (win.isMinimized()) win.restore(); win.show(); win.focus(); });
  updateTray();
  registerHotkeys();
  setTimeout(() => { const c = newHotkeyConflicts(); if (c.length) send('hotkey-conflicts', c); }, 4000);
  setTimeout(() => { try { const r = recovery.scan(activeTmp2()); if (r.length) send('recovery-found', r); } catch (_) {} }, 5000);
  // disk-space guard: while recording, warn when the drive gets low and stop cleanly before it is full
  let guardWarned = false;
  setInterval(() => {
    const g = settings.storage.guard || {}; if (!recorder || g.enabled === false) { guardWarned = false; return; }
    const GB = 1073741824, freeOn = (d) => { try { const st = fs.statfsSync(d); return (st.bavail * st.bsize) / GB; } catch (_) { return Infinity; } };
    // the recording grows in the temp folder; saving it needs about the same space again in the videos folder
    let rec = 0; try { for (const f of fs.readdirSync(recorder.tmpDir)) rec += fs.statSync(path.join(recorder.tmpDir, f)).size; } catch (_) {}
    rec /= GB;
    const outFree = freeOn(settings.storage.videoDir), tmpFree = freeOn(recorder.tmpDir);
    const sameDrive = path.parse(path.resolve(settings.storage.videoDir)).root.toLowerCase() === path.parse(path.resolve(recorder.tmpDir)).root.toLowerCase();
    const free = Math.min(tmpFree, sameDrive ? outFree - rec * 1.05 : Math.min(outFree - rec * 1.05, tmpFree));
    if (!isFinite(free)) return;
    if (free <= Math.max(0.3, g.stopGB || 1)) {
      crash.log(`disk guard: stopped recording at ${free.toFixed(2)} GB free`);
      send('toast', { kind: 'error', text: `The drive is almost full (${free.toFixed(1)} GB left), so Reelix stopped and saved the recording.` });
      notify('Recording stopped', 'The drive is almost full. Your recording was saved.');
      stopRecording(); guardWarned = false;
    } else if (!guardWarned && free <= (g.warnGB || 5)) {
      guardWarned = true;
      send('toast', { kind: 'error', text: `Only ${free.toFixed(1)} GB left on the recording drive. Reelix will stop and save the recording before it is full.` });
      notify('Drive is getting full', `${free.toFixed(1)} GB left for your recording.`);
    }
  }, 10000);
  setupGamepad();
  nativeTheme.on('updated', () => send('theme', resolvedTheme()));
  applyTheme();
  setupUpdater();
  engine.detectEncoders().then((d) => { send('encoders', d); setTimeout(startReplay, 1500); });
  if (settings.general.autoUpdate && app.isPackaged) setTimeout(() => checkUpdatesFresh().catch(() => {}), 4000);
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
let boostRestored = false;
app.on('before-quit', (e) => {
  if (booster.active() && !boostRestored) { e.preventDefault(); boostRestored = true; booster.restore().finally(() => app.quit()); return; }
  quitting = true; idleCursorStop(); plus2.cleanStop().catch(() => {}); if (replay) replay.stop(); features.stopOverlay(); features.stopHelper(); });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', (e) => e.preventDefault());
