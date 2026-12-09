/*
 * Service worker: makes the app work with no internet connection.
 *
 * When the app is first opened online, every file in ASSETS is saved in the browser's cache.
 * The small app files (page, scripts, manifest) are fetched from the network first, so updates
 * appear on the next open; the saved copy is used when offline or when the network is slow.
 * The large reader files and icons never change, so they are answered from the cache first.
 *
 * To publish an update: change any file, then change VERSION below. Phones will then
 * download the new files the next time they are online and delete the old cache.
 */
var VERSION = 'v10';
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
  e.waitUntil(caches.open(CACHE).then(function (c) {
    // cache: 'reload' skips the browser's own HTTP cache so a fresh copy is always saved.
    return c.addAll(ASSETS.map(function (u) { return new Request(u, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

// Activate: delete caches left by older versions, then take control of open pages.
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('optpnl-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// Large, unchanging files: answer from the cache first.
var HEAVY = /\.(wasm\.js|gz|png)$/;

// Small app files: try the network first (up to 4 seconds), save a copy, and fall back to the
// saved copy when offline. If the page itself is requested offline, use the saved index.html.
function networkFirst(req) {
  var net = fetch(new Request(req.url, { cache: 'no-cache' })).then(function (res) {
    if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
    return res;
  });
  var slow = new Promise(function (_, reject) { setTimeout(function () { reject(new Error('slow')); }, 4000); });
  return Promise.race([net, slow]).catch(function () {
    return caches.match(req, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      if (req.mode === 'navigate') return caches.match('index.html');
      return Response.error();
    });
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!HEAVY.test(url.pathname)) { e.respondWith(networkFirst(req)); return; }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(function (hit) {
    if (hit) return hit;
    return fetch(req).then(function (res) {
      if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
      return res;
    });
  }));
});
