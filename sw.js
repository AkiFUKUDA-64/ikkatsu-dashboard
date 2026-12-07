// Service Worker：この画面の静的ファイルだけキャッシュする。API（script.google.com など）やGoogleログインは触らない。
var CACHE = 'ikkatsu-v24';
var ASSETS = ['./', 'index.html', 'config.js?v=24', 'js/api.js?v=24', 'js/auth.js?v=24', 'js/app.js?v=24', 'js/camera.js?v=24', 'js/scores.js?v=24', 'js/jump.js?v=24', 'js/update.js?v=24', 'js/mdview.js?v=24', 'js/dash.js?v=24', 'css/app.css?v=24',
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

  // 画面のファイルはまずネットから（更新がすぐ届くように）。つながらないときだけキャッシュを使う。
  // cache: 'no-cache' = ブラウザのHTTPキャッシュ（Pages は10分）をそのまま使わず、毎回サーバーに更新を確かめる
  e.respondWith(fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(function (res) {
    if (res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req.mode === 'navigate' ? 'index.html' : req, copy); }); }
    return res;
  }).catch(function () {
    return caches.match(req.mode === 'navigate' ? 'index.html' : req);
  }));
});

// アプリ内の「更新」ボタンから：待機中なら今すぐ切り替える
self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});
