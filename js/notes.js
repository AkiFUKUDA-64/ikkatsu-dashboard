// 勉強 > ノート・院試 > ノート：Notion のノート一覧と、ノート作成の依頼（依頼ファイルは API が作る。状態は読むだけ）
(function () {
  var st = { study: { data: null, busy: false }, grad: { data: null, busy: false } };
  var ID = {
    study: { body: 'ntStudyBody', msg: 'ntStudyMsg', sum: 'ntStudySum', form: 'ntSForm', btn: 'ntStudyNew' },
    grad: { body: 'ntGradBody', msg: 'ntGradMsg', sum: 'ntGradSum', form: 'ntGForm', btn: 'ntGradNew' }
  };
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return window.esc ? window.esc(s == null ? '' : s) : String(s); };
  function msg(kind, cls, text) { var el = $(ID[kind].msg); el.className = cls || 'muted'; el.textContent = text || ''; el.classList.toggle('hidden', !text); }

  function split(from, to, n) {
    var total = to - from + 1, base = Math.floor(total / n), rem = total % n, out = [], s = from;
    for (var i = 1; i <= n; i++) { var size = base + (i <= rem ? 1 : 0); out.push({ part: i, from: s, to: s + size - 1 }); s += size; }
    return out;
  }

  function load(kind, force) {
    var sum = $(ID[kind].sum);
    sum.className = 'muted'; sum.textContent = '読み込み中…';
    RUN.withForce(force === true)
      .withSuccessHandler(function (d) {
        st[kind].data = d;
        sum.textContent = (d.checkedAt || '') + ' 時点';
        render(kind);
        if (!$(ID[kind].form).classList.contains('hidden')) (kind === 'study' ? studyCheck : gradCheck)();
      })
      .withFailureHandler(function (e) { sum.className = 'error'; sum.textContent = '読み込みに失敗しました: ' + e.message; })
      .getNotes({ kind: kind });
  }

  // ---- 一覧（進み具合・Notion） ----
  function badge(r) {
    var cls = { wait_ep: 'wait', making: 'making', accept: 'wait', done: 'done' }[r.stage] || 'making';
    return '<span class="badge ' + cls + '">' + esc(r.stageLabel) + '</span>' + (r.shortage ? '<span class="badge short">素材不足</span>' : '');
  }
  function reqRow(r) {
    var label = r.kind === 'grad'
      ? (r.pageName || (r.subject + ' ' + r.section))
      : (r.part ? ('部' + r.part + (r.range ? ' ' + r.range.replace(/（.*$/, '') : '')) : (r.pageName || '部ページ'));
    var sub = [];
    if (r.state && r.state !== r.stageLabel) sub.push('状態: ' + r.state);
    if (r.updated) sub.push('更新 ' + r.updated);
    var link = r.stage === 'done' && r.pageUrl
      ? '<a href="' + esc(r.pageUrl) + '" target="_blank" rel="noopener" class="ntlink">ページを開く</a>'
      : (r.source === 'final' && r.fileUrl ? '<a href="' + esc(r.fileUrl) + '" target="_blank" rel="noopener" class="ntlink">確定稿を開く</a>' : '');
    var cancel = r.cancelable ? '<button type="button" class="mini del" data-ntcancel="' + esc(r.fileId) + '">取り消す</button>' : '';
    return '<div class="ntreq"><div class="body"><div class="cn">' + esc(label) + ' ' + badge(r) + '</div>' +
      (sub.length ? '<div class="cs">' + sub.map(esc).join('・') + '</div>' : '') + (link || cancel ? '<div class="gbtns">' + link + cancel + '</div>' : '') + '</div></div>';
  }
  function render(kind) {
    var d = st[kind].data, h = '';
    var reqs = d.requests || [];
    h += '<section class="card"><h2>依頼の進み具合 <span class="count' + (reqs.length ? '' : ' zero') + '">' + reqs.length + '件</span></h2>';
    if (!reqs.length) h += '<p class="muted" style="font-size:14px">進行中・最近完成した依頼はありません</p>';
    else if (kind === 'study') {
      var groups = {}, order = [];
      reqs.forEach(function (r) { var k = r.subject + '|' + r.testDate; if (!groups[k]) { groups[k] = []; order.push(k); } groups[k].push(r); });
      order.forEach(function (k) {
        var g = groups[k];
        h += '<div class="ntgroup"><div class="ntgh">' + esc(g[0].subject) + (g[0].testLabel ? '<span class="muted">（テスト ' + esc(g[0].testLabel) + '）</span>' : '') + '</div>' + g.map(reqRow).join('') + '</div>';
      });
    } else h += reqs.map(reqRow).join('');
    h += '</section>';
    var n = d.notion || {};
    h += '<section class="card"><h2>' + (kind === 'grad' ? '院試ノート' : 'オリジナルノート') + '（Notion）</h2>';
    if (n.missingKey) h += '<p class="error" style="font-size:14px">Notionのキーが未設定です（一括管理APIのスクリプトプロパティ NOTION_API_KEY）。依頼はできます。</p>';
    else if (!n.ok) h += '<p class="error" style="font-size:14px">Notion を読めませんでした: ' + esc(n.error || '') + '</p>';
    else if (!n.pages.length) h += '<p class="muted" style="font-size:14px">Notion のノートはまだありません</p>';
    else h += n.pages.map(function (p) {
      return '<a class="ntpage" href="' + esc(p.url) + '" target="_blank" rel="noopener"><div class="cn">' + esc(p.title) + '</div><div class="cs">最終編集 ' + esc(p.editedLabel || '') + '</div></a>';
    }).join('');
    h += '</section>';
    var body = $(ID[kind].body);
    body.innerHTML = h;
    body.querySelectorAll('button[data-ntcancel]').forEach(function (b) {
      b.onclick = function () {
        var r = reqs.filter(function (x) { return x.fileId === b.dataset.ntcancel; })[0];
        if (!r) return;
        askConfirm('「' + r.name + '」を取り消します。\n依頼ファイルは「取り消し済み」フォルダへ移します（消しません）。', '取り消す', function () {
          b.disabled = true; msg(kind, 'muted', '取り消し中…');
          RUN.withSuccessHandler(function (x) {
            if (!x || !x.ok) { b.disabled = false; msg(kind, 'error', (x && x.error) || '取り消せませんでした'); return; }
            msg(kind, 'ok', '「' + x.name + '」を取り消しました'); load(kind, true);
          }).withFailureHandler(function (e) { b.disabled = false; msg(kind, 'error', '取り消せませんでした: ' + e.message); }).cancelNoteRequest({ fileId: r.fileId });
        });
      };
    });
  }

  // ---- テスト対策フォーム ----
  function studyForm() {
    var d = st.study.data, tests = (d && d.tests) || [];
    var f = $(ID.study.form);
    if (!tests.length) { f.innerHTML = '<p class="muted" style="font-size:14px">テスト日程表に有効なテストがありません</p>'; return; }
    f.innerHTML =
      '<label class="field" for="ntSTest">科目</label><select id="ntSTest">' + tests.map(function (t) {
        return '<option value="' + esc(t.id) + '">' + esc(t.subject + ' ' + t.session + '・' + t.testLabel) + '</option>';
      }).join('') + '</select>' +
      '<div class="row2"><div><label class="field" for="ntSFrom">範囲 第◯回から</label><input type="number" id="ntSFrom" min="1" max="30" inputmode="numeric"></div>' +
      '<div><label class="field" for="ntSTo">第◯回まで</label><input type="number" id="ntSTo" min="1" max="30" inputmode="numeric"></div></div>' +
      '<label class="field" for="ntSParts">部の数</label><input type="number" id="ntSParts" min="1" max="6" value="3" inputmode="numeric">' +
      '<div id="ntSSplit" class="muted" style="font-size:13px;margin-top:4px"></div>' +
      (d.fixedParts ? '<div class="muted" style="font-size:13px;margin-top:2px">いまは ' + d.fixedParts + '部・第1回〜実施回で固定です（タスクを作る側が対応するまで）</div>' : '') +
      '<label class="check"><input type="checkbox" id="ntSUseEp" checked>予想問題を使う</label>' +
      '<div id="ntSEp" class="muted" style="font-size:13px"></div>' +
      '<label class="field" for="ntSMemo">メモ（任意・200字まで）</label><textarea id="ntSMemo" maxlength="200" rows="2"></textarea>' +
      '<div id="ntSNote" style="font-size:13px;margin:8px 0"></div>' +
      '<button type="button" class="btn" id="ntSSend">依頼する</button>';
    var reset = function () {
      var t = curTest();
      $('ntSFrom').value = 1; $('ntSTo').value = t ? t.kai : 14;
      if (d.fixedParts) $('ntSParts').value = d.fixedParts;
      studyCheck();
    };
    $('ntSTest').onchange = reset;
    ['ntSFrom', 'ntSTo', 'ntSParts', 'ntSUseEp'].forEach(function (id) { $(id).oninput = studyCheck; $(id).onchange = studyCheck; });
    $('ntSSend').onclick = studySend;
    if (d.fixedParts) ['ntSFrom', 'ntSTo', 'ntSParts'].forEach(function (id) { $(id).disabled = true; });
    reset();
  }
  function curTest() {
    var d = st.study.data, el = $('ntSTest');
    return el && d ? (d.tests || []).filter(function (t) { return t.id === el.value; })[0] : null;
  }
  function studyState() {
    var t = curTest(), d = st.study.data;
    if (!t) return null;
    var same = (d.requests || []).filter(function (r) { return r.kind === 'study' && r.subject === t.subject && r.testDate === t.testDate; });
    var open = same.filter(function (r) { return r.source !== 'schedule' && r.stage !== 'done'; });
    var hasDone = !open.length && (same.some(function (r) { return r.stage === 'done'; }) || !!(t.partStatus === '完成' || t.hasFinal));
    var from = parseInt($('ntSFrom').value, 10), to = parseInt($('ntSTo').value, 10), parts = parseInt($('ntSParts').value, 10);
    var err = '';
    if (!(from >= 1 && to >= from && to <= 30)) err = '範囲を確かめてください（始め≦終わり、第30回まで）';
    else if (!(parts >= 1 && parts <= 6)) err = '部の数は1〜6にしてください';
    else if (parts > to - from + 1) err = '部の数が回数より多くなっています';
    return { t: t, open: open, rebuild: hasDone, from: from, to: to, parts: parts, err: err,
      useEp: $('ntSUseEp').checked, waitEp: $('ntSUseEp').checked && !(t.ep && t.ep.exists) };
  }
  function studyCheck() {
    var s = studyState();
    if (!s) return;
    $('ntSSplit').textContent = s.err ? s.err : split(s.from, s.to, s.parts).map(function (p) { return '部' + p.part + ' 第' + p.from + '〜' + p.to + '回'; }).join('・');
    $('ntSSplit').className = s.err ? 'error' : 'muted';
    var ep = s.t.ep || {}, mat = s.t.materials || null;
    $('ntSEp').textContent = '予想問題：' + (ep.exists ? 'あり（作成日 ' + ep.created + '）' : 'なし' + (s.useEp ? '（予想問題の作成も同時に依頼し、届くまでノートは待ちます）' : '') + (ep.folder ? '' : '・予想問題/2026秋フォルダに科目が見つかりません')) +
      (mat && !mat.folder ? '・授業資料/2026秋フォルダに科目が見つかりません' : '');
    var note = $('ntSNote'), btn = $('ntSSend');
    if (s.open.length) {
      note.className = 'error';
      note.textContent = 'この科目＋テスト日は依頼が進行中です（' + s.open.map(function (r) { return '部' + r.part + ' ' + r.state; }).join('、') + '）。完成か取り消しまで送れません';
    } else if (s.rebuild) {
      note.className = 'muted';
      note.textContent = '完成済みの部ページがあります。作り直すと、旧ページは消さずに名前の頭に「(旧)」が付きます';
    } else { note.className = 'muted'; note.textContent = ''; }
    btn.textContent = s.rebuild ? '作り直す' : '依頼する';
    btn.disabled = !!(s.open.length || s.err || st.study.busy);
  }
  function studySend() {
    var s = studyState();
    if (!s || s.err || s.open.length || st.study.busy) return;
    var memo = $('ntSMemo').value.trim();
    if (memo.length > 200) { msg('study', 'error', 'メモは200字までです'); return; }
    var lines = [s.t.subject + '（テスト ' + s.t.testLabel + '）',
      '範囲 第' + s.from + '〜' + s.to + '回を ' + s.parts + ' 部に分けて' + (s.rebuild ? '作り直します。' : '依頼します。'),
      split(s.from, s.to, s.parts).map(function (p) { return '部' + p.part + ' 第' + p.from + '〜' + p.to + '回'; }).join('・')];
    if (s.waitEp) lines.push('予想問題の作成も同時に依頼します（届くまでノートは待ちます）。');
    else if (!s.useEp) lines.push('予想問題は使いません。');
    if (s.rebuild) lines.push('旧部ページは名前の頭に「(旧)」が付きます。');
    askConfirm(lines.join('\n'), s.rebuild ? '作り直す' : '依頼する', function () {
      st.study.busy = true; studyCheck(); msg('study', 'muted', '依頼中…');
      RUN.withSuccessHandler(function (r) {
        st.study.busy = false;
        if (!r || !r.ok) { msg('study', 'error', (r && r.error) || '依頼できませんでした'); studyCheck(); return; }
        msg('study', 'ok', r.duplicate ? '同じ依頼を ' + r.sentAt + ' に送っています（二重には作りません）' : '依頼しました（' + r.made.length + '件' + (r.waitEp ? '・予想問題待ち' : '') + '）');
        $('ntSMemo').value = '';
        $(ID.study.form).classList.add('hidden');
        load('study', true);
      }).withFailureHandler(function (e) { st.study.busy = false; msg('study', 'error', '依頼できませんでした: ' + e.message); studyCheck(); })
        .submitNoteStudy({ testId: s.t.id, from: s.from, to: s.to, parts: s.parts, useEp: s.useEp, memo: memo, rebuild: s.rebuild });
    });
  }

  // ---- 院試フォーム ----
  function gradForm() {
    var d = st.grad.data, fields = (d && d.fields) || ['論理回路', '微積分', '線形代数'];
    $(ID.grad.form).innerHTML =
      '<label class="field" for="ntGField">分野</label><select id="ntGField">' + fields.map(function (x) { return '<option value="' + esc(x) + '">' + esc(x) + '</option>'; }).join('') + '</select>' +
      '<div class="row2"><div><label class="field" for="ntGSection">章.節<span class="req">必須</span></label><input type="text" id="ntGSection" inputmode="decimal" placeholder="例：2.3"></div>' +
      '<div><label class="field" for="ntGTitle">節の名前<span class="req">必須</span></label><input type="text" id="ntGTitle" maxlength="60" placeholder="例：固有値"></div></div>' +
      '<label class="check"><input type="checkbox" id="ntGUseEp">予想問題を使う</label>' +
      '<label class="field" for="ntGMemo">メモ（任意・200字まで）</label><textarea id="ntGMemo" maxlength="200" rows="2"></textarea>' +
      '<div class="muted" style="font-size:13px;margin:6px 0">1回の依頼で1節。定義・定理の意味と条件、典型問題の手順、院試レベルの演習と解答を作ります</div>' +
      '<div id="ntGNote" style="font-size:13px;margin:8px 0"></div>' +
      '<button type="button" class="btn" id="ntGSend">依頼する</button>';
    ['ntGField', 'ntGSection', 'ntGTitle'].forEach(function (id) { $(id).oninput = gradCheck; $(id).onchange = gradCheck; });
    $('ntGSend').onclick = gradSend;
    gradCheck();
  }
  function gradVals() {
    return { field: $('ntGField').value, section: $('ntGSection').value.trim().replace(/[．。]/g, '.'), title: $('ntGTitle').value.trim(),
      useEp: $('ntGUseEp').checked, memo: $('ntGMemo').value.trim() };
  }
  function gradCheck() {
    if (!$('ntGField')) return;
    var v = gradVals(), d = st.grad.data, note = $('ntGNote');
    var open = ((d && d.requests) || []).filter(function (r) { return r.subject === v.field && r.section === v.section && r.stage !== 'done'; });
    var err = '';
    if (open.length) err = v.field + ' ' + v.section + ' は依頼が進行中です（' + open[0].state + '）';
    else if (v.section && !/^\d{1,2}(\.\d{1,2}){1,2}$/.test(v.section)) err = '章.節 は 2.3 のように数字で入れてください';
    note.className = err ? 'error' : 'muted'; note.textContent = err;
    $('ntGSend').disabled = !!(err || !v.section || !v.title || st.grad.busy);
  }
  function gradSend() {
    var v = gradVals();
    if (v.memo.length > 200) { msg('grad', 'error', 'メモは200字までです'); return; }
    askConfirm('院試ノート「' + v.field + ' ' + v.section + ' ' + v.title + '」を依頼します。' + (v.useEp ? '\n予想問題を使います。' : ''), '依頼する', function () {
      st.grad.busy = true; gradCheck(); msg('grad', 'muted', '依頼中…');
      RUN.withSuccessHandler(function (r) {
        st.grad.busy = false;
        if (!r || !r.ok) { msg('grad', 'error', (r && r.error) || '依頼できませんでした'); gradCheck(); return; }
        msg('grad', 'ok', r.duplicate ? '同じ依頼を ' + r.sentAt + ' に送っています（二重には作りません）' : '依頼しました（Muse 側の受け口ができるまで「受付待ち」です）');
        $(ID.grad.form).classList.add('hidden');
        load('grad', true);
      }).withFailureHandler(function (e) { st.grad.busy = false; msg('grad', 'error', '依頼できませんでした: ' + e.message); gradCheck(); })
        .submitNoteGrad(v);
    });
  }

  // ---- つなぎ ----
  ['study', 'grad'].forEach(function (kind) {
    $(ID[kind].btn).onclick = function () {
      var f = $(ID[kind].form), opening = f.classList.contains('hidden');
      f.classList.toggle('hidden', !opening);
      if (opening) { msg(kind, '', ''); (kind === 'study' ? studyForm : gradForm)(); }
    };
    $(kind === 'study' ? 'ntStudyReload' : 'ntGradReload').onclick = function () { msg(kind, '', ''); load(kind, true); };
  });
  window.Notes = { open: function (kind) { load(kind === 'grad' ? 'grad' : 'study'); } };
})();
