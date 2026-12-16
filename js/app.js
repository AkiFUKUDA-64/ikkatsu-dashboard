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
    openFromLink();                           // 集中ガードの研究所から来たリンク（?open= ／ ?jump=）
  }

  // 集中ガードの研究所から（v63〜）：?open=画面&tab=タブ（☰メニューのボタン）／?open=camera（ホームのカメラ）／?jump=project&label=…（あなた待ちの行と同じ js/jump.js）。
  // 開く画面を覚えてアドレスから消し、ログインが済んだら（start）開く。画面を開くだけで、送信は一切しない
  var LINK_KEY = 'fg_open';
  (function () {
    var q = location.search;
    if (!/[?&](open|jump)=/.test(q)) return;
    var get = function (k) { var m = q.match(new RegExp('[?&]' + k + '=([^&]*)')); return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : ''; };
    try { sessionStorage.setItem(LINK_KEY, JSON.stringify({ open: get('open'), tab: get('tab'), jump: get('jump'), label: get('label') })); } catch (e) {}
    history.replaceState(null, '', location.pathname);
  })();
  function openFromLink() {
    var o = null;
    try { o = JSON.parse(sessionStorage.getItem(LINK_KEY) || 'null'); sessionStorage.removeItem(LINK_KEY); } catch (e) {}
    if (!o) return;
    if (o.jump) { if (window.Jump) Jump.go({ project: o.jump, label: o.label || '' }); return; }
    if (o.open === 'camera') {
      var card = $('camOpen') && $('camOpen').closest('section');
      if (card) { card.scrollIntoView({ block: 'start' }); card.classList.remove('jump-hl'); void card.offsetWidth; card.classList.add('jump-hl'); }
      return;
    }
    var btns = document.querySelectorAll('#menu button[data-page]');
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      if (b.dataset.page === o.open && (b.dataset.tab || '') === (o.tab || '')) { b.click(); window.scrollTo(0, 0); return; }
    }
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
