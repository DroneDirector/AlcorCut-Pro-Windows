/* Reelix Pro — on-device face finding (MediaPipe Face Detection, Apache 2.0). Nothing leaves the PC.
 * Used to blur faces in screenshots and videos, and to keep your face framed in the Live camera. */
'use strict';
(function () {
  const F = { inst: null, loading: null, busy: Promise.resolve(), last: null };
  function load() {
    if (F.inst) return Promise.resolve(F.inst);
    if (F.loading) return F.loading;
    F.loading = new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'vendor/face/face_detection.js'; sc.onload = res; sc.onerror = rej; document.head.append(sc); })
      .then(async () => {
        const fd = new window.FaceDetection({ locateFile: (f) => 'reelix-asset://face/' + f });
        fd.setOptions({ model: 'full', minDetectionConfidence: 0.5 });
        fd.onResults((r) => { F.last = (r.detections || []).map((d) => { const b = d.boundingBox; return { x: b.xCenter - b.width / 2, y: b.yCenter - b.height / 2, w: b.width, h: b.height }; }); });
        await fd.initialize(); F.inst = fd; return fd;
      });
    F.loading.catch(() => { F.loading = null; });
    return F.loading;
  }
  /** faces in an image, video frame or canvas, as boxes from 0 to 1 */
  function detect(src) {
    const job = F.busy.then(async () => { const fd = await load(); F.last = []; await fd.send({ image: src }); return F.last || []; });
    F.busy = job.catch(() => {});
    return job;
  }
  const grow = (b, k) => ({ x: b.x - (b.w * (k - 1)) / 2, y: b.y - (b.h * (k - 1)) / 2 - b.h * 0.12, w: b.w * k, h: b.h * (k + 0.15) });

  /** blurs every face in a picture and returns it as a PNG data URL (null when no faces) */
  async function blurImage(url) {
    const img = new Image(); img.src = url; await img.decode();
    const boxes = await detect(img); if (!boxes.length) return null;
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    for (const b0 of boxes) {
      const b = grow(b0, 1.35), X = Math.max(0, b.x * c.width), Y = Math.max(0, b.y * c.height), W = Math.min(c.width - X, b.w * c.width), H = Math.min(c.height - Y, b.h * c.height);
      x.save(); x.beginPath(); x.ellipse(X + W / 2, Y + H / 2, W / 2, H / 2, 0, 0, Math.PI * 2); x.clip();
      x.filter = `blur(${Math.max(8, Math.round(Math.max(W, H) / 7))}px)`; x.drawImage(img, 0, 0); x.restore();
    }
    return c.toDataURL('image/png');
  }
  /** finds faces through a video (2 times a second) and returns time ranges with boxes for the video blur */
  async function scanVideo(url, onP) {
    const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = url;
    await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error('This video could not be opened.')); });
    const dur = v.duration || 0, step = 0.5, out = [];
    const c = document.createElement('canvas'); c.width = Math.min(960, v.videoWidth); c.height = Math.round(c.width * v.videoHeight / v.videoWidth); const x = c.getContext('2d');
    for (let t = 0; t < dur; t += step) {
      v.currentTime = t; await new Promise((r) => { v.onseeked = r; });
      x.drawImage(v, 0, 0, c.width, c.height);
      const boxes = await detect(c); for (const b of boxes) out.push({ t, ...grow(b, 1.35) });
      if (onP) onP(t / dur);
    }
    // join the same face over following moments into one moving-free box (union) per stretch
    const segs = [];
    for (const d of out) {
      const s = segs.find((g) => d.t - g.b <= step * 1.5 && Math.abs(g.x + g.w / 2 - (d.x + d.w / 2)) < Math.max(g.w, d.w) * 0.6 && Math.abs(g.y + g.h / 2 - (d.y + d.h / 2)) < Math.max(g.h, d.h) * 0.6);
      if (s) { const x2 = Math.max(s.x + s.w, d.x + d.w), y2 = Math.max(s.y + s.h, d.y + d.h); s.x = Math.min(s.x, d.x); s.y = Math.min(s.y, d.y); s.w = x2 - s.x; s.h = y2 - s.y; s.b = d.t; }
      else segs.push({ a: d.t, b: d.t, x: d.x, y: d.y, w: d.w, h: d.h });
    }
    v.removeAttribute('src'); v.load();
    return segs.map((s) => ({ a: Math.max(0, s.a - step / 2), b: s.b + step / 2, x: Math.max(0, s.x), y: Math.max(0, s.y), w: Math.min(1 - Math.max(0, s.x), s.w), h: Math.min(1 - Math.max(0, s.y), s.h) }));
  }
  window.ReelixFaces = { detect, blurImage, scanVideo };
})();
