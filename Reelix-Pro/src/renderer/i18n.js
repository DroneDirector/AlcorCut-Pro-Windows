/* Reelix Pro - interface languages (English, Danish, German, Spanish, French).
 * Translates the page's text in place (text nodes + title/placeholder/aria-label), including text added later,
 * so every window only needs this script. The English original is kept, so switching language is instant.
 * Also usable from the main process: require('./renderer/i18n').translator(lang). */
'use strict';
(function (root) {
  const LANGS = ['en', 'da', 'de', 'es', 'fr'];
  function resolve(lang) {
    if (lang && lang !== 'auto' && LANGS.includes(lang)) return lang;
    const sys = String((typeof navigator !== 'undefined' && navigator.language) || lang || 'en').slice(0, 2).toLowerCase();
    return LANGS.includes(sys) ? sys : 'en';
  }
  // exact lookup first, then "{0}" patterns (e.g. "Marker {0} at {1}:{2}")
  function makeT(dict) {
    if (!dict) return (s) => s;
    const pats = Object.keys(dict).filter((k) => /\{\d\}/.test(k)).map((k) => {
      const re = new RegExp('^' + k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\?\{(\d)\\?\}/g, '(.+?)') + '$');
      const order = [...k.matchAll(/\{(\d)\}/g)].map((m) => +m[1]);
      return { re, order, out: dict[k] };
    });
    return (s) => {
      if (s == null) return s;
      const str = String(s), key = str.trim(); if (!key) return str;
      let tr = dict[key];
      if (tr == null) {
        for (const p of pats) {
          const m = key.match(p.re); if (!m) continue;
          const vals = {}; p.order.forEach((n, i) => (vals[n] = m[i + 1]));
          tr = p.out.replace(/\{(\d)\}/g, (_, n) => (vals[n] != null ? vals[n] : ''));
          break;
        }
      }
      if (tr == null) return str;
      return str.replace(key, tr);   // keep surrounding spaces
    };
  }

  // ---------------- main process ----------------
  if (typeof window === 'undefined') {
    module.exports = {
      resolve,
      translator(lang, sysLocale) {
        const l = lang && lang !== 'auto' ? lang : resolve((sysLocale || 'en').slice(0, 2));
        if (l === 'en' || !LANGS.includes(l)) return (s) => s;
        try { return makeT(require('./i18n/' + l + '.js')); } catch (_) { return (s) => s; }
      },
    };
    return;
  }

  // ---------------- renderer ----------------
  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'PRE', 'CODE', 'INPUT', 'NOSCRIPT']);
  const ATTRS = ['title', 'placeholder', 'aria-label'];
  let lang = 'en', T = (s) => s, busy = false;
  const orig = new WeakMap();    // text node -> { en, tr }
  const origAttr = new WeakMap(); // element -> { attr: { en, tr } }

  function skipped(node) {
    for (let e = node.nodeType === 1 ? node : node.parentElement; e; e = e.parentElement) {
      if (SKIP.has(e.tagName) || (e.hasAttribute && e.hasAttribute('data-noi18n')) || e.isContentEditable) return true;
    }
    return false;
  }
  function doText(n) {
    if (skipped(n)) return;
    let o = orig.get(n);
    if (!o || (n.nodeValue !== o.tr && n.nodeValue !== o.en)) { o = { en: n.nodeValue, tr: null }; orig.set(n, o); }   // new English text
    const out = lang === 'en' ? o.en : T(o.en);
    o.tr = out; if (n.nodeValue !== out) n.nodeValue = out;
  }
  function doAttrs(el) {
    if (skipped(el)) return;
    let m = origAttr.get(el); if (!m) { m = {}; origAttr.set(el, m); }
    for (const a of ATTRS) {
      if (!el.hasAttribute(a)) continue;
      const v = el.getAttribute(a); let o = m[a];
      if (!o || (v !== o.tr && v !== o.en)) { o = m[a] = { en: v, tr: null }; }
      const out = lang === 'en' ? o.en : T(o.en); o.tr = out; if (v !== out) el.setAttribute(a, out);
    }
  }
  function walk(rootNode) {
    if (!rootNode) return;
    if (rootNode.nodeType === 3) return doText(rootNode);
    if (rootNode.nodeType !== 1 && rootNode.nodeType !== 9 && rootNode.nodeType !== 11) return;
    if (rootNode.nodeType === 1) doAttrs(rootNode);
    const tw = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) { if (n.nodeType === 3) { if (/\S/.test(n.nodeValue)) doText(n); } else doAttrs(n); }
  }
  function apply() { busy = true; try { walk(document.body); if (document.title) document.title = lang === 'en' ? document.title : T(document.title); } finally { busy = false; } }

  const mo = new MutationObserver((list) => {
    if (busy) return; busy = true;
    try {
      for (const m of list) {
        if (m.type === 'characterData') { if (/\S/.test(m.target.nodeValue)) doText(m.target); }
        else if (m.type === 'attributes') doAttrs(m.target);
        else m.addedNodes.forEach(walk);
      }
    } finally { busy = false; }
  });

  function load(l, cb) {
    if (l === 'en' || (window.RX_I18N && window.RX_I18N[l])) return cb();
    const s = document.createElement('script'); s.src = (document.currentScript && document.currentScript.src ? '' : '') + 'i18n/' + l + '.js';
    s.onload = cb; s.onerror = cb; document.head.appendChild(s);
  }
  function setLang(pref) {
    try { localStorage.setItem('rx-lang', pref || 'auto'); } catch (_) {}
    const l = resolve(pref);
    load(l, () => {
      lang = l; T = l === 'en' ? (s) => s : makeT((window.RX_I18N || {})[l]);
      document.documentElement.lang = l;
      apply();
    });
  }
  window.i18n = { setLang, t: (s) => T(s), get lang() { return lang; } };

  function start() {
    mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    let pref = 'auto'; try { pref = localStorage.getItem('rx-lang') || 'auto'; } catch (_) {}
    setLang(pref);
    // language picker in Settings
    document.addEventListener('change', (e) => { if (e.target && e.target.id === 'langSel') setLang(e.target.value); });
    // other windows follow the main window when the language changes
    addEventListener('storage', (e) => { if (e.key === 'rx-lang') setLang(e.newValue); });
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})(typeof window !== 'undefined' ? window : globalThis);
