const $ = s => document.querySelector(s);
const PIN_MIME = 'application/x-pinboards-pin';

let data = { boards: [], pins: [], deleted: {} };
let current = 'all';       // 'all' or a board id
let visible = [];          // pins currently shown, in order (for the lightbox)
let lbIndex = -1;
let pending = null;        // image waiting for a new board (from the right-click menu)

const boardById = id => data.boards.find(b => b.id === id);
const pinsIn = id => data.pins.filter(p => id === 'all' || p.boardId === id);
const newestFirst = (a, b) => b.added - a.added;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e) e[k] = v;
    else e.setAttribute(k, v);
  }
  for (const kid of kids) if (kid != null) e.append(kid);
  return e;
}

// Shows a pin's image. Images stored in the sync repo are fetched with the token first.
function showImage(img, url) {
  if (!Sync.isRepoUrl(url)) { img.src = url; return; }
  Sync.imageSrc(url).then(src => { img.src = src; }, () => img.dispatchEvent(new Event('error')));
}

/* ---------- Routing ---------- */
function readHash() {
  const h = location.hash;
  current = h.startsWith('#b/') ? h.slice(3) : 'all';
}
function go(id) {
  location.hash = id === 'all' ? '#all' : '#b/' + id;
}

/* ---------- Rendering ---------- */
async function refresh() {
  data = await Store.get();
  render();
}

function render() {
  if (current !== 'all' && !boardById(current)) current = 'all';
  renderSidebar();
  renderMain();
}

function renderSidebar() {
  const nav = $('#boardList');
  nav.innerHTML = '';
  const item = (id, name, pins) => {
    const cover = [...pins].sort(newestFirst)[0];
    const thumb = el('span', { class: 'navThumb' });
    if (cover) {
      const set = src => { thumb.style.backgroundImage = `url("${src.replace(/"/g, '%22')}")`; };
      if (Sync.isRepoUrl(cover.url)) Sync.imageSrc(cover.url).then(set, () => {});
      else set(cover.url);
    } else thumb.textContent = id === 'all' ? '★' : '▢';
    const a = el('a', { class: 'navItem' + (id === current ? ' active' : ''), href: id === 'all' ? '#all' : '#b/' + id },
      thumb, el('span', { class: 'navName', textContent: name }), el('span', { class: 'navCount', textContent: pins.length }));

    if (id !== 'all') {
      // Click while an image is pending → pin it here.
      a.addEventListener('click', async e => {
        if (!pending) return;
        e.preventDefault();
        await placePending(id);
      });
      // Drag pins onto a board to move them.
      a.addEventListener('dragover', e => {
        if (e.dataTransfer.types.includes(PIN_MIME)) { e.preventDefault(); a.classList.add('dragOver'); }
      });
      a.addEventListener('dragleave', () => a.classList.remove('dragOver'));
      a.addEventListener('drop', async e => {
        const pinId = e.dataTransfer.getData(PIN_MIME);
        a.classList.remove('dragOver');
        if (!pinId) return;
        e.preventDefault(); e.stopPropagation();
        await movePin(pinId, id);
      });
    }
    return a;
  };
  nav.append(item('all', 'All pins', data.pins));
  for (const b of Store.sortBoards(data.boards)) nav.append(item(b.id, b.name, pinsIn(b.id)));
  const active = nav.querySelector('.active');
  if (active && matchMedia('(max-width: 700px)').matches) active.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}

function renderMain() {
  const isAll = current === 'all';
  const board = boardById(current);
  document.title = (isAll ? 'All pins' : board.name) + ' · Pin Boards';
  $('#title').textContent = isAll ? 'All pins' : board.name;
  $('#renameBtn').classList.toggle('hidden', isAll);
  $('#deleteBtn').classList.toggle('hidden', isAll);
  $('#addForm').classList.toggle('hidden', isAll);

  const q = $('#filter').value.trim().toLowerCase();
  const all = pinsIn(current).sort(newestFirst);
  visible = q ? all.filter(p => (p.note + ' ' + p.url + ' ' + p.sourceUrl).toLowerCase().includes(q)) : all;
  $('#count').textContent = (q ? `${visible.length} of ` : '') + plural(all.length, 'pin');

  const grid = $('#grid');
  grid.innerHTML = '';
  visible.forEach((p, i) => grid.append(card(p, i, isAll)));

  const empty = $('#empty');
  empty.classList.toggle('hidden', visible.length > 0);
  if (!visible.length) {
    empty.innerHTML = q ? 'No pins match that filter.'
      : !data.boards.length ? '<b>No boards yet.</b><br>Create one, then paste image links into it.'
      : isAll ? 'Nothing pinned yet. Pick a board and paste some image links.'
      : '<b>This board is empty.</b><br>Paste image links above, drop or paste images here, or right-click any image on the web → <b>Pin image to board</b>.';
  }
  if (lbIndex >= 0) {
    if (visible.length) openLightbox(Math.min(lbIndex, visible.length - 1), true);
    else closeLightbox();
  }
}

function card(pin, index, showBoard) {
  const fig = el('figure', { class: 'pin', draggable: true });
  fig.addEventListener('dragstart', e => {
    e.dataTransfer.setData(PIN_MIME, pin.id);
    e.dataTransfer.effectAllowed = 'move';
  });

  const img = el('img', { alt: pin.note || '', loading: 'lazy', referrerPolicy: 'no-referrer', draggable: false });
  img.addEventListener('click', () => openLightbox(index));
  img.addEventListener('error', () => {
    fig.classList.add('broken');
    img.replaceWith(el('div', { class: 'fallback', onclick: () => openLightbox(index) },
      el('b', { textContent: 'Image didn’t load' }),
      Sync.isRepoUrl(pin.url) ? 'uploaded image (needs sync set up on this device)' : pin.url.startsWith('data:') ? 'embedded image' : pin.url));
  });
  showImage(img, pin.url);

  const move = el('select', { title: 'Move to another board' });
  move.add(new Option('Move…', ''));
  for (const b of Store.sortBoards(data.boards)) if (b.id !== pin.boardId) move.add(new Option(b.name, b.id));
  move.addEventListener('change', () => move.value && movePin(pin.id, move.value));

  const isWebLink = /^https?:/i.test(pin.url);
  const overlay = el('div', { class: 'overlay' },
    pin.sourceUrl ? el('a', { href: pin.sourceUrl, target: '_blank', rel: 'noreferrer', textContent: 'Source', title: pin.sourceUrl }) : null,
    isWebLink ? el('button', { textContent: 'Copy link', onclick: e => copyLink(pin.url, e.currentTarget) }) : null,
    data.boards.length > 1 ? move : null,
    el('button', { class: 'del', textContent: '✕', title: 'Delete pin', onclick: () => deletePin(pin.id) }));

  fig.append(img, overlay);
  if (pin.note || showBoard) {
    fig.append(el('figcaption', {},
      showBoard ? el('span', { class: 'boardTag', textContent: boardById(pin.boardId)?.name || '' }) : null,
      pin.note || null));
  }
  return fig;
}

/* ---------- Actions ---------- */
async function addToCurrent(urls) {
  if (current === 'all') { toast('Open a board first, then add images to it.'); return; }
  if (!urls.length) { toast('No image links found in that.'); return; }
  const added = await Store.addPins(current, urls);
  await Store.setLast(current);
  const skipped = urls.length - added;
  toast(`Pinned ${added}` + (skipped ? ` · ${skipped} already on this board` : ''));
}

async function movePin(pinId, boardId) {
  await Store.edit('pins', pinId, { boardId });
  toast(`Moved to “${boardById(boardId)?.name}”`);
}

async function deletePin(pinId) {
  const removed = await Store.removePin(pinId);
  if (removed) toast('Pin deleted', () => Store.restorePin(removed));
}

async function copyLink(url, btn) {
  try {
    await navigator.clipboard.writeText(url);
    const old = btn.textContent; btn.textContent = 'Copied!';
    setTimeout(() => (btn.textContent = old), 1200);
  } catch { toast('Couldn’t copy to clipboard'); }
}

async function placePending(boardId) {
  const p = pending;
  pending = null;
  $('#pending').classList.add('hidden');
  await Store.clearPending();
  await Store.addPins(boardId, [p.url], { sourceUrl: p.sourceUrl });
  await Store.setLast(boardId);
  go(boardId);
  toast(`Pinned to “${boardById(boardId)?.name || 'board'}”`);
}

/* ---------- Toast ---------- */
let toastTimer;
function toast(msg, undo) {
  const t = $('#toast');
  t.querySelector('span').textContent = msg;
  const btn = t.querySelector('button');
  btn.classList.toggle('hidden', !undo);
  btn.onclick = async () => { t.classList.add('hidden'); await undo(); };
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), undo ? 6000 : 2500);
}

/* ---------- Lightbox ---------- */
function openLightbox(i, keepNote) {
  if (!visible.length) return;
  lbIndex = (i + visible.length) % visible.length;
  const p = visible[lbIndex];
  const img = $('#lbImg');
  if (img.dataset.pin !== p.id) {
    img.dataset.pin = p.id;
    img.referrerPolicy = 'no-referrer';
    img.removeAttribute('src');
    showImage(img, p.url);
  }
  if (!keepNote || $('#lbNote').dataset.pin !== p.id) {
    $('#lbNote').value = p.note || '';
    $('#lbNote').dataset.pin = p.id;
  }
  const isWebLink = /^https?:/i.test(p.url);
  $('#lbOpen').classList.toggle('hidden', !isWebLink);
  if (isWebLink) $('#lbOpen').href = p.url;
  $('#lbSource').href = p.sourceUrl || '#';
  $('#lbSource').classList.toggle('hidden', !p.sourceUrl);

  const move = $('#lbMove');
  move.innerHTML = '';
  move.add(new Option('Move…', ''));
  for (const b of Store.sortBoards(data.boards)) if (b.id !== p.boardId) move.add(new Option(b.name, b.id));
  move.classList.toggle('hidden', data.boards.length < 2);

  $('#lightbox').classList.remove('hidden');
  if (!keepNote) $('#lightbox').focus();
}
function closeLightbox() {
  saveNote();
  $('#lightbox').classList.add('hidden');
  $('#lbImg').dataset.pin = '';
  lbIndex = -1;
}
async function saveNote() {
  const ta = $('#lbNote');
  const id = ta.dataset.pin;
  const note = ta.value.trim();
  const pin = data.pins.find(p => p.id === id);
  if (!pin || (pin.note || '') === note) return;
  await Store.edit('pins', id, { note });
}
const step = d => { saveNote(); openLightbox(lbIndex + d); };
$('.lbClose').addEventListener('click', closeLightbox);
$('.lbPrev').addEventListener('click', () => step(-1));
$('.lbNext').addEventListener('click', () => step(1));
$('#lightbox').addEventListener('click', e => { if (e.target.id === 'lightbox') closeLightbox(); });
$('#lbNote').addEventListener('blur', saveNote);
$('#lbMove').addEventListener('change', async e => {
  const to = e.target.value;
  if (!to) return;
  const p = visible[lbIndex];
  await saveNote();
  await movePin(p.id, to);
});
$('#lbDelete').addEventListener('click', async () => {
  const p = visible[lbIndex];
  await saveNote();
  await deletePin(p.id);
});
document.addEventListener('keydown', e => {
  if (lbIndex < 0) return;
  if (e.key === 'Escape') closeLightbox();
  if (e.target.id === 'lbNote') return;
  if (e.key === 'ArrowLeft') step(-1);
  if (e.key === 'ArrowRight') step(1);
});
// Swipe left/right in the lightbox on a phone.
let touchX = null;
$('#lightbox').addEventListener('touchstart', e => { touchX = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
$('#lightbox').addEventListener('touchend', e => {
  if (touchX === null || e.target.closest('figcaption')) return;
  const dx = e.changedTouches[0].clientX - touchX;
  if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
  touchX = null;
});

/* ---------- Boards ---------- */
$('#newBoardForm').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('#newBoardName').value.trim();
  if (!name) return $('#newBoardName').focus();
  const b = await Store.addBoard(name);
  $('#newBoardName').value = '';
  $('#newBoardName').blur();
  data = await Store.get();
  if (pending) await placePending(b.id);
  else go(b.id);
});

$('#renameBtn').addEventListener('click', async () => {
  const b = boardById(current);
  const name = prompt('Rename board', b.name);
  if (name && name.trim()) await Store.edit('boards', b.id, { name: name.trim() });
});

$('#deleteBtn').addEventListener('click', async () => {
  const b = boardById(current);
  const n = pinsIn(b.id).length;
  if (!confirm(`Delete the board “${b.name}”${n ? ` and its ${plural(n, 'pin')}` : ''}? This can’t be undone (unless you have a backup).`)) return;
  await Store.removeBoard(b.id);
  go('all');
});

/* ---------- Adding images ---------- */
$('#addForm').addEventListener('submit', async e => {
  e.preventDefault();
  const urls = Store.parseUrls($('#addUrls').value);
  await addToCurrent(urls);
  if (urls.length) $('#addUrls').value = '';
});

$('#addFiles').addEventListener('change', async e => {
  const files = [...e.target.files].filter(f => f.type.startsWith('image/'));
  e.target.value = '';
  if (files.length) await addToCurrent(await filesToUrls(files));
});

$('#filter').addEventListener('input', renderMain);

async function filesToUrls(files) {
  if (current === 'all') return [];
  toast(`Adding ${plural(files.length, 'image')}…`);
  return Promise.all(files.map(Sync.pinUrlFromFile));
}

// Pull image URLs (and image files) out of a drop or paste.
async function urlsFromTransfer(dt) {
  const files = [...(dt.files || [])].filter(f => f.type.startsWith('image/'));
  if (files.length) return filesToUrls(files);
  const html = dt.getData('text/html');
  if (html) {
    const srcs = [...new DOMParser().parseFromString(html, 'text/html').images].map(i => i.src).filter(Boolean);
    if (srcs.length) return srcs;
  }
  return Store.parseUrls(dt.getData('text/uri-list') || dt.getData('text/plain'));
}

let dragDepth = 0;
const isExternalDrag = e => !e.dataTransfer.types.includes(PIN_MIME);
document.addEventListener('dragenter', e => {
  if (!isExternalDrag(e) || current === 'all') return;
  dragDepth++;
  $('#dropHint').classList.remove('hidden');
});
document.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) { dragDepth = 0; $('#dropHint').classList.add('hidden'); }
});
document.addEventListener('dragover', e => { if (isExternalDrag(e) && current !== 'all') e.preventDefault(); });
document.addEventListener('drop', async e => {
  dragDepth = 0;
  $('#dropHint').classList.add('hidden');
  if (!isExternalDrag(e) || current === 'all') return;
  e.preventDefault();
  await addToCurrent(await urlsFromTransfer(e.dataTransfer));
});

document.addEventListener('paste', async e => {
  const t = e.target;
  if (t.matches && t.matches('input, textarea')) return; // normal paste into a field
  if (current === 'all') return;
  e.preventDefault();
  await addToCurrent(await urlsFromTransfer(e.clipboardData));
});

/* ---------- Backup ---------- */
$('#exportBtn').addEventListener('click', async () => {
  const d = await Store.get();
  const blob = new Blob([JSON.stringify({ app: 'pin-boards', version: 2, exported: new Date().toISOString(), ...d }, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `pin-boards-backup-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$('#importFile').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let incoming;
  try { incoming = JSON.parse(await file.text()); } catch { return toast('That file isn’t a valid backup.'); }
  if (!Array.isArray(incoming.boards) || !Array.isArray(incoming.pins)) return toast('That file isn’t a Pin Boards backup.');
  if (!confirm(`Merge ${plural(incoming.boards.length, 'board')} and ${plural(incoming.pins.length, 'pin')} into your collection? Existing pins are kept.`)) return;
  const before = await Store.get();
  const clean = {
    boards: incoming.boards.filter(b => b && b.id),
    pins: incoming.pins.filter(p => p && p.id && p.url).map(p => ({ sourceUrl: '', note: '', added: Date.now(), ...p })),
    deleted: {},
  };
  const merged = Sync.merge(before, clean);
  await Store.set(merged);
  toast(`Imported ${plural(merged.boards.length - before.boards.length, 'board')} and ${plural(merged.pins.length - before.pins.length, 'pin')}`);
});

$('#pendingCancel').addEventListener('click', async () => {
  pending = null;
  await Store.clearPending();
  $('#pending').classList.add('hidden');
  go('all');
});

/* ---------- Sync settings ---------- */
function ago(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(ms).toLocaleDateString();
}

async function renderSyncStatus() {
  const cfg = await Sync.config();
  const st = await Sync.status();
  const dot = $('#syncDot'), text = $('#syncText');
  if (!cfg) { dot.className = 'dot off'; text.textContent = 'Sync off — set up'; return; }
  if (!st) { dot.className = 'dot'; text.textContent = 'Syncing…'; return; }
  dot.className = 'dot ' + (st.ok ? 'ok' : 'err');
  text.textContent = st.ok ? `Synced ${ago(st.at)}` : 'Sync problem — tap for details';
  $('#syncBtn').title = st.ok ? cfg.repo : st.error;
}

$('#syncBtn').addEventListener('click', async () => {
  const cfg = (await Store.getKey('syncConfig')) || {};
  const st = await Sync.status();
  $('#syncRepo').value = cfg.repo || '';
  $('#syncToken').value = cfg.token || '';
  $('#syncOff').classList.toggle('hidden', !cfg.token);
  setSyncMsg(cfg.token && st && !st.ok ? st.error : '', st && !st.ok ? 'err' : '');
  $('#syncDialog').showModal();
});

function setSyncMsg(msg, kind = '') {
  $('#syncMsg').textContent = msg;
  $('#syncMsg').className = 'syncMsg ' + kind;
}

$('#syncSave').addEventListener('click', async () => {
  const repo = $('#syncRepo').value.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$|\/$/g, '');
  const token = $('#syncToken').value.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return setSyncMsg('Repo should look like owner/name, e.g. Guitarnerd/pin-boards-data', 'err');
  if (!token) return setSyncMsg('Paste your access token.', 'err');
  setSyncMsg('Checking…');
  try {
    const warning = await Sync.test({ repo, token });
    await Sync.setConfig({ repo, token });
    setSyncMsg(warning ? 'Connected, but ' + warning : 'Connected. Syncing…', warning ? 'err' : '');
    const r = await Sync.request();
    if (r && r.ok === false) return setSyncMsg(r.error, 'err');
    if (!warning) setSyncMsg('All synced ✓', 'ok');
    $('#syncOff').classList.remove('hidden');
  } catch (err) {
    setSyncMsg(err instanceof TypeError ? 'Couldn’t reach GitHub. Are you online?' : err.message, 'err');
  }
});

$('#syncOff').addEventListener('click', async () => {
  if (!confirm('Turn off sync on this device? Your boards stay here and on GitHub; this device just stops updating.')) return;
  await Store.setKey('syncConfig', null);
  await Store.setKey('syncStatus', null);
  $('#syncDialog').close();
  renderSyncStatus();
});

/* ---------- Start ---------- */
window.addEventListener('hashchange', () => { readHash(); $('#filter').value = ''; render(); });
Store.onChange(keys => {
  if (Store.dataChanged(keys)) {
    refresh();
    if (!Store.isExtension) Sync.schedule(); // the extension's background worker handles this itself
  }
  if (keys.includes('syncStatus') || keys.includes('syncConfig')) renderSyncStatus();
});

// Pull the latest from GitHub when the page opens or comes back into view.
let lastPull = 0;
function pullSoon() {
  if (Date.now() - lastPull < 20000) return;
  lastPull = Date.now();
  Sync.request();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) pullSoon(); });
window.addEventListener('focus', pullSoon);
setInterval(() => { if (!document.hidden) { lastPull = 0; pullSoon(); } }, 5 * 60 * 1000);
setInterval(renderSyncStatus, 30000);

if (!Store.isExtension && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

(async () => {
  if (location.hash === '#new') {
    pending = await Store.takePending();
    if (pending) {
      $('#pendingImg').src = pending.url;
      $('#pending').classList.remove('hidden');
      $('#newBoardName').focus();
    }
    history.replaceState(null, '', '#all');
  }
  readHash();
  await refresh();
  renderSyncStatus();
  pullSoon();
})();
