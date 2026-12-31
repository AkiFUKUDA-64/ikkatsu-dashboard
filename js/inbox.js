// あなた待ち（v35〜・v77 懸賞承認UI削除、当選通知のみ維持）：
// ・ホームの一覧に AI活用・ルール変更の提案・会議・レポート・教科書読み取り・運用台帳異常・段階1カード・懸賞当選を出し、はい/いいえでさばく山も提供。
// ・懸賞の候補承認・通常投稿承認はチャット承認に戻したため、ホームのあなた待ちには表示しない。
// ・はい/いいえでさばく山：左＝はい、右＝いいえ、上＝あとで（この回の最後へ）
//   レポート承認：はい＝承認（report_approve・コメントなし）／いいえ＝レポート画面へ
//   止まっている通知（監視・同期・献立・集中ガード）：はい＝見た（中身が変わるまで隠す）／いいえ＝その画面へ
//   ルール変更の提案：はい＝ルールのシートに書く／いいえ＝却下（同じ提案は30日出ない）
//   教科書読み取り：はい＝見た／いいえ＝教科書画面へ
// ・中身は外から来た文なので、画面に出すときは必ず esc() を通す。リンクは https のものだけ
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var actions = null;      // dashboard_state の user_actions（dash.js の renderHome から）
  var inbox = null;        // サーバーの inbox
  var inboxErr = '';
  var briefOpen = null;    // 段階1カードパネルの開閉（ユーザー操作後に保持）
  var BC_DONE_LIMIT = 5;
  var BC_WORK_STATE = { received: '受付済み', checked: '確認済み', proposed: '提案済み', confirmed: '確定済み', queued: '実行待ち', running: '実行中', submitted: '照合待ち' };
  var deck = [];           // スワイプの山（先頭が今のカード）
  var pending = [];        // 10秒待ちの送信 {item, label, timer, until, run}
  var inflight = {};
  var UNDO_SEC = 10, SENT_KEY = 'ikkatsu_inbox_sent', SENT_DAYS = 1;
  var TAGS = { report: 'レポート承認', notice: '止まっている通知', rule: 'ルール変更の提案', tb: '教科書読み取り' };
  var YES = { report: '承認する（コメントなし）', notice: '見た', rule: 'シートに書く', tb: '見た' };
  var NO = { report: 'レポート画面へ', notice: '画面で見る', rule: '却下', tb: '教科書画面へ' };

  function e(s) { return esc(s == null ? '' : s); }
  function link(u, text) { return /^https:\/\//.test(u || '') ? '<a href="' + e(u) + '" target="_blank" rel="noopener noreferrer">' + e(text) + '</a>' : ''; }

  // ---------- この端末で送ったもの（1日覚える） ----------
  function sentAll() {
    var o = {};
    try { o = JSON.parse(localStorage.getItem(SENT_KEY) || '{}') || {}; } catch (er) {}
    var lim = Date.now() - SENT_DAYS * 864e5, out = {};
    Object.keys(o).forEach(function (k) { if (o[k] > lim) out[k] = o[k]; });
    return out;
  }
  function sentPut(key) { var o = sentAll(); o[key] = Date.now(); try { localStorage.setItem(SENT_KEY, JSON.stringify(o)); } catch (er) {} }

  // ---------- 読み込み ----------
  function load() {
    api('inbox', {}).then(function (d) {
      inbox = d; inboxErr = (d.errors || []).join(' / ');
      draw();
    }, function (err) {
      if (err.auth) return;
      inboxErr = 'AI活用・提案などを読み込めませんでした: ' + err.message;
      draw();
    });
  }

  function swipeItems() {
    if (!inbox) return [];
    var sent = sentAll(), wait = {};
    pending.forEach(function (p) { wait[p.item.key] = 1; });
    return (inbox.swipe || []).filter(function (x) {
      return x && x.kind !== 'sc' && x.kind !== 'post' && x.kind !== 'sweep' && !sent[x.key] && !inflight[x.key] && !wait[x.key];
    });
  }

  // 止まっている通知のうち「見た」にしたもの（中身が同じ間）は一覧から外す
  function hiddenNotice(a) {
    return !!(inbox && inbox.hidden.some(function (h) { return h.kind === 'notice' && h.project === a.project && h.label === a.label; }));
  }

  function updateLedgerMenuBadge(n) {
    var b = $('menuLedgerBadge');
    if (!b) return;
    b.textContent = n > 0 ? String(n) : '';
    b.classList.toggle('hidden', !(n > 0));
  }

  // ---------- 段階1カード（議題#064 A5・表示のみ） ----------
  function bcFmtHm(iso) {
    var s = String(iso || '');
    var m = s.match(/T(\d{2}:\d{2})/);
    if (m && /\+09:00$/.test(s)) return m[1];
    var ms = Date.parse(s);
    if (isNaN(ms)) return '';
    var d = new Date(ms + 9 * 3600000);
    return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2);
  }

  function bcFmtDt(iso) {
    var ms = Date.parse(String(iso || ''));
    if (isNaN(ms)) return '';
    var d = new Date(ms + 9 * 3600000);
    return (d.getUTCMonth() + 1) + '/' + d.getUTCDate() + ' ' +
      ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2);
  }

  function bcIsExpiredWaiting(c, apCard, nowMs) {
    if (!c || c.group !== 'waiting') return false;
    var expStr = c.approval_expires_at || (apCard && apCard.expires_at) || '';
    var aMs = expStr ? Date.parse(String(expStr)) : NaN;
    var dMs = c.deadline ? Date.parse(String(c.deadline)) : NaN;
    if (!isNaN(aMs) && aMs < nowMs) return true;
    if (!isNaN(dMs) && dMs < nowMs) return true;
    return false;
  }

  function bcWaitCount() {
    var bc = inbox && inbox.briefCards;
    if (!bc || bc.available !== true || !Array.isArray(bc.cards)) return 0;
    return bc.cards.filter(function (c) { return c && c.group === 'waiting'; }).length;
  }

  function bcStatusInfo(c, apCard) {
    if (c.group === 'waiting') {
      if (c.next === 'confirm') return { label: '確定待ち', cls: 'bc-st-wait' };
      if (c.next === 'approve') {
        var hm = bcFmtHm(c.approval_expires_at || (apCard && apCard.expires_at));
        return { label: hm ? '承認待ち（期限 ' + hm + '）' : '承認待ち', cls: 'bc-st-appr' };
      }
      if (c.next === 'send') return { label: '貼り付け待ち', cls: 'bc-st-wait' };
      if (c.next === 'paste_result') return { label: '結果の貼り付け待ち', cls: 'bc-st-wait' };
      if (c.next === 'check_stopped') return { label: '停止中・確認が必要', cls: 'bc-st-stop' };
      return { label: '本人待ち', cls: 'bc-st-wait' };
    }
    if (c.group === 'working') {
      return { label: BC_WORK_STATE[c.state] || ('処理中（' + (c.state || '') + '）'), cls: 'bc-st-work' };
    }
    if (c.state === 'verified') return { label: '合格', cls: 'bc-st-ok' };
    if (c.state === 'reported') return { label: '報告済み', cls: 'bc-st-ok' };
    if (c.state === 'failed') return { label: '失敗', cls: 'bc-st-fail' };
    if (c.state === 'expired') return { label: '期限切れ', cls: 'bc-st-exp' };
    return { label: c.state || '終わり', cls: 'bc-st-done' };
  }

  function bcCardHtml(c, apMap, nowMs) {
    var apCard = apMap[c.brief_id] || null;
    var st = bcStatusInfo(c, apCard);
    var expiredWait = bcIsExpiredWaiting(c, apCard, nowMs);
    var meta = [];
    if (c.window) meta.push('貼り付け先: ' + c.window);
    if (c.tier) meta.push('段階 ' + c.tier);
    if (c.next === 'approve' && apCard && apCard.no_send_no_purchase === true) meta.push('送信・購入なし');
    var dl = bcFmtDt(c.deadline);
    if (dl) meta.push('締切 ' + dl);
    var vf = bcFmtDt(c.verified_at);
    if (vf && c.group === 'done') meta.push('照合 ' + vf);

    var h = '<div class="bc-card bc-g-' + e(c.group || '') + (c.next === 'approve' ? ' bc-approve' : '') + (expiredWait ? ' bc-expired-wait' : '') + '" data-brief="' + e(c.brief_id) + '" data-state="' + e(c.state) + '" data-group="' + e(c.group) + '">' +
      '<div class="bc-top">' +
        '<span class="bc-st ' + e(st.cls) + '">' + e(st.label) + '</span>' +
        (expiredWait ? '<span class="bc-st bc-st-exp">期限切れ（反映待ち）</span>' : '') +
        (c.kind_label ? '<span class="bc-kind">' + e(c.kind_label) + '</span>' : '') +
        (c.tainted === true ? '<span class="bc-tainted">外部Web由来</span>' : '') +
        '<span class="bc-id muted">' + e(c.brief_id) + '</span>' +
      '</div>';
    if (c.one_line_task) h += '<div class="bc-task">' + e(c.one_line_task) + '</div>';
    if (c.next === 'approve') h += '<div class="bc-readonly-note">ここでは承認できません（表示のみ）</div>';
    if (c.state === 'failed' && c.fail_reason) h += '<div class="bc-fail">失敗（' + e(c.fail_reason) + '）</div>';
    if (meta.length) h += '<div class="bc-meta muted">' + e(meta.join(' ・ ')) + '</div>';
    if (c.artifact) h += '<div class="bc-art muted">置き場所: ' + e(c.artifact) + '</div>';
    return h + '</div>';
  }

  function briefPanelHtml() {
    var bc = inbox && inbox.briefCards;
    if (!bc || typeof bc !== 'object') return '';
    if (bc.available !== true) {
      var code = String(bc.code || '');
      var msg, badge, panelCls = 'bc-panel', bannerCls = 'bc-banner bc-err';
      if (code === 'NO_FILE') {
        msg = '段階1カードはまだありません';
        badge = '<span class="bc-cnt">未作成</span>';
        bannerCls = 'bc-banner bc-muted';
      } else if (code === 'EMPTY' || code === 'BAD_JSON') {
        msg = '読み取り中です。少し待って更新してください';
        badge = '<span class="bc-cnt">読み取り中</span>';
        bannerCls = 'bc-banner bc-info';
      } else {
        msg = '段階1カードを表示できません（' + (code || 'UNKNOWN') + '）';
        badge = '<span class="bc-cnt bc-err">表示不可</span>';
        panelCls = 'bc-panel bc-panel-err';
      }
      var isOpenErr = briefOpen !== null ? briefOpen : true;
      return '<details class="' + panelCls + '" id="ibBriefPanel" data-bc-code="' + e(code) + '"' + (isOpenErr ? ' open' : '') + '>' +
        '<summary class="bc-head"><span class="bc-title-wrap"><span>段階1カード</span><span class="bc-ro">表示のみ</span></span><span class="bc-summary">' + badge + '</span></summary>' +
        '<div class="bc-body"><div class="' + bannerCls + '" id="ibBriefMsg">' + e(msg) + '</div></div></details>';
    }

    var cards = Array.isArray(bc.cards) ? bc.cards.filter(Boolean) : [];
    var total = Number(bc.total);
    if (isNaN(total)) total = cards.length + (Number(bc.omitted) || 0);
    if (total === 0) return '';

    var nowMs = Date.now();
    var isStale = bc.stale === true || bc.code === 'STALE';
    var apMap = {};
    (Array.isArray(bc.approvalCards) ? bc.approvalCards : []).forEach(function (a) {
      if (a && a.brief_id) apMap[a.brief_id] = a;
    });

    var appr = [], waitOther = [], working = [], done = [];
    cards.forEach(function (c) {
      if (c.group === 'waiting') {
        if (c.next === 'approve') appr.push(c);
        else waitOther.push(c);
      } else if (c.group === 'working') {
        working.push(c);
      } else {
        done.push(c);
      }
    });

    var waitTotal = appr.length + waitOther.length;
    var doneShown = done.slice(0, BC_DONE_LIMIT);
    var omitted = Math.max(0, Number(bc.omitted) || 0);
    var doneTotal = done.length + omitted;
    var doneRest = (done.length - doneShown.length) + omitted;

    var sumParts = [];
    if (bc.stopAll) sumParts.push('<span class="bc-cnt bc-err">停止中</span>');
    if (isStale) sumParts.push('<span class="bc-cnt bc-warn">古い</span>');
    if (waitTotal) sumParts.push('<span class="bc-cnt">本人待ち ' + waitTotal + '件</span>');
    if (working.length) sumParts.push('<span class="bc-cnt">処理中 ' + working.length + '件</span>');
    if (doneTotal) sumParts.push('<span class="bc-cnt">終わり ' + doneTotal + '件</span>');

    var isOpen = briefOpen !== null ? briefOpen : (waitTotal > 0 || isStale || !!bc.stopAll);
    var h = '<details class="bc-panel" id="ibBriefPanel" data-bc-code="' + e(bc.code || '') + '"' + (isOpen ? ' open' : '') + '>' +
      '<summary class="bc-head"><span class="bc-title-wrap"><span>段階1カード</span><span class="bc-ro">表示のみ</span></span>' +
      '<span class="bc-summary">' + sumParts.join('') + '</span></summary>' +
      '<div class="bc-body">';

    if (bc.stopAll) {
      h += '<div class="bc-banner bc-warn" id="ibBriefStop">機械層が停止中（STOP_ALL）のため、受け手が止まっています。</div>';
    }
    if (isStale) {
      var genMs = Date.parse(String(bc.generatedAt || ''));
      var ageMin = !isNaN(genMs) ? Math.max(0, Math.floor((nowMs - genMs) / 60000)) : null;
      h += '<div class="bc-banner bc-warn" id="ibBriefStale">古い情報です' +
        (ageMin !== null ? '（' + ageMin + '分前の情報です）' : '') + '。自動更新が止まっている可能性があります。</div>';
    }

    if (appr.length) {
      h += '<div class="bc-sec" data-bc-sec="approve"><div class="bc-sub">承認待ち（' + appr.length + '件）</div>' +
        appr.map(function (c) { return bcCardHtml(c, apMap, nowMs); }).join('') + '</div>';
    }
    if (waitOther.length) {
      h += '<div class="bc-sec" data-bc-sec="waiting"><div class="bc-sub">そのほかの本人待ち（' + waitOther.length + '件）</div>' +
        waitOther.map(function (c) { return bcCardHtml(c, apMap, nowMs); }).join('') + '</div>';
    }
    if (working.length) {
      h += '<div class="bc-sec" data-bc-sec="working"><div class="bc-sub">処理中（' + working.length + '件）</div>' +
        working.map(function (c) { return bcCardHtml(c, apMap, nowMs); }).join('') + '</div>';
    }
    if (doneTotal) {
      h += '<div class="bc-sec" data-bc-sec="done"><div class="bc-sub">終わり（' + doneTotal + '件）</div>' +
        doneShown.map(function (c) { return bcCardHtml(c, apMap, nowMs); }).join('') +
        (doneRest > 0 ? '<div class="bc-more muted">ほか ' + doneRest + '件</div>' : '') + '</div>';
    }

    var genDt = bcFmtDt(bc.generatedAt);
    h += '<div class="bc-foot muted">' +
      (genDt ? '更新: ' + e(genDt) : '更新時刻不明') +
      (bc.seq != null ? '（#' + e(bc.seq) + '・計 ' + e(total) + '件）' : '（計 ' + e(total) + '件）') +
      '・表示のみ</div></div></details>';
    return h;
  }


  // ---------- ホームの一覧 ----------
  function setActions(items) { actions = items || []; draw(); }

  function draw() {
    if (!actions) return;
    var body = $('waitBody'), cnt = $('waitCount');
    var rows = [], usedActions = {}, sent = sentAll();
    var addActionIf = function (fn) {
      actions.forEach(function (a, i) {
        if (usedActions[i] || hiddenNotice(a)) return;
        if (a && a.project === 'sweep') return;   // 懸賞承認はチャット承認へ移行済み
        if (fn(a)) { usedActions[i] = true; rows.push({ kind: 'action', a: a, i: i, label: a.label }); }
      });
    };
    var hasMeetingAction = function (num) {
      return actions.some(function (a) {
        return a.project === 'meeting' && (String(a.label).indexOf('#' + num) >= 0 || /会議の判断待ち/.test(a.label));
      });
    };
    var hasReportAction = function (rpt) {
      return actions.some(function (a) { return a.project === 'report' && String(a.label).indexOf(rpt) >= 0; });
    };

    // 1. 承認・判断待ち（会議・レポート・ルール提案・懸賞当選）
    addActionIf(function (a) { return a.project === 'meeting'; });
    if (inbox) {
      (inbox.meetings || []).forEach(function (m) {
        if (!hasMeetingAction(m.num)) rows.push({ kind: 'meeting', num: m.num, label: '会議 #' + m.num + (m.title ? ' ' + m.title : '') + ' の判断' });
      });
    }
    addActionIf(function (a) { return a.project === 'report'; });
    if (inbox) {
      (inbox.reportActions || []).forEach(function (ra) {
        if (ra.kind === 'approve' && sent['report:' + ra.rpt]) return;
        if (!hasReportAction(ra.rpt)) rows.push({ kind: 'report', rpt: ra.rpt, label: ra.label });
      });
      inbox.rules.forEach(function (r) {
        if (sent[r.key]) return;
        rows.push({ kind: 'rule', key: r.key, label: 'ルール変更の提案：' + r.tabName + (r.row ? ' ' + r.row + '行目' : ' に行を足す') + '（' + (r.source || '提案元不明') + '）' });
      });
      (inbox.sweepWon || []).forEach(function (w) { rows.push({ kind: 'won', label: '懸賞に当選：' + w.name + (w.prize ? '（' + w.prize + '）' : '') }); });
    }

    // 2. 失敗・異常・要対応（教科書差し込み/読み取り失敗・運用台帳異常［異常時のみ］・止まっている通知）
    if (inbox) {
      (inbox.tbIssues || []).forEach(function (tb) {
        rows.push({ kind: 'tb', key: tb.key, jobId: tb.jobId, subject: tb.subject, label: tb.label, warn: true });
      });
      var opsAb = inbox.opsAnomalies || [];
      updateLedgerMenuBadge(opsAb.length);
      if (opsAb.length === 1) {
        rows.push({ kind: 'ops', label: '運用台帳の異常：' + opsAb[0].name + (opsAb[0].reason ? '（' + opsAb[0].reason + '）' : ''), warn: true });
      } else if (opsAb.length > 1) {
        rows.push({ kind: 'ops', label: '運用台帳の異常 ' + opsAb.length + '件（' + opsAb.slice(0, 2).map(function (x) { return x.name; }).join('・') + (opsAb.length > 2 ? ' ほか' : '') + '）', warn: true });
      }
    }
    addActionIf(function (a) { return ['focus', 'lms', 'infra', 'meal'].indexOf(a.project) >= 0; });

    // 3. AI活用（判定待ち・導入済みかも）
    if (inbox) {
      if (inbox.aiJudge) rows.push({ kind: 'ai', tab: 'judge', label: 'AI活用 判定待ち ' + inbox.aiJudge + '件' });
      if (inbox.aiMaybe) rows.push({ kind: 'ai', tab: 'maybe', label: 'AI活用 導入済みかも ' + inbox.aiMaybe + '件' });
    }

    // 4. その他の user_actions（project === 'sweep' は addActionIf で除外済み）
    addActionIf(function () { return true; });

    var briefWait = bcWaitCount();
    var totalWait = rows.length + briefWait;
    cnt.textContent = totalWait + '件';
    cnt.classList.toggle('zero', totalWait === 0);
    var sw = swipeItems().length;
    var html = sw ? '<button type="button" id="ibOpen" class="btn ib-open">はい/いいえでさばく（' + sw + '件）</button>' : '';
    if (!rows.length && !briefWait) html += '<div class="muted">いまあなた待ちのものはありません</div>';
    else if (rows.length) html += '<ul class="wait-list">' + rows.map(function (r, k) {
      var go = true;
      if (r.kind === 'action') go = !!(window.Jump && Jump.canGo(r.a));
      else if (r.kind === 'meeting') go = !!(window.Jump && Jump.canGo({ project: 'meeting', label: r.label }));
      else if (r.kind === 'report') go = !!(window.Jump && Jump.canGo({ project: 'report', rpt: r.rpt, label: r.label }));
      else if (r.kind === 'ops') go = !!(window.Jump && Jump.canGo({ project: 'ops_ledger', label: r.label }));
      var cls = 'wait-go' + (r.warn ? ' wait-warn' : '');
      var mainBtn = go ? '<button type="button" class="' + cls + '" data-k="' + k + '">' + e(r.label) + '<span class="chev">›</span></button>' : e(r.label);
      if (r.kind === 'tb' && r.key) {
        return '<li><div class="wait-row">' + mainBtn + '<button type="button" class="wait-dismiss" data-dismiss="' + k + '" aria-label="既読にして消す">既読</button></div></li>';
      }
      return '<li>' + mainBtn + '</li>';
    }).join('') + '</ul>';
    html += briefPanelHtml();
    var hid = inbox ? inbox.hidden : [];
    if (hid.length) {
      html += '<details class="ib-hidden"><summary>見た・見送りにしたもの（' + hid.length + '件）</summary>' + hid.map(function (h) {
        return '<div class="ib-hrow"><span>' + e(h.mark === 'seen' ? '見た' : '見送り') + '：' + e(h.label) + '</span>' +
          '<button type="button" class="linkbtn" data-unmark="' + e(h.key) + '">戻す</button></div>';
      }).join('') + '</details>';
    }
    if (inboxErr) html += '<div class="error ib-err">' + e(inboxErr) + '</div>';
    body.className = ''; body.innerHTML = html;
    if ($('ibOpen')) $('ibOpen').onclick = function () { openDeck(); };
    body.querySelectorAll('.wait-go').forEach(function (b) {
      b.onclick = function () {
        var r = rows[+b.dataset.k];
        if (r.kind === 'action') Jump.go(r.a);
        else if (r.kind === 'meeting' && window.Jump) Jump.go({ project: 'meeting', label: r.label });
        else if (r.kind === 'report' && window.Jump) Jump.go({ project: 'report', rpt: r.rpt, label: r.label });
        else if (r.kind === 'ai') openAi(r.tab);
        else if (r.kind === 'rule') openDeck(r.key);
        else if (r.kind === 'won' && window.Jump) Jump.go({ project: 'sweep_won', label: r.label });
        else if (r.kind === 'tb' && window.Jump) Jump.go({ project: 'textbook', jobId: r.jobId, subject: r.subject, label: r.label });
        else if (r.kind === 'ops' && window.Jump) Jump.go({ project: 'ops_ledger', label: r.label });
      };
    });
    body.querySelectorAll('[data-dismiss]').forEach(function (b) {
      b.onclick = function () {
        var r = rows[+b.dataset.dismiss];
        if (!r || !r.key || inflight[r.key]) return;
        b.disabled = true;
        dismissRow(r, b);
      };
    });
    body.querySelectorAll('[data-unmark]').forEach(function (b) {
      b.onclick = function () {
        b.disabled = true;
        api('inbox_unmark', { key: b.dataset.unmark }).then(function (r) {
          if (!r.ok) throw new Error(r.error);
          load();
        }).catch(function (err) { b.disabled = false; note('戻せませんでした: ' + err.message, 'error'); });
      };
    });
    var bp = body.querySelector('#ibBriefPanel');
    if (bp) bp.addEventListener('toggle', function () { briefOpen = bp.open; });
  }

  function openAi(tab) {
    var b = document.querySelector('#menu button[data-page="AI活用"][data-tab="' + tab + '"]');
    if (b) b.click();
  }

  // ---------- スワイプの山 ----------
  function openDeck(firstKey) {
    deck = swipeItems().slice();
    if (firstKey) {
      var i = deck.map(function (x) { return x.key; }).indexOf(firstKey);
      if (i > 0) deck.unshift(deck.splice(i, 1)[0]);
    }
    $('ibDeck').classList.remove('hidden');
    document.body.classList.add('noscroll');
    note('');
    renderDeck();
  }
  function closeDeck() {
    $('ibDeck').classList.add('hidden');
    document.body.classList.remove('noscroll');
    draw();
  }
  function isOpen() { return !$('ibDeck').classList.contains('hidden'); }

  function note(text, cls) { var m = $('ibMsg'); m.className = 'ib-msg ' + (cls || 'muted'); m.textContent = text || ''; m.classList.toggle('hidden', !text); }

  function cardBody(x) {
    var h = '<div class="ait-top"><span class="ib-tag ib-' + e(x.kind) + '">' + e(TAGS[x.kind]) + '</span></div>';
    if (x.kind === 'report') {
      h += '<h3>' + e(x.title) + '</h3>' + (x.theme ? '<p class="ib-p">' + e(x.theme) + '</p>' : '') +
        '<div class="muted ib-p">いまの状態：' + e(x.state) + '</div><div class="ait-links">' + link(x.url, 'レポートを開く') + '</div>';
    } else if (x.kind === 'notice') {
      h += '<h3>' + e(x.label) + '</h3><div class="muted ib-p">「見た」にすると、中身が変わるまで出ません（あとで戻せます）</div>';
    } else if (x.kind === 'tb') {
      h += '<h3>' + e(x.label) + '</h3>' +
        (x.detail ? '<div class="ib-post">' + e(x.detail) + '</div>' : '') +
        '<div class="muted ib-p">「見た」にすると、状態が変わるまで出ません（あとで戻せます）。直すときは「教科書画面へ」</div>';
    } else if (x.kind === 'rule') {
      h += '<h3>' + e(x.tabName) + (x.row ? '　' + e(x.row) + '行目を変える' : '　に行を足す') + '</h3>';
      var n = Math.max(x.before.length, x.after.length), cols = '';
      for (var j = 0; j < n; j++) {
        var b = x.before[j] == null ? '' : x.before[j], a = x.after[j] == null ? '' : x.after[j], ch = String(b) !== String(a);
        if (!x.row && !a) continue;
        cols += '<tr class="' + (ch ? 'ch' : '') + '"><th>' + String.fromCharCode(65 + j) + '</th>' +
          (x.row ? '<td>' + e(b) + '</td><td>' + (ch ? '→ ' : '') + e(a) + '</td>' : '<td>' + e(a) + '</td>') + '</tr>';
      }
      h += '<table class="ib-rule"><tr><th>列</th>' + (x.row ? '<th>いま（提案時点）</th><th>変えたあと</th>' : '<th>足す行</th>') + '</tr>' + cols + '</table>' +
        '<div class="ib-p"><b>理由</b>　' + e(x.reason) + '</div>' +
        '<div class="muted ib-p">提案元：' + e(x.source) + (x.count > 1 ? '（同じ提案 ' + e(x.count) + '回）' : '') + '　' + e((x.at || '').replace('T', ' ').slice(0, 16)) + '</div>';
    }
    return h;
  }

  function renderDeck() {
    var x = deck[0], box = $('ibStack');
    $('ibLeft').textContent = deck.length ? '残り ' + deck.length + '件' : '';
    if (!x) {
      box.innerHTML = '<div class="ait-empty"><b>さばくものはありません</b><div class="muted">' + (pending.length ? '送信待ちの取り消しは下のバーからできます' : '') + '</div></div>';
      $('ibYes').disabled = $('ibNo').disabled = $('ibLater').disabled = true;
      $('ibYesL').textContent = 'はい'; $('ibNoL').textContent = 'いいえ';
      return;
    }
    $('ibYes').disabled = $('ibNo').disabled = false;
    $('ibLater').disabled = deck.length < 2;
    $('ibYesL').textContent = YES[x.kind]; $('ibNoL').textContent = NO[x.kind];
    box.innerHTML = '<div class="ait-card ib-card" id="ibCard" tabindex="0"><div class="ait-face">' + cardBody(x) +
      '<div class="ait-hint muted">左＝はい（' + e(YES[x.kind]) + '）　右＝いいえ（' + e(NO[x.kind]) + '）　上＝あとで</div></div>' +
      '<div class="ait-stamp" id="ibStamp"></div></div>';
    bindDrag($('ibCard'));
  }

  function bindDrag(el) {
    var sx = 0, sy = 0, dx = 0, dy = 0, down = false;
    var stamp = $('ibStamp'), LBL = { yes: 'はい', no: 'いいえ', later: 'あとで' }, CLS = { yes: 'adopt', no: 'reject', later: 'hold' };
    function dir() {
      if (Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'yes' : 'no';
      if (dy < -90 && Math.abs(dy) > Math.abs(dx) && deck.length > 1) return 'later';
      return '';
    }
    el.addEventListener('pointerdown', function (ev) {
      if (ev.target.closest('a')) return;
      down = true; sx = ev.clientX; sy = ev.clientY; dx = dy = 0;
      el.setPointerCapture(ev.pointerId); el.classList.add('drag');
    });
    el.addEventListener('pointermove', function (ev) {
      if (!down) return;
      dx = ev.clientX - sx; dy = Math.min(ev.clientY - sy, 40);
      el.style.transform = 'translate(' + dx + 'px,' + dy + 'px) rotate(' + (dx / 20) + 'deg)';
      var d = dir(); stamp.textContent = d ? LBL[d] : ''; stamp.className = 'ait-stamp ' + (CLS[d] || '');
    });
    function end() {
      if (!down) return;
      down = false; el.classList.remove('drag');
      var d = dir();
      if (d) {
        el.style.transform = 'translate(' + (d === 'yes' ? -600 : d === 'no' ? 600 : 0) + 'px,' + (d === 'later' ? -600 : dy) + 'px)';
        el.style.opacity = '0';
        setTimeout(function () { act(d); }, 160);
      } else { el.style.transform = ''; stamp.textContent = ''; stamp.className = 'ait-stamp'; }
    }
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', function () { dx = dy = 0; end(); });
  }

  function act(d) {
    var x = deck[0];
    if (!x) return;
    if (d === 'later') { if (deck.length > 1) deck.push(deck.shift()); renderDeck(); return; }
    if (d === 'yes') {
      deck.shift();
      if (x.kind === 'notice' || x.kind === 'tb') record(x, 'seen');
      else if (x.kind === 'report') later(x, x.rpt + ' を承認します', function () { return api('report_approve', { rpt: x.rpt, comment: '' }); }, '承認しました');
      else if (x.kind === 'rule') later(x, x.tabName + ' に提案を書きます', function () { return api('rule_proposal_decide', { id: x.id, yes: true }); }, 'ルールのシートに書きました');
      renderDeck();
      return;
    }
    // いいえ
    if (x.kind === 'rule') { deck.shift(); later(x, x.tabName + ' の提案を却下します', function () { return api('rule_proposal_decide', { id: x.id, yes: false }); }, '却下しました（同じ提案は30日出ません）'); renderDeck(); return; }
    // レポート・通知・教科書のいいえ：その画面へ（記録しない）
    closeDeck();
    if (x.kind === 'report') Jump.go({ project: 'report', rpt: x.rpt, label: x.title });
    else if (x.kind === 'tb') Jump.go({ project: 'textbook', jobId: x.jobId, subject: x.subject, label: x.label });
    else Jump.go({ project: x.project, label: x.label });
  }

  /** ホーム一覧から直接「既読」にする（見た・見送りにしたものから戻せる） */
  function dismissRow(r, btn) {
    inflight[r.key] = true;
    api('inbox_mark', { key: r.key, mark: 'seen', label: r.label }).then(function (res) {
      delete inflight[r.key];
      if (!res || !res.ok) throw new Error((res && res.error) || '記録できませんでした');
      if (inbox) {
        inbox.swipe = (inbox.swipe || []).filter(function (y) { return y.key !== r.key; });
        if (r.kind === 'tb' && inbox.tbIssues) inbox.tbIssues = inbox.tbIssues.filter(function (y) { return y.key !== r.key; });
        inbox.hidden = inbox.hidden || [];
        if (!inbox.hidden.some(function (h) { return h.key === r.key; })) {
          inbox.hidden.push({ key: r.key, kind: r.kind, label: r.label, mark: 'seen', at: '', project: 'textbook' });
        }
      }
      if (window.App && App.note) App.note('既読にしました（下の「見た・見送りにしたもの」から戻せます）');
      draw();
    }).catch(function (err) {
      delete inflight[r.key];
      if (btn) btn.disabled = false;
      if (err && err.auth) return;
      inboxErr = '既読にできませんでした: ' + err.message;
      draw();
    });
  }

  /** 見た・見送り：すぐ記録（あとで戻せる） */
  function record(x, mark) {
    inflight[x.key] = true;
    api('inbox_mark', { key: x.key, mark: mark, label: x.title || x.label }).then(function (r) {
      delete inflight[x.key];
      if (!r.ok) throw new Error(r.error);
      if (inbox) {
        inbox.swipe = inbox.swipe.filter(function (y) { return y.key !== x.key; });
        if (x.kind === 'tb' && inbox.tbIssues) inbox.tbIssues = inbox.tbIssues.filter(function (y) { return y.key !== x.key; });
        inbox.hidden.push({ key: x.key, kind: x.kind, label: x.title || x.label, mark: mark, at: '', project: x.project || '' });
      }
      note((mark === 'seen' ? '見たにしました' : '見送りにしました') + '：' + (x.title || x.label) + '（一覧の下から戻せます）', 'ok');
      if (!isOpen()) draw();
    }).catch(function (err) {
      delete inflight[x.key];
      deck.unshift(x); renderDeck();
      note('記録できませんでした: ' + err.message, 'error');
    });
  }

  /** 実際に動くもの：10秒「取り消す」を出してから送る */
  function later(x, label, run, done) {
    var p = { item: x, label: label, until: Date.now() + UNDO_SEC * 1000 };
    p.timer = setTimeout(function () { fire(p, run, done); }, UNDO_SEC * 1000);
    pending.push(p);
    drawPending();
  }
  function fire(p, run, done) {
    pending = pending.filter(function (q) { return q !== p; });
    drawPending();
    var x = p.item;
    if (inflight[x.key] || sentAll()[x.key]) return;   // 二重に送らない
    inflight[x.key] = true;
    run().then(function (r) {
      delete inflight[x.key];
      if (x.kind === 'report' && r && (r.ok || r.stale) && window.ReportFresh) window.ReportFresh(x.rpt);   // レポート画面の札とボタンも読み直す
      if (!r || !r.ok) {
        if (r && (r.stale || r.done || r.gone || r.alreadyDecided)) { sentPut(x.key); load(); }   // 古い提案・もう決まった：山に戻さない
        throw new Error((r && r.error) || '送れませんでした');
      }
      sentPut(x.key);
      note(done + '：' + (x.title || x.label), 'ok');
      load();
    }).catch(function (err) {
      delete inflight[x.key];
      if (!sentAll()[x.key] && isOpen()) { deck.unshift(x); renderDeck(); }
      note('「' + (x.title || x.label) + '」：' + err.message, 'error');
      if (!isOpen()) draw();
    });
  }
  function undoLast() {
    var p = pending.pop();
    if (!p) return;
    clearTimeout(p.timer);
    if (!isOpen()) openDeck();
    deck = deck.filter(function (y) { return y.key !== p.item.key; });
    deck.unshift(p.item);
    note('取り消しました：' + (p.item.title || p.item.label), 'ok');
    renderDeck(); drawPending();
  }
  var tick = null;
  function drawPending() {
    var bar = $('ibUndo');
    clearInterval(tick);
    if (!pending.length) { bar.classList.add('hidden'); return; }
    var paint = function () {
      var p = pending[pending.length - 1];
      if (!p) return;
      var left = Math.max(0, Math.ceil((p.until - Date.now()) / 1000));
      bar.innerHTML = '<span>' + e(p.label) + '…' + left + '秒' + (pending.length > 1 ? '（ほか' + (pending.length - 1) + '件）' : '') + '</span>' +
        '<button type="button" class="btn small" id="ibUndoBtn">取り消す</button>';
      $('ibUndoBtn').onclick = undoLast;
    };
    bar.classList.remove('hidden');
    paint();
    tick = setInterval(paint, 500);
  }
  // 送信待ちのまま画面を閉じようとしたら知らせる（送られずに終わるため）
  window.addEventListener('beforeunload', function (ev) { if (pending.length) { ev.preventDefault(); ev.returnValue = ''; } });

  document.addEventListener('keydown', function (ev) {
    if (!isOpen() || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (!$('confirmBox').classList.contains('hidden')) return;
    var k = ev.key;
    if (k === 'Escape') { ev.preventDefault(); closeDeck(); }
    else if (k === 'ArrowLeft') { ev.preventDefault(); act('yes'); }
    else if (k === 'ArrowRight') { ev.preventDefault(); act('no'); }
    else if (k === 'ArrowUp') { ev.preventDefault(); act('later'); }
    else if (k === 'z' || k === 'Z') { ev.preventDefault(); undoLast(); }
  });

  document.addEventListener('DOMContentLoaded', function () {
    $('ibClose').onclick = closeDeck;
    $('ibYes').onclick = function () { act('yes'); };
    $('ibNo').onclick = function () { act('no'); };
    $('ibLater').onclick = function () { act('later'); };
  });

  window.Inbox = { load: load, setActions: setActions };
})();
