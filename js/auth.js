// Google Identity Services でログイン → IDトークンをAPIに渡してセッション鍵をもらう。
(function () {
  var started = Date.now();

  function msg(cls, text) {
    var el = document.getElementById('loginMsg');
    el.className = cls; el.textContent = text || '';
  }

  function onCredential(resp) {
    msg('muted', 'ログインしています…');
    api('login', { credential: resp.credential })
      .then(function (d) {
        Session.set(d);
        msg('', '');
        window.App.start();
      })
      .catch(function (e) {
        msg('error', e.auth || e.message === 'login failed'
          ? 'ログインできませんでした。許可されたアカウントか確かめて、少し時間をおいてもう一度どうぞ。'
          : e.message);
      });
  }

  function init() {
    if (!(window.google && google.accounts && google.accounts.id)) {
      if (Date.now() - started > 15000) { msg('error', 'Googleのログインを読み込めませんでした。通信状況を確かめて、開き直してください。'); return; }
      setTimeout(init, 150);
      return;
    }
    google.accounts.id.initialize({
      client_id: window.APP_CONFIG.CLIENT_ID,
      callback: onCredential,
      auto_select: false,
      cancel_on_tap_outside: true,
      itp_support: true
    });
    google.accounts.id.renderButton(document.getElementById('gsiBtn'), {
      type: 'standard', theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill', locale: 'ja', width: 280
    });
  }

  function logout() {
    var done = function () {
      Session.clear();
      if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
      window.App.showLogin();
    };
    api('logout').then(done, done);
  }

  window.Auth = { init: init, logout: logout };
})();
