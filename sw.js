/*
 * Service worker: makes the app work with no internet connection.
 *
 * When the app is first opened online, every file in ASSETS is saved in the browser's cache.
 * After that, requests are answered from the cache first, so the app (including the text
 * reader) opens and runs offline.
 *
 * To publish an update: change any file, then change VERSION below. Phones will then
 * download the new files the next time they are online and delete the old cache.
 */
var VERSION = 'v6';
var CACHE = 'optpnl-' + VERSION;
// Every file the app needs. If a file is added or renamed, update this list.
var ASSETS = [
  './', 'index.html', 'app.js', 'core.js', 'manifest.webmanifest',
  'icon-180.png', 'icon-192.png', 'icon-512.png',
  'tesseract.min.js', 'worker.min.js',
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-relaxedsimd-lstm.wasm.js',
  'eng.traineddata.gz'
];

// Install: save all the files. If any download fails, installation is retried later.
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }).then(function () { return self.skipWaiting(); }));
});

// Activate: delete caches left by older versions, then take control of open pages.
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('optpnl-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// Fetch: answer from the cache when possible; otherwise use the network and save a copy.
// If offline and the page itself is requested, fall back to the saved index.html.
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(function (hit) {
    if (hit) return hit;
    return fetch(req).then(function (res) {
      if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
      return res;
    }).catch(function () {
      if (req.mode === 'navigate') return caches.match('index.html');
      return Response.error();
    });
  }));
});
