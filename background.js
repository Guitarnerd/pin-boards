importScripts('store.js', 'sync.js');

const ignoreErr = () => void chrome.runtime.lastError;
let menuChain = Promise.resolve();

// Rebuilds the right-click "Pin image to board" menu. Calls are chained so two
// quick storage changes can't create duplicate menu ids.
function buildMenus() {
  menuChain = menuChain.then(async () => {
    await new Promise(r => chrome.contextMenus.removeAll(r));
    const { boards } = await Store.get();
    const ctx = ['image'];
    chrome.contextMenus.create({ id: 'root', title: 'Pin image to board', contexts: ctx }, ignoreErr);
    for (const b of Store.sortBoards(boards)) {
      chrome.contextMenus.create({ id: 'board:' + b.id, parentId: 'root', title: b.name, contexts: ctx }, ignoreErr);
    }
    if (boards.length) chrome.contextMenus.create({ id: 'sep', parentId: 'root', type: 'separator', contexts: ctx }, ignoreErr);
    chrome.contextMenus.create({ id: 'new', parentId: 'root', title: 'New board…', contexts: ctx }, ignoreErr);
  }).catch(console.error);
  return menuChain;
}

function flash(text, color) {
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeText({ text });
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), 1500);
}

function startup() {
  buildMenus();
  chrome.alarms.create('sync', { periodInMinutes: 5 });
  Sync.run();
}
chrome.runtime.onInstalled.addListener(startup);
chrome.runtime.onStartup.addListener(startup);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.boards) buildMenus();
  // Any change to boards/pins gets pushed to GitHub shortly after.
  if (changes.boards || changes.pins || changes.deleted) Sync.schedule();
  if (changes.syncConfig) Sync.run();
});

chrome.alarms.onAlarm.addListener(a => { if (a.name === 'sync') Sync.run(); });

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg && msg.type === 'sync') { Sync.run().then(reply); return true; }
});

chrome.contextMenus.onClicked.addListener(async (info) => {
  const url = info.srcUrl;
  if (!url) return;
  const sourceUrl = info.pageUrl || '';
  const id = String(info.menuItemId);

  if (id === 'new') {
    await chrome.storage.local.set({ pendingPin: { url, sourceUrl } });
    chrome.tabs.create({ url: chrome.runtime.getURL('board.html#new') });
    return;
  }

  if (id.startsWith('board:')) {
    const boardId = id.slice(6);
    const added = await Store.addPins(boardId, [url], { sourceUrl });
    await Store.setLast(boardId);
    flash(added ? '✓' : 'dup', added ? '#2f9e44' : '#868e96');
  }
});
