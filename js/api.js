// APIの呼び出しとセッション鍵。
// ・text/plain で POST する（CORS のプリフライトを起こさない。GAS は OPTIONS に答えられないため）
// ・鍵は本文に入れる（Authorization ヘッダーは使えない）
// ・空の応答 = 鍵が無効 → ログインし直し
// ・読み込み系は前回の結果を端末に覚えておき、先に出してから裏で取り直す（DataCache）
(function () {
  var STORE = 'ikkatsu_session';

  // ---- 前回の結果（読み込み系だけ。ログアウト・セッション切れで全部消す） ----
  var CACHE_PREFIX = 'ikkatsu_data_';
  var FRESH_MS = 45000;   // これより新しい結果は取り直さない（全画面まとめ読みの直後など）
  // 書き込みが成功したら、関係する読み込みの前回分を捨てる（古い表示が一瞬戻らないように）
  var INVALIDATES = {
    sweep_approve: ['sweep', 'user_actions', 'bundle'],
    sc_decide: ['sweep', 'user_actions', 'bundle'],
    sp_decide: ['sweep', 'user_actions', 'bundle'],
    sweep_batch_decide: ['sweep', 'user_actions', 'bundle'],
    rule_proposal_decide: ['guard'],
    meeting_decide: ['meetings', 'user_actions', 'bundle'],
    meeting_propose: ['meetings', 'user_actions', 'bundle'],
    ai_tips_propose: ['meetings', 'user_actions', 'bundle'],
    ai_tips_bundle_propose: ['meetings', 'user_actions', 'bundle'],
    report_start: ['reports', 'user_actions', 'bundle'],
    report_approve: ['reports', 'user_actions', 'bundle'],
    report_finish: ['reports', 'user_actions', 'bundle'],
    report_start_manual: ['reports', 'user_actions', 'bundle'],
    report_start_manual_go: ['reports', 'user_actions', 'bundle'],
    report_state: ['reports', 'user_actions', 'bundle'],
    report_image_save: ['reports', 'bundle'],
    exam_predict: ['exam_subjects'],
    grad_record_add: ['grad_records'], grad_record_edit: ['grad_records'], grad_record_delete: ['grad_records'],
    guard_rule_set: ['guard'], guard_rule_add: ['guard'], guard_rule_edit: ['guard'], guard_rule_delete: ['guard'],
    guard_recurring_set: ['guard'], guard_schedule_save: ['guard'], guard_schedule_delete: ['guard'],
    guard_memo_save: ['guard'], guard_memo_delete: ['guard'],
    guard_item_set: ['guard'], guard_item_save: ['guard'], guard_item_delete: ['guard'],
    guard_ep_set: ['guard'], guard_ep_add: ['guard'], guard_aikw_set: ['guard'], guard_aikw_add: ['guard'], guard_aikw_edit: ['guard'],
    note_study: ['notes', 'exam_subjects'], note_grad: ['notes'], note_cancel: ['notes']
  };
  var CACHEABLE = { user_actions: 1, automations: 1, sweep: 1, meetings: 1, exam_subjects: 1, grad_records: 1, grades: 1, reports: 1, grad_dev: 1, guard: 1, bundle: 1, notes: 1 };

  var DataCache = {
    key: function (action, params) {
      var p = params && Object.keys(params).length ? JSON.stringify(params) : '';
      return CACHE_PREFIX + action + (p ? ':' + p : '');
    },
    get: function (action, params) {
      try {
        var o = JSON.parse(localStorage.getItem(DataCache.key(action, params)) || 'null');
        return o && typeof o.t === 'number' && 'd' in o ? o : null;
      } catch (e) { return null; }
    },
    put: function (action, params, d) {
      try { localStorage.setItem(DataCache.key(action, params), JSON.stringify({ t: Date.now(), d: d })); } catch (e) {}
    },
    drop: function (action) {
      try {
        Object.keys(localStorage).forEach(function (k) {
          if (k === CACHE_PREFIX + action || k.indexOf(CACHE_PREFIX + action + ':') === 0) localStorage.removeItem(k);
        });
      } catch (e) {}
    },
    clear: function () {
      try {
        Object.keys(localStorage).forEach(function (k) { if (k.indexOf(CACHE_PREFIX) === 0) localStorage.removeItem(k); });
      } catch (e) {}
    }
  };

  // 前回の表示を出したまま裏で取り直している数。0 より大きい間は上の帯に「更新中」を出し、送信の確認を止める
  var stalePending = 0;
  function setStale(delta) {
    stalePending = Math.max(0, stalePending + delta);
    document.documentElement.classList.toggle('stale', stalePending > 0);
  }

  var Session = {
    get: function () {
      try {
        var s = JSON.parse(localStorage.getItem(STORE) || 'null');
        if (s && /^[0-9a-f]{96}$/.test(s.key) && s.exp > Date.now()) return s;
      } catch (e) {}
      localStorage.removeItem(STORE);
      DataCache.clear();
      return null;
    },
    set: function (s) { localStorage.setItem(STORE, JSON.stringify({ key: s.key, exp: s.exp })); },
    clear: function () { localStorage.removeItem(STORE); DataCache.clear(); }
  };

  function authError() {
    var e = new Error('ログインが必要です');
    e.auth = true;
    return e;
  }

  // opts.force = true：サーバーの覚えている結果も使わずに読み直す（各画面の「更新」ボタン）
  function api(action, params, opts) {
    var body = { action: action, params: params || {} };
    if (opts && opts.force) body.force = true;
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
      if (INVALIDATES[action]) INVALIDATES[action].forEach(DataCache.drop);
      return j.data;
    });
  }

  // 時刻（checkedAt）だけ違う結果は「同じ」とみなす（描き直すと入力中の欄が消えるため、同じなら描き直さない）
  function sameData(a, b) {
    var strip = function (x) {
      return JSON.stringify(x, function (k, v) { return k === 'checkedAt' ? undefined : v; });
    };
    try { return strip(a) === strip(b); } catch (e) { return false; }
  }

  // google.script.run と同じ書き方で呼べるようにする（移植した画面のコードをそのまま使うため）。
  // 例: RUN.withSuccessHandler(f).withFailureHandler(g).getSweep()
  // 読み込み系：前回の結果があればすぐ f を呼び（同期）、裏で取り直して違っていればもう一度 f を呼ぶ。
  // .withForce(true) を付けると前回の結果を使わず、サーバー側の覚えも使わずに読み直す（「更新」ボタン）。
  var FN_ACTION = {
    getUserActions: 'user_actions', getAutomations: 'automations', getSweep: 'sweep', getMeetings: 'meetings',
    getExamSubjects: 'exam_subjects', getGradRecords: 'grad_records', gradRecordAdd: 'grad_record_add', gradRecordEdit: 'grad_record_edit', gradRecordDelete: 'grad_record_delete', getGrades: 'grades', getReports: 'reports', getGradDev: 'grad_dev', getGuard: 'guard',
    getBundle: 'bundle',
    submitSweepApprove: 'sweep_approve', submitMeetingDecide: 'meeting_decide',
    submitReportStart: 'report_start', submitReportApprove: 'report_approve', submitReportFinish: 'report_finish',
    submitReportStartManual: 'report_start_manual', submitReportStartManualGo: 'report_start_manual_go', submitExamPredict: 'exam_predict',
    saveReportImage: 'report_image_save', captureSave: 'capture_save',
    guardRuleSet: 'guard_rule_set', guardRuleAdd: 'guard_rule_add', guardRuleEdit: 'guard_rule_edit',
    guardRuleDelete: 'guard_rule_delete', guardRecurringSet: 'guard_recurring_set',
    guardScheduleSave: 'guard_schedule_save', guardScheduleDelete: 'guard_schedule_delete',
    guardMemoSave: 'guard_memo_save', guardMemoDelete: 'guard_memo_delete',
    guardItemSet: 'guard_item_set', guardItemSave: 'guard_item_save', guardItemDelete: 'guard_item_delete',
    guardEpSet: 'guard_ep_set', guardEpAdd: 'guard_ep_add', guardAiKwSet: 'guard_aikw_set', guardAiKwAdd: 'guard_aikw_add', guardAiKwEdit: 'guard_aikw_edit',
    getNotes: 'notes', submitNoteStudy: 'note_study', submitNoteGrad: 'note_grad', cancelNoteRequest: 'note_cancel'
  };
  function toParams(fn, arg) {
    if (fn === 'guardMemoDelete') return { subject: String(arg || '') };
    return (arg && typeof arg === 'object') ? arg : {};
  }
  function runner() {
    var ok = function () {}, ng = function () {}, force = false;
    var r = {
      withSuccessHandler: function (f) { ok = f; return r; },
      withFailureHandler: function (f) { ng = f; return r; },
      withForce: function (v) { force = v === true; return r; }
    };
    Object.keys(FN_ACTION).forEach(function (fn) {
      r[fn] = function (arg) {
        var action = FN_ACTION[fn], params = toParams(fn, arg);
        var onFail = function (e) {
          if (e.auth && window.App) { window.App.showLogin('ログインの期限が切れました。もう一度ログインしてください。'); return; }
          ng(e);
        };
        if (!CACHEABLE[action]) {
          api(action, params).then(function (d) { ok(d); }, onFail);
          return;
        }
        var hit = force ? null : DataCache.get(action, params);
        if (hit) {
          ok(hit.d, { cached: true, at: hit.t });   // 前回の結果をすぐ出す
          if (Date.now() - hit.t < FRESH_MS) return;   // 取ったばかり：取り直さない
        }
        if (hit) setStale(1);
        api(action, params, { force: force }).then(function (d) {
          DataCache.put(action, params, d);
          // 全画面まとめ読み：中身を画面ごとの前回の結果としても覚える（このあと画面を開いたら取り直さずに出せる）
          if (action === 'bundle' && d && typeof d === 'object') Object.keys(d).forEach(function (k) { DataCache.put(k, {}, d[k]); });
          if (hit) setStale(-1);
          if (hit && sameData(hit.d, d)) return;   // 変わっていなければ描き直さない
          ok(d, { cached: false });
        }, function (e) {
          if (hit) {
            setStale(-1);
            if (e.auth) { onFail(e); return; }
            // 前回の表示は残す。取り直せなかったことだけ知らせる
            if (window.App && App.note) App.note('最新を読み込めませんでした（前回の表示のままです）: ' + e.message);
            return;
          }
          onFail(e);
        });
      };
    });
    return r;
  }
  Object.defineProperty(window, 'RUN', { get: runner });

  window.Session = Session;
  window.DataCache = DataCache;
  window.DataStale = function () { return stalePending > 0; };
  window.api = api;
})();
