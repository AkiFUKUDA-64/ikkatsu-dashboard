// 振り分け（議題#058）：種別×重さ＋上書きチェックから、担当の「提案」を出すカード。
// ・規則表の正本は Drive（一括管理API の routing_rules が読んで返す。API 側で数分覚える。「更新」で読み直し）
//   読めない・壊れているときは古い規則で出さず「規則が読めません」。この端末には規則を覚えない
// ・担当は自動で決めない。第一担当／代替担当のどちらかを本人がタップして選ぶと、コピーできるようになる
// ・コピーを押した回だけ、API（routing_log）で記録を1行送る。選ぶだけでは送らない。送れなくてもコピーは止めない
// ・第一担当と違う担当を選んだときだけ理由欄（ボタン3つ＋自由記入100字まで・空でもよい）
// ・依頼内容の欄はこの端末の画面の中だけ（保存も送信もしない。記録にも入れない）
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var REASONS = ['上限が近い', '前の流れがある', '得意な方に回す'];
  var NOTE_MAX = 100;
  var data = null, seq = 0;
  var st = { type: '', weight: '', today: false, fixed: false, pick: '', reasons: [], note: '' };   // pick: 'primary' | 'alt' | ''

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function prep(j) {
    // 同じ種別×重さが2件以上あれば先の1件だけ使う
    var seen = {};
    j.rules = (j.rules || []).filter(function (r) {
      var k = r.type + '|' + r.weight;
      if (seen[k]) return false;
      seen[k] = true; return true;
    });
    return j;
  }

  function findRule() {
    if (!data || !st.type || !st.weight) return null;
    for (var i = 0; i < data.rules.length; i++) {
      var r = data.rules[i];
      if (r.type === st.type && r.weight === st.weight) return r;
    }
    return null;
  }
  function overrideRule(id) {
    var list = (data && data.override_rules) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  // 上書き fixed_context：「ClaudeアプリよりClaudeプロジェクトを優先」を候補の表示に当てる（提案の並べ替えだけ）
  function candidates(r) {
    var p = { name: r.primary, from: '' }, a = { name: r.alt, from: '' };
    if (st.fixed) {
      if (p.name === 'Claudeアプリ' && a.name === 'Claudeプロジェクト') {
        p = { name: 'Claudeプロジェクト', from: '規則どおりなら代替' };
        a = { name: 'Claudeアプリ', from: '規則どおりなら第一' };
      } else if (p.name === 'Claudeアプリ') {
        p = { name: 'Claudeプロジェクト', from: '規則どおりなら Claudeアプリ' };
      } else if (a.name === 'Claudeアプリ') {
        a = { name: 'Claudeプロジェクト', from: '規則どおりなら Claudeアプリ' };
      }
    }
    return { primary: p, alt: a };
  }

  function handoffKinds(h) {
    h = String(h || '');
    return { prompt: /プロンプト/.test(h), agenda: /議題/.test(h), relay: /リレー/.test(h) };
  }

  function resetPick() { st.pick = ''; st.reasons = []; st.note = ''; }

  // ---- 入力欄 ----
  function renderInputs() {
    var types = data.inputs.task_type, weights = data.inputs.weight;
    $('rtTypes').innerHTML = types.map(function (t) {
      return '<button type="button" class="rt-chip' + (st.type === t ? ' on' : '') + '" data-t="' + esc(t) + '" aria-pressed="' + (st.type === t) + '">' + esc(t) + '</button>';
    }).join('');
    $('rtWeights').innerHTML = weights.map(function (w) {
      return '<button type="button" class="rt-chip rt-seg' + (st.weight === w ? ' on' : '') + '" data-w="' + esc(w) + '" aria-pressed="' + (st.weight === w) + '">' + esc(w) + '</button>';
    }).join('');
    var t = overrideRule('today'), f = overrideRule('fixed_context');
    $('rtTodayWhen').textContent = t ? t.when : '期限が今日中';
    $('rtFixedWhen').textContent = f ? f.when : '固定文脈あり';
    $('rtTypes').querySelectorAll('[data-t]').forEach(function (b) {
      b.onclick = function () { st.type = b.dataset.t; resetPick(); renderInputs(); renderResult(); };
    });
    $('rtWeights').querySelectorAll('[data-w]').forEach(function (b) {
      b.onclick = function () { st.weight = b.dataset.w; resetPick(); renderInputs(); renderResult(); };
    });
  }

  // ---- 結果 ----
  function renderResult() {
    var box = $('rtResult'), r = findRule();
    if (!r) {
      box.innerHTML = '<div class="muted rt-empty">' + (st.type || st.weight ? (st.type ? '重さ' : '種別') + 'も選ぶと提案が出ます' : '種別と重さを選ぶと、担当の提案が出ます') + '</div>';
      return;
    }
    var c = candidates(r), k = handoffKinds(r.handoff);
    var cand = function (key, label, o) {
      var on = st.pick === key;
      return '<button type="button" class="rt-cand' + (on ? ' on' : '') + '" data-pick="' + key + '" aria-pressed="' + on + '">' +
        '<span class="rt-cl">' + label + (on ? '<span class="badge rt-pick">選択中</span>' : '') + (o.from ? '<span class="badge">上書き</span>' : '') + '</span>' +
        '<span class="rt-cn">' + esc(o.name) + '</span>' +
        (o.from ? '<span class="rt-cf muted">' + esc(o.from) + '</span>' : '') +
        '</button>';
    };
    var notes = [];
    if (r.caution) notes.push('<div class="rt-note"><span class="badge rt-warn">注意</span><span>' + esc(r.caution) + '</span></div>');
    if (st.today) {
      var t = overrideRule('today');
      notes.push('<div class="rt-note"><span class="badge">今日中</span><span>' + esc(t ? t.effect : '') + '</span></div>');
    }
    if (st.fixed) {
      var f = overrideRule('fixed_context');
      notes.push('<div class="rt-note"><span class="badge">固定文脈</span><span>' + esc(f ? f.effect : '') + '</span></div>');
    }
    var relays = '';
    if (k.relay && data.relays) {
      relays = '<div class="rt-relays">' + data.relays.map(function (x) {
        return '<div><b>' + esc(x.name) + '</b>　' + (x.steps || []).map(esc).join(' → ') + '</div>';
      }).join('') + '</div>';
    }
    var why = '「' + esc(r.type) + '」×「' + esc(r.weight) + '」の規則では、第一担当 ' + esc(r.primary) + '・代替 ' + esc(r.alt) + '。受け渡しは「' + esc(r.handoff) + '」。';
    var picked = st.pick ? c[st.pick].name : '';
    var differs = !!picked && picked !== c.primary.name;
    var copyBtns = [];
    if (k.prompt || (!k.agenda)) copyBtns.push('<button type="button" class="btn rt-btn" data-copy="prompt"' + (picked ? '' : ' disabled') + '>プロンプト雛形をコピー</button>');
    if (k.agenda) copyBtns.push('<button type="button" class="btn rt-btn' + (k.prompt ? ' secondary' : '') + '" data-copy="agenda"' + (picked ? '' : ' disabled') + '>「議題：」文面をコピー</button>');

    var reasonBox = '';
    if (differs) {
      reasonBox = '<div class="rt-reason">' +
        '<div class="rt-lbl">第一担当（' + esc(c.primary.name) + '）と違う理由（任意・空でもコピーできます）</div>' +
        '<div class="rt-chips">' + REASONS.map(function (x) {
          var on = st.reasons.indexOf(x) >= 0;
          return '<button type="button" class="rt-chip' + (on ? ' on' : '') + '" data-reason="' + esc(x) + '" aria-pressed="' + on + '">' + esc(x) + '</button>';
        }).join('') + '</div>' +
        '<textarea id="rtReasonNote" class="rt-memo" maxlength="' + NOTE_MAX + '" placeholder="自由記入（' + NOTE_MAX + '字まで）"></textarea>' +
        '<div id="rtReasonCount" class="rt-count muted"></div>' +
        '</div>';
    }

    box.innerHTML =
      '<div class="rt-head"><span class="badge">提案</span><span class="badge">' + esc(r.handoff) + '</span></div>' +
      '<div class="rt-cands">' + cand('primary', '第一担当', c.primary) + cand('alt', '代替担当', c.alt) + '</div>' +
      '<div class="rt-why"><span class="rt-lbl">理由</span>' + why + '</div>' +
      notes.join('') + relays + reasonBox +
      '<label class="rt-lbl rt-memo-l" for="rtMemo">依頼内容（任意・保存しません）</label>' +
      '<textarea id="rtMemo" class="rt-memo" placeholder="1行目が議題のタイトルになります"></textarea>' +
      '<div class="rt-copy">' + copyBtns.join('') + '</div>' +
      '<div id="rtCopyMsg" class="rt-copymsg muted" role="status">' + (picked ? esc(picked) + ' 向けにコピーします' : '担当をタップして選ぶとコピーできます（自動では決めません）') + '</div>' +
      '<div id="rtLogMsg" class="rt-logmsg muted" role="status"></div>';

    var memo = $('rtMemo');
    memo.value = renderResult.memo || '';
    memo.oninput = function () { renderResult.memo = memo.value; };
    var rn = $('rtReasonNote');
    if (rn) {
      rn.value = st.note;
      var count = function () { $('rtReasonCount').textContent = rn.value.length + ' / ' + NOTE_MAX; };
      rn.oninput = function () { st.note = rn.value.slice(0, NOTE_MAX); count(); };
      count();
    }
    box.querySelectorAll('[data-reason]').forEach(function (b) {
      b.onclick = function () {
        var x = b.dataset.reason, i = st.reasons.indexOf(x);
        if (i >= 0) st.reasons.splice(i, 1); else st.reasons.push(x);
        b.classList.toggle('on', i < 0); b.setAttribute('aria-pressed', String(i < 0));
      };
    });
    box.querySelectorAll('[data-pick]').forEach(function (b) {
      b.onclick = function () { var k2 = b.dataset.pick; var was = st.pick; resetPick(); st.pick = was === k2 ? '' : k2; renderResult(); };
    });
    box.querySelectorAll('[data-copy]').forEach(function (b) {
      b.onclick = function () {
        if (!st.pick) return;
        var text = b.dataset.copy === 'agenda' ? agendaText(r, picked) : promptText(r, picked);
        copy(text, function () { sendLog(r, c, picked, differs); });
      };
    });
  }

  function memoLines() {
    var v = String(renderResult.memo || '').trim();
    return { all: v, first: v.split('\n')[0].trim(), rest: v.split('\n').slice(1).join('\n').trim() };
  }

  function promptText(r, who) {
    var m = memoLines();
    return [
      '【依頼】' + (m.all || '（ここに依頼内容）'),
      '',
      '【種別・重さ】' + r.type + '／' + r.weight,
      '【背景・前提】',
      '【求める出力】',
      '【守ること】',
      '',
      '（' + who + ' 向け・振り分けカードの雛形）'
    ].join('\n');
  }

  function agendaText(r, who) {
    var m = memoLines();
    return [
      '議題：' + (m.first || '（タイトル）'),
      '背景・前提：' + (m.rest || ''),
      '決めてほしいこと：',
      '制約・条件：' + (r.caution || ''),
      '判断期限：' + (st.today ? '今日中' : ''),
      '（振り分け：' + r.type + '／' + r.weight + '・' + who + '）'
    ].join('\n');
  }

  // コピーできたときだけ onCopied（記録）を呼ぶ
  function copy(text, onCopied) {
    var done = function () { msg('コピーしました'); onCopied(); };
    var fallback = function () {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      if (ok) done(); else msg('コピーできませんでした');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  }
  function msg(t) { var el = $('rtCopyMsg'); if (el) el.textContent = t; }
  function logMsg(t, bad) { var el = $('rtLogMsg'); if (el) { el.textContent = t; el.classList.toggle('rt-logbad', !!bad); } }

  function newId() {
    var a = new Uint8Array(12);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return 'rt' + Date.now().toString(36) + Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  // 記録（コピーの裏で。1回だけ同じ id でやり直す。失敗しても小さく知らせるだけ）
  function sendLog(r, c, picked, differs) {
    var req = {
      id: newId(), type: r.type, weight: r.weight, today: st.today, fixed: st.fixed,
      primary: c.primary.name, picked: picked, pick: st.pick,
      reasons: differs ? st.reasons.slice() : [], note: differs ? String(st.note || '').trim().slice(0, NOTE_MAX) : '',
      rulesVersion: data && data.version != null ? String(data.version) : '',
      appVersion: typeof APP_VERSION === 'string' ? APP_VERSION : ''   // 画面の版（台帳 rev は API が書くときに付ける）
    };
    var mine = ++seq;
    logMsg('記録を送っています…');
    var attempt = function (n) {
      return window.api('routing_log', req).then(function (d) {
        if (d && d.ok === false) throw new Error(d.error || '記録できませんでした');
        return d;
      }).catch(function (e) {
        if (n > 0 && !e.auth) return new Promise(function (ok) { setTimeout(ok, 1500); }).then(function () { return attempt(n - 1); });
        throw e;
      });
    };
    attempt(1).then(function () {
      if (mine === seq) logMsg('記録しました');
    }, function (e) {
      if (mine === seq) logMsg('記録は送れませんでした（コピーはできています）: ' + e.message, true);
    });
  }

  function failed(err) {
    data = null;   // 古い規則で出さない
    $('rtTypes').innerHTML = ''; $('rtWeights').innerHTML = '';
    $('rtResult').innerHTML = '<div class="error">規則が読めません</div><div class="muted rt-errdetail">' + esc(String(err && err.message || '').replace(/^規則が読めません:\s*/, '')) + '</div>';
    $('rtNote').textContent = '';
    $('rtSummary').textContent = '「更新」で読み直せます';
  }

  function load(force) {
    var box = $('rtResult');
    if (!data) box.innerHTML = '<div class="muted rt-empty">読み込み中…</div>';
    $('rtSummary').textContent = '規則を読み込み中…';
    return window.api('routing_rules', {}, { force: force === true }).then(function (j) {
      data = prep(j);
      if (data.inputs.task_type.indexOf(st.type) < 0) { st.type = ''; resetPick(); }
      if (data.inputs.weight.indexOf(st.weight) < 0) { st.weight = ''; resetPick(); }
      $('rtNote').textContent = data.note || '';
      $('rtSummary').textContent = '規則 v' + data.version + '・' + (data.updated || '') + ' 更新' + (data.agenda ? '・議題#' + data.agenda : '') + '（Drive の規則表）';
      renderInputs(); renderResult();
    }, function (err) {
      if (err && err.auth && window.App) { App.showLogin('ログインの期限が切れました。もう一度ログインしてください。'); return; }
      failed(err);
    });
  }

  function open() { load(false); }

  document.addEventListener('DOMContentLoaded', function () {
    $('rtToday').onchange = function () { st.today = this.checked; if (data) renderResult(); };
    $('rtFixed').onchange = function () { st.fixed = this.checked; resetPick(); if (data) renderResult(); };
    $('rtReload').onclick = function () { load(true); };
  });

  window.Route = { open: open, _state: st, _find: findRule, _cands: candidates };
})();
