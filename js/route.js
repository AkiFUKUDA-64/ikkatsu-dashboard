// 振り分け（議題#058 Phase1）：種別×重さ＋上書きチェックから、担当の「提案」を出すだけの読み取り専用カード。
// ・規則の正本は data/routing_rules.json（この画面は読むだけ。書き込み・自動起動・ログは無し）
// ・担当は自動で決めない。第一担当／代替担当のどちらかを本人がタップして選ぶと、コピーできるようになる
// ・依頼内容の欄はこの端末の画面の中だけ（保存も送信もしない）
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var RULES_URL = 'data/routing_rules.json?v=' + String(APP_VERSION).replace(/^v/, '');
  var data = null, loading = null;
  var st = { type: '', weight: '', today: false, fixed: false, pick: '' };   // pick: 'primary' | 'alt' | ''

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function load() {
    if (data) return Promise.resolve(data);
    if (loading) return loading;
    loading = fetch(RULES_URL, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      // 同じ種別×重さが2件以上あれば先の1件だけ使う
      var seen = {};
      j.rules = (j.rules || []).filter(function (r) {
        var k = r.type + '|' + r.weight;
        if (seen[k]) return false;
        seen[k] = true; return true;
      });
      data = j; return j;
    });
    loading.catch(function () { loading = null; });
    return loading;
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

  // ---- 入力欄 ----
  function renderInputs() {
    var types = data.inputs.task_type, weights = data.inputs.weight;
    $('rtTypes').innerHTML = types.map(function (t) {
      return '<button type="button" class="rt-chip' + (st.type === t ? ' on' : '') + '" data-t="' + esc(t) + '" aria-pressed="' + (st.type === t) + '">' + esc(t) + '</button>';
    }).join('');
    $('rtWeights').innerHTML = weights.map(function (w) {
      return '<button type="button" class="rt-seg' + (st.weight === w ? ' on' : '') + '" data-w="' + esc(w) + '" aria-pressed="' + (st.weight === w) + '">' + esc(w) + '</button>';
    }).join('');
    var t = overrideRule('today'), f = overrideRule('fixed_context');
    $('rtTodayWhen').textContent = t ? t.when : '期限が今日中';
    $('rtFixedWhen').textContent = f ? f.when : '固定文脈あり';
    $('rtTypes').querySelectorAll('[data-t]').forEach(function (b) {
      b.onclick = function () { st.type = b.dataset.t; st.pick = ''; renderInputs(); renderResult(); };
    });
    $('rtWeights').querySelectorAll('[data-w]').forEach(function (b) {
      b.onclick = function () { st.weight = b.dataset.w; st.pick = ''; renderInputs(); renderResult(); };
    });
  }

  // ---- 結果 ----
  function renderResult() {
    var box = $('rtResult'), r = findRule();
    if (!r) {
      box.innerHTML = '<div class="rt-empty">' + (st.type || st.weight ? (st.type ? '重さ' : '種別') + 'も選ぶと提案が出ます' : '種別と重さを選ぶと、担当の提案が出ます') + '</div>';
      return;
    }
    var c = candidates(r), k = handoffKinds(r.handoff);
    var cand = function (key, label, o) {
      var on = st.pick === key;
      return '<button type="button" class="rt-cand' + (on ? ' on' : '') + '" data-pick="' + key + '" aria-pressed="' + on + '">' +
        '<span class="rt-cl">' + label + (on ? '<span class="rt-pill pick">選択中</span>' : '') + (o.from ? '<span class="rt-pill ovr">上書き</span>' : '') + '</span>' +
        '<span class="rt-cn">' + esc(o.name) + '</span>' +
        (o.from ? '<span class="rt-cf">' + esc(o.from) + '</span>' : '') +
        '</button>';
    };
    var notes = [];
    if (r.caution) notes.push('<div class="rt-note"><span class="rt-pill warn">注意</span>' + esc(r.caution) + '</div>');
    if (st.today) {
      var t = overrideRule('today');
      notes.push('<div class="rt-note"><span class="rt-pill ovr">今日中</span>' + esc(t ? t.effect : '') + '</div>');
    }
    if (st.fixed) {
      var f = overrideRule('fixed_context');
      notes.push('<div class="rt-note"><span class="rt-pill ovr">固定文脈</span>' + esc(f ? f.effect : '') + '</div>');
    }
    var relays = '';
    if (k.relay && data.relays) {
      relays = '<div class="rt-relays">' + data.relays.map(function (x) {
        return '<div class="rt-relay"><b>' + esc(x.name) + '</b>' + x.steps.map(esc).join(' → ') + '</div>';
      }).join('') + '</div>';
    }
    var why = '「' + esc(r.type) + '」×「' + esc(r.weight) + '」の規則では、第一担当 ' + esc(r.primary) + '・代替 ' + esc(r.alt) + '。受け渡しは「' + esc(r.handoff) + '」。';
    var picked = st.pick ? c[st.pick].name : '';
    var copyBtns = [];
    if (k.prompt || (!k.agenda)) copyBtns.push('<button type="button" class="rt-btn" data-copy="prompt"' + (picked ? '' : ' disabled') + '>プロンプト雛形をコピー</button>');
    if (k.agenda) copyBtns.push('<button type="button" class="rt-btn' + (k.prompt ? ' sub' : '') + '" data-copy="agenda"' + (picked ? '' : ' disabled') + '>「議題：」文面をコピー</button>');

    box.innerHTML =
      '<div class="rt-head"><span class="rt-pill prop">提案</span><span class="rt-pill hand">' + esc(r.handoff) + '</span></div>' +
      '<div class="rt-cands">' + cand('primary', '第一担当', c.primary) + cand('alt', '代替担当', c.alt) + '</div>' +
      '<div class="rt-why"><span class="rt-lbl">理由</span>' + why + '</div>' +
      notes.join('') + relays +
      '<label class="rt-lbl rt-memo-l" for="rtMemo">依頼内容（任意・保存しません）</label>' +
      '<textarea id="rtMemo" class="rt-memo" placeholder="1行目が議題のタイトルになります"></textarea>' +
      '<div class="rt-copy">' + copyBtns.join('') + '</div>' +
      '<div id="rtCopyMsg" class="rt-copymsg" role="status">' + (picked ? esc(picked) + ' 向けにコピーします' : '担当をタップして選ぶとコピーできます（自動では決めません）') + '</div>';

    var memo = $('rtMemo');
    memo.value = renderResult.memo || '';
    memo.oninput = function () { renderResult.memo = memo.value; };
    box.querySelectorAll('[data-pick]').forEach(function (b) {
      b.onclick = function () { st.pick = st.pick === b.dataset.pick ? '' : b.dataset.pick; renderResult(); };
    });
    box.querySelectorAll('[data-copy]').forEach(function (b) {
      b.onclick = function () { copy(b.dataset.copy === 'agenda' ? agendaText(r, picked) : promptText(r, picked)); };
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

  function copy(text) {
    var done = function () { msg('コピーしました'); };
    var fallback = function () {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      msg(ok ? 'コピーしました' : 'コピーできませんでした');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  }
  function msg(t) { var el = $('rtCopyMsg'); if (el) el.textContent = t; }

  function open() {
    var box = $('rtResult');
    if (!data) box.innerHTML = '<div class="rt-empty">読み込み中…</div>';
    load().then(function () {
      $('rtNote').textContent = (data.note || '') + '（規則 v' + data.version + '・' + data.updated + ' 更新・議題#' + data.agenda + '）';
      renderInputs(); renderResult();
    }, function (err) {
      box.innerHTML = '<div class="rt-empty error">規則を読み込めませんでした: ' + esc(err.message) + '</div>';
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('rtToday').onchange = function () { st.today = this.checked; if (data) renderResult(); };
    $('rtFixed').onchange = function () { st.fixed = this.checked; st.pick = ''; if (data) renderResult(); };
  });

  window.Route = { open: open, _state: st, _find: findRule, _cands: candidates };
})();
