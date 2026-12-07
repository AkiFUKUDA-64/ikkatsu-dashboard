// 院試画面：勉強ルールと英語スコア（読み取りのみ。データは Muse が dashboard_state.json の grad に書く）
// grad.rules（短い文の配列）/ grad.rules_url（Drive のリンク）/ grad.scores（{date, kind, total, listening, reading}）
(function () {
  var KINDS = {
    scordia: { label: 'Scordia模試', est: true, color: '#0071e3' },
    toeic_ai: { label: 'toeic.ai', est: true, color: '#8944ab' },
    ip: { label: 'TOEIC IP', est: false, color: '#248a3d' },
    public: { label: 'TOEIC公開テスト', est: false, color: '#c77700' }
  };
  var ORDER = ['public', 'ip', 'toeic_ai', 'scordia'];
  var TARGETS = [700, 850];

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function md(d) { var p = String(d).split('-'); return (+p[1]) + '/' + (+p[2]); }
  function kindTag(k) {
    var K = KINDS[k];
    return '<span class="sc-kind"><span class="sc-dot" style="background:' + K.color + '"></span>' + esc(K.label) +
      '</span> <span class="sc-tag' + (K.est ? ' est' : '') + '">' + (K.est ? '推定' : '実') + '</span>';
  }
  function lr(s) {
    if (s.listening == null && s.reading == null) return '';
    return 'L ' + (s.listening == null ? '−' : s.listening) + ' / R ' + (s.reading == null ? '−' : s.reading);
  }

  // ---- 勉強ルール ----
  function rulesHtml(g) {
    if (!g.rules || !g.rules.length) return '';
    var safe = /^https:\/\/(drive|docs)\.google\.com\//.test(g.rulesUrl || '');
    return '<section class="card"><h2>勉強ルール</h2><ul class="gd-list">' +
      g.rules.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ul>' +
      (safe ? '<a class="btn secondary" href="' + esc(g.rulesUrl) + '" target="_blank" rel="noopener">ルール全文</a>' : '') +
      '</section>';
  }

  // ---- 推移グラフ（SVG を自前で描く） ----
  function chartSvg(scores) {
    var W = 340, H = 200, L = 40, R = 14, T = 12, B = 26;
    var totals = scores.map(function (s) { return s.total; });
    var lo = Math.min.apply(null, totals.concat([TARGETS[0]])), hi = Math.max.apply(null, totals.concat([TARGETS[1]]));
    lo = Math.max(0, Math.floor((lo - 50) / 100) * 100); hi = Math.min(990, Math.ceil((hi + 30) / 100) * 100);
    if (hi <= lo) hi = lo + 100;
    var t = function (d) { return Date.parse(d + 'T00:00:00Z'); };
    var t0 = t(scores[0].date), t1 = t(scores[scores.length - 1].date);
    var x = function (d) { return t1 === t0 ? L + (W - L - R) / 2 : L + (t(d) - t0) / (t1 - t0) * (W - L - R); };
    var y = function (v) { return T + (hi - v) / (hi - lo) * (H - T - B); };
    var g = '';
    for (var v = lo; v <= hi; v += 100) {
      g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" class="sc-grid"/>' +
        '<text x="' + (L - 6) + '" y="' + (y(v) + 4) + '" class="sc-axis" text-anchor="end">' + v + '</text>';
    }
    TARGETS.forEach(function (v) {
      g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" class="sc-target"/>' +
        '<text x="' + (W - R) + '" y="' + (y(v) - 4) + '" class="sc-target-label" text-anchor="end">目標 ' + v + '</text>';
    });
    ORDER.slice().reverse().forEach(function (k) {
      var pts = scores.filter(function (s) { return s.kind === k; });
      if (!pts.length) return;
      var K = KINDS[k];
      if (pts.length > 1) {
        g += '<polyline fill="none" stroke="' + K.color + '" stroke-width="2.5"' + (K.est ? ' stroke-dasharray="6 4"' : '') +
          ' points="' + pts.map(function (s) { return x(s.date).toFixed(1) + ',' + y(s.total).toFixed(1); }).join(' ') + '"/>';
      }
      pts.forEach(function (s) {
        g += '<circle cx="' + x(s.date).toFixed(1) + '" cy="' + y(s.total).toFixed(1) + '" r="4.5"' + (K.est ? ' class="sc-hollow"' : '') + ' fill="' + K.color +
          '" stroke="' + K.color + '" stroke-width="2"><title>' + esc(K.label + ' ' + s.date + ' ' + s.total) + '</title></circle>';
      });
    });
    g += '<text x="' + L + '" y="' + (H - 6) + '" class="sc-axis">' + md(scores[0].date) + '</text>';
    if (t1 !== t0) g += '<text x="' + (W - R) + '" y="' + (H - 6) + '" class="sc-axis" text-anchor="end">' + md(scores[scores.length - 1].date) + '</text>';
    return '<svg class="sc-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="英語スコアの推移">' + g + '</svg>';
  }

  function legendHtml(scores) {
    return '<div class="legend">' + ORDER.filter(function (k) {
      return scores.some(function (s) { return s.kind === k; });
    }).map(function (k) {
      var K = KINDS[k];
      return '<span><svg width="22" height="10" aria-hidden="true"><line x1="1" x2="21" y1="5" y2="5" stroke="' + K.color + '" stroke-width="2.5"' +
        (K.est ? ' stroke-dasharray="5 3"' : '') + '/></svg> ' + esc(K.label) + (K.est ? '（推定）' : '') + '</span>';
    }).join('') + '<span><svg width="22" height="10" aria-hidden="true"><line x1="1" x2="21" y1="5" y2="5" class="sc-target"/></svg> 目標</span></div>';
  }

  function scoresHtml(g) {
    var scores = (g.scores || []).filter(function (s) { return KINDS[s.kind] && typeof s.total === 'number'; });
    var h = '<section class="card"><h2>英語スコア</h2>';
    if (!scores.length) return h + '<p class="muted" style="margin:0">まだスコアがありません（週次チェックインで記録されます）</p></section>';

    // 種類ごとの最新
    h += '<div class="sc-latest">' + ORDER.map(function (k) {
      var last = null;
      scores.forEach(function (s) { if (s.kind === k) last = s; });
      if (!last) return '';
      return '<div class="sc-card"><div class="sc-head">' + kindTag(k) + '</div>' +
        '<div class="sc-total">' + last.total + '</div>' +
        '<div class="sc-sub">' + esc(lr(last) || ' ') + '</div><div class="sc-sub">' + esc(last.date) + '</div></div>';
    }).join('') + '</div>';

    h += '<div class="sec-label">推移</div>' + chartSvg(scores) + legendHtml(scores);

    h += '<div class="sec-label">記録</div><table class="sc-table"><thead><tr><th>日付</th><th>種類</th><th>合計</th><th>L</th><th>R</th></tr></thead><tbody>' +
      scores.slice().reverse().map(function (s) {
        return '<tr><td>' + esc(s.date) + '</td><td>' + kindTag(s.kind) + '</td><td class="n"><b>' + s.total + '</b></td>' +
          '<td class="n">' + (s.listening == null ? '−' : s.listening) + '</td><td class="n">' + (s.reading == null ? '−' : s.reading) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<div class="gfoot" style="margin-top:8px">推定＝Scordia模試・toeic.ai の予想スコア（点線）、実＝TOEIC IP・公開テストの結果（実線）</div></section>';
    return h;
  }

  window.GradExtras = { html: function (g) { return rulesHtml(g) + scoresHtml(g); }, rules: rulesHtml, scores: scoresHtml };
})();
