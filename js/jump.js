// ホームの「あなた待ち」をタップ → ☰メニューと同じ画面を開き、該当する項目まで移動して目立たせる。
// 画面を開くだけ。送信系（判断を送る・応募を承認など）はここからは一切呼ばない。
// 項目は dashboard_state.json の user_actions：{ label, project }
(function () {
  // project → 開くメニュー項目（index.html の ☰メニューのボタン）と、目立たせる項目の探し方
  var ROUTES = {
    sweep:        { page: '自動化', tab: 'sweep', list: 'seList', find: function () { return document.getElementById('seSection'); } },
    sweep_won:    { page: '自動化', tab: 'sweep', list: 'seList', find: sweepWonCard },
    textbook:     { openTextbook: true },
    grad:         { page: '院試', tab: 'checkin', list: 'gradBody', find: firstCard('gradBody') }
  };

  function sweepWonCard() {
    var sec = document.getElementById('seSection');
    if (sec && sec.tagName === 'DETAILS') sec.open = true;
    return document.querySelector('#seList .se-won, #seList .se-card.won') || sec;
  }
  function firstCard(id) { return function () { var b = document.getElementById(id); return b && b.querySelector('section.card'); }; }

  function route(item) {
    if (item && ROUTES[item.project]) return ROUTES[item.project];
    return null;
  }

  function menuButton(r) {
    if (r && r.openTextbook) return window.Textbook && typeof Textbook.open === 'function' ? true : null;
    var sel = '#menu button[data-page="' + r.page + '"]' + (r.tab ? '[data-tab="' + r.tab + '"]' : ':not([data-tab])');
    return document.querySelector(sel);
  }

  var timer = null;
  function go(item) {
    var r = route(item), btn = r && menuButton(r);
    if (!btn) return false;
    clearInterval(timer);
    if (r.openTextbook) {
      Textbook.open();
      return true;
    }
    // 前回の中身が残っていると古い項目に飛ぶので、読み込み直す一覧は先に空にする（表示だけ）
    if (r.list && document.getElementById(r.list)) document.getElementById(r.list).innerHTML = '';
    btn.click();                 // ☰メニューで選んだのと同じ処理（画面を開いて読み込むだけ）
    window.scrollTo(0, 0);
    if (r.find) settle(function () { return r.find(item); });
    return true;
  }

  // find() が要素を返し、その位置が 0.4 秒動かなくなってから一度だけスクロールして目立たせる
  function settle(find) {
    clearInterval(timer);
    // 読み込みが終わってカードが出て、位置が 0.4 秒動かなくなってから一度だけスクロールする。
    // 待っている間に自分でスクロール・タッチしたら、勝手には動かさない。
    var tries = 0, lastTop = null, still = 0, userMoved = false;
    var stop = function () { userMoved = true; };
    window.addEventListener('touchstart', stop, { once: true, passive: true });
    window.addEventListener('wheel', stop, { once: true, passive: true });
    timer = setInterval(function () {
      var el = find();
      if (++tries > 75) { finish(null); return; }          // 最大 約15秒待つ
      if (!el) { lastTop = null; still = 0; return; }
      var top = Math.round(el.getBoundingClientRect().top + window.pageYOffset);
      still = (top === lastTop) ? still + 1 : 0; lastTop = top;
      if (still >= 2) finish(el);
    }, 200);
    function finish(el) {
      clearInterval(timer);
      window.removeEventListener('touchstart', stop); window.removeEventListener('wheel', stop);
      if (el) highlight(el, !userMoved);
    }
  }

  // カードの上端を、固定ヘッダーのすぐ下に合わせる（カードが長くても上端基準。スムーズにはしない）
  function highlight(el, scroll) {
    if (scroll) {
      var hd = document.querySelector('header');
      var off = (hd ? hd.getBoundingClientRect().height : 0) + 8;
      var target = function () { return Math.max(0, el.getBoundingClientRect().top + window.pageYOffset - off); };
      window.scrollTo(0, target());
      // 念のため 0.7 秒後に一度だけ確かめ、何かでずれていたら直す（その間に触っていたら直さない）
      var touched = false, mark = function () { touched = true; };
      window.addEventListener('touchstart', mark, { once: true, passive: true });
      setTimeout(function () {
        window.removeEventListener('touchstart', mark);
        if (!touched && Math.abs(window.pageYOffset - target()) > 4) window.scrollTo(0, target());
      }, 700);
    }
    el.classList.remove('jump-hl'); void el.offsetWidth; el.classList.add('jump-hl');
    setTimeout(function () { el.classList.remove('jump-hl'); }, 4000);
  }

  window.Jump = { canGo: function (item) { var r = route(item); return !!(r && menuButton(r)); }, go: go, settle: settle };
})();
