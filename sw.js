// Service worker : garde une copie de l'appli sur le téléphone pour qu'elle
// s'ouvre sans réseau. Les DONNÉES, elles, sont gérées par js/store.js (IndexedDB).
// 👉 Après chaque mise en ligne d'une nouvelle version, change le numéro ci-dessous.
const VERSION = 'charge-v5';

const APP_FILES = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './vendor/supabase.js', './vendor/chart.umd.js',
  './js/app.js', './js/config.js', './js/supa.js', './js/state.js', './js/store.js', './js/idb.js',
  './js/calc.js', './js/ui.js', './js/settings.js', './js/timer.js', './js/picker.js', './js/export.js',
  './js/views/auth.js', './js/views/today.js', './js/views/session.js', './js/views/history.js',
  './js/views/stats.js', './js/views/profile.js', './installation.html', './js/views/program.js', './js/views/people.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Fichiers de l'appli : réponse immédiate depuis le cache, puis mise à jour en arrière-plan.
// Appels à Supabase : jamais mis en cache ici (toujours le réseau).
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // Jamais de cache pour l'API Supabase (données toujours fraîches)
  if (/^\/(rest|auth|realtime|storage|functions)\/v1\//.test(url.pathname) || req.headers.has('apikey')) return;

  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => {
      const copy = res.clone(); caches.open(VERSION).then((c) => c.put('./index.html', copy)); return res;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const cached = await cache.match(req, { ignoreSearch: true });
    const network = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => cached);
    return cached || network;
  }));
});

// Clic sur une notification : ouvre / ramène l'appli sur la bonne page
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = e.notification.data?.url || '#/today';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { c.postMessage({ type: 'navigate', url: target }); return c.focus(); }
    return self.clients.openWindow('./' + target);
  }));
});
