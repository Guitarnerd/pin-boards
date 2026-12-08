// Syncs boards with a file (boards.json) in a private GitHub repo, so the Opera
// extension and the phone app share the same boards. Images you upload from your
// computer or phone are stored in the repo too (images/…) and referenced as "repo:images/…".
const Sync = (() => {
  const API = 'https://api.github.com';
  const FILE = 'boards.json';
  const TOMBSTONE_DAYS = 180;
  const IMG_CACHE = 'pin-images';
  const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp' };

  /* ---------- Config + status ---------- */
  async function config() {
    const c = await Store.getKey('syncConfig');
    return c && c.repo && c.token ? c : null;
  }
  async function setConfig(c) { await Store.setKey('syncConfig', c); }
  async function setStatus(s) { await Store.setKey('syncStatus', { at: Date.now(), ...s }); }
  async function status() { return (await Store.getKey('syncStatus')) || null; }

  /* ---------- GitHub API ---------- */
  async function gh(c, path, { method = 'GET', body, accept = 'application/vnd.github+json', whole = false } = {}) {
    const url = whole ? `${API}/repos/${c.repo}` : `${API}/repos/${c.repo}/contents/${path}`;
    return fetch(url, {
      method, cache: 'no-store',
      headers: {
        Authorization: `Bearer ${c.token}`, Accept: accept, 'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body,
    });
  }

  async function apiError(res) {
    let msg = '';
    try { msg = (await res.json()).message || ''; } catch {}
    if (res.status === 401) return new Error('GitHub rejected the token (expired or mistyped?)');
    if (res.status === 403 || res.status === 404) return new Error('Can’t reach that repo with this token. Check the repo name and that the token has Contents: Read and write on it.');
    return new Error(`GitHub error ${res.status}${msg ? ': ' + msg : ''}`);
  }

  function toB64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function fromB64(b64) {
    const bin = atob(b64.replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(bin, ch => ch.charCodeAt(0)));
  }

  async function test(c) {
    const res = await gh(c, '', { whole: true });
    if (!res.ok) throw await apiError(res);
    const j = await res.json();
    if (!j.private) return 'warning: that repo is PUBLIC — anyone could see your boards. Make it private on GitHub.';
    return null;
  }

  async function pull(c) {
    const res = await gh(c, FILE);
    if (res.status === 404) return { data: { boards: [], pins: [], deleted: {} }, sha: null };
    if (!res.ok) throw await apiError(res);
    const j = await res.json();
    let text;
    if (j.encoding === 'base64' && j.content) text = fromB64(j.content);
    else {
      // Files over 1 MB come back without content; fetch them raw.
      const r = await gh(c, FILE, { accept: 'application/vnd.github.raw+json' });
      if (!r.ok) throw await apiError(r);
      text = await r.text();
    }
    const d = JSON.parse(text);
    return { data: { boards: d.boards || [], pins: d.pins || [], deleted: d.deleted || {} }, sha: j.sha };
  }

  // Returns false if someone else changed the file first (so we pull and try again).
  async function push(c, data, sha) {
    const body = JSON.stringify({
      message: 'Update boards',
      content: toB64(JSON.stringify({ app: 'pin-boards', version: 2, ...data })),
      ...(sha ? { sha } : {}),
    });
    const res = await gh(c, FILE, { method: 'PUT', body });
    if (res.status === 409 || res.status === 422) return false;
    if (!res.ok) throw await apiError(res);
    return true;
  }

  /* ---------- Merge ---------- */
  function merge(a, b) {
    const deleted = { ...(a.deleted || {}) };
    for (const [id, t] of Object.entries(b.deleted || {})) if (!(deleted[id] >= t)) deleted[id] = t;
    const cutoff = Date.now() - TOMBSTONE_DAYS * 864e5;
    for (const id of Object.keys(deleted)) if (deleted[id] < cutoff) delete deleted[id];

    const combine = (x, y) => {
      const m = new Map();
      for (const i of [...x, ...y]) {
        const cur = m.get(i.id);
        if (!cur || Store.stamp(i) > Store.stamp(cur)) m.set(i.id, i);
      }
      return [...m.values()].filter(i => !(deleted[i.id] >= Store.stamp(i)));
    };
    return { boards: combine(a.boards, b.boards), pins: combine(a.pins, b.pins), deleted };
  }

  const byId = arr => [...arr].sort((x, y) => (x.id < y.id ? -1 : 1));
  const canon = d => JSON.stringify([byId(d.boards), byId(d.pins), Object.entries(d.deleted || {}).sort()]);
  // Images that couldn't be uploaded stay on this device only.
  const shareable = d => ({ ...d, pins: d.pins.filter(p => !p.url.startsWith('data:')) });

  /* ---------- Images stored in the repo ---------- */
  const isRepoUrl = url => typeof url === 'string' && url.startsWith('repo:');

  async function uploadImage(c, dataUrl) {
    const m = /^data:(image\/[\w.+-]+);base64,([\s\S]*)$/.exec(dataUrl);
    if (!m) return null;
    const ext = Object.keys(MIME).find(k => MIME[k] === m[1]) || 'img';
    const path = `images/${Store.uid()}.${ext}`;
    const res = await gh(c, path, { method: 'PUT', body: JSON.stringify({ message: 'Add image', content: m[2] }) });
    if (!res.ok) throw await apiError(res);
    return 'repo:' + path;
  }

  async function uploadLocalImages(c) {
    const { pins } = await Store.get();
    for (const p of pins.filter(p => p.url.startsWith('data:'))) {
      const url = await uploadImage(c, p.url);
      if (url) await Store.edit('pins', p.id, { url });
    }
  }

  // Big photos are scaled down to 2048px so they upload fast and don't fill storage.
  async function shrink(file, max = 2048) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || typeof OffscreenCanvas === 'undefined') return file;
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
      if (scale === 1 && file.size < 1.5e6) return file;
      const canvas = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp'; // webp keeps transparency
      const out = await canvas.convertToBlob({ type, quality: 0.88 });
      return out.size < file.size ? out : file;
    } catch { return file; }
  }

  const blobToDataUrl = blob => new Promise((res, rej) => {
    const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob);
  });

  // An image file from this device → a pin URL. Uploaded to the repo when sync is set up,
  // otherwise kept inside the browser (and uploaded at the next sync).
  async function pinUrlFromFile(file) {
    const dataUrl = await blobToDataUrl(await shrink(file));
    const c = await config();
    if (c) { try { return await uploadImage(c, dataUrl); } catch {} }
    return dataUrl;
  }

  // Turns a pin URL into something an <img> can show. Repo images are fetched with
  // the token once, then kept in the browser's cache.
  const blobUrls = new Map();
  function imageSrc(url) {
    if (!isRepoUrl(url)) return Promise.resolve(url);
    if (blobUrls.has(url)) return blobUrls.get(url);
    const p = (async () => {
      const path = url.slice(5);
      const key = 'https://pin-images.invalid/' + path;
      const cache = typeof caches !== 'undefined' ? await caches.open(IMG_CACHE) : null;
      let blob = cache && await cache.match(key).then(r => r && r.blob());
      if (!blob) {
        const c = await config();
        if (!c) throw new Error('Set up sync to see this image');
        const r = await gh(c, path, { accept: 'application/vnd.github.raw+json' });
        if (!r.ok) throw await apiError(r);
        const type = MIME[path.split('.').pop().toLowerCase()] || 'image/*';
        blob = new Blob([await r.arrayBuffer()], { type });
        if (cache) await cache.put(key, new Response(blob, { headers: { 'Content-Type': type } }));
      }
      return URL.createObjectURL(blob);
    })();
    blobUrls.set(url, p);
    p.catch(() => blobUrls.delete(url));
    return p;
  }

  /* ---------- Running a sync ---------- */
  let running = null;
  function run() {
    if (running) return running;
    running = (async () => {
      try {
        const c = await config();
        if (!c) return { skipped: true };
        await uploadLocalImages(c);
        for (let attempt = 0; attempt < 4; attempt++) {
          const { data: remote, sha } = await pull(c);
          const local = await Store.get();
          const merged = merge(local, remote);
          if (canon(merged) !== canon(local)) await Store.set(merged);
          const out = shareable(merged);
          if (canon(out) !== canon(remote) && !(await push(c, out, sha))) continue;
          await setStatus({ ok: true });
          return { ok: true };
        }
        throw new Error('Another device kept saving at the same time. Try again.');
      } catch (e) {
        const error = e instanceof TypeError ? 'Offline or GitHub unreachable' : e.message;
        await setStatus({ ok: false, error });
        return { ok: false, error };
      } finally {
        running = null;
      }
    })();
    return running;
  }

  let timer = null;
  function schedule(ms = 1500) {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  }

  // Pages inside the extension ask the background worker to sync, so only one place does it.
  function request() {
    if (Store.isExtension && chrome.runtime && chrome.runtime.sendMessage) {
      return chrome.runtime.sendMessage({ type: 'sync' }).catch(() => ({ ok: false, error: 'Background not ready' }));
    }
    return run();
  }

  return { config, setConfig, status, test, run, schedule, request, merge, imageSrc, isRepoUrl, uploadImage, pinUrlFromFile };
})();
