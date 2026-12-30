// 作業層（複数AIへの指示・状態・承認・記憶共有を1画面で扱う2ペイン受信箱）
// ・画面構成: ホーム（左: 状態別依頼一覧 / 右: 詳細）、グループ（6分野）、承認箱（統合表示）、記録（履歴＋2D記憶グラフ）
// ・スマホ下部4ボタンは「ホーム・グループ・承認箱・記録」。詳細は全画面表示。
// ・右ペインは「判断を求める一文 → 根拠3行まで → 承認/修正/却下」の順に固定し、判断不要なら次の一手を表示。
// ・承認箱は作業層ゲート＋既存ルール提案（変更前後比較＋送信前10秒取り消し）を表示。v78で削除したX投稿承認UIは復活させない（チャット承認が正）。
// ・機械層表示は既存 ops_view と Ledger._judge / Ledger._observedStatus を流用（ai_aggregate.json は使わない）。
// ・AI投稿・外部文章は必ず esc() でデータとして表示し、HTML実行しない。
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var FIELDS = ['窓口', '学習', '生活', '機械層', '経済', '開発'];
  var FIELD_COLOR = {
    '窓口': '#2563eb',
    '学習': '#0f766e',
    '生活': '#b45309',
    '機械層': '#dc2626',
    '経済': '#7c3aed',
    '開発': '#334155'
  };
  var STATUS_ORDER = ['あなた待ち', '停止', '確認中', '作業中', '振り分け待ち', '完了'];
  var STATUS_CLS = {
    'あなた待ち': 'wk-st-wait',
    '停止': 'wk-st-stop',
    '確認中': 'wk-st-verify',
    '作業中': 'wk-st-work',
    '振り分け待ち': 'wk-st-route',
    '完了': 'wk-st-done',
    '稼働': 'wk-st-ok'
  };
  var GATE_LABEL = { deploy: '本番反映', delete: '削除', send: '外部送信', purchase: '購入' };
  var ruleUndoMs = 10000;

  var state = {
    tab: 'home',            // home | groups | approvals | records
    home: null,             // wk_home
    ops: null,              // ops_view
    inbox: null,            // inbox (既存ルール提案承認用)
    selectedReqId: '',
    selectedUnitId: '',
    detail: null,           // wk_unit
    detailLoading: false,
    mobileDetailOpen: false,
    composerOpen: false,
    records: null,          // wk_records
    graph: null,            // wk_graph
    recFilter: 'all',       // all | done | rejected | stopped | events
    pendingRules: [],       // [{ id, label, yes, until, timer }] 送信前取り消し待ちのルール提案
    ruleSendQueue: [],      // 猶予満了後に順次送信する FIFO キュー（連続判断で2件目以降を落とさない）
    ruleInflight: {},       // 送信中ルールID
    ruleSending: false,
    ruleBatchOk: [],        // 現バッチで成功したルール提案ラベル
    ruleBatchErr: [],       // 現バッチで失敗したルール提案メッセージ（後続成功で上書きしない）
    busy: false,
    notice: null,           // { cls, text }
    loadErr: ''
  };
  var undoTick = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function safeUrl(u) {
    return /^https:\/\//.test(String(u || '')) ? String(u) : '';
  }

  function fmtDt(iso) {
    if (!iso) return '—';
    var s = String(iso).replace('T', ' ');
    return s.length >= 16 ? s.slice(5, 16) : s;
  }

  function isGateExpired(g) {
    if (!g) return false;
    if (g.status === '期限切れ') return true;
    var isExpirable = g.status === '待ち' || (g.status === '承認済み' && !g.used_at);
    if (!isExpirable) return false;
    if (g.expired === true) return true;
    var ms = Date.parse(String(g.expires_at || ''));
    return !isNaN(ms) && ms < Date.now();
  }

  function isMobile() {
    return window.innerWidth <= 860;
  }

  function setNotice(text, cls) {
    state.notice = text ? { text: text, cls: cls || 'ok' } : null;
  }

  // ---------- 機械層判定（既存 ops_view ＋ Ledger._judge / _observedStatus 流用） ----------
  function computeMachineSummary(opsView) {
    if (!opsView || !opsView.ledger) {
      return { status: 'unknown', label: '不明', stoppedCount: null, lateCount: 0, okCount: 0, reason: 'ops_view未取得' };
    }
    var now = Date.now();
    var L = window.Ledger;
    if (!L || !L._judge || !L._observedStatus) {
      return { status: 'unknown', label: '不明', stoppedCount: null, lateCount: 0, okCount: 0, reason: '判定関数なし' };
    }
    var obsSt = L._observedStatus(opsView, now);
    if (!obsSt.present || obsSt.stale) {
      return {
        status: 'unknown',
        label: '不明（実績30分超古）',
        stoppedCount: null,
        lateCount: 0,
        okCount: 0,
        reason: obsSt.reason || 'ops_observedが30分超古い'
      };
    }
    var stopped = 0, late = 0, ok = 0;
    (opsView.items || []).forEach(function (it) {
      if (!it || !it.project || it.project.status !== '稼働' || it.project.kind === 'manual') return;
      var j = L._judge(it, opsView.settings, now, obsSt.generatedAt);
      if (j.fresh === 'stale') stopped++;
      else if (j.fresh === 'late') late++;
      else if (j.fresh === 'ok' || j.fresh === 'waiting') ok++;
    });
    return {
      status: stopped > 0 ? 'stopped' : (late > 0 ? 'late' : 'ok'),
      label: stopped > 0 ? ('停止 ' + stopped + '件') : (late > 0 ? ('遅れ ' + late + '件') : '動作中'),
      stoppedCount: stopped,
      lateCount: late,
      okCount: ok,
      reason: ''
    };
  }

  // ---------- 既存ルール提案（v78で削除済みのX投稿承認UIは復活させない） ----------
  function legacyRules() {
    var ib = state.inbox;
    if (!ib || !Array.isArray(ib.rules)) return [];
    var wait = {};
    state.pendingRules.forEach(function (p) { wait[p.id] = true; });
    state.ruleSendQueue.forEach(function (p) { wait[p.id] = true; });
    Object.keys(state.ruleInflight).forEach(function (k) { if (state.ruleInflight[k]) wait[k] = true; });
    return ib.rules.filter(function (r) { return r && !wait[r.id]; });
  }

  function activePendingGates() {
    var gates = (state.home && state.home.pending_gates) || [];
    return gates.filter(function (g) { return g && g.status === '待ち' && !isGateExpired(g); });
  }

  function totalPendingApprovals() {
    return activePendingGates().length + legacyRules().length;
  }

  // ---------- ルール提案：送信前10秒取り消し＋順次送信FIFOキュー ----------
  function updateRuleBatchNotice(lastItem) {
    if (state.ruleBatchErr.length) {
      var okSuffix = state.ruleBatchOk.length ? ('（成功 ' + state.ruleBatchOk.length + '件）') : '';
      setNotice('ルール提案の処理に失敗しました' + okSuffix + ': ' + state.ruleBatchErr.join(' / '), 'error');
      return;
    }
    if (lastItem) {
      var base = (lastItem.yes ? 'ルール提案を承認してシートに書きました：' : 'ルール提案を却下しました：') + lastItem.label;
      if (state.ruleBatchOk.length > 1) base += '（計' + state.ruleBatchOk.length + '件完了）';
      setNotice(base, 'ok');
    }
  }

  function queueRuleDecision(rule, yes) {
    if (!state.pendingRules.length && !state.ruleSendQueue.length && !state.ruleSending) {
      state.ruleBatchOk = [];
      state.ruleBatchErr = [];
    }
    var label = (rule.tabName || 'ルール') + (yes ? ' に提案を書きます' : ' の提案を却下します');
    var item = {
      id: rule.id,
      yes: !!yes,
      label: label,
      until: Date.now() + ruleUndoMs
    };
    item.timer = setTimeout(function () { enqueueRuleSend(item); }, ruleUndoMs);
    state.pendingRules.push(item);
    startUndoTicker();
    render();
  }

  function enqueueRuleSend(item) {
    state.pendingRules = state.pendingRules.filter(function (p) { return p !== item; });
    if (!state.pendingRules.length) stopUndoTicker();
    state.ruleSendQueue.push(item);
    render();
    drainRuleSendQueue();
  }

  function drainRuleSendQueue() {
    if (state.ruleSending || !state.ruleSendQueue.length) return;
    var item = state.ruleSendQueue.shift();
    state.ruleSending = true;
    state.ruleInflight[item.id] = true;
    window.api('rule_proposal_decide', { id: item.id, yes: item.yes }).then(function (r) {
      delete state.ruleInflight[item.id];
      state.ruleSending = false;
      if (!r || r.ok === false) {
        throw new Error((r && r.error) || 'ルール提案を処理できませんでした');
      }
      // 成功した提案は即座に一覧から除外し、他件失敗時でも再押しできないようにする
      if (state.inbox && Array.isArray(state.inbox.rules)) {
        state.inbox.rules = state.inbox.rules.filter(function (x) { return x && x.id !== item.id; });
      }
      state.ruleBatchOk.push(item.label);
      updateRuleBatchNotice(item);
      if (state.ruleSendQueue.length) {
        render();
        drainRuleSendQueue();
      } else if (!state.pendingRules.length && state.ruleBatchErr.length === 0) {
        loadAll(true);
      } else {
        render();
      }
    }).catch(function (err) {
      delete state.ruleInflight[item.id];
      state.ruleSending = false;
      if (err && err.auth && window.App) { App.showLogin('ログインの期限が切れました。もう一度ログインしてください。'); return; }
      state.ruleBatchErr.push(item.label + '（' + ((err && err.message) || '不明なエラー') + '）');
      updateRuleBatchNotice(null);
      render();
      if (state.ruleSendQueue.length) drainRuleSendQueue();
    });
  }

  function undoLastRuleDecision() {
    var item = state.pendingRules.pop();
    if (!item) return;
    clearTimeout(item.timer);
    if (!state.pendingRules.length) stopUndoTicker();
    setNotice('送信を取り消しました：' + item.label, 'ok');
    render();
  }

  function startUndoTicker() {
    if (undoTick) return;
    undoTick = setInterval(function () {
      if (!state.pendingRules.length) { stopUndoTicker(); return; }
      var el = $('wkRuleUndoText');
      var last = state.pendingRules[state.pendingRules.length - 1];
      if (el && last) {
        var left = Math.max(0, Math.ceil((last.until - Date.now()) / 1000));
        el.textContent = last.label + '…' + left + '秒' +
          (state.pendingRules.length > 1 ? '（ほか' + (state.pendingRules.length - 1) + '件）' : '');
      }
    }, 500);
  }

  function stopUndoTicker() {
    if (undoTick) { clearInterval(undoTick); undoTick = null; }
  }

  function ruleUndoBarHtml() {
    if (!state.pendingRules.length) return '';
    var last = state.pendingRules[state.pendingRules.length - 1];
    var left = Math.max(0, Math.ceil((last.until - Date.now()) / 1000));
    return '<div class="wk-undo-bar" id="wkRuleUndoBar" role="status">' +
      '<span id="wkRuleUndoText">' + esc(last.label) + '…' + left + '秒' +
        (state.pendingRules.length > 1 ? '（ほか' + (state.pendingRules.length - 1) + '件）' : '') + '</span>' +
      '<button type="button" class="wk-btn wk-btn-secondary wk-btn-sm" id="wkRuleUndoBtn">取り消す</button>' +
    '</div>';
  }

  function ruleDiffTableHtml(r) {
    var before = Array.isArray(r.before) ? r.before : [];
    var after = Array.isArray(r.after) ? r.after : [];
    var n = Math.max(before.length, after.length);
    if (!n) return '';
    var cols = '';
    for (var j = 0; j < n; j++) {
      var b = before[j] == null ? '' : before[j];
      var a = after[j] == null ? '' : after[j];
      var ch = String(b) !== String(a);
      if (!r.row && !a) continue;
      cols += '<tr class="' + (ch ? 'ch' : '') + '"><th>' + String.fromCharCode(65 + j) + '</th>' +
        (r.row ? ('<td>' + esc(b) + '</td><td>' + (ch ? '→ ' : '') + esc(a) + '</td>') : ('<td>' + esc(a) + '</td>')) +
      '</tr>';
    }
    return '<table class="ib-rule wk-rule-diff"><tr><th>列</th>' +
      (r.row ? '<th>いま（提案時点）</th><th>変えたあと</th>' : '<th>足す行</th>') +
      '</tr>' + cols + '</table>';
  }

  // ---------- API 読込 ----------
  function loadAll(force) {
    state.loadErr = '';
    render();
    var pHome = window.api('wk_home', {}, { force: force === true });
    var pOps = window.api('ops_view', {}, { force: force === true }).catch(function () { return null; });
    var pInbox = window.api('inbox', {}, { force: force === true }).catch(function () { return null; });

    return Promise.all([pHome, pOps, pInbox]).then(function (res) {
      state.home = res[0];
      state.ops = res[1];
      state.inbox = res[2];
      var reqs = (state.home && state.home.requests) || [];
      if (state.selectedReqId) {
        var still = reqs.some(function (r) { return r.id === state.selectedReqId; });
        if (!still) state.selectedReqId = '';
      }
      if (!state.selectedReqId && !state.selectedUnitId && reqs.length && !isMobile()) {
        state.selectedReqId = reqs[0].id;
        state.selectedUnitId = reqs[0].unit_id;
      }
      render();
      if (state.selectedUnitId) loadDetail(state.selectedUnitId, state.selectedReqId);
      if (state.tab === 'records') loadRecordsAndGraph(force);
    }, function (err) {
      if (err && err.auth && window.App) {
        App.showLogin('ログインの期限が切れました。もう一度ログインしてください。');
        return;
      }
      state.loadErr = '作業層を読み込めませんでした: ' + (err && err.message || '');
      render();
    });
  }

  function loadDetail(unitId, reqId) {
    if (!unitId) return Promise.resolve();
    state.selectedUnitId = unitId;
    state.selectedReqId = reqId || '';
    state.detailLoading = true;
    render();
    return window.api('wk_unit', { unit_id: unitId, request_id: reqId || '' }).then(function (d) {
      state.detail = d;
      state.detailLoading = false;
      render();
    }, function (err) {
      state.detailLoading = false;
      if (err && err.auth && window.App) { App.showLogin('ログインの期限が切れました。もう一度ログインしてください。'); return; }
      setNotice('詳細を読み込めませんでした: ' + (err && err.message || ''), 'error');
      render();
    });
  }

  function loadRecordsAndGraph(force) {
    return Promise.all([
      window.api('wk_records', {}, { force: force === true }),
      window.api('wk_graph', {}, { force: force === true })
    ]).then(function (res) {
      state.records = res[0];
      state.graph = res[1];
      render();
    }, function (err) {
      if (err && err.auth && window.App) { App.showLogin('ログインの期限が切れました。もう一度ログインしてください。'); return; }
      setNotice('記録・記憶グラフを読み込めませんでした: ' + (err && err.message || ''), 'error');
      render();
    });
  }

  // ---------- 画面描画：ヘッダ＆ナビ ----------
  function topBarHtml() {
    var apprCount = totalPendingApprovals();
    var mach = computeMachineSummary(state.ops);
    var gs = state.home && state.home.global_stop;
    var stoppedGlobal = !!(gs && gs.active);

    var machPillCls = mach.status === 'stopped' ? 'wk-pill-danger'
      : (mach.status === 'late' ? 'wk-pill-warn'
        : (mach.status === 'unknown' ? 'wk-pill-muted' : 'wk-pill-ok'));
    var machText = mach.stoppedCount === null ? ('機械: ' + mach.label) : ('停止中の機械: ' + mach.stoppedCount + '件');

    var h = '<div class="wk-topbar">';
    h += '<div class="wk-stats">';
    h += '<button type="button" class="wk-pill ' + (apprCount > 0 ? 'wk-pill-accent' : 'wk-pill-muted') + '" id="wkStatAppr">承認待ち <b>' + apprCount + '</b>件</button>';
    h += '<span class="wk-pill ' + machPillCls + '" id="wkStatMach" title="' + esc(mach.reason || mach.label) + '">' + esc(machText) + '</span>';
    h += '</div>';
    h += '<div class="wk-top-actions">';
    h += '<button type="button" class="wk-tbtn" id="wkReloadBtn">更新</button>';
    if (stoppedGlobal) {
      h += '<button type="button" class="wk-tbtn wk-tbtn-resume" id="wkGlobalResumeBtn">全体再開</button>';
    } else {
      h += '<button type="button" class="wk-tbtn wk-tbtn-stop" id="wkGlobalStopBtn">全停止</button>';
    }
    h += '</div></div>';

    if (stoppedGlobal) {
      h += '<div class="wk-stop-banner" id="wkGlobalStopBanner">';
      h += '<div><b>全体停止中</b>：' + esc(gs.reason || '理由なし') + '（' + esc(fmtDt(gs.at)) + '）<div class="wk-stop-sub">作業層の受け渡しのみ停止中です。課題同期などのタイマーは継続します。</div></div>';
      h += '<button type="button" class="wk-btn wk-btn-primary wk-btn-sm" id="wkBannerResumeBtn">全体を再開する</button>';
      h += '</div>';
    }
    if (state.notice) {
      h += '<div class="wk-notice ' + (state.notice.cls === 'error' ? 'wk-notice-err' : 'wk-notice-ok') + '" role="status">' + esc(state.notice.text) + '</div>';
    }
    if (state.loadErr) {
      h += '<div class="wk-notice wk-notice-err" role="alert">' + esc(state.loadErr) + '</div>';
    }
    h += ruleUndoBarHtml();
    return h;
  }

  function navHtml(cls) {
    var apprCount = totalPendingApprovals();
    var tabs = [
      { id: 'home', label: 'ホーム' },
      { id: 'groups', label: 'グループ' },
      { id: 'approvals', label: '承認箱', badge: apprCount },
      { id: 'records', label: '記録' }
    ];
    return '<nav class="' + cls + '" aria-label="作業層ナビ">' + tabs.map(function (t) {
      var on = state.tab === t.id ? ' on' : '';
      var b = t.badge ? '<span class="wk-nav-badge">' + t.badge + '</span>' : '';
      return '<button type="button" class="wk-nav-btn' + on + '" data-wktab="' + t.id + '">' + esc(t.label) + b + '</button>';
    }).join('') + '</nav>';
  }

  // ---------- 画面描画：ホーム（2ペイン受信箱） ----------
  function composerHtml() {
    if (!state.composerOpen) return '';
    var units = (state.home && state.home.units) || [];
    var byField = {};
    FIELDS.forEach(function (f) { byField[f] = []; });
    units.forEach(function (u) {
      if (!byField[u.field]) byField[u.field] = [];
      byField[u.field].push(u);
    });
    var opts = FIELDS.map(function (f) {
      if (!byField[f] || !byField[f].length) return '';
      return '<optgroup label="' + esc(f) + '">' + byField[f].map(function (u) {
        var sel = u.id === state.selectedUnitId ? ' selected' : '';
        var solo = (u.assignees || []).length === 1 ? '（ソロ:' + u.assignees[0] + '）' : '（ムニン経由）';
        return '<option value="' + esc(u.id) + '"' + sel + '>' + esc(u.name + solo) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
    return '<div class="wk-composer" id="wkComposer">' +
      '<label class="wk-lbl" for="wkNewUnit">対象の単位</label>' +
      '<select id="wkNewUnit">' + opts + '</select>' +
      '<label class="wk-lbl" for="wkNewBody">指示・依頼内容</label>' +
      '<textarea id="wkNewBody" rows="3" placeholder="AIに頼む内容を入力してください"></textarea>' +
      '<div class="wk-row-end"><button type="button" class="wk-btn wk-btn-ghost wk-btn-sm" id="wkCompCancel">閉じる</button>' +
      '<button type="button" class="wk-btn wk-btn-primary wk-btn-sm" id="wkCompSend">依頼を送る</button></div></div>';
  }

  function requestListHtml() {
    var reqs = (state.home && state.home.requests) || [];
    var h = '<div class="wk-pane-left" id="wkLeftPane">';
    h += '<div class="wk-list-head"><span class="wk-list-title">依頼一覧（' + reqs.length + '件）</span>' +
      '<button type="button" class="wk-btn wk-btn-primary wk-btn-sm" id="wkOpenComp">＋ 新しい依頼</button></div>';
    h += composerHtml();

    if (!state.home) {
      h += '<div class="wk-empty muted">読み込み中…</div>';
      return h + '</div>';
    }
    if (!reqs.length) {
      h += '<div class="wk-empty muted">まだ依頼がありません。「＋ 新しい依頼」から始められます。</div>';
      return h + '</div>';
    }

    STATUS_ORDER.forEach(function (st) {
      var list = reqs.filter(function (r) { return r.status === st; });
      if (!list.length) return;
      h += '<div class="wk-sec-head"><span class="wk-badge ' + (STATUS_CLS[st] || '') + '">' + esc(st) + '</span><span class="wk-sec-cnt">' + list.length + '件</span></div>';
      list.forEach(function (r) {
        var active = r.id === state.selectedReqId ? ' active' : '';
        var fCol = FIELD_COLOR[r.field] || '#64748b';
        h += '<button type="button" class="wk-req-row' + active + '" data-req="' + esc(r.id) + '" data-unit="' + esc(r.unit_id) + '">';
        h += '<div class="wk-req-top">' +
          '<span class="wk-fdot" style="background:' + fCol + '"></span>' +
          '<span class="wk-req-unit">' + esc(r.unit_name) + '</span>' +
          (r.stalled ? '<span class="wk-badge wk-st-stalled">停滞</span>' : '') +
          '<span class="wk-req-time">' + esc(fmtDt(r.updated_at)) + '</span>' +
          '</div>';
        h += '<div class="wk-req-body">' + esc(r.body) + '</div>';
        h += '<div class="wk-req-meta">担当: ' + esc(r.assignee || '—') + ' ・ 次: ' + esc(r.next_step || '—') + '</div>';
        h += '</button>';
      });
    });

    return h + '</div>';
  }

  function gateCardHtml(g, withComment) {
    var kindLbl = GATE_LABEL[g.kind] || g.kind;
    var expired = isGateExpired(g);
    var noContent = g.has_content === false;
    var h = '<div class="wk-decision-box ' + (expired ? 'wk-dec-expired' : 'wk-dec-need') + ' wk-ap-item" data-gate-id="' + esc(g.id) + '">' +
      '<div class="wk-dec-prompt">' +
        (expired ? '<span class="wk-badge wk-st-stalled" style="margin-right:6px">期限切れ</span>' : '') +
        (noContent ? '<span class="wk-badge wk-st-stalled" style="margin-right:6px">中身なし</span>' : '') +
        '「' + esc(g.target) + '」の' + esc(kindLbl) + 'を承認しますか？</div>' +
      '<ul class="wk-dec-reasons">' +
        '<li><b>何が変わるか：</b>' + esc(g.what_changes) + '</li>' +
        '<li><b>監査結果：</b>' + esc(g.audit_result) + '</li>' +
        '<li><b>戻し方：</b>' + esc(g.rollback) + '</li>' +
      '</ul>' +
      '<div class="wk-dec-meta">ID: ' + esc(g.id) + ' ・ hash: <code>' + esc(String(g.hash || '').slice(0, 12)) + '</code> ・ 期限: ' + esc(fmtDt(g.expires_at)) + (noContent ? ' ・ <b>中身未添付</b>' : '') + '</div>';
    if (expired) {
      h += '<div class="wk-expired-note">有効期限（24時間）を過ぎたため承認できません。「再作業へ戻す」か、AIからの再発行で再開できます。</div>' +
        '<div class="wk-dec-btns"><button type="button" class="wk-btn wk-btn-secondary wk-btn-sm" data-reopen-rid="' + esc(g.request_id) + '">再作業へ戻す</button></div>';
    } else {
      if (withComment) {
        h += '<input type="text" id="wkDecComment" class="wk-input-sm" placeholder="修正・却下時のメモ（任意）" autocomplete="off">';
      }
      h += '<div class="wk-dec-btns">' +
        '<button type="button" class="wk-btn wk-btn-primary" data-decide="approve" data-aid="' + esc(g.id) + '" data-hash="' + esc(g.hash) + '">承認</button>' +
        '<button type="button" class="wk-btn wk-btn-warn" data-decide="revise" data-aid="' + esc(g.id) + '" data-hash="' + esc(g.hash) + '">修正</button>' +
        '<button type="button" class="wk-btn wk-btn-danger" data-decide="reject" data-aid="' + esc(g.id) + '" data-hash="' + esc(g.hash) + '">却下</button>' +
      '</div>';
    }
    return h + '</div>';
  }

  // 右ペインの固定トップ：判断が必要なら「判断を求める一文 → 根拠3行 → 承認/修正/却下」、不要なら「次の一手」
  function decisionBlockHtml(req, unit) {
    var gates = (req && req.gates) || [];
    var activePendingList = gates.filter(function (g) { return g && g.status === '待ち' && !isGateExpired(g); });
    var pendingGate = activePendingList.length ? activePendingList[activePendingList.length - 1] : null;
    var approvedNonDeployList = gates.filter(function (g) {
      return g && g.status === '承認済み' && g.kind !== 'deploy' && !g.used_at && !isGateExpired(g);
    });
    var approvedNonDeploy = approvedNonDeployList.length ? approvedNonDeployList[approvedNonDeployList.length - 1] : null;

    if (pendingGate) {
      return '<div id="wkDecisionBox">' + gateCardHtml(pendingGate, true) + '</div>';
    }

    if (approvedNonDeploy) {
      return '<div class="wk-decision-box wk-dec-need" id="wkDecisionBox">' +
        '<div class="wk-dec-prompt">承認済みの「' + esc(approvedNonDeploy.target) + '」（' + esc(GATE_LABEL[approvedNonDeploy.kind] || approvedNonDeploy.kind) + '）を実行しましたか？</div>' +
        '<ul class="wk-dec-reasons">' +
          '<li><b>何が変わるか：</b>' + esc(approvedNonDeploy.what_changes) + '</li>' +
          '<li><b>監査結果：</b>' + esc(approvedNonDeploy.audit_result) + '</li>' +
          '<li><b>戻し方：</b>' + esc(approvedNonDeploy.rollback) + '</li>' +
        '</ul>' +
        '<div class="wk-dec-btns">' +
          '<button type="button" class="wk-btn wk-btn-primary" id="wkDoneBtn" data-aid="' + esc(approvedNonDeploy.id) + '" data-rid="' + esc(req.id) + '">実行済みにする</button>' +
        '</div>' +
      '</div>';
    }

    if (unit && (unit.status === '停止' || (req && req.status === '停止'))) {
      return '<div class="wk-decision-box wk-dec-stop" id="wkDecisionBox">' +
        '<div class="wk-dec-prompt">この単位は停止中です。原因を確認して再開しますか？</div>' +
        '<ul class="wk-dec-reasons">' +
          '<li><b>停止理由：</b>' + esc(unit.stop_reason || (req && req.next_step) || '理由なし') + '</li>' +
        '</ul>' +
        '<div class="wk-dec-btns">' +
          '<button type="button" class="wk-btn wk-btn-primary" id="wkUnitResumeBtn" data-uid="' + esc(unit.id) + '">この単位を再開する</button>' +
        '</div>' +
      '</div>';
    }

    if (req && req.status === 'あなた待ち') {
      // 最新カードと本人確認待ちフラグで判断（使用済みカードや過去の期限切れ・無効カードで完了ボタンを消さない）
      var latestGate = gates.length ? gates[gates.length - 1] : null;
      var latestBad = !req.owner_confirm_waiting && latestGate &&
        (latestGate.status === '無効' || latestGate.status === '期限切れ' || isGateExpired(latestGate));
      if (latestBad) {
        if (latestGate.status === '待ち') {
          return '<div id="wkDecisionBox">' + gateCardHtml(latestGate, true) + '</div>';
        }
        var isInv = latestGate.status === '無効';
        return '<div class="wk-decision-box wk-dec-expired" id="wkDecisionBox">' +
          '<div class="wk-dec-prompt">' +
            '<span class="wk-badge wk-st-stalled" style="margin-right:6px">' + (isInv ? '無効' : '期限切れ') + '</span>' +
            '承認カード「' + esc(latestGate.target) + '」は' + (isInv ? '内容変更検知等により無効になりました' : '有効期限切れです') + '。再作業へ戻しますか？</div>' +
          '<ul class="wk-dec-reasons">' +
            '<li><b>対象：</b>' + esc(latestGate.target) + '（' + esc(GATE_LABEL[latestGate.kind] || latestGate.kind) + '）</li>' +
            '<li><b>状態：</b>' + esc(latestGate.status) + '（ID: ' + esc(latestGate.id) + '）</li>' +
            '<li><b>再開方法：</b>「再作業へ戻す」を押すか、担当AI・フギンが承認カードを再発行してください。</li>' +
          '</ul>' +
          '<div class="wk-dec-btns">' +
            '<button type="button" class="wk-btn wk-btn-secondary" data-reopen-rid="' + esc(req.id) + '">再作業へ戻す</button>' +
          '</div>' +
        '</div>';
      }
      return '<div class="wk-decision-box wk-dec-need" id="wkDecisionBox">' +
        '<div class="wk-dec-prompt">検証合格したこの依頼を確認して完了にしますか？</div>' +
        '<ul class="wk-dec-reasons">' +
          '<li><b>確認内容・次の一手：</b>' + esc(req.next_step || '本人の確認待ち') + '</li>' +
          '<li><b>依頼内容：</b>' + esc(req.body) + '</li>' +
        '</ul>' +
        '<div class="wk-dec-btns">' +
          '<button type="button" class="wk-btn wk-btn-primary" id="wkOwnerConfirmDoneBtn" data-rid="' + esc(req.id) + '">確認して完了にする</button>' +
          '<button type="button" class="wk-btn wk-btn-secondary" data-reopen-rid="' + esc(req.id) + '">再作業へ戻す</button>' +
        '</div>' +
      '</div>';
    }

    var nextLine = req ? (req.next_step || '次の処理待ち') : '新しい依頼を入力してください';
    var h = '<div class="wk-decision-box wk-dec-next" id="wkDecisionBox">' +
      '<div class="wk-next-kicker">次の一手（判断不要）</div>' +
      '<div class="wk-next-main">' + esc(nextLine) + '</div>' +
      '<div class="wk-dec-meta">待っている相手: ' + esc(req ? req.waiting_for : 'なし') +
        (req && req.assignee ? (' ・ 担当: ' + esc(req.assignee)) : '') + '</div>';

    if (req && req.status === '振り分け待ち' && unit && unit.assignees && unit.assignees.length) {
      var cands = unit.assignees.slice();
      if (unit.id === 'u_stock' && cands.indexOf('Claude') < 0) cands.push('Claude');
      h += '<div class="wk-assign-row">' +
        '<select id="wkAssignSel">' + cands.map(function (a) { return '<option value="' + esc(a) + '">' + esc(a) + '</option>'; }).join('') + '</select>' +
        '<button type="button" class="wk-btn wk-btn-secondary wk-btn-sm" id="wkAssignBtn" data-rid="' + esc(req.id) + '">代わり振り分け</button>' +
      '</div>';
    }
    return h + '</div>';
  }

  function buildCopyPrompt(detail, req) {
    var u = detail.unit;
    var lines = [
      '【作業層 引き継ぎ】',
      '単位: ' + u.name + '（分野: ' + u.field + ' / 担当: ' + (u.assignees || []).join('・') + '）'
    ];
    if (req) {
      lines.push('依頼ID: ' + req.id + ' / 状態: ' + req.status);
      lines.push('依頼本文: ' + req.body);
      lines.push('次の一手: ' + (req.next_step || '—'));
    }
    if (detail.memories && detail.memories.length) {
      lines.push('', '関連記憶:');
      detail.memories.slice(0, 10).forEach(function (m) { lines.push(m.line || ('- [' + m.id + '] ' + m.summary)); });
    }
    return lines.join('\n');
  }

  function detailPaneHtml() {
    var h = '<div class="wk-pane-right' + (state.mobileDetailOpen ? ' mobile-open' : '') + '" id="wkRightPane">';
    if (isMobile() && state.mobileDetailOpen) {
      h += '<div class="wk-mob-bar"><button type="button" class="wk-btn wk-btn-ghost wk-btn-sm" id="wkCloseMobDetail">← 一覧へ</button><b>詳細</b></div>';
    }
    if (!state.selectedUnitId) {
      h += '<div class="wk-empty muted">左の一覧から依頼またはグループを選んでください</div></div>';
      return h;
    }
    if (state.detailLoading || !state.detail || state.detail.unit.id !== state.selectedUnitId) {
      h += '<div class="wk-empty muted">詳細を読み込み中…</div></div>';
      return h;
    }

    var d = state.detail;
    var u = d.unit;
    var reqs = d.requests || [];
    var req = reqs.filter(function (r) { return r.id === state.selectedReqId; })[0] || reqs[0] || null;
    var fCol = FIELD_COLOR[u.field] || '#64748b';

    h += '<div class="wk-det-head">' +
      '<div class="wk-det-title-row">' +
        '<span class="wk-fchip" style="background:' + fCol + '">' + esc(u.field) + '</span>' +
        '<h3 class="wk-det-title">' + esc(u.name) + '</h3>' +
        '<span class="wk-badge ' + (STATUS_CLS[req ? req.status : u.status] || '') + '">' + esc(req ? req.status : u.status) + '</span>' +
        (req && req.stalled ? '<span class="wk-badge wk-st-stalled">停滞</span>' : '') +
      '</div>' +
      '<div class="wk-det-sub">担当: ' + esc((u.assignees || []).join('・')) + (req ? (' ・ 依頼: ' + esc(req.id)) : '') + '</div>' +
    '</div>';

    h += decisionBlockHtml(req, u);

    if (req) {
      h += '<div class="wk-box"><div class="wk-box-title">依頼内容</div><div class="wk-pre">' + esc(req.body) + '</div></div>';
    }

    h += '<div class="wk-box"><div class="wk-box-title">やり取り・出来事</div>';
    if (!d.events || !d.events.length) {
      h += '<div class="muted small">まだやり取りはありません</div>';
    } else {
      h += '<div class="wk-chat">' + d.events.map(function (ev) {
        var mine = ev.actor === '本人' ? ' mine' : '';
        return '<div class="wk-msg' + mine + '">' +
          '<div class="wk-msg-head"><b>' + esc(ev.actor) + '</b><span>' + esc(fmtDt(ev.at)) + '</span></div>' +
          '<div class="wk-msg-body">' + esc(ev.what) + '</div>' +
        '</div>';
      }).join('') + '</div>';
    }
    h += '</div>';

    h += '<div class="wk-box"><div class="wk-box-title">この単位へ指示を送る</div>' +
      '<textarea id="wkSideInput" rows="2" placeholder="' + esc(u.name) + 'への指示を入力…"></textarea>' +
      '<div class="wk-row-between">' +
        (u.status !== '停止' ? '<button type="button" class="wk-btn wk-btn-ghost wk-btn-sm wk-txt-danger" id="wkUnitStopBtn" data-uid="' + esc(u.id) + '">この単位を停止</button>' : '<span></span>') +
        '<button type="button" class="wk-btn wk-btn-primary wk-btn-sm" id="wkSideSend" data-uid="' + esc(u.id) + '">送信</button>' +
      '</div></div>';

    h += '<div class="wk-box"><div class="wk-box-title">関連記憶（最大10行）</div>';
    if (!d.memories || !d.memories.length) {
      h += '<div class="muted small">この単位の共有記憶はまだ登録されていません</div>';
    } else {
      h += '<ul class="wk-mem-list">' + d.memories.map(function (m) {
        return '<li><span class="wk-mem-id">' + esc(m.id) + '</span> ' + esc(m.summary) + ' <span class="muted">(' + esc(m.updated) + ')</span></li>';
      }).join('') + '</ul>';
    }
    h += '</div>';

    var pUrl = safeUrl(d.progress_url);
    h += '<div class="wk-box"><div class="wk-box-title">進捗ファイル（Drive正本）</div>';
    if (pUrl) {
      h += '<a class="wk-link" href="' + esc(pUrl) + '" target="_blank" rel="noopener noreferrer">AI管理/作業層/進捗/' + esc(u.id) + '.md を開く ↗</a>';
    } else {
      h += '<div class="muted small">進捗ファイルURL未生成</div>';
    }
    if (d.progress_md) {
      h += '<details class="wk-fold"><summary>進捗ファイルの中身を見る</summary><pre class="wk-md-pre">' + esc(d.progress_md) + '</pre></details>';
    }
    h += '</div>';

    var promptText = buildCopyPrompt(d, req);
    h += '<details class="wk-box wk-copy-fold"><summary class="wk-box-title">日常Gemini・Claude向け「コピーして開く」</summary>' +
      '<div class="muted small" style="margin:6px 0">文脈と関連記憶をクリップボードにコピーして日常チャットを開きます。</div>' +
      '<pre class="wk-md-pre" id="wkCopyPreview">' + esc(promptText) + '</pre>' +
      '<div class="wk-copy-btns">' +
        '<button type="button" class="wk-btn wk-btn-secondary wk-btn-sm" id="wkCopyOnly">プロンプトをコピー</button>' +
        '<button type="button" class="wk-btn wk-btn-secondary wk-btn-sm" id="wkCopyGemini">コピーしてGeminiを開く</button>' +
        '<button type="button" class="wk-btn wk-btn-secondary wk-btn-sm" id="wkCopyClaude">コピーしてClaudeを開く</button>' +
      '</div></details>';

    return h + '</div>';
  }

  function homeViewHtml() {
    return '<div class="wk-split" id="wkHomeSplit">' + requestListHtml() + detailPaneHtml() + '</div>';
  }

  // ---------- 画面描画：グループ一覧（6分野） ----------
  function groupsViewHtml() {
    var units = (state.home && state.home.units) || [];
    var h = '<div class="wk-groups-wrap" id="wkGroupsView">';
    if (!units.length) {
      h += '<div class="wk-empty muted">単位を読み込み中…</div></div>';
      return h;
    }
    FIELDS.forEach(function (field) {
      var list = units.filter(function (u) { return u.field === field; });
      if (!list.length) return;
      var col = FIELD_COLOR[field] || '#334155';
      h += '<section class="wk-field-sec">';
      h += '<h3 class="wk-field-h"><span class="wk-fdot" style="background:' + col + '"></span>' + esc(field) + ' <span class="muted small">(' + list.length + ')</span></h3>';
      h += '<div class="wk-unit-grid">';
      list.forEach(function (u) {
        var stCls = STATUS_CLS[u.display_status] || 'wk-st-ok';
        var solo = (u.assignees || []).length === 1;
        h += '<button type="button" class="wk-unit-card" data-open-unit="' + esc(u.id) + '">' +
          '<div class="wk-uc-top">' +
            '<span class="wk-uc-name">' + esc(u.name) + '</span>' +
            '<span class="wk-badge ' + stCls + '">' + esc(u.display_status) + '</span>' +
          '</div>' +
          '<div class="wk-uc-ais">' + (u.assignees || []).map(function (a) {
            return '<span class="wk-ai-chip">' + esc(a) + '</span>';
          }).join('') + (solo ? '<span class="wk-solo-tag">ソロ</span>' : '') + '</div>' +
          '<div class="wk-uc-line">' + esc(u.latest_line || '待機中') + '</div>' +
        '</button>';
      });
      h += '</div></section>';
    });
    h += '</div>';
    if (state.mobileDetailOpen) {
      h += '<div class="wk-overlay-wrap">' + detailPaneHtml() + '</div>';
    }
    return h;
  }

  // ---------- 画面描画：承認箱（作業層ゲート＋既存ルール提案。X投稿承認はv78方針維持で非表示） ----------
  function approvalsViewHtml() {
    var allPending = (state.home && state.home.pending_gates) || [];
    var activeCount = activePendingGates().length;
    var waitDone = (state.home && state.home.approved_waiting_done) || [];
    var rules = legacyRules();

    var h = '<div class="wk-approvals" id="wkApprovalsView">';

    // 1. 作業層の新規ゲート（期限切れは承認ボタン非表示）
    h += '<section class="wk-card"><h3 class="wk-card-h">作業層の承認ゲート <span class="wk-sec-cnt">' + activeCount + '件</span></h3>';
    if (!allPending.length) {
      h += '<div class="muted small">待ち状態の承認カードはありません</div>';
    } else {
      allPending.forEach(function (g) {
        h += gateCardHtml(g, false);
      });
    }
    if (waitDone.length) {
      h += '<div class="wk-sub-h">承認済み・本人実行待ち（' + waitDone.length + '件）</div>';
      waitDone.forEach(function (g) {
        h += '<div class="wk-ap-row"><div><b>' + esc(g.kind_label) + '：' + esc(g.target) + '</b><div class="muted small">' + esc(g.what_changes) + '</div></div>' +
          '<button type="button" class="wk-btn wk-btn-primary wk-btn-sm" data-done-aid="' + esc(g.id) + '" data-done-rid="' + esc(g.request_id) + '">済みにする</button></div>';
      });
    }
    h += '</section>';

    // 2. 既存 ルール提案承認（変更前後比較表＋送信前10秒取り消し＋既存 rule_proposal_decide API 呼出のみ）
    h += '<section class="wk-card"><h3 class="wk-card-h">既存：ルール提案承認 <span class="wk-sec-cnt">' + rules.length + '件</span></h3>';
    if (!rules.length) {
      h += '<div class="muted small">承認待ちのルール変更提案はありません</div>';
    } else {
      rules.forEach(function (r) {
        h += '<div class="wk-legacy-card" data-rule-id="' + esc(r.id) + '">' +
          '<div class="wk-dec-prompt">' + esc(r.tabName || 'ルール') + (r.row ? (' ' + esc(r.row) + '行目を変更') : ' に行を追加') + '</div>' +
          ruleDiffTableHtml(r) +
          '<div class="wk-rule-reason"><b>理由：</b>' + esc(r.reason || '—') + '</div>' +
          '<div class="muted small">提案元: ' + esc(r.source || '不明') + (r.count > 1 ? ('（同じ提案 ' + esc(r.count) + '回）') : '') + ' ・ ' + esc(fmtDt(r.at)) + '</div>' +
          '<div class="wk-dec-btns">' +
            '<button type="button" class="wk-btn wk-btn-primary wk-btn-sm" data-rp-id="' + esc(r.id) + '" data-rp-yes="1">承認して書く（10秒猶予）</button>' +
            '<button type="button" class="wk-btn wk-btn-danger wk-btn-sm" data-rp-id="' + esc(r.id) + '" data-rp-yes="0">却下（10秒猶予）</button>' +
          '</div></div>';
      });
    }
    h += '<div class="muted small" style="margin-top:8px">※ 懸賞のX投稿承認はチャット承認が正本（v78方針維持）のため、この画面には表示しません。</div>';
    h += '</section></div>';
    return h;
  }

  // ---------- 画面描画：2D記憶グラフ ＋ 記録 ----------
  function memoryGraphHtml(g) {
    if (!g) return '<div class="muted small">記憶グラフを読み込み中…</div>';
    var W = 640, H = 360;
    var cx = W / 2, cy = H / 2;
    var ais = g.ais || [];
    var mems = g.memories || [];

    var aiPos = {};
    ais.forEach(function (a, i) {
      var ang = (Math.PI * 2 * i / Math.max(1, ais.length)) - Math.PI / 2;
      aiPos[a.id] = { x: cx + Math.cos(ang) * 135, y: cy + Math.sin(ang) * 115, node: a };
    });
    var memPos = {};
    mems.forEach(function (m, i) {
      var ang = (Math.PI * 2 * i / Math.max(1, mems.length)) - Math.PI / 4;
      var rad = mems.length === 1 ? 0 : 58;
      memPos[m.id] = { x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad, node: m };
    });

    var svg = '<svg class="wk-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="2D記憶共有グラフ">';
    (g.ai_edges || []).forEach(function (e) {
      var pa = aiPos[e.a], pb = aiPos[e.b];
      if (!pa || !pb) return;
      var sw = e.measured ? (1.5 + Math.min(1, e.strength || 0) * 6.5) : 1.2;
      var dash = e.measured ? '' : ' stroke-dasharray="4 4"';
      var stroke = e.measured ? '#2563eb' : '#94a3b8';
      svg += '<line x1="' + pa.x.toFixed(1) + '" y1="' + pa.y.toFixed(1) + '" x2="' + pb.x.toFixed(1) + '" y2="' + pb.y.toFixed(1) +
        '" stroke="' + stroke + '" stroke-width="' + sw.toFixed(1) + '" stroke-opacity="' + (e.measured ? '0.8' : '0.65') + '"' + dash + ' />';
      if (e.measured) {
        var mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
        svg += '<text x="' + mx.toFixed(1) + '" y="' + (my - 4).toFixed(1) + '" text-anchor="middle" font-size="11" fill="#1e3a8a" font-weight="700">' + esc(e.label) + '</text>';
      }
    });

    (g.ai_memory_edges || []).forEach(function (e) {
      var pa = aiPos[e.ai], pm = memPos[e.memory_id];
      if (!pa || !pm) return;
      var dash = e.measured ? '' : ' stroke-dasharray="2 3"';
      svg += '<line x1="' + pa.x.toFixed(1) + '" y1="' + pa.y.toFixed(1) + '" x2="' + pm.x.toFixed(1) + '" y2="' + pm.y.toFixed(1) +
        '" stroke="#cbd5e1" stroke-width="1"' + dash + ' />';
    });

    mems.forEach(function (m) {
      var p = memPos[m.id];
      var r = 6 + Math.min(5, m.ai_count || 0) * 2.5;
      var fill = FIELD_COLOR[m.field] || '#64748b';
      svg += '<g><circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="' + r.toFixed(1) + '" fill="' + fill + '" stroke="#fff" stroke-width="1.5">' +
        '<title>' + esc(m.id + ' (' + m.field + ') ' + m.summary + ' / 使用AI数:' + m.ai_count) + '</title></circle>' +
        '<text x="' + p.x.toFixed(1) + '" y="' + (p.y + r + 11).toFixed(1) + '" text-anchor="middle" font-size="10" fill="#334155">' + esc(m.id) + '</text></g>';
    });

    ais.forEach(function (a) {
      var p = aiPos[a.id];
      svg += '<g><circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="22" fill="#0f172a" stroke="#fff" stroke-width="2">' +
        '<title>' + esc(a.name + ' / 所属単位:' + (a.units || []).length) + '</title></circle>' +
        '<text x="' + p.x.toFixed(1) + '" y="' + (p.y + 4).toFixed(1) + '" text-anchor="middle" font-size="11" fill="#fff" font-weight="700">' + esc(a.name.slice(0, 6)) + '</text></g>';
    });
    svg += '</svg>';

    var legend = '<div class="wk-legend">' +
      '<span><b>大きい点</b>＝AI</span><span><b>小さい点</b>＝記憶（大きさ＝使用AI数）</span>' +
      '<span><b>実線</b>＝強さS</span><span><b>点線</b>＝配布関係（未計測）</span>' +
      FIELDS.map(function (f) { return '<span><i class="wk-fdot" style="background:' + FIELD_COLOR[f] + '"></i>' + esc(f) + '</span>'; }).join('') +
    '</div>';

    var edgeRows = (g.ai_edges || []).slice(0, 12).map(function (e) {
      return '<tr><td>' + esc(e.a + ' × ' + e.b) + '</td><td>' + (e.measured ? '<b>' + esc(e.label) + '</b>' : '<span class="muted">未計測</span>') + '</td></tr>';
    }).join('');

    return '<div class="wk-graph-status">' + esc(g.summary_label || (g.measured ? '計測済み' : '未計測')) + '</div>' +
      '<div class="wk-svg-wrap">' + svg + '</div>' + legend +
      (edgeRows ? '<table class="wk-table"><thead><tr><th>AIペア</th><th>共有の強さ S</th></tr></thead><tbody>' + edgeRows + '</tbody></table>' : '');
  }

  function recordsViewHtml() {
    var rec = state.records;
    var h = '<div class="wk-records" id="wkRecordsView">';
    h += '<section class="wk-card"><h3 class="wk-card-h">2D記憶共有グラフ</h3>' + memoryGraphHtml(state.graph) + '</section>';

    h += '<section class="wk-card"><h3 class="wk-card-h">履歴（完了・却下・停止）</h3>';
    var filters = [
      { id: 'all', label: 'すべて' },
      { id: 'done', label: '完了' },
      { id: 'rejected', label: '却下' },
      { id: 'stopped', label: '停止' },
      { id: 'events', label: '出来事' }
    ];
    h += '<div class="wk-filter-row">' + filters.map(function (f) {
      return '<button type="button" class="wk-fbtn' + (state.recFilter === f.id ? ' on' : '') + '" data-recf="' + f.id + '">' + esc(f.label) + '</button>';
    }).join('') + '</div>';

    if (!rec) {
      h += '<div class="muted small">履歴を読み込み中…</div>';
    } else if (state.recFilter === 'events') {
      var evs = rec.events || [];
      h += evs.length ? ('<ul class="wk-hist-list">' + evs.map(function (e) {
        return '<li><span class="muted small">' + esc(fmtDt(e.at)) + '</span> <b>' + esc(e.actor) + '</b> [' + esc(e.unit_id) + '] ' + esc(e.what) + '</li>';
      }).join('') + '</ul>') : '<div class="muted small">出来事はまだありません</div>';
    } else {
      var items = [];
      (rec.requests || []).forEach(function (r) {
        if (state.recFilter === 'done' && r.status !== '完了') return;
        if (state.recFilter === 'stopped' && r.status !== '停止') return;
        if (state.recFilter === 'rejected') return;
        items.push({ at: r.updated_at, badge: r.status, cls: STATUS_CLS[r.status] || '', title: r.unit_name + '：' + r.body, sub: r.next_step });
      });
      (rec.approvals || []).forEach(function (a) {
        if (state.recFilter === 'done' && a.status !== '使用済み') return;
        if (state.recFilter === 'rejected' && a.status !== '却下') return;
        if (state.recFilter === 'stopped' && a.status !== '無効') return;
        items.push({ at: a.used_at || a.expires_at, badge: a.status, cls: a.status === '却下' || a.status === '無効' ? 'wk-st-stop' : 'wk-st-done', title: (GATE_LABEL[a.kind] || a.kind) + '：' + a.target, sub: a.what_changes });
      });
      h += items.length ? ('<ul class="wk-hist-list">' + items.map(function (it) {
        return '<li><span class="wk-badge ' + it.cls + '">' + esc(it.badge) + '</span> <b>' + esc(it.title) + '</b> <span class="muted small">' + esc(fmtDt(it.at)) + '</span>' +
          (it.sub ? '<div class="muted small">' + esc(it.sub) + '</div>' : '') + '</li>';
      }).join('') + '</ul>') : '<div class="muted small">該当する履歴はありません</div>';
    }
    h += '</section></div>';
    return h;
  }

  // ---------- 全体描画＆イベント結線 ----------
  function render() {
    var root = $('workPage');
    if (!root) return;
    var bodyHtml = '';
    if (state.tab === 'home') bodyHtml = homeViewHtml();
    else if (state.tab === 'groups') bodyHtml = groupsViewHtml();
    else if (state.tab === 'approvals') bodyHtml = approvalsViewHtml();
    else if (state.tab === 'records') bodyHtml = recordsViewHtml();

    root.innerHTML = topBarHtml() + navHtml('wk-nav-top') + '<div class="wk-body">' + bodyHtml + '</div>' + navHtml('wk-nav-bottom');
    bindEvents(root);
  }

  function bindEvents(root) {
    root.querySelectorAll('[data-wktab]').forEach(function (btn) {
      btn.onclick = function () {
        state.tab = btn.dataset.wktab;
        state.mobileDetailOpen = false;
        render();
        if (state.tab === 'records') loadRecordsAndGraph(false);
        if (state.tab === 'approvals') loadAll(false);
      };
    });

    if ($('wkStatAppr')) $('wkStatAppr').onclick = function () { state.tab = 'approvals'; state.mobileDetailOpen = false; render(); };
    if ($('wkReloadBtn')) $('wkReloadBtn').onclick = function () { state.ruleBatchOk = []; state.ruleBatchErr = []; setNotice(''); loadAll(true); };
    if ($('wkRuleUndoBtn')) $('wkRuleUndoBtn').onclick = undoLastRuleDecision;

    if ($('wkGlobalStopBtn')) $('wkGlobalStopBtn').onclick = function () {
      if (!window.confirm('作業層の受け渡しを全体停止しますか？（課題同期などのタイマーは継続します）')) return;
      runAction(function () { return window.api('wk_stop', { scope: 'global', reason: '画面から全体停止' }); }, '作業層を全体停止しました');
    };
    var resumeFn = function () {
      runAction(function () { return window.api('wk_resume', { scope: 'global' }); }, '全体停止を再開しました');
    };
    if ($('wkGlobalResumeBtn')) $('wkGlobalResumeBtn').onclick = resumeFn;
    if ($('wkBannerResumeBtn')) $('wkBannerResumeBtn').onclick = resumeFn;

    if ($('wkOpenComp')) $('wkOpenComp').onclick = function () { state.composerOpen = !state.composerOpen; render(); };
    if ($('wkCompCancel')) $('wkCompCancel').onclick = function () { state.composerOpen = false; render(); };
    if ($('wkCompSend')) $('wkCompSend').onclick = function () {
      var unitId = ($('wkNewUnit') && $('wkNewUnit').value) || '';
      var body = ($('wkNewBody') && $('wkNewBody').value || '').trim();
      if (!body) { setNotice('依頼内容を入力してください', 'error'); render(); return; }
      runAction(function () { return window.api('wk_submit', { unit_id: unitId, body: body }); }, '依頼を登録しました', function (res) {
        state.composerOpen = false;
        if (res && res.request) {
          state.selectedUnitId = res.request.unit_id;
          state.selectedReqId = res.request.id;
        }
      });
    };

    root.querySelectorAll('.wk-req-row').forEach(function (row) {
      row.onclick = function () {
        if (isMobile()) state.mobileDetailOpen = true;
        loadDetail(row.dataset.unit, row.dataset.req);
      };
    });

    root.querySelectorAll('[data-open-unit]').forEach(function (card) {
      card.onclick = function () {
        var uid = card.dataset.openUnit;
        if (isMobile()) {
          state.mobileDetailOpen = true;
          loadDetail(uid, '');
        } else {
          state.tab = 'home';
          loadDetail(uid, '');
        }
      };
    });

    if ($('wkCloseMobDetail')) $('wkCloseMobDetail').onclick = function () { state.mobileDetailOpen = false; render(); };

    if ($('wkSideSend')) $('wkSideSend').onclick = function () {
      var uid = $('wkSideSend').dataset.uid;
      var body = ($('wkSideInput') && $('wkSideInput').value || '').trim();
      if (!body) { setNotice('指示内容を入力してください', 'error'); render(); return; }
      runAction(function () { return window.api('wk_submit', { unit_id: uid, body: body }); }, '指示を送信しました', function (res) {
        if (res && res.request) state.selectedReqId = res.request.id;
      });
    };

    if ($('wkAssignBtn')) $('wkAssignBtn').onclick = function () {
      var rid = $('wkAssignBtn').dataset.rid;
      var asg = $('wkAssignSel') ? $('wkAssignSel').value : '';
      runAction(function () { return window.api('wk_assign', { request_id: rid, assignee: asg }); }, asg + ' へ振り分けました');
    };

    if ($('wkUnitStopBtn')) $('wkUnitStopBtn').onclick = function () {
      var uid = $('wkUnitStopBtn').dataset.uid;
      if (!window.confirm('この単位を停止しますか？')) return;
      runAction(function () { return window.api('wk_stop', { scope: 'unit', unit_id: uid, reason: '画面から手動停止' }); }, '単位を停止しました');
    };
    if ($('wkUnitResumeBtn')) $('wkUnitResumeBtn').onclick = function () {
      var uid = $('wkUnitResumeBtn').dataset.uid;
      runAction(function () { return window.api('wk_resume', { scope: 'unit', unit_id: uid }); }, '単位を再開しました');
    };

    root.querySelectorAll('[data-decide]').forEach(function (btn) {
      btn.onclick = function () {
        var dec = btn.dataset.decide, aid = btn.dataset.aid, hash = btn.dataset.hash;
        var comment = ($('wkDecComment') && $('wkDecComment').value || '').trim();
        var lbl = dec === 'approve' ? '承認しました' : (dec === 'revise' ? '修正依頼を送りました' : '却下しました');
        runAction(function () {
          return window.api('wk_decide', { approval_id: aid, decision: dec, hash: hash, comment: comment });
        }, lbl);
      };
    });

    if ($('wkDoneBtn')) $('wkDoneBtn').onclick = function () {
      var b = $('wkDoneBtn');
      runAction(function () { return window.api('wk_done', { approval_id: b.dataset.aid, request_id: b.dataset.rid }); }, '実行済みとして完了しました');
    };
    if ($('wkOwnerConfirmDoneBtn')) $('wkOwnerConfirmDoneBtn').onclick = function () {
      var b = $('wkOwnerConfirmDoneBtn');
      runAction(function () { return window.api('wk_done', { request_id: b.dataset.rid }); }, '確認済みとして完了しました');
    };
    root.querySelectorAll('[data-done-aid]').forEach(function (btn) {
      btn.onclick = function () {
        runAction(function () { return window.api('wk_done', { approval_id: btn.dataset.doneAid, request_id: btn.dataset.doneRid }); }, '実行済みとして完了しました');
      };
    });

    root.querySelectorAll('[data-reopen-rid]').forEach(function (btn) {
      btn.onclick = function () {
        var rid = btn.dataset.reopenRid;
        runAction(function () { return window.api('wk_assign', { request_id: rid, reopen: true, reopen_expired: true }); }, '依頼を再作業へ戻しました');
      };
    });

    // 既存 ルール提案承認（送信前10秒取り消し付き・既存API rule_proposal_decide のみ呼出）
    root.querySelectorAll('[data-rp-id]').forEach(function (btn) {
      btn.onclick = function () {
        var id = btn.dataset.rpId, yes = btn.dataset.rpYes === '1';
        var rule = legacyRules().filter(function (x) { return x.id === id; })[0];
        if (rule) queueRuleDecision(rule, yes);
      };
    });

    root.querySelectorAll('[data-recf]').forEach(function (btn) {
      btn.onclick = function () { state.recFilter = btn.dataset.recf; render(); };
    });

    var copyText = function (url) {
      var txt = ($('wkCopyPreview') && $('wkCopyPreview').textContent) || '';
      var finish = function () {
        setNotice('プロンプトをコピーしました', 'ok');
        render();
        if (url && safeUrl(url)) window.open(url, '_blank', 'noopener,noreferrer');
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(finish, finish);
      } else {
        finish();
      }
    };
    if ($('wkCopyOnly')) $('wkCopyOnly').onclick = function () { copyText(''); };
    if ($('wkCopyGemini')) $('wkCopyGemini').onclick = function () { copyText('https://gemini.google.com/app'); };
    if ($('wkCopyClaude')) $('wkCopyClaude').onclick = function () { copyText('https://claude.ai/new'); };
  }

  function runAction(fn, okMsg, after) {
    if (state.busy) return;
    state.busy = true;
    fn().then(function (res) {
      state.busy = false;
      if (res && res.ok === false) {
        setNotice((res.error) || '処理に失敗しました', 'error');
        render();
        return;
      }
      if (after) after(res);
      setNotice(okMsg, 'ok');
      return loadAll(true);
    }, function (err) {
      state.busy = false;
      if (err && err.auth && window.App) { App.showLogin('ログインの期限が切れました。もう一度ログインしてください。'); return; }
      setNotice((err && err.message) || '処理に失敗しました', 'error');
      render();
    });
  }

  window.WorkLayer = {
    open: function () {
      state.mobileDetailOpen = false;
      setNotice('');
      loadAll(false);
    },
    _computeMachineSummary: computeMachineSummary,
    _setRuleUndoMs: function (ms) { ruleUndoMs = Math.max(0, Number(ms) || 0); }
  };
})();
