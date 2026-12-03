/* Reelix Pro — colour looks. Every look keeps the same glass style; only hue/saturation/brightness change.
 * Text and button labels are checked for contrast and switched (white / near-black) so they stay readable. */
'use strict';
(function () {
  const LOOKS = [
    { id: 'deep-blue', name: 'Deep Blue', h: 219, sf: 1, lf: 1 },
    { id: 'sapphire', name: 'Sapphire', h: 232, sf: 0.95, lf: 1 },
    { id: 'midnight', name: 'Midnight', h: 224, sf: 0.55, lf: 0.72 },
    { id: 'ocean', name: 'Ocean Teal', h: 188, sf: 0.95, lf: 0.82 },
    { id: 'emerald', name: 'Emerald', h: 152, sf: 0.85, lf: 0.74 },
    { id: 'amethyst', name: 'Amethyst', h: 268, sf: 0.85, lf: 1 },
    { id: 'rose', name: 'Rose', h: 328, sf: 0.8, lf: 0.9 },
    { id: 'crimson', name: 'Crimson', h: 352, sf: 0.85, lf: 0.88 },
    { id: 'amber', name: 'Amber', h: 32, sf: 0.95, lf: 0.72 },
    { id: 'graphite', name: 'Graphite', h: 219, sf: 0.1, lf: 1 },
  ];
  // accent as used by the stylesheet: hsl(h, 74% * sf, 48% * lf)
  function hsl2rgb(h, s, l) {
    s /= 100; l /= 100; const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
  }
  function lum([r, g, b]) { const c = [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  function apply(id) {
    const L = LOOKS.find((l) => l.id === id) || LOOKS[0];
    const st = document.documentElement.style;
    // Keep the accent dark enough for white labels; if it can't be, labels go dark instead.
    let lf = L.lf, acc = hsl2rgb(L.h, 74 * L.sf, 48 * lf);
    while (contrast(acc, [255, 255, 255]) < 3.2 && lf > 0.55) { lf -= 0.04; acc = hsl2rgb(L.h, 74 * L.sf, 48 * lf); }
    const onAccent = contrast(acc, [255, 255, 255]) >= 3.2 ? '#ffffff' : '#0b1220';
    st.setProperty('--h', L.h); st.setProperty('--sf', L.sf); st.setProperty('--lf', lf);
    st.setProperty('--on-accent', onAccent);
    st.setProperty('--a', `rgb(${acc.join(',')})`);
    st.setProperty('--accent-rgb', acc.join(','));
    try { localStorage.setItem('reelix-look', L.id); } catch (_) {}
    return L;
  }
  let saved = 'deep-blue'; try { saved = localStorage.getItem('reelix-look') || saved; } catch (_) {}
  apply(saved);
  window.ReelixLook = { LOOKS, apply, swatch: (l) => `rgb(${hsl2rgb(l.h, 74 * l.sf, 48 * l.lf).join(',')})`, swatch2: (l) => `rgb(${hsl2rgb(l.h, 70 * l.sf, 18 * l.lf).join(',')})` };
})();
