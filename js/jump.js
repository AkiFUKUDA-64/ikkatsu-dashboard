// ホームの「あなた待ち」をタップ → ☰メニューと同じ画面を開き、該当する項目まで移動して目立たせる。
// 画面を開くだけ。送信系（判断を送る・応募を承認など）はここからは一切呼ばない。
// 項目は dashboard_state.json の user_actions：{ label, project }
(function () {
  // project → 開くメニュー項目（index.html の ☰メニューのボタン）と、目立たせる項目の探し方
  var ROUTES = {
    meeting:      { page: '会議', list: 'meetList', find: meetingCard },
    sweep:        { page: '自動化', tab: 'sweep', list: 'swList' },
    report:       { page: '勉強', tab: 'report' },
    exam_predict: { page: '勉強', tab: 'ep' },
    grad:         { page: '院試', list: 'gradBody', find: firstCard('gradBody') },
    dev:          { page: '開発', list: 'devBody' },
    dashboard:    { page: '開発', list: 'devBody' },
    focus:        { page: '自動化', tab: 'list', list: 'autoList', find: autoCard },
    lms:          { page: '自動化', tab: 'list', list: 'autoList', find: autoCard },
    infra:        { page: '自動化', tab: 'list', list: 'autoList', find: autoCard },
    meal:         { page: '自動化', tab: 'list', list: 'autoList', find: autoCard }
  };

  function meetingNum(label) { var m = String(label).match(/#\s*(\d+)/); return m ? m[1] : ''; }
  function meetingCard(item) {
    var n = meetingNum(item.label);
    return n ? document.getElementById('mt' + n) : null;
  }
  function firstCard(id) { return function () { var b = document.getElementById(id); return b && b.querySelector('section.card'); }; }
  // 自動化の一覧：項目名がラベルに含まれるカード
  function autoCard(item) {
    var cards = document.querySelectorAll('#autoList section.card');
    for (var i = 0; i < cards.length; i++) {
      var nm = (cards[i].querySelector('.name') || {}).textContent || '';
      if (nm && String(item.label).indexOf(nm) >= 0) return cards[i];
    }
    return null;
  }

  function route(item) {
    if (item && ROUTES[item.project]) return ROUTES[item.project];
    if (item && /会議/.test(item.label) && meetingNum(item.label)) return ROUTES.meeting;   // project が無い古い形
    return null;
  }

  function menuButton(r) {
    var sel = '#menu button[data-page="' + r.page + '"]' + (r.tab ? '[data-tab="' + r.tab + '"]' : ':not([data-tab])');
    return document.querySelector(sel);
  }

  var timer = null;
  function go(item) {
    var r = route(item), btn = r && menuButton(r);
    if (!btn) return false;
    clearInterval(timer);
    // 前回の中身が残っていると古い項目に飛ぶので、読み込み直す一覧は先に空にする（表示だけ）
    if (r.list && document.getElementById(r.list)) document.getElementById(r.list).innerHTML = '';
    btn.click();                 // ☰メニューで選んだのと同じ処理（画面を開いて読み込むだけ）
    window.scrollTo(0, 0);
    if (!r.find) return true;
    var tries = 0;
    timer = setInterval(function () {
      var el = r.find(item);
      if (el || ++tries > 60) {   // 最大 約12秒待つ
        clearInterval(timer);
        if (el) highlight(el);
      }
    }, 200);
    return true;
  }

  function highlight(el) {
    if (el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.remove('jump-hl'); void el.offsetWidth; el.classList.add('jump-hl');
    setTimeout(function () { el.classList.remove('jump-hl'); }, 4000);
  }

  window.Jump = { canGo: function (item) { var r = route(item); return !!(r && menuButton(r)); }, go: go };
})();
