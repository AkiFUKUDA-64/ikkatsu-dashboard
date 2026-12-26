// 懸賞用 X アカウントの投稿予定（v38〜・v74 枠見直し＆停止中保留＆実行待ち表示）：懸賞画面の「投稿予定」。Muse が積んだ文面を見て、直して、承認・却下する。
// ・承認待ち：文面を直せる（X の文字数を出す。全角2・半角1・URL 23、280まで）。承認・却下は10秒の「取り消す」のあとに送る
// ・承認済み・実行待ち：本人が Muse アプリを開いて懸賞チャットで一言送ると実行開始。12時間たっても未投稿のものに印
// ・最近の結果：投稿済み（リンク）・失敗・却下
// ・中身は外から来た文なので必ず esc() を通す。リンクは https のものだけ
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var KIND = { normal: '通常投稿', campaign_quote: 'キャンペーン（引用）', campaign_reply: 'キャンペーン（返信）' };
  var STATUS = { done: '投稿済み', failed: '投稿失敗', rejected: '却下' };
  var UNDO_SEC = 10, MAX = 280;
  var data = null, edits = {}, waiting = {}, inflight = {};

  function e(s) { return esc(s == null ? '' : s); }
  function hm(iso) { var m = String(iso || '').match(/^\d{4}-(\d{2})-(\d{2})T(\d{2}:\d{2})/); return m ? (+m[1]) + '/' + (+m[2]) + ' ' + m[3] : ''; }

  /** X の文字数（API の spWeight_ と同じ数え方） */
  function weight(text) {
    var s = String(text || '');
    if (s.normalize) s = s.normalize('NFC');
    var n = 0;
    s = s.replace(/https?:\/\/[^\s　]+/g, function () { n += 23; return ''; });
    for (var i = 0; i < s.length; i++) {
      var c = s.codePointAt(i);
      if (c > 0xffff) i++;
      n += (c <= 0x10ff || (c >= 0x2000 && c <= 0x200d) || (c >= 0x2010 && c <= 0x201f) || (c >= 0x2032 && c <= 0x2037)) ? 1 : 2;
    }
    return n;
  }

  function load() {
    var box = $('spList');
    if (!box) return;
    api('sp_list', {}).then(function (d) { data = d; draw(); }, function (err) {
      if (err.auth) return;
      box.innerHTML = '<div class="error">投稿予定を読み込めませんでした: ' + e(err.message) + '</div>';
    });
  }

  function head(p) {
    return '<div class="sp-top"><span class="sp-kind">' + e(KIND[p.kind] || p.kind) + '</span>' +
      (p.slot ? '<span class="sp-slot">' + e(p.batchLabel || p.slotLabel) + '</span>' : '') +
      (p.queued ? '<span class="sp-queued">保留同期待ち</span>' : '') +
      (p.campaign ? '<span class="sp-camp">' + e(p.campaign) + '</span>' : '') +
      (p.deadline ? '<span class="muted">締切 ' + e(p.deadline) + '</span>' : '') +
      '<span class="muted">積んだ ' + e(hm(p.requestedAt)) + '</span></div>';
  }

  function draw() {
    var box = $('spList'), cnt = $('spCount');
    if (!box || !data) return;
    var pend = data.pending.filter(function (p) { return !inflight[p.id]; });
    cnt.textContent = pend.length + '件';
    cnt.classList.toggle('zero', pend.length === 0);
    var rem = data.remaining != null ? data.remaining : Math.max(0, (data.dailyLimit || 0) - (data.todaySubmitted || 0));
    var rej = Number(data.todayRejected) || 0;
    var h = '';
    if (data.machineStopped || data.fallback) {
      h += '<div class="sp-banner">' + e(data.machineStopped
        ? '機械層が自動停止中（APPROVAL_STOP）のため保留モードです。承認・却下はそのまま行え、再開後に自動同期されます。'
        : (data.notice || '機械層に届かないため保留モードで動作中です。')) + '</div>';
    } else if (data.queuedCount > 0) {
      h += '<div class="sp-banner info">機械層への同期待ち（保留）が ' + e(data.queuedCount) + '件あります（承認・実行待ちは通常どおり機能します）。</div>';
    }
    h += '<div class="muted sp-note">Muse が積んだ文面です。直してから承認できます（元の文も残ります）。今日使った枠 ' + e(data.todaySubmitted) + '/' + e(data.dailyLimit) + '件（残り ' + e(rem) + '件' + (rej ? '・却下 ' + e(rej) + '件は枠に戻済み' : '') + '）</div>';
    h += pend.length ? pend.map(function (p) {
      var text = edits[p.id] != null ? edits[p.id] : p.postText, w = weight(text), wait = waiting[p.id];
      return '<div class="sp-card" id="sp_' + e(p.id) + '">' + head(p) +
        '<textarea class="sp-text" data-id="' + e(p.id) + '"' + (wait ? ' disabled' : '') + '>' + e(text) + '</textarea>' +
        '<div class="sp-count' + (w > MAX ? ' over' : '') + '" id="spc_' + e(p.id) + '">' + w + ' / ' + MAX + (text !== p.postText ? '・直しています' : '') + '</div>' +
        (wait ? '<div class="sp-wait">' + e(wait.label) + '…<span id="spw_' + e(p.id) + '">' + Math.max(0, Math.ceil((wait.until - Date.now()) / 1000)) + '</span>秒 <button type="button" class="btn small" data-undo="' + e(p.id) + '">取り消す</button></div>'
          : '<div class="sp-btns"><button type="button" class="btn small" data-act="approve" data-id="' + e(p.id) + '"' + (w > MAX || !text.trim() ? ' disabled' : '') + '>承認</button>' +
            '<button type="button" class="btn secondary small" data-act="reject" data-id="' + e(p.id) + '">却下</button></div>') +
        '<div class="sp-msg" id="spm_' + e(p.id) + '"></div></div>';
    }).join('') : '<div class="muted">承認待ちの投稿予定はありません</div>';
    if (data.approved.length) {
      h += '<div class="subhead">承認済み・実行待ち（投稿待ち ' + data.approved.length + '件）</div>' +
        '<div class="muted sp-note">承認しただけでは自動投稿されません。Museアプリを開いて懸賞チャットで一言送ると実行が始まります。</div>' +
        data.approved.map(function (p) {
          return '<div class="sp-card done">' + head(p) + '<div class="sp-body">' + e(p.postText) + '</div>' +
            '<div class="muted">承認 ' + e(hm(p.decidedAt)) + (p.edited ? '・直した文' : '') + (p.claimed ? '・実行中' : '') + (p.overdue ? '　<span class="error">12時間たっても投稿されていません</span>' : '') + '</div></div>';
        }).join('');
    }
    if (data.history.length) {
      h += '<details class="sp-hist"><summary>最近の結果（' + data.history.length + '件）</summary>' + data.history.map(function (p) {
        return '<div class="sp-card done">' + head(p) + '<div class="sp-body">' + e(p.postText) + '</div><div class="muted">' + e(STATUS[p.status] || p.status) + ' ' + e(hm(p.postedAt || p.decidedAt)) +
          (p.resultUrl ? '　<a href="' + e(p.resultUrl) + '" target="_blank" rel="noopener noreferrer">投稿を開く</a>' : '') + (p.note ? '　' + e(p.note) : '') + '</div></div>';
      }).join('') + '</details>';
    }
    box.innerHTML = h;
    box.querySelectorAll('textarea.sp-text').forEach(function (ta) {
      ta.oninput = function () {
        var id = ta.dataset.id, p = find(id), w = weight(ta.value);
        edits[id] = ta.value;
        var c = $('spc_' + id); c.textContent = w + ' / ' + MAX + (ta.value !== p.postText ? '・直しています' : ''); c.classList.toggle('over', w > MAX);
        var b = box.querySelector('[data-act="approve"][data-id="' + id + '"]'); if (b) b.disabled = w > MAX || !ta.value.trim();
      };
    });
    box.querySelectorAll('[data-act]').forEach(function (b) { b.onclick = function () { start(b.dataset.id, b.dataset.act); }; });
    box.querySelectorAll('[data-undo]').forEach(function (b) { b.onclick = function () { undo(b.dataset.undo); }; });
  }

  function find(id) { return data.pending.filter(function (p) { return p.id === id; })[0]; }

  /** 10秒待ってから送る（そのあいだは取り消せる） */
  function start(id, act) {
    var p = find(id);
    if (!p || waiting[id]) return;
    var text = edits[id] != null ? edits[id] : p.postText;
    var w = { act: act, text: text, label: act === 'approve' ? '承認を送ります' : '却下を送ります', until: Date.now() + UNDO_SEC * 1000 };
    w.timer = setTimeout(function () { send(id); }, UNDO_SEC * 1000);
    w.tick = setInterval(function () { var el = $('spw_' + id); if (el) el.textContent = Math.max(0, Math.ceil((w.until - Date.now()) / 1000)); }, 500);
    waiting[id] = w;
    draw();
  }
  function undo(id) {
    var w = waiting[id];
    if (!w) return;
    clearTimeout(w.timer); clearInterval(w.tick);
    delete waiting[id];
    draw();
  }
  function send(id) {
    var w = waiting[id];
    if (!w || inflight[id]) return;
    clearInterval(w.tick);
    delete waiting[id];
    inflight[id] = true;
    draw();
    var p = { id: id, decision: w.act };
    if (w.act === 'approve') p.text = w.text;
    api('sp_decide', p).then(function (r) {
      delete inflight[id];
      if (!r.ok) throw new Error(r.error);
      delete edits[id];
      var msg = w.act === 'approve'
        ? '承認済み・実行待ちにしました' + (r.edited ? '（直した文）' : '') + (r.notify && r.notify.sent ? '・Discord「懸賞」へ通知しました' : '')
        : '却下しました（当日枠に戻しました）';
      note(msg, 'ok');
      load();
      if (window.Inbox && Inbox.load) Inbox.load();
    }).catch(function (err) {
      delete inflight[id];
      note('送れませんでした: ' + err.message, 'error');
      load();
    });
  }
  function note(text, cls) { var m = $('spMsg'); if (m) { m.className = cls; m.textContent = text; } }

  window.addEventListener('beforeunload', function (ev) { if (Object.keys(waiting).length) { ev.preventDefault(); ev.returnValue = ''; } });
  window.SweepPosts = { load: load, weight: weight };
})();
