const $ = s => document.querySelector(s);
const urlsEl = $('#urls'), boardSel = $('#board'), newName = $('#newName'), noteEl = $('#note'), statusEl = $('#status');
const NEW = '__new';

function setStatus(msg, kind = '') {
  statusEl.textContent = msg;
  statusEl.className = kind;
}

function toggleNew() {
  const isNew = boardSel.value === NEW;
  newName.classList.toggle('hidden', !isNew);
  if (isNew) newName.focus();
}

async function fillBoards(selectId) {
  const { boards } = await Store.get();
  const sorted = Store.sortBoards(boards);
  boardSel.innerHTML = '';
  for (const b of sorted) boardSel.add(new Option(b.name, b.id));
  boardSel.add(new Option('+ New board…', NEW));
  const last = selectId || await Store.getLast();
  boardSel.value = sorted.some(b => b.id === last) ? last : (sorted[0] ? sorted[0].id : NEW);
  toggleNew();
}

async function save() {
  const urls = Store.parseUrls(urlsEl.value);
  if (!urls.length) return setStatus('Paste at least one image link (http… or https…).', 'err');

  let boardId = boardSel.value;
  let boardName = boardSel.selectedOptions[0]?.text;
  if (boardId === NEW) {
    if (!newName.value.trim()) { newName.focus(); return setStatus('Give the new board a name.', 'err'); }
    const b = await Store.addBoard(newName.value);
    boardId = b.id; boardName = b.name;
    newName.value = '';
  }

  const added = await Store.addPins(boardId, urls, { note: noteEl.value.trim() });
  await Store.setLast(boardId);
  const skipped = urls.length - added;
  setStatus(
    `Pinned ${added} image${added === 1 ? '' : 's'} to “${boardName}”` + (skipped ? ` (${skipped} already there)` : '') + '.',
    added ? 'ok' : 'err'
  );
  urlsEl.value = ''; noteEl.value = '';
  await fillBoards(boardId);
  urlsEl.focus();
}

function openBoards() {
  const id = boardSel.value !== NEW ? boardSel.value : null;
  const url = 'board.html' + (id ? '#b/' + id : '');
  if (typeof chrome !== 'undefined' && chrome.tabs) chrome.tabs.create({ url: chrome.runtime.getURL(url) });
  else location.href = url;
  window.close();
}

boardSel.addEventListener('change', toggleNew);
$('#save').addEventListener('click', save);
$('#open').addEventListener('click', openBoards);
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
  if (e.key === 'Enter' && e.target === newName) save();
});

fillBoards().then(() => urlsEl.focus());
