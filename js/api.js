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

  // google.script.run と同じ書き方で呼べるようにする（移植した画面のコードをそのまま使うため）。
  // 例: RUN.withSuccessHandler(f).withFailureHandler(g).getSweep()
  var FN_ACTION = {
    getUserActions: 'user_actions', getAutomations: 'automations', getSweep: 'sweep', getMeetings: 'meetings',
    getExamSubjects: 'exam_subjects', getExamDoc: 'exam_doc', getGradRecords: 'grad_records', gradRecordAdd: 'grad_record_add', gradRecordEdit: 'grad_record_edit', gradRecordDelete: 'grad_record_delete', getGrades: 'grades', getReports: 'reports', getGradDev: 'grad_dev', getGuard: 'guard',
    submitSweepApprove: 'sweep_approve', submitMeetingDecide: 'meeting_decide', submitMeetingPropose: 'meeting_propose',
    submitReportStart: 'report_start', submitReportApprove: 'report_approve', submitExamPredict: 'exam_predict',
    saveReportImage: 'report_image_save', captureSave: 'capture_save',
    guardRuleSet: 'guard_rule_set', guardRuleAdd: 'guard_rule_add', guardRuleEdit: 'guard_rule_edit',
    guardRuleDelete: 'guard_rule_delete', guardRecurringSet: 'guard_recurring_set',
    guardScheduleSave: 'guard_schedule_save', guardScheduleDelete: 'guard_schedule_delete',
    guardMemoSave: 'guard_memo_save', guardMemoDelete: 'guard_memo_delete',
    guardItemSet: 'guard_item_set', guardItemSave: 'guard_item_save', guardItemDelete: 'guard_item_delete'
  };
  function toParams(fn, arg) {
    if (fn === 'guardMemoDelete') return { subject: String(arg || '') };
    return (arg && typeof arg === 'object') ? arg : {};
  }
  function runner() {
    var ok = function () {}, ng = function () {};
    var r = {
      withSuccessHandler: function (f) { ok = f; return r; },
      withFailureHandler: function (f) { ng = f; return r; }
    };
    Object.keys(FN_ACTION).forEach(function (fn) {
      r[fn] = function (arg) {
        api(FN_ACTION[fn], toParams(fn, arg)).then(function (d) { ok(d); }, function (e) {
          if (e.auth && window.App) { window.App.showLogin('ログインの期限が切れました。もう一度ログインしてください。'); return; }
          ng(e);
        });
      };
    });
    return r;
  }
  Object.defineProperty(window, 'RUN', { get: runner });

  window.Session = Session;
  window.api = api;
})();
