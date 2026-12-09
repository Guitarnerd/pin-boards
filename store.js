// Shared storage layer. Uses chrome.storage.local inside the extension and
// localStorage everywhere else (the phone web app, and previews).
//
// Every board and pin carries `updated` (ms). Deletions are kept as tombstones in
// `deleted` ({id: ms}) so they can be merged with other devices by Sync.
const Store = (() => {
  const area = (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) ? chrome.storage.local : null;
  const LS_KEY = 'pinboards';
  const localListeners = [];

  function lsRead() {
    try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { return {}; }
  }

  async function getKeys(keys) {
    if (area) return area.get(keys);
    const all = lsRead();
    const out = {};
    for (const k of keys) if (k in all) out[k] = all[k];
    return out;
  }

  async function setKeys(obj) {
    if (area) return area.set(obj);
    localStorage.setItem(LS_KEY, JSON.stringify({ ...lsRead(), ...obj }));
    localListeners.forEach(cb => cb(Object.keys(obj)));
  }

  async function getKey(k) { return (await getKeys([k]))[k]; }
  async function setKey(k, v) { return setKeys({ [k]: v }); }

  async function get() {
    const r = await getKeys(['boards', 'pins', 'deleted']);
    return { boards: r.boards || [], pins: r.pins || [], deleted: r.deleted || {} };
  }

  async function set(data) {
    await setKeys({ boards: data.boards, pins: data.pins, deleted: data.deleted || {} });
  }

  async function update(fn) {
    const d = await get();
    const result = await fn(d);
    await set(d);
    return result;
  }

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const stamp = x => x.updated || x.added || x.created || 0;

  function sortBoards(boards) {
    return [...boards].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }

  async function addBoard(name) {
    const now = Date.now();
    const b = { id: uid(), name: name.trim() || 'Untitled', created: now, updated: now };
    await update(d => { d.boards.push(b); });
    return b;
  }

  // Adds image URLs to a board, skipping ones already on it. Returns how many were added.
  async function addPins(boardId, urls, { sourceUrl = '', note = '' } = {}) {
    return update(d => {
      const have = new Set(d.pins.filter(p => p.boardId === boardId).map(p => p.url));
      let added = 0;
      const now = Date.now();
      urls.forEach((url, i) => {
        if (!url || have.has(url)) return;
        have.add(url);
        // Small offset keeps a pasted batch in the order it was pasted (newest first).
        d.pins.push({ id: uid(), boardId, url, sourceUrl, note, added: now - i, updated: now });
        added++;
      });
      return added;
    });
  }

  // Changes fields on one pin or board and marks it as edited.
  async function edit(kind, id, changes) {
    await update(d => {
      const x = d[kind].find(i => i.id === id);
      if (x) Object.assign(x, changes, { updated: Date.now() });
    });
  }

  async function removePin(id) {
    let removed = null;
    await update(d => {
      const i = d.pins.findIndex(p => p.id === id);
      if (i >= 0) { removed = d.pins.splice(i, 1)[0]; d.deleted[id] = Date.now(); }
    });
    return removed;
  }

  async function restorePin(pin) {
    await update(d => {
      delete d.deleted[pin.id];
      d.pins.push({ ...pin, updated: Date.now() });
    });
  }

  async function removeBoard(id) {
    await update(d => {
      const now = Date.now();
      d.boards = d.boards.filter(b => b.id !== id);
      d.deleted[id] = now;
      d.pins = d.pins.filter(p => {
        if (p.boardId !== id) return true;
        d.deleted[p.id] = now;
        return false;
      });
    });
  }

  async function getLast() { return (await getKey('lastBoardId')) || null; }
  async function setLast(id) { await setKey('lastBoardId', id); }

  async function takePending() {
    if (!area) return null;
    return (await getKey('pendingPin')) || null;
  }
  async function clearPending() {
    if (area) await area.remove('pendingPin');
  }

  // cb(changedKeys)
  function onChange(cb) {
    if (area) {
      chrome.storage.onChanged.addListener((changes, where) => { if (where === 'local') cb(Object.keys(changes)); });
    } else if (typeof window !== 'undefined') {
      window.addEventListener('storage', e => { if (e.key === LS_KEY) cb(['boards', 'pins', 'deleted', 'syncStatus', 'syncConfig']); });
      localListeners.push(cb);
    }
  }
  const dataChanged = keys => keys.some(k => k === 'boards' || k === 'pins' || k === 'deleted');

  // Image-search viewer and redirect links hide the real image inside a query
  // parameter (Google's imgres?imgurl=…, Bing's mediaurl=…, DuckDuckGo's iu=…).
  // Returns { image, source }: the real image URL and, if known, its page.
  const IMAGE_PARAMS = ['imgurl', 'mediaurl', 'img_url', 'iu', 'iai', 'image_url', 'imageurl', 'image'];
  const SOURCE_PARAMS = ['imgrefurl', 'purl', 'refurl', 'source', 'ref'];
  const REDIRECT_PARAMS = ['q', 'url', 'u', 'uddg', 'target'];
  function unwrapLink(url, depth = 0) {
    let u;
    try { u = new URL(url); } catch { return { image: url, source: '' }; }
    const p = u.searchParams;
    const isUrl = v => /^https?:\/\//i.test(v || '');
    const image = IMAGE_PARAMS.map(k => p.get(k)).find(isUrl);
    if (image) {
      return { image: unwrapLink(image, depth + 1).image, source: SOURCE_PARAMS.map(k => p.get(k)).find(isUrl) || '' };
    }
    // Plain redirect wrappers (google.com/url?q=…, l.facebook.com/l.php?u=…).
    const isRedirect = /^\/(url|l\.php|link|redirect|out)\b/i.test(u.pathname) || /^l\./i.test(u.hostname) || /duckduckgo\.com$/i.test(u.hostname);
    const target = isRedirect && REDIRECT_PARAMS.map(k => p.get(k)).find(isUrl);
    if (target && depth < 3) return unwrapLink(target, depth + 1);
    return { image: url, source: '' };
  }

  // Pulls every http(s) or data:image URL out of a blob of pasted text.
  function parseUrls(text) {
    return (text || '')
      .split(/[\s,]+/)
      .map(s => s.trim().replace(/^["'<(]+|[>"')]+$/g, ''))
      .filter(s => /^https?:\/\/\S+$/i.test(s) || /^data:image\//i.test(s))
      .map(s => /^data:/i.test(s) ? s : unwrapLink(s).image);
  }

  return {
    get, set, update, getKey, setKey, uid, stamp, sortBoards, addBoard, addPins, edit,
    removePin, restorePin, removeBoard, getLast, setLast, takePending, clearPending,
    onChange, dataChanged, parseUrls, unwrapLink, isExtension: !!area,
  };
})();
