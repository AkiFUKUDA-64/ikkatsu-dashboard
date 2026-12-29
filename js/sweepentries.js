// 懸賞の応募状況（v41〜・v50 で発表日のカレンダーに）：懸賞画面の一番上「応募中」。Muse が sw_entry で記録した応募を出す。
// ・今日の X 応募の件数（目標10〜15件）をバーで
// ・当選（確認するまで・目立たせる・「確認した」）→ 月のカレンダー（発表日に点と件数・日をタップでその日の懸賞）
//   → 発表待ち（見込みの日を過ぎた・30日まで）→ 最近の結果（30日・たたむ）
// ・発表日：announce_date があれば確定。無ければ見込み（薄く・「ごろ」）
//   見込み＝announce_text が「12月下旬」などと読めればその期間の終わり（上旬10日・中旬20日・下旬/末/月だけは末日）、
//   読めなければ API の endDay（締切＋平均日数 → 設定値 → 30日、締切も無ければ最後の応募日＋60日）
// ・確定の発表日を過ぎたものは出さない。見込みを過ぎたものは「発表待ち」に（見込みの日から30日で出さない）
// ・中身は外から来た文なので必ず esc() を通す。リンクは https のものだけ
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var STATUS = { applied: ['応募中', ''], won: ['当選', 'won'], lost: ['はずれ', 'lost'], expired: ['期限切れ', 'lost'] };
  var PLAT = { web: 'Web', x: 'X' };
  var MARK = { web: 'サイト', x: 'X' };
  var WEEK = ['日', '月', '火', '水', '木', '金', '土'];
  var WAIT_DAYS = 30;
  var data = null, acking = {}, view = null, sel = null;

  function e(s) { return esc(s == null ? '' : s); }
  function md(d) { var m = String(d || '').match(/^\d{4}-(\d{2})-(\d{2})/); return m ? (+m[1]) + '/' + (+m[2]) : ''; }
  function mdhm(iso) { var m = String(iso || '').match(/^\d{4}-(\d{2})-(\d{2})T(\d{2}:\d{2})/); return m ? (+m[1]) + '/' + (+m[2]) + ' ' + m[3] : ''; }
  function hhmm(iso) { var m = String(iso || '').match(/T(\d{2}:\d{2})/); return m ? m[1] : ''; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
  function lastDay(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function todayJst() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); }
  function addDays(day, n) { return new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }

  // 「12月下旬」「2027年1月上旬」「12月末」「1月」「12月20日」などを日付に。読めなければ ''
  // 年が書いてなければ基準日（締切・応募日・今日）の年。基準の月より3か月以上前の月なら翌年（12月基準の「1月」は翌年・「11月」は同じ年）
  function fromText(text, base) {
    var t = String(text || '').replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
    var re = /(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(?:(\d{1,2})\s*日|(上旬|初旬|中旬|下旬|末))?/g, m, last = null;
    while ((m = re.exec(t))) { if (+m[2] >= 1 && +m[2] <= 12) last = m; }
    if (!last) return '';
    var b = String(base || '').match(/^(\d{4})-(\d{2})/) || [0, todayJst().slice(0, 4), todayJst().slice(5, 7)];
    var mon = +last[2], y = last[1] ? +last[1] : (+b[1] + (mon < +b[2] - 2 ? 1 : 0)), ld = lastDay(y, mon);
    var d = last[3] ? Math.min(+last[3], ld) : last[4] === '上旬' || last[4] === '初旬' ? 10 : last[4] === '中旬' ? 20 : ld;
    return ymd(y, mon, d);
  }

  // 応募中を「カレンダー」「発表待ち」に分ける
  function classify() {
    var today = todayJst(), cal = [], wait = [], hidden = 0;
    (data.active || []).concat(data.past || []).forEach(function (o) {
      var x = { o: o, est: !o.announceDate, text: '' };
      if (o.announceDate) x.day = o.announceDate;
      else {
        var base = o.deadline || (o.appliedAt ? String(o.appliedAt).slice(0, 10) : '') || today;
        var t = fromText(o.announceText, base);
        if (t) { x.day = t; x.text = o.announceText; } else x.day = o.endDay || '';
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(x.day)) { hidden++; return; }
      if (x.day >= today) cal.push(x);
      else if (x.est && x.day >= addDays(today, -WAIT_DAYS)) wait.push(x);
      else hidden++;
    });
    var by = function (a, b) { return a.day < b.day ? -1 : a.day > b.day ? 1 : (a.est - b.est) || (a.o.name < b.o.name ? -1 : 1); };
    cal.sort(by); wait.sort(by);
    return { cal: cal, wait: wait, hidden: hidden, today: today };
  }

  function load(force) {
    var box = $('seList');
    if (!box) return;
    api('sw_list', {}, { force: force === true }).then(function (d) { data = d; draw(); }, function (err) {
      if (err.auth) return;
      box.className = 'error'; box.textContent = '応募状況を読み込めませんでした: ' + err.message;
    });
  }

  // 1行：名前（https ならタップで新しいタブ）・賞品・発表日 ＋ X/サイトの印
  function row(o, x, extra) {
    var name = /^https:\/\//.test(o.url || '')
      ? '<a class="se-name" href="' + e(o.url) + '" target="_blank" rel="noopener noreferrer">' + e(o.name) + '</a>'
      : '<span class="se-name">' + e(o.name) + '</span>';
    var h = '<span class="se-plat ' + e(o.platform) + '">' + e(MARK[o.platform] || o.platform) + '</span>' + name;
    if (o.prize) h += '<span class="se-prize">' + e(o.prize) + '</span>';
    if (x) {
      h += '<span class="se-day' + (x.est ? ' est' : '') + '">' + e(md(x.day)) + (x.est ? 'ごろ' : '') + '</span>';
      if (x.text) h += '<span class="se-atext">（' + e(x.text) + '）</span>';
    }
    return '<div class="se-row' + (x && x.est ? ' est' : '') + '"><div class="se-rl">' + h + '</div>' + (extra || '') + '</div>';
  }

  // 最近の結果（今までどおりのカード）
  function card(o) {
    var st = STATUS[o.status] || [o.status, ''];
    if (o.status === 'won' && o.ackedAt) st = ['当選（確認済み）', ''];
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
    return '<div class="se-card ' + st[1] + '"><div class="top"><span class="cn">' + e(o.name) + '</span><span class="badge se-st ' + st[1] + '">' + e(st[0]) + '</span></div>' +
      '<div class="cs">' + meta.join('<br>') + '</div>' + (link ? '<div class="se-act">' + link + '</div>' : '') + '</div>';
  }

  function calendar(c) {
    var byDay = {};
    c.cal.forEach(function (x) { (byDay[x.day] = byDay[x.day] || []).push(x); });
    var y = view.y, m = view.m, first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), n = lastDay(y, m);
    var h = '<div class="se-cal"><div class="se-calhead"><button type="button" class="btn small" data-mv="-1" aria-label="前の月">◀</button>' +
      '<b>' + y + '年' + m + '月</b><button type="button" class="btn small" data-mv="1" aria-label="次の月">▶</button></div><div class="se-grid">';
    WEEK.forEach(function (w, i) { h += '<div class="se-wd' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '') + '">' + w + '</div>'; });
    for (var i = 0; i < first; i++) h += '<div></div>';
    for (var d = 1; d <= n; d++) {
      var day = ymd(y, m, d), list = byDay[day] || [], cls = 'se-cell';
      if (day === c.today) cls += ' today';
      if (day === sel) cls += ' sel';
      var mark = '';
      if (list.length) {
        var fixed = list.some(function (x) { return !x.est; });
        mark = '<span class="se-dot' + (fixed ? '' : ' est') + '"></span><span class="se-n' + (fixed ? '' : ' est') + '">' + list.length + '</span>';
      }
      h += '<button type="button" class="' + cls + '" data-day="' + day + '"><span class="se-d">' + d + '</span><span class="se-mk">' + mark + '</span></button>';
    }
    h += '</div></div>';
    var sl = byDay[sel] || [], sm = sel.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    var wd = WEEK[new Date(Date.UTC(+sm[1], +sm[2] - 1, +sm[3])).getUTCDay()];
    h += '<div class="subhead se-dayhead">' + (+sm[2]) + '月' + (+sm[3]) + '日（' + wd + '）の発表' + (sl.length ? ' ' + sl.length + '件' : '') + '</div>';
    h += sl.length ? sl.map(function (x) { return row(x.o, x); }).join('') : '<div class="muted se-none">この日に発表の懸賞はありません</div>';
    return h;
  }

  function draw() {
    var box = $('seList'), cnt = $('seCount');
    if (!box || !data) return;
    var c = classify();
    if (!sel) {   // 開いたとき：今日以降でいちばん近い発表日（無ければ今日）
      sel = c.cal.length ? c.cal[0].day : c.today;
      view = { y: +sel.slice(0, 4), m: +sel.slice(5, 7) };
    }
    var shown = c.cal.length + c.wait.length;
    cnt.textContent = shown + '件';
    cnt.classList.toggle('zero', shown === 0);
    var sec = $('seSection');
    if (sec && sec.tagName === 'DETAILS' && data.won && data.won.length) sec.open = true;
    var n = Number(data.todayX) || 0, nWeb = Number(data.todayWeb) || 0, nTotal = data.todayTotal != null ? Number(data.todayTotal) : (n + nWeb);
    var max = data.xGoalMax || 15, min = data.xGoalMin || 10;
    var tb = $('seTodayBadge');
    if (tb) {
      tb.textContent = '今日 ' + nTotal + '件';
      tb.classList.toggle('hidden', false);
      tb.classList.toggle('ok', nTotal >= min);
    }
    var pct = Math.min(100, Math.round(n / max * 100));
    var titleLbl = nWeb > 0 ? '今日の応募' : '今日のX応募';
    var subGoal = nWeb > 0
      ? '（X ' + n + '・サイト ' + nWeb + '）'
      : ('/ 目標' + min + '〜' + max + '件' + (n > max ? '（+' + (n - max) + '件）' : ''));
    var h = '<div class="se-x"><div class="se-xtop"><span>' + e(titleLbl) + '</span><b>' + e(nWeb > 0 ? nTotal : n) + '件</b><span class="muted">' + e(subGoal) + '</span></div>' +
      '<div class="se-bar"><div class="' + (n >= min ? 'ok' : '') + '" style="width:' + pct + '%"></div><i style="left:' + Math.round(min / max * 100) + '%"></i></div>';
    var bs = data.todayBySlot || null;
    var slots = [];
    if (bs) {
      slots.push('朝 ' + (bs.morning || 0) + '件');
      slots.push('昼 ' + (bs.noon || 0) + '件');
      slots.push('夜 ' + (bs.night || 0) + '件');
      if (bs.other) slots.push('時刻なし ' + bs.other + '件');
    }
    var upd = mdhm(data.entriesUpdatedAt);
    if (slots.length || upd) {
      h += '<div class="se-slots">' + (slots.length ? '<span>' + e(slots.join(' ／ ')) + '</span>' : '') +
        (upd ? '<span class="se-upd">最終記録 ' + e(upd) + '</span>' : '') + '</div>';
    }
    var tItems = data.todayItems || [];
    if (tItems.length) {
      h += '<details class="se-today"><summary>今日記録された応募を見る（' + tItems.length + '件）</summary><div class="se-today-list">' +
        tItems.map(function (it) {
          var tm = hhmm(it.appliedAt);
          var nm = /^https:\/\//.test(it.url || '')
            ? '<a class="se-name" href="' + e(it.url) + '" target="_blank" rel="noopener noreferrer">' + e(it.name) + '</a>'
            : '<span class="se-name">' + e(it.name) + '</span>';
          return '<div class="se-trow"><span class="sp-slot">' + e(it.slotLabel || '') + (tm ? ' ' + e(tm) : '') + '</span>' +
            '<span class="se-plat ' + e(it.platform) + '">' + e(MARK[it.platform] || it.platform) + '</span>' + nm +
            (it.prize ? '<span class="se-prize">' + e(it.prize) + '</span>' : '') + '</div>';
        }).join('') + '</div></details>';
    }
    h += '</div>';
    if (data.won.length) {
      h += '<div class="subhead se-wonhead">当選 ' + data.won.length + '件</div><div class="se-won">' + data.won.map(function (o) {
        var b = !o.ackedAt ? '<button type="button" class="btn small" data-ack="' + e(o.id) + '"' + (acking[o.id] ? ' disabled' : '') + '>確認した</button>' : '';
        return row(o, null, b);
      }).join('') + '</div>';
    }
    h += calendar(c);
    if (c.wait.length) h += '<div class="subhead se-waithead">発表待ち（見込みを過ぎた） ' + c.wait.length + '件</div>' + c.wait.map(function (x) { return row(x.o, x); }).join('');
    if (data.recent.length) h += '<details class="se-recent"><summary>最近の結果（30日・' + data.recent.length + '件）</summary>' + data.recent.map(card).join('') + '</details>';
    var foot = [];
    if (c.hidden) foot.push('発表日を過ぎた応募中 ' + c.hidden + '件は表示していません');
    foot.push('薄い「ごろ」は見込み：「12月下旬」などはその期間の終わり、ほかは締切＋' + e(data.avgDays) + '日（' + ({ records: '記録の平均', property: '設定値', 'default': '既定' }[data.avgFrom] || '') + '）');
    h += '<div class="gfoot se-foot">' + foot.join('。') + '。' + e(data.checkedAt) + ' 時点</div>';
    box.className = ''; box.innerHTML = h;
    box.querySelectorAll('[data-ack]').forEach(function (b) { b.onclick = function () { ack(b.dataset.ack); }; });
    box.querySelectorAll('[data-day]').forEach(function (b) { b.onclick = function () { sel = b.dataset.day; draw(); }; });
    box.querySelectorAll('[data-mv]').forEach(function (b) {
      b.onclick = function () {
        var k = view.y * 12 + (view.m - 1) + (+b.dataset.mv);
        view = { y: Math.floor(k / 12), m: k % 12 + 1 }; draw();
      };
    });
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

  window.SweepEntries = { load: load, _fromText: fromText };
})();
