// アプリ内の「更新」：タスクキルしなくても新しい版にする。
// ・version.json（公開中の版）と APP_VERSION（いま動いている版）を比べる
// ・更新するときは Service Worker を更新 → 画面のキャッシュ（Cache Storage）を消す → 読み込み直す
// ・localStorage（ログイン・送信済みの記録など）は消さない
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var KEY = 'ikkatsu_update_from';   // 読み込み直したあとに結果を出すため（sessionStorage）

  // 待ちすぎない：ms 以内に終わらなければ先へ進む
  function within(ms, p) { return Promise.race([p, new Promise(function (res) { setTimeout(res, ms); })]); }

  function latest() {
    return within(8000, fetch('version.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return j && typeof j.v === 'string' ? j.v : null; })
      .catch(function () { return null; })).then(function (v) { return v || null; });
  }

  function toast(text) {
    var el = $('updToast');
    el.textContent = text; el.classList.remove('hidden');
    clearTimeout(toast.t); toast.t = setTimeout(function () { el.classList.add('hidden'); }, 4000);
  }

  function status(text) { var el = $('menuUpdMsg'); el.textContent = text || ''; el.classList.toggle('hidden', !text); }

  // SW を更新し、新しい SW が入ったら切り替わるのを少し待つ（最大 4 秒）
  function updateSW() {
    if (!('serviceWorker' in navigator)) return Promise.resolve();
    return within(5000, navigator.serviceWorker.getRegistration().then(function (reg) {
      if (!reg) return;
      return reg.update().catch(function () {}).then(function () {
        var w = reg.waiting || reg.installing;
        if (!w) return;
        return new Promise(function (res) {
          var done = false, fin = function () { if (!done) { done = true; res(); } };
          navigator.serviceWorker.addEventListener('controllerchange', fin, { once: true });
          if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          setTimeout(fin, 4000);
        });
      });
    }).catch(function () {}));
  }

  function clearCaches() {
    if (!window.caches) return Promise.resolve();
    return within(3000, caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return /^ikkatsu-/.test(k); }).map(function (k) { return caches.delete(k); }));
    }).catch(function () {}));
  }

  var running = false;
  function run() {
    if (running) return;
    running = true;
    status('更新を確認中…');
    $('menuUpdate').disabled = true;
    latest().then(function (v) {
      try { sessionStorage.setItem(KEY, APP_VERSION); } catch (e) {}
      return updateSW().then(clearCaches).then(function () { location.reload(); });
    });
  }

  // 読み込み直したあと：結果を出す
  function afterReload() {
    var from = null;
    try { from = sessionStorage.getItem(KEY); sessionStorage.removeItem(KEY); } catch (e) {}
    if (!from) return;
    toast(from === APP_VERSION ? '最新です（' + APP_VERSION + '）' : from + ' → ' + APP_VERSION + ' に更新しました');
  }

  // 開いたとき・ホームに戻ったとき・アプリに戻ったとき：新しい版があれば帯を出す
  function check() {
    latest().then(function (v) {
      $('updBar').classList.toggle('hidden', !(v && v !== APP_VERSION));
      if (v && v !== APP_VERSION) $('updBarText').textContent = '新しい版があります（' + APP_VERSION + ' → ' + v + '）';
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('menuUpdate').addEventListener('click', run);
    $('updBar').addEventListener('click', run);
    $('menuHome').addEventListener('click', check);
    $('back').addEventListener('click', check);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
    afterReload();
    check();
  });

  window.AppUpdate = { run: run, check: check };
})();
