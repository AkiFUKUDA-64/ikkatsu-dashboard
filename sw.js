// Service Worker：この画面の静的ファイルだけキャッシュする。API（script.google.com など）やGoogleログインは触らない。
var CACHE = 'ikkatsu-v2';
var ASSETS = ['./', 'index.html', 'config.js', 'js/api.js', 'js/auth.js', 'js/app.js', 'js/camera.js', 'js/dash.js', 'css/app.css',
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

  if (req.mode === 'navigate') {   // 画面本体：まずネット、つながらなければキャッシュ
    e.respondWith(fetch(req).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put('index.html', copy); });
      return res;
    }).catch(function () { return caches.match('index.html'); }));
    return;
  }
  // それ以外の静的ファイル：キャッシュを返しつつ裏で更新
  e.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) { if (res.ok) c.put(req, res.clone()); return res; });
      return hit || net;
    });
  }));
});
