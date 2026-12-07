// Service Worker：この画面の静的ファイルだけキャッシュする。API（script.google.com など）やGoogleログインは触らない。
var CACHE = 'ikkatsu-v7';
var ASSETS = ['./', 'index.html', 'config.js?v=7', 'js/api.js?v=7', 'js/auth.js?v=7', 'js/app.js?v=7', 'js/camera.js?v=7', 'js/scores.js?v=7', 'js/jump.js?v=7', 'js/dash.js?v=7', 'css/app.css?v=7',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;                         // API への POST は素通し
  if (new URL(req.url).origin !== self.location.origin) return;  // ほかのサイト（API・Googleログイン）は素通し

  // 画面のファイルはまずネットから（更新がすぐ届くように）。つながらないときだけキャッシュを使う
  e.respondWith(fetch(req).then(function (res) {
    if (res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req.mode === 'navigate' ? 'index.html' : req, copy); }); }
    return res;
  }).catch(function () {
    return caches.match(req.mode === 'navigate' ? 'index.html' : req);
  }));
});
