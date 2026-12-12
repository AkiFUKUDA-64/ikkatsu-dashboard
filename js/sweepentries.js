// 懸賞の応募状況（v41〜）：懸賞画面の一番上「応募中」。Muse が sw_entry で記録した応募（Web フォーム型・X 型）を出す。
// ・今日の X 応募の件数（目標10〜15件）をバーで
// ・当選（確認するまで・目立たせる・「確認した」）→ 応募中（締切順）→ 最近の結果（30日・たたむ）
// ・中身は外から来た文なので必ず esc() を通す。リンクは https のものだけ
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var STATUS = { applied: ['応募中', ''], won: ['当選', 'won'], lost: ['はずれ', 'lost'], expired: ['期限切れ', 'lost'] };
  var PLAT = { web: 'Web', x: 'X' };
  var data = null, acking = {};

  function e(s) { return esc(s == null ? '' : s); }
  function md(d) { var m = String(d || '').match(/^\d{4}-(\d{2})-(\d{2})/); return m ? (+m[1]) + '/' + (+m[2]) : ''; }

  function load() {
    var box = $('seList');
    if (!box) return;
    api('sw_list', {}).then(function (d) { data = d; draw(); }, function (err) {
      if (err.auth) return;
      box.className = 'error'; box.textContent = '応募状況を読み込めませんでした: ' + err.message;
    });
  }

  function card(o) {
    var st = STATUS[o.status] || [o.status, ''];
    if (o.status === 'won' && o.ackedAt) st = ['当選（確認済み）', ''];   // 確認したら目立たせない
    var meta = [];
    if (o.prize) meta.push('<span class="se-prize">' + e(o.prize) + '</span>');
    var line = ['<span class="se-plat ' + e(o.platform) + '">' + e(PLAT[o.platform] || o.platform) + '</span>'];
    line.push('締切 ' + (o.deadline ? e(md(o.deadline)) : '不明'));
    var ann = o.announceText || (o.announceDate ? md(o.announceDate) + ' まで' : '');
    if (ann) line.push('発表 ' + e(ann));
    if (o.appliedAt) line.push('応募 ' + e(md(o.appliedAt)) + (o.applyCount >= 2 ? '（' + e(o.applyCount) + '回）' : ''));
    meta.push(line.join('・'));
    if (o.note) meta.push(e(o.note));
    var link = /^https:\/\//.test(o.url || '') ? '<a href="' + e(o.url) + '" target="_blank" rel="noopener noreferrer">公式ページ</a>' : '';
    var ack = o.status === 'won' && !o.ackedAt
      ? '<button type="button" class="btn small" data-ack="' + e(o.id) + '"' + (acking[o.id] ? ' disabled' : '') + '>確認した</button>' : '';
    return '<div class="se-card ' + st[1] + '"><div class="top"><span class="cn">' + e(o.name) + '</span><span class="badge se-st ' + st[1] + '">' + e(st[0]) + '</span></div>' +
      '<div class="cs">' + meta.join('<br>') + '</div>' + ((link || ack) ? '<div class="se-act">' + link + ack + '</div>' : '') + '</div>';
  }

  function draw() {
    var box = $('seList'), cnt = $('seCount');
    if (!box || !data) return;
    cnt.textContent = data.active.length + '件';
    cnt.classList.toggle('zero', data.active.length === 0);
    var n = data.todayX, max = data.xGoalMax, min = data.xGoalMin;
    var pct = Math.min(100, Math.round(n / max * 100));
    var h = '<div class="se-x"><div class="se-xtop"><span>今日のX応募</span><b>' + e(n) + '件</b><span class="muted">/ 目標' + e(min) + '〜' + e(max) + '件</span></div>' +
      '<div class="se-bar"><div class="' + (n >= min ? 'ok' : '') + '" style="width:' + pct + '%"></div><i style="left:' + Math.round(min / max * 100) + '%"></i></div></div>';
    if (data.won.length) h += '<div class="subhead se-wonhead">当選 ' + data.won.length + '件</div>' + data.won.map(card).join('');
    h += data.active.length ? data.active.map(card).join('') : '<div class="muted">応募中のものはありません</div>';
    if (data.recent.length) h += '<details class="se-recent"><summary>最近の結果（30日・' + data.recent.length + '件）</summary>' + data.recent.map(card).join('') + '</details>';
    var foot = [];
    if (data.hiddenCount) foot.push('発表期間が過ぎた応募中 ' + data.hiddenCount + '件は表示していません');
    foot.push('発表終了日がないものは 締切＋' + e(data.avgDays) + '日（' + ({ records: '記録の平均', property: '設定値', 'default': '既定' }[data.avgFrom] || '') + '）まで表示');
    h += '<div class="gfoot se-foot">' + foot.join('。') + '。' + e(data.checkedAt) + ' 時点</div>';
    box.className = ''; box.innerHTML = h;
    box.querySelectorAll('[data-ack]').forEach(function (b) { b.onclick = function () { ack(b.dataset.ack); }; });
  }

  function ack(id) {
    if (acking[id]) return;
    acking[id] = true; draw();
    api('sw_ack', { id: id }).then(function (r) {
      delete acking[id];
      if (!r.ok) throw new Error(r.error);
      load();
      if (window.Inbox && Inbox.load) Inbox.load();
    }).catch(function (err) {
      delete acking[id]; draw();
      var m = $('seMsg'); m.className = 'error'; m.textContent = '記録できませんでした: ' + err.message;
    });
  }

  window.SweepEntries = { load: load };
})();
