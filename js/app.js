// 画面（いまはログインと「あなた待ち」だけの骨組み）
(function () {
  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function view(name) {
    ['bootView', 'loginView', 'homeView'].forEach(function (v) { $(v).classList.toggle('hidden', v !== name); });
    $('logoutBtn').classList.toggle('hidden', name !== 'homeView');
  }

  function showLogin(note) {
    view('loginView');
    $('loginNote').textContent = note || '';
    $('loginNote').classList.toggle('hidden', !note);
  }

  function loadWait() {
    var cnt = $('waitCount'), body = $('waitBody');
    body.className = 'muted'; body.textContent = '読み込み中…';
    api('user_actions').then(function (items) {
      cnt.textContent = items.length + '件';
      cnt.classList.toggle('zero', items.length === 0);
      if (!items.length) { body.textContent = 'いまあなた待ちのものはありません'; return; }
      body.className = '';
      body.innerHTML = '<ul>' + items.map(function (a) { return '<li>' + esc(a.label) + '</li>'; }).join('') + '</ul>';
    }).catch(function (e) {
      if (e.auth) { showLogin('ログインの期限が切れました。もう一度ログインしてください。'); return; }
      cnt.textContent = '!';
      body.className = 'error'; body.textContent = '読み込みに失敗しました: ' + e.message;
    });
  }

  function start() {
    var s = Session.get();
    if (!s) { showLogin(); return; }
    view('homeView');
    var d = new Date(s.exp);
    $('sessInfo').textContent = 'ログイン中（' + (d.getMonth() + 1) + '/' + d.getDate() + ' まで有効）';
    loadWait();
  }

  window.App = { start: start, showLogin: showLogin };

  document.addEventListener('DOMContentLoaded', function () {
    $('waitReload').addEventListener('click', loadWait);
    $('logoutBtn').addEventListener('click', function () { Auth.logout(); });
    Auth.init();
    start();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
  });
})();
