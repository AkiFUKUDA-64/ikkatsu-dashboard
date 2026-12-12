// 教科書動画の読み取り（v40〜）：ホームの「動画」。教科を選んで動画を撮る／選ぶ → ブラウザでページの写真を切り出す → 外したいものを外して送る。
// 書き起こしは API（教科書読み取り.js）が時間トリガーで Gemini に頼む。進み具合は 勉強 > 予想問題作成 と、この画面の下に出す。
// 切り出し（TbFrames：画面に依らない計算だけ。テストでも使う）v47〜
//   0.1秒ごと（3分を超える動画は0.2秒ごと）にコマを取り、縮小グレーで前のコマとの差・左右上下のずれ・鮮明さ（ラプラシアンの分散）を出す。
//   ページの区切りは「めくり」＝大きな差が数コマ続く山（手前のページをつかむ小さな山も同じめくり。ずらせば重なる山＝カメラを動かしただけは除く）。しきい値は動画ごと（差の25%点＝手持ちの揺れが基準）。
//   めくりとめくりの間（区間）から：カメラを左右（上下）に画面の2割以上動かしていれば、その前後から1枚ずつ（見開きを左右で撮る）。
//   動きが見えなくても1.5秒以上の区間は前半・後半から1枚ずつ（少し多めに送り、受け取った側がページ番号で重複をまとめる）。ほかは1枚。
//   各部分では、動きの小さい3割のコマのうち一番鮮明なもの。最大40枚。診断（動きのグラフ・数値）は端末の中だけ。
//   動画本体は送らない（GAS の容量上限）。選んだコマを長辺1600px・JPEG 品質0.8 で1枚ずつ送る。
(function (root) {
  var STEP = 0.1, STEP_LONG = 0.2, LONG_VIDEO = 180, MIN_STILL = 0.2, MAX_PAGES = 40;
  var MOVE_MIN = 6, MOVE_MAX = 30, MOVE_FRAC = 0.4;   // 動きのしきい値（前のコマとの平均の差 0〜255）
  var FLIP_MOVE = 2, FLIP_P90 = 0.8;   // めくり：動きのしきい値の2倍と、大きな動きの1割上位の8割の、大きい方以上
  var MIN_SHARP = 15;
  var PAN_FRAC = 0.2;     // 区間の中で画面の幅（高さ）の2割以上ずれたら、カメラを左右（上下）に動かした＝2ページ（見開きを左右で撮る）
  var SPLIT_LONG = 1.5;   // ずれが見えなくても、落ち着いている所がこれ以上長い区間は前半・後半から1枚ずつ（受け取った側がページ番号で重複をまとめる）     // これより平らなコマ（真っ暗・真っ白）はページにしない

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
  function quantile(arr, q) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    return a[Math.min(a.length - 1, Math.floor(q * (a.length - 1)))];
  }
  /** 動画の長さ → コマを取る間隔 */
  function stepFor(dur) { return dur > LONG_VIDEO ? STEP_LONG : STEP; }
  /**
   * v46〜 の判定：めくり（大きな動きのかたまり）で区切り、区切りの間ごとに1ページ。
   *   実データ（iPhone・手持ち）：止めていても前のコマとの差は 6〜9 で揺れ続け、「止まり」を待つやり方では取りこぼす。
   *   一方、紙をめくると 30〜45 の大きな山が数コマ続き、その手前 0.5〜1.5秒に、ページをつかむ中くらいの山が付く。
   *   1. 静かさの目安 base = 差の25%点。めくりの山 = 局所最大で max(base×3.5, 大きな差(95%点)×0.45, 12) 以上、
   *      かつ max(base×1.8, めくり×0.4)（act）以上のコマが3つ以上続く/まとまる（一瞬のぶれは数えない）
   *   2. 動いている範囲がつながる山、1.5秒以内で片方が7割未満の山（つかむ・持ち上げる動き）は1回のめくり。めくりの「動いている範囲」= 山から前後へ act 以上のコマ（0.1秒だけの切れ目は続きとみなす）、前は最大2秒・後ろは最大1秒
   *   3. 動いている範囲の外（落ち着いている所）が 0.2秒以上あれば1ページ。動きの小さい3割のコマのうち一番鮮明なもの
   * diffs: m[i]＝コマ i と i-1 の差（m[0] は使わない）、ts: 時刻、sharp: 鮮明さ
   */
  function segmentPages(m, ts, sharp, opt) {
    opt = opt || {};
    var n = ts.length, max = opt.max || MAX_PAGES, minSharp = opt.minSharp == null ? MIN_SHARP : opt.minSharp, i, k;
    var out = { pages: [], dropped: 0, flips: [], segs: [], base: 0, thr: 0, act: 0, step: STEP };
    if (!n) return out;
    var step = n > 1 ? (ts[n - 1] - ts[0]) / (n - 1) : STEP;
    var fm = m, rm = opt.flipDiff || null;   // めくりは生の差で見る。ずらして重ねた差（rm）は、カメラを動かしただけの山を外すのに使う
    var d = fm.slice(1).filter(isFinite);
    var base = quantile(d, 0.25), thr = Math.max(base * 3.5, quantile(d, 0.95) * 0.45, 12), act = Math.max(base * 1.8, thr * 0.4, 4);
    out.base = base; out.thr = thr; out.act = act; out.step = step; out.fm = opt.flipDiff || null; out.pans = []; out.shift = opt.shift || null;
    var gap = Math.floor(0.1 / step + 1e-6), back = Math.round(2 / step), fwd = Math.round(1 / step), join = 1.5;
    var busy = new Uint8Array(n), flips = [];
    for (i = 1; i < n; i++) {
      if (!(fm[i] >= thr && fm[i] >= (fm[i - 1] || 0) && fm[i] >= (i + 1 < n ? fm[i + 1] : 0))) continue;
      // 山の前後で act 以上のコマを広げる
      var a = i, b = i, cnt = 1, miss = 0;
      for (k = i - 1; k >= 1 && i - k <= back; k--) { if (fm[k] >= act) { a = k; cnt++; miss = 0; } else if (++miss > gap) break; }
      miss = 0;
      for (k = i + 1; k < n && k - i <= fwd; k++) { if (fm[k] >= act) { b = k; cnt++; miss = 0; } else if (++miss > gap) break; }
      if (cnt < 3) continue;   // 一瞬のぶれ
      if (rm) {   // ずらせば重なる（カメラを左右に動かした・手が流れた）だけなら、めくりではない
        var rmax = 0;
        for (k = a; k <= b; k++) if (rm[k] > rmax) rmax = rm[k];
        if (rmax < Math.max(act, thr * 0.5)) { (out.pans = out.pans || []).push({ t: ts[i], peak: fm[i], rest: rmax }); continue; }
      }
      var last = flips[flips.length - 1];
      // 1回のめくり：動いている範囲がつながっている、または 1.5秒以内で片方がはっきり小さい（ページをつかむ・持ち上げる動き）
      if (last && (a <= last.b + 1 || (ts[i] - ts[last.i] <= join && Math.min(fm[i], last.peak) < Math.max(fm[i], last.peak) * 0.7))) { last.a = Math.min(last.a, a); last.b = Math.max(last.b, b); if (fm[i] > last.peak) { last.peak = fm[i]; last.i = i; } continue; }
      flips.push({ i: i, a: a, b: b, peak: fm[i] });
    }
    // m[k] はコマ k-1 と k の間の動き。m[a..b] が大きい → 動いている途中のコマは a 〜 b-1（a-1 と b は止まっている側）
    flips.forEach(function (f) { for (k = f.a; k < f.b; k++) busy[k] = 1; f.t = ts[f.i]; f.t0 = ts[f.a]; f.t1 = ts[Math.max(f.a, f.b - 1)]; });
    out.flips = flips;
    var need = Math.max(2, Math.round(0.2 / step) + 1);   // 落ち着いている所が 0.2秒ぶん（コマ数）
    var sh = opt.shift;
    /** 区間の中で動きの小さい3割のコマのうち一番鮮明なもの（動き：前後の差の大きい方。めくりのすぐ隣は大きく出る） */
    function bestOf(idx) {
      if (idx.length < need) return -1;
      var mv = idx.map(function (k2) { var x = k2 > 0 ? m[k2] : Infinity, y = k2 + 1 < n ? m[k2 + 1] : Infinity; return Math.min(Math.max(isFinite(x) ? x : y, isFinite(y) ? y : x), 1e9); });
      var cut = quantile(mv, 0.3), best = -1;
      idx.forEach(function (k2, j) { if (mv[j] <= cut && (best < 0 || sharp[k2] > sharp[best])) best = k2; });
      return best;
    }
    /** 区間を1〜2つに分ける：カメラを左右（上下）に動かした所 → そこで2つ。見えなくても長い区間 → 前半・後半。ほかは1つ */
    function splitSeg(idx, seg) {
      seg.why = '1枚';
      if (sh) {
        var axis = null, best = 0;
        ['x', 'y'].forEach(function (ax) {
          var c = 0, lo2 = 0, hi2 = 0, arr = sh[ax];
          for (var j = 1; j < idx.length; j++) { c += arr[idx[j]]; lo2 = Math.min(lo2, c); hi2 = Math.max(hi2, c); }
          var frac = (hi2 - lo2) / (ax === 'x' ? sh.w : sh.h);
          if (frac > best) { best = frac; axis = ax; }
        });
        seg.pan = Math.round(best * 100);
        if (best >= PAN_FRAC) {
          var cum = [0], arr2 = sh[axis];
          for (var j2 = 1; j2 < idx.length; j2++) cum.push(cum[j2 - 1] + arr2[idx[j2]]);
          var c0 = cum[0], c1 = cum[cum.length - 1], range = Math.max.apply(null, cum) - Math.min.apply(null, cum);
          var A = [], B = [];
          idx.forEach(function (k2, j) {
            if (Math.abs(cum[j] - c0) < range * 0.25 && !B.length) A.push(k2);       // 動かす前（はじめの位置の近く）
            else if (Math.abs(cum[j] - c1) < range * 0.25) B.push(k2);               // 動かした後（終わりの位置の近く）
          });
          if (A.length >= need && B.length >= need) { seg.why = 'パン'; seg.split = ts[B[0]]; return [A, B]; }
        }
      }
      if ((ts[idx[idx.length - 1]] - ts[idx[0]]) >= SPLIT_LONG - 1e-6) {
        var q4 = Math.ceil(idx.length * 0.4);   // 前の4割・後ろの4割から（真ん中は動かしている途中かもしれない）
        seg.why = '半分'; seg.split = ts[idx[Math.floor(idx.length / 2)]];
        return [idx.slice(0, q4), idx.slice(idx.length - q4)];
      }
      return [idx];
    }
    var segStart = 0;
    for (i = 0; i <= n; i++) {
      if (i < n && !busy[i]) continue;
      if (i > segStart) {
        var idx = []; for (k = segStart; k < i; k++) idx.push(k);
        var seg = { t0: ts[segStart], t1: ts[i - 1] };
        out.segs.push(seg);
        if (idx.length < need) { seg.kind = 'short'; }
        else {
          var parts = splitSeg(idx, seg), picks = [];
          parts.forEach(function (part) { var b = bestOf(part); if (b >= 0 && sharp[b] >= minSharp) picks.push(b); });
          // 前半・後半の2枚が近すぎる（0.8秒未満）なら同じ絵なので、鮮明な方の1枚に
          if (seg.why === '半分' && picks.length === 2 && ts[picks[1]] - ts[picks[0]] < 0.8 - 1e-6) { picks = [sharp[picks[1]] > sharp[picks[0]] ? picks[1] : picks[0]]; seg.why = '1枚'; delete seg.split; }
          var got = picks.length;
          picks.forEach(function (b) { out.pages.push({ t: ts[b], sharp: sharp[b], i: b, why: seg.why }); });
          seg.kind = got ? 'page' : 'flat'; seg.n = got;
        }
      }
      segStart = i + 1;
    }
    out.dropped = Math.max(0, out.pages.length - max);
    out.pages = out.pages.slice(0, max);
    return out;
  }
  /** 縮小グレー2枚の平行移動（列・行の平均の並びを一番よく重なるようにずらす）→ {x, y}（b は a から右へ x・下へ y ずれた） */
  function shiftOf(a, b, w, h) {
    function prof(g, cols) {
      var n = cols ? w : h, p = new Float64Array(n), s = 0, i, x, y;
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) p[cols ? x : y] += g[y * w + x];
      for (i = 0; i < n; i++) { p[i] /= cols ? h : w; s += p[i]; }
      s /= n; for (i = 0; i < n; i++) p[i] -= s;
      return p;
    }
    function best(pa, pb) {
      var n = pa.length, S = Math.max(1, Math.round(n * 0.15)), bd = 0, bc = Infinity;
      for (var d = -S; d <= S; d++) {
        var c = 0, cnt = 0;
        for (var i = Math.max(0, -d); i < Math.min(n, n - d); i++) { c += Math.abs(pa[i] - pb[i + d]); cnt++; }
        c /= cnt; if (c < bc - 1e-9 || (Math.abs(c - bc) < 1e-9 && Math.abs(d) < Math.abs(bd))) { bc = c; bd = d; }
      }
      return bd + 0;   // pb[i+d]≈pa[i] → 中身は d だけ動いた（+0 で -0 を 0 に）
    }
    return { x: best(prof(a, true), prof(b, true)), y: best(prof(a, false), prof(b, false)) };
  }
  /** b を (-dx, -dy) ずらして a と重ねたときの平均の差（重なる所だけ） */
  function shiftedDiff(a, b, w, h, dx, dy) {
    var s = 0, n = 0;
    for (var y = Math.max(0, -dy); y < Math.min(h, h - dy); y++) {
      var ia = y * w, ib = (y + dy) * w + dx;
      for (var x = Math.max(0, -dx); x < Math.min(w, w - dx); x++) { s += Math.abs(a[ia + x] - b[ib + x]); n++; }
    }
    return n ? s / n : Infinity;
  }
  /** samples: [{t, thumb, w?, h?, sharp}] → segmentPages の結果に m を足したもの（w・h があれば左右・上下のずれも見る） */
  function pickPages(samples, opt) {
    var m = [Infinity];
    for (var i = 1; i < samples.length; i++) m.push(meanDiff(samples[i].thumb, samples[i - 1].thumb));
    opt = opt || {};
    var s0 = samples[0];
    if (s0 && s0.w && s0.h && !opt.shift) {
      var sx = [0], sy = [0], mr = [Infinity];
      for (i = 1; i < samples.length; i++) {
        var d = shiftOf(samples[i - 1].thumb, samples[i].thumb, s0.w, s0.h);
        sx.push(d.x); sy.push(d.y);
        mr.push(shiftedDiff(samples[i - 1].thumb, samples[i].thumb, s0.w, s0.h, d.x, d.y));
      }
      // めくりは「ずらしても重ならない差」で見る（カメラを左右に動かした・手が流れただけなら小さい）
      opt = Object.assign({}, opt, { shift: { x: sx, y: sy, w: s0.w, h: s0.h }, flipDiff: mr });
    }
    var r = segmentPages(m, samples.map(function (x) { return x.t; }), samples.map(function (x) { return x.sharp; }), opt);
    r.m = m;
    return r;
  }
  /**
   * samples: [{t, thumb(グレーの縮小), sharp}]（時間順・一定間隔）→ {pages:[{t, sharp, i}], dropped, move, flip}
   *   1. 前のコマとの差 m[i]。動きのしきい値 move を動画ごとに決め、m < move が続く所を「めくりの間」とする
   *   2. その中に、差がとくに小さい（move の6割未満、またはその区間の一番小さい差の1.5倍以内）所が 0.2秒ぶん続けば止まった＝1ページ
   *      （0.1秒ごとなら同じコマ3枚、0.2秒ごとなら2枚。0.5秒以上の区間はそれだけでページ）。止まったコマのうち一番鮮明なもの
   *   3. となりの候補との間の一番大きな動きが「めくり」に届かなければ同じページ（鮮明な方を残す）
   */
  function pickPagesV44(samples, opt) {
    opt = opt || {};
    var n = samples.length, max = opt.max || MAX_PAGES;
    var minSharp = opt.minSharp == null ? MIN_SHARP : opt.minSharp;
    if (!n) return { pages: [], dropped: 0, move: 0, flip: 0 };
    var m = [Infinity], i;
    for (i = 1; i < n; i++) m.push(meanDiff(samples[i].thumb, samples[i - 1].thumb));
    var step = n > 1 ? (samples[n - 1].t - samples[0].t) / (n - 1) : STEP;
    var need = Math.max(1, Math.round((opt.minStill || MIN_STILL) / step));   // 小さい差がいくつ続けば「止まった」か
    var diffs = m.slice(1), p90 = quantile(diffs, 0.9);
    var move = opt.still || Math.min(MOVE_MAX, Math.max(MOVE_MIN, p90 * MOVE_FRAC));
    var flip = opt.flip || Math.max(move * FLIP_MOVE, p90 * FLIP_P90);
    var lo = move * 0.6;
    // めくりの間：m[a..b] < move（コマ a-1 〜 b）
    var runs = [], start = -1;
    for (i = 1; i <= n; i++) {
      var still = i < n && m[i] < move;
      if (still && start < 0) start = i;
      if (!still && start >= 0) { runs.push([start, i - 1]); start = -1; }
    }
    var pages = [], log = [];   // log: 区間ごとの判断（診断用）{a, b, t0, t1, kind: 'page'|'merge'|'short'|'flat', t, peak}
    runs.forEach(function (r) {
      var minM = Infinity, k, L = { t0: samples[Math.max(0, r[0] - 1)].t, t1: samples[r[1]].t };
      log.push(L);
      for (k = r[0]; k <= r[1]; k++) if (m[k] < minM) minM = m[k];
      var cut = Math.max(lo, minM * 1.5), long = (r[1] - r[0] + 1) * step >= 0.5 - 1e-6;
      var quiet = [], len = 0, ok = long;
      for (k = r[0]; k <= r[1]; k++) {
        if (m[k] <= cut) { len++; if (len >= need) ok = true; if (quiet[quiet.length - 1] !== k - 1) quiet.push(k - 1); quiet.push(k); }
        else len = 0;
      }
      L.minM = minM;
      if (!ok || !quiet.length) { L.kind = 'short'; return; }
      var best = quiet[0];
      quiet.forEach(function (k2) { if (samples[k2].sharp > samples[best].sharp) best = k2; });
      var s = samples[best];
      L.t = s.t; L.sharp = s.sharp;
      if (s.sharp < minSharp) { L.kind = 'flat'; return; }
      var prev = pages[pages.length - 1];
      if (prev) {
        var peak = 0;
        for (k = prev.i + 1; k <= best; k++) if (m[k] > peak) peak = m[k];
        L.peak = peak;
        if (peak < flip) {   // めくっていない：同じページ
          L.kind = 'merge'; L.into = prev.t;
          if (s.sharp > prev.sharp) pages[pages.length - 1] = { t: s.t, sharp: s.sharp, i: best };
          return;
        }
      }
      L.kind = 'page';
      pages.push({ t: s.t, sharp: s.sharp, i: best });
    });
    return { pages: pages.slice(0, max), dropped: Math.max(0, pages.length - max), move: move, flip: flip, lo: lo, step: step, m: m, log: log };
  }
  /** v43 までの判定（診断で v44 と比べるためだけに残す）：0.2秒ごと・差 7 未満が 0.4秒以上・似たページ（差 6 未満）は1枚 */
  function pickPagesV43(samples) {
    var n = samples.length;
    if (n > 1 && (samples[n - 1].t - samples[0].t) / (n - 1) < 0.15) samples = samples.filter(function (x, i) { return i % 2 === 0; });
    var runs = [], start = 0, i;
    for (i = 1; i <= samples.length; i++) {
      var moving = i === samples.length || meanDiff(samples[i].thumb, samples[i - 1].thumb) >= 7;
      if (moving) {
        if (samples[i - 1].t - samples[start].t >= 0.4 - 1e-6) runs.push([start, i - 1]);
        start = i;
      }
    }
    var pages = [];
    runs.forEach(function (r) {
      var best = r[0];
      for (var k = r[0]; k <= r[1]; k++) if (samples[k].sharp > samples[best].sharp) best = k;
      var s = samples[best];
      if (s.sharp < MIN_SHARP) return;
      var dup = -1;
      for (var p = 0; p < pages.length; p++) if (meanDiff(samples[pages[p].i].thumb, s.thumb) < 6) { dup = p; break; }
      if (dup < 0) pages.push({ t: s.t, sharp: s.sharp, i: best });
      else if (s.sharp > pages[dup].sharp) pages[dup] = { t: s.t, sharp: s.sharp, i: best };
    });
    return { pages: pages.slice(0, MAX_PAGES), dropped: Math.max(0, pages.length - MAX_PAGES) };
  }
  var TbFrames = { STEP: STEP, shiftOf: shiftOf, pickPagesV43: pickPagesV43, pickPagesV44: pickPagesV44, segmentPages: segmentPages, MAX_PAGES: MAX_PAGES, stepFor: stepFor, toGray: toGray, meanDiff: meanDiff, lapVar: lapVar, pickPages: pickPages };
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
    if (d.move != null) parts.push('動きのしきい値 ' + d.move);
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

  // ---- 診断：動きの大きさのグラフと数値（端末の中で表示するだけ。どこにも送らない）
  function r1(x) { return Math.round(x * 10) / 10; }
  function buildDbg(samples, r) {
    r = r || F.pickPages(samples);
    var r43 = F.pickPagesV43(samples), r44 = F.pickPagesV44(samples), m = r.m.slice(1).filter(isFinite);
    var srt = m.slice().sort(function (a, b) { return a - b; });
    var qt = function (q) { return srt.length ? srt[Math.min(srt.length - 1, Math.floor(q * (srt.length - 1)))] : 0; };
    var ts = samples.map(function (x) { return x.t; }), L = [], tt = function (x) { return r1(x.t); };
    L.push('教科書読み取りの診断 ' + (window.APP_VERSION || ''));
    L.push('動画 ' + (st && st.info || '?') + '・コマ ' + r1(r.step) + '秒ごと ' + samples.length + '枚（最後 ' + r1(ts[ts.length - 1]) + '秒）');
    L.push('差分: 最小 ' + r1(qt(0)) + ' / 25% ' + r1(qt(0.25)) + ' / 中央 ' + r1(qt(0.5)) + ' / 75% ' + r1(qt(0.75)) + ' / 90% ' + r1(qt(0.9)) + ' / 最大 ' + r1(qt(1)));
    L.push('しきい値: 静か ' + r1(r.base) + ' / 動き ' + r1(r.act) + ' / めくり ' + r1(r.thr));
    L.push('ページ数: 今 ' + r.pages.length + ' / v44 ' + r44.pages.length + ' / v43 ' + r43.pages.length);
    L.push('ページ: ' + r.pages.map(function (p) { return r1(p.t) + (p.why && p.why !== '1枚' ? (p.why === 'パン' ? 'パ' : '半') : ''); }).join(' '));
    L.push('めくり ' + r.flips.length + ': ' + r.flips.map(function (f) { return r1(f.t) + '(' + r1(f.t0) + '-' + r1(f.t1) + ' 山' + Math.round(f.peak) + ')'; }).join(' '));
    L.push('区間 ' + r.segs.length + '（ずれ＝区間の中で横・縦に動いた幅の%）: ' + r.segs.map(function (x) { return r1(x.t0) + '-' + r1(x.t1) + ' ' + (x.why || x.kind) + (x.pan != null ? ' ずれ' + x.pan + '%' : '') + (x.split != null ? ' 分' + r1(x.split) : ''); }).join(' / '));
    var ng = r.segs.filter(function (x) { return x.kind !== 'page'; });
    L.push('ページにしなかった間 ' + ng.length + ': ' + ng.map(function (x) { return r1(x.t0) + '-' + r1(x.t1) + (x.kind === 'flat' ? '平ら' : '短い'); }).join(' '));
    L.push('v44 ページ: ' + r44.pages.map(tt).join(' '));
    L.push('v43 ページ: ' + r43.pages.map(tt).join(' '));
    L.push('差分（' + r1(r.step) + '秒ごと・整数。最初は0秒→次）:');
    L.push(r.m.slice(1).map(function (x) { return Math.round(x); }).join(' '));
    if (r.pans && r.pans.length) L.push('めくりにしなかった山（ずらせば重なる＝カメラを動かした）: ' + r.pans.map(function (x) { return r1(x.t) + '(山' + Math.round(x.peak) + '→' + Math.round(x.rest) + ')'; }).join(' '));
    if (r.fm) { L.push('ずらして重ねた差:'); L.push(r.fm.slice(1).map(function (x) { return Math.round(x); }).join(' ')); }
    if (r.shift) { L.push('横のずれ（px/' + r.shift.w + '）:'); L.push(r.shift.x.slice(1).join(' ')); L.push('縦のずれ（px/' + r.shift.h + '）:'); L.push(r.shift.y.slice(1).join(' ')); }
    return { r: r, r43: r43, r44: r44, samples: ts, text: L.join('\n'), head: 'ページ数 今：' + r.pages.length + '　v44：' + r44.pages.length + '　v43：' + r43.pages.length + '　（めくり ' + r.flips.length + '回）' };
  }
  function renderDbg(d) {
    var box = $('tbDbg');
    if (!d) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    $('tbDbgHead').textContent = d.head;
    $('tbDbgText').value = d.text;
    drawDbg(d);
    box.ontoggle = function () { if (box.open) drawDbg(d); };
  }
  function drawDbg(d) {
    var cv = $('tbDbgCv'), r = d.r, ts = d.samples;
    var W = cv.clientWidth || 340, H = cv.clientHeight || 180, dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    var c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    var padL = 26, padR = 4, padT = 12, padB = 26, pw = W - padL - padR, ph = H - padT - padB;
    var tEnd = ts[ts.length - 1] || 1, ms = r.m.slice(1).filter(isFinite).sort(function (a, b) { return a - b; });
    var yMax = Math.max(10, r.thr * 1.4, ms.length ? ms[Math.floor(0.98 * (ms.length - 1))] : 0);
    var X = function (t) { return padL + t / tEnd * pw; }, Y = function (v) { return padT + ph - Math.min(v, yMax) / yMax * ph; };
    c.font = '10px sans-serif'; c.fillStyle = '#8e8e93'; c.strokeStyle = '#e5e5ea'; c.lineWidth = 1;
    var tick = tEnd > 120 ? 20 : tEnd > 40 ? 10 : 5;
    for (var t = 0; t <= tEnd; t += tick) { c.beginPath(); c.moveTo(X(t), padT); c.lineTo(X(t), padT + ph); c.stroke(); c.fillText(t + 's', X(t) - 6, H - 4); }
    function hline(v, col, dash, label) {
      c.save(); c.strokeStyle = col; c.setLineDash(dash); c.beginPath(); c.moveTo(padL, Y(v)); c.lineTo(padL + pw, Y(v)); c.stroke(); c.restore();
      c.fillStyle = col; c.fillText(String(Math.round(v)), 2, Y(v) + 3);
    }
    c.fillStyle = 'rgba(208,49,45,0.10)';   // めくりの動いている範囲
    r.flips.forEach(function (f) { c.fillRect(X(f.t0), padT, Math.max(2, X(f.t1) - X(f.t0)), ph); });
    c.strokeStyle = '#5b6b80'; c.lineWidth = 1; c.beginPath();
    if (r.fm) {   // ずらして重ねた差（薄い線）
      c.strokeStyle = 'rgba(47,111,219,0.45)'; c.beginPath();
      for (var j = 1; j < r.fm.length; j++) { var xx = X(ts[j]), yy = Y(r.fm[j]); if (j === 1) c.moveTo(xx, yy); else c.lineTo(xx, yy); }
      c.stroke();
    }
    var gm = r.m;
    for (var i = 1; i < gm.length; i++) { var x = X(ts[i]), y = Y(gm[i]); if (i === 1) c.moveTo(x, y); else c.lineTo(x, y); }
    c.stroke();
    hline(r.base, '#8e8e93', [2, 3]); hline(r.act, '#e08a00', []); hline(r.thr, '#d0312d', [5, 3]);
    function tri(t, col, up) {
      var x = X(t), y = up ? padT + ph + 2 : padT - 2; c.fillStyle = col; c.beginPath();
      if (up) { c.moveTo(x, y); c.lineTo(x - 4, y + 7); c.lineTo(x + 4, y + 7); } else { c.moveTo(x, y); c.lineTo(x - 4, y - 7); c.lineTo(x + 4, y - 7); }
      c.fill();
    }
    c.strokeStyle = '#1e9e4a'; c.setLineDash([2, 2]);   // 区間を2つに分けた所
    r.segs.forEach(function (x) { if (x.split != null) { c.beginPath(); c.moveTo(X(x.split), padT); c.lineTo(X(x.split), padT + ph); c.stroke(); } });
    c.setLineDash([]);
    r.pages.forEach(function (p) { tri(p.t, '#1e9e4a', true); });
    d.r43.pages.forEach(function (p) { tri(p.t, '#2f6fdb', false); });
  }
  function copyDbg() {
    var ta = $('tbDbgText');
    var done = function () { $('tbDbgCopy').textContent = 'コピーしました'; setTimeout(function () { $('tbDbgCopy').textContent = '数値をコピー'; }, 2000); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(done, function () { ta.select(); });
    else { ta.focus(); ta.select(); try { document.execCommand('copy'); done(); } catch (e) {} }
  }

  function analyze(file) {
    var my = ++cancelRun, subject = $('tbSubject').value;
    st = { subject: subject, pages: [], busy: 'cut' };
    step('tbWork'); $('tbBar').style.width = '0%'; msg(''); showDiag(''); renderDbg(null);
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
      var dur = v.duration, stp = F.stepFor(dur), n = Math.floor(dur / stp) + 1, i = 0;
      if (dur > 15 * 60) throw new Error('動画が長すぎます（15分まで）。分けて撮ってください');
      st.info = v.videoWidth + '×' + v.videoHeight + '・' + dur.toFixed(1) + '秒';
      function next() {
        if (my !== cancelRun) throw new Error('cancel');
        if (i >= n) return;
        var t = Math.min(i * stp, Math.max(0, dur - 0.05));
        return seekR(t).then(function () {
          var th = draw(v, THUMB, small), sh = draw(v, SHARP_SIDE, mid), g = grayOf(th);
          if (i === 0) { var s = 0; for (var k = 0; k < g.length; k++) s += g[k]; diag.bright = Math.round(s / g.length); }
          samples.push({ t: t, thumb: g, w: th.width, h: th.height, sharp: F.lapVar(grayOf(sh), sh.width, sh.height) });
          i++;
          if (i % 10 === 0 || i === n) {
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
      try { st.dbgData = buildDbg(samples, r); } catch (e) { st.dbgData = null; }
      diag.move = r.act.toFixed(1) + '・めくり ' + r.thr.toFixed(1);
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
      renderDbg(st.dbgData);
    }).catch(function (err) {
      if (my !== cancelRun) return;
      if (err.message !== 'cancel' && samples.length > 5) { try { renderDbg(buildDbg(samples)); } catch (e) {} }   // 途中まででも、動きのグラフは出す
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
    $('tbRevHead').textContent = st.subject + '：' + st.pages.length + 'ページ見つかりました' + (st.dropped ? '（' + TbFrames.MAX_PAGES + '枚を超えた ' + st.dropped + '枚は入れていません。分けて撮ってください）' : '');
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
      // 書き起こせなかったページ：もう一度読ませる・撮り直す（送っている途中は出さない）
      var fails = j.stage === '送信中' ? '' : (j.failedDetail || []).map(function (f) {
        return '<div class="tb-fail" data-job="' + e(j.id) + '" data-n="' + f.n + '"><div><b>p' + (f.n < 10 ? '0' : '') + f.n + '</b> 書き起こせませんでした' +
          (f.error ? '<span class="muted">：' + e(f.error) + '</span>' : '') + '</div>' +
          '<div class="tb-fail-btns"><button type="button" class="btn secondary small" data-act="retry">もう一度読ませる</button>' +
          '<button type="button" class="btn secondary small" data-act="retake">撮り直す</button></div><div class="tb-fail-msg muted"></div></div>';
      }).join('');
      // ページ番号が抜けている：そのページ番号を指定して撮り直す（足す）
      var miss = j.stage === '送信中' ? [] : (j.missing || []);
      var missHtml = miss.slice(0, 10).map(function (pn) {
        return '<div class="tb-fail" data-job="' + e(j.id) + '" data-page="' + e(pn) + '"><div><b>p.' + e(pn) + '</b> が抜けています' +
          (j.failed ? '<span class="muted">（書き起こせなかった写真のページかもしれません）</span>' : '') + '</div>' +
          '<div class="tb-fail-btns"><button type="button" class="btn secondary small" data-act="retake">撮り直す（p.' + e(pn) + ' として足す）</button></div>' +
          '<div class="tb-fail-msg muted"></div></div>';
      }).join('') + (miss.length > 10 ? '<div class="muted">ほかにも ' + (miss.length - 10) + 'ページ抜けています（' + miss.slice(10).map(function (x) { return 'p.' + e(x); }).join('・') + '）</div>' : '');
      var dups = (j.dups || []).length ? '<div class="muted">同じページ番号が2枚以上：' + j.dups.map(function (x) { return 'p.' + e(x); }).join('・') + '（よく読めている方を使いました）</div>' : '';
      fails += missHtml + dups;
      return '<div class="tb-job"><div class="top"><b>' + e(j.subject) + '</b><span class="badge ' + (STAGE_CLASS[j.stage] || '') + '">' + e(j.stage) + '</span></div>' +
        '<div class="muted">' + e(hm(j.createdAt)) + '　' + nums + (j.error ? '<br><span class="error">' + e(j.error) + '</span>' : '') + '</div>' + fails + '</div>';
    }).join('') + '<div class="muted tb-checked">' + e(r.checkedAt) + ' 時点。書き起こしたものは 予想問題/科目フォルダ/教科書読み取り_科目.md にまとまります</div>';
  }
  function loadJobs(boxId) {
    var box = $(boxId);
    if (!box) return;
    api('tb_list', {}).then(function (r) { box.className = ''; box.innerHTML = jobsHtml(r); }, function (err) {
      if (!err.auth) { box.className = 'error'; box.textContent = '進み具合を読めませんでした: ' + err.message; }
    });
  }

  function reloadAllJobs() { loadJobs('tbViewJobs'); loadJobs('tbJobs'); }

  // ---- 書き起こせなかったページを直す（もう一度読ませる・撮り直す）
  /** 撮った写真（iPhone の向きはそのまま）→ 長辺1600px・JPEG 品質0.8 の data URL */
  function photoToJpeg(file) {
    function fromImg() {
      return new Promise(function (res, rej) {
        var url = URL.createObjectURL(file), img = new Image();
        img.onload = function () { URL.revokeObjectURL(url); res(img); };
        img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('この写真を読めませんでした')); };
        img.src = url;
      });
    }
    var load = window.createImageBitmap ? createImageBitmap(file, { imageOrientation: 'from-image' }).catch(fromImg) : fromImg();
    return load.then(function (im) {
      var w = im.width || im.naturalWidth, h = im.height || im.naturalHeight, sc = Math.min(1, OUT_SIDE / Math.max(w, h));
      if (!w || !h) throw new Error('この写真を読めませんでした');
      var cv = document.createElement('canvas');
      cv.width = Math.round(w * sc); cv.height = Math.round(h * sc);
      cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
      if (im.close) im.close();
      return cv.toDataURL('image/jpeg', QUALITY);
    });
  }
  var retakeFor = null;   // {jobId, n?, pageNumber?, row}
  /** 撮り直す：カメラ／写真を選んでもらい、そのページとして足す。opts: {jobId, n} か {jobId, pageNumber}（抜けたページを足すとき） */
  function retakePage(opts, row) {
    retakeFor = { jobId: opts.jobId, n: opts.n, pageNumber: opts.pageNumber, row: row || null };
    var inp = $('tbRetakeIn'); inp.value = ''; inp.click();
  }
  function rowMsg(row, text, cls) {
    var m = row && row.querySelector('.tb-fail-msg');
    if (m) { m.className = 'tb-fail-msg ' + (cls || 'muted'); m.textContent = text; }
  }
  function rowBusy(row, on) { if (row) row.querySelectorAll('button').forEach(function (b) { b.disabled = on; }); }
  function onRetakeFile(file) {
    var x = retakeFor; retakeFor = null;
    if (!x || !file) return;
    rowBusy(x.row, true); rowMsg(x.row, '写真を縮めています…');
    photoToJpeg(file).then(function (img) {
      rowMsg(x.row, '送っています…');
      var p = { jobId: x.jobId, image: img };
      if (x.n) p.n = x.n; else p.pageNumber = x.pageNumber;
      return api('tb_retake', p);
    }).then(function (r) {
      if (!r.ok) throw new Error(r.error);
      rowMsg(x.row, '撮り直しを送りました。数分のうちに書き起こします', 'ok');
      setTimeout(reloadAllJobs, 1500);
    }).catch(function (err) {
      rowBusy(x.row, false);
      if (!err.auth) rowMsg(x.row, '送れませんでした: ' + err.message, 'error');
    });
  }
  function onFailClick(ev) {
    var b = ev.target.closest && ev.target.closest('.tb-fail button');
    if (!b) return;
    var row = b.closest('.tb-fail'), jobId = row.dataset.job, n = Number(row.dataset.n);
    if (row.dataset.page) { retakePage({ jobId: jobId, pageNumber: row.dataset.page }, row); return; }   // 抜けたページを足す
    if (b.dataset.act === 'retake') { retakePage({ jobId: jobId, n: n }, row); return; }
    rowBusy(row, true); rowMsg(row, '頼んでいます…');
    api('tb_retry', { jobId: jobId, n: n }).then(function (r) {
      if (!r.ok) throw new Error(r.error);
      rowMsg(row, 'もう一度読ませます。数分のうちに書き起こします', 'ok');
      setTimeout(reloadAllJobs, 1500);
    }).catch(function (err) {
      rowBusy(row, false);
      if (!err.auth) rowMsg(row, 'できませんでした: ' + err.message, 'error');
    });
  }

  window.Textbook = { open: open, close: close, loadJobs: function () { loadJobs('tbJobs'); }, retakePage: retakePage, photoToJpeg: photoToJpeg };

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
    $('tbDbgCopy').onclick = copyDbg;
    $('tbAgain').onclick = function () { cancelRun++; st = null; wakeOff(); step('tbPick'); msg(''); };
    $('tbNew').onclick = function () { st = null; step('tbPick'); msg(''); };
    $('tbJobsReload').onclick = function () { loadJobs('tbJobs'); };
    $('tbViewJobsReload').onclick = function () { loadJobs('tbViewJobs'); };
    document.addEventListener('click', onFailClick);
    $('tbRetakeIn').onchange = function () { var f = this.files[0]; this.value = ''; onRetakeFile(f); };
    window.addEventListener('beforeunload', function (ev) { if (st && st.busy === 'send') { ev.preventDefault(); ev.returnValue = ''; } });
  });
})();
