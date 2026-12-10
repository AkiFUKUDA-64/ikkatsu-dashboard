// 画面の切り替え（起動中 / ログイン / ダッシュボード）とログアウト。
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var MAIN = ['bootView', 'loginView', 'home', 'sub'];

  function only(id) { MAIN.forEach(function (v) { $(v).classList.toggle('hidden', v !== id); }); }

  function showLogin(note) {
    if (window.Camera) Camera.close();
    only('loginView');
    $('menuBtn').classList.add('hidden');
    $('menu').classList.remove('open');
    $('loginNote').textContent = note || '';
    $('loginNote').classList.toggle('hidden', !note);
  }

  function start() {
    var s = Session.get();
    if (!s) { showLogin(); return; }
    only('home');
    $('menuBtn').classList.remove('hidden');
    var d = new Date(s.exp);
    $('sessInfo').textContent = 'ログイン中（' + (d.getMonth() + 1) + '/' + d.getDate() + ' まで有効）・画面 ' + APP_VERSION;
    loadHome();
    if (window.AiTips) AiTips.afterStart();   // iPhone の共有から来たポストのリンク（?aiadd=）
  }

  // 短いお知らせ（下の帯。4秒で消える）
  function note(text) {
    var el = $('updToast');
    if (!el) return;
    el.textContent = text; el.classList.remove('hidden');
    clearTimeout(note.t); note.t = setTimeout(function () { el.classList.add('hidden'); }, 4000);
  }

  window.App = { start: start, showLogin: showLogin, note: note };

  document.addEventListener('DOMContentLoaded', function () {
    // 「ルール」画面の表示名を1か所（config.js の RULES_LABEL）から入れる
    document.querySelectorAll('.rules-label').forEach(function (el) { el.textContent = RULES_LABEL; });
    $('menuVer').textContent = '画面 ' + APP_VERSION;   // ☰メニューの一番下に版を出す
    $('menuLogout').addEventListener('click', function () { $('menu').classList.remove('open'); Auth.logout(); });
    // ホーム（あなた待ち＋カメラ）に戻る。戻るたびに「あなた待ち」を読み直す
    $('menuHome').addEventListener('click', function () {
      $('menu').classList.remove('open');
      if (!Session.get()) { showLogin(); return; }
      only('home'); window.scrollTo(0, 0); loadHome();
    });
    Auth.init();
    start();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
  });
})();
