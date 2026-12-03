/* Reelix Pro — Gallery library: favourites, albums with sub-albums, search, sorting, multi-select move/copy/delete.
 * Albums are collections: the files stay where they are on disk, so one capture can be in several albums. */
'use strict';
window.ReelixLibrary = (function () {
  let L = { favorites: {}, albums: [] };       // albums: [{ id, name, parent, files: [] }]
  let view = 'all', sel = new Set(), lastClicked = null;
  const uid = () => Math.random().toString(36).slice(2, 10);
  const save = () => window.reelix.librarySave(L);
  async function load() { L = await window.reelix.libraryGet(); L.favorites = L.favorites || {}; L.albums = L.albums || []; }

  const children = (pid) => L.albums.filter((a) => (a.parent || null) === (pid || null)).sort((a, b) => a.name.localeCompare(b.name));
  const album = (id) => L.albums.find((a) => a.id === id);
  const descendants = (id) => { const out = [id]; for (const c of children(id)) out.push(...descendants(c.id)); return out; };
  const pathOf = (id) => { const p = []; let a = album(id); while (a) { p.unshift(a.name); a = album(a.parent); } return p.join(' › '); };
  const isFav = (f) => !!L.favorites[f];

  function toggleFav(files, on) { for (const f of files) { if (on ?? !isFav(f)) L.favorites[f] = 1; else delete L.favorites[f]; } save(); }
  function addTo(id, files) { const a = album(id); if (!a) return; const set = new Set(a.files); files.forEach((f) => set.add(f)); a.files = [...set]; save(); }
  function removeFrom(id, files) { const a = album(id); if (!a) return; const rm = new Set(files); a.files = a.files.filter((f) => !rm.has(f)); save(); }
  function create(name, parent) { const a = { id: uid(), name, parent: parent || null, files: [] }; L.albums.push(a); save(); return a; }
  function rename(id, name) { const a = album(id); if (a) { a.name = name; save(); } }
  function removeAlbum(id) { const ids = new Set(descendants(id)); L.albums = L.albums.filter((a) => !ids.has(a.id)); if (ids.has(view)) view = 'all'; save(); }
  /** keep favourites/albums pointing at the right file after rename, drop deleted files */
  function fileRenamed(from, to) { if (L.favorites[from]) { delete L.favorites[from]; L.favorites[to] = 1; } for (const a of L.albums) a.files = a.files.map((f) => (f === from ? to : f)); save(); }
  function filesGone(list) { const gone = new Set(list); for (const f of gone) delete L.favorites[f]; for (const a of L.albums) a.files = a.files.filter((f) => !gone.has(f)); save(); }

  // ---- searching & sorting ----
  function dateWords(ms) {
    const d = new Date(ms), p = (n) => String(n).padStart(2, '0');
    return [`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`, `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`,
      d.toLocaleDateString(undefined, { month: 'long' }), d.toLocaleDateString('en', { month: 'long' }), String(d.getFullYear())].join(' ').toLowerCase();
  }
  function filter(items, { type, query, sort }) {
    let list = items;
    if (view === 'fav') list = list.filter((f) => isFav(f.file));
    else if (view !== 'all') { const ids = new Set(descendants(view)); const files = new Set(L.albums.filter((a) => ids.has(a.id)).flatMap((a) => a.files)); list = list.filter((f) => files.has(f.file)); }
    if (type && type !== 'all') list = list.filter((f) => f.type === type);
    const q = (query || '').trim().toLowerCase();
    if (q) {
      const words = q.split(/\s+/);
      list = list.filter((f) => { const hay = `${f.name} ${dateWords(f.mtime)} ${f.app || ''} ${f.process || ''} ${f.text || ''} ${f.ext}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
    }
    const by = {
      new: (a, b) => b.mtime - a.mtime, old: (a, b) => a.mtime - b.mtime,
      az: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }), za: (a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }),
      big: (a, b) => b.size - a.size, small: (a, b) => a.size - b.size,
      type: (a, b) => (a.type === b.type ? b.mtime - a.mtime : a.type === 'video' ? -1 : 1),
      app: (a, b) => (a.app || '~').localeCompare(b.app || '~') || b.mtime - a.mtime,
    }[sort || 'new'];
    return [...list].sort(by);
  }

  return {
    load, filter, isFav, toggleFav, addTo, removeFrom, create, rename, removeAlbum, children, album, pathOf, fileRenamed, filesGone,
    get view() { return view; }, set view(v) { view = v; sel.clear(); },
    sel, get lastClicked() { return lastClicked; }, set lastClicked(v) { lastClicked = v; },
    get albums() { return L.albums; },
  };
})();
