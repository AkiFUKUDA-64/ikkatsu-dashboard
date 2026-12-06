// APIの呼び出しとセッション鍵。
// ・text/plain で POST する（CORS のプリフライトを起こさない。GAS は OPTIONS に答えられないため）
// ・鍵は本文に入れる（Authorization ヘッダーは使えない）
// ・空の応答 = 鍵が無効 → ログインし直し
(function () {
  var STORE = 'ikkatsu_session';

  var Session = {
    get: function () {
      try {
        var s = JSON.parse(localStorage.getItem(STORE) || 'null');
        if (s && /^[0-9a-f]{96}$/.test(s.key) && s.exp > Date.now()) return s;
      } catch (e) {}
      localStorage.removeItem(STORE);
      return null;
    },
    set: function (s) { localStorage.setItem(STORE, JSON.stringify({ key: s.key, exp: s.exp })); },
    clear: function () { localStorage.removeItem(STORE); }
  };

  function authError() {
    var e = new Error('ログインが必要です');
    e.auth = true;
    return e;
  }

  function api(action, params) {
    var body = { action: action, params: params || {} };
    if (action !== 'login') {
      var s = Session.get();
      if (!s) return Promise.reject(authError());
      body.key = s.key;
    }
    return fetch(window.APP_CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'follow'
    }).then(function (r) { return r.text(); }, function () {
      throw new Error('サーバーにつながりませんでした（通信状況を確かめてください）');
    }).then(function (text) {
      if (!text) {
        if (action !== 'login') Session.clear();
        throw authError();
      }
      var j;
      try { j = JSON.parse(text); } catch (e) { throw new Error('サーバーの応答を読めませんでした'); }
      if (!j.ok) throw new Error(j.error || 'エラーが起きました');
      return j.data;
    });
  }

  window.Session = Session;
  window.api = api;
})();
