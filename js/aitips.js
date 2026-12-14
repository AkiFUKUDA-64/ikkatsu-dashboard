// AI活用カード：☰「AI活用」の 判定 / 保留 / 採用 / 不採用。
// ・判定：未判定カードを自分向け度の高い順に1枚ずつ。左=採用、右=不採用、上=保留（3回目に出たカードは上なし）
//   タップで裏返す（メリット・デメリット・元リンク）。戻すボタンで何枚でも戻せる。下に残り枚数
//   PC：判定タブを開いている間だけ ← → ↑ で判定、Z で戻す（入力欄に入力中は効かない）
// ・判定はすぐ次のカードへ進め、送信は裏で1件ずつ順に送る（失敗したらそのカードを先頭に戻して知らせる）
// ・採用したら裏で Gemini の実装メモを作らせる（待たない）
// ・一覧：タグで絞り込み・文字検索。採用は「会議に出す」で会議画面の発議フォームを下書き入りで開くだけ（送るのは本人の発議ボタン）
// ・採用一覧（v34〜）：Gemini が付けたテーマごとにまとめて出す（同じテーマ＝まとめ候補）。チェックで複数選び「まとめて会議に出す」
//   → 確認画面1つ（枚数・タイトル・会議に聞くこと。開くときに体制プロフィールで1回だけ再確認）→「送る」で確定（戻せない）。
//   6枚以上は「多めなので分けてもいいよ」。まとめ1回＝1日5件枠の1件
// ・「導入済みかも」のフラグ（理由付き）：「もう使ってる」で消して元リンクだけ残す（導入数に入れない）／「まだ使ってない」でフラグだけ消す
// ・「導入済みかも」タブ（v35〜）：収集の要約と同じ Gemini 呼び出しで「もう使っているものと同じ」と判断されたカード（判定の山には入らない）。
//   理由を出し、「判定に戻す」／「もう使ってる」（消して元リンクとタイトルだけ残す）。30日そのままだと消える。タブに件数バッジ
// ・カードの中身は外部の投稿なので、画面に出すときは必ず esc() を通す。リンクは https のものだけ
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var TAGS = ['Muse', 'Claude', 'Gemini'];
  var data = null;           // サーバーの最新（ai_tips）
  var queue = [];            // 判定画面の残り（先頭が今のカード）
  var undoStack = [];        // 戻す用：{card, d, done: Promise<at>}
  var chain = Promise.resolve();
  var tab = 'judge';
  var filt = { hold: { tag: '', q: '' }, adopt: { tag: '', q: '' }, reject: { tag: '', q: '' }, maybe: { tag: '', q: '' } };
  var proposeId = null;      // 会議フォームに下書きを入れたカード
  var picked = {};           // 採用一覧で選んだカード（id → true）
  var bundle = null;         // 確認画面の中身 {ids, items, title, ask, left, recheck, out:{id:1}, busy, loading}
  var backfillTried = false; // テーマ・導入済み判定の後付けは画面を開いている間に1回だけ頼む

  function e(s) { return window.esc ? esc(s) : String(s); }
  function link(u, text) {
    return /^https:\/\//.test(u || '') ? '<a href="' + e(u) + '" target="_blank" rel="noopener noreferrer">' + e(text || '元の投稿を開く') + '</a>' : '';
  }
  function tagsHtml(c) { return (c.tags || []).map(function (t) { return '<span class="ait-tag ait-' + e(t.toLowerCase()) + '">' + e(t) + '</span>'; }).join(''); }
  function stars(n) { n = Math.round(n || 0); return '<span class="ait-score" title="自分向け度 ' + n + '/5">' + '★★★★★'.slice(0, n) + '<i>' + '★★★★★'.slice(n) + '</i></span>'; }
  function msg(text, cls) { var m = $('aitMsg'); m.className = 'ait-msg ' + (cls || 'muted'); m.textContent = text; m.classList.toggle('hidden', !text); }

  // ---------- 読み込み ----------
  function load(force) {
    if (!force && data) { render(); return; }
    $('aitSummary').textContent = '読み込み中…';
    api('ai_tips', {}, { force: !!force }).then(function (d) {
      data = d;
      // 送信待ち・送信中の判定は、サーバー側がまだ未判定でも残りに入れない
      var busy = {}; undoStack.forEach(function (h) { if (!h.settled) busy[h.card.id] = 1; });
      queue = d.judge.filter(function (c) { return !busy[c.id]; });
      d.maybe = d.maybe || [];
      var have = {}; d.adopt.forEach(function (c) { have[c.id] = 1; });
      Object.keys(picked).forEach(function (id) { if (!have[id]) delete picked[id]; });
      render();
      // テーマ・導入済み判定の後付け（採用カード）と、判定前のカードの導入済みかもの判定（1回だけ）。画面を開いている間に1回だけ頼む
      if ((d.needCheck || d.needMaybe) && !backfillTried) {
        backfillTried = true;
        api('ai_tips_backfill', {}).then(function (r) { if (r && r.done) load(true); }, function () {});
      }
    }, function (err) {
      if (err.auth && window.App) { App.showLogin('ログインの期限が切れました。もう一度ログインしてください。'); return; }
      $('aitSummary').textContent = '';
      msg('読み込みに失敗しました: ' + err.message, 'error');
    });
  }

  function summary() {
    if (!data) return '';
    var s = '判定待ち ' + queue.length + '件・保留 ' + data.hold.length + '件・採用 ' + data.adopt.length + '件・不採用 ' + data.reject.length + '件' +
      (data.maybe.length ? '・導入済みかも ' + data.maybe.length + '件' : '');
    if (data.pendingSummary) s += '（要約待ち ' + data.pendingSummary + '件）';
    var r = data.lastRun;
    if (r) s += '\n最後の収集: ' + (r.at || '').replace('T', ' ').slice(5, 16) + '（' + ({ ok: '成功', none: '該当なし', fail: '失敗' }[r.status] || r.status) + '）';
    return s + '　' + data.checkedAt + ' 時点';
  }

  function render() {
    $('aitSummary').textContent = summary();
    var mb = $('aitMaybeBadge'), mn = data ? data.maybe.length : 0;
    mb.textContent = mn; mb.classList.toggle('hidden', !mn);
    $('aitJudgeTab').classList.toggle('hidden', tab !== 'judge');
    $('aitListTab').classList.toggle('hidden', tab === 'judge');
    if (tab === 'judge') renderJudge(); else renderList(tab);
    renderPickBar();
    syncLock();
  }

  // ---------- 判定 ----------
  function renderJudge() {
    var c = queue[0], box = $('aitStack');
    $('aitLeft').textContent = data ? '残り ' + queue.length + '枚' : '';
    $('aitUndo').disabled = undoStack.length === 0;
    if (!data) { box.innerHTML = '<div class="ait-empty muted">読み込み中…</div>'; setBtns(null); return; }
    if (!c) { box.innerHTML = '<div class="ait-empty"><b>判定待ちのカードはありません</b><div class="muted">新しいカードは毎朝7時の収集のあとに届きます</div></div>'; setBtns(null); return; }
    box.innerHTML =
      '<div class="ait-card" id="aitCard" tabindex="0" aria-label="カード。タップで裏返す">' +
        '<div class="ait-face ait-front">' +
          '<div class="ait-top">' + tagsHtml(c) + (c.returned ? '<span class="ait-badge">保留から ' + (c.dec.holdCount + 1) + '回目</span>' : '') + stars(c.score) + '</div>' +
          '<h3>' + e(c.title) + '</h3>' +
          '<div class="ait-likes">♥ ' + e(c.likes) + (c.similar ? '　似た投稿 ' + e(c.similar) + '件' : '') + (c.source === 'official' ? '　公式' : c.source === 'manual' ? '　手動追加' : '') + '</div>' +
          '<div class="ait-fit" id="aitFront">' + segsHtml(slice(frontSegs(c), 0, Infinity)) + '</div>' +
          '<div class="ait-hint muted" id="aitHint">タップで裏返す</div>' +
        '</div>' +
        '<div class="ait-face ait-back">' +
          '<div class="ait-fit" id="aitBack">' + backHtml(c, [], Infinity, Infinity) + '</div>' +
          '<div class="ait-links">' + link(c.url, c.origText ? '元の投稿を開く' : undefined) + (c.noteUrl ? '　' + link(c.noteUrl, 'note を開く') : '') + '</div>' +
          '<div class="ait-meta muted">' + e(c.author) + '　' + e((c.postedAt || '').replace('T', ' ').slice(0, 16)) + '　#' + e(c.serial) + '</div>' +
        '</div>' +
        '<div class="ait-stamp" id="aitStamp"></div>' +
      '</div>';
    setBtns(c);
    bindDrag($('aitCard'), c);
    fitJudge();
  }

  // ---------- 表と裏に収める（カードの中はスクロールさせない：上スワイプ＝保留とぶつかるため） ----------
  // 表：見出し＋まとめ全文（海外の投稿は＋日本語訳）。入らなければ文字を少し小さく（15→13px）、それでも入らない分は裏の先頭へ続ける。
  // 裏：表のつづき・メリット・デメリット・原文。入らなければ 12px まで小さくし、それでも入らなければ原文→訳のつづきの順に短くし、
  // メリット・デメリットを1行ずつに詰め、最後に 11px。まとめはそれでも入らないとき（画面がとても小さく、まとめが特に長い）だけ切って、一覧で全文と書く。
  var FRONT_FONTS = [15, 14, 13], BACK_FONTS = [15, 14, 13, 12];
  var LANGS = { en: '英語', zh: '中国語', ko: '韓国語', es: 'スペイン語', fr: 'フランス語', de: 'ドイツ語', pt: 'ポルトガル語', it: 'イタリア語', ru: 'ロシア語', id: 'インドネシア語', vi: 'ベトナム語', th: 'タイ語', hi: 'ヒンディー語', ar: 'アラビア語' };
  function frontSegs(c) {
    var segs = [{ k: 'sum', label: '', text: c.content || '' }];
    if (c.textJa) segs.push({ k: 'tr', label: '投稿の訳' + (LANGS[c.lang] ? '（' + LANGS[c.lang] + 'から）' : ''), text: c.textJa });
    return segs;
  }
  function segsLen(segs) { return segs.reduce(function (n, x) { return n + x.text.length; }, 0); }
  /** 全体の a〜b 文字目だけの断片にする。cont：途中から始まる、cut：途中で終わる */
  function slice(segs, a, b) {
    var out = [], pos = 0;
    segs.forEach(function (x) {
      var s0 = pos, s1 = pos + x.text.length; pos = s1;
      var from = Math.max(a, s0), to = Math.min(b, s1);
      if (to > from || (x.text.length === 0 && a <= s0 && s0 < b)) out.push({ k: x.k, label: x.label, text: x.text.slice(from - s0, to - s0), cont: from > s0, cut: to < s1 });
    });
    return out;
  }
  function segsHtml(pieces, contNote) {
    return pieces.map(function (x) {
      var lab = x.label || (x.cont && contNote ? 'まとめ' : '');
      return '<div class="ait-seg ait-seg-' + x.k + '">' + (lab ? '<div class="ait-lab">' + e(lab) + (x.cont && contNote ? '（表のつづき）' : '') + '</div>' : '') +
        '<p>' + e(x.text) + (x.cut ? '…' : '') + '</p></div>';
    }).join('');
  }
  function listHtml(a) { return (a || []).map(function (x) { return '<li>' + e(x) + '</li>'; }).join('') || '<li class="muted">なし</li>'; }
  /** 裏の中身。rest：表から続く断片。origN：原文を何文字出すか（0 なら原文の欄ごと出さない）。trN：訳のつづきを何文字まで出すか */
  function backHtml(c, rest, origN, trN, compact, sumN) {
    var r = rest.map(function (x) { return x.k === 'tr' && x.text.length > trN ? Object.assign({}, x, { text: x.text.slice(0, trN), cut: true }) : x; });
    r = r.filter(function (x) { return x.k !== 'tr' || x.text.length; });
    if (sumN != null) r = r.filter(function (x) { return x.k === 'sum'; }).map(function (x) { return Object.assign({}, x, { text: x.text.slice(0, sumN), cut: true }); });
    var o = c.origText || '', on = Math.min(o.length, origN);
    var md = compact
      ? '<p class="ait-mdline"><b>メリット</b> ' + e((c.merits || []).join('／') || 'なし') + '</p><p class="ait-mdline"><b>デメリット</b> ' + e((c.demerits || []).join('／') || 'なし') + '</p>'
      : '<h4>メリット</h4><ul>' + listHtml(c.merits) + '</ul><h4>デメリット</h4><ul>' + listHtml(c.demerits) + '</ul>';
    return segsHtml(r, true) + (sumN != null ? '<p class="ait-cutnote">（長いのでここまで。判定のあと、保留・採用・不採用の一覧で全文が読めます）</p>' : '') + md +
      (o && on > 0 ? '<div class="ait-seg ait-orig"><div class="ait-lab">原文</div><p lang="' + e(c.lang || '') + '">' + e(o.slice(0, on)) +
        (on < o.length ? '…（つづきは元の投稿で）' : '') + '</p></div>' : '');
  }
  function fits(el) { return el.scrollHeight <= el.clientHeight + 1; }
  /** fn(k) が入る最大の k（0〜max）。fn は el の中身を k で作り直す */
  function maxFit(el, max, fn) {
    var lo = 0, hi = max;
    while (lo < hi) { var mid = Math.ceil((lo + hi) / 2); fn(mid); if (fits(el)) lo = mid; else hi = mid - 1; }
    fn(lo);
    return lo;
  }
  /** 切れ目を文の終わり（。！？改行）に寄せる（40字まで戻る） */
  function niceCut(segs, k) {
    var all = segs.map(function (x) { return x.text; }).join('');
    for (var i = k; i > Math.max(0, k - 40); i--) if (/[。．！？!?\n]/.test(all.charAt(i - 1))) return i;
    return k;
  }
  /** カードの高さを画面に合わせる：カード・ボタン・戻すの行が見え、下の「手動追加」が少しのぞく高さ（300〜560px） */
  function sizeCard() {
    var card = $('aitCard'), stack = $('aitStack'), under = document.querySelector('#aitJudgeTab .ait-under');
    if (!card || !stack.offsetParent || !under) return false;
    var sr = stack.getBoundingClientRect(), below = under.getBoundingClientRect().bottom - sr.bottom;
    var h = Math.round(Math.max(300, Math.min(560, window.innerHeight - (sr.top + window.pageYOffset) - below - 52)));
    card.style.height = h + 'px'; stack.style.minHeight = h + 'px';
    return true;
  }
  function fitJudge() {
    var c = queue[0], F = $('aitFront'), B = $('aitBack');
    if (!c || !F || !B || !sizeCard() || !F.clientHeight) return;
    var segs = frontSegs(c), total = segsLen(segs), cut = total, i;
    for (i = 0; i < FRONT_FONTS.length; i++) {
      F.style.fontSize = FRONT_FONTS[i] + 'px';
      F.innerHTML = segsHtml(slice(segs, 0, total));
      if (fits(F)) break;
    }
    if (!fits(F)) {
      cut = maxFit(F, total, function (k) { F.innerHTML = segsHtml(slice(segs, 0, k)); });
      cut = niceCut(segs, cut);
      F.innerHTML = segsHtml(slice(segs, 0, cut));
    }
    $('aitHint').textContent = cut < total ? 'つづきは裏に（タップで裏返す）' : 'タップで裏返す';
    $('aitHint').classList.toggle('ait-hint-more', cut < total);
    var rest = cut < total ? slice(segs, cut, total) : [];
    var olen = (c.origText || '').length, trLen = rest.reduce(function (n, x) { return x.k === 'tr' ? n + x.text.length : n; }, 0);
    for (i = 0; i < BACK_FONTS.length; i++) {
      B.style.fontSize = BACK_FONTS[i] + 'px';
      B.innerHTML = backHtml(c, rest, Infinity, Infinity);
      if (fits(B)) return;
    }
    // 短くする順：原文を頭の数行（ORIG_MIN 字）まで → 訳のつづき → メリット・デメリットを1行ずつ → 原文の欄を外す → まとめ（最後の手段）
    // 原文・訳の全文は「元の投稿を開く」と一覧で読める
    var ORIG_MIN = Math.min(olen, 90), sumLen = rest.reduce(function (n, x) { return x.k === 'sum' ? n + x.text.length : n; }, 0);
    var at = function (o, t, cp) { B.innerHTML = backHtml(c, rest, o, t, cp); return fits(B); };
    if (olen && maxFit(B, olen, function (k) { B.innerHTML = backHtml(c, rest, k, Infinity); }) >= ORIG_MIN && fits(B)) return;
    if (at(ORIG_MIN, Infinity)) return;
    if (trLen && maxFit(B, trLen, function (k) { B.innerHTML = backHtml(c, rest, ORIG_MIN, k); }) > 0 && fits(B)) return;
    if (at(ORIG_MIN, 0)) return;
    if (at(ORIG_MIN, 0, true)) return;
    if (at(0, 0, true)) return;
    B.style.fontSize = '11px';
    if (at(0, 0, true)) return;
    maxFit(B, sumLen, function (k) { B.innerHTML = backHtml(c, rest, 0, 0, true, k); });
  }
  var fitTimer = null;
  window.addEventListener('resize', function () { clearTimeout(fitTimer); fitTimer = setTimeout(function () { if (isJudgeOpen()) fitJudge(); }, 150); });

  // ---------- 判定画面ではページを動かさない（iPhone Safari・ホーム画面アプリ） ----------
  // カード・ボタン・タブなどに触れて動かしてもページはスクロールしない（指の動きはカードだけが受ける）。
  // 例外：下の「手動追加」・まとめの欄（少しのぞかせている）から始めた指、メニュー、確認の窓。ここだけはページ／窓の中を動かせる。
  var lockOn = false;
  var SCROLL_OK = '#menu, #confirmBox, #aitBundleBox, #aitAdd, .ait-foot';
  document.addEventListener('touchmove', function (ev) {
    if (!lockOn || !ev.cancelable) return;
    var t = ev.target;
    if (t && t.closest && t.closest(SCROLL_OK) && !t.closest('#aitCard')) return;
    ev.preventDefault();
  }, { passive: false });
  function syncLock() {
    var on = isJudgeOpen();
    if (on === lockOn) return;
    lockOn = on;
    document.documentElement.classList.toggle('ait-lock', on);
    if (on) { window.scrollTo(0, 0); fitJudge(); }
  }

  function setBtns(c) {
    $('aitNo').disabled = $('aitYes').disabled = !c;
    $('aitHold').disabled = !c || c.noHold;
    $('aitHold').title = c && c.noHold ? '3回目なので保留できません' : '保留（7日後にまた出ます）';
    $('aitNoHoldNote').classList.toggle('hidden', !(c && c.noHold));
  }

  var LABEL = { adopt: '採用', reject: '不採用', hold: '保留' };
  function decide(d) {
    var c = queue[0];
    if (!c) return;
    if (d === 'hold' && c.noHold) { msg('このカードは3回目なので保留できません。左右どちらかで決めてください', 'error'); return; }
    queue.shift();
    var h = { card: c, d: d, settled: false };
    h.done = chain = chain.then(function () {
      return api('ai_tips_decide', { id: c.id, d: d });
    }).then(function (r) {
      h.settled = true;
      if (!r.ok) throw new Error(r.error);
      move(c, d, r.entry);
      if (r.needMemo) api('ai_tips_memo', { id: c.id }).then(function (m) {
        if (m && m.ok) { if (m.entry) c.dec = m.entry; else c.dec.memo = m.memo; if (tab === 'adopt') render(); }
      }, function () {});
      return r.entry.at;
    }).catch(function (err) {
      h.settled = true;
      var i = undoStack.indexOf(h); if (i >= 0) undoStack.splice(i, 1);
      if (!r_gone(err)) queue.unshift(c);
      msg('「' + c.title + '」の' + LABEL[d] + 'を記録できませんでした: ' + err.message, 'error');
      if (tab === 'judge') renderJudge();
      return null;
    });
    undoStack.push(h);
    msg(LABEL[d] + 'しました（Z または「戻す」で取り消し）', 'muted');
    renderJudge();
  }
  function r_gone(err) { return /もうありません/.test(err && err.message || ''); }

  /** 判定結果を手元の一覧へ反映する（読み直さない） */
  function move(c, d, entry) {
    if (!data) return;
    ['hold', 'adopt', 'reject', 'maybe'].forEach(function (k) { data[k] = data[k].filter(function (x) { return x.id !== c.id; }); });
    c.dec = entry || { d: '', holdCount: 0 };
    c.noHold = c.dec.holdCount >= 2; c.returned = false;
    if (d === 'hold') data.hold.unshift(c);
    if (d === 'adopt') data.adopt.push(c);
    if (d === 'reject') data.reject.unshift(c);
    $('aitSummary').textContent = summary();
  }

  function undo() {
    var h = undoStack.pop();
    if (!h) return;
    msg('戻しています…', 'muted');
    h.done.then(function (at) {
      if (!at) return null;   // 送れていなかった（先頭に戻し済み）
      return api('ai_tips_undo', { id: h.card.id, at: at }).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        move(h.card, '', r.entry);
        h.card.noHold = (r.entry.holdCount || 0) >= 2;
        h.card.returned = r.entry.d === 'hold';
        queue = queue.filter(function (x) { return x.id !== h.card.id; });
        queue.unshift(h.card);
        msg('「' + h.card.title + '」を戻しました', 'ok');
        if (tab === 'judge') renderJudge();
      });
    }).catch(function (err) {
      msg('戻せませんでした: ' + err.message, 'error');
    });
    renderJudge();
  }

  // スワイプ（指・マウス共通）。動きが小さければタップ＝裏返す
  function bindDrag(el, c) {
    var sx = 0, sy = 0, dx = 0, dy = 0, down = false, moved = false;
    var stamp = $('aitStamp');
    function dir() {
      if (Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'adopt' : 'reject';
      if (dy < -90 && Math.abs(dy) > Math.abs(dx) && !c.noHold) return 'hold';
      return '';
    }
    el.addEventListener('pointerdown', function (ev) {
      if (ev.target.closest('a')) return;
      down = true; moved = false; sx = ev.clientX; sy = ev.clientY; dx = dy = 0;
      el.setPointerCapture(ev.pointerId); el.classList.add('drag');
    });
    el.addEventListener('pointermove', function (ev) {
      if (!down) return;
      dx = ev.clientX - sx; dy = Math.min(ev.clientY - sy, 40);
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) moved = true;
      el.style.transform = 'translate(' + dx + 'px,' + dy + 'px) rotate(' + (dx / 20) + 'deg)';
      var d = dir();
      stamp.textContent = d ? LABEL[d] : ''; stamp.className = 'ait-stamp ' + d;
    });
    function end() {
      if (!down) return;
      down = false; el.classList.remove('drag');
      var d = dir();
      if (d) {
        el.style.transform = 'translate(' + (d === 'adopt' ? -600 : d === 'reject' ? 600 : 0) + 'px,' + (d === 'hold' ? -600 : dy) + 'px)';
        el.style.opacity = '0';
        setTimeout(function () { decide(d); }, 160);
      } else {
        el.style.transform = ''; stamp.textContent = ''; stamp.className = 'ait-stamp';
        if (!moved) el.classList.toggle('flip');
      }
    }
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', function () { moved = true; dx = dy = 0; end(); });
    el.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); el.classList.toggle('flip'); } });
  }

  // PC のキーボード：判定タブを開いているときだけ
  document.addEventListener('keydown', function (ev) {
    if (!isJudgeOpen() || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    var t = ev.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (!$('confirmBox').classList.contains('hidden')) return;
    var k = ev.key;
    if (k === 'ArrowLeft') { ev.preventDefault(); decide('adopt'); }
    else if (k === 'ArrowRight') { ev.preventDefault(); decide('reject'); }
    else if (k === 'ArrowUp') { ev.preventDefault(); decide('hold'); }
    else if (k === 'z' || k === 'Z') { ev.preventDefault(); undo(); }
  });
  function isJudgeOpen() {
    return tab === 'judge' && !$('aiPage').classList.contains('hidden') && !$('sub').classList.contains('hidden');
  }

  // ---------- 一覧（保留・採用・不採用） ----------
  function renderList(kind) {
    var f = filt[kind], all = data ? data[kind] : [];
    $('aitListTitle').textContent = { hold: '保留', adopt: '採用', reject: '不採用', maybe: '導入済みかも' }[kind];
    $('aitTagFilter').innerHTML = ['', 'Muse', 'Claude', 'Gemini'].map(function (t) {
      return '<button type="button" data-t="' + t + '" class="' + (f.tag === t ? 'on' : '') + '">' + (t || 'すべて') + '</button>';
    }).join('');
    $('aitTagFilter').querySelectorAll('button').forEach(function (b) { b.onclick = function () { f.tag = b.dataset.t; renderList(kind); }; });
    var q = $('aitSearch'); if (q.value !== f.q) q.value = f.q;
    var words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
    var list = all.filter(function (c) {
      if (f.tag && (c.tags || []).indexOf(f.tag) < 0) return false;
      var hay = [c.title, c.content, c.author, (c.merits || []).join(' '), (c.demerits || []).join(' '), c.dec && c.dec.memo, c.dec && c.dec.theme].join(' ').toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    });
    var head = '';
    if (kind === 'adopt') { renderAdopt(list, all); return; }
    if (kind === 'hold') head = '<div class="muted small-note">保留は7日たつと判定に戻ります（3回目は保留できません）</div>';
    if (kind === 'reject') head = '<div class="muted small-note">不採用は30日で消えます</div>';
    if (kind === 'maybe') head = '<div class="muted small-note">Gemini が「もう使っているものと同じ」と判断したカードです（判定の山には入りません）。違っていたら「判定に戻す」。30日そのままだと消えます</div>';
    $('aitList').innerHTML = head + (list.length ? list.map(function (c) {
      var d = c.dec || {}, extra = '';
      if (kind === 'hold') extra = '<div class="muted">判定に戻る日: ' + e((d.holdUntil || '').slice(0, 10)) + '（保留 ' + e(d.holdCount) + '回目）</div>';
      if (kind === 'maybe') {
        extra = '<div class="ait-flag"><b>何と同じと思ったか</b><div>' + e(c.maybeWhy || '') + '</div>' +
          '<div><button type="button" class="btn small" data-act="mback" data-id="' + e(c.id) + '">判定に戻す</button>' +
          '<button type="button" class="btn secondary small" data-act="mused" data-id="' + e(c.id) + '">もう使ってる</button></div></div>';
        return rowHtml(c, kind, extra, '<span class="ait-badge warn">導入済みかも</span>', true);
      }
      return rowHtml(c, kind, extra, '');
    }).join('') : '<section class="card muted">' + (all.length ? '条件に合うカードはありません' : 'まだありません') + '</section>');
    bindList(kind);
  }

  function rowHtml(c, kind, extra, badges, noReset) {
    var d = c.dec || {};
    return '<details class="card ait-row" data-id="' + e(c.id) + '"><summary><div class="ait-top">' + tagsHtml(c) + badges + stars(c.score) + '</div><b>' + e(c.title) + '</b>' +
      '<div class="muted ait-rowmeta">♥ ' + e(c.likes) + '　' + (kind === 'maybe' ? e((c.maybeSince || '').slice(0, 10)) + ' から導入済みかも'
        : e((d.at || '').slice(0, 10)) + ' 判定') + '　#' + e(c.serial) + '</div>' +
      (kind === 'maybe' && c.maybeWhy ? '<div class="ait-why">' + e(c.maybeWhy) + '</div>' : '') + '</summary>' +
      '<p class="ait-body full">' + e(c.content) + '</p>' +
      (c.textJa ? '<div class="ait-lab">投稿の訳</div><p class="ait-body full">' + e(c.textJa) + '</p>' +
        (c.origText ? '<details class="ait-origd"><summary>原文</summary><p class="ait-body full" lang="' + e(c.lang || '') + '">' + e(c.origText) + '</p></details>' : '') : '') +
      '<div class="ait-md"><b>メリット</b><ul>' + c.merits.map(function (x) { return '<li>' + e(x) + '</li>'; }).join('') + '</ul>' +
      '<b>デメリット</b><ul>' + c.demerits.map(function (x) { return '<li>' + e(x) + '</li>'; }).join('') + '</ul></div>' +
      '<div class="ait-links">' + link(c.url) + (c.noteUrl ? '　' + link(c.noteUrl, 'note を開く') : '') + '</div>' + extra +
      (noReset ? '' : '<button type="button" class="btn secondary small" data-act="reset" data-id="' + e(c.id) + '">判定に戻す</button>') + '</details>';
  }

  function bindList(kind) {
    $('aitList').querySelectorAll('button[data-act]').forEach(function (b) {
      b.onclick = function () { listAction(kind, b.dataset.act, b.dataset.id, b); };
    });
  }

  function adoptDays(c) { return Number(c.adoptDays) || 0; }   // サーバーの時計で数える（朝の通知の「採用のまま7日以上」と同じ）

  /** 採用一覧：テーマごと（採用した順）。チェックで選んで「まとめて会議に出す」 */
  function renderAdopt(list, all) {
    var left = data ? data.proposeLeft : 0, groups = [], byTheme = {}, waitNo = 0;
    list.forEach(function (c) {
      var t = (c.dec && c.dec.theme) || '';
      if (!byTheme[t]) { byTheme[t] = { theme: t, cards: [] }; if (t) groups.push(byTheme[t]); }
      byTheme[t].cards.push(c);
    });
    if (byTheme['']) groups.push(byTheme['']);
    var head = head0() + '<div class="muted small-note">同じテーマはまとめ候補です。チェックで選んで「まとめて会議に出す」（1枚でも出せます）</div>';
    var html = groups.map(function (g) {
      var ids = g.cards.map(function (c) { return c.id; }), allOn = ids.every(function (id) { return picked[id]; });
      return '<div class="ait-group"><div class="ait-ghead"><span class="ait-theme' + (g.theme ? '' : ' none') + '">' + e(g.theme || 'テーマなし（付けるまで少し待つか「作る」）') + '</span>' +
        '<span class="muted">' + g.cards.length + '枚</span>' +
        (g.cards.length > 1 ? '<button type="button" class="linkbtn" data-gpick="' + e(g.theme) + '">' + (allOn ? '選ぶのをやめる' : 'このテーマをまとめて選ぶ') + '</button>' : '') + '</div>' +
        g.cards.map(function (c) {
          var d = c.dec || {}, days = adoptDays(c), badges = '';
          if (d.maybe) badges += '<span class="ait-badge warn">導入済みかも</span>';
          if (days >= 7) badges += '<span class="ait-badge">採用から' + days + '日</span>';
          if (!left) { waitNo++; badges += '<span class="ait-badge">会議待ち ' + waitNo + '番目</span>'; }
          var extra = (d.maybe ? '<div class="ait-flag"><b>導入済みかも</b>：' + e(d.maybeWhy || '体制に似たものがあります') +
              '<div><button type="button" class="btn small" data-act="used1" data-id="' + e(c.id) + '">もう使ってる</button>' +
              '<button type="button" class="btn secondary small" data-act="notused" data-id="' + e(c.id) + '">まだ使ってない</button></div></div>' : '') +
            '<div class="ait-memo"><b>実装メモ（Gemini の下書き）</b>' +
            (d.memo ? '<pre>' + e(d.memo) + '</pre>' : '<div class="muted">' + (d.memoErr ? '作れませんでした: ' + e(d.memoErr) : '作成中か、まだありません') + '</div>') +
            '<button type="button" class="btn secondary small" data-act="memo" data-id="' + e(c.id) + '">' + (d.memo ? '作り直す' : '作る') + '</button></div>' +
            '<button type="button" class="btn secondary small" data-act="propose" data-id="' + e(c.id) + '"' + (left ? '' : ' disabled') + '>' + (left ? '1枚だけ下書きを開く（直してから発議）' : '今日はあと0件') + '</button>' +
            (d.maybe ? '' : '<button type="button" class="btn secondary small" data-act="used" data-id="' + e(c.id) + '">もう使ってる</button>');
          return '<div class="ait-pickrow"><label class="ait-pick" title="まとめて会議に出すカードに選ぶ"><input type="checkbox" data-pick="' + e(c.id) + '"' + (picked[c.id] ? ' checked' : '') + '></label>' +
            rowHtml(c, 'adopt', extra, badges) + '</div>';
        }).join('') + '</div>';
    }).join('');
    $('aitList').innerHTML = head + (list.length ? html : '<section class="card muted">' + (all.length ? '条件に合うカードはありません' : 'まだありません') + '</section>');
    bindList('adopt');
    // 選んでも一覧は描き直さない（開いているカードが閉じないように）。チェックとテーマの見出しだけ合わせる
    var sync = function () {
      $('aitList').querySelectorAll('input[data-pick]').forEach(function (x) { x.checked = !!picked[x.dataset.pick]; });
      $('aitList').querySelectorAll('button[data-gpick]').forEach(function (b) {
        b.textContent = byTheme[b.dataset.gpick].cards.every(function (c) { return picked[c.id]; }) ? '選ぶのをやめる' : 'このテーマをまとめて選ぶ';
      });
      renderPickBar();
    };
    $('aitList').querySelectorAll('input[data-pick]').forEach(function (x) {
      x.onchange = function () { if (x.checked) picked[x.dataset.pick] = true; else delete picked[x.dataset.pick]; sync(); };
    });
    $('aitList').querySelectorAll('button[data-gpick]').forEach(function (b) {
      b.onclick = function () {
        var g = byTheme[b.dataset.gpick], on = !g.cards.every(function (c) { return picked[c.id]; });
        g.cards.forEach(function (c) { if (on) picked[c.id] = true; else delete picked[c.id]; });
        sync();
      };
    });
  }
  function head0() {
    var left = data ? data.proposeLeft : 0;
    return '<div class="ait-quota ' + (left ? '' : 'zero') + '">AI活用から会議に出せるのは1日' + (data ? data.proposeLimit : 5) + '件まで（まとめても1件）：<b>今日はあと' + left + '件</b>' + (left ? '' : '（残りは会議待ち）') + '</div>';
  }

  function pickedIds() { return data ? data.adopt.filter(function (c) { return picked[c.id]; }).map(function (c) { return c.id; }) : []; }

  function renderPickBar() {
    var bar = $('aitPickBar'), ids = pickedIds(), left = data ? data.proposeLeft : 0;
    bar.classList.toggle('hidden', tab !== 'adopt' || !ids.length);
    if (tab !== 'adopt' || !ids.length) return;
    bar.innerHTML = '<div class="ait-pbtext"><b>' + ids.length + '枚</b>選んでいます' + (ids.length >= 6 ? '<div class="ait-many">多めなので分けてもいいよ</div>' : '') + '</div>' +
      '<button type="button" class="btn secondary small" id="aitPickClear">選ぶのをやめる</button>' +
      '<button type="button" class="btn small" id="aitPickGo"' + (left ? '' : ' disabled') + '>' + (left ? 'まとめて会議に出す' : '今日はあと0件') + '</button>';
    $('aitPickClear').onclick = function () { picked = {}; render(); };
    $('aitPickGo').onclick = openBundle;
  }

  // ---------- まとめて会議に出す：確認画面 ----------
  function openBundle() {
    var ids = pickedIds();
    if (!ids.length) return;
    bundle = { ids: ids, items: [], out: {}, recheck: {}, busy: false, loading: true, title: '', ask: '', left: data.proposeLeft };
    $('aitBundleBox').classList.remove('hidden');
    renderBundle('体制プロフィールで、もう使っていないかを確かめています…');
    api('ai_tips_bundle_draft', { ids: ids, check: true }).then(function (r) {
      if (!bundle) return;
      if (!r.ok) throw new Error(r.error);
      bundle.items = r.items; bundle.title = r.title; bundle.ask = r.ask; bundle.left = r.left; bundle.loading = false;
      r.items.forEach(function (x) { if (x.recheck) bundle.recheck[x.id] = x.recheck; });
      renderBundle(r.rechecked ? '' : '体制プロフィールでの再確認はできませんでした（' + (r.recheckErr || '理由不明') + '）。このまま送れます');
    }).catch(function (err) {
      if (!bundle) return;
      bundle.loading = false; bundle.failed = true;
      renderBundle('', '確認画面を作れませんでした: ' + err.message);
    });
  }

  function bundleKeep() { return bundle.items.filter(function (x) { return !bundle.out[x.id]; }); }

  function renderBundle(note, err) {
    var b = bundle, keep = b.items.length ? bundleKeep() : [];
    var body = '';
    if (b.loading) body = '<div class="muted">' + e(note || '読み込み中…') + '</div>';
    else if (b.items.length) {
      body = '<div class="ait-bsum"><b>' + keep.length + '枚</b>を1つの議題にまとめて会議に出します' + (keep.length >= 6 ? '<div class="ait-many">多めなので分けてもいいよ</div>' : '') + '</div>' +
        '<div class="ait-blabel">議題タイトル</div><div class="ait-bval">' + e(b.title) + '</div>' +
        '<div class="ait-blabel">カード</div><ol class="ait-blist">' + b.items.map(function (x) {
          var off = !!b.out[x.id], warn = b.recheck[x.id] || x.maybe;
          return '<li class="' + (off ? 'off' : '') + '"><span>#' + e(x.serial) + ' ' + e(x.title) + (x.theme ? ' <span class="ait-theme sm">' + e(x.theme) + '</span>' : '') + '</span>' +
            (warn ? '<div class="ait-bwarn">導入済みかも：' + e(warn) + '</div>' : '') +
            (warn || off ? '<button type="button" class="linkbtn" data-bout="' + e(x.id) + '">' + (off ? '戻す（入れる）' : '外す') + '</button>' : '') + '</li>';
        }).join('') + '</ol>' +
        '<div class="ait-blabel">会議に聞くこと</div><div class="ait-bval">' + e(b.ask) + '</div>' +
        (note ? '<div class="muted ait-bnote">' + e(note) + '</div>' : '') +
        '<div class="ait-bnote"><b>「送る」で確定し、戻せません。</b>送ったカードは採用一覧から消え、元リンクと会議番号だけ残ります。AI活用から今日はあと' + e(b.left) + '件（この送信で1件使います）</div>';
    }
    $('aitBundleBody').innerHTML = body;
    var m = $('aitBundleMsg');
    m.className = err ? 'error' : 'muted'; m.textContent = err || (b.busy ? '送信中…（数十秒かかることがあります。閉じずにお待ちください）' : '');
    $('aitBundleYes').disabled = b.busy || b.loading || !keep.length || !b.left;
    $('aitBundleYes').textContent = b.busy ? '送信中…' : '送る';
    $('aitBundleNo').disabled = b.busy;
    $('aitBundleBody').querySelectorAll('button[data-bout]').forEach(function (x) {
      x.onclick = function () { toggleOut(x.dataset.bout); };
    });
  }

  /** 外す・戻す：タイトルと会議に聞くことを作り直す（Gemini は呼ばない） */
  function toggleOut(id) {
    var b = bundle;
    if (!b || b.busy || b.loading) return;
    if (b.out[id]) delete b.out[id]; else b.out[id] = 1;
    var keep = bundleKeep();
    if (!keep.length) { renderBundle(); return; }
    b.loading = true; renderBundle('作り直しています…');
    api('ai_tips_bundle_draft', { ids: keep.map(function (x) { return x.id; }) }).then(function (r) {
      if (bundle !== b) return;
      if (!r.ok) throw new Error(r.error);
      b.title = r.title; b.ask = r.ask; b.left = r.left; b.loading = false;
      var at = {}; r.items.forEach(function (x) { at[x.id] = x.at; });
      b.items.forEach(function (x) { if (at[x.id]) x.at = at[x.id]; });
      renderBundle();
    }).catch(function (err) { if (bundle !== b) return; b.loading = false; renderBundle('', err.message); });
  }

  function closeBundle() { if (bundle && bundle.busy) return; bundle = null; $('aitBundleBox').classList.add('hidden'); }

  function sendBundle() {
    var b = bundle;
    if (!b || b.busy || b.loading) return;
    var keep = bundleKeep();
    if (!keep.length) return;
    b.busy = true; renderBundle();
    var notes = {};
    keep.forEach(function (x) { if (b.recheck[x.id]) notes[x.id] = b.recheck[x.id]; });
    api('ai_tips_bundle_propose', { items: keep.map(function (x) { return { id: x.id, at: x.at }; }), notes: notes }).then(function (r) {
      b.busy = false;
      if (!r.ok) { renderBundle('', r.error + (r.stale || r.id ? '（「やめる」→「更新」で読み直してください）' : '')); return; }
      var gone = {}; (r.ids || []).forEach(function (id) { gone[id] = 1; });
      picked = {};   // 外したカードも選び直しにする
      if (data) {
        data.adopt = data.adopt.filter(function (c) { return !gone[c.id]; });
        data.proposeLeft = r.left; data.proposedToday = data.proposeLimit - r.left;
      }
      bundle = null; $('aitBundleBox').classList.add('hidden');
      msg('会議に出しました（議題#' + (r.num || '?') + '・' + r.count + '枚）。AI活用から今日はあと' + r.left + '件', 'ok');
      render();
    }, function (err) {
      b.busy = false;
      renderBundle('', '送信に失敗しました: ' + err.message + '（届いたかどうかは「更新」で確かめてください）');
    });
  }

  function findIn(kind, id) { return (data[kind] || []).filter(function (c) { return c.id === id; })[0]; }

  function listAction(kind, act, id, btn) {
    var c = findIn(kind, id);
    if (!c) return;
    btn.disabled = true;
    if (act === 'reset') {
      api('ai_tips_decide', { id: id, d: 'reset' }).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        move(c, '', r.entry);
        c.noHold = (r.entry.holdCount || 0) >= 2;
        queue.unshift(c);
        msg('「' + c.title + '」を判定に戻しました', 'ok'); render();
      }).catch(function (err) { btn.disabled = false; msg('戻せませんでした: ' + err.message, 'error'); });
    } else if (act === 'memo') {
      btn.textContent = '作成中…';
      api('ai_tips_memo', { id: id, force: !!(c.dec && c.dec.memo) }).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        if (r.entry) c.dec = r.entry; else { c.dec.memo = r.memo; c.dec.memoErr = ''; } render();
      }).catch(function (err) { btn.disabled = false; btn.textContent = '作る'; msg(err.message, 'error'); });
    } else if (act === 'used' || act === 'used1') {
      var go = function () {
        api('ai_tips_used', { id: id, at: c.dec.at, used: true }).then(function (r) {
          if (!r.ok) throw new Error(r.error);
          data.adopt = data.adopt.filter(function (x) { return x.id !== id; }); delete picked[id];
          msg('「' + c.title + '」をもう使っているものとして消しました（元リンクだけ残します）', 'ok'); render();
        }).catch(function (err) { btn.disabled = false; msg('記録できませんでした: ' + err.message, 'error'); });
      };
      // フラグの「もう使ってる」はそれ自体が確認（1タップ）。フラグのないカードは確認を出す
      if (act === 'used1') go();
      else askConfirm('「' + c.title + '」をもう使っているものとして消します。\n元リンクだけ残ります（月の導入数には入りません）。戻せません。よいですか？', 'もう使ってる', go, function () { btn.disabled = false; });
    } else if (act === 'notused') {
      api('ai_tips_used', { id: id, at: c.dec.at, used: false }).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        c.dec = r.entry; render();
      }).catch(function (err) { btn.disabled = false; msg('記録できませんでした: ' + err.message, 'error'); });
    } else if (act === 'mback') {
      api('ai_tips_maybe_back', { id: id }).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        data.maybe = data.maybe.filter(function (x) { return x.id !== id; });
        c.maybeWhy = ''; c.noHold = (c.dec && c.dec.holdCount || 0) >= 2;
        if (c.dec && c.dec.d === 'hold') data.hold.unshift(c); else queue.push(c);
        msg('「' + c.title + '」を判定に戻しました', 'ok'); render();
      }).catch(function (err) { btn.disabled = false; msg('戻せませんでした: ' + err.message, 'error'); });
    } else if (act === 'mused') {
      // 「導入済みかも」はそれ自体が確認（1タップ）。消して元リンクとタイトルだけ残す
      api('ai_tips_used', { id: id, from: 'maybe', used: true }).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        data.maybe = data.maybe.filter(function (x) { return x.id !== id; });
        msg('「' + c.title + '」をもう使っているものとして消しました（元リンクとタイトルだけ残します）', 'ok'); render();
      }).catch(function (err) { btn.disabled = false; msg('記録できませんでした: ' + err.message, 'error'); });
    } else if (act === 'propose') {
      api('ai_tips_propose_draft', { id: id }).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        btn.disabled = false;
        openProposeForm(c, r);
      }).catch(function (err) { btn.disabled = false; msg(err.message, 'error'); });
    }
  }

  // 会議画面の発議フォームを下書き入りで開く（送信はしない）
  function openProposeForm(c, r) {
    var mb = document.querySelector('#menu button[data-page="会議"]');
    if (mb) mb.click();
    var set = function (id, v) { $(id).value = v || ''; };
    set('mpTitle', r.draft.title); set('mpBackground', r.draft.background); set('mpAsk', r.draft.ask);
    set('mpConstraints', r.draft.constraints); set('mpDeadline', '');
    proposeId = c.id;
    var b = $('mpFromAi');
    b.innerHTML = 'AI活用カード #' + e(c.serial) + '「' + e(c.title) + '」の下書きです。直してから「発議する」で送ってください（今日はあと' + e(r.left) + '件）。 <button type="button" class="linkbtn" id="mpFromAiCancel">下書きをやめる</button>';
    b.classList.remove('hidden');
    $('mpFromAiCancel').onclick = clearPropose;
    $('mpTitle').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function clearPropose() {
    proposeId = null;
    $('mpFromAi').classList.add('hidden');
    ['mpTitle', 'mpBackground', 'mpAsk', 'mpConstraints', 'mpDeadline'].forEach(function (id) { $(id).value = ''; });
  }

  /** dash.js の発議ボタンから呼ぶ：下書き元のカードがあれば ai_tips_propose（1日5件を確かめてから会議へ）で送る */
  function proposeSend(req) {
    var id = proposeId;
    return api('ai_tips_propose', Object.assign({ id: id }, req)).then(function (r) {
      if (r.ok) {
        proposeId = null; $('mpFromAi').classList.add('hidden');
        if (data) {
          data.adopt = data.adopt.filter(function (x) { return x.id !== id; });
          data.proposeLeft = r.left; data.proposedToday = data.proposeLimit - r.left;
        }
      }
      return r;
    });
  }

  // ---------- 手動追加（iPhone の共有 → ?aiadd=URL、または入力欄） ----------
  function manualAdd(url) {
    var out = $('aitAddMsg');
    out.className = 'muted'; out.textContent = '追加中…';
    return api('ai_tips_manual_add', { url: url }).then(function (r) {
      if (!r.ok) { out.className = 'error'; out.textContent = r.error; return; }
      out.className = 'ok';
      out.textContent = r.known ? 'このポストはもうカードになっているか、会議に出し済みです' :
        r.duplicate ? 'もう追加待ちに入っています' : '追加しました。次の収集（3時間以内）でカードになります';
      $('aitAddUrl').value = '';
    }, function (err) { out.className = 'error'; out.textContent = '追加できませんでした: ' + err.message; });
  }

  // ---------- 画面の切り替え ----------
  function open(t) {
    tab = t || 'judge';
    document.querySelectorAll('#aiTabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === tab); });
    msg('');
    syncLock();
    if (!data) load(false); else render();
  }

  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('#aiTabs button').forEach(function (b) { b.onclick = function () { open(b.dataset.tab); }; });
    $('aitNo').onclick = function () { decide('reject'); };
    $('aitYes').onclick = function () { decide('adopt'); };
    $('aitHold').onclick = function () { decide('hold'); };
    $('aitUndo').onclick = undo;
    $('aitReload').onclick = function () { load(true); };
    $('aitSearch').oninput = function () { if (filt[tab]) { filt[tab].q = this.value; renderList(tab); } };
    $('aitAddBtn').onclick = function () { var u = $('aitAddUrl').value.trim(); if (u) manualAdd(u); };
    $('aitBundleNo').onclick = closeBundle;
    $('aitBundleYes').onclick = sendBundle;
    $('aitBundleBox').onclick = function (ev) { if (ev.target === this) closeBundle(); };
    // 別の画面・ホームへ移ったら戻す（dash.js が #aiPage・#sub の hidden を切り替える）
    var mo = new MutationObserver(syncLock);
    ['aiPage', 'sub', 'home'].forEach(function (id) { if ($(id)) mo.observe($(id), { attributes: true, attributeFilter: ['class'] }); });
    var foot = $('aitSummary') && $('aitSummary').closest('section');
    if (foot) foot.classList.add('ait-foot');
  });

  // ?aiadd=URL（iPhone のショートカットから）：URL を覚えて、ログインが済んだら（afterStart）判定画面で追加する。
  // app.js の起動より先に読むため、DOMContentLoaded を待たずにここで読む
  (function () {
    var m = location.search.match(/[?&]aiadd=([^&]+)/);
    if (!m) return;
    try { sessionStorage.setItem('ait_add', decodeURIComponent(m[1])); } catch (er) {}
    history.replaceState(null, '', location.pathname);
  })();

  /** ログイン後（App.start）に呼ばれる：共有から来た URL があれば判定画面を開いて手動追加する（収集の待ち行列に入るだけ） */
  function afterStart() {
    var u = null;
    try { u = sessionStorage.getItem('ait_add'); sessionStorage.removeItem('ait_add'); } catch (er) {}
    if (!u) return;
    var b = document.querySelector('#menu button[data-page="AI活用"][data-tab="judge"]');
    if (b) b.click();
    $('aitAddUrl').value = u;
    $('aitAdd').open = true;
    manualAdd(u);
  }

  window.AiTips = { open: open, afterStart: afterStart, pendingId: function () { return proposeId; }, proposeSend: proposeSend, clearPropose: clearPropose };
})();
