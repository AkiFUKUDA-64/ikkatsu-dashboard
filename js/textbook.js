// 教科書動画の読み取り（v40〜）：ホームの「動画」。教科を選んで動画を撮る／選ぶ → ブラウザでページの写真を切り出す → 外したいものを外して送る。
// 書き起こしは API（教科書読み取り.js）が時間トリガーで Gemini に頼む。進み具合は 勉強 > 予想問題作成 と、この画面の下に出す。
// 切り出し（TbFrames：画面に依らない計算だけ。テストでも使う）
//   0.2秒ごとにコマを取り、縮小グレーで前のコマとの差と鮮明さ（ラプラシアンの分散）を出す。
//   差が小さいコマが0.4秒以上続く所を1ページとし、その中で一番鮮明なコマを選ぶ。似たページは鮮明な方の1枚に。最大30枚。
//   動画本体は送らない（GAS の容量上限）。選んだコマを長辺1600px・JPEG 品質0.8 で1枚ずつ送る。
(function (root) {
  var STEP = 0.2, MIN_STILL = 0.4, MAX_PAGES = 30;
  var STILL_DIFF = 7;     // 前のコマとの平均の差（0〜255）がこれ未満なら「止まっている」
  var SAME_DIFF = 6;      // 選んだページどうしの差がこれ未満なら同じページ
  var MIN_SHARP = 15;     // これより平らなコマ（真っ暗・真っ白）はページにしない

  /** RGBA → グレー（0〜255） */
  function toGray(rgba, w, h) {
    var g = new Uint8Array(w * h);
    for (var i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
    return g;
  }
  /** 同じ大きさのグレー2枚の平均の差 */
  function meanDiff(a, b) {
    if (!a || !b || a.length !== b.length) return Infinity;
    var s = 0;
    for (var i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
    return s / a.length;
  }
  /** 鮮明さ：4近傍ラプラシアンの分散 */
  function lapVar(g, w, h) {
    var n = 0, sum = 0, sq = 0;
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1; x < w - 1; x++) {
        var i = y * w + x, v = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
        sum += v; sq += v * v; n++;
      }
    }
    if (!n) return 0;
    var m = sum / n;
    return sq / n - m * m;
  }
  /**
   * samples: [{t, thumb(グレーの縮小), sharp}]（時間順・STEP 秒ごと）→ {pages:[{t, sharp, i}], dropped: 30枚を超えて捨てた数}
   * 前のコマとの差が STILL_DIFF 未満のコマが続く区間（長さ MIN_STILL 秒以上）を1ページとし、一番鮮明なコマを選ぶ
   */
  function pickPages(samples, opt) {
    opt = opt || {};
    var still = opt.still || STILL_DIFF, same = opt.same || SAME_DIFF, minLen = opt.minStill || MIN_STILL, max = opt.max || MAX_PAGES;
    var minSharp = opt.minSharp == null ? MIN_SHARP : opt.minSharp;
    var runs = [], start = 0;
    for (var i = 1; i <= samples.length; i++) {
      var moving = i === samples.length || meanDiff(samples[i].thumb, samples[i - 1].thumb) >= still;
      if (moving) {
        if (samples[i - 1].t - samples[start].t >= minLen - 1e-6) runs.push([start, i - 1]);
        start = i;
      }
    }
    var pages = [];
    runs.forEach(function (r) {
      var best = r[0];
      for (var k = r[0]; k <= r[1]; k++) if (samples[k].sharp > samples[best].sharp) best = k;
      var s = samples[best];
      if (s.sharp < minSharp) return;
      var dup = -1;
      for (var p = 0; p < pages.length; p++) if (meanDiff(samples[pages[p].i].thumb, s.thumb) < same) { dup = p; break; }
      if (dup < 0) pages.push({ t: s.t, sharp: s.sharp, i: best });
      else if (s.sharp > pages[dup].sharp) pages[dup] = { t: s.t, sharp: s.sharp, i: best };   // 似たページは鮮明な方（並びは最初の位置）
    });
    return { pages: pages.slice(0, max), dropped: Math.max(0, pages.length - max) };
  }
  var TbFrames = { STEP: STEP, MAX_PAGES: MAX_PAGES, toGray: toGray, meanDiff: meanDiff, lapVar: lapVar, pickPages: pickPages };
  if (typeof module !== 'undefined' && module.exports) module.exports = TbFrames;
  root.TbFrames = TbFrames;
})(typeof window !== 'undefined' ? window : this);

(function () {
  if (typeof document === 'undefined') return;
  var $ = function (id) { return document.getElementById(id); };
  var F = window.TbFrames;
  var THUMB = 96, SHARP_SIDE = 320, OUT_SIDE = 1600, QUALITY = 0.8;
  var STAGE_CLASS = { '送信中': 'wait', '書き起こし中': 'wait', '書き起こし済み': 'done', '失敗': 'err' };
  var st = null;   // {subject, pages:[{t, dataUrl, keep}], jobId, next, busy}
  var opened = false, cancelRun = 0;

  function e(s) { return esc(s == null ? '' : s); }
  function hm(iso) { var m = String(iso || '').match(/^\d{4}-(\d{2})-(\d{2})T(\d{2}:\d{2})/); return m ? (+m[1]) + '/' + (+m[2]) + ' ' + m[3] : ''; }
  function msg(text, cls) { var el = $('tbMsg'); el.className = cls || 'muted'; el.textContent = text || ''; }
  function step(name) { ['tbPick', 'tbWork', 'tbReview', 'tbDone'].forEach(function (id) { $(id).classList.toggle('hidden', id !== name); }); }

  // ---- 画面を点けたままにする（Screen Wake Lock。無い環境では何もしない）。裏に回ると外れるので、戻ったら取り直す
  var wake = null, wantWake = false, hides = 0, onVisible = [];
  function wakeOn() {
    wantWake = true;
    if (wake || document.hidden || !(navigator.wakeLock && navigator.wakeLock.request)) return;
    navigator.wakeLock.request('screen').then(function (l) {
      if (!wantWake) { l.release(); return; }
      wake = l;
      l.addEventListener('release', function () { if (wake === l) wake = null; });
    }, function () {});
  }
  function wakeOff() {
    wantWake = false;
    if (wake) { var l = wake; wake = null; l.release().catch(function () {}); }
  }
  /** 画面に戻ってくるまで待つ */
  function whenVisible() {
    if (!document.hidden) return Promise.resolve();
    return new Promise(function (res) { onVisible.push(res); });
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { hides++; return; }
    if (wantWake) wakeOn();
    var q = onVisible; onVisible = [];
    q.forEach(function (f) { f(); });
  });
  var WAIT_NOTE = '画面を消さずにお待ちください';

  // ---- 開く・閉じる
  function open() {
    opened = true; st = null;
    $('tbView').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    step('tbPick'); msg('');
    loadSubjects(); loadJobs('tbViewJobs');
  }
  function close() {
    if (st && st.busy === 'send' && !confirm('送っている途中です。閉じると、残りのページは送られません。閉じますか？')) return;
    opened = false; cancelRun++; wakeOff();
    $('tbView').classList.add('hidden');
    document.body.style.overflow = '';
    st = null;
  }
  function loadSubjects() {
    var sel = $('tbSubject'), cur = sel.value;
    api('exam_subjects', {}).then(function (subjects) {
      sel.innerHTML = '<option value="">教科を選んでください</option>' + subjects.map(function (s) { return '<option value="' + e(s.name) + '">' + e(s.name) + '</option>'; }).join('');
      sel.value = cur;
      syncPick();
    }, function (err) { if (!err.auth) msg('教科の一覧を読めませんでした: ' + err.message, 'error'); });
  }
  function syncPick() {
    var ok = !!$('tbSubject').value;
    ['tbShootIn', 'tbChooseIn'].forEach(function (id) { $(id).disabled = !ok; });
    $('tbPickHint').classList.toggle('hidden', ok);
  }

  // ---- 動画を読む
  function waitEvent(el, name, ms) {
    return new Promise(function (res, rej) {
      var done = false, timer = setTimeout(function () { if (!done) { done = true; el.removeEventListener(name, on); rej(new Error('timeout ' + name)); } }, ms);
      function on() { if (!done) { done = true; clearTimeout(timer); el.removeEventListener(name, on); res(); } }
      el.addEventListener(name, on);
    });
  }
  // ---- 診断（失敗したとき、どの段階で何が起きたかを小さく出す）
  var diag = {}, curUrl = '';
  var MEDIA_ERR = { 1: '中断（ABORTED）', 2: '通信（NETWORK）', 3: 'デコード（DECODE）', 4: '形式非対応（SRC_NOT_SUPPORTED）' };
  function diagText(v) {
    var d = diag, parts = [];
    parts.push('段階: ' + (d.stage || '?'));
    if (v && v.error) parts.push('MediaError ' + v.error.code + ' ' + (MEDIA_ERR[v.error.code] || '') + (v.error.message ? '「' + v.error.message + '」' : ''));
    if (d.play) parts.push('再生: ' + d.play);
    parts.push('種類: ' + (d.type || '(空)'));
    if (d.size != null) parts.push((d.size / 1048576).toFixed(1) + 'MB');
    if (v) {
      parts.push('長さ: ' + (isFinite(v.duration) ? v.duration.toFixed(1) + '秒' : String(v.duration)));
      parts.push('大きさ: ' + v.videoWidth + '×' + v.videoHeight);
      parts.push('readyState ' + v.readyState + ' / networkState ' + v.networkState);
    }
    if (d.bright != null) parts.push('最初のコマの明るさ ' + d.bright);
    var ios = navigator.userAgent.match(/OS (\d+)_(\d+)/);
    parts.push((ios ? 'iOS ' + ios[1] + '.' + ios[2] : navigator.userAgent.slice(0, 40)) +
      ((window.navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches)) ? '・ホーム画面アプリ' : '・ブラウザ'));
    parts.push(window.APP_VERSION || '');
    return parts.join(' / ');
  }
  function showDiag(text) { var el = $('tbDiag'); el.textContent = text || ''; el.classList.toggle('hidden', !text); }

  /** names のどれかが来るまで待つ。video の error が来たら、その MediaError で失敗にする */
  function waitMedia(v, names, ms, ready) {
    return new Promise(function (res, rej) {
      if (ready && ready()) return res();
      var done = false, timer = setTimeout(function () { finish(new Error('timeout')); }, ms);
      function ok() { finish(null); }
      function bad() { finish(new Error('media-error')); }
      function finish(err) {
        if (done) return; done = true; clearTimeout(timer);
        names.forEach(function (n) { v.removeEventListener(n, ok); });
        v.removeEventListener('error', bad);
        if (err) rej(err); else res();
      }
      names.forEach(function (n) { v.addEventListener(n, ok); });
      v.addEventListener('error', bad);
    });
  }
  /** シークして、そのコマが描ける状態になるまで待つ（iPhone は seeked のあとも絵が古いことがあるので、次のコマの描画も待つ） */
  function seek(v, t) {
    diag.stage = 'シーク';
    var p = (Math.abs(v.currentTime - t) < 1e-3 && v.readyState >= 2) ? Promise.resolve() : waitMedia(v, ['seeked'], 8000);
    if (!(Math.abs(v.currentTime - t) < 1e-3 && v.readyState >= 2)) v.currentTime = t;
    return p.then(function () {
      if (!v.requestVideoFrameCallback) return;
      return new Promise(function (res) { var tm = setTimeout(res, 250); v.requestVideoFrameCallback(function () { clearTimeout(tm); res(); }); });
    }).then(function () {
      if (v.readyState >= 2) return;
      return waitMedia(v, ['loadeddata', 'canplay'], 5000);
    }).then(function () { diag.stage = 'フレーム描画'; });
  }
  /**
   * 動画を読む。iPhone（Safari・ホーム画面アプリ）は再生するまでデータを読まないので、
   * メタデータを待つ → 音なし・インラインで play() → 少し進んだら pause → コマが描ける状態を待つ、の順にする
   */
  function loadVideo(file) {
    var v = $('tbVideo');
    diag = { stage: 'ファイル取得', type: file.type || '', size: file.size };
    if (!file.size) return Promise.reject(new Error('動画ファイルを読めませんでした（大きさが0です）'));
    try { v.pause(); } catch (e) {}
    v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', ''); v.setAttribute('muted', '');
    v.muted = true; v.defaultMuted = true; v.playsInline = true; v.preload = 'auto';
    if (curUrl) URL.revokeObjectURL(curUrl);
    curUrl = URL.createObjectURL(file);
    v.src = curUrl;
    v.load();
    diag.stage = 'メタデータ';
    return waitMedia(v, ['loadedmetadata'], 20000, function () { return v.readyState >= 1; }).then(function () {
      diag.stage = '再生準備';
      return new Promise(function (res) {
        var done = false, timer = setTimeout(fin, 4000);
        function fin() { if (done) return; done = true; clearTimeout(timer); v.removeEventListener('timeupdate', fin); v.removeEventListener('playing', fin); try { v.pause(); } catch (e) {} res(); }
        v.addEventListener('timeupdate', fin); v.addEventListener('playing', fin);
        var pl;
        try { pl = v.play(); } catch (e) { diag.play = '失敗 ' + e.name; return fin(); }
        if (pl && pl.then) pl.then(function () { diag.play = 'できた'; }, function (e) { diag.play = '拒否 ' + (e && e.name); fin(); });
      });
    }).then(function () {
      if (v.readyState >= 2) return;
      return waitMedia(v, ['loadeddata', 'canplay'], 15000, function () { return v.readyState >= 2; });
    }).then(function () {
      if (isFinite(v.duration) && v.duration > 0) return seek(v, 0);
      // 長さの分からない動画（録画したての webm など）：いったん最後へ送って長さを知る
      diag.stage = '長さ';
      var p = waitMedia(v, ['durationchange'], 5000).catch(function () {});
      v.currentTime = 1e7;
      return p.then(function () { return seek(v, 0); }).then(function () {
        if (!isFinite(v.duration) || !(v.duration > 0)) throw new Error('動画の長さが分かりませんでした');
      });
    }).then(function () {
      if (!v.videoWidth || !v.videoHeight) throw new Error('動画の絵の大きさが分かりませんでした');
      return v;
    }, function (err) {
      if (err && (err.message === 'timeout' || err.message === 'media-error')) {
        throw new Error(err.message === 'media-error'
          ? 'この動画を読み込めませんでした（' + diag.stage + 'の段階で再生できないと言われました）'
          : 'この動画を読み込めませんでした（' + diag.stage + 'の段階で止まりました）');
      }
      throw err;
    });
  }
  /** 縦横（回転の情報は再生に使われた向き＝videoWidth/videoHeight のまま描く）。canvas は使い回す（iPhone は canvas のメモリが少ない） */
  var outCv = null;
  function draw(v, side, cv) {
    var w = v.videoWidth, h = v.videoHeight, s = Math.min(1, side / Math.max(w, h));
    cv = cv || outCv || (outCv = document.createElement('canvas'));
    var W = Math.max(1, Math.round(w * s)), H = Math.max(1, Math.round(h * s));
    if (cv.width !== W) cv.width = W;
    if (cv.height !== H) cv.height = H;
    var cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(v, 0, 0, W, H);
    return cv;
  }
  function grayOf(cv) {
    var d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data;
    return F.toGray(d, cv.width, cv.height);
  }

  function analyze(file) {
    var my = ++cancelRun, subject = $('tbSubject').value;
    st = { subject: subject, pages: [], busy: 'cut' };
    step('tbWork'); $('tbBar').style.width = '0%'; msg(''); showDiag('');
    $('tbWorkText').textContent = '動画を読み込んでいます…（' + WAIT_NOTE + '）';
    wakeOn();
    var v = $('tbVideo'), samples = [], small = document.createElement('canvas'), mid = document.createElement('canvas');
    /** シーク。途中で画面が消えて（裏に回って）失敗したら、戻るのを待って動画を読み直し、同じ場所からもう一度 */
    function seekR(t) {
      var h0 = hides;
      return seek(v, t).catch(function (err) {
        if (hides === h0 && !document.hidden) throw err;
        $('tbWorkText').textContent = '画面が消えたので止まっています。戻ったら続けます…';
        return whenVisible().then(function () {
          if (my !== cancelRun) throw new Error('cancel');
          return loadVideo(file);
        }).then(function () { return seek(v, t); }).catch(function (e2) {
          if (e2 && e2.message === 'cancel') throw e2;
          var e = new Error('画面が消えたので止まりました。もう一度選んでください'); e.screenOff = true; throw e;
        });
      });
    }
    return loadVideo(file).catch(function (err) {
      if (!document.hidden && !hides) throw err;
      return whenVisible().then(function () { return loadVideo(file); }).catch(function () {
        var e = new Error('画面が消えたので止まりました。もう一度選んでください'); e.screenOff = true; throw e;
      });
    }).then(function () {
      var dur = v.duration, n = Math.floor(dur / F.STEP) + 1, i = 0;
      if (dur > 15 * 60) throw new Error('動画が長すぎます（15分まで）。分けて撮ってください');
      st.info = v.videoWidth + '×' + v.videoHeight + '・' + dur.toFixed(1) + '秒';
      function next() {
        if (my !== cancelRun) throw new Error('cancel');
        if (i >= n) return;
        var t = Math.min(i * F.STEP, Math.max(0, dur - 0.05));
        return seekR(t).then(function () {
          var th = draw(v, THUMB, small), sh = draw(v, SHARP_SIDE, mid), g = grayOf(th);
          if (i === 0) { var s = 0; for (var k = 0; k < g.length; k++) s += g[k]; diag.bright = Math.round(s / g.length); }
          samples.push({ t: t, thumb: g, sharp: F.lapVar(grayOf(sh), sh.width, sh.height) });
          i++;
          if (i % 5 === 0 || i === n) {
            $('tbBar').style.width = Math.round(i / n * 90) + '%';
            $('tbWorkText').textContent = 'ページを探しています… ' + Math.round(i / n * 100) + '%（' + Math.round(t) + '秒 / ' + Math.round(dur) + '秒）。' + WAIT_NOTE;
          }
          return next();
        });
      }
      return next();
    }).then(function () {
      var r = F.pickPages(samples);
      st.dropped = r.dropped;
      if (!r.pages.length) st.diag = diagText(v);   // 見つからなかったときの手がかり（真っ黒なら描けていない）
      var k = 0;
      $('tbWorkText').textContent = 'ページの写真を作っています… 0 / ' + r.pages.length + 'ページ。' + WAIT_NOTE;
      function shot() {
        if (my !== cancelRun) throw new Error('cancel');
        if (k >= r.pages.length) return;
        var p = r.pages[k++];
        return seekR(p.t).then(function () {
          st.pages.push({ t: p.t, dataUrl: draw(v, OUT_SIDE).toDataURL('image/jpeg', QUALITY), keep: true });
          $('tbBar').style.width = (90 + Math.round(k / r.pages.length * 10)) + '%';
          $('tbWorkText').textContent = 'ページの写真を作っています… ' + k + ' / ' + r.pages.length + 'ページ。' + WAIT_NOTE;
          return shot();
        });
      }
      return shot();
    }).then(function () {
      st.busy = '';
      v.removeAttribute('src'); v.load();
      if (curUrl) { URL.revokeObjectURL(curUrl); curUrl = ''; }
      review();
    }).catch(function (err) {
      if (my !== cancelRun) return;
      st = null;
      wakeOff();
      step('tbPick');
      if (err.message === 'cancel') { msg(''); return; }
      msg(err.message, 'error');
      if (!err.screenOff) showDiag(diagText(v));   // 画面が消えて止まったときは、動画の手がかりは出さない
    });
  }

  // ---- 見直す（外す・向きを直す）
  function kept() { return st.pages.filter(function (p) { return p.keep; }); }
  function review() {
    step('tbReview');
    var n = kept().length;
    $('tbRevHead').textContent = st.subject + '：' + st.pages.length + 'ページ見つかりました' + (st.dropped ? '（30枚を超えた ' + st.dropped + '枚は入れていません。分けて撮ってください）' : '');
    showDiag(st.pages.length ? '' : st.diag || '');
    $('tbRevInfo').textContent = st.info ? '動画 ' + st.info : '';
    $('tbGrid').innerHTML = st.pages.length ? st.pages.map(function (p, i) {
      return '<div class="tb-cell' + (p.keep ? '' : ' off') + '"><img src="' + p.dataUrl + '" alt="ページ ' + (i + 1) + '">' +
        '<span class="tb-no">' + (i + 1) + '</span><span class="tb-t">' + p.t.toFixed(1) + '秒</span>' +
        '<button type="button" data-i="' + i + '" aria-label="' + (p.keep ? '外す' : '戻す') + '">' + (p.keep ? '×' : '戻す') + '</button></div>';
    }).join('') : '<div class="muted">ページが見つかりませんでした。1ページずつ1秒ほど止めて撮ってください</div>';
    $('tbGrid').querySelectorAll('button').forEach(function (b) {
      b.onclick = function () { var p = st.pages[+b.dataset.i]; p.keep = !p.keep; review(); };
    });
    $('tbSend').disabled = n === 0;
    $('tbSend').textContent = n + 'ページを送る';
    $('tbRotate').disabled = n === 0;
  }
  /** 全部のページを右に90度回す（縦向きの動画が横になっていたとき） */
  function rotateAll() {
    $('tbRotate').disabled = true;
    Promise.all(st.pages.map(function (p) {
      return new Promise(function (res) {
        var img = new Image();
        img.onload = function () {
          var cv = document.createElement('canvas');
          cv.width = img.naturalHeight; cv.height = img.naturalWidth;
          var cx = cv.getContext('2d');
          cx.translate(cv.width, 0); cx.rotate(Math.PI / 2); cx.drawImage(img, 0, 0);
          p.dataUrl = cv.toDataURL('image/jpeg', QUALITY); res();
        };
        img.onerror = res;
        img.src = p.dataUrl;
      });
    })).then(review);
  }

  // ---- 送る（開始 → 1枚ずつ → 送り終わり）。途中で失敗したら「続きから送る」
  function send() {
    var list = kept();
    if (!list.length || st.busy) return;
    st.busy = 'send';
    wakeOn();
    var h0 = hides, me = st;
    $('tbSend').disabled = true; $('tbRotate').disabled = true;
    var start = st.jobId ? Promise.resolve({ ok: true, jobId: st.jobId }) : api('tb_start', { subject: st.subject, count: list.length });
    start.then(function (r) {
      if (!r.ok) throw new Error(r.error);
      st.jobId = r.jobId; st.next = st.next || 1;
      function one(tries) {
        if (st.next > list.length) return;
        msg('送っています… ' + st.next + ' / ' + list.length + 'ページ。' + WAIT_NOTE);
        return api('tb_page', { jobId: st.jobId, n: st.next, image: list[st.next - 1].dataUrl }).then(function (r2) {
          if (!r2.ok) throw new Error(r2.error);
          st.next++;
          return one(0);
        }, function (err) {
          if (tries < 1 && !err.auth) return one(tries + 1);
          throw err;
        });
      }
      return one(0);
    }).then(function () {
      return api('tb_finish', { jobId: st.jobId });
    }).then(function (r) {
      if (!r.ok) throw new Error(r.error);
      st.busy = '';
      wakeOff();
      step('tbDone');
      $('tbDoneText').textContent = st.subject + ' の ' + list.length + 'ページを送りました。数分のうちに書き起こしが始まります（1ページ数十秒）。進み具合は下と、勉強 > 予想問題作成 に出ます。';
      msg('');
      loadJobs('tbViewJobs');
    }).catch(function (err) {
      if (st !== me) return;
      st.busy = '';
      var off = hides !== h0 || document.hidden;
      if (off && !err.auth && !st.autoResumed) {
        // 画面が消えて通信が切れた：戻ってきたら1回だけ、続きから自動で送る
        st.autoResumed = true;
        msg('画面が消えたので送信が止まりました（' + Math.max(0, (st.next || 1) - 1) + 'ページまで届いています）。戻ったら続きから送ります', 'error');
        whenVisible().then(function () { if (st === me && !st.busy) send(); });
        $('tbSend').disabled = false; $('tbSend').textContent = st.jobId ? '続きから送る（' + st.next + 'ページ目から）' : kept().length + 'ページを送る';
        return;
      }
      wakeOff();
      msg((off ? '画面が消えたので送信が止まりました。「続きから送る」を押してください' : '送れませんでした: ' + err.message) + (st.jobId ? '（' + (st.next - 1) + 'ページまでは届いています）' : ''), 'error');
      $('tbSend').disabled = false; $('tbSend').textContent = st.jobId ? '続きから送る（' + st.next + 'ページ目から）' : kept().length + 'ページを送る';
    });
  }

  // ---- 進み具合
  function jobsHtml(r) {
    if (!r.jobs.length) return '<div class="muted">まだ読み取りはありません</div>';
    return r.jobs.map(function (j) {
      var nums = j.stage === '送信中' ? '届いた ' + j.received + ' / ' + j.expected
        : '書き起こし ' + j.ok + ' / ' + j.received + (j.failed ? '・<span class="error">失敗 ' + j.failed + '（' + j.failedPages.map(function (n) { return 'p' + (n < 10 ? '0' : '') + n; }).join('・') + '）</span>' : '');
      return '<div class="tb-job"><div class="top"><b>' + e(j.subject) + '</b><span class="badge ' + (STAGE_CLASS[j.stage] || '') + '">' + e(j.stage) + '</span></div>' +
        '<div class="muted">' + e(hm(j.createdAt)) + '　' + nums + (j.error ? '<br><span class="error">' + e(j.error) + '</span>' : '') + '</div></div>';
    }).join('') + '<div class="muted tb-checked">' + e(r.checkedAt) + ' 時点。書き起こしたものは 予想問題/科目フォルダ/教科書読み取り_科目.md にまとまります</div>';
  }
  function loadJobs(boxId) {
    var box = $(boxId);
    if (!box) return;
    api('tb_list', {}).then(function (r) { box.className = ''; box.innerHTML = jobsHtml(r); }, function (err) {
      if (!err.auth) { box.className = 'error'; box.textContent = '進み具合を読めませんでした: ' + err.message; }
    });
  }

  window.Textbook = { open: open, close: close, loadJobs: function () { loadJobs('tbJobs'); } };

  document.addEventListener('DOMContentLoaded', function () {
    $('tbOpen').onclick = open;
    $('tbBack').onclick = close;
    $('tbSubject').onchange = syncPick;
    ['tbShootIn', 'tbChooseIn'].forEach(function (id) {
      $(id).onchange = function () { var f = this.files[0]; this.value = ''; if (f) analyze(f); };
    });
    $('tbCancel').onclick = function () { cancelRun++; st = null; wakeOff(); step('tbPick'); msg('やめました'); };
    $('tbRotate').onclick = rotateAll;
    $('tbSend').onclick = send;
    $('tbAgain').onclick = function () { cancelRun++; st = null; wakeOff(); step('tbPick'); msg(''); };
    $('tbNew').onclick = function () { st = null; step('tbPick'); msg(''); };
    $('tbJobsReload').onclick = function () { loadJobs('tbJobs'); };
    $('tbViewJobsReload').onclick = function () { loadJobs('tbViewJobs'); };
    window.addEventListener('beforeunload', function (ev) { if (st && st.busy === 'send') { ev.preventDefault(); ev.returnValue = ''; } });
  });
})();
