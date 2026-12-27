// あなた待ち（v35〜・v74 懸賞の回ごと/項目ごと承認パネル追加）：
// ・ホームの一覧に AI活用・ルール変更の提案・懸賞の承認待ち（朝昼夜の回ごと／項目ごと）を出し、はい/いいえでさばく山も提供。
// ・懸賞候補（Muse提出）と通常投稿案は、ホームの「あなた待ち」内でそのまま回ごと一括／選択まとめて／項目ごとに承認・却下できる。
//   承認すると「承認済み・実行待ち」になり Discord「懸賞」へ通知（自動実行は始まらず、本人が Muse アプリで一言送ると実行開始）。
// ・はい/いいえでさばく山：左＝はい、右＝いいえ、上＝あとで（この回の最後へ）
//   懸賞の応募候補（Muse提出 sc）：はい＝承認（実行待ちへ）／いいえ＝却下
//   投稿予定（post）：はい＝この文で承認（実行待ちへ）／いいえ＝却下
//   レポート承認：はい＝承認（report_approve・コメントなし）／いいえ＝レポート画面へ
//   止まっている通知（監視・同期・献立・集中ガード）：はい＝見た（中身が変わるまで隠す）／いいえ＝その画面へ
//   ルール変更の提案：はい＝ルールのシートに書く／いいえ＝却下（同じ提案は30日出ない）
// ・中身は外から来た文なので、画面に出すときは必ず esc() を通す。リンクは https のものだけ
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var actions = null;      // dashboard_state の user_actions（dash.js の renderHome から）
  var inbox = null;        // サーバーの inbox
  var inboxErr = '';
  var sweepMsg = null;     // {cls, text}：懸賞承認パネルの結果メッセージ（再描画しても残す）
  var postEdits = {};      // postId → 編集中の文面
  var sweepSel = {};       // batchId → { c:<id>: true, p:<id>: true }
  var sweepBusy = false;
  var briefOpen = null;    // 段階1カードパネルの開閉（ユーザー操作後に保持）
  var BC_DONE_LIMIT = 5;
  var BC_WORK_STATE = { received: '受付済み', checked: '確認済み', proposed: '提案済み', confirmed: '確定済み', queued: '実行待ち', running: '実行中', submitted: '照合待ち' };
  var deck = [];           // スワイプの山（先頭が今のカード）
  var pending = [];        // 10秒待ちの送信 {item, label, timer, until, run}
  var inflight = {};
  var UNDO_SEC = 10, SENT_KEY = 'ikkatsu_inbox_sent', SENT_DAYS = 1, POST_MAX = 280;
  var TAGS = { sc: '懸賞候補', report: 'レポート承認', notice: '止まっている通知', rule: 'ルール変更の提案', post: '懸賞Xの投稿予定', tb: '教科書読み取り' };
  var YES = { sc: '承認（実行待ちへ）', report: '承認する（コメントなし）', notice: '見た', rule: 'シートに書く', post: 'この文で承認', tb: '見た' };
  var NO = { sc: '却下', report: 'レポート画面へ', notice: '画面で見る', rule: '却下', post: '却下', tb: '教科書画面へ' };
  var POST_KIND = { normal: '通常投稿', campaign_quote: 'キャンペーン（引用）', campaign_reply: 'キャンペーン（返信）' };

  function e(s) { return esc(s == null ? '' : s); }
  function link(u, text) { return /^https:\/\//.test(u || '') ? '<a href="' + e(u) + '" target="_blank" rel="noopener noreferrer">' + e(text) + '</a>' : ''; }
  function postWeight(text) {
    if (window.SweepPosts && SweepPosts.weight) return SweepPosts.weight(text);
    var s = String(text || ''); if (s.normalize) s = s.normalize('NFC');
    var n = 0; s = s.replace(/https?:\/\/[^\s　]+/g, function () { n += 23; return ''; });
    for (var i = 0; i < s.length; i++) {
      var c = s.codePointAt(i); if (c > 0xffff) i++;
      n += (c <= 0x10ff || (c >= 0x2000 && c <= 0x200d) || (c >= 0x2010 && c <= 0x201f) || (c >= 0x2032 && c <= 0x2037)) ? 1 : 2;
    }
    return n;
  }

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
    return inbox.swipe.filter(function (x) { return !sent[x.key] && !inflight[x.key] && !wait[x.key]; });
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

  // ---------- 懸賞の回ごと・項目ごと承認パネル ----------
  function selMap(batchId) { return sweepSel[batchId] || (sweepSel[batchId] = {}); }
  function batchSelCounts(b) {
    var m = selMap(b.batchId), cids = [], pids = [];
    (b.candidates || []).forEach(function (c) { if (m['c:' + c.id]) cids.push(c.id); });
    (b.posts || []).forEach(function (p) { if (m['p:' + p.id]) pids.push(p.id); });
    return { cids: cids, pids: pids, total: cids.length + pids.length };
  }

  function sweepPanelHtml() {
    if (!inbox) return '';
    var sent = sentAll();
    var batches = (inbox.sweepBatches || []).map(function (b) {
      return {
        batchId: b.batchId, date: b.date, slot: b.slot, slotLabel: b.slotLabel, label: b.label,
        candidates: (b.candidates || []).filter(function (c) { return !sent['sc:' + c.id] && !inflight['sc:' + c.id]; }),
        posts: (b.posts || []).filter(function (p) { return !sent['post:' + p.id] && !inflight['post:' + p.id]; })
      };
    }).filter(function (b) { return b.candidates.length > 0 || b.posts.length > 0; });
    var ready = inbox.sweepReady || { candidates: 0, posts: 0, total: 0 };
    var meta = inbox.sweepPostMeta || null;
    var hasStop = !!(meta && (meta.machineStopped || meta.queuedCount > 0));
    if (!batches.length && !ready.total && !hasStop && !sweepMsg) return '';

    var h = '<div class="swb-wrap" id="ibSweepPanel">';
    if (meta && meta.machineStopped) {
      h += '<div class="sp-banner">機械層が自動停止中（APPROVAL_STOP）のため保留モードです。ここから承認・却下でき、再開後に自動同期されます。</div>';
    } else if (meta && meta.queuedCount > 0) {
      h += '<div class="sp-banner info">機械層への同期待ち（保留）が ' + e(meta.queuedCount) + '件あります（承認・実行待ちは通常どおり使えます）。</div>';
    }
    if (ready.total > 0) {
      h += '<div class="swb-ready" id="ibSweepReadyBar"><div><b>承認済み・実行待ち：</b>応募候補 ' + e(ready.candidates) + '件・投稿案 ' + e(ready.posts) + '件</div>' +
        '<div class="muted">Museアプリを開いて懸賞チャットで一言送ると実行を開始できます</div></div>';
    }
    if (sweepMsg) {
      h += '<div id="ibSweepMsg" class="swb-msg ' + e(sweepMsg.cls) + '" role="status">' + e(sweepMsg.text) + '</div>';
    } else {
      h += '<div id="ibSweepMsg" class="swb-msg hidden" role="status"></div>';
    }
    if (batches.length) {
      var quota = meta ? '（今日の投稿枠 ' + meta.todaySubmitted + '/' + meta.dailyLimit + '件・残り ' + meta.remaining + '件' + (meta.todayRejected ? '・却下戻し ' + meta.todayRejected + '件' : '') + '）' : '';
      h += '<div class="swb-title">懸賞の承認（回ごと・項目ごと）<span class="muted swb-quota">' + e(quota) + '</span></div>';
      h += batches.map(function (b) {
        var m = selMap(b.batchId);
        var sc = batchSelCounts(b);
        var approvableCands = b.candidates.filter(function (c) { return c.kind !== 'ex'; });
        var canBatchApprove = approvableCands.length + b.posts.length > 0;
        var summaryBadges = [];
        if (b.candidates.length) summaryBadges.push('候補 ' + b.candidates.length + '件');
        if (b.posts.length) summaryBadges.push('投稿 ' + b.posts.length + '件');
        var bh = '<details class="swb-batch" data-batch="' + e(b.batchId) + '" open>' +
          '<summary class="swb-head"><span class="swb-bname">' + e(b.label) + '</span><span class="swb-bcnt">' + e(summaryBadges.join('・')) + '</span></summary>' +
          '<div class="swb-body">';
        bh += '<div class="swb-batch-act">' +
          '<button type="button" class="btn small" data-swb-batch="approve" data-batch="' + e(b.batchId) + '"' + (sweepBusy || !canBatchApprove ? ' disabled' : '') + '>この回をすべて承認</button>' +
          '<button type="button" class="btn secondary small" data-swb-batch="reject" data-batch="' + e(b.batchId) + '"' + (sweepBusy ? ' disabled' : '') + '>この回をすべて却下</button>' +
          '</div>';
        if (b.candidates.length + b.posts.length > 1) {
          bh += '<div class="swb-selbar">' +
            '<button type="button" class="linkbtn" data-swb-all="' + e(b.batchId) + '">' + (sc.total ? '選択を解除' : '全部チェック') + '</button>' +
            (sc.total ? '<button type="button" class="btn small" data-swb-sel="approve" data-batch="' + e(b.batchId) + '"' + (sweepBusy ? ' disabled' : '') + '>選択 ' + sc.total + '件を承認</button>' +
              '<button type="button" class="btn secondary small" data-swb-sel="reject" data-batch="' + e(b.batchId) + '"' + (sweepBusy ? ' disabled' : '') + '>選択を却下</button>' : '<span class="muted">チェックしてまとめて承認・却下もできます</span>') +
            '</div>';
        }
        if (b.posts.length) {
          bh += '<div class="swb-sub">投稿案（' + b.posts.length + '件）</div>';
          bh += b.posts.map(function (p) {
            var txt = postEdits[p.id] != null ? postEdits[p.id] : p.postText;
            var w = postWeight(txt), over = w > POST_MAX || !txt.trim();
            return '<div class="swb-item swb-post" data-post="' + e(p.id) + '">' +
              '<div class="swb-itop">' +
                '<label class="swb-chk"><input type="checkbox" data-swb-chk="p" data-batch="' + e(b.batchId) + '" data-id="' + e(p.id) + '"' + (m['p:' + p.id] ? ' checked' : '') + '></label>' +
                '<span class="sp-kind">' + e(POST_KIND[p.kind] || p.kind) + '</span>' +
                (p.queued ? '<span class="sp-queued">保留</span>' : '') +
                (p.campaign ? '<span class="sp-camp">' + e(p.campaign) + '</span>' : '') +
                (p.deadline ? '<span class="muted">締切 ' + e(p.deadline) + '</span>' : '') +
              '</div>' +
              '<textarea class="swb-ta" data-swb-ta="' + e(p.id) + '"' + (sweepBusy ? ' disabled' : '') + '>' + e(txt) + '</textarea>' +
              '<div class="swb-pfoot">' +
                '<span class="sp-count' + (w > POST_MAX ? ' over' : '') + '" id="swbw_' + e(p.id) + '">' + w + ' / ' + POST_MAX + (txt !== p.postText ? '・編集中' : '') + '</span>' +
                '<div class="swb-ibtns">' +
                  '<button type="button" class="btn small" data-swb-post="approve" data-id="' + e(p.id) + '"' + (sweepBusy || over ? ' disabled' : '') + '>承認</button>' +
                  '<button type="button" class="btn secondary small" data-swb-post="reject" data-id="' + e(p.id) + '"' + (sweepBusy ? ' disabled' : '') + '>却下</button>' +
                '</div>' +
              '</div></div>';
          }).join('');
        }
        if (b.candidates.length) {
          bh += '<div class="swb-sub">応募候補（' + b.candidates.length + '件）</div>';
          bh += b.candidates.map(function (c) {
            var isEx = c.kind === 'ex';
            var metaParts = [];
            if (c.prize) metaParts.push('賞品: ' + c.prize);
            if (c.deadline) metaParts.push('締切: ' + c.deadline);
            if (c.action) metaParts.push(c.action);
            return '<div class="swb-item swb-cand ' + e(c.kind) + '" data-cand="' + e(c.id) + '">' +
              '<div class="swb-crow">' +
                '<label class="swb-chk"><input type="checkbox" data-swb-chk="c" data-batch="' + e(b.batchId) + '" data-id="' + e(c.id) + '"' + (m['c:' + c.id] ? ' checked' : '') + (isEx ? ' disabled' : '') + '></label>' +
                '<div class="swb-cbody">' +
                  '<div class="swb-ctop">' +
                    (c.url ? '<a class="swb-cname" href="' + e(c.url) + '" target="_blank" rel="noopener noreferrer">' + e(c.name) + '</a>' : '<span class="swb-cname">' + e(c.name) + '</span>') +
                    '<span class="badge ' + e(c.kind) + '">' + e(c.verdict || 'OK') + '</span>' +
                  '</div>' +
                  (metaParts.length ? '<div class="swb-cmeta muted">' + e(metaParts.join(' ・ ')) + '</div>' : '') +
                  (c.note ? '<div class="swb-cnote">' + e(c.note) + '</div>' : '') +
                '</div>' +
              '</div>' +
              '<div class="swb-ibtns">' +
                '<button type="button" class="btn small" data-swb-cand="approve" data-id="' + e(c.id) + '"' + (sweepBusy || isEx ? ' disabled' : '') + '>承認</button>' +
                '<button type="button" class="btn secondary small" data-swb-cand="reject" data-id="' + e(c.id) + '"' + (sweepBusy ? ' disabled' : '') + '>却下</button>' +
              '</div></div>';
          }).join('');
        }
        return bh + '</div></details>';
      }).join('');
    }
    return h + '</div>';
  }

  function bindSweepPanel(body) {
    var panel = body.querySelector('#ibSweepPanel');
    if (!panel || !inbox) return;
    var findBatch = function (bid) { return (inbox.sweepBatches || []).filter(function (x) { return x.batchId === bid; })[0]; };
    var collectEdits = function (pids) {
      var out = {};
      (pids || []).forEach(function (id) { if (postEdits[id] != null) out[id] = postEdits[id]; });
      return out;
    };
    var notifyTail = function (n) {
      if (!n) return '';
      if (n.sent) return 'Discord「懸賞」へ通知しました。';
      if (n.skipped === 'webhook_not_set') return '（※Discord通知先は未設定のためスキップ）';
      return '';
    };

    panel.querySelectorAll('textarea[data-swb-ta]').forEach(function (ta) {
      ta.oninput = function () {
        var id = ta.dataset.swbTa, w = postWeight(ta.value);
        postEdits[id] = ta.value;
        var el = $('swbw_' + id);
        if (el) { el.textContent = w + ' / ' + POST_MAX + '・編集中'; el.classList.toggle('over', w > POST_MAX); }
        var btn = panel.querySelector('[data-swb-post="approve"][data-id="' + id + '"]');
        if (btn) btn.disabled = sweepBusy || w > POST_MAX || !ta.value.trim();
      };
    });

    panel.querySelectorAll('input[data-swb-chk]').forEach(function (cb) {
      cb.onchange = function () {
        var m = selMap(cb.dataset.batch), k = cb.dataset.swbChk + ':' + cb.dataset.id;
        if (cb.checked) m[k] = true; else delete m[k];
        draw();
      };
    });

    panel.querySelectorAll('[data-swb-all]').forEach(function (btn) {
      btn.onclick = function () {
        var b = findBatch(btn.dataset.swbAll);
        if (!b) return;
        var m = selMap(b.batchId), cur = batchSelCounts(b);
        Object.keys(m).forEach(function (k) { delete m[k]; });
        if (!cur.total) {
          (b.candidates || []).forEach(function (c) { if (c.kind !== 'ex') m['c:' + c.id] = true; });
          (b.posts || []).forEach(function (p) { m['p:' + p.id] = true; });
        }
        draw();
      };
    });

    var runBatch = function (b, dec, cids, pids) {
      if (sweepBusy) return;
      if (dec === 'approve') {
        for (var i = 0; i < pids.length; i++) {
          var txt = postEdits[pids[i]];
          if (txt != null && (postWeight(txt) > POST_MAX || !txt.trim())) {
            sweepMsg = { cls: 'error', text: '編集中の投稿案の文字数が上限を超えているか空です' };
            draw(); return;
          }
        }
      }
      var actLabel = dec === 'approve' ? '承認（実行待ちへ）' : '却下';
      var confirmText = b.label + ' の項目をまとめて' + actLabel + 'します。\n' +
        '・応募候補: ' + cids.length + '件\n・投稿案: ' + pids.length + '件\n\n' +
        (dec === 'approve'
          ? '承認すると「承認済み・実行待ち」になり、Discord「懸賞」へ通知されます（自動実行は始まらず、Museアプリで一言送ると開始します）。\n\nよいですか？'
          : '却下した投稿案の枠は当日枠に戻ります。\n\nよいですか？');
      var exec = function () {
        sweepBusy = true;
        sweepMsg = { cls: 'muted', text: actLabel + 'を送信中…' };
        draw();
        var req = { batch_id: b.batchId, candidate_ids: cids, post_ids: pids, decision: dec };
        if (dec === 'approve') req.edits = collectEdits(pids);
        api('sweep_batch_decide', req).then(function (r) {
          sweepBusy = false;
          if (!r || !r.ok) throw new Error((r && r.error) || '処理できませんでした');
          pids.forEach(function (id) { delete postEdits[id]; });
          delete sweepSel[b.batchId];
          var cN = (r.candidates && r.candidates.updated ? r.candidates.updated.length : 0);
          var pN = (r.posts && r.posts.updated ? r.posts.updated.length : 0);
          sweepMsg = {
            cls: 'ok',
            text: dec === 'approve'
              ? b.label + '：候補 ' + cN + '件・投稿 ' + pN + '件を承認済み・実行待ちにしました。' + notifyTail(r.notify)
              : b.label + '：候補 ' + cN + '件・投稿 ' + pN + '件を却下しました。'
          };
          load();
          if (window.SweepPosts && SweepPosts.load) SweepPosts.load();
        }).catch(function (err) {
          sweepBusy = false;
          sweepMsg = { cls: 'error', text: '処理に失敗しました: ' + err.message };
          draw();
        });
      };
      if (typeof window.askConfirm === 'function') window.askConfirm(confirmText, dec === 'approve' ? 'まとめて承認' : 'まとめて却下', exec);
      else exec();
    };

    panel.querySelectorAll('[data-swb-batch]').forEach(function (btn) {
      btn.onclick = function () {
        var b = findBatch(btn.dataset.batch), dec = btn.dataset.swbBatch;
        if (!b) return;
        var cids = (b.candidates || []).filter(function (c) { return dec === 'reject' || c.kind !== 'ex'; }).map(function (c) { return c.id; });
        var pids = (b.posts || []).map(function (p) { return p.id; });
        if (!cids.length && !pids.length) return;
        runBatch(b, dec, cids, pids);
      };
    });

    panel.querySelectorAll('[data-swb-sel]').forEach(function (btn) {
      btn.onclick = function () {
        var b = findBatch(btn.dataset.batch), dec = btn.dataset.swbSel;
        if (!b) return;
        var sc = batchSelCounts(b);
        if (!sc.total) return;
        runBatch(b, dec, sc.cids, sc.pids);
      };
    });

    panel.querySelectorAll('[data-swb-cand]').forEach(function (btn) {
      btn.onclick = function () {
        if (sweepBusy) return;
        var id = btn.dataset.id, dec = btn.dataset.swbCand;
        sweepBusy = true;
        sweepMsg = { cls: 'muted', text: (dec === 'approve' ? '承認' : '却下') + 'を送信中…' };
        draw();
        api('sc_decide', { id: id, decision: dec }).then(function (r) {
          sweepBusy = false;
          if (!r || !r.ok) {
            if (r && (r.done || r.alreadyDecided || r.gone)) load();
            throw new Error((r && r.error) || '処理できませんでした');
          }
          sweepMsg = {
            cls: 'ok',
            text: dec === 'approve'
              ? '応募候補を承認済み・実行待ちにしました。' + notifyTail(r.notify)
              : '応募候補を却下しました。'
          };
          load();
        }).catch(function (err) {
          sweepBusy = false;
          sweepMsg = { cls: 'error', text: err.message };
          draw();
        });
      };
    });

    panel.querySelectorAll('[data-swb-post]').forEach(function (btn) {
      btn.onclick = function () {
        if (sweepBusy) return;
        var id = btn.dataset.id, dec = btn.dataset.swbPost;
        var req = { id: id, decision: dec };
        if (dec === 'approve' && postEdits[id] != null) req.text = postEdits[id];
        sweepBusy = true;
        sweepMsg = { cls: 'muted', text: (dec === 'approve' ? '承認' : '却下') + 'を送信中…' };
        draw();
        api('sp_decide', req).then(function (r) {
          sweepBusy = false;
          if (!r || !r.ok) {
            if (r && (r.done || r.alreadyDecided || r.gone)) load();
            throw new Error((r && r.error) || '処理できませんでした');
          }
          delete postEdits[id];
          sweepMsg = {
            cls: 'ok',
            text: dec === 'approve'
              ? '投稿案を承認済み・実行待ちにしました' + (r.edited ? '（直した文）' : '') + '。' + notifyTail(r.notify)
              : '投稿案を却下しました（当日枠に戻しました）。'
          };
          load();
          if (window.SweepPosts && SweepPosts.load) SweepPosts.load();
        }).catch(function (err) {
          sweepBusy = false;
          sweepMsg = { cls: 'error', text: err.message };
          draw();
        });
      };
    });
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
    var hasSweepAction = actions.some(function (a) { return a.project === 'sweep'; });

    // 1. 承認・判断待ち（会議・レポート・ルール提案・懸賞）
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
      var posts = (inbox.swipe || []).filter(function (x) { return x.kind === 'post' && !sent[x.key]; }).length;
      if (posts) rows.push({ kind: 'post', label: '投稿予定 ' + posts + '件' });
    }
    addActionIf(function (a) { return a.project === 'sweep'; });
    if (inbox && !hasSweepAction) {
      var sweeps = swipeItems().filter(function (x) { return x.kind === 'sc'; }).length;
      if (sweeps) rows.push({ kind: 'sweep', label: '懸賞の応募候補 ' + sweeps + '件' });
    }
    if (inbox) {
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

    // 4. その他の user_actions
    addActionIf(function () { return true; });

    var briefWait = bcWaitCount();
    var totalWait = rows.length + briefWait;
    cnt.textContent = totalWait + '件';
    cnt.classList.toggle('zero', totalWait === 0);
    var sw = swipeItems().length;
    var html = sw ? '<button type="button" id="ibOpen" class="btn ib-open">はい/いいえでさばく（' + sw + '件）</button>' : '';
    if (!rows.length && !briefWait) html += '<div class="muted">いまあなた待ちのものはありません</div>';
    else if (rows.length) html += '<ul class="wait-list">' + rows.map(function (r, k) {
      var go = r.kind !== 'action' || (window.Jump && Jump.canGo(r.a));
      var cls = 'wait-go' + (r.warn ? ' wait-warn' : '');
      var mainBtn = go ? '<button type="button" class="' + cls + '" data-k="' + k + '">' + e(r.label) + '<span class="chev">›</span></button>' : e(r.label);
      if (r.kind === 'tb' && r.key) {
        return '<li><div class="wait-row">' + mainBtn + '<button type="button" class="wait-dismiss" data-dismiss="' + k + '" aria-label="既読にして消す">既読</button></div></li>';
      }
      return '<li>' + mainBtn + '</li>';
    }).join('') + '</ul>';
    html += briefPanelHtml();
    html += sweepPanelHtml();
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
        else if (r.kind === 'sweep' && window.Jump) Jump.go({ project: 'sweep', label: r.label });
        else if (r.kind === 'ai') openAi(r.tab);
        else if (r.kind === 'rule') openDeck(r.key);
        else if (r.kind === 'post' && window.Jump) Jump.go({ project: 'sweep_post', label: r.label });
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
    bindSweepPanel(body);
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
    var h = '<div class="ait-top"><span class="ib-tag ib-' + e(x.kind) + '">' + e(TAGS[x.kind]) + '</span>' +
      (x.kind === 'sc' && x.warn ? '<span class="ait-badge warn">要注意</span>' : '') +
      (x.batchLabel ? '<span class="sp-slot">' + e(x.batchLabel) + '</span>' : '') + '</div>';
    if (x.kind === 'sc') {
      h += '<h3>' + e(x.title) + '</h3><dl class="ib-dl">' +
        (x.deadline ? '<dt>締切</dt><dd>' + e(x.deadline) + '</dd>' : '') +
        (x.prize ? '<dt>賞品</dt><dd>' + e(x.prize) + '</dd>' : '') +
        (x.action ? '<dt>応募方法</dt><dd>' + e(x.action) + '</dd>' : '') +
        (x.verdict ? '<dt>判定</dt><dd>' + e(x.verdict) + '</dd>' : '') +
        (x.note ? '<dt>注意点</dt><dd>' + e(x.note) + '</dd>' : '') + '</dl>' +
        '<div class="ait-links">' + link(x.url, '応募ページを開く') + '</div>';
    } else if (x.kind === 'report') {
      h += '<h3>' + e(x.title) + '</h3>' + (x.theme ? '<p class="ib-p">' + e(x.theme) + '</p>' : '') +
        '<div class="muted ib-p">いまの状態：' + e(x.state) + '</div><div class="ait-links">' + link(x.url, 'レポートを開く') + '</div>';
    } else if (x.kind === 'notice') {
      h += '<h3>' + e(x.label) + '</h3><div class="muted ib-p">「見た」にすると、中身が変わるまで出ません（あとで戻せます）</div>';
    } else if (x.kind === 'tb') {
      h += '<h3>' + e(x.label) + '</h3>' +
        (x.detail ? '<div class="ib-post">' + e(x.detail) + '</div>' : '') +
        '<div class="muted ib-p">「見た」にすると、状態が変わるまで出ません（あとで戻せます）。直すときは「教科書画面へ」</div>';
    } else if (x.kind === 'post') {
      h += '<div class="muted ib-p">' + e(POST_KIND[x.postKind] || x.postKind) + (x.campaign ? '・' + e(x.campaign) : '') + (x.deadline ? '・締切 ' + e(x.deadline) : '') + (x.queued ? '・保留中' : '') + '</div>' +
        '<div class="ib-post">' + e(x.text) + '</div><div class="muted ib-p">' + e(x.weight) + ' / 280　直してから承認するときはホームの「懸賞の承認」または懸賞画面で</div>';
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
      else if (x.kind === 'sc') later(x, '「' + x.title + '」を承認（実行待ちへ）します', function () { return api('sc_decide', { id: x.id, decision: 'approve' }); }, '承認済み・実行待ちにしました');
      else if (x.kind === 'report') later(x, x.rpt + ' を承認します', function () { return api('report_approve', { rpt: x.rpt, comment: '' }); }, '承認しました');
      else if (x.kind === 'rule') later(x, x.tabName + ' に提案を書きます', function () { return api('rule_proposal_decide', { id: x.id, yes: true }); }, 'ルールのシートに書きました');
      else if (x.kind === 'post') later(x, '投稿予定を承認します', function () { return api('sp_decide', { id: x.id, decision: 'approve' }); }, '承認済み・実行待ちにしました（Museアプリで一言送ると開始）');
      renderDeck();
      return;
    }
    // いいえ
    if (x.kind === 'sc') { deck.shift(); later(x, '「' + x.title + '」を却下します', function () { return api('sc_decide', { id: x.id, decision: 'reject' }); }, '却下しました'); renderDeck(); return; }
    if (x.kind === 'post') { deck.shift(); later(x, '投稿予定を却下します', function () { return api('sp_decide', { id: x.id, decision: 'reject' }); }, '却下しました'); renderDeck(); return; }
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
