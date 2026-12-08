// "Pin it" screen on the phone. Android's Share menu sends images or links here
// (via sw.js); you can also open it directly and paste links.
const $ = s => document.querySelector(s);
const NEW = '__new';
let files = [];        // shared image files
let sourceUrl = '';

function setStatus(msg, kind = '') { $('#status').textContent = msg; $('#status').className = kind; }

function toggleNew() {
  const isNew = $('#board').value === NEW;
  $('#newName').classList.toggle('hidden', !isNew);
}

async function fillBoards() {
  const { boards } = await Store.get();
  const sorted = Store.sortBoards(boards);
  const sel = $('#board');
  sel.innerHTML = '';
  for (const b of sorted) sel.add(new Option(b.name, b.id));
  sel.add(new Option('+ New board…', NEW));
  const last = await Store.getLast();
  sel.value = sorted.some(b => b.id === last) ? last : (sorted[0] ? sorted[0].id : NEW);
  toggleNew();
}

// Shows thumbnails of what will be pinned and warns about links that aren't images.
function renderPreviews() {
  const box = $('#previews');
  box.innerHTML = '';
  const warn = $('#warn');
  warn.classList.add('hidden');
  const add = src => {
    const img = document.createElement('img');
    img.referrerPolicy = 'no-referrer';
    img.src = src;
    box.append(img);
    return img;
  };
  for (const f of files) add(URL.createObjectURL(f));
  const urls = Store.parseUrls($('#urls').value);
  let bad = 0;
  for (const u of urls) {
    const img = add(u);
    img.onerror = () => {
      img.classList.add('bad');
      bad++;
      warn.textContent = (bad === urls.length && !files.length)
        ? 'That link is a web page, not an image. In Chrome, long-press the picture itself and choose “Share image”, or copy the image link instead.'
        : 'Some links didn’t load as images. They’ll show as “Image didn’t load” if you pin them.';
      warn.classList.remove('hidden');
    };
  }
}

async function readShared() {
  if (!new URLSearchParams(location.search).has('shared') || typeof caches === 'undefined') return;
  const inbox = await caches.open('pin-share-inbox');
  const metaRes = await inbox.match('/__share/meta');
  if (!metaRes) return;
  const meta = await metaRes.json();
  files = [];
  for (const f of meta.files) {
    const r = await inbox.match(f.key);
    if (r) files.push(new File([await r.blob()], f.name || 'image', { type: f.type }));
  }
  const links = Store.parseUrls([meta.url, meta.text, meta.title].join(' '));
  if (files.length) {
    // An image was shared; any link that came with it is the page it came from.
    sourceUrl = links[0] || '';
  } else {
    $('#urls').value = links.join('\n');
  }
  if (sourceUrl) { $('#sourceLine').textContent = 'From ' + sourceUrl; $('#sourceLine').classList.remove('hidden'); }
  if (meta.title && !links.includes(meta.title) && !/^https?:/i.test(meta.title)) $('#note').value = meta.title.slice(0, 200);
  for (const k of await inbox.keys()) await inbox.delete(k);
  history.replaceState(null, '', 'share.html');
}

async function save() {
  const urls = Store.parseUrls($('#urls').value);
  if (!urls.length && !files.length) return setStatus('Nothing to pin yet. Paste an image link.', 'err');
  const sel = $('#board');
  let boardId = sel.value, boardName = sel.selectedOptions[0]?.text;
  if (boardId === NEW) {
    const name = $('#newName').value.trim();
    if (!name) { $('#newName').focus(); return setStatus('Give the new board a name.', 'err'); }
    const b = await Store.addBoard(name);
    boardId = b.id; boardName = b.name;
  }
  $('#save').disabled = true;
  try {
    setStatus(files.length ? 'Uploading…' : 'Saving…');
    const fileUrls = await Promise.all(files.map(Sync.pinUrlFromFile));
    const added = await Store.addPins(boardId, [...fileUrls, ...urls], { sourceUrl, note: $('#note').value.trim() });
    await Store.setLast(boardId);
    const result = await Sync.run();
    const synced = result.ok ? '' : result.skipped ? ' (sync is off — only on this phone)' : ` (saved on this phone; sync failed: ${result.error})`;
    setStatus(`Pinned ${added} to “${boardName}”${synced}.`, result.ok || result.skipped ? 'ok' : 'err');
    files = []; $('#urls').value = ''; $('#note').value = '';
    renderPreviews();
    if (result.ok || result.skipped) setTimeout(() => location.replace('board.html#b/' + boardId), 900);
  } catch (e) {
    setStatus('Couldn’t save: ' + e.message, 'err');
  } finally {
    $('#save').disabled = false;
  }
}

$('#board').addEventListener('change', toggleNew);
$('#urls').addEventListener('input', renderPreviews);
$('#save').addEventListener('click', save);
$('#open').addEventListener('click', () => location.href = 'board.html');

if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

(async () => {
  await readShared();
  await fillBoards();
  renderPreviews();
  Sync.run().then(fillBoards); // pick up boards made on the computer
})();
