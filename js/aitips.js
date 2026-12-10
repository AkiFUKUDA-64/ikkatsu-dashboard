// AI活用カード：☰「AI活用」の 判定 / 保留 / 採用 / 不採用。
// ・判定：未判定カードを自分向け度の高い順に1枚ずつ。左=不採用、右=採用、上=保留（3回目に出たカードは上なし）
//   タップで裏返す（メリット・デメリット・元リンク）。戻すボタンで何枚でも戻せる。下に残り枚数
//   PC：判定タブを開いている間だけ ← → ↑ で判定、Z で戻す（入力欄に入力中は効かない）
// ・判定はすぐ次のカードへ進め、送信は裏で1件ずつ順に送る（失敗したらそのカードを先頭に戻して知らせる）
// ・採用したら裏で Gemini の実装メモを作らせる（待たない）
// ・一覧：タグで絞り込み・文字検索。採用は「会議に出す」で会議画面の発議フォームを下書き入りで開くだけ（送るのは本人の発議ボタン）
// ・カードの中身は外部の投稿なので、画面に出すときは必ず esc() を通す。リンクは https のものだけ
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var TAGS = ['Muse', 'Claude', 'Gemini'];
  var data = null;           // サーバーの最新（ai_tips）
  var queue = [];            // 判定画面の残り（先頭が今のカード）
  var undoStack = [];        // 戻す用：{card, d, done: Promise<at>}
  var chain = Promise.resolve();
  var tab = 'judge';
  var filt = { hold: { tag: '', q: '' }, adopt: { tag: '', q: '' }, reject: { tag: '', q: '' } };
  var proposeId = null;      // 会議フォームに下書きを入れたカード

  function e(s) { return window.esc ? esc(s) : String(s); }
  function link(u, text) {
    return /^https:\/\//.test(u || '') ? '<a href="' + e(u) + '" target="_blank" rel="noopener noreferrer">' + e(text || '元の投稿を開く') + '</a>' : '';
  }
  function tagsHtml(c) { return (c.tags || []).map(function (t) { return '<span class="ait-tag ait-' + e(t.toLowerCase()) + '">' + e(t) + '</span>'; }).join(''); }
  function stars(n) { n = Math.round(n || 0); return '<span class="ait-score" title="自分向け度 ' + n + '/5">' + '★★★★★'.slice(0, n) + '<i>' + '★★★★★'.slice(n) + '</i></span>'; }
  function msg(text, cls) { var m = $('aitMsg'); m.className = 'ait-msg ' + (cls || 'muted'); m.textContent = text; m.classList.toggle('hidden', !text); }

  // ---------- 読み込み ----------
  function load(force) {
    if (!force && data) { render(); return; }
    $('aitSummary').textContent = '読み込み中…';
    api('ai_tips', {}, { force: !!force }).then(function (d) {
      data = d;
      // 送信待ち・送信中の判定は、サーバー側がまだ未判定でも残りに入れない
      var busy = {}; undoStack.forEach(function (h) { if (!h.settled) busy[h.card.id] = 1; });
      queue = d.judge.filter(function (c) { return !busy[c.id]; });
      render();
    }, function (err) {
      if (err.auth && window.App) { App.showLogin('ログインの期限が切れました。もう一度ログインしてください。'); return; }
      $('aitSummary').textContent = '';
      msg('読み込みに失敗しました: ' + err.message, 'error');
    });
  }

  function summary() {
    if (!data) return '';
    var s = '判定待ち ' + queue.length + '件・保留 ' + data.hold.length + '件・採用 ' + data.adopt.length + '件・不採用 ' + data.reject.length + '件';
    if (data.pendingSummary) s += '（要約待ち ' + data.pendingSummary + '件）';
    var r = data.lastRun;
    if (r) s += '\n最後の収集: ' + (r.at || '').replace('T', ' ').slice(5, 16) + '（' + ({ ok: '成功', none: '該当なし', fail: '失敗' }[r.status] || r.status) + '）';
    return s + '　' + data.checkedAt + ' 時点';
  }

  function render() {
    $('aitSummary').textContent = summary();
    $('aitJudgeTab').classList.toggle('hidden', tab !== 'judge');
    $('aitListTab').classList.toggle('hidden', tab === 'judge');
    if (tab === 'judge') renderJudge(); else renderList(tab);
  }

  // ---------- 判定 ----------
  function renderJudge() {
    var c = queue[0], box = $('aitStack');
    $('aitLeft').textContent = data ? '残り ' + queue.length + '枚' : '';
    $('aitUndo').disabled = undoStack.length === 0;
    if (!data) { box.innerHTML = '<div class="ait-empty muted">読み込み中…</div>'; setBtns(null); return; }
    if (!c) { box.innerHTML = '<div class="ait-empty"><b>判定待ちのカードはありません</b><div class="muted">新しいカードは毎朝7時の収集のあとに届きます</div></div>'; setBtns(null); return; }
    box.innerHTML =
      '<div class="ait-card" id="aitCard" tabindex="0" aria-label="カード。タップで裏返す">' +
        '<div class="ait-face ait-front">' +
          '<div class="ait-top">' + tagsHtml(c) + (c.returned ? '<span class="ait-badge">保留から ' + (c.dec.holdCount + 1) + '回目</span>' : '') + stars(c.score) + '</div>' +
          '<h3>' + e(c.title) + '</h3>' +
          '<div class="ait-likes">♥ ' + e(c.likes) + (c.similar ? '　似た投稿 ' + e(c.similar) + '件' : '') + (c.source === 'official' ? '　公式' : c.source === 'manual' ? '　手動追加' : '') + '</div>' +
          '<p class="ait-body">' + e(c.content) + '</p>' +
          '<div class="ait-hint muted">タップで裏返す</div>' +
        '</div>' +
        '<div class="ait-face ait-back">' +
          '<h4>メリット</h4><ul>' + (c.merits.map(function (x) { return '<li>' + e(x) + '</li>'; }).join('') || '<li class="muted">なし</li>') + '</ul>' +
          '<h4>デメリット</h4><ul>' + (c.demerits.map(function (x) { return '<li>' + e(x) + '</li>'; }).join('') || '<li class="muted">なし</li>') + '</ul>' +
          '<div class="ait-links">' + link(c.url) + (c.noteUrl ? '　' + link(c.noteUrl, 'note を開く') : '') + '</div>' +
          '<div class="ait-meta muted">' + e(c.author) + '　' + e((c.postedAt || '').replace('T', ' ').slice(0, 16)) + '　#' + e(c.serial) + '</div>' +
        '</div>' +
        '<div class="ait-stamp" id="aitStamp"></div>' +
      '</div>';
    setBtns(c);
    bindDrag($('aitCard'), c);
  }

  function setBtns(c) {
    $('aitNo').disabled = $('aitYes').disabled = !c;
    $('aitHold').disabled = !c || c.noHold;
    $('aitHold').title = c && c.noHold ? '3回目なので保留できません' : '保留（7日後にまた出ます）';
    $('aitNoHoldNote').classList.toggle('hidden', !(c && c.noHold));
  }

  var LABEL = { adopt: '採用', reject: '不採用', hold: '保留' };
  function decide(d) {
    var c = queue[0];
    if (!c) return;
    if (d === 'hold' && c.noHold) { msg('このカードは3回目なので保留できません。左右どちらかで決めてください', 'error'); return; }
    queue.shift();
    var h = { card: c, d: d, settled: false };
    h.done = chain = chain.then(function () {
      return api('ai_tips_decide', { id: c.id, d: d });
    }).then(function (r) {
      h.settled = true;
      if (!r.ok) throw new Error(r.error);
      move(c, d, r.entry);
      if (r.needMemo) api('ai_tips_memo', { id: c.id }).then(function (m) { if (m && m.ok) { c.dec.memo = m.memo; if (tab === 'adopt') render(); } }, function () {});
      return r.entry.at;
    }).catch(function (err) {
      h.settled = true;
      var i = undoStack.indexOf(h); if (i >= 0) undoStack.splice(i, 1);
      if (!r_gone(err)) queue.unshift(c);
      msg('「' + c.title + '」の' + LABEL[d] + 'を記録できませんでした: ' + err.message, 'error');
      if (tab === 'judge') renderJudge();
      return null;
    });
    undoStack.push(h);
    msg(LABEL[d] + 'しました（Z または「戻す」で取り消し）', 'muted');
    renderJudge();
  }
  function r_gone(err) { return /もうありません/.test(err && err.message || ''); }

  /** 判定結果を手元の一覧へ反映する（読み直さない） */
  function move(c, d, entry) {
    if (!data) return;
    ['hold', 'adopt', 'reject'].forEach(function (k) { data[k] = data[k].filter(function (x) { return x.id !== c.id; }); });
    c.dec = entry || { d: '', holdCount: 0 };
    c.noHold = c.dec.holdCount >= 2; c.returned = false;
    if (d === 'hold') data.hold.unshift(c);
    if (d === 'adopt') data.adopt.push(c);
    if (d === 'reject') data.reject.unshift(c);
    $('aitSummary').textContent = summary();
  }

  function undo() {
    var h = undoStack.pop();
    if (!h) return;
    msg('戻しています…', 'muted');
    h.done.then(function (at) {
      if (!at) return null;   // 送れていなかった（先頭に戻し済み）
      return api('ai_tips_undo', { id: h.card.id, at: at }).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        move(h.card, '', r.entry);
        h.card.noHold = (r.entry.holdCount || 0) >= 2;
        h.card.returned = r.entry.d === 'hold';
        queue = queue.filter(function (x) { return x.id !== h.card.id; });
        queue.unshift(h.card);
        msg('「' + h.card.title + '」を戻しました', 'ok');
        if (tab === 'judge') renderJudge();
      });
    }).catch(function (err) {
      msg('戻せませんでした: ' + err.message, 'error');
    });
    renderJudge();
  }

  // スワイプ（指・マウス共通）。動きが小さければタップ＝裏返す
  function bindDrag(el, c) {
    var sx = 0, sy = 0, dx = 0, dy = 0, down = false, moved = false;
    var stamp = $('aitStamp');
    function dir() {
      if (Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'adopt' : 'reject';
      if (dy < -90 && Math.abs(dy) > Math.abs(dx) && !c.noHold) return 'hold';
      return '';
    }
    el.addEventListener('pointerdown', function (ev) {
      if (ev.target.closest('a')) return;
      down = true; moved = false; sx = ev.clientX; sy = ev.clientY; dx = dy = 0;
      el.setPointerCapture(ev.pointerId); el.classList.add('drag');
    });
    el.addEventListener('pointermove', function (ev) {
      if (!down) return;
      dx = ev.clientX - sx; dy = Math.min(ev.clientY - sy, 40);
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) moved = true;
      el.style.transform = 'translate(' + dx + 'px,' + dy + 'px) rotate(' + (dx / 20) + 'deg)';
      var d = dir();
      stamp.textContent = d ? LABEL[d] : ''; stamp.className = 'ait-stamp ' + d;
    });
    function end() {
      if (!down) return;
      down = false; el.classList.remove('drag');
      var d = dir();
      if (d) {
        el.style.transform = 'translate(' + (d === 'adopt' ? 600 : d === 'reject' ? -600 : 0) + 'px,' + (d === 'hold' ? -600 : dy) + 'px)';
        el.style.opacity = '0';
        setTimeout(function () { decide(d); }, 160);
      } else {
        el.style.transform = ''; stamp.textContent = ''; stamp.className = 'ait-stamp';
        if (!moved) el.classList.toggle('flip');
      }
    }
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', function () { moved = true; dx = dy = 0; end(); });
    el.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); el.classList.toggle('flip'); } });
  }

  // PC のキーボード：判定タブを開いているときだけ
  document.addEventListener('keydown', function (ev) {
    if (!isJudgeOpen() || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    var t = ev.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (!$('confirmBox').classList.contains('hidden')) return;
    var k = ev.key;
    if (k === 'ArrowLeft') { ev.preventDefault(); decide('reject'); }
    else if (k === 'ArrowRight') { ev.preventDefault(); decide('adopt'); }
    else if (k === 'ArrowUp') { ev.preventDefault(); decide('hold'); }
    else if (k === 'z' || k === 'Z') { ev.preventDefault(); undo(); }
  });
  function isJudgeOpen() {
    return tab === 'judge' && !$('aiPage').classList.contains('hidden') && !$('sub').classList.contains('hidden');
  }

  // ---------- 一覧（保留・採用・不採用） ----------
  function renderList(kind) {
    var f = filt[kind], all = data ? data[kind] : [];
    $('aitListTitle').textContent = { hold: '保留', adopt: '採用', reject: '不採用' }[kind];
    $('aitTagFilter').innerHTML = ['', 'Muse', 'Claude', 'Gemini'].map(function (t) {
      return '<button type="button" data-t="' + t + '" class="' + (f.tag === t ? 'on' : '') + '">' + (t || 'すべて') + '</button>';
    }).join('');
    $('aitTagFilter').querySelectorAll('button').forEach(function (b) { b.onclick = function () { f.tag = b.dataset.t; renderList(kind); }; });
    var q = $('aitSearch'); if (q.value !== f.q) q.value = f.q;
    var words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
    var list = all.filter(function (c) {
      if (f.tag && (c.tags || []).indexOf(f.tag) < 0) return false;
      var hay = [c.title, c.content, c.author, (c.merits || []).join(' '), (c.demerits || []).join(' '), c.dec && c.dec.memo].join(' ').toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    });
    var left = data ? data.proposeLeft : 0;
    var head = '';
    if (kind === 'adopt') head = '<div class="ait-quota ' + (left ? '' : 'zero') + '">AI活用から会議に出せるのは1日' + (data ? data.proposeLimit : 5) + '件まで：<b>今日はあと' + left + '件</b>' + (left ? '' : '（残りは会議待ち）') + '</div>';
    if (kind === 'hold') head = '<div class="muted small-note">保留は7日たつと判定に戻ります（3回目は保留できません）</div>';
    if (kind === 'reject') head = '<div class="muted small-note">不採用は30日で消えます</div>';
    var waitNo = 0;
    $('aitList').innerHTML = head + (list.length ? list.map(function (c) {
      var d = c.dec || {}, extra = '';
      if (kind === 'hold') extra = '<div class="muted">判定に戻る日: ' + e((d.holdUntil || '').slice(0, 10)) + '（保留 ' + e(d.holdCount) + '回目）</div>';
      if (kind === 'adopt') {
        waitNo++;
        extra = '<div class="ait-memo"><b>実装メモ（Gemini の下書き）</b>' +
          (d.memo ? '<pre>' + e(d.memo) + '</pre>' : '<div class="muted">' + (d.memoErr ? '作れませんでした: ' + e(d.memoErr) : '作成中か、まだありません') + '</div>') +
          '<button type="button" class="btn secondary small" data-act="memo" data-id="' + e(c.id) + '">' + (d.memo ? '作り直す' : '作る') + '</button></div>' +
          '<button type="button" class="btn small" data-act="propose" data-id="' + e(c.id) + '"' + (left ? '' : ' disabled') + '>' + (left ? '会議に出す（下書きを開く）' : '今日はあと0件') + '</button>' +
          (left ? '' : '<span class="ait-badge">会議待ち ' + waitNo + '番目</span>');
      }
      return '<details class="card ait-row"><summary><div class="ait-top">' + tagsHtml(c) + stars(c.score) + '</div><b>' + e(c.title) + '</b>' +
        '<div class="muted ait-rowmeta">♥ ' + e(c.likes) + '　' + e((d.at || '').slice(0, 10)) + ' 判定　#' + e(c.serial) + '</div></summary>' +
        '<p class="ait-body full">' + e(c.content) + '</p>' +
        '<div class="ait-md"><b>メリット</b><ul>' + c.merits.map(function (x) { return '<li>' + e(x) + '</li>'; }).join('') + '</ul>' +
        '<b>デメリット</b><ul>' + c.demerits.map(function (x) { return '<li>' + e(x) + '</li>'; }).join('') + '</ul></div>' +
        '<div class="ait-links">' + link(c.url) + (c.noteUrl ? '　' + link(c.noteUrl, 'note を開く') : '') + '</div>' + extra +
        '<button type="button" class="btn secondary small" data-act="reset" data-id="' + e(c.id) + '">判定に戻す</button></details>';
    }).join('') : '<section class="card muted">' + (all.length ? '条件に合うカードはありません' : 'まだありません') + '</section>');
    $('aitList').querySelectorAll('button[data-act]').forEach(function (b) {
      b.onclick = function () { listAction(kind, b.dataset.act, b.dataset.id, b); };
    });
  }

  function findIn(kind, id) { return (data[kind] || []).filter(function (c) { return c.id === id; })[0]; }

  function listAction(kind, act, id, btn) {
    var c = findIn(kind, id);
    if (!c) return;
    btn.disabled = true;
    if (act === 'reset') {
      api('ai_tips_decide', { id: id, d: 'reset' }).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        move(c, '', r.entry);
        c.noHold = (r.entry.holdCount || 0) >= 2;
        queue.unshift(c);
        msg('「' + c.title + '」を判定に戻しました', 'ok'); render();
      }).catch(function (err) { btn.disabled = false; msg('戻せませんでした: ' + err.message, 'error'); });
    } else if (act === 'memo') {
      btn.textContent = '作成中…';
      api('ai_tips_memo', { id: id, force: !!(c.dec && c.dec.memo) }).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        c.dec.memo = r.memo; c.dec.memoErr = ''; render();
      }).catch(function (err) { btn.disabled = false; btn.textContent = '作る'; msg(err.message, 'error'); });
    } else if (act === 'propose') {
      api('ai_tips_propose_draft', { id: id }).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        btn.disabled = false;
        openProposeForm(c, r);
      }).catch(function (err) { btn.disabled = false; msg(err.message, 'error'); });
    }
  }

  // 会議画面の発議フォームを下書き入りで開く（送信はしない）
  function openProposeForm(c, r) {
    var mb = document.querySelector('#menu button[data-page="会議"]');
    if (mb) mb.click();
    var set = function (id, v) { $(id).value = v || ''; };
    set('mpTitle', r.draft.title); set('mpBackground', r.draft.background); set('mpAsk', r.draft.ask);
    set('mpConstraints', r.draft.constraints); set('mpDeadline', '');
    proposeId = c.id;
    var b = $('mpFromAi');
    b.innerHTML = 'AI活用カード #' + e(c.serial) + '「' + e(c.title) + '」の下書きです。直してから「発議する」で送ってください（今日はあと' + e(r.left) + '件）。 <button type="button" class="linkbtn" id="mpFromAiCancel">下書きをやめる</button>';
    b.classList.remove('hidden');
    $('mpFromAiCancel').onclick = clearPropose;
    $('mpTitle').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function clearPropose() {
    proposeId = null;
    $('mpFromAi').classList.add('hidden');
    ['mpTitle', 'mpBackground', 'mpAsk', 'mpConstraints', 'mpDeadline'].forEach(function (id) { $(id).value = ''; });
  }

  /** dash.js の発議ボタンから呼ぶ：下書き元のカードがあれば ai_tips_propose（1日5件を確かめてから会議へ）で送る */
  function proposeSend(req) {
    var id = proposeId;
    return api('ai_tips_propose', Object.assign({ id: id }, req)).then(function (r) {
      if (r.ok) {
        proposeId = null; $('mpFromAi').classList.add('hidden');
        if (data) {
          data.adopt = data.adopt.filter(function (x) { return x.id !== id; });
          data.proposeLeft = r.left; data.proposedToday = data.proposeLimit - r.left;
        }
      }
      return r;
    });
  }

  // ---------- 手動追加（iPhone の共有 → ?aiadd=URL、または入力欄） ----------
  function manualAdd(url) {
    var out = $('aitAddMsg');
    out.className = 'muted'; out.textContent = '追加中…';
    return api('ai_tips_manual_add', { url: url }).then(function (r) {
      if (!r.ok) { out.className = 'error'; out.textContent = r.error; return; }
      out.className = 'ok';
      out.textContent = r.known ? 'このポストはもうカードになっているか、会議に出し済みです' :
        r.duplicate ? 'もう追加待ちに入っています' : '追加しました。次の収集（3時間以内）でカードになります';
      $('aitAddUrl').value = '';
    }, function (err) { out.className = 'error'; out.textContent = '追加できませんでした: ' + err.message; });
  }

  // ---------- 画面の切り替え ----------
  function open(t) {
    tab = t || 'judge';
    document.querySelectorAll('#aiTabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === tab); });
    msg('');
    if (!data) load(false); else render();
  }

  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('#aiTabs button').forEach(function (b) { b.onclick = function () { open(b.dataset.tab); }; });
    $('aitNo').onclick = function () { decide('reject'); };
    $('aitYes').onclick = function () { decide('adopt'); };
    $('aitHold').onclick = function () { decide('hold'); };
    $('aitUndo').onclick = undo;
    $('aitReload').onclick = function () { load(true); };
    $('aitSearch').oninput = function () { if (filt[tab]) { filt[tab].q = this.value; renderList(tab); } };
    $('aitAddBtn').onclick = function () { var u = $('aitAddUrl').value.trim(); if (u) manualAdd(u); };
  });

  // ?aiadd=URL（iPhone のショートカットから）：URL を覚えて、ログインが済んだら（afterStart）判定画面で追加する。
  // app.js の起動より先に読むため、DOMContentLoaded を待たずにここで読む
  (function () {
    var m = location.search.match(/[?&]aiadd=([^&]+)/);
    if (!m) return;
    try { sessionStorage.setItem('ait_add', decodeURIComponent(m[1])); } catch (er) {}
    history.replaceState(null, '', location.pathname);
  })();

  /** ログイン後（App.start）に呼ばれる：共有から来た URL があれば判定画面を開いて手動追加する（収集の待ち行列に入るだけ） */
  function afterStart() {
    var u = null;
    try { u = sessionStorage.getItem('ait_add'); sessionStorage.removeItem('ait_add'); } catch (er) {}
    if (!u) return;
    var b = document.querySelector('#menu button[data-page="AI活用"][data-tab="judge"]');
    if (b) b.click();
    $('aitAddUrl').value = u;
    $('aitAdd').open = true;
    manualAdd(u);
  }

  window.AiTips = { open: open, afterStart: afterStart, pendingId: function () { return proposeId; }, proposeSend: proposeSend, clearPropose: clearPropose };
})();
