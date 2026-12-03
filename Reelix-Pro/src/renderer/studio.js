/* Reelix Pro — Live studio: scenes, layers (sources), filters, green screen, transitions, audio mixer, streaming output.
 * Composition runs on a canvas with a timer (not requestAnimationFrame) so it keeps running when the window is minimised. */
'use strict';
window.ReelixStudio = (function () {
  const api = window.reelix;
  const uid = () => Math.random().toString(36).slice(2, 10);
  let S = null;                 // app settings (live section)
  let D = null;                 // studio document { scenes, current, audio[] }
  let canvas, ctx, timer = 0, W = 1920, H = 1080, FPS = 60;
  const media = new Map();      // layer.id -> { el, stream, keyer, textCanvas, img }
  let selected = null, onChange = () => {}, transition = null;

  // ---------------- document ----------------
  function defaultDoc() {
    const scene = { id: uid(), name: 'Main scene', layers: [] };
    return { scenes: [scene, { id: uid(), name: 'Starting soon', layers: [] }, { id: uid(), name: 'Be right back', layers: [] }], current: scene.id, audio: [] };
  }
  let saveT = 0;
  let projectId = null;
  function save() { clearTimeout(saveT); const id = projectId, doc = D; saveT = setTimeout(() => { saveT = 0; api.studioSave(doc, id); }, 400); onChange(); }
  async function flush() { if (saveT) { clearTimeout(saveT); saveT = 0; await api.studioSave(D, projectId); } }
  function ensureAudio() {
    if (!D.audio) D.audio = [];
    if (D.audio.length) return;
    D.audio.push({ id: uid(), kind: 'desktop', name: 'Desktop audio', vol: 1, muted: !S.desktopAudio, monitor: false, filters: { gain: 0, noise: false, echo: false, gate: false, gateDb: -45, comp: false, eq: { low: 0, mid: 0, high: 0 }, delay: 0 } });
    D.audio.push({ id: uid(), kind: 'mic', deviceId: S.mic || '', name: 'Microphone', vol: 1, muted: false, monitor: !!S.monitor, filters: { gain: S.micGain || 0, noise: S.micNoise !== false, echo: false, gate: !!S.micGate, gateDb: S.gateDb ?? -45, comp: S.micComp !== false, eq: { low: 0, mid: 0, high: 0 }, delay: 0 } });
  }
  const scene = (id) => D.scenes.find((s) => s.id === (id || D.current));
  const layer = (id) => { for (const s of D.scenes) { const l = s.layers.find((x) => x.id === id); if (l) return l; } return null; };

  function newLayer(type, extra) {
    const base = { id: uid(), type, name: extra.name || type, visible: true, locked: false, x: 0, y: 0, w: W, h: H, rot: 0, opacity: 1,
      crop: { l: 0, t: 0, r: 0, b: 0 }, flipH: false, shape: 'rect', radius: 24, border: { w: 0, color: '#1f5fd6' }, shadow: false, blend: 'source-over',
      filters: { chroma: { on: false, color: '#00ff00', sim: 0.4, smooth: 0.08, spill: 0.1 }, color: { bright: 100, contrast: 100, sat: 100, hue: 0, blur: 0 } }, src: {} };
    return Object.assign(base, extra);
  }

  // ---------------- sources ----------------
  async function openMedia(l) {
    const old = media.get(l.id); if (old && old.ready) return old;
    const m = { ready: false };
    media.set(l.id, m);
    try {
      if (l.type === 'display' || l.type === 'window') {
        const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: l.src.sourceId, maxWidth: 7680, maxHeight: 4320, maxFrameRate: FPS } } });
        m.stream = st; m.el = video(st);
      } else if (l.type === 'camera') {
        const [cw, ch] = String(l.src.res || S.cameraRes || '1920x1080').split('x').map(Number);
        const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { deviceId: l.src.deviceId ? { exact: l.src.deviceId } : undefined, width: { ideal: cw }, height: { ideal: ch }, frameRate: { ideal: Math.min(60, FPS) } } });
        m.stream = st; m.el = video(st);
      } else if (l.type === 'media') {
        const v = document.createElement('video'); v.src = fileUrl(l.src.path); v.loop = l.src.loop !== false; v.muted = !l.src.audio; v.playsInline = true; v.play().catch(() => {}); m.el = v;
      } else if (l.type === 'widget') {
        const c = document.createElement('canvas'); c.width = Math.round(l.w); c.height = Math.round(l.h);
        m.el = c; m.cx = c.getContext('2d'); m.ww = Math.round(l.w); m.wh = Math.round(l.h);
        const r = await api.widgetOpen(l.id, widgetOpts(l));
        if (r && r.error) throw new Error(r.error);
      } else if (l.type === 'image') {
        const im = new Image(); im.src = fileUrl(l.src.path); await im.decode().catch(() => {}); m.el = im;
      }
      m.ready = true;
    } catch (e) { m.error = e.message; }
    return m;
  }
  const widgetOpts = (l) => ({ url: l.src.url, w: l.w, h: l.h, css: l.src.css || '', transparent: l.src.transparent !== false, audio: !!l.src.audio, fps: l.src.fps || 30, refreshMin: l.src.refreshMin || 0 });
  // frames from the offscreen browser arrive as BGRA pixels; swap to RGBA into the layer's canvas
  api.on('widget-frame', ({ id, w, h, data }) => {
    const m = media.get(id); if (!m || !m.cx) return;
    if (m.el.width !== w || m.el.height !== h) { m.el.width = w; m.el.height = h; m.img = null; }
    if (!m.img) m.img = m.cx.createImageData(w, h);
    const src = new Uint32Array(data.buffer, data.byteOffset, (data.byteLength / 4) | 0), dst = new Uint32Array(m.img.data.buffer), n = Math.min(src.length, dst.length);
    for (let i = 0; i < n; i++) { const p = src[i]; dst[i] = (p & 0xff00ff00) | ((p & 0xff) << 16) | ((p >>> 16) & 0xff); }
    m.cx.putImageData(m.img, 0, 0);
  });
  api.on('widget-error', ({ id, error }) => { const m = media.get(id); if (m) m.error = error; onChange('widget-error'); });
  function video(st) { const v = document.createElement('video'); v.srcObject = st; v.muted = true; v.playsInline = true; v.play().catch(() => {}); return v; }
  function closeMedia(id) { const m = media.get(id); if (!m) return; if (m.cx) api.widgetClose(id); if (m.stream) m.stream.getTracks().forEach((t) => t.stop()); if (m.el && m.el.pause) m.el.pause(); media.delete(id); }
  const fileUrl = (p) => 'file:///' + String(p).replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:');

  function textCanvas(l) {
    const m = media.get(l.id) || {}; media.set(l.id, m);
    const t = l.src, txt = (t.text || '').replace('{time}', new Date().toLocaleTimeString()).replace('{date}', new Date().toLocaleDateString());
    const key = JSON.stringify([txt, t.font, t.size, t.color, t.outline, t.bg, l.w]);
    if (m.key === key && m.el) return m.el;
    const c = m.el instanceof HTMLCanvasElement ? m.el : document.createElement('canvas');
    const x = c.getContext('2d'), size = t.size || 64;
    x.font = `${t.bold === false ? 400 : 700} ${size}px "${t.font || 'Segoe UI'}", sans-serif`;
    const lines = txt.split('\n'), tw = Math.max(...lines.map((s) => x.measureText(s).width), 1), lh = size * 1.25, pad = t.bg ? size * 0.35 : size * 0.1;
    c.width = Math.ceil(tw + pad * 2); c.height = Math.ceil(lh * lines.length + pad * 2);
    x.font = `${t.bold === false ? 400 : 700} ${size}px "${t.font || 'Segoe UI'}", sans-serif`; x.textBaseline = 'top';
    if (t.bg) { x.fillStyle = t.bg; x.beginPath(); x.roundRect(0, 0, c.width, c.height, size * 0.3); x.fill(); }
    lines.forEach((s, i) => {
      if (t.outline) { x.lineWidth = Math.max(2, size / 12); x.strokeStyle = t.outline; x.strokeText(s, pad, pad + i * lh); }
      x.fillStyle = t.color || '#ffffff'; x.fillText(s, pad, pad + i * lh);
    });
    m.el = c; m.key = key; m.ready = true;
    return c;
  }

  // ---------------- green screen (WebGL chroma key) ----------------
  function keyer() {
    const c = document.createElement('canvas'), gl = c.getContext('webgl', { premultipliedAlpha: false });
    const vs = 'attribute vec2 p;varying vec2 uv;void main(){uv=vec2((p.x+1.)/2.,1.-(p.y+1.)/2.);gl_Position=vec4(p,0,1);}';
    const fs = `precision mediump float;varying vec2 uv;uniform sampler2D t;uniform vec3 key;uniform float sim,smooth_,spill;
      vec2 cc(vec3 c){return vec2(dot(c,vec3(-.1687,-.3313,.5)),dot(c,vec3(.5,-.4187,-.0813)));}
      void main(){vec4 c=texture2D(t,uv);float d=distance(cc(c.rgb),cc(key));float a=smoothstep(sim,sim+smooth_,d);
      float s=pow(clamp(d/ (sim+spill+.0001),0.,1.),1.5);float g=dot(c.rgb,vec3(.2126,.7152,.0722));vec3 col=mix(vec3(g),c.rgb,s);
      gl_FragColor=vec4(col,c.a*a);}`;
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(pr); gl.useProgram(pr);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((p) => gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const U = (n) => gl.getUniformLocation(pr, n);
    return (src, sw, sh2, f) => {
      if (c.width !== sw || c.height !== sh2) { c.width = sw; c.height = sh2; gl.viewport(0, 0, sw, sh2); }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      const k = f.color.replace('#', ''); gl.uniform3f(U('key'), parseInt(k.slice(0, 2), 16) / 255, parseInt(k.slice(2, 4), 16) / 255, parseInt(k.slice(4, 6), 16) / 255);
      gl.uniform1f(U('sim'), f.sim * 0.5); gl.uniform1f(U('smooth_'), Math.max(0.001, f.smooth * 0.5)); gl.uniform1f(U('spill'), f.spill);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return c;
    };
  }

  // ---------------- rendering ----------------
  function drawLayer(x, l) {
    if (!l.visible) return;
    let src = null, sw = 0, sh = 0;
    if (l.type === 'color') {
      x.save(); x.globalAlpha = l.opacity; x.globalCompositeOperation = l.blend;
      if (l.src.color2) { const g = x.createLinearGradient(l.x, l.y, l.x + l.w, l.y + l.h); g.addColorStop(0, l.src.color || '#0b2556'); g.addColorStop(1, l.src.color2); x.fillStyle = g; } else x.fillStyle = l.src.color || '#0b2556';
      shapePath(x, l); x.fill(); x.restore(); return;
    }
    if (l.type === 'text') { src = textCanvas(l); sw = src.width; sh = src.height; }
    else {
      const m = media.get(l.id); if (!m) { openMedia(l); return; } if (!m.ready || !m.el) return;
      if (l.type === 'widget' && (m.ww !== Math.round(l.w) || m.wh !== Math.round(l.h))) {   // the page re-lays out to the layer's size
        m.ww = Math.round(l.w); m.wh = Math.round(l.h); clearTimeout(m.rt); m.rt = setTimeout(() => api.widgetResize(l.id, m.ww, m.wh), 250);
      }
      src = m.el; sw = src.videoWidth || src.naturalWidth || src.width; sh = src.videoHeight || src.naturalHeight || src.height;
      if (!sw || !sh) return;
      if (l.filters.chroma.on) { m.keyer = m.keyer || keyer(); src = m.keyer(src, sw, sh, l.filters.chroma); }
    }
    const c = l.crop, cx = c.l * sw, cy = c.t * sh, cw = sw * (1 - c.l - c.r), ch = sh * (1 - c.t - c.b);
    if (cw <= 1 || ch <= 1) return;
    x.save();
    x.globalAlpha = l.opacity; x.globalCompositeOperation = l.blend;
    const f = l.filters.color;
    const fl = [f.bright !== 100 && `brightness(${f.bright}%)`, f.contrast !== 100 && `contrast(${f.contrast}%)`, f.sat !== 100 && `saturate(${f.sat}%)`, f.hue && `hue-rotate(${f.hue}deg)`, f.blur && `blur(${f.blur}px)`].filter(Boolean).join(' ');
    if (l.shadow) { x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = Math.min(l.w, l.h) * 0.05; x.shadowOffsetY = Math.min(l.w, l.h) * 0.015; }
    x.translate(l.x + l.w / 2, l.y + l.h / 2); if (l.rot) x.rotate((l.rot * Math.PI) / 180); if (l.flipH) x.scale(-1, 1);
    x.translate(-l.w / 2, -l.h / 2);
    if (l.shape !== 'rect' || l.shadow) {
      if (l.shadow) { x.beginPath(); shapeAt(x, l, 0, 0); x.fillStyle = 'rgba(0,0,0,.01)'; x.fill(); x.shadowColor = 'transparent'; }
      x.beginPath(); shapeAt(x, l, 0, 0); x.clip();
    }
    if (fl) x.filter = fl;
    x.drawImage(src, cx, cy, cw, ch, 0, 0, l.w, l.h);
    x.filter = 'none';
    if (l.border.w > 0) { x.beginPath(); shapeAt(x, l, 0, 0); x.lineWidth = l.border.w * 2; x.strokeStyle = l.border.color; x.stroke(); }
    x.restore();
  }
  function shapeAt(x, l, ox, oy) {
    if (l.shape === 'circle') x.ellipse(ox + l.w / 2, oy + l.h / 2, l.w / 2, l.h / 2, 0, 0, Math.PI * 2);
    else if (l.shape === 'rounded') x.roundRect(ox, oy, l.w, l.h, Math.min(l.radius, l.w / 2, l.h / 2));
    else x.rect(ox, oy, l.w, l.h);
  }
  function shapePath(x, l) { x.beginPath(); x.save(); x.translate(l.x, l.y); shapeAt(x, l, 0, 0); x.restore(); }

  function drawScene(x, sc) { x.fillStyle = '#000'; x.fillRect(0, 0, W, H); for (const l of sc.layers) drawLayer(x, l); }
  const off = document.createElement('canvas'), offx = off.getContext('2d');
  function frame() {
    const sc = scene(); if (!sc) return;
    if (transition) {
      const t = Math.min(1, (performance.now() - transition.t0) / transition.ms);
      if (off.width !== W) { off.width = W; off.height = H; }
      drawScene(offx, transition.from);
      ctx.save(); drawScene(ctx, sc); ctx.restore();
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      ctx.save();
      if (transition.type === 'fade') { ctx.globalAlpha = 1 - e; ctx.drawImage(off, 0, 0); }
      else if (transition.type === 'slide') { ctx.drawImage(off, -W * e, 0); }
      else if (transition.type === 'zoom') { ctx.globalAlpha = 1 - e; const z = 1 + e * 0.3; ctx.translate(W / 2, H / 2); ctx.scale(z, z); ctx.drawImage(off, -W / 2, -H / 2); }
      else if (transition.type === 'wipe') { ctx.beginPath(); ctx.rect(W * e, 0, W, H); ctx.clip(); ctx.drawImage(off, 0, 0); }
      ctx.restore();
      if (t >= 1) transition = null;
    } else drawScene(ctx, sc);
    if (selected && !live.on) { const l = layer(selected); if (l && sc.layers.includes(l)) handles(l); }
  }
  function handles(l) {
    ctx.save(); ctx.strokeStyle = '#4d8ae8'; ctx.lineWidth = Math.max(2, W / 640); ctx.setLineDash([12, 8]);
    ctx.strokeRect(l.x, l.y, l.w, l.h); ctx.setLineDash([]); ctx.fillStyle = '#ffffff';
    const s = Math.max(10, W / 120);
    for (const [hx, hy] of corners(l)) ctx.fillRect(hx - s / 2, hy - s / 2, s, s);
    ctx.restore();
  }
  const corners = (l) => [[l.x, l.y], [l.x + l.w, l.y], [l.x, l.y + l.h], [l.x + l.w, l.y + l.h]];

  function setCanvasSize() {
    W = S.canvas.w; H = S.canvas.h; FPS = S.canvas.fps;
    canvas.width = W; canvas.height = H;
    clearInterval(timer); timer = setInterval(frame, 1000 / FPS);
  }

  // ---------------- mouse editing on the preview ----------------
  function bindEditing() {
    let drag = null;
    const pt = (e) => { const r = canvas.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H }; };
    canvas.addEventListener('mousedown', (e) => {
      const p = pt(e), sc = scene(), s = Math.max(14, W / 80);
      const cur = selected && layer(selected);
      if (cur && !cur.locked) {
        const ci = corners(cur).findIndex(([hx, hy]) => Math.abs(p.x - hx) < s && Math.abs(p.y - hy) < s);
        if (ci >= 0) { drag = { mode: 'resize', ci, l: cur, start: p, o: { ...cur } }; return; }
      }
      const hit = [...sc.layers].reverse().find((l) => l.visible && p.x >= l.x && p.x <= l.x + l.w && p.y >= l.y && p.y <= l.y + l.h);
      selected = hit ? hit.id : null; onChange('select');
      if (hit && !hit.locked) drag = { mode: 'move', l: hit, start: p, o: { ...hit } };
    });
    addEventListener('mousemove', (e) => {
      if (!drag) return;
      const p = pt(e), dx = p.x - drag.start.x, dy = p.y - drag.start.y, l = drag.l, o = drag.o;
      if (drag.mode === 'move') { l.x = Math.round(o.x + dx); l.y = Math.round(o.y + dy); snap(l); }
      else {
        const keep = !e.shiftKey, ar = o.w / o.h;
        let nx = o.x, ny = o.y, nw = o.w, nh = o.h;
        if (drag.ci === 1 || drag.ci === 3) nw = o.w + dx; else { nw = o.w - dx; nx = o.x + dx; }
        if (drag.ci === 2 || drag.ci === 3) nh = o.h + dy; else { nh = o.h - dy; ny = o.y + dy; }
        if (keep) { nh = nw / ar; if (drag.ci === 0 || drag.ci === 1) ny = o.y + o.h - nh; }
        if (nw > 16 && nh > 16) Object.assign(l, { x: Math.round(nx), y: Math.round(ny), w: Math.round(nw), h: Math.round(nh) });
      }
      onChange('transform');
    });
    addEventListener('mouseup', () => { if (drag) { drag = null; save(); } });
  }
  function snap(l) { const t = W / 100; if (Math.abs(l.x) < t) l.x = 0; if (Math.abs(l.y) < t) l.y = 0; if (Math.abs(l.x + l.w - W) < t) l.x = W - l.w; if (Math.abs(l.y + l.h - H) < t) l.y = H - l.h; }

  // ---------------- audio mixer ----------------
  let AC = null, master = null, monitorOut = null, monitorEl = null;
  const chans = new Map(); // id -> nodes
  function audioCtx() {
    if (AC) return AC;
    AC = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    master = AC.createGain(); const lim = AC.createDynamicsCompressor(); lim.threshold.value = -1; lim.ratio.value = 20; lim.attack.value = 0.003; lim.release.value = 0.1;
    master.connect(lim); master.lim = lim;
    master.dest = AC.createMediaStreamDestination(); lim.connect(master.dest);
    monitorOut = AC.createMediaStreamDestination();
    monitorEl = new Audio(); monitorEl.srcObject = monitorOut.stream; monitorEl.play().catch(() => {});
    if (S.monitorDevice && monitorEl.setSinkId) monitorEl.setSinkId(S.monitorDevice).catch(() => {});
    return AC;
  }
  async function openChannel(a) {
    audioCtx();
    closeChannel(a.id);
    let st;
    try {
      if (a.kind === 'desktop') { const ds = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }); ds.getVideoTracks().forEach((t) => t.stop()); st = new MediaStream(ds.getAudioTracks()); }
      else st = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: a.deviceId ? { exact: a.deviceId } : undefined, noiseSuppression: !!a.filters.noise, echoCancellation: !!a.filters.echo, autoGainControl: false, channelCount: 2 } });
    } catch (e) { a.error = e.message; return; }
    const n = { st, src: AC.createMediaStreamSource(st) };
    n.gainIn = AC.createGain(); n.low = AC.createBiquadFilter(); n.mid = AC.createBiquadFilter(); n.high = AC.createBiquadFilter();
    n.low.type = 'lowshelf'; n.low.frequency.value = 200; n.mid.type = 'peaking'; n.mid.frequency.value = 1500; n.mid.Q.value = 0.8; n.high.type = 'highshelf'; n.high.frequency.value = 5000;
    n.comp = AC.createDynamicsCompressor(); n.gate = AC.createGain(); n.delay = AC.createDelay(2); n.vol = AC.createGain(); n.mon = AC.createGain();
    n.an = AC.createAnalyser(); n.an.fftSize = 1024; n.gateAn = AC.createAnalyser(); n.gateAn.fftSize = 512;
    n.src.connect(n.gainIn); n.gainIn.connect(n.gateAn); n.gainIn.connect(n.low); n.low.connect(n.mid); n.mid.connect(n.high);
    n.high.connect(n.comp); n.comp.connect(n.gate); n.gate.connect(n.delay); n.delay.connect(n.vol); n.vol.connect(n.an);
    n.vol.connect(master); n.vol.connect(n.mon); n.mon.connect(monitorOut);
    chans.set(a.id, n); applyChannel(a);
  }
  function applyChannel(a) {
    const n = chans.get(a.id); if (!n) return;
    const f = a.filters;
    n.gainIn.gain.value = Math.pow(10, (f.gain || 0) / 20);
    n.low.gain.value = f.eq.low; n.mid.gain.value = f.eq.mid; n.high.gain.value = f.eq.high;
    if (f.comp) { n.comp.threshold.value = -24; n.comp.ratio.value = 4; n.comp.knee.value = 10; n.comp.attack.value = 0.005; n.comp.release.value = 0.2; } else { n.comp.threshold.value = 0; n.comp.ratio.value = 1; }
    n.delay.delayTime.value = (f.delay || 0) / 1000;
    n.vol.gain.value = a.muted ? 0 : a.vol;
    n.mon.gain.value = a.monitor ? 1 : 0;
  }
  function closeChannel(id) { const n = chans.get(id); if (!n) return; n.st.getTracks().forEach((t) => t.stop()); try { n.src.disconnect(); n.vol.disconnect(); } catch (_) {} chans.delete(id); }
  // noise gate + meters (cheap, 30x per second)
  const buf = new Float32Array(1024);
  function levels() {
    const out = {};
    for (const a of D.audio) {
      const n = chans.get(a.id); if (!n) continue;
      n.gateAn.getFloatTimeDomainData(buf.subarray(0, 512)); let pk = 0; for (let i = 0; i < 512; i++) pk = Math.max(pk, Math.abs(buf[i]));
      const db = 20 * Math.log10(pk + 1e-9);
      const open = !a.filters.gate || db > (a.filters.gateDb ?? -45);
      n.gate.gain.setTargetAtTime(open ? 1 : 0, AC.currentTime, open ? 0.005 : 0.12);
      n.an.getFloatTimeDomainData(buf); let p2 = 0; for (let i = 0; i < 1024; i++) p2 = Math.max(p2, Math.abs(buf[i]));
      out[a.id] = Math.max(0, Math.min(1, (20 * Math.log10(p2 + 1e-9) + 60) / 60));
    }
    return out;
  }
  function setMonitorDevice(id) { if (monitorEl && monitorEl.setSinkId) monitorEl.setSinkId(id || '').catch(() => {}); }

  // ---------------- going live ----------------
  const live = { on: false, rec: null, started: 0 };
  async function goLive(cfg) {
    if (live.on) return { error: 'Already live' };
    audioCtx();
    const plan = await api.streamStart(cfg);
    if (plan.error) return plan;
    const vs = canvas.captureStream(FPS);
    const st = new MediaStream([...vs.getVideoTracks(), ...master.dest.stream.getAudioTracks()]);
    // high-quality intermediate stream; FFmpeg makes the final encode for each platform
    const types = ['video/x-matroska;codecs=avc1,opus', 'video/webm;codecs=h264,opus', 'video/webm;codecs=vp9,opus'];
    const mime = types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const kbps = Math.min(150000, Math.max(20000, (W * H * FPS) / 25000)) * 1000;
    live.rec = new MediaRecorder(st, { mimeType: mime, videoBitsPerSecond: kbps, audioBitsPerSecond: 320000 });
    live.rec.ondataavailable = async (e) => { if (e.data.size) api.streamChunk(await e.data.arrayBuffer()); };
    live.rec.start(100);
    live.on = true; live.started = Date.now(); selected = null;
    return plan;
  }
  function endLive() { if (live.rec && live.rec.state !== 'inactive') live.rec.stop(); live.rec = null; live.on = false; setTimeout(() => api.streamStop(), 400); }

  // ---------------- public ----------------
  return {
    async init(el, settings, changed) {
      canvas = el; ctx = canvas.getContext('2d', { alpha: false, desynchronized: true }); S = settings.live; onChange = changed || onChange;
      projectId = (await api.projectList()).active;
      D = (await api.studioGet()) || defaultDoc();
      if (!D.scenes || !D.scenes.length) D = defaultDoc();
      setCanvasSize(); bindEditing(); ensureAudio();
      save();
    },
    // switch to another live project: close every source, load its layout + settings, reopen
    async load(id, doc, settings) {
      for (const k of [...media.keys()]) closeMedia(k); for (const k of [...chans.keys()]) closeChannel(k);
      projectId = id; S = settings.live; selected = null; transition = null;
      D = doc && doc.scenes && doc.scenes.length ? doc : defaultDoc();
      if (!D.scenes.some((x) => x.id === D.current)) D.current = D.scenes[0].id;
      ensureAudio(); setCanvasSize(); setMonitorDevice(S.monitorDevice);
      for (const a of D.audio) await openChannel(a);
      save();
    },
    flush, get projectId() { return projectId; },
    async startAudio() { for (const a of D.audio) await openChannel(a); },
    stopAll() { clearInterval(timer); for (const id of [...media.keys()]) closeMedia(id); for (const id of [...chans.keys()]) closeChannel(id); },
    resume() { setCanvasSize(); },
    applySettings(settings) { S = settings.live; if (canvas.width !== S.canvas.w || canvas.height !== S.canvas.h || FPS !== S.canvas.fps) setCanvasSize(); setMonitorDevice(S.monitorDevice); },
    get doc() { return D; }, save, scene, layer,
    get size() { return { W, H, FPS }; },
    get selected() { return selected; }, set selected(v) { selected = v; },
    // scenes
    addScene(name) { const s = { id: uid(), name, layers: [] }; D.scenes.push(s); save(); return s; },
    renameScene(id, name) { const s = scene(id); if (s) { s.name = name; save(); } },
    removeScene(id) { if (D.scenes.length < 2) return; const s = scene(id); s.layers.forEach((l) => closeMedia(l.id)); D.scenes = D.scenes.filter((x) => x.id !== id); if (D.current === id) D.current = D.scenes[0].id; save(); },
    duplicateScene(id) { const s = scene(id); const c = JSON.parse(JSON.stringify(s)); c.id = uid(); c.name = s.name + ' copy'; c.layers.forEach((l) => (l.id = uid())); D.scenes.push(c); save(); return c; },
    switchScene(id) { if (id === D.current) return; const from = scene(); D.current = id; selected = null; const type = S.transition || 'fade'; if (type !== 'cut') transition = { from, type, ms: S.transitionMs || 400, t0: performance.now() }; save(); },
    // layers
    addLayer(type, extra) { const l = newLayer(type, extra); scene().layers.push(l); selected = l.id; save(); if (type !== 'text' && type !== 'color') openMedia(l); return l; },
    removeLayer(id) { for (const s of D.scenes) s.layers = s.layers.filter((l) => l.id !== id); closeMedia(id); if (selected === id) selected = null; save(); },
    moveLayer(id, dir) { const ls = scene().layers, i = ls.findIndex((l) => l.id === id), j = i + dir; if (i < 0 || j < 0 || j >= ls.length) return; [ls[i], ls[j]] = [ls[j], ls[i]]; save(); },
    fit(id, how) {
      const l = layer(id), m = media.get(id); let sw = l.w, sh = l.h;
      if (m && m.el) { sw = m.el.videoWidth || m.el.naturalWidth || m.el.width || sw; sh = m.el.videoHeight || m.el.naturalHeight || m.el.height || sh; }
      if (how === 'stretch') Object.assign(l, { x: 0, y: 0, w: W, h: H });
      else { const k = how === 'fill' ? Math.max(W / sw, H / sh) : Math.min(W / sw, H / sh); l.w = Math.round(sw * k); l.h = Math.round(sh * k); l.x = Math.round((W - l.w) / 2); l.y = Math.round((H - l.h) / 2); }
      save();
    },
    reopen(id) { closeMedia(id); const l = layer(id); if (l) openMedia(l); },
    widgetUpdate(id, o) { const l = layer(id); if (l) { Object.assign(l.src, o); save(); api.widgetUpdate(id, o); } },
    widgetError(id) { const m = media.get(id); return m && m.error; },
    // audio
    addAudio(kind, deviceId, name) { const a = { id: uid(), kind, deviceId, name, vol: 1, muted: false, monitor: false, filters: { gain: 0, noise: kind === 'mic', echo: false, gate: false, gateDb: -45, comp: kind === 'mic', eq: { low: 0, mid: 0, high: 0 }, delay: 0 } }; D.audio.push(a); save(); openChannel(a); return a; },
    removeAudio(id) { closeChannel(id); D.audio = D.audio.filter((a) => a.id !== id); save(); },
    updateAudio(a, reopen) { if (reopen) openChannel(a); else applyChannel(a); save(); },
    levels, setMonitorDevice,
    // live
    goLive, endLive, live,
  };
})();
