/* Service worker — Traîneau Étoilé
   Stratégie : « cache d'abord, mise à jour en arrière-plan ».
   Après la 1re visite, le jeu fonctionne 100 % hors-ligne.
   Pour publier une nouvelle version : change CACHE ci-dessous (ex. v2). */
var CACHE = 'traineau-etoile-v1';
var FICHIERS = [
  './', 'index.html', 'game.js', 'manifest.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FICHIERS); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {      // supprime les anciens caches
  e.waitUntil(caches.keys().then(function (noms) {
    return Promise.all(noms.filter(function (n) { return n !== CACHE; }).map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    // ignoreSearch : « ?d=CODE » (lien de défi) retrouve quand même la page en cache
    caches.match(req, { ignoreSearch: true }).then(function (cached) {
      var reseau = fetch(req).then(function (rep) {
        if (rep && rep.ok) { var copie = rep.clone(); caches.open(CACHE).then(function (c) { c.put(req, copie); }); }
        return rep;
      }).catch(function () { return cached || (req.mode === 'navigate' ? caches.match('index.html') : undefined); });
      return cached || reseau;
    })
  );
});
