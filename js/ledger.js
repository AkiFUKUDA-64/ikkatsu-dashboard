// 運用台帳（議題#060）：どのプロジェクトをどの AI が分担しているかと、いつ時点の情報か を一目で出す画面。
// ・一括管理API の ops_view（台帳 ops_ledger.json＋実績 ops_observed.json＋dashboard_state.json を id でつないだもの）を読む
// ・鮮度の札はここで毎回計算する（保存しない）。実績の時刻がないものは緑にしない。札には「◯時間前（情報源）」を添える
// ・台帳の編集は「確認した」ボタン（ledger_review：その行の reviewed_at を今日に）だけ。中身の書き換えは書き手（Muse・Claude）が API で
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var ROLE_LABEL = { design: '設計', build: '実装', run: '運用', decide: '判断' };
  var ROLE_KEYS = ['design', 'build', 'run', 'decide'];
  var SRC_LABEL = { state_last_run: 'state', file_updated: 'ファイル更新', heartbeat: '動いた記録', state_direct: 'state' };
  var KIND_LABEL = { scheduled: '定期', event: '頼まれたら', manual: '道具・開発' };
  var DEFAULTS = { green_factor: 2, late_factor: 4, review_days: 30 };
  var OBSERVED_STALE_MIN = 30;
  // 札の種類（cls は色）。order は並べる順（気にすべきものを上に）
  var TAG = {
    stale: { label: '止まっている疑い', cls: 'ol-red', order: 0 },
    late: { label: '遅れ', cls: 'ol-yellow', order: 1 },
    none: { label: '記録なし', cls: 'ol-gray', order: 2 },
    hold: { label: '判定保留', cls: 'ol-gray', order: 4 },
    ok: { label: '動いている', cls: 'ol-green', order: 5 },
    waiting: { label: '待機中', cls: 'ol-neutral', order: 6 },
    nointerval: { label: '間隔未設定', cls: 'ol-gray', order: 3 },
    stopped: { label: '停止中', cls: 'ol-gray', order: 7 },
    planned: { label: '計画', cls: 'ol-gray', order: 8 },
    retired: { label: '廃止', cls: 'ol-gray', order: 9 }
  };
  var view = null, busy = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /** ISO（時差つき）か、state の「2026-12-05T23:33:35」（JST・時差なし）をミリ秒に。読めなければ null */
  function parseTime(s) {
    if (!s) return null;
    var str = String(s).trim().replace(' ', 'T');
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) str += 'T00:00:00';
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(str)) str += '+09:00';
    var t = Date.parse(str);
    return isNaN(t) ? null : t;
  }

  function agoText(ms) {
    var min = Math.floor(ms / 60000);
    if (min < 1) return 'たった今';
    if (min < 60) return min + '分前';
    if (min < 60 * 24) return Math.floor(min / 60) + '時間前';
    return Math.floor(min / 1440) + '日前';
  }

  /** 実績の時刻と情報源。ops_observed を先に、無ければ state の last_run（observe に state_last_run があるときだけ） */
  function lastRun(item) {
    var o = item.observed;
    if (o && parseTime(o.last_run_at) != null) return { t: parseTime(o.last_run_at), src: SRC_LABEL[o.source] || String(o.source || '実績') };
    var hasState = (item.project.observe || []).some(function (x) { return x && x.type === 'state_last_run'; });
    if (hasState && item.state && parseTime(item.state.last_run) != null) return { t: parseTime(item.state.last_run), src: 'state' };
    return null;
  }

  /** 決まった間隔で動くもの（と event の見張り）の判定 */
  function byInterval(last, interval, s, now) {
    if (!last) return 'none';
    if (!interval) return 'nointerval';
    var age = (now - last.t) / 60000;
    if (age <= interval * s.green_factor) return 'ok';
    if (age <= interval * s.late_factor) return 'late';
    return 'stale';
  }

  /**
   * 1件の札を決める（頼む文 第4章）。戻り値:
   * { fresh: TAG のキー or null（manual は色なし）, last: {t, src} or null, unverified: bool, ng: bool, pendingLate: bool, used: ms or null }
   */
  function judge(item, settings, now, obsGenMs) {
    var p = item.project, s = {}, o = item.observed || {};
    Object.keys(DEFAULTS).forEach(function (k) { s[k] = Number(settings && settings[k]) || DEFAULTS[k]; });
    var last = lastRun(item), interval = Number(p.expected_interval_min) || 0, fresh = null, pendingLate = false;
    var fromObs = p.id !== 'ops_observed' && o && parseTime(o.last_run_at) != null && obsGenMs != null;
    var refNow = fromObs ? Math.max(obsGenMs, last ? last.t : 0) : now;
    if (p.status === '廃止') fresh = 'retired';
    else if (p.status === '計画') fresh = 'planned';
    else if (p.status === '停止') fresh = 'stopped';
    else if (p.status !== '稼働') fresh = 'none';
    else if (p.kind === 'scheduled') fresh = byInterval(last, interval, s, refNow);
    else if (p.kind === 'event') {
      // 見張りが動いているか（scheduled と同じ判定）。動いていれば、頼まれた仕事が max_pending_min を超えていないかを見る
      var w = interval ? byInterval(last, interval, s, refNow) : (last ? 'ok' : 'none');
      var maxPend = Number(p.max_pending_min) || 0, since = parseTime(o.pending_since);
      if (maxPend && since != null && (now - since) / 60000 > maxPend) pendingLate = true;
      if (w === 'ok' || w === 'nointerval') fresh = pendingLate ? 'late' : 'waiting';   // 頼まれていないときは緑にしない
      else fresh = w;
    }
    var rv = parseTime(p.reviewed_at);
    var unverified = (p.unverified || []).length > 0 || rv == null || (now - rv) > s.review_days * 86400000;
    return {
      fresh: fresh, last: last, unverified: unverified, ng: o.ok === false, ngNote: o.ok === false ? String(o.note || '') : '',
      pendingLate: pendingLate, used: parseTime(o.last_used_at)
    };
  }

  function roleText(p, k) {
    var v = p.roles && p.roles[k], list = Array.isArray(v) ? v : (v == null ? [] : [v]);
    var unv = (p.unverified || []).indexOf('roles.' + k) >= 0 || (p.unverified || []).indexOf('roles') >= 0;
    var names = list.length ? list.join('＋') : '—';
    return '<span class="ol-role' + (unv ? ' ol-unv' : '') + '"' + (unv ? ' title="未確認"' : '') + '><span class="ol-rk">' + ROLE_LABEL[k] + '</span>' + esc(names) + (unv ? '?' : '') + '</span>';
  }

  function badge(key) { var t = TAG[key]; return '<span class="badge ' + t.cls + '">' + t.label + '</span>'; }

  function itemHtml(item, j, now, rev) {
    var p = item.project, h = '<div class="ol-item">';
    h += '<div class="ol-top"><span class="ol-name">' + esc(p.name || p.id) + '</span>';
    h += '<span class="ol-tags">' + (j.fresh ? badge(j.fresh) : '') +
      (j.unverified ? '<span class="badge ol-check">未確認</span>' : '') +
      (j.ng ? '<span class="badge ol-ng" title="' + esc(j.ngNote) + '">前回 ng</span>' : '') + '</span></div>';
    // いつ時点か（札には必ず「◯前（情報源）」）
    var when = j.last ? agoText(now - j.last.t) + '（' + esc(j.last.src) + '）' : '実績の時刻なし';
    if (p.kind === 'manual') when = (j.last ? '最終更新 ' + when : '最終更新：記録なし');
    var meta = [when];
    if (j.used != null) meta.push('最後に使われた日 ' + agoText(now - j.used));
    if (j.pendingLate) meta.push('頼まれた仕事が ' + p.max_pending_min + '分を超えています');
    meta.push(esc(KIND_LABEL[p.kind] || p.kind) + (p.expected_interval_min ? ' ' + intervalText(p.expected_interval_min) + 'ごと' : ''));
    if (p.status !== '稼働') meta.push(esc(p.status));
    h += '<div class="ol-meta">' + meta.join('・') + '</div>';
    h += '<div class="ol-roles">' + ROLE_KEYS.map(function (k) { return roleText(p, k); }).join('') + '</div>';
    if (p.note) h += '<div class="ol-note">' + esc(p.note) + '</div>';
    if (p.replaced_by) h += '<div class="ol-note">後継：' + esc(p.replaced_by) + '</div>';
    var unvList = (p.unverified || []).filter(function (f) { return !/^roles(\.|$)/.test(f); });
    if (unvList.length) h += '<div class="ol-note">未確認の項目：' + unvList.map(esc).join('、') + '</div>';
    h += '<div class="ol-rev"><span>確認 ' + (p.reviewed_at ? esc(p.reviewed_at) + (p.reviewed_by ? '（' + esc(p.reviewed_by) + '）' : '') : 'まだ') + '</span>' +
      '<button type="button" class="btn secondary ol-ack" data-id="' + esc(p.id) + '" data-rev="' + rev + '">確認した</button></div>';
    return h + '</div>';
  }

  function intervalText(min) {
    if (min % 1440 === 0) return min / 1440 + '日';
    if (min % 60 === 0) return min / 60 + '時間';
    return min + '分';
  }

  /** 異常項目か（止まっている疑い・遅れ・稼働中の記録なし・前回 ng） */
  function isAbnormal(j) {
    return !!(j && (j.fresh === 'stale' || j.fresh === 'late' || j.fresh === 'none' || j.ng));
  }

  /** ops_observed.json の鮮度を確認（API 運用台帳.js の olObservedStatus_ と同じ基準） */
  function observedStatus(v, now) {
    var obs = v && v.observed;
    if (!obs) return { present: false, stale: false, ageMin: null, thresholdMin: OBSERVED_STALE_MIN, generatedAt: null, reason: '' };
    var s = v.settings || {};
    var greenFactor = Number(s.green_factor) || DEFAULTS.green_factor;
    var threshold = OBSERVED_STALE_MIN;
    var obsItem = (v.items || []).filter(function (it) { return it && it.project && it.project.id === 'ops_observed'; })[0];
    if (obsItem && Number(obsItem.project.expected_interval_min) > 0) {
      threshold = Math.max(30, Math.round(Number(obsItem.project.expected_interval_min) * greenFactor));
    }
    var g = parseTime(obs.generated_at);
    if (g == null) {
      return { present: true, stale: true, ageMin: null, thresholdMin: threshold, generatedAt: null,
               reason: '実績の作成時刻が不明・個別判定を保留' };
    }
    var ageMin = Math.max(0, Math.floor((now - g) / 60000));
    var stale = ageMin > threshold;
    return {
      present: true,
      stale: stale,
      ageMin: ageMin,
      thresholdMin: threshold,
      generatedAt: g,
      reason: stale ? ('最終作成 ' + agoText(now - g) + '・個別判定を保留') : ''
    };
  }

  function render() {
    var v = view, now = Date.now(), box = $('olList');
    var errs = v.errors || {};
    if (!v.ledger) {
      box.innerHTML = '<div class="error">' + esc(errs.ledger || '台帳がありません') + '</div>';
      $('olHead').innerHTML = ''; $('olExtra').innerHTML = ''; $('olExtra').classList.add('hidden');
      summary(v, null);
      return;
    }
    var obsSt = observedStatus(v, now);
    var rows = (v.items || []).map(function (it, i) { return { it: it, j: judge(it, v.settings, now, obsSt.generatedAt), i: i }; });
    var unv = rows.filter(function (r) { return r.j.unverified; }).length;
    var lastReview = rows.map(function (r) { return r.it.project.reviewed_at || ''; }).sort().pop() || '';
    var mb = $('menuLedgerBadge');

    // 実績生成そのものが止まっているときは、個別異常を誤爆させず「実績生成の停止」1件に集約する
    if (obsSt.stale) {
      if (mb) { mb.textContent = '1'; mb.classList.remove('hidden'); }
      var ageLabel = obsSt.generatedAt != null ? agoText(now - obsSt.generatedAt) : '時刻不明';
      var headStale = '<div class="ol-badbar ol-stalebar" id="olObsStaleBar">実績生成が停止しています（最終作成 ' + esc(ageLabel) + '・目安 ' + esc(obsSt.thresholdMin) + '分超）' +
        '<div class="ol-stalesub">判定材料（ops_observed.json）が古いため、個別項目の異常・差分判定を保留し 1件 に集約しています。</div></div>';
      headStale += '<div class="ol-stats"><span>台帳の最終確認日 <b>' + esc(lastReview || 'まだ') + '</b></span>' +
        '<span>未確認 <b>' + unv + '件</b></span></div>';
      headStale += '<div class="ol-counts"><span class="ol-pair"><span class="badge ol-red">実績生成停止</span><span class="ol-cnt">1</span></span>' +
        '<span class="ol-pair"><span class="badge ol-gray">判定保留</span><span class="ol-cnt">' + rows.length + '</span></span></div>';
      $('olHead').innerHTML = headStale;

      var genRaw = String((v.observed && v.observed.generated_at) || '').replace('T', ' ').slice(0, 16);
      var whenTxt = obsSt.generatedAt != null ? (esc(ageLabel) + (genRaw ? '（' + esc(genRaw) + '）' : '')) : '作成時刻なし';
      var staleCard = '<div class="ol-item ol-stale-card" id="olObsStaleCard">' +
        '<div class="ol-top"><span class="ol-name">実績生成の停止（ops_observed.json）</span>' +
        '<span class="ol-tags"><span class="badge ol-red">生成停止</span></span></div>' +
        '<div class="ol-meta">最終作成：' + whenTxt + '・許容目安：' + esc(obsSt.thresholdMin) + '分</div>' +
        '<div class="ol-note">実績ファイルの更新が止まっているため、各プロジェクトの「止まっている疑い」「遅れ」「食い違い」は誤検知防止のため保留しています。VMタイマー（muse-ops-observed）の実行状態を確認してください。</div>' +
        '</div>';
      var holdRows = rows.map(function (r) {
        var p = r.it.project, jh = Object.assign({}, r.j);
        if (p.id !== 'ops_observed' && p.status === '稼働' && p.kind !== 'manual') {
          jh.fresh = 'hold';
          jh.ng = false;
          jh.pendingLate = false;
        }
        return { it: r.it, j: jh };
      });
      var staleHtml = staleCard;
      if (holdRows.length) {
        staleHtml += '<details class="card gfold ol-fold" id="olNormalFold"><summary class="gfold-sum"><span>判定保留中の項目を表示（' + holdRows.length + '件・参考）</span></summary><div class="gfold-body">' +
          holdRows.map(function (r) { return itemHtml(r.it, r.j, now, v.ledger.rev); }).join('') + '</div></details>';
      }
      box.innerHTML = staleHtml;
      box.querySelectorAll('.ol-ack').forEach(function (b) { b.onclick = function () { ack(b.dataset.id, Number(b.dataset.rev), b); }; });
      $('olExtra').innerHTML = ''; $('olExtra').classList.add('hidden');
      summary(v, obsSt);
      return;
    }

    rows.sort(function (a, b) {
      var oa = a.j.fresh ? TAG[a.j.fresh].order : 4, ob = b.j.fresh ? TAG[b.j.fresh].order : 4;
      return oa - ob || a.i - b.i;
    });
    var badRows = rows.filter(function (r) { return isAbnormal(r.j); });
    var okRows = rows.filter(function (r) { return !isAbnormal(r.j); });
    var hasExtra = (v.not_in_ledger || []).length > 0 || (v.diffs || []).length > 0;
    var hasErr = !!errs.state || (!!errs.observed && !/まだありません/.test(errs.observed));
    var abCount = badRows.length + ((v.diffs || []).length ? 1 : 0) + ((v.not_in_ledger || []).length ? 1 : 0) + (hasErr ? 1 : 0);
    var hasAnomaly = abCount > 0;
    if (mb) { mb.textContent = hasAnomaly ? String(abCount) : ''; mb.classList.toggle('hidden', !hasAnomaly); }

    // 上：異常の有無・最終確認日・未確認の数・札ごとの数
    var counts = {};
    rows.forEach(function (r) { if (r.j.fresh) counts[r.j.fresh] = (counts[r.j.fresh] || 0) + 1; });
    var head = hasAnomaly
      ? '<div class="ol-badbar">異常があります（異常項目 ' + badRows.length + '件' + (hasExtra ? '・差分あり' : '') + '）</div>'
      : '<div class="ol-okbar">異常はありません（全 ' + rows.length + '件 正常）</div>';
    head += '<div class="ol-stats"><span>台帳の最終確認日 <b>' + esc(lastReview || 'まだ') + '</b></span>' +
      '<span>未確認 <b>' + unv + '件</b></span></div>';
    head += '<div class="ol-counts">' + Object.keys(TAG).filter(function (k) { return counts[k]; })
      .sort(function (a, b) { return TAG[a].order - TAG[b].order; })
      .map(function (k) { return '<span class="ol-pair">' + badge(k) + '<span class="ol-cnt">' + counts[k] + '</span></span>'; }).join('') + '</div>';
    $('olHead').innerHTML = head;

    // 異常のときだけ対象カードを展開表示。正常項目（および全件正常時）は初期折りたたみで場所を取らない
    var listHtml = '';
    if (!rows.length) {
      listHtml = '<div class="muted">台帳にプロジェクトがありません</div>';
    } else if (!hasAnomaly) {
      listHtml = '<details class="card gfold ol-fold" id="olNormalFold"><summary class="gfold-sum"><span>すべての項目を表示（' + rows.length + '件）</span></summary><div class="gfold-body">' +
        rows.map(function (r) { return itemHtml(r.it, r.j, now, v.ledger.rev); }).join('') + '</div></details>';
    } else {
      listHtml = badRows.map(function (r) { return itemHtml(r.it, r.j, now, v.ledger.rev); }).join('');
      if (okRows.length) {
        listHtml += '<details class="card gfold ol-fold" id="olNormalFold"><summary class="gfold-sum"><span>正常な項目を表示（' + okRows.length + '件）</span></summary><div class="gfold-body">' +
          okRows.map(function (r) { return itemHtml(r.it, r.j, now, v.ledger.rev); }).join('') + '</div></details>';
      }
    }
    box.innerHTML = listHtml;
    box.querySelectorAll('.ol-ack').forEach(function (b) { b.onclick = function () { ack(b.dataset.id, Number(b.dataset.rev), b); }; });

    // 下：台帳にないもの・食い違い（表示だけ。通知は統合管理）
    var ex = '';
    if ((v.not_in_ledger || []).length) {
      ex += '<h3 class="ol-h3">台帳にない <span class="badge ol-gray">' + v.not_in_ledger.length + '</span></h3><ul class="ol-ul">' +
        v.not_in_ledger.map(function (x) {
          var t = parseTime(x.last_run_at);
          return '<li>' + esc(x.id) + '<span class="muted">（' + esc(x.from) + (t != null ? '・' + agoText(now - t) : '') + '）</span></li>';
        }).join('') + '</ul>';
    }
    if ((v.diffs || []).length) {
      ex += '<h3 class="ol-h3">食い違い <span class="badge ol-red">' + v.diffs.length + '</span></h3><ul class="ol-ul">' +
        v.diffs.map(function (d) {
          var t = parseTime(d.first_seen);
          return '<li>' + esc(d.type || d.key) + '：' + esc(d.id || '') + '<span class="muted">（' + (t != null ? agoText(now - t) + 'から' : '') + (d.notified ? '・通知済み' : '') + '）</span></li>';
        }).join('') + '</ul>';
    }
    $('olExtra').innerHTML = ex;
    $('olExtra').classList.toggle('hidden', !ex);
    summary(v, obsSt);
  }

  function summary(v, obsSt) {
    var now = Date.now(), parts = [], e = v.errors || {};
    if (v.ledger) {
      var u = parseTime(v.ledger.updated_at);
      parts.push('台帳 rev ' + v.ledger.rev + (u != null ? '・更新 ' + agoText(now - u) + (v.ledger.updated_by ? '（' + esc(v.ledger.updated_by) + '）' : '') : ''));
    }
    if (v.observed) {
      var g = parseTime(v.observed.generated_at);
      var obsLine = '実績の作成 ' + (g != null ? agoText(now - g) : '時刻なし') +
        (obsSt && obsSt.stale ? '（生成停止・' + esc(obsSt.thresholdMin) + '分超）' : '') +
        (v.ledger && v.observed.ledger_rev_seen != null && v.observed.ledger_rev_seen !== v.ledger.rev ? '（台帳 rev ' + esc(v.observed.ledger_rev_seen) + ' を見たもの）' : '');
      parts.push(obsSt && obsSt.stale ? '<span class="ol-stale-txt">' + obsLine + '</span>' : obsLine);
    }
    var s = v.settings || DEFAULTS;
    parts.push('緑は間隔×' + esc(s.green_factor) + '以内・赤は×' + esc(s.late_factor) + '超・確認は' + esc(s.review_days) + '日ごと');
    $('olSummary').innerHTML = parts.join('<br>');
    var notes = ['observed', 'state'].filter(function (k) { return e[k]; }).map(function (k) { return esc(e[k]); });
    if (obsSt && obsSt.stale && ((v.diffs || []).length || (v.not_in_ledger || []).length)) {
      notes.push('※古い実績内の差分（食い違い ' + (v.diffs || []).length + '件・台帳にない ' + (v.not_in_ledger || []).length + '件）は実績更新まで判定を保留しています');
    }
    $('olNote').innerHTML = notes.join('<br>');
  }

  function ack(id, rev, btn) {
    if (busy) return;
    if (!window.confirm('「' + id + '」の台帳の中身（担当・状態）が今も正しいことを確かめましたか？\n確認日を今日にします。')) return;
    busy = true; btn.disabled = true; btn.textContent = '送信中…';
    window.api('ledger_review', { id: id, rev: rev }).then(function (d) {
      busy = false;
      if (d && d.ok === false) {
        if (window.App && App.note) App.note(d.conflict ? '台帳が先に更新されていました。読み直します' : '確認を記録できませんでした: ' + (d.error || ''));
        load(true);
        return;
      }
      if (window.App && App.note) App.note('確認日を今日にしました');
      load(true);
    }, function (e) {
      busy = false; btn.disabled = false; btn.textContent = '確認した';
      if (e && e.auth && window.App) { App.showLogin('ログインの期限が切れました。もう一度ログインしてください。'); return; }
      if (window.App && App.note) App.note('確認を記録できませんでした: ' + e.message);
    });
  }

  function load(force) {
    if (!view) $('olList').innerHTML = '<div class="muted">読み込み中…</div>';
    $('olSummary').textContent = '読み込み中…';
    return window.api('ops_view', {}, { force: force === true }).then(function (d) {
      view = d; render();
    }, function (err) {
      if (err && err.auth && window.App) { App.showLogin('ログインの期限が切れました。もう一度ログインしてください。'); return; }
      view = null;
      $('olHead').innerHTML = ''; $('olExtra').innerHTML = ''; $('olExtra').classList.add('hidden');
      $('olList').innerHTML = '<div class="error">運用台帳を読めませんでした</div><div class="muted ol-errd">' + esc(err && err.message || '') + '</div>';
      $('olSummary').textContent = '「更新」で読み直せます';
      $('olNote').textContent = '';
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('olReload').onclick = function () { load(true); };
  });

  window.Ledger = { open: function () { load(false); }, _judge: judge, _isAbnormal: isAbnormal, _observedStatus: observedStatus, _parse: parseTime, _ago: agoText, TAG: TAG };
})();
