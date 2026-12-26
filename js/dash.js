// 一括管理ダッシュボードの画面（gas/ikkatsu-dashboard の index.html から移植）。
// サーバー呼び出しは RUN（js/api.js。google.script.run と同じ書き方で API のアクションを呼ぶ）。
// ログイン後に App.start() → loadHome() が呼ばれる。
// ---- メニュー ----
var menu = document.getElementById('menu');
// 見出し（自動化・勉強・院試）は押すと中の項目を開閉する。☰を開くたびに、今いる画面のグループだけ開いた状態に戻す
var menuGroups = [], curGroup = null;
(function () {
  var g = null;
  Array.prototype.forEach.call(menu.children, function (el) {
    if (el.classList.contains('mgroup')) {
      var name = el.textContent.trim();
      el.innerHTML = '<span class="mgname"></span><span class="mchev" aria-hidden="true">›</span>';
      el.firstChild.textContent = name;
      el.setAttribute('role', 'button'); el.tabIndex = 0;
      g = { head: el, items: [], name: name };
      menuGroups.push(g);
      el.onclick = function (gg) { return function () { setGroupOpen(gg, !gg.open); }; }(g);
      el.onkeydown = function (gg) { return function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setGroupOpen(gg, !gg.open); } }; }(g);
    } else if (g && el.classList.contains('msub')) {
      g.items.push(el);
    } else {
      g = null;
    }
  });
})();
function setGroupOpen(g, open) {
  g.open = open;
  g.head.classList.toggle('open', open);
  g.head.setAttribute('aria-expanded', open ? 'true' : 'false');
  g.items.forEach(function (b) { b.classList.toggle('mfold', !open); });
}
function resetMenuGroups() {
  menuGroups.forEach(function (g) { setGroupOpen(g, g.name === curGroup); });
}
resetMenuGroups();
document.getElementById('menuHome').addEventListener('click', function () { curGroup = null; });
document.getElementById('menuBtn').onclick = function (e) {
  e.stopPropagation();
  if (!menu.classList.contains('open')) resetMenuGroups();
  menu.classList.toggle('open');
};
document.addEventListener('click', function () { menu.classList.remove('open'); });
menu.onclick = function (e) { e.stopPropagation(); };   // 見出し（自動化・勉強）を押しても閉じない
menu.querySelectorAll('button[data-page]').forEach(function (b) {
  b.onclick = function () {
    var page = b.dataset.page;
    curGroup = b.classList.contains('msub') ? (b.dataset.group || page) : null;   // 運用台帳は「自動化」の中
    document.getElementById('subTitle').textContent = page;
    document.getElementById('genericPage').classList.toggle('hidden', ['勉強', '自動化', '会議', '運用台帳', '院試', '開発', 'AI活用'].indexOf(page) >= 0);
    document.getElementById('aiPage').classList.toggle('hidden', page !== 'AI活用');
    if (page === 'AI活用' && window.AiTips) AiTips.open(b.dataset.tab);
    document.getElementById('gradPage').classList.toggle('hidden', page !== '院試');
    document.getElementById('devPage').classList.toggle('hidden', page !== '開発');
    document.getElementById('studyPage').classList.toggle('hidden', page !== '勉強');
    document.getElementById('autoPage').classList.toggle('hidden', page !== '自動化');
    document.getElementById('meetPage').classList.toggle('hidden', page !== '会議');
    document.getElementById('ledgerPage').classList.toggle('hidden', page !== '運用台帳');
    if (page === '運用台帳' && window.Ledger) Ledger.open();
    // 自動化・勉強はメニューで選んだタブを開く（タブを開くと中身を読む）
    var tabsSel = { 勉強: '#studyTabs', 自動化: '#autoTabs', 院試: '#gradTabs' }[page];
    if (b.dataset.tab && tabsSel) document.querySelector(tabsSel + ' [data-tab=' + b.dataset.tab + ']').click();
    if (page === '会議') loadMeetings();
    if (page === '院試' || page === '開発') loadGradDev();
    document.getElementById('home').classList.add('hidden');
    document.getElementById('sub').classList.remove('hidden');
    menu.classList.remove('open');
  };
});
document.getElementById('back').onclick = function () {
  curGroup = null;
  document.getElementById('sub').classList.add('hidden');
  document.getElementById('home').classList.remove('hidden');
  if (window.Inbox) Inbox.load();
};

// ---- あなた待ち ----
function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function loadHome() {
  if (window.Inbox) Inbox.load();   // AI活用・ルール変更の提案・スワイプの山（js/inbox.js）
  RUN
    .withSuccessHandler(function (d) { renderHome(d.user_actions || []); })
    .withFailureHandler(function () {
      RUN.withSuccessHandler(renderHome).withFailureHandler(homeFailed).getUserActions();
    })
    .getBundle();
}
function homeFailed(err) {
  var body = document.getElementById('waitBody');
  body.className = 'error';
  body.textContent = '読み込みに失敗しました: ' + err.message;
  document.getElementById('waitCount').textContent = '!';
}
function renderHome(items) {
  if (window.Inbox) { Inbox.setActions(items); return; }   // 一覧は js/inbox.js が描く（AI活用・提案の行も足す）
  var cnt = document.getElementById('waitCount');
  var body = document.getElementById('waitBody');
  cnt.textContent = items.length + '件';
  cnt.classList.toggle('zero', items.length === 0);
  if (items.length === 0) {
    body.className = 'muted';
    body.textContent = 'いまあなた待ちのものはありません';
  } else {
    body.className = '';
    // タップで詳しい画面へ（js/jump.js。画面を開くだけで送信はしない）。行き先が無い種類はただの文字
    body.innerHTML = '<ul class="wait-list">' + items.map(function (a, i) {
      return window.Jump && Jump.canGo(a)
        ? '<li><button type="button" class="wait-go" data-i="' + i + '">' + esc(a.label) + '<span class="chev">›</span></button></li>'
        : '<li>' + esc(a.label) + '</li>';
    }).join('') + '</ul>';
    body.querySelectorAll('.wait-go').forEach(function (b) {
      b.onclick = function () { Jump.go(items[+b.dataset.i]); };
    });
  }
}

// ---- 勉強：予想問題 ----
function loadExamSubjects(force) {
  if (window.Textbook) Textbook.loadJobs();
  var sel = document.getElementById('epSubject'), out = document.getElementById('epResult');
  RUN.withForce(force === true)
    .withSuccessHandler(function (subjects) {
      var cur = sel.value;
      sel.innerHTML = '<option value="">選んでください</option>' + subjects.map(function (s) {
        return '<option value="' + esc(s.name) + '">' + esc(s.name) + '</option>';
      }).join('');
      sel.value = cur;
    })
    .withFailureHandler(function (err) {
      sel.innerHTML = '<option value="">読み込めませんでした</option>';
      if (out) { out.className = 'error'; out.textContent = '科目一覧の読み込みに失敗しました: ' + err.message; }
    })
    .getExamSubjects();
}

document.getElementById('epSend').onclick = function () {
  var btn = this, out = document.getElementById('epResult');
  var subject = document.getElementById('epSubject').value;
  if (!subject) { out.className = 'error'; out.textContent = '科目を選んでください'; return; }
  var monitor = document.getElementById('epMonitor').checked;
  var date = document.getElementById('epDate').value;
  askConfirm('予想問題の作成を依頼します。\n\n科目: ' + subject + (date ? '\n試験日: ' + date : '') +
    '\n作り方: ' + (monitor ? '高品質（モニター方式）' : 'APIで即作成') + '\n\nよいですか？', '作成を依頼する', function () {
  btn.disabled = true;
  out.className = 'muted'; out.textContent = '送信中…';
  RUN
    .withSuccessHandler(function (r) {
      btn.disabled = false;
      if (r.ok) {
        out.className = 'ok';
        out.textContent = '受け付けました: ' + r.subject + '（' + (r.mode === 'api' ? 'APIで即作成' : '高品質・モニター方式') +
          '）。完成すると Drive の「AI管理/予想問題」フォルダに保存されます。';
      } else {
        out.className = 'error'; out.textContent = r.error;
      }
    })
    .withFailureHandler(function (err) {
      btn.disabled = false;
      out.className = 'error'; out.textContent = '送信に失敗しました: ' + err.message;
    })
    .submitExamPredict({ subject: subject, test_date: date, monitor: monitor });
  });
};

// ---- 自動化 ----
function loadAutomations(force) {
  var sum = document.getElementById('autoSummary'), late = document.getElementById('autoLate');
  sum.className = 'muted'; sum.textContent = '読み込み中…';
  RUN.withForce(force === true)
    .withSuccessHandler(function (r) {
      late.textContent = '遅れ ' + r.lateCount + '件';
      late.classList.toggle('zero', r.lateCount === 0);
      sum.textContent = r.checkedAt + ' 時点（状態ファイル更新: ' + (r.updatedAt || '不明') + '）';
      var label = { late: '遅れ', ok: '正常', none: '−' };
      var statusLabel = { error: 'エラー', wait: '本人待ち', paused: '停止中', unknown: '記録なし' };
      var cardHtml = function (i) {
        var last = i.lastRun ? (esc(i.ago) + '（' + esc(i.lastRun) + '）') : '記録なし';
        var showStatus = i.status && i.status !== 'ok' && i.status !== i.judge;
        var stText = statusLabel[i.status] || i.status;
        if (i.status === 'error' && i.errorNote) stText += '（' + i.errorNote + '）';
        return '<section class="card auto ' + i.judge + '">' +
          '<div class="top"><span class="name">' + esc(i.name) + '</span>' +
          '<span class="badge ' + i.judge + '">' + (i.status === 'error' ? 'エラー' : label[i.judge]) + '</span></div>' +
          '<div class="meta">担当: ' + esc(i.owner || '−') + '<br>最後に動いた: ' + last +
          (i.nextAction ? '<br>次の予定: ' + esc(i.nextAction) : '') +
          (showStatus ? '<br><span class="warn">状態: ' + esc(stText) + '</span>' : '') +
          '</div></section>';
      };
      var bad = (r.items || []).filter(function (i) { return i.judge === 'late' || (i.status && i.status !== 'ok'); });
      var okItems = (r.items || []).filter(function (i) { return !(i.judge === 'late' || (i.status && i.status !== 'ok')); });
      var html = bad.map(cardHtml).join('');
      if (okItems.length) {
        html += '<details class="card gfold"><summary class="gfold-sum"><span>正常な自動化を表示（' + okItems.length + '件）</span></summary><div class="gfold-body">' +
          okItems.map(cardHtml).join('') + '</div></details>';
      }
      document.getElementById('autoList').innerHTML = html || '<p class="muted">自動化の項目がありません</p>';
    })
    .withFailureHandler(function (err) {
      sum.className = 'error'; sum.textContent = '読み込みに失敗しました: ' + err.message;
      late.textContent = '!';
    })
    .getAutomations();
}
document.getElementById('autoReload').onclick = function () { loadAutomations(true); };

// ---- 勉強：タブ切替（予想問題 / 成績確認） ----
document.querySelectorAll('#studyTabs button').forEach(function (b) {
  b.onclick = function () {
    var tab = b.dataset.tab;
    document.querySelectorAll('#studyTabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
    if (b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    document.getElementById('epTab').classList.toggle('hidden', tab !== 'ep');
    document.getElementById('gradeTab').classList.toggle('hidden', tab !== 'grade');
    document.getElementById('reportTab').classList.toggle('hidden', tab !== 'report');
    document.getElementById('noteTab').classList.toggle('hidden', tab !== 'note');
    if (tab === 'note' && window.Notes) Notes.open('study');
    if (tab === 'ep') loadExamSubjects();
    if (tab === 'grade' && !gState.data) loadGrades();
    if (tab === 'report') loadReports();
  };
});

// ---- 勉強：成績確認 ----
// GPA = Σ(点数×単位) ÷ Σ(評価の付いた科目の単位)。変換（4.0満点）は立命館式から各 -1（F は 0）
var GP = { 'A+': 5, 'A': 4, 'B': 3, 'C': 2, 'F': 0 };
var GRADE_ORDER = ['A+', 'A', 'B', 'C', 'F'];
var GRADE_COLOR = { 'A+': '#248a3d', 'A': '#0071e3', 'B': '#8944ab', 'C': '#c77700', 'F': '#d70015' };
var gState = { data: null, mode: 'r', sem: null };

function gPoint(g) { var p = GP[g]; return gState.mode === 'r' ? p : Math.max(p - 1, 0); }
function gMax() { return gState.mode === 'r' ? 5 : 4; }
function graded(c) { return c.grade != null && GP.hasOwnProperty(c.grade); }
function gSum(list) {
  var p = 0, u = 0;
  list.forEach(function (c) { if (graded(c)) { p += gPoint(c.grade) * c.credits; u += c.credits; } });
  return { p: p, u: u };
}
function gFmt(s) { return s.u > 0 ? (s.p / s.u).toFixed(2) : '—'; }
function credits(list, fn) { return list.filter(fn).reduce(function (a, c) { return a + c.credits; }, 0); }
function pct(n, d) { return d > 0 ? Math.min(100, n / d * 100) : 0; }
function seg(w, color) { return w > 0 ? '<span style="width:' + w + '%;background:' + color + '"></span>' : ''; }

function loadGrades() {
  var ld = document.getElementById('gradeLoading');
  ld.className = 'card muted'; ld.textContent = '読み込み中…';
  RUN
    .withSuccessHandler(function (d) {
      gState.data = d;
      if (!gState.sem) {
        // 最初は「履修中の科目がある学期」の手前＝成績が確定している最新の学期を開く
        var done = d.semesters.filter(function (s) { return s.courses.length && s.courses.every(graded); });
        gState.sem = (done.length ? done[done.length - 1] : d.semesters[0]).key;
      }
      ld.classList.add('hidden');
      var se = document.getElementById('gSrcErr');
      se.textContent = d.sourceError || '';
      se.classList.toggle('hidden', !d.sourceError);
      document.getElementById('gradeBody').classList.remove('hidden');
      renderGrades();
    })
    .withFailureHandler(function (err) {
      ld.className = 'card error'; ld.textContent = '読み込みに失敗しました: ' + err.message;
    })
    .getGrades();
}

document.querySelectorAll('#gradeMode button').forEach(function (b) {
  b.onclick = function () {
    gState.mode = b.dataset.mode;
    document.querySelectorAll('#gradeMode button').forEach(function (x) { x.classList.toggle('on', x === b); });
    if (gState.data) renderGrades();
  };
});

function renderGrades() {
  var d = gState.data, max = gMax();
  var all = [];
  d.semesters.forEach(function (s) { all = all.concat(s.courses); });

  // 累積GPA
  var cum = gSum(all);
  document.getElementById('gCum').textContent = gFmt(cum);
  document.getElementById('gCumMax').textContent = '/ ' + max.toFixed(1);
  document.getElementById('gGauge').style.width = (cum.u ? pct(cum.p / cum.u, max) : 0) + '%';
  document.getElementById('gCumNote').textContent = '評価の付いた ' + all.filter(graded).length + '科目・' + cum.u + '単位から計算';

  // 卒業までの進捗（修得＝F以外の評価付き、履修中＝評価なし）
  var req = d.requiredTotal;
  var earned = credits(all, function (c) { return graded(c) && c.grade !== 'F'; });
  var taking = credits(all, function (c) { return !graded(c); });
  var rest = Math.max(0, req - earned - taking);
  var progMini = document.getElementById('gProgMini');
  if (progMini) progMini.textContent = '修得 ' + earned + ' / ' + req + '単位';
  document.getElementById('gProgText').innerHTML =
    '修得 <b>' + earned + '</b> / ' + req + '単位（' + (earned / req * 100).toFixed(1) + '%）・履修中込み ' +
    (earned + taking) + '単位（' + ((earned + taking) / req * 100).toFixed(1) + '%）';
  var wE = pct(earned, req), wT = Math.min(100 - wE, pct(taking, req));
  document.getElementById('gProgBar').innerHTML = seg(wE, '#34c759') + seg(wT, '#7fb8f0');
  document.getElementById('gProgLegend').innerHTML =
    '<span><i class="dot" style="background:#34c759"></i>修得 ' + earned + '</span>' +
    '<span><i class="dot" style="background:#7fb8f0"></i>履修中 ' + taking + '</span>' +
    '<span><i class="dot" style="background:#e8e8ed"></i>残り ' + rest + '</span>';

  // 区分別
  function catHtml(c, lv) {
    var num = '修得 ' + c.earned + ' ・ 登録 ' + c.taking + (c.required != null ? ' / 必要 ' + c.required : '');
    var bar = c.required ? '<div class="bar">' + seg(pct(c.earned, c.required), '#34c759') +
      seg(Math.min(100 - pct(c.earned, c.required), pct(c.taking, c.required)), '#7fb8f0') + '</div>' : '';
    var self = '<div class="cat lv' + Math.min(lv, 2) + '"><div class="cname">' + esc(c.name) + '</div>' +
      '<div class="cnum">' + num + '</div>' + bar + '</div>';
    return self + (c.children || []).map(function (x) { return catHtml(x, lv + 1); }).join('');
  }
  document.getElementById('gCats').innerHTML = d.categories.map(function (c) { return catHtml(c, 0); }).join('');

  // 学期タブ
  document.getElementById('gSemTabs').innerHTML = d.semesters.map(function (s) {
    var st = s.courses.length && s.courses.every(graded) ? '成績確定済み' : '履修中';
    return '<button data-sem="' + esc(s.key) + '"' + (s.key === gState.sem ? ' class="on"' : '') + '>' +
      esc(s.name) + '（' + st + '）</button>';
  }).join('');
  document.querySelectorAll('#gSemTabs button').forEach(function (b) {
    b.onclick = function () { gState.sem = b.dataset.sem; renderGrades(); };
  });
  var sem = d.semesters.filter(function (s) { return s.key === gState.sem; })[0] || d.semesters[0];
  document.getElementById('gSem').innerHTML = semHtml(sem, cum);

  // フッター
  var rule = gState.mode === 'r'
    ? 'A+=5, A=4, B=3, C=2, F=0（立命館式）'
    : 'A+=4, A=3, B=2, C=1, F=0（立命館式から各 -1 で変換）';
  document.getElementById('gFoot').innerHTML =
    '計算方式：' + rule + '<br>GPA = Σ(点数×単位) ÷ Σ(評価の付いた科目の単位)<br>' + esc(d.asOf);
}

function semHtml(sem, cum) {
  var cs = sem.courses, gr = cs.filter(graded), open = cs.filter(function (c) { return !graded(c); });
  var s = gSum(cs);
  var earnedU = credits(gr, function (c) { return c.grade !== 'F'; });
  var regU = credits(cs, function () { return true; });
  var h = '<section class="card"><h2>' + esc(sem.name) + '</h2><div class="stats">' +
    '<div class="stat"><b>' + gFmt(s) + '</b>学期GPA</div>' +
    (open.length
      ? '<div class="stat"><b>' + regU + '</b>登録単位</div><div class="stat"><b>' + cs.length + '</b>科目</div>'
      : '<div class="stat"><b>' + earnedU + '</b>修得単位</div><div class="stat"><b>' + gr.length + '</b>科目</div>') +
    '</div>';

  // 評価内訳
  if (gr.length) {
    var cnt = {};
    gr.forEach(function (c) { cnt[c.grade] = (cnt[c.grade] || 0) + 1; });
    h += '<div class="bar thick" style="margin-top:14px">' + GRADE_ORDER.map(function (g) {
      return seg(pct(cnt[g] || 0, gr.length), GRADE_COLOR[g]);
    }).join('') + '</div><div class="legend">' + GRADE_ORDER.filter(function (g) { return cnt[g]; }).map(function (g) {
      return '<span><i class="dot" style="background:' + GRADE_COLOR[g] + '"></i>' + g + ' ' + cnt[g] + '科目</span>';
    }).join('') + '</div>';
  }
  h += '</section>';

  // 予測：残りの科目が全部同じ評価だったら
  if (open.length) {
    var openU = credits(open, function () { return true; });
    h += '<section class="card"><h2>予測</h2><div class="muted" style="font-size:14px;margin-bottom:6px">' +
      esc(sem.name) + 'の履修中 ' + openU + '単位が全部…なら累積GPA</div>' +
      ['A+', 'A', 'B'].map(function (g) {
        var v = (cum.p + gPoint(g) * openU) / (cum.u + openU);
        return '<div class="pred"><span>全部 ' + g + '</span><b>' + v.toFixed(2) + '</b></div>';
      }).join('') + '</section>';
  }

  // 科目一覧
  h += '<section class="card"><h2>科目一覧</h2>' + cs.map(function (c) {
    var badge = graded(c)
      ? '<span class="gb" style="background:' + GRADE_COLOR[c.grade] + '">' + esc(c.grade) + '</span>'
      : '<span class="gb taking">履修中</span>';
    return '<div class="course"><div><div class="cn">' + esc(c.name) + '</div>' +
      '<div class="cs">' + c.credits + '単位 ・ ' + esc(c.cls) + ' ・ ' + esc(c.cat) + '</div></div>' + badge + '</div>';
  }).join('') + '</section>';
  return h;
}

// ---- 院試・開発（見るだけ） ----
function loadGradDev(force) {
  ['grad', 'dev'].forEach(function (k) { setMsg(document.getElementById(k + 'Summary'), 'muted', '読み込み中…'); });
  RUN.withForce(force === true)
    .withSuccessHandler(renderGradDev)
    .withFailureHandler(function (err) {
      ['grad', 'dev'].forEach(function (k) {
        setMsg(document.getElementById(k + 'Summary'), 'error', '読み込みに失敗しました: ' + err.message);
      });
    })
    .getGradDev();
}
document.getElementById('gradReload').onclick = function () { loadGradDev(true); loadGradRecords(true); };

// ---- 院試：タブ切替（間違いの記録 / チェックイン / ルール / スコア） ----
var GRAD_PANES = { rec: 'gradRecTab', checkin: 'gradCheckinTab', rules: 'gradRulesTab', scores: 'gradScoresTab', note: 'gradNoteTab' };
document.querySelectorAll('#gradTabs button').forEach(function (b) {
  b.onclick = function () {
    var tab = b.dataset.tab;
    document.querySelectorAll('#gradTabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
    if (b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    Object.keys(GRAD_PANES).forEach(function (k) { document.getElementById(GRAD_PANES[k]).classList.toggle('hidden', k !== tab); });
    if (tab === 'rec') grOpen();
    if (tab === 'note' && window.Notes) Notes.open('grad');
    document.getElementById('gradFoot').classList.toggle('hidden', tab === 'note');
  };
});

// ---- 院試：間違いの記録（grad_records.json へ1件ずつ追記。最近の記録から1件ずつ編集・削除もできる） ----
var GR_SUBJ = { math: '線形代数', calc: '微積分', prog: 'プログラミング' };
var GR_HINT = { math: '例：1.3 例題2・問5', calc: '例：2.1 問3', prog: '例：ABC 269 B 答え見た' };
var gr = { subject: '', nonce: '', busy: false };
function grToday() {
  // 日本時間の今日（YYYY-MM-DD）
  var p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  var v = {}; p.forEach(function (x) { v[x.type] = x.value; });
  return v.year + '-' + v.month + '-' + v.day;
}
function grOpen() {
  var d = document.getElementById('grDate');
  if (!d.value || !gr.touchedDate) d.value = grToday();
  grRefresh();
  loadGradRecords();
}
function grRefresh() {
  var label = document.getElementById('grLabel');
  document.querySelectorAll('#grSubj button').forEach(function (b) { b.classList.toggle('on', b.dataset.s === gr.subject); });
  label.placeholder = gr.subject ? GR_HINT[gr.subject] : '科目を選んでください';
  document.getElementById('grSend').disabled = gr.busy || !gr.subject || !label.value.trim() || !document.getElementById('grDate').value;
}
function grChanged() { gr.nonce = ''; grRefresh(); }   // 中身が変わったら別の送信として扱う
document.querySelectorAll('#grSubj button').forEach(function (b) {
  b.onclick = function () { if (gr.busy) return; gr.subject = b.dataset.s; grChanged(); document.getElementById('grLabel').focus(); };
});
document.getElementById('grLabel').oninput = grChanged;
document.getElementById('grDate').oninput = function () { gr.touchedDate = true; grChanged(); };
document.getElementById('grSend').onclick = function () {
  if (gr.busy) return;
  var btn = this, out = document.getElementById('grResult');
  var req = { date: document.getElementById('grDate').value, subject: gr.subject, label: document.getElementById('grLabel').value.replace(/\s+/g, ' ').trim() };
  if (!req.subject || !req.label || !req.date) return;
  gr.busy = true; grRefresh();
  askConfirm('間違いの記録を追加します。\n\n日付: ' + req.date + '\n科目: ' + GR_SUBJ[req.subject] + '\n内容: ' + req.label, '記録する', function () {
    if (!gr.nonce) gr.nonce = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    req.nonce = gr.nonce;
    btn.textContent = '記録中…';
    setMsg(out, 'muted', '記録中…');
    RUN
      .withSuccessHandler(function (r) {
        gr.busy = false; btn.textContent = '記録する';
        if (!r || !r.ok) { setMsg(out, 'error', (r && r.error) || '記録できませんでした'); grRefresh(); return; }
        setMsg(out, 'ok', (r.duplicate ? '記録済みでした: ' : '記録しました: ') + r.entry.date + ' ' + GR_SUBJ[r.entry.subject] + '「' + r.entry.label + '」');
        document.getElementById('grLabel').value = '';
        gr.nonce = '';
        grRefresh();
        grApplyList(r.list);
      })
      .withFailureHandler(function (err) {
        // 届いたかどうか分からないので nonce は残す（同じ内容でもう一度押しても二重にならない）
        gr.busy = false; btn.textContent = '記録する';
        setMsg(out, 'error', '記録できたか確かめられませんでした: ' + err.message + '（もう一度押しても二重にはなりません）');
        grRefresh();
      })
      .gradRecordAdd(req);
  }, function () { gr.busy = false; grRefresh(); });
};
// 最近の記録：各行の「編集」で日付・科目・内容を直す／削除する。どの1件かは並び位置＋元の中身で API が照合する
var grRows = [], grEdit = { i: -1, subject: '', nonce: '', busy: false };
var GR_LIMIT = 15;
// 書き込みの応答に「書いたあとの一覧」（r.list）があればそれで描き直し、無ければ読み直す
function grApplyList(list) {
  if (list && list.ok) { DataCache.put('grad_records', { limit: GR_LIMIT }, list); renderGradRecords(list); }
  else loadGradRecords();
}
function loadGradRecords(force) {
  var el = document.getElementById('grList');
  RUN.withForce(force === true)
    .withSuccessHandler(renderGradRecords)
    .withFailureHandler(function (err) { el.className = 'error'; el.textContent = '読み込みに失敗しました: ' + err.message; })
    .getGradRecords({ limit: GR_LIMIT });
}
function renderGradRecords(r) {
  var el = document.getElementById('grList');
  if (!r || !r.ok) { el.className = 'error'; el.textContent = (r && r.error) || '読み込めませんでした'; return; }
  el.className = '';
  grRows = r.records;
  grEdit.i = -1;
  el.innerHTML = r.records.map(function (x, k) {
    return '<div class="grrow" data-k="' + k + '"><span class="grd">' + esc(x.date.slice(5).replace('-', '/')) + '</span><span class="badge">' +
      esc(GR_SUBJ[x.subject] || x.subject) + '</span><span class="grlb">' + esc(x.label) + '</span>' +
      '<button type="button" class="gred" data-k="' + k + '" aria-label="この記録を編集">編集</button></div>';
  }).join('') || '<span class="muted">まだありません</span>';
  if (r.total > r.records.length) el.innerHTML += '<div class="muted" style="font-size:12px;margin-top:4px">ほか ' + (r.total - r.records.length) + '件（編集できるのは表示中の記録）</div>';
}
document.getElementById('grList').addEventListener('click', function (e) {
  var b = e.target.closest('button');
  if (!b || grEdit.busy) return;
  if (b.classList.contains('gred')) return grEditOpen(Number(b.dataset.k));
  if (b.dataset.es) { grEdit.subject = b.dataset.es; grEditChanged(); return; }
  if (b.classList.contains('grecancel')) { grEditClose(); return; }
  if (b.classList.contains('gresave')) return grEditSave();
  if (b.classList.contains('gredel')) return grEditDelete();
});
function grEditOpen(k) {
  grEditClose();
  var x = grRows[k];
  if (!x) return;
  grEdit = { i: k, subject: GR_SUBJ[x.subject] ? x.subject : '', nonce: '', busy: false };
  var row = document.querySelector('#grList .grrow[data-k="' + k + '"]');
  var f = document.createElement('div');
  f.className = 'gredit';
  f.innerHTML = '<label class="grl">日付<input type="date" class="gre-date"></label>' +
    '<div class="tabs grsubj">' + Object.keys(GR_SUBJ).map(function (s) { return '<button type="button" data-es="' + s + '">' + GR_SUBJ[s] + '</button>'; }).join('') + '</div>' +
    '<label class="grl">内容<input type="text" class="gre-label" maxlength="200" autocomplete="off"></label>' +
    '<div class="gre-btns"><button type="button" class="btn gresave">変更を保存</button><button type="button" class="btn grecancel">やめる</button>' +
    '<button type="button" class="btn gredel">削除</button></div><div id="greMsg" class="muted"></div>';
  row.classList.add('editing');
  row.after(f);
  f.querySelector('.gre-date').value = x.date;
  f.querySelector('.gre-label').value = x.label;
  f.querySelector('.gre-date').oninput = grEditChanged;
  f.querySelector('.gre-label').oninput = grEditChanged;
  grEditRefresh();
}
function grEditClose() {
  var f = document.querySelector('#grList .gredit');
  if (f) f.remove();
  document.querySelectorAll('#grList .grrow.editing').forEach(function (r) { r.classList.remove('editing'); });
  grEdit = { i: -1, subject: '', nonce: '', busy: false };
}
function grEditForm() { return document.querySelector('#grList .gredit'); }
function grEditVals() {
  var f = grEditForm();
  return { date: f.querySelector('.gre-date').value, subject: grEdit.subject, label: f.querySelector('.gre-label').value.replace(/\s+/g, ' ').trim() };
}
function grEditChanged() { grEdit.nonce = ''; grEditRefresh(); }   // 中身が変わったら別の送信として扱う
function grEditRefresh() {
  var f = grEditForm();
  if (!f) return;
  var v = grEditVals(), x = grRows[grEdit.i];
  f.querySelectorAll('[data-es]').forEach(function (b) { b.classList.toggle('on', b.dataset.es === grEdit.subject); b.disabled = grEdit.busy; });
  var same = x && v.date === x.date && v.subject === x.subject && v.label === x.label;
  f.querySelector('.gresave').disabled = grEdit.busy || !v.date || !v.subject || !v.label || same;
  f.querySelector('.gredel').disabled = grEdit.busy;
  f.querySelector('.grecancel').disabled = grEdit.busy;
  f.querySelector('.gre-date').disabled = f.querySelector('.gre-label').disabled = grEdit.busy;
}
function grDesc(x) { return x.date + ' ' + (GR_SUBJ[x.subject] || x.subject) + '「' + x.label + '」'; }
/** 編集・削除の送信。照合のため元の中身 (match) と位置 (i) を一緒に送る */
function grEditSend(fn, req, doneText) {
  var msg = document.getElementById('greMsg'), x = grRows[grEdit.i];
  if (!grEdit.nonce) grEdit.nonce = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  req.i = x.i; req.match = { date: x.date, subject: x.subject, label: x.label }; req.nonce = grEdit.nonce;
  grEdit.busy = true; grEditRefresh();
  setMsg(msg, 'muted', '送信中…');
  RUN
    .withSuccessHandler(function (r) {
      grEdit.busy = false;
      if (!r || !r.ok) {
        if (r && r.stale) {   // 位置や中身がずれていた：何も書いていない。一覧を読み直す（フォームは閉じるので、上の結果欄に出す）
          setMsg(document.getElementById('grResult'), 'error', r.error);
          loadGradRecords();
          return;
        }
        setMsg(msg, 'error', (r && r.error) || 'できませんでした');
        grEditRefresh();
        return;
      }
      setMsg(document.getElementById('grResult'), 'ok', doneText);
      grApplyList(r.list);
    })
    .withFailureHandler(function (err) {
      // 届いたかどうか分からないので nonce は残す（もう一度押しても二重にならない）
      grEdit.busy = false;
      setMsg(msg, 'error', '届いたか確かめられませんでした: ' + err.message + '（もう一度押しても二重にはなりません）');
      grEditRefresh();
    })[fn](req);
}
function grEditSave() {
  var x = grRows[grEdit.i], v = grEditVals();
  if (!x || !v.date || !v.subject || !v.label) return;
  grEdit.busy = true; grEditRefresh();
  askConfirm('この記録を書き換えます。\n\n変更前: ' + grDesc(x) + '\n変更後: ' + grDesc(v), '変更する', function () {
    grEditSend('gradRecordEdit', { date: v.date, subject: v.subject, label: v.label }, '変更しました: ' + grDesc(v));
  }, function () { grEdit.busy = false; grEditRefresh(); });
}
function grEditDelete() {
  var x = grRows[grEdit.i];
  if (!x) return;
  grEdit.busy = true; grEditRefresh();
  askConfirm('この記録を削除します。削除は取り消せません。\n\n' + grDesc(x), '削除する', function () {
    grEditSend('gradRecordDelete', {}, '削除しました: ' + grDesc(x));
  }, function () { grEdit.busy = false; grEditRefresh(); });
}
document.getElementById('devReload').onclick = function () { loadGradDev(true); };

function gdSec(label, value) {
  return value ? '<div class="gd-sec"><div class="lbl">' + label + '</div>' + gdBullets(value) + '</div>' : '';
}
/** 文章を表示だけ箇条書きにする（中身は変えない）。「。」・改行・「／」で区切り、「残作業:」の後ろは「・」でも区切る。1項目ならそのまま */
function gdBullets(text) {
  var items = [];
  String(text).replace(/。/g, '。\n').split(/\n|／/).forEach(function (part) {
    part = part.trim();
    if (!part) return;
    var m = part.match(/^(残作業[:：])\s*(.+)$/);
    if (m && m[2].indexOf('・') >= 0) {
      items.push({ text: m[1], sub: m[2].split('・').map(function (x) { return x.trim(); }).filter(Boolean) });
    } else {
      items.push({ text: part, sub: [] });
    }
  });
  if (items.length === 1 && !items[0].sub.length) return '<div class="val">' + esc(items[0].text) + '</div>';
  return '<ul class="gd-list">' + items.map(function (it) {
    return '<li>' + esc(it.text) + (it.sub.length ? '<ul>' + it.sub.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') + '</li>';
  }).join('') + '</ul>';
}
function mtgHtml(m) {
  if (!m) return '';
  return '<span class="mtg' + (m.done ? '' : ' pending') + '">#' + esc(m.num) + (m.title ? ' ' + esc(m.title) : '') +
    (m.label ? '（' + esc(m.label) + '）' : '') + '</span>';
}

function renderGradDev(r) {
  var stamp = r.checkedAt + ' 時点（状態ファイル更新: ' + (r.updatedAt || '不明') + '）';
  setMsg(document.getElementById('gradSummary'), 'muted', stamp);
  setMsg(document.getElementById('devSummary'), 'muted', stamp);

  // 院試
  var g = r.grad, gh;
  if (!g) {
    gh = '<section class="card"><h2>院試</h2><p class="muted">院試の情報がまだ状態ファイルにありません</p></section>';
  } else {
    var label = { late: '遅れ', ok: '正常', none: '' }[g.judge];
    var last = g.lastCheckin ? esc(g.ago) + '（' + esc(g.lastCheckin) + '）'
                             : 'まだありません' + (g.nextAction ? '（' + esc(g.nextAction) + '）' : '');
    gh = '<section class="card auto ' + g.judge + '"><div class="top"><span class="name">' + esc(g.name) + '</span>' +
      (label ? '<span class="badge ' + g.judge + '">' + label + '</span>' : '') + '</div>' +
      '<div class="gd-sec"><div class="lbl">前回チェックイン</div><div class="val">' + last + '</div></div>' +
      gdSec('今の進み具合', g.summary) + gdSec('次の目標', g.nextGoal) +
      (g.detailUrl ? '<a class="btn" href="' + esc(g.detailUrl) + '" target="_blank" rel="noopener">学習計画表を開く</a>' : '') +
      '<div class="gd-meta">担当: ' + esc(g.owner || '−') + (g.nextAction ? '<br>次回: ' + esc(g.nextAction.replace(/^次回[:：]\s*/, '')) : '') +
      (g.status && g.status !== 'ok' && g.status !== g.judge ? '<br><span class="warn">状態: ' + esc(g.status) + '</span>' : '') + '</div></section>';
  }
  document.getElementById('gradBody').innerHTML = gh;
  // 勉強ルール・英語スコア（js/scores.js）はそれぞれのタブへ
  var rh = g && window.GradExtras ? GradExtras.rules(g) : '';
  document.getElementById('gradRulesBody').innerHTML = rh ||
    '<section class="card"><h2>勉強ルール</h2><p class="muted" style="margin:0">勉強ルールがまだ状態ファイルにありません</p></section>';
  document.getElementById('gradScoresBody').innerHTML = g && window.GradExtras ? GradExtras.scores(g) :
    '<section class="card"><h2>英語スコア</h2><p class="muted" style="margin:0">院試の情報がまだ状態ファイルにありません</p></section>';

  // 開発
  var dh = r.dev.map(function (it) {
    return '<section class="card"><h2>' + esc(it.name || '（名前なし）') + '</h2>' +
      gdSec('状態', it.status) + gdSec('次にやること', it.nextAction) +
      (it.meeting ? '<div class="gd-sec"><div class="lbl">関係する会議</div>' + mtgHtml(it.meeting) + '</div>' : '') +
      '<div class="gd-meta">担当: ' + esc(it.owner || '−') + ' ・ 更新: ' + esc(it.updated || '−') + '</div></section>';
  }).join('') || '<section class="card"><h2>開発</h2><p class="muted">開発中の項目はありません</p></section>';

  var b = r.build;
  if (b) {
    var days = b.daysLeft === null ? '' :
      b.daysLeft > 0 ? 'あと <span class="days' + (b.daysLeft <= 3 ? ' soon' : '') + '">' + b.daysLeft + '</span> 日' :
      b.daysLeft === 0 ? '<span class="days soon">今日</span> が締切' :
      '<span class="days soon">' + (-b.daysLeft) + '</span> 日過ぎています';
    dh += '<section class="card"><h2>' + esc(b.name) + '</h2>' +
      (b.deadline ? '<div style="font-size:15px">締切 ' + esc(b.deadline) + (days ? '　' + days : '') + '</div>' : '') +
      gdSec('残作業', b.nextAction) +
      (b.meetings.length ? '<div class="gd-sec"><div class="lbl">関係する会議</div>' + b.meetings.map(mtgHtml).join('') + '</div>' : '') +
      '<div class="gd-meta">担当: ' + esc(b.owner || '−') + '</div></section>';
  }
  document.getElementById('devBody').innerHTML = dh;
}

// ---- 確認ダイアログ（送信の前に必ず出す） ----
var confirmCb = null;
var confirmCancel = null;
// 前回の表示を出して裏で取り直している間（DataStale）は送らせない：古い内容を見て送るのを防ぐ
function askConfirm(msg, okLabel, cb, onCancel) {
  var stale = window.DataStale && DataStale();
  document.getElementById('confirmMsg').textContent = stale
    ? '最新の内容を読み込み中です。表示が更新されてから、もう一度押してください。' : msg;
  document.getElementById('confirmYes').textContent = okLabel || '送信する';
  document.getElementById('confirmYes').classList.toggle('hidden', !!stale);
  confirmCb = stale ? null : cb; confirmCancel = onCancel || null;
  document.getElementById('confirmBox').classList.remove('hidden');
}
function closeConfirm() { document.getElementById('confirmBox').classList.add('hidden'); confirmCb = null; confirmCancel = null; }
document.getElementById('confirmNo').onclick = function () { var c = confirmCancel; closeConfirm(); if (c) c(); };
document.getElementById('confirmYes').onclick = function () { var cb = confirmCb; closeConfirm(); if (cb) cb(); };
document.getElementById('confirmBox').onclick = function (e) { if (e.target === this) document.getElementById('confirmNo').click(); };

function setMsg(el, cls, text) { el.className = cls; el.textContent = text; }
function circled(i) { return i < 20 ? String.fromCharCode(0x2460 + i) : '(' + (i + 1) + ')'; }

// ---- レポートの添付欄（v38〜）：写真・PDF・Word・Excel・CSV を選ぶ／撮る／Ctrl+V で画像を貼る。1つずつ種類（課題文・実験データ・資料・その他）を付ける ----
// 中身は pickers[pid] に持つので、一覧を描き直しても選んだファイルは消えない。送る前なら×で外せる
// 1ファイル10MBまで・1課題10個まで（API でも確かめる）。保存は1ファイルずつ report_attach（同じフォルダの「添付一覧.json」に載る）
var pickers = {};
var ATT_KINDS = ['課題文', '実験データ', '資料', 'その他'], ATT_MAX_BYTES = 10 * 1024 * 1024, ATT_MAX_FILES = 10;
var ATT_ACCEPT = '.pdf,.jpg,.jpeg,.png,.heic,.heif,.docx,.xlsx,.csv,image/*,application/pdf';
var ATT_EXT = /\.(pdf|jpe?g|png|heic|heif|docx|xlsx|csv)$/i;
function pickerId(key) {
  var h = 0; key = String(key);
  for (var i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return 'pk' + (h >>> 0).toString(36);
}
function attSize(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB'; }
function pickerHtml(pid) {
  if (!pickers[pid]) pickers[pid] = { files: [], have: 0 };
  return '<div class="paste" contenteditable="true" id="' + pid + '_zone">ここをタップ／クリックして Ctrl+V で画像を貼り付け</div>' +
    '<label class="filepick">＋ ファイルを選ぶ<input type="file" accept="' + ATT_ACCEPT + '" multiple id="' + pid + '_file"></label>　' +
    '<label class="filepick">＋ 写真を撮る<input type="file" accept="image/*" capture="environment" id="' + pid + '_cam"></label>' +
    '<div class="muted att-note">課題文・実験データ・資料の写真やファイル（PDF・画像・Word・Excel・CSV、1つ10MBまで・1課題' + ATT_MAX_FILES + '個まで）</div>' +
    '<div class="att-list" id="' + pid + '_thumbs"></div><div class="error att-err hidden" id="' + pid + '_err"></div>';
}
function pickerErr(pid, text) { var el = document.getElementById(pid + '_err'); if (el) { el.textContent = text || ''; el.classList.toggle('hidden', !text); } }
function pickerAdd(pid, fileList) {
  var pk = pickers[pid], errs = [];
  Array.prototype.forEach.call(fileList, function (f, k) {
    var name = f.name || ('貼り付け_' + (pk.files.length + k + 1) + '.' + ((f.type || '').split('/')[1] || 'png'));
    if (!ATT_EXT.test(name) && !/^image\/(jpeg|png|heic|heif)$/.test(f.type)) { errs.push(name + '：受け付けない種類です'); return; }
    if (f.size > ATT_MAX_BYTES) { errs.push(name + '：10MBを超えています（' + attSize(f.size) + '）'); return; }
    if (pk.have + pk.files.length >= ATT_MAX_FILES) { errs.push(name + '：1課題' + ATT_MAX_FILES + '個までです'); return; }
    var item = { name: name, mime: f.type || '', size: f.size, kind: /^image\//.test(f.type) ? '資料' : '課題文', dataUrl: '' };
    pk.files.push(item);
    var rd = new FileReader();
    rd.onload = function () { item.dataUrl = rd.result; pickerDraw(pid); };
    rd.readAsDataURL(f);
  });
  pickerErr(pid, errs.join(' / '));
  pickerDraw(pid);
}
function pickerDraw(pid) {
  var box = document.getElementById(pid + '_thumbs');
  if (!box) return;
  box.innerHTML = pickers[pid].files.map(function (f, i) {
    var img = /^image\/(png|jpeg|gif|webp)$/.test(f.mime) && f.dataUrl ? '<img src="' + f.dataUrl + '" alt="">' : '<span class="att-ico">' + esc((f.name.match(/\.([A-Za-z0-9]+)$/) || ['', '?'])[1].toUpperCase()) + '</span>';
    return '<div class="att-row">' + img + '<div class="att-meta"><div class="att-name">' + esc(f.name) + '</div><div class="muted">' + attSize(f.size) + (f.dataUrl ? '' : '・読み込み中…') + '</div></div>' +
      '<select data-i="' + i + '" aria-label="種類">' + ATT_KINDS.map(function (k) { return '<option' + (k === f.kind ? ' selected' : '') + '>' + k + '</option>'; }).join('') + '</select>' +
      '<button type="button" data-i="' + i + '" aria-label="外す">×</button></div>';
  }).join('');
  box.querySelectorAll('button').forEach(function (b) {
    b.onclick = function () { pickers[pid].files.splice(+b.dataset.i, 1); pickerErr(pid, ''); pickerDraw(pid); };
  });
  box.querySelectorAll('select').forEach(function (sel) {
    sel.onchange = function () { pickers[pid].files[+sel.dataset.i].kind = sel.value; if (pickers[pid].onChange) pickers[pid].onChange(); };
  });
  if (pickers[pid].onChange) pickers[pid].onChange();
}
function pickerBind(pid, onChange) {
  var zone = document.getElementById(pid + '_zone'), input = document.getElementById(pid + '_file'), cam = document.getElementById(pid + '_cam');
  pickers[pid].onChange = onChange || null;
  var placeholder = zone.textContent;
  zone.addEventListener('paste', function (e) {
    e.preventDefault();
    var items = (e.clipboardData && e.clipboardData.items) || [];
    var files = [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].kind === 'file' && /^image\//.test(items[i].type)) files.push(items[i].getAsFile());
    }
    pickerAdd(pid, files);
  });
  // 文字は入れさせない（貼り付け専用）
  zone.addEventListener('input', function () { zone.textContent = placeholder; });
  zone.addEventListener('drop', function (e) { e.preventDefault(); pickerAdd(pid, e.dataTransfer.files); });
  input.onchange = function () { pickerAdd(pid, input.files); input.value = ''; };
  cam.onchange = function () { pickerAdd(pid, cam.files); cam.value = ''; };
  pickerDraw(pid);
}
function pickerReady(pid) { return pickers[pid].files.every(function (f) { return f.dataUrl; }); }
/** 選んだファイルを1つずつ添付フォルダへ保存。done(保存数, エラー文の配列, 保存後の一覧) */
function pickerSave(pid, folderId, progress, done) {
  var files = pickers[pid].files.slice(), okN = 0, errs = [], i = 0, list = null;
  (function next() {
    if (i >= files.length) {
      pickers[pid].files = pickers[pid].files.filter(function (f) { return files.indexOf(f) < 0 || f.failed; });
      pickers[pid].files.forEach(function (f) { delete f.failed; });
      if (list) pickers[pid].have = list.length;
      pickerDraw(pid);
      done(okN, errs, list); return;
    }
    var f = files[i++];
    progress(i, files.length);
    api('report_attach', { folderId: folderId, name: f.name, kind: f.kind, mime: f.mime, data: f.dataUrl.split(',')[1] }).then(function (r) {
      if (r.ok) { okN++; list = r.files; } else { f.failed = true; errs.push(r.error); if (r.files) list = r.files; }
      next();
    }, function (err) { f.failed = true; errs.push(f.name + '：' + err.message); next(); });
  })();
}
/** 添付一覧（添付一覧.json）を表に */
function attListHtml(files) {
  if (!files || !files.length) return '<div class="muted att-none">まだ添付はありません</div>';
  return '<ul class="att-saved">' + files.map(function (x) {
    return '<li><span class="att-kind">' + esc(x.kind) + '</span>' + esc(x.name) + '<span class="muted">（' + attSize(Number(x.size) || 0) + '）</span></li>';
  }).join('') + '</ul>';
}

// ---- 勉強：レポート ----
var RP_STATE_CLASS = { '黒豆承認待ち': 'wait', '黒豆・Claude意見反映中': 'wait', '完了': 'done', '添付待ち': 'pending', '中止': 'ex' };
var RP_WAITING = '添付待ち', RP_STOPPED = '中止';   // 「新しく作る」の途中（v53〜）と、そのまま24時間たったもの
var RP_DONE = '完了';   // 「提出した（終わり）」で止まったもの（v64〜。統合管理 v29。状態ファイルから30日で消える）
// 「提出した（終わり）」を押したが作業中だったもの（finish_pending）。その周が終わって状態が「完了」になるまで、端末に覚えて出し続ける
var RP_FIN_KEY = 'ikkatsu_rp_finish_pending', RP_FIN_KEEP_MS = 45 * 24 * 60 * 60 * 1000;
function rpFinAll() { try { return JSON.parse(localStorage.getItem(RP_FIN_KEY) || '{}') || {}; } catch (e) { return {}; } }
function rpFinSave(all) { try { localStorage.setItem(RP_FIN_KEY, JSON.stringify(all)); } catch (e) {} }
function rpFinMark(rpt) { var all = rpFinAll(); all[rpt] = { at: Date.now() }; rpFinSave(all); }
/** 一覧に合わせて覚えを片づける：完了になったもの・古すぎるものを消す。残った覚え（rpt → {at}）を返す */
function rpFinSync(reports) {
  var all = rpFinAll(), done = {}, changed = false;
  reports.forEach(function (p) { if (p.state === RP_DONE) done[p.rpt] = 1; });
  Object.keys(all).forEach(function (k) {
    if (done[k] || !all[k] || Date.now() - (Number(all[k].at) || 0) > RP_FIN_KEEP_MS) { delete all[k]; changed = true; }
  });
  if (changed) rpFinSave(all);
  return all;
}
var rpFinBusy = {};   // rpt → 送信中（一覧を描き直しても二重に押せないように）
var rpNotice = null;  // {cls, text}：送った結果を一覧の上に出す（描き直しても残す）
function rpNoticeShow() {
  var el = document.getElementById('rpNotice');
  if (!el) return;
  el.innerHTML = rpNotice ? '<section class="card"><div class="' + rpNotice.cls + '" style="font-size:14px;line-height:1.6">' + esc(rpNotice.text) + '</div></section>' : '';
}
var RP_FIN_LABEL = '完了予約中（この周が終わったら止まる）';
function loadReports(force) {
  var sum = document.getElementById('rpSummary');
  setMsg(sum, 'muted', '読み込み中…');
  RUN.withForce(force === true)
    .withSuccessHandler(renderReports)
    .withFailureHandler(function (err) {
      setMsg(sum, 'error', '読み込みに失敗しました: ' + err.message);
      document.getElementById('rpCount').textContent = '!';
      setMsg(document.getElementById('rsList'), 'error', '読み込みに失敗しました');
    })
    .getReports();
}
document.getElementById('rpReload').onclick = function () { rpNotice = null; loadReports(true); };

function renderReports(r) {
  var all = r.reports;
  var active = all.filter(function (p) { return p.state !== RP_STOPPED && p.state !== RP_DONE; });
  var stopped = all.filter(function (p) { return p.state === RP_STOPPED; });
  var finished = all.filter(function (p) { return p.state === RP_DONE; });
  var finPending = rpFinSync(all);
  rpNoticeShow();
  rmSetSubjects(r.subjects || []);
  var cnt = document.getElementById('rpCount');
  cnt.textContent = active.length + '件';
  cnt.classList.toggle('zero', active.length === 0);
  document.getElementById('rpSummary').textContent = active.length || stopped.length
    ? r.checkedAt + ' 時点（状態ファイル更新: ' + (r.updatedAt || '不明') + '）'
    : '進行中のレポートはありません';

  // 進行中（「完了」「中止」は下に畳む）
  document.getElementById('rpList').innerHTML = active.map(function (p) {
    var pid = pickerId('rpt:' + p.rpt), id = 'rp' + p.rpt.replace(/\W/g, '');
    var h = '<section class="card" id="' + id + '"><div class="top" style="display:flex;justify-content:space-between;gap:8px;align-items:center">' +
      '<h2 style="margin:0">' + esc(p.rpt) + ' ' + esc(p.subject) + '</h2>' +
      '<span class="badge ' + (RP_STATE_CLASS[p.state] || '') + '" id="' + id + '_badge">' + esc(p.state || '不明') + '</span></div>' +
      '<div class="rp-meta" style="margin-top:6px">' + esc(p.theme) +
      (p.round > 0 ? '<br>修正 ' + p.round + '周目' : '') +
      (p.updated ? '<br>最終更新 ' + esc(shortDate(p.updated)) : '') + '</div>' +
      (finPending[p.rpt] ? '<div class="rp-finpend" id="' + id + '_finp">' + RP_FIN_LABEL + '</div>' : '') +
      (p.state === RP_WAITING && p.abortAt ? '<div class="rp-abort">24時間たつと中止になります（作成 ' + esc(shortDate(p.created)) + ' → ' + esc(shortDate(p.abortAt)) + ' まで）</div>' : '') +
      '<div class="rp-links">' +
      (p.fileUrl ? '<a href="' + esc(p.fileUrl) + '" target="_blank" rel="noopener">黒板ファイル</a>' : '') +
      (p.folderUrl ? '<a href="' + esc(p.folderUrl) + '" target="_blank" rel="noopener">課題フォルダ</a>' : '') + '</div>';
    if (p.approvable) {
      h += '<div id="' + id + '_apv"><label class="field" for="' + id + '_cm">承認コメント（任意）</label><div class="field-note">Gemini と Claude に伝わります</div><textarea id="' + id + '_cm"></textarea>' +
        '<button class="btn" id="' + id + '_ok">承認する</button></div>' +
        '<div class="muted" id="' + id + '_res" style="margin-top:10px;font-size:14px"></div>';
    }
    h += '<div class="sec-label">添付（課題文・実験データ・資料）</div>';
    if (p.attachFolderId) {
      h += '<div id="' + id + '_alist" class="muted att-none">添付を読み込み中…</div>' +
        pickerHtml(pid) + '<button class="btn secondary" id="' + id + '_save" disabled>添付に保存</button>' +
        '<div class="muted" id="' + id + '_sres" style="margin-top:10px;font-size:14px"></div>';
    } else {
      h += '<div class="muted" style="font-size:14px">添付フォルダがまだありません</div>';
    }
    if (p.state === RP_WAITING) {   // 「新しく作る」の続き：課題文の添付が揃ったら書き始める（= report_start_manual_go）
      h += '<div class="sec-label">書き始める</div>' +
        '<div class="muted rp-why" id="' + id + '_why"></div>' +
        '<button class="btn" id="' + id + '_go" disabled>書き始める</button>' +
        '<div class="muted" id="' + id + '_gores" style="margin-top:10px;font-size:14px;line-height:1.6"></div>';
    }
    if (!finPending[p.rpt]) {   // 提出した（終わり）：どの段階でも押せる
      h += '<div class="sec-label">終わりにする</div>' +
        '<button class="btn secondary" id="' + id + '_fin"' + (rpFinBusy[p.rpt] ? ' disabled' : '') + '>提出した（終わり）</button>' +
        '<div class="muted" id="' + id + '_finres" style="margin-top:10px;font-size:14px;line-height:1.6">' + (rpFinBusy[p.rpt] ? '送信中…' : '') + '</div>';
    }
    return h + '</section>';
  }).join('');
  active.forEach(bindReportCard);
  active.forEach(bindFinish);

  // 終わったもの（完了）：「終わったもの n件」を開くと見える
  var fb = document.getElementById('rpFinished');
  if (!finished.length) fb.innerHTML = '';
  else {
    finished.sort(function (a, b) { var x = a.finishedAt || a.updated || '', y = b.finishedAt || b.updated || ''; return x < y ? 1 : x > y ? -1 : 0; });
    fb.innerHTML = '<section class="card"><button type="button" id="rpFinishedBtn" class="btn secondary">' + rpFinishedLabel(finished.length) + '</button>' +
      '<div id="rpFinishedBody"' + (rpFinishedOpen ? '' : ' class="hidden"') + '>' + finished.map(function (p) {
        var at = p.finishedAt || p.updated;
        return '<div class="entry"><div class="top"><span class="cn">' + esc(p.subject) + '</span><span class="badge done">完了</span></div>' +
          '<div class="cs">' + esc(p.theme) +
          '<br>完了 ' + esc(at ? shortDate(at) : '不明') +
          (p.finishReason ? '<br>理由 ' + esc(p.finishReason) : '') +
          '<br><span style="font-size:12px">' + esc(p.rpt) + '</span></div>' +
          (p.fileUrl ? '<div class="rp-links"><a href="' + esc(p.fileUrl) + '" target="_blank" rel="noopener">黒板ファイル</a></div>' : '') + '</div>';
      }).join('') + '<p class="muted" style="font-size:13px;margin:8px 0 0">「提出した（終わり）」で止めたものです。30日たつと一覧から消えます。</p></div></section>';
    document.getElementById('rpFinishedBtn').onclick = function () {
      rpFinishedOpen = !rpFinishedOpen;
      document.getElementById('rpFinishedBody').classList.toggle('hidden', !rpFinishedOpen);
      this.textContent = rpFinishedLabel(finished.length);
    };
  }

  // 中止（添付待ちのまま24時間たったもの）：「中止 n件」を開くと見える
  var sb = document.getElementById('rpStopped');
  if (!stopped.length) sb.innerHTML = '';
  else {
    sb.innerHTML = '<section class="card"><button type="button" id="rpStoppedBtn" class="btn secondary">' + rpStoppedLabel(stopped.length) + '</button>' +
      '<div id="rpStoppedBody"' + (rpStoppedOpen ? '' : ' class="hidden"') + '>' + stopped.map(function (p) {
        return '<div class="entry"><div class="top"><span class="cn">' + esc(p.rpt) + ' ' + esc(p.subject) + '</span><span class="badge ex">中止</span></div>' +
          '<div class="cs">' + esc(p.theme) + (p.updated ? '<br>最終更新 ' + esc(shortDate(p.updated)) : '') + '</div>' +
          (p.fileUrl ? '<div class="rp-links"><a href="' + esc(p.fileUrl) + '" target="_blank" rel="noopener">黒板ファイル</a></div>' : '') + '</div>';
      }).join('') + '<p class="muted" style="font-size:13px;margin:8px 0 0">添付待ちのまま24時間たって止まったものです。続けるときは「新しく作る」からもう一度作ってください。</p></div></section>';
    document.getElementById('rpStoppedBtn').onclick = function () {
      rpStoppedOpen = !rpStoppedOpen;
      document.getElementById('rpStoppedBody').classList.toggle('hidden', !rpStoppedOpen);
      this.textContent = rpStoppedLabel(stopped.length);
    };
  }
  rpJump();

  // 作成開始できる課題
  var sc = document.getElementById('rsCount'), open = r.startable.filter(function (t) { return !t.started; });
  sc.textContent = open.length + '件';
  sc.classList.toggle('zero', open.length === 0);
  var list = document.getElementById('rsList');
  list.className = r.startable.length ? '' : 'muted';
  function rowHtml(t, i) {
    var pid = pickerId('task:' + t.taskId), id = 'rs' + i;
    var h = '<div class="entry" id="' + id + '"><div class="top"><span class="cn">' + esc(t.subject) + '</span>' +
      (t.started ? '<span class="badge done">開始済み ' + esc(t.started) + '</span>' : '') + '</div>' +
      '<div class="cs">' + esc(t.assignName) + '<br>締切 ' + esc(t.deadline ? shortDate(t.deadline) : '不明') +
      ' ・ <span style="font-size:12px">' + esc(t.cat || '区分不明') + '</span></div>';
    if (!t.started) {
      var sc = rsScopeOf(t.taskId);
      h += '<button type="button" class="btn secondary" id="' + id + '_scBtn" style="margin-top:10px">' + rsScopeBtnLabel(sc, false) + '</button>' +
        '<div id="' + id + '_scBox" class="hidden">' +
        '<div class="tabs small" id="' + id + '_sc" style="margin:8px 0 0">' + RS_SCOPES.map(function (o) {
          return '<button type="button" data-v="' + o.v + '"' + (sc.scope === o.v ? ' class="on"' : '') + '>' + o.label + '</button>';
        }).join('') + '</div>' +
        '<label class="field" for="' + id + '_note">補足メモ（任意・200字まで）</label>' +
        '<textarea id="' + id + '_note" maxlength="200" placeholder="例：図3の結果に絞って">' + esc(sc.note) + '</textarea></div>';
      h += '<div class="sec-label">開始と一緒に添付するもの（任意）</div>' + pickerHtml(pid) +
        '<button class="btn" id="' + id + '_go">作成開始</button>' +
        '<div class="muted" id="' + id + '_res" style="margin-top:10px;font-size:14px;line-height:1.6"></div>';
    }
    if (t.moodleUrl) h += '<a class="btn secondary" href="' + esc(t.moodleUrl) + '" target="_blank" rel="noopener">Moodleで開く</a>';
    return h + '</div>';
  }
  // 教養科目（言語除く）はそのまま、それ以外（区分不明も）は「ほかの科目から選ぶ」に畳む
  var main = '', other = '', nOther = 0;
  r.startable.forEach(function (t, i) {
    if (t.group === 'kyoyo') main += rowHtml(t, i); else { other += rowHtml(t, i); nOther++; }
  });
  var html = main || (r.startable.length ? '<p class="muted" style="margin:4px 0 0;font-size:14px">教養科目の課題はいまありません</p>' : '');
  if (nOther) {
    html += '<button type="button" id="rsOtherBtn" class="btn secondary">' + (rsOtherOpen ? '▲ ほかの科目を閉じる' : '▼ ほかの科目から選ぶ') + '（' + nOther + '件）</button>' +
      '<div id="rsOther"' + (rsOtherOpen ? '' : ' class="hidden"') + '>' + other + '</div>';
  }
  list.innerHTML = html || '作成開始できる課題はありません';
  if (nOther) {
    document.getElementById('rsOtherBtn').onclick = function () {
      rsOtherOpen = !rsOtherOpen;
      document.getElementById('rsOther').classList.toggle('hidden', !rsOtherOpen);
      this.textContent = (rsOtherOpen ? '▲ ほかの科目を閉じる' : '▼ ほかの科目から選ぶ') + '（' + nOther + '件）';
    };
  }
  r.startable.forEach(function (t, i) { if (!t.started) bindStartRow(t, 'rs' + i, pickerId('task:' + t.taskId)); });
}
var rsOtherOpen = false;
var rpStoppedOpen = false;
var rpFinishedOpen = false;
function rpFinishedLabel(n) { return (rpFinishedOpen ? '▲ 終わったものを閉じる' : '▼ 終わったもの') + ' ' + n + '件'; }

/** 「提出した（終わり）」（report_finish）。返事は統合管理の受け口のまま：即完了／finish_pending（作業中）／already_finished */
function bindFinish(p) {
  var id = 'rp' + p.rpt.replace(/\W/g, '');
  var btn = document.getElementById(id + '_fin'), out = document.getElementById(id + '_finres');
  if (!btn) return;
  btn.onclick = function () {
    if (rpFinBusy[p.rpt]) return;
    askConfirm(p.rpt + '（' + p.subject + '）を終わりにします。\n作業中なら、その周が終わった時点で止まります。\n戻すボタンはありません。\n\nよいですか？', '終わりにする', function () {
      rpFinBusy[p.rpt] = true;
      btn.disabled = true;
      setMsg(out, 'muted', '送信中…');
      var done = function () { delete rpFinBusy[p.rpt]; };
      RUN
        .withSuccessHandler(function (r) {
          done();
          if (!r || !r.ok) { btn.disabled = false; setMsg(out, 'error', (r && r.error) || '送れませんでした'); return; }
          var name = p.rpt + '（' + p.subject + '）';
          if (r.finish_pending) {
            rpFinMark(p.rpt);
            rpNotice = { cls: 'ok', text: name + ' は作業中（' + (r.state || '不明') + '）なので、この周が終わったら止まります。' };
          } else if (r.already_finished) {
            rpNotice = { cls: 'ok', text: name + ' はもう終わっていました' + (r.finished_at ? '（' + shortDate(String(r.finished_at).replace('T', ' ').slice(0, 16)) + '）' : '') + '。' };
          } else {
            rpNotice = { cls: 'ok', text: name + ' を終わりにしました。「終わったもの」に移しました。' };
          }
          loadReports(true);
        })
        .withFailureHandler(function (err) { done(); btn.disabled = false; setMsg(out, 'error', '送信に失敗しました: ' + err.message + '（10分以内ならもう一度押しても二重にはなりません）'); })
        .submitReportFinish({ rpt: p.rpt });
    });
  };
}
function rpStoppedLabel(n) { return (rpStoppedOpen ? '▲ 中止を閉じる' : '▼ 中止') + ' ' + n + '件'; }
// 「この課題はもう RPT-NNN で始まっています」のとき、一覧を描き直したらそのカードへ移る
var rpJumpTo = '';
function rpJump() {
  if (!rpJumpTo) return;
  var el = document.getElementById('rp' + rpJumpTo.replace(/\W/g, ''));
  if (!el) return;   // まだ一覧に無い（読み直し待ち）
  rpJumpTo = '';
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  el.classList.add('rp-hit');
  setTimeout(function () { el.classList.remove('rp-hit'); }, 2500);
}

// 書く範囲（作成開始と一緒に report_start の scope / note として送る）。何も触らなければ「全部・メモなし」
var RS_SCOPES = [{ v: 'all', label: '全部' }, { v: 'kousatsu', label: '考察だけ' }, { v: 'kansou', label: '感想だけ' }];
var rsScopes = {};   // taskId → {scope, note}（「更新」で描き直しても選んだ範囲を残す）
function rsScopeOf(taskId) { return rsScopes[taskId] || (rsScopes[taskId] = { scope: 'all', note: '' }); }
function rsScopeName(v) { return (RS_SCOPES.filter(function (o) { return o.v === v; })[0] || RS_SCOPES[0]).label; }
function rsScopeText(sc) { return rsScopeName(sc.scope) + (sc.note ? '・メモ「' + sc.note + '」' : '・メモなし'); }
function rsScopeBtnLabel(sc, open) {
  return (open ? '▲ 書く範囲を閉じる' : '▼ 書く範囲を指定') + '（' + rsScopeName(sc.scope) + (sc.note ? '・メモあり' : '') + '）';
}

function bindReportCard(p) {
  var id = 'rp' + p.rpt.replace(/\W/g, ''), pid = pickerId('rpt:' + p.rpt);
  if (p.approvable) {
    var btn = document.getElementById(id + '_ok'), out = document.getElementById(id + '_res');
    btn.onclick = function () {
      var comment = document.getElementById(id + '_cm').value.trim();
      askConfirm(p.rpt + '（' + p.subject + '）を承認します。\n状態は「Gemini修正点待ち」に進みます。' +
        (comment ? '\n\nコメント: ' + comment : '') + '\n\nよいですか？', '承認する', function () {
        btn.disabled = true;
        setMsg(out, 'muted', '送信中…');
        RUN
          .withSuccessHandler(function (r) {
            if (r.ok) {
              setMsg(out, 'ok', '承認しました（' + (r.state || 'Gemini修正点待ち') + ' へ）');
              rpApplyState(p.rpt, r.state, r.approvable);
              rpRefreshOne(p.rpt);   // 黒板ファイルから読み直して札とボタンを合わせる
            } else if (r.stale) {   // もう先へ進んでいた：いまの状態に合わせる
              setMsg(out, 'error', r.error);
              rpApplyState(p.rpt, r.state, r.approvable);
              if (r.approvable) btn.disabled = false;
            } else { btn.disabled = false; setMsg(out, 'error', r.error); }
          })
          .withFailureHandler(function (err) { btn.disabled = false; setMsg(out, 'error', '送信に失敗しました: ' + err.message); })
          .submitReportApprove({ rpt: p.rpt, comment: comment });
      });
    };
  }
  var waiting = p.state === RP_WAITING;
  var busy = rpBusy[p.rpt] || (rpBusy[p.rpt] = { on: false, saved: null });   // 一覧を描き直しても送信中のロックを残す
  var goBtn = waiting ? document.getElementById(id + '_go') : null, goOut = waiting ? document.getElementById(id + '_gores') : null;
  var why = waiting ? document.getElementById(id + '_why') : null;
  var syncGo = function () {
    if (!goBtn) return;
    var reason = rpGoReason(busy.saved, pickers[pid]);
    goBtn.disabled = busy.on || !!reason;
    why.textContent = busy.on ? '' : reason;
    why.classList.toggle('hidden', busy.on || !reason);
  };
  if (p.attachFolderId) {
    var sb = document.getElementById(id + '_save'), so = document.getElementById(id + '_sres');
    var al = document.getElementById(id + '_alist');
    var showList = function (files) { al.className = ''; al.innerHTML = attListHtml(files); pickers[pid].have = files.length; busy.saved = files; syncGo(); };
    api('report_attach_list', { folderId: p.attachFolderId }).then(function (r) {
      if (r.ok) showList(r.files); else setMsg(al, 'error', r.error);
    }, function (err) { setMsg(al, 'error', '添付の一覧を読めませんでした: ' + err.message); });
    var syncBtn = function () {
      var n = pickers[pid].files.length;
      sb.disabled = busy.on || n === 0 || !pickerReady(pid);
      sb.textContent = '添付に保存' + (n ? '（' + n + '個）' : '');
      syncGo();
    };
    pickerBind(pid, syncBtn);
    var saveAll = function (done) {   // 選んだ添付を1つずつ保存（「添付 2/3」）。done(失敗の数)
      pickerSave(pid, p.attachFolderId, function (i, n) { setMsg(so, 'muted', '添付 ' + i + '/' + n + ' を保存中…'); }, function (okN, errs, files) {
        if (files) showList(files);
        if (errs.length) setMsg(so, 'error', okN + '個を保存、' + errs.length + '個は失敗: ' + errs.join(' / ') + '（失敗したものは上に残っています。「添付に保存」でもう一度送れます）');
        else setMsg(so, 'ok', okN + '個を添付フォルダに保存しました');
        done(errs.length);
      });
    };
    sb.onclick = function () {
      if (busy.on) return;
      busy.on = true; syncBtn();
      saveAll(function () { busy.on = false; syncBtn(); });
    };
    if (goBtn) goBtn.onclick = function () {
      if (busy.on || rpGoReason(busy.saved, pickers[pid])) return;
      var n = pickers[pid].files.length;
      askConfirm(p.rpt + '（' + p.subject + '「' + p.theme + '」）を書き始めます。\n' +
        (n ? '選んだ添付 ' + n + '個を先に保存してから、' : '') + 'Claude が初稿を書き始めます（状態は「Claude初稿待ち」へ）。\n\nよいですか？', '書き始める', function () {
        busy.on = true; syncBtn();
        var go = function () {
          setMsg(goOut, 'muted', '送信中…');
          RUN
            .withSuccessHandler(function (r) {
              busy.on = false;
              if (!r.ok) { setMsg(goOut, 'error', r.error); syncBtn(); return; }
              setMsg(goOut, 'ok', r.alreadyStarted ? 'もう書き始めていました（いまの状態: ' + (r.state || '不明') + '）' : '書き始めました（' + (r.state || 'Claude初稿待ち') + ' へ）');
              rpApplyState(p.rpt, r.state, r.approvable);
              goBtn.classList.add('hidden'); why.classList.add('hidden');
              var ab = document.querySelector('#' + id + ' .rp-abort'); if (ab) ab.remove();
              loadReports(true);
            })
            .withFailureHandler(function (err) { busy.on = false; setMsg(goOut, 'error', '送信に失敗しました: ' + err.message + '（もう一度押しても二重にはなりません）'); syncBtn(); })
            .submitReportStartManualGo({ rpt: p.rpt });
        };
        if (!n) { go(); return; }
        saveAll(function (failed) {
          if (failed) { busy.on = false; setMsg(goOut, 'error', '添付の保存に失敗したものがあるため、まだ書き始めていません'); syncBtn(); return; }
          go();
        });
      });
    };
  }
  if (waiting && !p.attachFolderId) { why.textContent = '添付フォルダが分からないため、ここからは書き始められません（「更新」で読み直してください）'; return; }
  syncGo();
}
var rpBusy = {};   // rpt → {on: 送信中, saved: 保存済みの添付一覧}
/** 書き始められない理由（無ければ ''）：課題文が保存済みか、これから保存するものの中にあること */
function rpGoReason(saved, pk) {
  var files = (pk && pk.files) || [];
  if (files.some(function (f) { return !f.dataUrl; })) return '添付を読み込み中です';
  var has = function (l) { return (l || []).some(function (x) { return x.kind === '課題文'; }); };
  if (saved === null && !has(files)) return '添付の一覧を読み込み中です';
  if (!has(saved) && !has(files)) return '種類「課題文」の添付が1つ以上ないと書き始められません';
  return '';
}

// ---- 承認のあとの状態（v52〜）：承認が通ったら（スワイプの「はい」でも）黒板ファイルから状態を読み直し、札とボタンをすぐ合わせる ----
// 状態ファイル（dashboard_state.json）は統合管理の収集が走るまで古いので、API が覚えた新しい状態をかぶせて返す
function rpApplyState(rpt, state, approvable) {
  if (!state) return;
  var id = 'rp' + String(rpt).replace(/\W/g, '');
  var badge = document.getElementById(id + '_badge');
  if (badge) { badge.textContent = state; badge.className = 'badge ' + (RP_STATE_CLASS[state] || ''); }
  var apv = document.getElementById(id + '_apv');
  if (apv && !approvable) apv.remove();
}
function rpRefreshOne(rpt) {
  ['reports', 'bundle', 'user_actions'].forEach(function (a) { if (window.DataCache) DataCache.drop(a); });
  return api('report_state', { rpt: rpt }).then(function (r) {
    if (r && r.ok) rpApplyState(rpt, r.state, r.approvable);
    return r;
  }, function () { return null; });   // 読み直せなくても承認の結果はそのまま
}
window.ReportFresh = rpRefreshOne;

function bindStartRow(t, id, pid) {
  var btn = document.getElementById(id + '_go'), out = document.getElementById(id + '_res');
  var sc = rsScopeOf(t.taskId), scBtn = document.getElementById(id + '_scBtn'), scBox = document.getElementById(id + '_scBox');
  var note = document.getElementById(id + '_note');
  scBtn.onclick = function () {
    var open = scBox.classList.toggle('hidden') === false;
    scBtn.textContent = rsScopeBtnLabel(sc, open);
  };
  document.querySelectorAll('#' + id + '_sc button').forEach(function (b) {
    b.onclick = function () {
      sc.scope = b.dataset.v;
      document.querySelectorAll('#' + id + '_sc button').forEach(function (x) { x.classList.toggle('on', x === b); });
      scBtn.textContent = rsScopeBtnLabel(sc, true);
    };
  });
  note.oninput = function () { sc.note = note.value.trim().slice(0, 200); scBtn.textContent = rsScopeBtnLabel(sc, true); };
  pickerBind(pid);
  btn.onclick = function () {
    if (!pickerReady(pid)) { setMsg(out, 'muted', '添付を読み込み中です。少し待ってからもう一度'); return; }
    var n = pickers[pid].files.length;
    sc.note = note.value.trim().slice(0, 200);
    var req = { taskId: t.taskId, scope: sc.scope, note: sc.note };
    askConfirm(t.subject + '「' + t.assignName + '」のレポート作成を開始します。\n' +
      '書く範囲: ' + rsScopeText(sc) + '\n\n' +
      'Moodleから条件文と添付を取り込み、黒板ファイルと課題フォルダを作って、Claudeが初稿を書き始めます。' +
      (n ? '\n添付 ' + n + '個（' + pickers[pid].files.map(function (f) { return f.kind + '：' + f.name; }).join('、') + '）は、開始後に課題の添付フォルダへ保存します。' : '') + '\n\nよいですか？', '作成開始', function () {
      btn.disabled = true;
      setMsg(out, 'muted', '開始しています…（Moodleからの取り込みに少しかかります）');
      RUN
        .withSuccessHandler(function (r) {
          if (!r.ok) { btn.disabled = false; setMsg(out, 'error', r.error); return; }
          btn.classList.add('hidden');
          scBtn.classList.add('hidden'); scBox.classList.add('hidden');
          var h = '<span class="ok">' + (r.alreadyStarted ? 'すでに開始済みです: ' : '開始しました: ') + esc(r.rpt) + '</span>' +
            (r.fileUrl ? '　<a href="' + esc(r.fileUrl) + '" target="_blank" rel="noopener" style="color:#0071e3;text-decoration:none">黒板ファイル</a>' : '');
          if (r.saved && r.saved.length) h += '<br>Moodleの添付 ' + r.saved.length + '件を保存';
          if (r.failed && r.failed.length) h += '<br><span class="error">添付の取得に失敗 ' + r.failed.length + '件: ' + esc(r.failed.join(' / ')) + '</span>';
          out.className = ''; out.innerHTML = h + '<div id="' + id + '_img"></div>';
          var img = document.getElementById(id + '_img');
          if (!pickers[pid].files.length) return;
          if (!r.attachFolderId) { setMsg(img, 'error', '添付フォルダが分からないため、選んだ添付は保存していません（進行中のレポートから保存できます）'); return; }
          pickerSave(pid, r.attachFolderId, function (i, k) { setMsg(img, 'muted', '添付を保存中… ' + i + '/' + k); }, function (okN, errs) {
            if (errs.length) setMsg(img, 'error', '添付 ' + okN + '個を保存、' + errs.length + '個は失敗: ' + errs.join(' / ') + '（進行中のレポートから保存し直せます）');
            else setMsg(img, 'ok', '添付 ' + okN + '個を添付フォルダに保存しました');
          });
        })
        .withFailureHandler(function (err) { btn.disabled = false; setMsg(out, 'error', '送信に失敗しました: ' + err.message); })
        .submitReportStart(req);
    });
  };
}

// ---- 新しく作る（v53〜）：LMS にない課題のレポート ----
// 受け口は「全部届いてから始める」形：① report_start_manual（黒板を「添付待ち」で作る）→ ② 添付を1つずつ report_attach
// → ③ report_start_manual_go（Claude を起こす）。②で失敗したら③は送らず、失敗したファイルだけ「もう一度送る」。
// 画面を閉じても、進行中のレポートの「添付待ち」カードから続けられる（24時間たつと受け口が「中止」にする）
var RM_PID = pickerId('manual:new');
var rm = { busy: false, nonce: '', rpt: '', folderId: '', saved: null, scope: 'all', subjects: [], drawn: false };
function rmEl(k) { return document.getElementById('rm' + k); }
function rmSetSubjects(list) {
  rm.subjects = list || [];
  var sel = rmEl('SubjSel');
  if (!sel) return;
  var cur = sel.value;
  sel.innerHTML = '<option value="">' + (rm.subjects.length ? '（今までの科目から選ぶ）' : '（候補はまだありません）') + '</option>' +
    rm.subjects.map(function (x) { return '<option' + (x === cur ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('');
}
function rmDraw() {
  var f = rmEl('Form');
  f.innerHTML =
    '<label class="field" for="rmSubj">科目名<span class="req">必須</span></label>' +
    '<select id="rmSubjSel" aria-label="今までの科目から選ぶ"></select>' +
    '<input type="text" id="rmSubj" maxlength="60" placeholder="候補にない科目はここに打ち込む" style="margin-top:6px">' +
    '<label class="field" for="rmTitle">課題名<span class="req">必須</span></label>' +
    '<input type="text" id="rmTitle" maxlength="100" placeholder="例：実験3 レポート">' +
    '<label class="field" for="rmDate">締切（日付と時刻）<span class="req">必須</span></label>' +
    '<div class="rm-dl"><input type="date" id="rmDate"><input type="time" id="rmTime" aria-label="締切の時刻"></div>' +
    '<label class="field">書く範囲</label>' +
    '<div class="tabs small" id="rmScope" style="margin:0">' + RS_SCOPES.map(function (o) {
      return '<button type="button" data-v="' + o.v + '"' + (rm.scope === o.v ? ' class="on"' : '') + '>' + o.label + '</button>';
    }).join('') + '</div>' +
    '<label class="field" for="rmNote">メモ（任意・200字まで）<span class="muted" id="rmNoteN" style="margin-left:6px">0/200</span></label>' +
    '<textarea id="rmNote" maxlength="200" placeholder="例：図3の結果に絞って"></textarea>' +
    '<div class="sec-label">添付（種類「課題文」を1つ以上）<span class="req">必須</span></div>' + pickerHtml(RM_PID) +
    '<div class="muted rp-why" id="rmWhy"></div>' +
    '<button class="btn" id="rmSend" disabled>作成する</button>' +
    '<button class="btn secondary hidden" id="rmRetry">もう一度送る</button>' +
    '<button class="btn hidden" id="rmGo">書き始める</button>' +
    '<div class="muted" id="rmRes" style="margin-top:10px;font-size:14px;line-height:1.6"></div>';
  rmSetSubjects(rm.subjects);
  rmEl('SubjSel').onchange = function () { if (this.value) rmEl('Subj').value = this.value; rmRefresh(); };
  rmEl('Subj').oninput = function () { var sel = rmEl('SubjSel'); if (sel.value !== this.value) sel.value = ''; rmChanged(); };
  ['Title', 'Date', 'Time'].forEach(function (k) { rmEl(k).oninput = rmChanged; rmEl(k).onchange = rmChanged; });
  rmEl('Note').oninput = function () { rmEl('NoteN').textContent = this.value.length + '/200'; rmChanged(); };
  document.querySelectorAll('#rmScope button').forEach(function (b) {
    b.onclick = function () {
      if (rm.busy || rm.rpt) return;
      rm.scope = b.dataset.v;
      document.querySelectorAll('#rmScope button').forEach(function (x) { x.classList.toggle('on', x === b); });
      rmChanged();
    };
  });
  pickerBind(RM_PID, rmRefresh);
  rmEl('Send').onclick = rmSend;
  rmEl('Retry').onclick = function () { if (!rm.busy && rm.rpt) { rm.busy = true; rmRefresh(); rmAttachThenGo(); } };
  rmEl('Go').onclick = function () { if (!rm.busy && rm.rpt) { rm.busy = true; rmRefresh(); rmGo(); } };
  rm.drawn = true;
  rmRefresh();
}
function rmVals() {
  return {
    subject: rmEl('Subj').value.replace(/\s+/g, ' ').trim(), title: rmEl('Title').value.replace(/\s+/g, ' ').trim(),
    date: rmEl('Date').value, time: rmEl('Time').value, scope: rm.scope, note: rmEl('Note').value.trim().slice(0, 200)
  };
}
/** 送れない理由（無ければ ''） */
function rmReason() {
  var v = rmVals(), files = pickers[RM_PID].files;
  if (!v.subject) return '科目名を入れてください（候補から選ぶか、打ち込む）';
  if (!v.title) return '課題名を入れてください';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) return '締切の日付を入れてください';
  if (!/^\d{2}:\d{2}/.test(v.time)) return '締切の時刻を入れてください';
  if (!files.some(function (f) { return f.kind === '課題文'; })) return '種類「課題文」の添付を1つ以上入れてください（課題文が無いと Claude が書き始められません）';
  if (!pickerReady(RM_PID)) return '添付を読み込み中です';
  return '';
}
function rmChanged() { if (!rm.rpt) rm.nonce = ''; rmRefresh(); }   // 中身が変わったら別の送信として扱う
function rmRefresh() {
  if (!rm.drawn) return;
  var started = !!rm.rpt;   // もう黒板を作った（添付の続き・書き始めるの段）
  ['SubjSel', 'Subj', 'Title', 'Date', 'Time', 'Note'].forEach(function (k) { rmEl(k).disabled = rm.busy || started; });
  document.querySelectorAll('#rmScope button').forEach(function (b) { b.disabled = rm.busy || started; });
  var send = rmEl('Send'), why = rmEl('Why');
  var reason = started ? '' : rmReason();
  send.classList.toggle('hidden', started);
  send.disabled = rm.busy || !!reason;
  why.textContent = rm.busy ? '' : reason;
  why.classList.toggle('hidden', rm.busy || !reason);
  var pending = pickers[RM_PID].files.length;
  rmEl('Retry').classList.toggle('hidden', !started || !pending);
  rmEl('Retry').disabled = rm.busy || !pickerReady(RM_PID);
  rmEl('Retry').textContent = 'もう一度送る（' + pending + '個）';
  rmEl('Go').classList.toggle('hidden', !started || !!pending);
  rmEl('Go').disabled = rm.busy;
  document.getElementById('rmNew').disabled = rm.busy;
}
function rmReset() {
  rm.nonce = ''; rm.rpt = ''; rm.folderId = ''; rm.saved = null; rm.scope = 'all';
  pickers[RM_PID] = { files: [], have: 0 };
  rmDraw();
}
document.getElementById('rmNew').onclick = function () {
  var f = rmEl('Form'), open = f.classList.contains('hidden');
  if (!open && rm.busy) return;
  if (!rm.drawn) rmDraw();
  f.classList.toggle('hidden', !open);
  this.textContent = open ? '▲ 新しく作るを閉じる' : '＋ 新しく作る（LMS にない課題）';
};
function rmSend() {
  if (rm.busy || rm.rpt || rmReason()) return;
  var v = rmVals(), files = pickers[RM_PID].files;
  var req = { subject: v.subject, title: v.title, deadline: v.date + ' ' + v.time.slice(0, 5), scope: v.scope, note: v.note };
  rm.busy = true; rmRefresh();
  askConfirm('LMS にない課題のレポートを新しく作ります。\n\n科目名: ' + req.subject + '\n課題名: ' + req.title + '\n締切: ' + shortDate(req.deadline) +
    '\n書く範囲: ' + rsScopeText(v) + '\n添付 ' + files.length + '個（' + files.map(function (f) { return f.kind + '：' + f.name; }).join('、') + '）\n\n' +
    '黒板ファイルと課題フォルダを作り、添付を1つずつ送ってから Claude が初稿を書き始めます。\nよいですか？', '作成する', function () {
    if (!rm.nonce) rm.nonce = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    req.nonce = rm.nonce;
    var out = rmEl('Res');
    setMsg(out, 'muted', '作成しています…');
    RUN
      .withSuccessHandler(function (r) {
        if (!r.ok) { rm.busy = false; setMsg(out, 'error', r.error); rmRefresh(); return; }
        if (r.alreadyStarted) {
          rm.busy = false; rm.nonce = '';
          setMsg(out, 'error', 'この課題はもう ' + r.rpt + ' で始まっています' + (r.state ? '（いまの状態: ' + r.state + '）' : '') + '。そのカードへ移ります');
          rmRefresh();
          rpJumpTo = r.rpt;
          loadReports(true);
          return;
        }
        rm.rpt = r.rpt; rm.folderId = r.attachFolderId;
        rm.abortAt = r.abortAt || '';
        rmAttachThenGo();
      })
      .withFailureHandler(function (err) {
        // 届いたか分からないので nonce は残す（もう一度押しても二重に作らない）
        rm.busy = false;
        setMsg(out, 'error', '作成できたか確かめられませんでした: ' + err.message + '（もう一度押しても二重には作りません）');
        rmRefresh();
      })
      .submitReportStartManual(req);
  }, function () { rm.busy = false; rmRefresh(); });
}
function rmAttachThenGo() {
  var out = rmEl('Res'), head = rm.rpt + ' を作りました（添付待ち）。';
  if (!pickers[RM_PID].files.length) { rmGo(); return; }
  pickerSave(RM_PID, rm.folderId, function (i, n) { setMsg(out, 'muted', head + '添付 ' + i + '/' + n + ' を送っています…'); }, function (okN, errs, files) {
    if (files) rm.saved = files;
    if (errs.length) {
      rm.busy = false;
      out.className = 'error';
      out.textContent = head + '添付 ' + okN + '個を送り、' + errs.length + '個は失敗しました: ' + errs.join(' / ') +
        '。失敗したものだけ「もう一度送る」で送り直せます（全部届くまで書き始めません）。画面を閉じても、進行中のレポートの ' + rm.rpt + ' から続けられます' +
        (rm.abortAt ? '（' + shortDate(rm.abortAt) + ' までに。過ぎると中止）' : '（24時間で中止）') + '。';
      rmRefresh();
      loadReports(true);   // 「添付待ち」のカードを出しておく
      return;
    }
    rmGo();
  });
}
function rmGo() {
  var out = rmEl('Res'), rpt = rm.rpt;
  setMsg(out, 'muted', rpt + '：添付が全部届きました。書き始めています…');
  RUN
    .withSuccessHandler(function (r) {
      rm.busy = false;
      if (!r.ok) { setMsg(out, 'error', rpt + '：' + r.error); rmRefresh(); loadReports(true); return; }
      var n = (rm.saved || []).length;
      rmReset();
      rmEl('Form').classList.remove('hidden');
      setMsg(rmEl('Res'), 'ok', rpt + ' を作りました。' + (r.alreadyStarted ? 'もう書き始めていました（いまの状態: ' + (r.state || '不明') + '）' : 'Claude が初稿を書き始めます（' + (r.state || 'Claude初稿待ち') + '・添付 ' + (r.attachments || n) + '個）'));
      rpJumpTo = rpt;
      loadReports(true);
    })
    .withFailureHandler(function (err) {
      rm.busy = false;
      setMsg(out, 'error', rpt + '：書き始められたか確かめられませんでした: ' + err.message + '（「書き始める」をもう一度押しても二重にはなりません）');
      rmRefresh();
    })
    .submitReportStartManualGo({ rpt: rpt });
}

// ---- 会議：判断待ち ----
function loadMeetings(force) {
  var sum = document.getElementById('meetSummary'), cnt = document.getElementById('meetCount');
  setMsg(sum, 'muted', '読み込み中…');
  RUN.withForce(force === true)
    .withSuccessHandler(function (r) {
      cnt.textContent = r.items.length + '件';
      cnt.classList.toggle('zero', r.items.length === 0);
      sum.textContent = r.items.length ? r.checkedAt + ' 時点（状態ファイル更新: ' + (r.updatedAt || '不明') + '）'
                                       : '判断待ちの議題はありません';
      document.getElementById('meetList').innerHTML = r.items.map(meetCardHtml).join('');
      r.items.forEach(bindMeetCard);
    })
    .withFailureHandler(function (err) {
      setMsg(sum, 'error', '読み込みに失敗しました: ' + err.message);
      cnt.textContent = '!';
    })
    .getMeetings();
}
document.getElementById('meetReload').onclick = function () { loadMeetings(true); };

// 問いの分け方（v35〜）：API が①②・(1)(2)・1. 2.・問1・Q1・改行・「/」で分けた問いを別々の欄に。
// 分けたときは上に「問いを◯個に分けました」と出し、「1つにまとめる」で元の1つの文・1欄に戻せる（この表示の間だけ）
var meetMerged = {};
// 判断フォーム（v36〜）：おすすめの案に印、「読み取り注意」、いつも最後に「その他（自由に書く）」「どれも選ばない（再会議）」。問いの欄は空欄でよい（おまかせ）
var MEET_OTHER = 'その他', MEET_NONE = '再会議', MEET_OTHER_MAX = 500, MEET_BLANK_HINT = '空欄ならおまかせ（おすすめどおり）';
function meetChoiceLabel(m, v) {
  if (v === MEET_OTHER) return 'その他（自由に書く）';
  if (v === MEET_NONE) return 'どれも選ばない（再会議）';
  var o = m.options.filter(function (x) { return x.key === v; })[0];
  return v + (o && o.text ? '（' + o.text + '）' : '');
}
function meetQs(m) { return (m.questionsSplit && meetMerged[m.num]) ? [m.questionsRaw] : (m.questions || []); }

function meetCardHtml(m) {
  var id = 'mt' + m.num.replace(/\W/g, '');
  var done = MeetSent.get(m.num);
  if (done) {   // この端末から送信済み（一覧への反映待ち）：再送できないようにフォームは出さない
    return '<section class="card sent" id="' + id + '"><h2>#' + esc(m.num) + ' ' + esc(m.title) + '</h2>' +
      '<div class="ok" style="font-size:14px">送信済み（' + esc(done.at) + '・案 ' + esc(done.choice) + '）。統合管理での処理が終わると一覧から消えます。</div></section>';
  }
  var h = '<section class="card" id="' + id + '"><h2>#' + esc(m.num) + ' ' + esc(m.title) + '</h2>';
  if (m.parseWarning) {   // 結論の読み取りがずれたかも：押すと結論の元の文（無ければ議題ファイルを見る案内）
    h += '<button type="button" class="mt-warn" id="' + id + '_warn" aria-expanded="false">読み取り注意</button>' +
      '<div class="mt-raw hidden" id="' + id + '_raw"><div>' + esc(m.parseWarning) + '</div>' +
      (m.conclusionRaw ? '<div class="muted">結論の元の文：</div><pre>' + esc(m.conclusionRaw) + '</pre>'
                       : '<div class="muted">結論の元の文はありません。下の「議題ファイルを開く」で確かめてください</div>') + '</div>';
  }
  if (m.summary) h += '<div class="mt-sum">' + esc(m.summary) + '</div>';
  if (m.recommendation) h += '<div class="reco"><b>おすすめ</b>　' + esc(m.recommendation) + '</div>';
  if (m.url) h += '<div style="margin-top:10px"><a class="link" href="' + esc(m.url) + '" target="_blank" rel="noopener">議題ファイルを開く</a></div>';
  h += '<label class="field">どの案にしますか？<span class="req">必須</span></label>' +
    m.options.map(function (o) {
      return '<label class="opt"><input type="radio" name="' + id + '_c" value="' + esc(o.key) + '">' +
        '<span><b>' + esc(o.key) + '</b>' + (o.key === m.recommendKey ? '<span class="mt-reco">おすすめ</span>' : '') + '　' + esc(o.text) +
        (o.added ? '<span class="muted mt-added">（おすすめの文から足した案）</span>' : '') + '</span></label>';
    }).join('') +
    // いつも最後に：その他（自由に書く）・どれも選ばない（再会議）
    '<label class="opt"><input type="radio" name="' + id + '_c" value="' + MEET_OTHER + '"><span><b>その他</b>　自由に書く</span></label>' +
    '<div class="mt-other hidden" id="' + id + '_otherBox"><textarea id="' + id + '_other" maxlength="' + MEET_OTHER_MAX + '" placeholder="どうしたいかを書いてください（' + MEET_OTHER_MAX + '文字まで）"></textarea></div>' +
    '<label class="opt"><input type="radio" name="' + id + '_c" value="' + MEET_NONE + '"><span><b>どれも選ばない</b>　再会議</span></label>' +
    '<div class="mt-other hidden" id="' + id + '_noneBox"><textarea id="' + id + '_none" maxlength="' + MEET_OTHER_MAX + '" placeholder="再会議の理由（任意・' + MEET_OTHER_MAX + '文字まで）"></textarea></div>';
  if (m.questionsSplit) {
    h += '<div class="mt-split muted">' + (meetMerged[m.num] ? '問いを1つにまとめています。' : '問いを' + m.questions.length + '個に分けました。') +
      '<button type="button" class="linkbtn" id="' + id + '_qmerge">' + (meetMerged[m.num] ? '問いごとに分ける' : '1つにまとめる') + '</button></div>';
  }
  var qs = meetQs(m);
  qs.forEach(function (q, i) {
    h += '<label class="field" for="' + id + '_q' + i + '">' + (qs.length > 1 ? circled(i) + ' ' : '') + esc(q) + '</label>' +
      '<textarea id="' + id + '_q' + i + '" placeholder="' + MEET_BLANK_HINT + '"></textarea>';
  });
  h += '<button class="btn" id="' + id + '_send">判断を送る</button>' +
    '<div class="muted" id="' + id + '_res" style="margin-top:10px;font-size:14px"></div></section>';
  return h;
}

function bindMeetCard(m) {
  var id = 'mt' + m.num.replace(/\W/g, '');
  var card = document.getElementById(id), btn = document.getElementById(id + '_send'), out = document.getElementById(id + '_res');
  if (!btn) return;   // 送信済みのカード（フォームなし）
  var otherBox = document.getElementById(id + '_otherBox'), otherTa = document.getElementById(id + '_other');
  var noneBox = document.getElementById(id + '_noneBox'), noneTa = document.getElementById(id + '_none');
  var syncOther = function () {
    var sel = card.querySelector('input[name="' + id + '_c"]:checked');
    otherBox.classList.toggle('hidden', !(sel && sel.value === MEET_OTHER));
    noneBox.classList.toggle('hidden', !(sel && sel.value === MEET_NONE));
  };
  card.querySelectorAll('input[name="' + id + '_c"]').forEach(function (r) {
    r.addEventListener('change', function () { syncOther(); if (r.value === MEET_OTHER) otherTa.focus(); });
  });
  var wb = document.getElementById(id + '_warn');
  if (wb) wb.onclick = function () {
    var raw = document.getElementById(id + '_raw'), open = raw.classList.toggle('hidden') === false;
    wb.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  var mg = document.getElementById(id + '_qmerge');
  if (mg) mg.onclick = function () {
    // 書きかけの答えは、まとめるときは①②を付けて1欄に、分けるときは1つ目の欄に入れる。選んだ案はそのまま
    var prev = meetQs(m).map(function (q, i) { return document.getElementById(id + '_q' + i).value.trim(); });
    var toMerge = !meetMerged[m.num];
    var keep = card.querySelector('input[name="' + id + '_c"]:checked'), keepOther = otherTa.value, keepNone = noneTa.value;
    meetMerged[m.num] = toMerge;
    card.outerHTML = meetCardHtml(m);
    bindMeetCard(m);
    var filled = prev.filter(Boolean);
    if (filled.length) {
      document.getElementById(id + '_q0').value = toMerge
        ? prev.map(function (a, i) { return a ? circled(i) + ' ' + a : ''; }).filter(Boolean).join('\n') : filled.join('\n');
    }
    if (keep) {
      document.querySelectorAll('#' + id + ' input[name="' + id + '_c"]').forEach(function (r) { if (r.value === keep.value) r.checked = true; });
    }
    document.getElementById(id + '_other').value = keepOther;
    document.getElementById(id + '_otherBox').classList.toggle('hidden', !(keep && keep.value === MEET_OTHER));
    document.getElementById(id + '_none').value = keepNone;
    document.getElementById(id + '_noneBox').classList.toggle('hidden', !(keep && keep.value === MEET_NONE));
  };
  btn.onclick = function () {
    var sel = card.querySelector('input[name="' + id + '_c"]:checked');
    if (!sel) { setMsg(out, 'error', '案を選んでください'); return; }
    var other = sel.value === MEET_OTHER ? otherTa.value.trim() : sel.value === MEET_NONE ? noneTa.value.trim() : '';
    if (sel.value === MEET_OTHER && !other) { setMsg(out, 'error', '「その他」を選んだときは、中身を書いてください'); otherTa.focus(); return; }
    if (other.length > MEET_OTHER_MAX) { setMsg(out, 'error', (sel.value === MEET_NONE ? '再会議の理由' : '「その他」') + 'は' + MEET_OTHER_MAX + '文字までです'); return; }
    var qs = meetQs(m);
    var answers = qs.map(function (q, i) {
      return { q: q, a: document.getElementById(id + '_q' + i).value.trim() };
    });
    var blank = answers.filter(function (a) { return !a.a; }).length;
    var msg = '#' + m.num + ' ' + m.title + '\n\n選んだ案: ' + meetChoiceLabel(m, sel.value) + (other ? '\n　' + (sel.value === MEET_NONE ? '理由' : '→') + ' ' + other : '') +
      (qs.length ? '\n\n質問への答え（' + (qs.length - blank) + '/' + qs.length + '件' +
        (blank ? '・空欄 ' + blank + '件はおまかせ（おすすめどおり）' : '') + '）\n' +
        answers.map(function (x, i) { return circled(i) + ' ' + x.q + '\n　→ ' + (x.a || 'おまかせ（おすすめどおり）'); }).join('\n') : '') +
      '\n\nこの判断を送ります。よいですか？';
    // 押したらすぐ無効に（確認でやめたら戻す）。同じ番号を送っている途中・送信済みなら送らない
    if (MeetSent.inflight[m.num] || MeetSent.get(m.num)) return;
    btn.disabled = true;
    var restore = function () { btn.disabled = false; btn.textContent = '判断を送る'; };
    askConfirm(msg, '判断を送る', function () {
      if (MeetSent.inflight[m.num] || MeetSent.get(m.num)) return;
      MeetSent.inflight[m.num] = true;
      btn.textContent = '送信中…';
      card.querySelectorAll('input, textarea').forEach(function (x) { x.disabled = true; });
      setMsg(out, 'muted', '送信中…（数十秒かかることがあります。閉じずにお待ちください）');
      var fail = function (text) {
        delete MeetSent.inflight[m.num];
        card.querySelectorAll('input, textarea').forEach(function (x) { x.disabled = false; });
        restore(); setMsg(out, 'error', text);
      };
      RUN
        .withSuccessHandler(function (r) {
          if (!r || !r.ok) return fail((r && r.error) || '送信に失敗しました');
          delete MeetSent.inflight[m.num];
          var at = MeetSent.stamp();
          MeetSent.put(m.num, { at: at, choice: sel.value });
          card.outerHTML = meetCardHtml(m);   // フォームを閉じて「送信済み」に
          meetNotice('#' + m.num + ' の判断を送信しました（' + at + '）' + (r.duplicate ? '。少し前に同じ判断が届いていたため、今回は送り直していません' : ''));
          loadMeetings();   // 取り直し：決定済みなら一覧から消える。残っていても「送信済み」表示になる
        })
        .withFailureHandler(function (err) { fail('送信に失敗しました: ' + err.message); })
        .submitMeetingDecide({ num: m.num, choice: sel.value, answers: answers, other_text: other });
    }, restore);
  };
}

// ---- 自動化：タブ切替（管理 / 懸賞 / 集中ガード） ----
document.querySelectorAll('#autoTabs button').forEach(function (b) {
  b.onclick = function () {
    var tab = b.dataset.tab;
    document.querySelectorAll('#autoTabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
    document.getElementById('autoListTab').classList.toggle('hidden', tab !== 'list');
    document.getElementById('sweepTab').classList.toggle('hidden', tab !== 'sweep');
    document.getElementById('rulesTab').classList.toggle('hidden', tab !== 'rules');
    if (tab === 'list') loadAutomations();
    if (tab === 'rules') { guardMsg('', ''); loadGuard(); }   // ルール（スプレッドシート）の編集画面
    if (tab === 'sweep') loadSweep();
  };
});

// ---- 自動化：懸賞 ----
var swCands = [];
var SW_LABEL = { ok: 'OK', warn: '要注意', ex: '除外', none: '−' };
var SW_STATUS = { applied: '応募済み', pending: '応募待ち', won: '当選', lost: '落選', failed: '失敗' };
function shortDate(s) {
  var m = String(s || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}:\d{2}))?/);
  return m ? (+m[2]) + '/' + (+m[3]) + (m[4] ? ' ' + m[4] : '') : String(s || '');
}

var scData = null, scBusy = false;
function loadSweep(force) {
  if (window.SweepPosts) SweepPosts.load();   // 投稿予定（js/sweepposts.js）
  if (window.SweepEntries) SweepEntries.load();   // 応募状況（js/sweepentries.js）
  loadSweepCandidates();
  var sum = document.getElementById('swSummary');
  setMsg(sum, 'muted', '読み込み中…');
  RUN.withForce(force === true)
    .withSuccessHandler(renderSweep)
    .withFailureHandler(function (err) {
      setMsg(sum, 'error', '読み込みに失敗しました: ' + err.message);
      document.getElementById('swCount').textContent = '!';
    })
    .getSweep();
}
document.getElementById('swReload').onclick = function () { loadSweep(true); };

function updateSweepHeaderCount() {
  var cnt = document.getElementById('swCount');
  if (!cnt) return;
  var sheetN = (swCands || []).filter(function (c) { return c.kind !== 'ex'; }).length;
  var scN = scData && scData.pending ? scData.pending.filter(function (c) { return c.kind !== 'ex'; }).length : 0;
  var total = sheetN + scN;
  cnt.textContent = total + '件';
  cnt.classList.toggle('zero', total === 0);
}

function loadSweepCandidates() {
  var box = document.getElementById('scBox');
  if (!box) return;
  api('sc_list', {}).then(function (d) {
    scData = d;
    renderSweepCandidates();
    updateSweepHeaderCount();
  }, function (err) {
    if (err && err.auth) return;
    box.innerHTML = '<div class="error" style="font-size:13px;margin:8px 0">懸賞候補を読み込めませんでした: ' + esc(err.message) + '</div>';
  });
}

function renderSweepCandidates() {
  var box = document.getElementById('scBox');
  if (!box || !scData) return;
  var pend = scData.pending || [], appr = scData.approved || [], run = scData.running || [], hist = scData.history || [];
  if (!pend.length && !appr.length && !run.length && !hist.length) { box.innerHTML = ''; return; }
  var ST_LBL = { done: '応募済み', failed: '応募失敗', rejected: '却下' };
  var h = '<div class="sc-wrap">';
  if (pend.length) {
    h += '<div class="subhead" style="margin-top:8px">承認待ち（Muse提出 ' + pend.length + '件）</div>';
    (scData.batches || []).forEach(function (b) {
      var approvable = (b.candidates || []).filter(function (c) { return c.kind !== 'ex'; });
      h += '<details class="swb-batch" open><summary class="swb-head"><span class="swb-bname">' + esc(b.label) + '</span><span class="swb-bcnt">候補 ' + b.candidates.length + '件</span></summary><div class="swb-body">';
      h += '<div class="swb-batch-act">' +
        '<button type="button" class="btn small" data-sc-batch="approve" data-batch="' + esc(b.batchId) + '"' + (scBusy || !approvable.length ? ' disabled' : '') + '>この回をすべて承認</button>' +
        '<button type="button" class="btn secondary small" data-sc-batch="reject" data-batch="' + esc(b.batchId) + '"' + (scBusy ? ' disabled' : '') + '>この回をすべて却下</button></div>';
      b.candidates.forEach(function (c) {
        var meta = [];
        if (c.prize) meta.push('賞品: ' + c.prize);
        if (c.deadline) meta.push('締切: ' + c.deadline);
        if (c.action) meta.push(c.action);
        h += '<div class="swb-item swb-cand ' + esc(c.kind) + '"><div class="swb-ctop">' +
          (c.url ? '<a class="swb-cname" href="' + esc(c.url) + '" target="_blank" rel="noopener noreferrer">' + esc(c.name) + '</a>' : '<span class="swb-cname">' + esc(c.name) + '</span>') +
          '<span class="badge ' + esc(c.kind) + '">' + esc(c.verdict || 'OK') + '</span></div>' +
          (meta.length ? '<div class="swb-cmeta muted">' + esc(meta.join(' ・ ')) + '</div>' : '') +
          (c.note ? '<div class="swb-cnote">' + esc(c.note) + '</div>' : '') +
          '<div class="swb-ibtns">' +
            '<button type="button" class="btn small" data-sc-act="approve" data-id="' + esc(c.id) + '"' + (scBusy || c.kind === 'ex' ? ' disabled' : '') + '>承認</button>' +
            '<button type="button" class="btn secondary small" data-sc-act="reject" data-id="' + esc(c.id) + '"' + (scBusy ? ' disabled' : '') + '>却下</button>' +
          '</div></div>';
      });
      h += '</div></details>';
    });
  }
  if (appr.length) {
    h += '<div class="subhead">承認済み・実行待ち（' + appr.length + '件）</div>' +
      '<div class="muted sp-note">自動では開始されません。Museアプリを開いて懸賞チャットで一言送ると実行が始まります。</div>';
    appr.forEach(function (c) {
      h += '<div class="swb-item swb-ready-item"><div class="swb-ctop">' +
        (c.url ? '<a class="swb-cname" href="' + esc(c.url) + '" target="_blank" rel="noopener noreferrer">' + esc(c.name) + '</a>' : '<span class="swb-cname">' + esc(c.name) + '</span>') +
        '<span class="badge pending">実行待ち</span></div>' +
        '<div class="swb-cmeta muted">' + esc(c.batchLabel) + (c.prize ? '・' + esc(c.prize) : '') + (c.deadline ? '・締切 ' + esc(c.deadline) : '') + '</div>' +
        '<div class="swb-ibtns"><button type="button" class="btn secondary small" data-sc-act="cancel" data-id="' + esc(c.id) + '"' + (scBusy ? ' disabled' : '') + '>承認を取り消す</button></div></div>';
    });
  }
  if (run.length) {
    h += '<div class="subhead">実行中（' + run.length + '件）</div>';
    run.forEach(function (c) {
      h += '<div class="swb-item"><div class="swb-ctop"><span class="swb-cname">' + esc(c.name) + '</span><span class="badge ok">実行中</span></div>' +
        '<div class="swb-cmeta muted">' + esc(c.batchLabel) + '</div></div>';
    });
  }
  if (hist.length) {
    h += '<details class="sp-hist"><summary>懸賞候補の最近の結果（' + hist.length + '件）</summary>' + hist.map(function (c) {
      return '<div class="entry"><div class="top"><span class="cn">' + esc(c.name) + '</span><span class="badge ' + (c.status === 'done' ? 'ok' : c.status === 'failed' ? 'late' : '') + '">' + esc(ST_LBL[c.status] || c.status) + '</span></div>' +
        '<div class="cs">' + esc(c.batchLabel) + (c.resultNote ? '・' + esc(c.resultNote) : '') + '</div></div>';
    }).join('') + '</details>';
  }
  h += '</div>';
  box.innerHTML = h;
  var out = document.getElementById('swResult');
  box.querySelectorAll('[data-sc-act]').forEach(function (b) {
    b.onclick = function () {
      if (scBusy) return;
      var id = b.dataset.id, dec = b.dataset.scAct;
      scBusy = true; renderSweepCandidates();
      setMsg(out, 'muted', '送信中…');
      api('sc_decide', { id: id, decision: dec }).then(function (r) {
        scBusy = false;
        if (!r || !r.ok) throw new Error((r && r.error) || '処理できませんでした');
        var msg = dec === 'approve'
          ? '承認済み・実行待ちにしました' + (r.notify && r.notify.sent ? '（Discord「懸賞」へ通知しました）' : '')
          : dec === 'cancel' ? '承認を取り消しました' : '却下しました';
        setMsg(out, 'ok', msg);
        loadSweepCandidates();
        if (window.Inbox && Inbox.load) Inbox.load();
      }).catch(function (err) {
        scBusy = false; setMsg(out, 'error', err.message); loadSweepCandidates();
      });
    };
  });
  box.querySelectorAll('[data-sc-batch]').forEach(function (b) {
    b.onclick = function () {
      if (scBusy) return;
      var bid = b.dataset.batch, dec = b.dataset.scBatch;
      var grp = (scData.batches || []).filter(function (x) { return x.batchId === bid; })[0];
      if (!grp) return;
      var ids = grp.candidates.filter(function (c) { return dec === 'reject' || c.kind !== 'ex'; }).map(function (c) { return c.id; });
      if (!ids.length) return;
      askConfirm(grp.label + ' の懸賞候補 ' + ids.length + '件をまとめて' + (dec === 'approve' ? '承認（実行待ちへ）' : '却下') + 'します。\n\nよいですか？',
        dec === 'approve' ? 'まとめて承認' : 'まとめて却下', function () {
          scBusy = true; renderSweepCandidates();
          setMsg(out, 'muted', '送信中…');
          api('sc_decide', { ids: ids, decision: dec }).then(function (r) {
            scBusy = false;
            if (!r || !r.ok) throw new Error((r && r.error) || '処理できませんでした');
            setMsg(out, 'ok', grp.label + '：' + (r.updatedCount || 0) + '件を' + (dec === 'approve' ? '承認済み・実行待ちにしました' + (r.notify && r.notify.sent ? '（Discord「懸賞」へ通知しました）' : '') : '却下しました'));
            loadSweepCandidates();
            if (window.Inbox && Inbox.load) Inbox.load();
          }).catch(function (err) {
            scBusy = false; setMsg(out, 'error', err.message); loadSweepCandidates();
          });
        });
    };
  });
}

// 承認の結果（API が sweep_approvals.json から案件IDごとに一番新しい状態を返す）。もう一度承認した直後は、
// Muse がレコードを書くまでのあいだも「応募待ち」に見せる（二重承認よけ。端末に30分だけ覚える）
var SW_AP_CLASS = { waiting: 'pending', applied: 'ok', notApplied: 'late', failed: 'late', unknown: '' };
var SW_RETRY_KEY = 'ikkatsu_sw_retry';
function swRetried() {
  try {
    var o = JSON.parse(localStorage.getItem(SW_RETRY_KEY) || '{}'), now = Date.now(), out = {};
    Object.keys(o).forEach(function (id) { if (now - o[id] < 30 * 60000) out[id] = o[id]; });
    return out;
  } catch (e) { return {}; }
}
function swMarkRetried(id) {
  var o = swRetried(); o[id] = Date.now();
  try { localStorage.setItem(SW_RETRY_KEY, JSON.stringify(o)); } catch (e) {}
}
function swNowJst() {
  var p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  var v = {}; p.forEach(function (x) { v[x.type] = x.value; });
  return v.year + '-' + v.month + '-' + v.day + ' ' + v.hour + ':' + v.minute;
}
// 締切を過ぎたか（時刻つきなら時刻まで、日付だけならその日の終わりまで有効。分からなければ過ぎていない扱い）
function swPastDeadline(dl) {
  var m = String(dl || '').match(/^(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (!m) return false;
  var now = swNowJst();
  return m[2] ? (m[1] + ' ' + ('0' + m[2]).slice(-2) + ':' + m[3]) < now : m[1] < now.slice(0, 10);
}
// 案件の承認の状態（端末で覚えたもう一度承認を足す）
function swApState(c) {
  var st = (swAp && c.id && swAp[c.id]) || null, rt = swRetried()[c.id];
  if (rt && (!st || st.state !== 'waiting')) {
    // サーバーのレコードがもう一度承認より新しければそちらを使う
    var t = st && st.requestedAt ? Date.parse(st.requestedAt.replace(' ', 'T') + ':00+09:00') : 0;
    if (!(t && t >= rt - 60000)) return { state: 'waiting', label: '応募待ち', note: '承認しました（反映待ち）', local: true };
  }
  return st;
}
function swCanRetry(c) {
  var st = swApState(c);
  return !!(st && (st.state === 'notApplied' || st.state === 'failed') && c.id && c.kind !== 'ex' && !swPastDeadline(c.deadline));
}
var swAp = null;

function renderSweep(r) {
  swCands = r.candidates;
  swAp = r.approvals || {};
  var live = swCands.filter(function (c) { return c.kind !== 'ex'; });
  var ex = swCands.filter(function (c) { return c.kind === 'ex'; });
  updateSweepHeaderCount();
  document.getElementById('swSummary').textContent = r.checkedAt + ' 時点（状態ファイル更新: ' + (r.updatedAt || '不明') + '）';

  function row(c, i) {
    var st = swApState(c);
    var can = c.kind !== 'ex' && !!c.id && !(st && st.state === 'waiting');
    var meta = [];
    meta.push('締切 ' + (c.deadline ? shortDate(c.deadline) : '不明'));
    if (c.prize) meta.push('賞品 ' + c.prize);
    if (c.announceText) meta.push('発表：' + c.announceText);
    return '<label class="cand ' + c.kind + '">' +
      '<input type="checkbox" class="swChk" data-i="' + i + '"' + (can ? '' : ' disabled') + '>' +
      '<div class="body"><div class="top" style="display:flex;justify-content:space-between;gap:8px;align-items:center">' +
      '<span class="cn">' + esc(c.name || '（案件名なし）') + '</span>' +
      '<span class="badge ' + c.kind + '">' + esc(c.verdict || SW_LABEL[c.kind]) + '</span></div>' +
      '<div class="cs">' + esc(meta.join(' ・ ')) + '</div>' +
      (c.note ? '<div class="ai">AI: ' + esc(c.note) + '</div>' : '') +
      (c.url ? '<div class="cs"><a href="' + esc(c.url) + '" target="_blank" rel="noopener">応募ページを開く</a></div>' : '') +
      (c.kind !== 'ex' && !c.id ? '<div class="cs">案件IDがないため個別に選べません（「全部」には含まれます）</div>' : '') +
      (st ? '<div class="swap"><span class="badge ' + (SW_AP_CLASS[st.state] || '') + '">' + esc(st.label) + '</span>' +
        (st.note ? ' <span class="cs">' + esc(st.note) + '</span>' : '') +
        (st.state === 'waiting' && !st.local ? ' <span class="cs">（' + esc(shortDate(st.requestedAt)) + ' 承認）</span>' : '') + '</div>' : '') +
      (swCanRetry(c) ? '<button type="button" class="mini swRetry" data-i="' + i + '">もう一度承認</button>' : '') +
      '</div></label>';
  }
  var html = live.map(function (c) { return row(c, swCands.indexOf(c)); }).join('') ||
    '<p class="muted" style="margin:8px 0 0">いま応募候補はありません</p>';
  if (ex.length) {
    html += '<div class="subhead">除外（' + ex.length + '件・代理応募しません）</div>' +
      ex.map(function (c) { return row(c, swCands.indexOf(c)); }).join('');
  }
  document.getElementById('swList').innerHTML = html;
  if (r.approvalsError) document.getElementById('swList').innerHTML += '<p class="error" style="font-size:13px">' + esc(r.approvalsError) + '</p>';
  var inList = {};
  swCands.forEach(function (c) { if (c.id) inList[c.id] = true; });
  var past = (r.approvalsRecent || []).filter(function (x) { return !inList[x.id]; });
  if (past.length) {
    document.getElementById('swList').innerHTML += '<div class="subhead">最近の承認の結果（14日・キューから外れたもの）</div>' + past.map(function (x) {
      return '<div class="entry"><div class="top"><span class="cn">' + esc(x.name || x.id) + '</span><span class="badge ' + (SW_AP_CLASS[x.state] || '') + '">' + esc(x.label) + '</span></div>' +
        '<div class="cs">' + esc(shortDate(x.at)) + (x.note ? '<br>' + esc(x.note) : '') + '</div></div>';
    }).join('');
  }
  document.querySelectorAll('.swChk').forEach(function (x) { x.onchange = updateSweepButtons; });
  document.querySelectorAll('.swRetry').forEach(function (b) {
    b.onclick = function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      var c = swCands[+b.dataset.i];
      if (!c || !swCanRetry(c)) return;
      var out = document.getElementById('swResult');
      askConfirm('「' + (c.name || c.id) + '」をもう一度承認します（代理応募がもう一度走ります）。\n\nよいですか？', 'もう一度承認', function () {
        b.disabled = true;
        setMsg(out, 'muted', '送信中…');
        RUN.withSuccessHandler(function (x) {
          if (!x || !x.ok) { b.disabled = false; setMsg(out, 'error', (x && x.error) || '送れませんでした'); return; }
          swMarkRetried(c.id);
          setMsg(out, 'ok', '「' + (c.name || c.id) + '」をもう一度承認しました。結果はこの画面に出ます。');
          renderSweep(r);
        }).withFailureHandler(function (err) { b.disabled = false; setMsg(out, 'error', '送信に失敗しました: ' + err.message); })
          .submitSweepApprove({ ids: [c.id] });
      });
    };
  });
  document.getElementById('swSendAll').textContent = '全部（除外以外）を代理応募（' + live.length + '件）';
  document.getElementById('swSendAll').disabled = live.length === 0;
  updateSweepButtons();

  // 応募中（旧 sweep.entries）の表示は v41 でやめた。応募状況は js/sweepentries.js（sw_list）
}

function checkedCands() {
  return Array.prototype.map.call(document.querySelectorAll('.swChk:checked'), function (x) { return swCands[+x.dataset.i]; });
}
function updateSweepButtons() {
  var n = checkedCands().length, b = document.getElementById('swSendChecked');
  b.disabled = n === 0;
  b.textContent = 'チェックしたものを代理応募' + (n ? '（' + n + '件）' : '');
}

function sendSweep(req, msg) {
  var out = document.getElementById('swResult');
  askConfirm(msg, '代理応募する', function () {
    var b1 = document.getElementById('swSendChecked'), b2 = document.getElementById('swSendAll');
    b1.disabled = b2.disabled = true;
    setMsg(out, 'muted', '送信中…');
    RUN
      .withSuccessHandler(function (r) {
        if (r.ok) {
          if (req.ids) req.ids.forEach(swMarkRetried);
          document.querySelectorAll('.swChk:checked').forEach(function (x) { x.checked = false; });
          setMsg(out, 'ok', '受け付けました。代理応募は順に進みます（結果は「応募中」に反映。ログインが要るものなどは「あなた待ち」に出ます）。');
        } else {
          setMsg(out, 'error', r.error);
        }
        b2.disabled = swCands.filter(function (c) { return c.kind !== 'ex'; }).length === 0;
        updateSweepButtons();
      })
      .withFailureHandler(function (err) {
        setMsg(out, 'error', '送信に失敗しました: ' + err.message);
        b2.disabled = false;
        updateSweepButtons();
      })
      .submitSweepApprove(req);
  });
}
document.getElementById('swSendChecked').onclick = function () {
  var cs = checkedCands();
  if (!cs.length) return;
  sendSweep({ ids: cs.map(function (c) { return c.id; }) },
    cs.length + '件を代理応募します。\n\n' + cs.map(function (c) { return '・' + c.name; }).join('\n') + '\n\nよいですか？');
};
document.getElementById('swSendAll').onclick = function () {
  var live = swCands.filter(function (c) { return c.kind !== 'ex'; });
  sendSweep({ all: true },
    '除外以外の全部（いま表示中 ' + live.length + '件）を代理応募します。\n※送信の時点でキューにある除外以外の案件がすべて対象になります。\n\nよいですか？');
};

// ---- 自動化 > ルール：スプレッドシート「ルール」（旧名「除外ルール」。タブ名は据え置き） ----
// 書き込みはサーバー側で「読み直し→中身で行を探す→1行だけなら書く」。終わったら読み直して描き直す。
var guard = { tab: 'lms', data: null, edit: null };
var G_RULE = {
  lms: { sheet: 'LMS除外ルール', desc: '科目パターンとキーワードの両方に当てはまるLMSの課題を除外します。' },
  grad: { sheet: '院試カウント除外', desc: '当てはまる課題は、院試勉強の見送り判定で数えません。' }
};
function guardMsg(cls, text) {
  var el = document.getElementById('guardMsg');
  el.className = cls + (text ? '' : ' hidden'); el.textContent = text || '';
}
// 書き込みの応答に入っていた一覧で描き直す（読み直しの往復をしない）
function guardApply(data) {
  DataCache.put('guard', {}, data);
  guard.data = data;
  var sum = document.getElementById('guardSummary');
  sum.className = 'muted';
  sum.innerHTML = esc(data.checkedAt) + ' 時点・<a href="' + esc(data.sheetUrl) + '" target="_blank" rel="noopener" style="color:#0071e3;text-decoration:none">シートを開く</a>';
  renderGuard();
}
function loadGuard(force) {
  var sum = document.getElementById('guardSummary');
  sum.className = 'muted'; sum.textContent = '読み込み中…';
  RUN.withForce(force === true)
    .withSuccessHandler(function (r) {
      guard.data = r;
      sum.innerHTML = esc(r.checkedAt) + ' 時点・<a href="' + esc(r.sheetUrl) + '" target="_blank" rel="noopener" style="color:#0071e3;text-decoration:none">シートを開く</a>';
      renderGuard();
    })
    .withFailureHandler(function (err) { setMsg(sum, 'error', '読み込みに失敗しました: ' + err.message); })
    .getGuard();
}
document.getElementById('guardReload').onclick = function () { guardMsg('', ''); loadGuard(true); };
document.querySelectorAll('#guardTabs button').forEach(function (b) {
  b.onclick = function () {
    guard.tab = b.dataset.g; guard.edit = null; guardMsg('', '');
    document.querySelectorAll('#guardTabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
    if (guard.data) renderGuard();
  };
});

/** サーバーの書き込み関数を呼ぶ。成功したら読み直す。keepForm=true なら失敗時に入力を残す */
function guardCall(fn, arg, okText, keepForm) {
  var body = document.getElementById('guardBody');
  body.querySelectorAll('input,button,select,textarea').forEach(function (x) { x.disabled = true; });
  guardMsg('muted', '書き込み中…');
  var fail = function (text) {
    guardMsg('error', text);
    if (keepForm) body.querySelectorAll('input,button,select,textarea').forEach(function (x) { x.disabled = false; });
    else loadGuard();
  };
  RUN
    .withSuccessHandler(function (r) {
      if (!r || !r.ok) return fail((r && r.error) || '書き込みに失敗しました');
      guard.edit = null; guardMsg('ok', okText);
      if (r.guard) guardApply(r.guard); else loadGuard();
    })
    .withFailureHandler(function (err) { fail('書き込みに失敗しました: ' + err.message); })[fn](arg);
}

// 有効スイッチ：押した瞬間に見た目を変え、その行だけ裏で保存する（ほかの行は触れるまま）。
// 同じ行を続けて押したら、送信中の分が終わってから最後の状態だけ送る。失敗したらその行だけ元に戻す。
var gToggle = {};
function guardToggle(cb, key, apply, fn, argOf, okText, reloadAfter) {
  var st = gToggle[key];
  if (!st) st = gToggle[key] = { confirmed: !cb.checked, busy: false };
  st.want = cb.checked;
  var paint = function (v) {
    if (apply) apply(v);
    var row = cb.closest('.grule');
    if (row) row.classList.toggle('off', !v);
    if (cb.isConnected) cb.checked = v;
  };
  paint(st.want);
  pump();
  function pump() {
    if (st.busy) return;
    if (st.want === st.confirmed) { settle(); return; }
    var v = st.want;
    st.busy = true;
    RUN
      .withSuccessHandler(function (r) {
        st.busy = false;
        if (!r || !r.ok) return fail((r && r.error) || '書き込みに失敗しました');
        st.confirmed = v;
        if (r.guard) { guard.latest = r.guard; DataCache.put('guard', {}, r.guard); }
        guardMsg('ok', okText(v));
        pump();
      })
      .withFailureHandler(function (err) { st.busy = false; fail('書き込みに失敗しました: ' + err.message); })[fn](argOf(v));
  }
  function fail(text) {
    st.want = st.confirmed;
    paint(st.confirmed);
    guardMsg('error', text + '（この行は元に戻しました）');
    settle();
  }
  function settle() {
    delete gToggle[key];
    if (reloadAfter) guard.reloadWanted = true;
    // 保存中のスイッチが無くなってから、必要なら一覧を読み直す
    if (guard.reloadWanted && !Object.keys(gToggle).length) {
      guard.reloadWanted = false;
      if (guard.latest) { var d = guard.latest; guard.latest = null; guardApply(d); } else loadGuard();
    }
  }
}

function renderGuard() {
  var t = guard.tab, html;
  if (t === 'lms' || t === 'grad') html = guardRulesHtml(t);
  else if (t === 'ep') html = guardEpHtml();
  else if (t === 'aikw') html = guardAiKwHtml();
  else if (t === 'schedule') html = guardSchedHtml();
  else if (t === 'items') html = guardItemsHtml();
  else html = guardMemoHtml();
  document.getElementById('guardBody').innerHTML = html;
  if (t === 'lms' || t === 'grad') guardBindRules(t);
  else if (t === 'ep') guardBindEp();
  else if (t === 'aikw') guardBindAiKw();
  else if (t === 'schedule') guardBindSched();
  else if (t === 'items') guardBindItems();
  else guardBindMemo();
}

// --- 除外ルール（LMS / 院試） ---
function guardRulesHtml(t) {
  var d = guard.data[t], g = G_RULE[t];
  var on = d.rules.filter(function (r) { return r.enabled; }).length;
  var h = '<section class="card"><h2>' + g.sheet + ' <span class="count' + (on ? '' : ' zero') + '">有効 ' + on + '件</span></h2>' +
    '<div class="muted" style="font-size:13px;margin-bottom:4px">' + g.desc + '</div>';
  var ed = guard.edit && guard.edit.kind === 'rule' && guard.edit.tab === t ? guard.edit.i : -1;
  h += d.rules.length ? d.rules.map(function (r, i) {
    var sw = '<label class="sw"><input type="checkbox" data-i="' + i + '"' + (r.enabled ? ' checked' : '') + ' aria-label="有効"><span></span></label>';
    if (i === ed) {   // 編集中：入力欄に変える（スイッチはそのまま）
      var f = function (id, label, v, req) {
        return '<label class="field" for="' + id + '">' + label + (req ? '<span class="req">必須</span>' : '') + '</label>' +
          '<input type="text" id="' + id + '" value="' + esc(v) + '">';
      };
      return '<div class="grule editing" style="align-items:flex-start">' + sw + '<div class="body">' +
        f('geRPattern', '科目パターン', r.pattern, true) + f('geRKeyword', 'キーワード', r.keyword, true) +
        f('geRPeriod', '適用期間', r.period) + f('geRMemo', 'メモ', r.memo) +
        '<div class="row2"><div><button type="button" class="btn" id="geRSave">保存</button></div>' +
        '<div><button type="button" class="btn secondary" id="geRCancel">キャンセル</button></div></div></div></div>';
    }
    var sub = ['キーワード: ' + r.keyword];
    if (r.period) sub.push('期間: ' + r.period);
    if (r.memo) sub.push(r.memo);
    return '<div class="grule' + (r.enabled ? '' : ' off') + '">' +
      sw + '<div class="body"><div class="cn">' + esc(r.pattern) + '</div><div class="cs">' + sub.map(esc).join('<br>') + '</div>' +
      '<div class="gbtns"><button type="button" class="mini" data-red="' + i + '">編集</button>' +
      '<button type="button" class="mini del" data-del="' + i + '">削除</button></div></div></div>';
  }).join('') : '<p class="muted" style="font-size:14px">ルールはまだありません</p>';
  h += '</section>';

  // よく出る課題（Muse が作る lms_recurring.json）
  var rec = guard.data.recurring;
  h += '<section class="card"><h2>よく出る課題</h2>';
  if (guard.data.recurringError) h += '<div class="error" style="font-size:13px">' + esc(guard.data.recurringError) + '</div>';
  if (!rec || !rec.items.length) {
    h += '<p class="muted" style="font-size:14px;margin:0">Museが候補を作るとここに出ます</p>';
  } else {
    h += '<div class="muted" style="font-size:13px">スイッチを入れると「' + g.sheet + '」に追加されます（同じルールがあれば有効を切り替えるだけ）' +
      (rec.generatedAt ? '。' + esc(shortDate(rec.generatedAt)) + ' 作成' : '') + '</div>';
    h += rec.items.map(function (x, i) {
      var r = guardRuleOf(t, x.pattern, x.keyword), isOn = !!(r && r.enabled);
      var sub = 'キーワード: ' + x.keyword + '　' + x.count + '回' + (x.lastSeen ? '・最終 ' + shortDate(x.lastSeen) : '');
      return '<div class="grule' + (isOn ? '' : ' off') + '">' +
        '<label class="sw"><input type="checkbox" data-rec="' + i + '"' + (isOn ? ' checked' : '') + ' aria-label="除外する"><span></span></label>' +
        '<div class="body"><div class="cn">' + esc(x.pattern) + '</div><div class="cs">' + esc(sub) +
        (x.examples.length ? '<br>例: ' + esc(x.examples.slice(0, 2).join(' / ')) : '') +
        (r && !r.enabled ? '<br>シートにあり（いまは無効）' : '') + '</div></div></div>';
    }).join('');
  }
  h += '</section>';

  h += '<section class="card"><h2>ルールを追加</h2>' +
    '<label class="field" for="gaPattern">科目パターン<span class="req">必須</span></label><input type="text" id="gaPattern" placeholder="例：〇〇演習 / 〇〇*（* で途中まで）">' +
    '<label class="field" for="gaKeyword">キーワード<span class="req">必須</span></label><input type="text" id="gaKeyword" placeholder="例：小テスト">' +
    '<label class="field" for="gaPeriod">適用期間（任意）</label><input type="text" id="gaPeriod">' +
    '<label class="field" for="gaMemo">メモ（任意）</label><input type="text" id="gaMemo">' +
    '<button type="button" class="btn" id="gaAdd">追加する（有効で末尾に）</button></section>';
  return h;
}
function guardRuleOf(t, pattern, keyword) {
  return guard.data[t].rules.filter(function (r) { return r.pattern === pattern && r.keyword === keyword; })[0] || null;
}
function guardBindRules(t) {
  var d = guard.data[t], body = document.getElementById('guardBody');
  body.querySelectorAll('input[data-i]').forEach(function (cb) {
    cb.onchange = function () {
      var r = d.rules[+cb.dataset.i];
      guardToggle(cb, 'rule|' + t + '|' + r.pattern + '|' + r.keyword, function (v) { r.enabled = v; },
        'guardRuleSet', function (v) { return { tab: t, pattern: r.pattern, keyword: r.keyword, enabled: v }; },
        function (v) { return '「' + r.pattern + '／' + r.keyword + '」を' + (v ? '有効' : '無効') + 'にしました'; });
    };
  });
  body.querySelectorAll('button[data-del]').forEach(function (b) {
    b.onclick = function () {
      var r = d.rules[+b.dataset.del];
      askConfirm('「' + G_RULE[t].sheet + '」から次のルールを削除します。\n\n科目パターン: ' + r.pattern + '\nキーワード: ' + r.keyword +
        '\n\nよいですか？', '削除する', function () {
        guardCall('guardRuleDelete', { tab: t, pattern: r.pattern, keyword: r.keyword }, '「' + r.pattern + '／' + r.keyword + '」を削除しました');
      });
    };
  });
  body.querySelectorAll('button[data-red]').forEach(function (b) {
    b.onclick = function () { guard.edit = { kind: 'rule', tab: t, i: +b.dataset.red }; guardMsg('', ''); renderGuard(); };
  });
  if (document.getElementById('geRSave')) {
    var orig = d.rules[guard.edit.i];
    document.getElementById('geRCancel').onclick = function () { guard.edit = null; guardMsg('', ''); renderGuard(); };
    document.getElementById('geRSave').onclick = function () {
      var v = function (id) { return document.getElementById(id).value.trim(); };
      var row = { pattern: v('geRPattern'), keyword: v('geRKeyword'), period: v('geRPeriod'), memo: v('geRMemo') };
      if (!row.pattern || !row.keyword) { guardMsg('error', '科目パターンとキーワードを入れてください'); return; }
      var other = guardRuleOf(t, row.pattern, row.keyword);
      if (other && other !== orig) { guardMsg('error', '「' + row.pattern + '／' + row.keyword + '」はほかのルールにあります'); return; }
      guardCall('guardRuleEdit', { tab: t, orig: { pattern: orig.pattern, keyword: orig.keyword }, row: row },
        '保存しました: ' + row.pattern + '／' + row.keyword, true);
    };
  }
  body.querySelectorAll('input[data-rec]').forEach(function (cb) {
    cb.onchange = function () {
      var x = guard.data.recurring.items[+cb.dataset.rec];
      // シートに行が足されることがあるので、保存が全部終わったら一覧を静かに読み直す
      guardToggle(cb, 'rec|' + t + '|' + x.pattern + '|' + x.keyword, null,
        'guardRecurringSet', function (v) { return { tab: t, pattern: x.pattern, keyword: x.keyword, on: v }; },
        function (v) { return '「' + x.pattern + '／' + x.keyword + '」を' + (v ? '除外に入れました' : '無効にしました'); }, true);
    };
  });
  document.getElementById('gaAdd').onclick = function () {
    var v = function (id) { return document.getElementById(id).value.trim(); };
    var req = { tab: t, pattern: v('gaPattern'), keyword: v('gaKeyword'), period: v('gaPeriod'), memo: v('gaMemo') };
    if (!req.pattern || !req.keyword) { guardMsg('error', '科目パターンとキーワードを入れてください'); return; }
    if (guardRuleOf(t, req.pattern, req.keyword)) { guardMsg('error', '同じルールがすでにあります（スイッチで切り替えてください）'); return; }
    guardCall('guardRuleAdd', req, '「' + req.pattern + '／' + req.keyword + '」を追加しました', true);
  };
}

// --- 予想問題除外（有効｜キーワード｜科目（空なら全科目）｜メモ）。切り替えと追加だけ（消す・直すはシートで） ---
function guardEpHtml() {
  var d = guard.data.ep || { rules: [], missing: true };
  if (d.missing) return '<section class="card"><h2>予想問題除外</h2><p class="error" style="font-size:14px">シートに「予想問題除外」タブがありません</p></section>';
  var on = d.rules.filter(function (r) { return r.enabled; }).length;
  var h = '<section class="card"><h2>予想問題除外 <span class="count' + (on ? '' : ' zero') + '">有効 ' + on + '件</span></h2>' +
    '<div class="muted" style="font-size:13px;margin-bottom:4px">ファイル名にこの言葉が入る資料は予想問題に使わない（科目が空なら全科目）</div>';
  h += d.rules.length ? d.rules.map(function (r, i) {
    var sub = [r.subject ? '科目: ' + r.subject : '全科目'];
    if (r.memo) sub.push(r.memo);
    return '<div class="grule' + (r.enabled ? '' : ' off') + '">' +
      '<label class="sw"><input type="checkbox" data-ep="' + i + '"' + (r.enabled ? ' checked' : '') + ' aria-label="有効"><span></span></label>' +
      '<div class="body"><div class="cn">' + esc(r.keyword) + '</div><div class="cs">' + sub.map(esc).join('<br>') + '</div></div></div>';
  }).join('') : '<p class="muted" style="font-size:14px">ルールはまだありません</p>';
  h += '</section><section class="card"><h2>ルールを追加</h2>' +
    '<label class="field" for="geEpKeyword">キーワード<span class="req">必須</span></label><input type="text" id="geEpKeyword" placeholder="例：ガイダンス">' +
    '<label class="field" for="geEpSubject">科目（空なら全科目）</label><input type="text" id="geEpSubject">' +
    '<label class="field" for="geEpMemo">メモ（任意）</label><input type="text" id="geEpMemo">' +
    '<button type="button" class="btn" id="geEpAdd">追加する（有効で）</button></section>';
  return h;
}
function guardBindEp() {
  var d = guard.data.ep, body = document.getElementById('guardBody');
  if (!d || d.missing) return;
  var label = function (r) { return '「' + r.keyword + '／' + (r.subject || '全科目') + '」'; };
  body.querySelectorAll('input[data-ep]').forEach(function (cb) {
    cb.onchange = function () {
      var r = d.rules[+cb.dataset.ep];
      guardToggle(cb, 'ep|' + r.keyword + '|' + r.subject, function (v) { r.enabled = v; },
        'guardEpSet', function (v) { return { keyword: r.keyword, subject: r.subject, enabled: v }; },
        function (v) { return label(r) + 'を' + (v ? '有効' : '無効') + 'にしました'; });
    };
  });
  document.getElementById('geEpAdd').onclick = function () {
    var v = function (id) { return document.getElementById(id).value.trim(); };
    var req = { keyword: v('geEpKeyword'), subject: v('geEpSubject'), memo: v('geEpMemo') };
    if (!req.keyword) { guardMsg('error', 'キーワードを入れてください'); return; }
    if (d.rules.some(function (r) { return r.keyword === req.keyword && r.subject === req.subject; })) { guardMsg('error', '同じルールがすでにあります（スイッチで切り替えてください）'); return; }
    guardCall('guardEpAdd', req, label(req) + 'を追加しました', true);
  };
}

// --- AI活用キーワード（有効｜AI｜検索語｜除外語｜メモ）。AI と検索語は追加のときだけ。既存行は除外語とメモだけ直せる ---
function guardAiKwHtml() {
  var d = guard.data.aikw || { rules: [], missing: true };
  if (d.missing) return '<section class="card"><h2>AI活用キーワード</h2><p class="error" style="font-size:14px">シートに「AI活用キーワード」タブがありません</p></section>';
  var ais = d.ais || ['Claude', 'Gemini', 'Muse'];
  var on = d.rules.filter(function (r) { return r.enabled; }).length;
  var ed = guard.edit && guard.edit.kind === 'aikw' ? guard.edit.i : -1;
  var h = '<section class="card"><h2>AI活用キーワード <span class="count' + (on ? '' : ' zero') + '">有効 ' + on + '件</span></h2>' +
    '<div class="muted" style="font-size:13px;margin-bottom:4px">AI活用カードの収集がこの語で検索します（除外語が入る投稿は拾わない）</div>';
  h += d.rules.length ? d.rules.map(function (r, i) {
    var sw = '<label class="sw"><input type="checkbox" data-ak="' + i + '"' + (r.enabled ? ' checked' : '') + ' aria-label="有効"><span></span></label>';
    var head = '<div class="cn">' + esc(r.query) + '</div>';
    if (i === ed) {
      return '<div class="grule editing" style="align-items:flex-start">' + sw + '<div class="body">' + head +
        '<div class="cs">AI: ' + esc(r.ai || '—') + '（AI と検索語は直せません）</div>' +
        '<label class="field" for="geAkEx">除外語（空白区切り）</label><input type="text" id="geAkEx" value="' + esc(r.exclude) + '">' +
        '<label class="field" for="geAkMemo">メモ</label><input type="text" id="geAkMemo" value="' + esc(r.memo) + '">' +
        '<div class="row2"><div><button type="button" class="btn" id="geAkSave">保存</button></div>' +
        '<div><button type="button" class="btn secondary" id="geAkCancel">キャンセル</button></div></div></div></div>';
    }
    var sub = ['AI: ' + (r.ai || '—')];
    if (r.exclude) sub.push('除外: ' + r.exclude);
    if (r.memo) sub.push(r.memo);
    return '<div class="grule' + (r.enabled ? '' : ' off') + '">' + sw + '<div class="body">' + head +
      '<div class="cs">' + sub.map(esc).join('<br>') + '</div>' +
      '<div class="gbtns"><button type="button" class="mini" data-aked="' + i + '">編集</button></div></div></div>';
  }).join('') : '<p class="muted" style="font-size:14px">検索語はまだありません</p>';
  h += '</section><section class="card"><h2>検索語を追加</h2>' +
    '<label class="field" for="geAkAi">AI<span class="req">必須</span></label><select id="geAkAi">' +
    ais.map(function (a) { return '<option value="' + esc(a) + '">' + esc(a) + '</option>'; }).join('') + '</select>' +
    '<label class="field" for="geAkQuery">検索語<span class="req">必須</span></label><input type="text" id="geAkQuery" placeholder="例：Claude 活用">' +
    '<label class="field" for="geAkNewEx">除外語（任意・空白区切り）</label><input type="text" id="geAkNewEx">' +
    '<label class="field" for="geAkNewMemo">メモ（任意）</label><input type="text" id="geAkNewMemo">' +
    '<button type="button" class="btn" id="geAkAdd">追加する（有効で）</button></section>';
  return h;
}
function guardBindAiKw() {
  var d = guard.data.aikw, body = document.getElementById('guardBody');
  if (!d || d.missing) return;
  var label = function (r) { return '「' + r.ai + '／' + r.query + '」'; };
  var v = function (id) { return document.getElementById(id).value.trim(); };
  body.querySelectorAll('input[data-ak]').forEach(function (cb) {
    cb.onchange = function () {
      var r = d.rules[+cb.dataset.ak];
      guardToggle(cb, 'aikw|' + r.ai + '|' + r.query, function (x) { r.enabled = x; },
        'guardAiKwSet', function (x) { return { ai: r.ai, query: r.query, enabled: x }; },
        function (x) { return label(r) + 'を' + (x ? '有効' : '無効') + 'にしました'; });
    };
  });
  body.querySelectorAll('button[data-aked]').forEach(function (b) {
    b.onclick = function () { guard.edit = { kind: 'aikw', i: +b.dataset.aked }; guardMsg('', ''); renderGuard(); };
  });
  if (document.getElementById('geAkSave')) {
    var orig = d.rules[guard.edit.i];
    document.getElementById('geAkCancel').onclick = function () { guard.edit = null; guardMsg('', ''); renderGuard(); };
    document.getElementById('geAkSave').onclick = function () {
      guardCall('guardAiKwEdit', { ai: orig.ai, query: orig.query, exclude: v('geAkEx'), memo: v('geAkMemo') },
        label(orig) + 'の除外語とメモを保存しました', true);
    };
  }
  document.getElementById('geAkAdd').onclick = function () {
    var req = { ai: v('geAkAi'), query: v('geAkQuery'), exclude: v('geAkNewEx'), memo: v('geAkNewMemo') };
    if (!req.query) { guardMsg('error', '検索語を入れてください'); return; }
    if (d.rules.some(function (r) { return r.ai === req.ai && r.query === req.query; })) { guardMsg('error', '同じ AI と検索語がすでにあります（スイッチで切り替えてください）'); return; }
    askConfirm(label(req) + '\nこの語で次の収集から検索されます。', '追加する', function () {
      guardCall('guardAiKwAdd', req, label(req) + 'を追加しました', true);
    });
  };
}

// --- 週間基本スケジュール ---
function guardDatalist(id, values) {
  var u = {};
  values.forEach(function (v) { if (v) u[v] = true; });
  return '<datalist id="' + id + '">' + Object.keys(u).map(function (v) { return '<option value="' + esc(v) + '">'; }).join('') + '</datalist>';
}
function guardSchedHtml() {
  var rows = guard.data.schedule, days = guard.data.days, ed = guard.edit && guard.edit.kind === 'schedule' ? guard.edit.i : -1;
  var order = days.concat(rows.map(function (r) { return r.day; }).filter(function (d, i, a) { return days.indexOf(d) < 0 && a.indexOf(d) === i; }));
  var h = '<section class="card"><h2>週間基本スケジュール <span class="count zero">' + rows.length + '行</span></h2>';
  order.forEach(function (day) {
    var items = [];
    rows.forEach(function (r, i) { if (r.day === day) items.push(i); });
    if (!items.length) return;
    h += '<div class="gday">' + esc(day || '（曜日なし）') + '</div>';
    h += items.map(function (i) {
      var r = rows[i];
      return '<div class="gsch' + (i === ed ? ' editing' : '') + '"><div class="body">' +
        '<div class="t">' + esc(r.start || '—') + (r.end ? '–' + esc(r.end) : '') + '</div>' +
        '<div class="cn">' + esc(r.content) + (r.kubun ? ' <span class="badge">' + esc(r.kubun) + '</span>' : '') + '</div>' +
        (r.memo ? '<div class="cs">' + esc(r.memo) + '</div>' : '') + '</div>' +
        '<button type="button" class="mini" data-ed="' + i + '">編集</button></div>';
    }).join('');
  });
  if (!rows.length) h += '<p class="muted" style="font-size:14px">まだありません</p>';
  h += '</section>';

  var r = ed >= 0 ? rows[ed] : { day: '平日', start: '', end: '', content: '', kubun: '', memo: '' };
  var pad = function (t) { return /^\d:/.test(t) ? '0' + t : (t || ''); };   // input[type=time] は 06:00 形式
  h += '<section class="card" id="gsForm"><h2>' + (ed >= 0 ? '行を編集' : '行を追加') + '</h2>' +
    (ed >= 0 ? '<div class="muted" style="font-size:13px">元の行: ' + esc(r.day + ' ' + (r.start || '開始なし') + ' ' + r.content) + '</div>' : '') +
    '<label class="field" for="gsDay">曜日</label><select id="gsDay">' + days.map(function (d) {
      return '<option' + (d === r.day ? ' selected' : '') + '>' + esc(d) + '</option>';
    }).join('') + '</select>' +
    '<div class="row2"><div><label class="field" for="gsStart">開始</label><input type="time" id="gsStart" value="' + esc(pad(r.start)) + '"></div>' +
    '<div><label class="field" for="gsEnd">終了</label><input type="time" id="gsEnd" value="' + esc(pad(r.end)) + '"></div></div>' +
    '<label class="field" for="gsContent">内容<span class="req">必須</span></label><input type="text" id="gsContent" value="' + esc(r.content) + '">' +
    '<label class="field" for="gsKubun">区分</label><input type="text" id="gsKubun" list="gsKubunList" value="' + esc(r.kubun) + '">' +
    guardDatalist('gsKubunList', rows.map(function (x) { return x.kubun; })) +
    '<label class="field" for="gsMemo">メモ</label><input type="text" id="gsMemo" value="' + esc(r.memo) + '">' +
    '<button type="button" class="btn" id="gsSave">' + (ed >= 0 ? '保存する' : '追加する') + '</button>' +
    (ed >= 0 ? '<button type="button" class="btn secondary" id="gsDel" style="color:#d70015">この行を削除</button>' +
      '<button type="button" class="btn secondary" id="gsCancel">編集をやめる</button>' : '') + '</section>';
  return h;
}
function guardBindSched() {
  var rows = guard.data.schedule, ed = guard.edit && guard.edit.kind === 'schedule' ? guard.edit.i : -1;
  document.querySelectorAll('#guardBody [data-ed]').forEach(function (b) {
    b.onclick = function () {
      guard.edit = { kind: 'schedule', i: +b.dataset.ed }; guardMsg('', ''); renderGuard();
      var f = document.getElementById('gsForm'); if (f.scrollIntoView) f.scrollIntoView({ behavior: 'smooth' });
    };
  });
  var orig = ed >= 0 ? { day: rows[ed].day, start: rows[ed].start, content: rows[ed].content } : null;
  document.getElementById('gsSave').onclick = function () {
    var v = function (id) { return document.getElementById(id).value.trim(); };
    var row = { day: v('gsDay'), start: v('gsStart'), end: v('gsEnd'), content: v('gsContent'), kubun: v('gsKubun'), memo: v('gsMemo') };
    if (!row.content) { guardMsg('error', '内容を入れてください'); return; }
    guardCall('guardScheduleSave', { orig: orig, row: row },
      (orig ? '保存しました: ' : '追加しました: ') + row.day + ' ' + (row.start.replace(/^0(\d)/, '$1') || '') + ' ' + row.content, true);
  };
  if (ed >= 0) {
    document.getElementById('gsCancel').onclick = function () { guard.edit = null; guardMsg('', ''); renderGuard(); };
    document.getElementById('gsDel').onclick = function () {
      var r = rows[ed];
      askConfirm('「週間基本スケジュール」から次の行を削除します。\n\n' + r.day + ' ' + (r.start || '開始なし') + (r.end ? '–' + r.end : '') +
        ' ' + r.content + '\n\nよいですか？', '削除する', function () {
        guardCall('guardScheduleDelete', orig, '削除しました: ' + r.day + ' ' + (r.start || '') + ' ' + r.content);
      });
    };
  }
}

// --- 科目メモ ---
function guardMemoHtml() {
  var rows = guard.data.memos, ed = guard.edit && guard.edit.kind === 'memo' ? guard.edit.i : -1;
  var h = '<section class="card"><h2>科目メモ <span class="count zero">' + rows.length + '件</span></h2>';
  h += rows.length ? rows.map(function (r, i) {
    return '<div class="gsch' + (i === ed ? ' editing' : '') + '"><div class="body">' +
      '<div class="cn">' + esc(r.subject) + (r.kubun ? ' <span class="badge">' + esc(r.kubun) + '</span>' : '') + '</div>' +
      (r.memo ? '<div class="cs">' + esc(r.memo) + '</div>' : '') + '</div>' +
      '<button type="button" class="mini" data-ed="' + i + '">編集</button></div>';
  }).join('') : '<p class="muted" style="font-size:14px">まだありません</p>';
  h += '</section>';
  var r = ed >= 0 ? rows[ed] : { subject: '', kubun: '', memo: '' };
  h += '<section class="card" id="gmForm"><h2>' + (ed >= 0 ? '科目メモを編集' : '科目メモを追加') + '</h2>' +
    '<label class="field" for="gmSubject">科目<span class="req">必須</span></label><input type="text" id="gmSubject" value="' + esc(r.subject) + '">' +
    '<label class="field" for="gmKubun">区分</label><input type="text" id="gmKubun" list="gmKubunList" value="' + esc(r.kubun) + '">' +
    guardDatalist('gmKubunList', rows.map(function (x) { return x.kubun; })) +
    '<label class="field" for="gmMemo">メモ</label><textarea id="gmMemo">' + esc(r.memo) + '</textarea>' +
    '<button type="button" class="btn" id="gmSave">' + (ed >= 0 ? '保存する' : '追加する') + '</button>' +
    (ed >= 0 ? '<button type="button" class="btn secondary" id="gmDel" style="color:#d70015">この科目メモを削除</button>' +
      '<button type="button" class="btn secondary" id="gmCancel">編集をやめる</button>' : '') + '</section>';
  return h;
}
function guardBindMemo() {
  var rows = guard.data.memos, ed = guard.edit && guard.edit.kind === 'memo' ? guard.edit.i : -1;
  document.querySelectorAll('#guardBody [data-ed]').forEach(function (b) {
    b.onclick = function () {
      guard.edit = { kind: 'memo', i: +b.dataset.ed }; guardMsg('', ''); renderGuard();
      var f = document.getElementById('gmForm'); if (f.scrollIntoView) f.scrollIntoView({ behavior: 'smooth' });
    };
  });
  var orig = ed >= 0 ? rows[ed].subject : '';
  document.getElementById('gmSave').onclick = function () {
    var v = function (id) { return document.getElementById(id).value.trim(); };
    var row = { subject: v('gmSubject'), kubun: v('gmKubun'), memo: v('gmMemo') };
    if (!row.subject) { guardMsg('error', '科目を入れてください'); return; }
    guardCall('guardMemoSave', { orig: orig, row: row }, (orig ? '保存しました: ' : '追加しました: ') + row.subject, true);
  };
  if (ed >= 0) {
    document.getElementById('gmCancel').onclick = function () { guard.edit = null; guardMsg('', ''); renderGuard(); };
    document.getElementById('gmDel').onclick = function () {
      askConfirm('「科目メモ」から「' + orig + '」の行を削除します。\n\nよいですか？', '削除する', function () {
        guardCall('guardMemoDelete', orig, '削除しました: ' + orig);
      });
    };
  }
}

// --- 持ち物（シート「持ち物」: 有効 | 種別 | 条件 | 持ち物 | メモ）。科目メモと同じ扱い＋有効スイッチ ---
// 行は「種別＋条件＋持ち物」で特定する（同じ科目の行が複数ある）
function guardItemKey(r) { return { kind: r.kind, cond: r.cond, item: r.item }; }
function guardItemName(r) { return (r.cond || r.kind) + '／' + r.item; }
function guardItemsHtml() {
  var rows = guard.data.items || [], ed = guard.edit && guard.edit.kind === 'items' ? guard.edit.i : -1;
  var on = rows.filter(function (r) { return r.enabled; }).length;
  var h = '<section class="card"><h2>持ち物 <span class="count' + (on ? '' : ' zero') + '">有効 ' + on + '件</span></h2>' +
    '<div class="muted" style="font-size:13px;margin-bottom:4px">その日の予定（科目など）に合わせて持ち物を知らせます。スイッチで有効を切り替えます。</div>';
  h += rows.length ? rows.map(function (r, i) {
    var sub = [];
    if (r.kind !== '科目') sub.push('種別: ' + r.kind);
    if (r.memo) sub.push(r.memo);
    return '<div class="grule' + (r.enabled ? '' : ' off') + (i === ed ? ' editing' : '') + '">' +
      '<label class="sw"><input type="checkbox" data-it="' + i + '"' + (r.enabled ? ' checked' : '') + ' aria-label="有効"><span></span></label>' +
      '<div class="body"><div class="cn">' + esc(r.cond || r.kind) + '</div>' +
      '<div class="cs"><b>' + esc(r.item) + '</b>' + (sub.length ? '<br>' + sub.map(esc).join('<br>') : '') + '</div>' +
      '<div class="gbtns"><button type="button" class="mini" data-ied="' + i + '">編集</button></div></div></div>';
  }).join('') : '<p class="muted" style="font-size:14px">まだありません</p>';
  h += '</section>';
  var r = ed >= 0 ? rows[ed] : { kind: '科目', cond: '', item: '', memo: '' };
  var uniq = function (a) { return a.filter(function (x, i) { return x && a.indexOf(x) === i; }); };
  h += '<section class="card" id="giForm"><h2>' + (ed >= 0 ? '持ち物を編集' : '持ち物を追加') + '</h2>' +
    '<label class="field" for="giKind">種別<span class="req">必須</span></label><input type="text" id="giKind" list="giKindList" value="' + esc(r.kind) + '">' +
    guardDatalist('giKindList', uniq(['科目', '常時'].concat(rows.map(function (x) { return x.kind; })))) +
    '<label class="field" for="giCond">条件（科目名）</label><input type="text" id="giCond" list="giCondList" value="' + esc(r.cond) + '">' +
    guardDatalist('giCondList', uniq(rows.map(function (x) { return x.cond; }).concat((guard.data.memos || []).map(function (x) { return x.subject; })))) +
    '<label class="field" for="giItem">持ち物<span class="req">必須</span></label><input type="text" id="giItem" value="' + esc(r.item) + '">' +
    '<label class="field" for="giMemo">メモ</label><textarea id="giMemo">' + esc(r.memo) + '</textarea>' +
    '<button type="button" class="btn" id="giSave">' + (ed >= 0 ? '保存する' : '追加する（有効で末尾に）') + '</button>' +
    (ed >= 0 ? '<button type="button" class="btn secondary" id="giDel" style="color:#d70015">この持ち物を削除</button>' +
      '<button type="button" class="btn secondary" id="giCancel">編集をやめる</button>' : '') + '</section>';
  return h;
}
function guardBindItems() {
  var rows = guard.data.items || [], ed = guard.edit && guard.edit.kind === 'items' ? guard.edit.i : -1;
  document.querySelectorAll('#guardBody [data-it]').forEach(function (cb) {
    cb.onchange = function () {
      var r = rows[+cb.dataset.it];
      guardToggle(cb, 'item|' + r.kind + '|' + r.cond + '|' + r.item, function (v) { r.enabled = v; },
        'guardItemSet', function (v) { return { key: guardItemKey(r), enabled: v }; },
        function (v) { return (v ? '有効にしました: ' : '無効にしました: ') + guardItemName(r); });
    };
  });
  document.querySelectorAll('#guardBody [data-ied]').forEach(function (b) {
    b.onclick = function () {
      guard.edit = { kind: 'items', i: +b.dataset.ied }; guardMsg('', ''); renderGuard();
      var f = document.getElementById('giForm'); if (f.scrollIntoView) f.scrollIntoView({ behavior: 'smooth' });
    };
  });
  var orig = ed >= 0 ? guardItemKey(rows[ed]) : null;
  document.getElementById('giSave').onclick = function () {
    var v = function (id) { return document.getElementById(id).value.trim(); };
    var row = { kind: v('giKind'), cond: v('giCond'), item: v('giItem'), memo: v('giMemo') };
    if (!row.kind) { guardMsg('error', '種別を入れてください'); return; }
    if (!row.item) { guardMsg('error', '持ち物を入れてください'); return; }
    if (row.kind === '科目' && !row.cond) { guardMsg('error', '種別が「科目」のときは条件（科目名）を入れてください'); return; }
    guardCall('guardItemSave', { orig: orig, row: row }, (orig ? '保存しました: ' : '追加しました: ') + guardItemName(row), true);
  };
  if (ed >= 0) {
    document.getElementById('giCancel').onclick = function () { guard.edit = null; guardMsg('', ''); renderGuard(); };
    document.getElementById('giDel').onclick = function () {
      askConfirm('「持ち物」から「' + guardItemName(orig) + '」の行を削除します。\n\nよいですか？', '削除する', function () {
        guardCall('guardItemDelete', orig, '削除しました: ' + guardItemName(orig));
      });
    };
  }
}

// ---- 会議：送信済みの記録（この端末。30日で消す）と、送った結果の表示 ----
var MeetSent = (function () {
  var KEY = 'ikkatsu_meeting_sent', DAYS = 30;
  function all() {
    var o = {};
    try { o = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) {}
    var lim = Date.now() - DAYS * 864e5, out = {};
    Object.keys(o).forEach(function (k) { if (o[k] && o[k].t > lim) out[k] = o[k]; });
    return out;
  }
  function norm(n) { return ('000' + String(n).replace(/\D/g, '')).slice(-3); }
  return {
    inflight: {},
    get: function (n) { return all()[norm(n)] || null; },
    put: function (n, v) { var o = all(); v.t = Date.now(); o[norm(n)] = v; localStorage.setItem(KEY, JSON.stringify(o)); },
    stamp: function () {
      var d = new Date(), p = function (x) { return (x < 10 ? '0' : '') + x; };
      return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }
  };
})();
function meetNotice(text) {
  var el = document.getElementById('meetNotice');
  el.className = 'ok'; el.textContent = text;
}


