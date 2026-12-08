// Hysteria : appli disponible sans réseau, et notifications.
const SHELL = 'hy-shell-v3';
const DATA = 'hy-data-v1';
const MEDIA = 'hy-media-v1'; // photos et affiches (jamais modifiées : gardées telles quelles)
const FILES = ['/', '/index.html', '/app.js', '/style.css', '/shared.mjs', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/icon.svg', '/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== DATA && k !== MEDIA).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Réseau d'abord (pour avoir la dernière version), copie gardée pour quand il n'y a pas de réseau.
async function netFirst(req, cacheName, wait) {
  const cache = await caches.open(cacheName);
  try {
    const net = fetch(req);
    const res = wait ? await Promise.race([net, new Promise((_, no) => setTimeout(() => no(new Error('lent')), wait))]) : await net;
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreVary: true });
    if (hit) return hit;
    if (req.mode === 'navigate') { const home = await caches.match('/index.html'); if (home) return home; }
    throw err;
  }
}
async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === self.location.origin) {
    if (/^\/api\/(chords|lyrics)/.test(u.pathname)) { e.respondWith(netFirst(req, DATA, 6000)); return; }
    if (u.pathname.startsWith('/api/cover')) { e.respondWith(cacheFirst(req, DATA)); return; }
    if (u.pathname.startsWith('/api/media')) { if (!req.headers.get('range')) e.respondWith(cacheFirst(req, MEDIA)); return; }
    if (u.pathname.startsWith('/api/')) return; // l'appli garde elle-même les données du groupe
    e.respondWith(netFirst(req, SHELL, req.mode === 'navigate' ? 5000 : 0));
    return;
  }
  if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) e.respondWith(cacheFirst(req, SHELL));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Hysteria', {
    body: d.body || '',
    tag: d.tag || undefined,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  const hash = url.includes('#') ? url.slice(url.indexOf('#')) : '';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const c = list.find((w) => new URL(w.url).origin === self.location.origin);
    if (c) { c.postMessage({ type: 'open', hash }); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
