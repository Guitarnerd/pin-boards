// Service worker for the phone web app: works offline, and receives images/links
// shared to Pin Boards from Android's Share menu.
const SHELL_CACHE = 'pin-shell-v1';
const INBOX = 'pin-share-inbox';
const SHELL = [
  './', 'board.html', 'board.css', 'board.js', 'store.js', 'sync.js',
  'share.html', 'share.js', 'popup.css', 'manifest.webmanifest',
  'icons/32.png', 'icons/192.png', 'icons/512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL_CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('pin-shell-') && k !== SHELL_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function receiveShare(request) {
  const form = await request.formData();
  const inbox = await caches.open(INBOX);
  for (const k of await inbox.keys()) await inbox.delete(k);
  const files = form.getAll('image').filter(f => f && f.size);
  const meta = {
    title: form.get('title') || '', text: form.get('text') || '', url: form.get('url') || '',
    files: files.map((f, i) => ({ key: `/__share/file-${i}`, type: f.type, name: f.name })),
  };
  await Promise.all(files.map((f, i) => inbox.put(meta.files[i].key, new Response(f, { headers: { 'Content-Type': f.type } }))));
  await inbox.put('/__share/meta', new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }));
  return Response.redirect('share.html?shared=1', 303);
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (e.request.method === 'POST' && url.pathname.endsWith('/share.html')) {
    e.respondWith(receiveShare(e.request));
    return;
  }
  if (e.request.method !== 'GET') return;
  // Network first so updates show up right away; cached copy when offline.
  e.respondWith((async () => {
    try {
      const res = await fetch(e.request);
      if (res.ok) (await caches.open(SHELL_CACHE)).put(e.request, res.clone());
      return res;
    } catch {
      return (await caches.match(e.request, { ignoreSearch: true })) || Response.error();
    }
  })());
});
