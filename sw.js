// Service Worker：この画面の静的ファイルだけキャッシュする。API（script.google.com など）やGoogleログインは触らない。
// v25〜：キャッシュを先に出して裏で更新する。
// ・?v= 付きのファイルは版ごとに別URLなので、キャッシュをそのまま使う（取り直さない）
// ・画面そのもの・manifest・アイコンはキャッシュをすぐ返し、裏でネットから取り直して入れ替える（次に開いたときに新しい版）
// ・version.json は「更新」の判定用なので毎回ネットから（触らない）
var CACHE = 'ikkatsu-v55';
var ASSETS = ['./', 'index.html', 'config.js?v=55', 'js/api.js?v=55', 'js/auth.js?v=55', 'js/app.js?v=55', 'js/camera.js?v=55', 'js/scores.js?v=55', 'js/jump.js?v=55', 'js/update.js?v=55', 'js/mdview.js?v=55', 'js/aitips.js?v=55', 'js/inbox.js?v=55', 'js/sweepposts.js?v=55', 'js/textbook.js?v=55', 'js/sweepentries.js?v=55', 'js/route.js?v=55', 'data/routing_rules.json?v=55', 'js/notes.js?v=55', 'js/dash.js?v=55', 'css/app.css?v=55',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', function (e) {
  // cache: 'reload' = ブラウザのHTTPキャッシュ（Pages は10分）を通さず、いまの版を入れる
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(ASSETS.map(function (u) { return new Request(u, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return /^ikkatsu-/.test(k) && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function keyOf(req) { return req.mode === 'navigate' ? 'index.html' : req; }

function fromNetwork(req) {
  return fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(function (res) {
    if (res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(keyOf(req), copy); }); }
    return res;
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;                         // API への POST は素通し
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;  // ほかのサイト（API・Googleログイン）は素通し
  if (/\/version\.json$/.test(url.pathname)) return;   // 版の確認は毎回ネット

  e.respondWith(caches.match(keyOf(req), { ignoreSearch: req.mode === 'navigate' }).then(function (hit) {
    if (hit) {
      if (!url.searchParams.has('v')) e.waitUntil(fromNetwork(req).catch(function () {}));
      return hit;
    }
    return fromNetwork(req).catch(function () { return caches.match(keyOf(req), { ignoreSearch: true }); });
  }));
});

// アプリ内の「更新」ボタンから：待機中なら今すぐ切り替える
self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});
