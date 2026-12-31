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
    curGroup = b.classList.contains('msub') ? (b.dataset.group || page) : null;
    document.getElementById('subTitle').textContent = page;
    document.getElementById('genericPage').classList.toggle('hidden', ['勉強', '自動化', '院試', 'AI活用'].indexOf(page) >= 0);
    document.getElementById('aiPage').classList.toggle('hidden', page !== 'AI活用');
    if (page === 'AI活用' && window.AiTips) AiTips.open(b.dataset.tab);
    document.getElementById('gradPage').classList.toggle('hidden', page !== '院試');
    document.getElementById('studyPage').classList.toggle('hidden', page !== '勉強');
    document.getElementById('autoPage').classList.toggle('hidden', page !== '自動化');
    // 自動化・勉強・院試はメニューで選んだタブを開く（タブを開くと中身を読む）
    var tabsSel = { 勉強: '#studyTabs', 自動化: '#autoTabs', 院試: '#gradTabs' }[page];
    if (b.dataset.tab && tabsSel) document.querySelector(tabsSel + ' [data-tab=' + b.dataset.tab + ']').click();
    if (page === '院試') loadGradDev();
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

// ---- 勉強：タブ切替（成績確認 / ノート） ----
document.querySelectorAll('#studyTabs button').forEach(function (b) {
  b.onclick = function () {
    var tab = b.dataset.tab;
    document.querySelectorAll('#studyTabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
    if (b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    document.getElementById('gradeTab').classList.toggle('hidden', tab !== 'grade');
    document.getElementById('noteTab').classList.toggle('hidden', tab !== 'note');
    if (tab === 'note' && window.Notes) Notes.open('study');
    if (tab === 'grade' && !gState.data) loadGrades();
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

// ---- 院試（見るだけ） ----
function loadGradDev(force) {
  setMsg(document.getElementById('gradSummary'), 'muted', '読み込み中…');
  RUN.withForce(force === true)
    .withSuccessHandler(renderGradDev)
    .withFailureHandler(function (err) {
      setMsg(document.getElementById('gradSummary'), 'error', '読み込みに失敗しました: ' + err.message);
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

function renderGradDev(r) {
  var stamp = r.checkedAt + ' 時点（状態ファイル更新: ' + (r.updatedAt || '不明') + '）';
  setMsg(document.getElementById('gradSummary'), 'muted', stamp);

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

// ---- 自動化：タブ切替（懸賞 / ルール） ----
document.querySelectorAll('#autoTabs button').forEach(function (b) {
  b.onclick = function () {
    var tab = b.dataset.tab;
    document.querySelectorAll('#autoTabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
    document.getElementById('sweepTab').classList.toggle('hidden', tab !== 'sweep');
    document.getElementById('rulesTab').classList.toggle('hidden', tab !== 'rules');
    if (tab === 'rules') { guardMsg('', ''); loadGuard(); }   // ルール（スプレッドシート）の編集画面
    if (tab === 'sweep') loadSweep();
  };
});

// ---- 自動化：懸賞（当選日カレンダー・応募状況のみ。承認はチャット承認へ移行） ----
function shortDate(s) {
  var m = String(s || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}:\d{2}))?/);
  return m ? (+m[2]) + '/' + (+m[3]) + (m[4] ? ' ' + m[4] : '') : String(s || '');
}

function loadSweep(force) {
  if (window.SweepEntries) SweepEntries.load(force === true);   // 当選日カレンダー・応募状況（js/sweepentries.js）
}
var seReloadBtn = document.getElementById('seReload');
if (seReloadBtn) seReloadBtn.onclick = function () { loadSweep(true); };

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




