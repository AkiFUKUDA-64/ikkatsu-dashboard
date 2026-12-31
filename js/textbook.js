// 教科書動画の読み取り（v40〜、v67 動画主経路化）：ホームの「動画」または 勉強 > 予想問題作成 から。
//   教科を選んでページをめくる動画を撮る／選ぶ → ブラウザでコマを切り出し（めくり途中・ブレ・重複コマを除外）→ 見直して tb_video_ingest でまとめて（大きい場合はチャンクで）送る。
// 書き起こしは API（教科書読み取り.js）が時間トリガーで Gemini に頼み、ページ番号で順序付け＆欠けページを検出する。進み具合は 勉強 > 予想問題作成 と、この画面の下に出す。
// 切り出し（TbFrames：画面に依らない計算だけ。テストでも使う：node tests/textbook_test.js）
//   0.1秒ごと（3分を超える動画は0.2秒ごと）にコマを取り、縮小グレーで前のコマとの差・左右上下のずれ・鮮明さ（ラプラシアンの分散）を出す。
//   v59〜 ページの区切りは「めくり」＝前後2秒の普段の揺れ（差の中央値。高速連続めくり時は25%点へ自動退避）より目立って高い山（周りと比べる。動画全体で1つのしきい値は使わない）。
//   めくり同士は原則1.5秒以上離す（画像ありで視覚的に別ページなら0.5秒以上まで許容）。ずらせば重なる山＝カメラを動かしただけは除く。
//   ページ数を入れたとき：候補の山を強い順に「ページ数−1」か所選んで区切り、区間ごとに1枚（足りなければ「あと N 枚」）。
//   入れないとき（自動）：めくりとめくりの間（区間）から1枚。カメラを左右（上下）に画面の2割以上動かしていれば前後から1枚ずつ（見開き）。
//   さらに自動では、めくり途中・相対的なブレ・重複コマ（静止が長い分割や戻りページ）を除外し、各部分では動きの小さい3割のうち一番鮮明なコマを選ぶ。最大40枚。
//   動画本体は送らない（GAS の容量上限）。選んだコマを長辺1600px・JPEG 品質0.8 で tb_video_ingest にまとめて（大きい場合はチャンクで）送る。
(function (root) {
  var STEP = 0.1, STEP_LONG = 0.2, LONG_VIDEO = 180, MAX_PAGES = 40;
  var MIN_SHARP = 15;     // これより平らなコマ（真っ暗・真っ白）はページにしない（自動のとき）
  var PAN_FRAC = 0.2;     // 区間の中で画面の幅（高さ）の2割以上ずれたら、カメラを左右（上下）に動かした＝2ページ（見開きを左右で撮る）
  var SPLIT_LONG = 1.5;   // v59 まで：ずれが見えなくても、落ち着いている所がこれ以上長い区間は前半・後半から1枚ずつ
  // v59 局所判定
  var LOC_WIN = 2;        // 普段の揺れ＝前後2秒の差の中央値
  var LOC_RATIO = 1.5;    // めくり＝普段の揺れの1.5倍以上、かつ
  var LOC_ADD = 6;        //        普段の揺れより 6 以上（静かな動画では 25%点×0.8 の方が大きければそちら）高い
  var PEAK_WIN = 0.7;     // 山＝前後0.7秒の中で一番高いコマ
  var FLIP_GAP = 1.5;     // めくり同士は1.5秒以上離す
  var LONG_FACTOR = 1.8;  // 区間がめくり間隔（中央値）の1.8倍以上なら、前半・後半から1枚ずつ（めくりが3回以上見えたときだけ）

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

  /** 前後 win 秒の差の中央値（そのコマ自身は除く）＝そのあたりの普段の揺れ。
   *  連続高速めくり等で中央値が動き値に汚染された二峰性区間（q50 >= max(q25*2.5, q25+15)）だけ q25 にフォールバックする。fm[0] は使わない */
  function localBase(fm, step, win) {
    var n = fm.length, W = Math.max(2, Math.round(win / step)), out = [Infinity];
    for (var i = 1; i < n; i++) {
      var w = [];
      for (var k = Math.max(1, i - W); k <= Math.min(n - 1, i + W); k++) if (k !== i && isFinite(fm[k])) w.push(fm[k]);
      if (!w.length) { out.push(0); continue; }
      var q50 = quantile(w, 0.5), q25 = quantile(w, 0.25);
      out.push(q50 >= Math.max(q25 * 2.5, q25 + 15) ? q25 : q50);
    }
    return out;
  }
  /** 区間の中で動きの小さい3割のコマのうち一番鮮明なもの（動き：前後の差の大きい方。めくりのすぐ隣は大きく出る）。need コマ未満なら -1 */
  function bestFrame(idx, m, sharp, need) {
    var n = m.length;
    if (!idx.length || idx.length < need) return -1;
    var mv = idx.map(function (k2) { var x = k2 > 0 ? m[k2] : Infinity, y = k2 + 1 < n ? m[k2 + 1] : Infinity; return Math.min(Math.max(isFinite(x) ? x : y, isFinite(y) ? y : x), 1e9); });
    var cut = quantile(mv, 0.3), best = -1;
    idx.forEach(function (k2, j) { if (mv[j] <= cut && (best < 0 || sharp[k2] > sharp[best])) best = k2; });
    return best;
  }
  /** 区間の中でカメラを左右（上下）に画面の2割以上動かしたなら、動かす前・動かした後に分ける（できなければ null） */
  function panSplit(idx, sh, need, seg) {
    if (!sh) return null;
    var axis = null, best = 0;
    ['x', 'y'].forEach(function (ax) {
      var c = 0, lo2 = 0, hi2 = 0, arr = sh[ax];
      for (var j = 1; j < idx.length; j++) { c += arr[idx[j]]; lo2 = Math.min(lo2, c); hi2 = Math.max(hi2, c); }
      var frac = (hi2 - lo2) / (ax === 'x' ? sh.w : sh.h);
      if (frac > best) { best = frac; axis = ax; }
    });
    seg.pan = Math.round(best * 100);
    if (best < PAN_FRAC) return null;
    var cum = [0], arr2 = sh[axis];
    for (var j2 = 1; j2 < idx.length; j2++) cum.push(cum[j2 - 1] + arr2[idx[j2]]);
    var c0 = cum[0], c1 = cum[cum.length - 1], range = Math.max.apply(null, cum) - Math.min.apply(null, cum);
    var A = [], B = [];
    idx.forEach(function (k2, j) {
      if (Math.abs(cum[j] - c0) < range * 0.25 && !B.length) A.push(k2);       // 動かす前（はじめの位置の近く）
      else if (Math.abs(cum[j] - c1) < range * 0.25) B.push(k2);               // 動かした後（終わりの位置の近く）
    });
    return A.length >= need && B.length >= need ? [A, B] : null;
  }

  /**
   * v59〜 の判定（周りと比べる）
   *   実データ（iPhone・手持ち・30ページ・110秒）：そっとめくった所は山が 18〜26 しかなく、動画全体の分布から決めた1つのしきい値（26.7）に届かなかった。
   *   止めていても前のコマとの差は 6〜12 で揺れ、その大きさは場所によって違うので、前後2秒の普段の揺れと比べる。
   *   1. 普段の揺れ loc[i] = 前後2秒の差の中央値。山 = 前後0.7秒で一番高いコマ（1コマだけの手ぶれは比べる相手にしない）。強さ = 山 − loc
   *   2. めくり（自動）= 山 ≥ loc×1.5 かつ 強さ ≥ max(6, 全体の25%点×0.8)、山につながって loc＋強さ×0.4 以上のコマが山を入れて2つ以上続く（1コマだけの手ぶれは数えない）、
   *      ずらして重ねた差（rm）でも山が残る（山の6割以上、または rm の普段の揺れより 強さ×0.4 以上高い。残らなければカメラを動かしただけ）
   *   3. 強い順に、すでに選んだめくりから1.5秒以上離れたものだけ選ぶ（つかむ・持ち上げる小さな山は大きな山に吸われる）
   *      ページ数 opt.pages があれば ページ数−1 か所：めくりを強い順に。足りなければ残りの山（強さ ≥ 2・カメラを動かしただけではない）から
   *      強さ ×（今の区切りからの離れ具合 ÷ 1ページの平均の長さ）の大きい順（見落としのありそうな長い区間を先に分ける）。それでも足りなければ short
   *   4. めくりの「動いている範囲」= 山から loc＋強さ×0.3 以上のコマ（前は最大2秒・後ろは最大1秒・となりのめくりとの真ん中まで）。
   *      その外（区間）から1枚。自動のときだけ、区間をカメラの左右の動き・長さで2つに分けることがある（めくりで区切った後の区間の中だけ）
   * m[i]＝コマ i と i-1 の差（m[0] は使わない）、ts: 時刻、sharp: 鮮明さ
   * opt: {pages: 指定のページ数, flipDiff: ずらして重ねた差, shift: {x, y, w, h}, max, minSharp}
   */
  function segmentPages(m, ts, sharp, opt) {
    opt = opt || {};
    var n = ts.length, max = opt.max || MAX_PAGES, minSharp = opt.minSharp == null ? MIN_SHARP : opt.minSharp, i, k;
    var j, want = opt.pages ? Math.max(1, Math.min(max, Math.round(opt.pages))) : 0;
    var out = { pages: [], dropped: 0, flips: [], cands: [], segs: [], base: 0, loc: [], ratio: LOC_RATIO, add: 0, step: STEP, want: want, short: 0, mode: want ? 'count' : 'auto', rejected: { midFlip: [], blur: [], duplicate: [], flat: [] } };
    if (!n) return out;
    var step = n > 1 ? (ts[n - 1] - ts[0]) / (n - 1) : STEP;
    var fm = m, rm = opt.flipDiff || null;
    var thumbs = opt.thumbs || null, thW = opt.thumbW || 0, thH = opt.thumbH || 0;
    var d = fm.slice(1).filter(isFinite), base = quantile(d, 0.25), add = Math.max(LOC_ADD, base * 0.8);
    var loc = localBase(fm, step, LOC_WIN), locR = rm ? localBase(rm, step, LOC_WIN) : null;
    out.base = base; out.add = add; out.loc = loc; out.step = step; out.fm = rm; out.shift = opt.shift || null; out.pans = [];
    var PW = Math.max(1, Math.round(PEAK_WIN / step)), SW = Math.max(1, Math.round(0.5 / step)), RW = Math.max(1, Math.round(0.3 / step));
    function frameMv(idx2) {
      var x = idx2 > 0 ? fm[idx2] : Infinity, y = idx2 + 1 < n ? fm[idx2 + 1] : Infinity;
      return Math.min(Math.max(isFinite(x) ? x : y, isFinite(y) ? y : x), 1e9);
    }
    function calmAround(center, dir) {
      var bestI = -1, bestM = Infinity;
      for (var off = 2; off <= Math.max(4, Math.round(0.45 / step)); off++) {
        var idx2 = center + dir * off;
        if (idx2 < 0 || idx2 >= n) break;
        var mv2 = frameMv(idx2);
        if (mv2 < bestM) { bestM = mv2; bestI = idx2; }
      }
      return bestI;
    }
    // 1〜2. 山を探す
    var cands = [], sus = new Uint8Array(n);   // sus: となりのコマも高い（1コマだけの手ぶれではない）
    for (i = 1; i < n; i++) { var lv0 = loc[i] + (fm[i] - loc[i]) * 0.4; sus[i] = (i > 1 && fm[i - 1] >= lv0) || (i + 1 < n && fm[i + 1] >= lv0) ? 1 : 0; }
    for (i = 1; i < n; i++) {
      var v = fm[i];
      if (!isFinite(v)) continue;
      var top = true;   // 前後0.7秒（画像ありなら高速めくり用に0.4秒）で一番高い
      var pwLocal = thumbs ? Math.max(1, Math.round(0.4 / step)) : PW;
      for (k = Math.max(1, i - pwLocal); k <= Math.min(n - 1, i + pwLocal) && top; k++) {
        if (k === i || !isFinite(fm[k]) || !sus[k]) continue;
        if (fm[k] > v || (fm[k] === v && k < i)) top = false;
      }
      if (!top) continue;
      var ex = v - loc[i];
      if (!(ex >= 2)) continue;
      var lvl = loc[i] + ex * 0.4, cnt = 1;   // 山につながって lvl 以上が続くコマ数（前後0.5秒まで）
      for (k = i - 1; k >= Math.max(1, i - SW) && fm[k] >= lvl; k--) cnt++;
      for (k = i + 1; k <= Math.min(n - 1, i + SW) && fm[k] >= lvl; k++) cnt++;
      var c = { i: i, t: ts[i], peak: v, loc: loc[i], ex: ex, cnt: cnt };
      if (rm) {
        var rmax = 0;
        for (k = Math.max(1, i - RW); k <= Math.min(n - 1, i + RW); k++) if (isFinite(rm[k]) && rm[k] > rmax) rmax = rm[k];
        c.rest = rmax;
        // ずらして重ねると山がほとんど消える（山の6割未満・rm の普段の揺れから 強さ×0.4 未満）＝カメラを動かしただけ
        if (rmax < v * 0.6 && rmax - locR[i] < ex * 0.4) { c.pan = true; if (v >= loc[i] * LOC_RATIO && ex >= add) out.pans.push({ t: ts[i], peak: v, rest: rmax }); continue; }
      }
      c.strong = cnt >= 2 && v >= loc[i] * LOC_RATIO && ex >= add;
      cands.push(c);
    }
    out.cands = cands;
    // 3. 強い順に選ぶ（原則1.5秒以上離す。画像ありなら0.5秒以上で前後の絵が明確に別ページの高速めくりも許容）
    var pool = cands.filter(function (c2) { return c2.strong; }).sort(function (a, b) { return (b.ex - a.ex) || (a.i - b.i); });
    var need = want ? want - 1 : Infinity, flips = [];
    function far(t) { return flips.reduce(function (d2, f) { return Math.min(d2, Math.abs(f.t - t)); }, Infinity); }
    for (k = 0; k < pool.length && flips.length < need; k++) {
      var fd = far(pool[k].t);
      if (fd < FLIP_GAP - 1e-6) {
        var fastOk = false;
        if (thumbs && fd >= 0.5 - 1e-6) {
          var lb = calmAround(pool[k].i, -1), la = calmAround(pool[k].i, 1);
          if (lb >= 0 && la >= 0 && thumbs[lb] && thumbs[la] && !isSameFrame(thumbs[lb], thumbs[la], thW, thH)) fastOk = true;
        }
        if (!fastOk) continue;
      }
      flips.push(pool[k]); pool[k].used = true;
    }
    // ページ数の指定でまだ足りなければ、めくりに届かなかった山から：強さ ×（今の区切りからの離れ具合 ÷ 1ページの平均の長さ、1まで）の大きい順。
    // 1コマだけの山は半分に数える。めくりを見落とした長い区間ほど先に分かれる
    if (want && flips.length < need) {
      var dur = ts[n - 1] - ts[0], per = dur / want;
      for (;;) {
        var pick = null, ps = 0;
        cands.forEach(function (c2) {
          if (c2.used) return;
          var dd = Math.min(far(c2.t), c2.t - ts[0], ts[n - 1] - c2.t);
          if (dd < FLIP_GAP - 1e-6) return;
          var sc = c2.ex * (c2.cnt >= 2 ? 1 : 0.5) * Math.min(1, dd / per);
          if (sc > ps) { ps = sc; pick = c2; }
        });
        if (!pick || flips.length >= need) break;
        flips.push(pick); pick.used = true;
      }
    }
    if (want) out.short = Math.max(0, want - 1 - flips.length);
    flips.sort(function (a, b) { return a.i - b.i; });
    // 4. 動いている範囲
    var BACK = Math.round(2 / step), FWD = Math.round(1 / step), gap = Math.floor(0.1 / step + 1e-6);
    flips.forEach(function (f, j) {
      var prev = flips[j - 1], next = flips[j + 1], lv = f.loc + f.ex * 0.3;
      var lo = Math.max(1, f.i - Math.min(BACK, prev ? Math.floor((f.i - prev.i) / 2) : BACK));
      var hi = Math.min(n - 1, f.i + Math.min(FWD, next ? Math.floor((next.i - f.i - 1) / 2) : FWD));
      var a = f.i, b = f.i, miss = 0;
      for (k = f.i - 1; k >= lo; k--) { if (fm[k] >= lv) { a = k; miss = 0; } else if (++miss > gap) break; }
      miss = 0;
      for (k = f.i + 1; k <= hi; k++) { if (fm[k] >= lv) { b = k; miss = 0; } else if (++miss > gap) break; }
      // m[k] はコマ k-1 と k の間の動き。m[a..b] が大きい → 動いている途中のコマは a 〜 b-1（a-1 と b は止まっている側）
      f.a = a; f.b = b; f.t0 = ts[a]; f.t1 = ts[Math.max(a, b - 1)];
    });
    out.flips = flips;
    // 区間
    var needF = Math.max(2, Math.round(0.2 / step) + 1);   // 落ち着いている所が 0.2秒ぶん（コマ数）
    var ivs = [];
    for (k = 1; k < flips.length; k++) ivs.push(flips[k].t - flips[k - 1].t);
    var typical = ivs.length >= 2 ? quantile(ivs, 0.5) : 0;
    var longT = flips.length >= 3 ? Math.max(SPLIT_LONG, typical * LONG_FACTOR) : SPLIT_LONG;
    out.typical = typical; out.longT = longT;
    var rawPicks = [];
    for (j = 0; j <= flips.length; j++) {
      var s0 = j ? flips[j - 1].b : 0, s1 = j < flips.length ? flips[j].a - 1 : n - 1;
      var p0 = j ? flips[j - 1].i : 0, p1 = j < flips.length ? flips[j].i : n;   // めくりの山から山まで
      var idx = [];
      for (k = s0; k <= s1; k++) idx.push(k);
      var seg = { t0: ts[Math.min(n - 1, Math.max(0, s0))], t1: ts[Math.max(0, Math.min(n - 1, s1))] };
      out.segs.push(seg);
      if (want) {   // ページ数の指定：区間ごとに必ず1枚
        var bf = bestFrame(idx, m, sharp, needF);
        if (bf < 0) bf = bestFrame(idx, m, sharp, 1);
        if (bf < 0) { var all = []; for (k = p0; k < p1; k++) all.push(k); bf = bestFrame(all, m, sharp, 1); }
        if (bf < 0) { seg.kind = 'short'; out.rejected.midFlip.push({ t: seg.t0, why: '短すぎる区間' }); continue; }
        seg.why = '1枚'; seg.kind = 'page'; seg.n = 1;
        rawPicks.push({ t: ts[bf], sharp: sharp[bf], i: bf, why: '1枚' });
        continue;
      }
      if (idx.length < needF) {
        seg.kind = 'short';
        out.rejected.midFlip.push({ t: seg.t0, why: 'めくり途中（停止が短い）' });
        continue;
      }
      seg.why = '1枚';
      var parts = panSplit(idx, opt.shift, needF, seg);
      if (parts) { seg.why = 'パン'; seg.split = ts[parts[1][0]]; }
      else if (ts[Math.min(n - 1, p1)] - ts[p0] >= longT - 1e-6 && (ts[idx[idx.length - 1]] - ts[idx[0]]) >= SPLIT_LONG - 1e-6) {
        var q4 = Math.ceil(idx.length * 0.4);   // 前の4割・後ろの4割から（真ん中は動かしている途中かもしれない）
        seg.why = '半分'; seg.split = ts[idx[Math.floor(idx.length / 2)]];
        parts = [idx.slice(0, q4), idx.slice(idx.length - q4)];
      } else parts = [idx];
      var picks = [];
      parts.forEach(function (part) {
        var b2 = bestFrame(part, m, sharp, needF);
        if (b2 < 0) { out.rejected.midFlip.push({ t: ts[part[0]], why: 'めくり途中' }); return; }
        if (sharp[b2] < minSharp) { out.rejected.flat.push({ t: ts[b2], sharp: sharp[b2] }); return; }
        // めくり途中チェック：選んだコマ自身の動きが局所めくり基準以上なら除外
        var mvSelf = frameMv(b2);
        var limSelf = Math.max(loc[b2] * LOC_RATIO, loc[b2] + add);
        if (b2 > 0 && isFinite(loc[b2]) && mvSelf >= limSelf) {
          out.rejected.midFlip.push({ t: ts[b2], mv: Math.round(mvSelf * 10) / 10, why: '動きが大きい' });
          return;
        }
        picks.push(b2);
      });
      // 前半・後半の2枚が近すぎる（0.8秒未満）または同じ絵なら、鮮明な方の1枚に
      if (seg.why === '半分' && picks.length === 2) {
        var tooClose = ts[picks[1]] - ts[picks[0]] < 0.8 - 1e-6;
        var samePic = thumbs && thumbs[picks[0]] && thumbs[picks[1]] && isSameFrame(thumbs[picks[0]], thumbs[picks[1]], thW, thH);
        if (tooClose || samePic) {
          var keepIdx = sharp[picks[1]] > sharp[picks[0]] ? picks[1] : picks[0];
          var dropIdx = keepIdx === picks[0] ? picks[1] : picks[0];
          out.rejected.duplicate.push({ t: ts[dropIdx], dupOf: ts[keepIdx], why: samePic ? '同一コマ（長い停止）' : '近接' });
          picks = [keepIdx]; seg.why = '1枚'; delete seg.split;
        }
      }
      picks.forEach(function (b3) { rawPicks.push({ t: ts[b3], sharp: sharp[b3], i: b3, why: seg.why }); });
      seg.kind = picks.length ? 'page' : 'flat'; seg.n = picks.length;
    }
    // 自動モード（または opt.dedupe === true）のとき：相対ブレ除外 & 重複コマ除外
    var afterBlur = rawPicks;
    if ((!want || opt.dedupe) && rawPicks.length >= 2) {
      var medSharp = quantile(rawPicks.map(function (p) { return p.sharp; }), 0.5);
      if (medSharp >= 40) {
        var blurFloor = Math.max(minSharp, medSharp * 0.22);
        afterBlur = [];
        rawPicks.forEach(function (p) {
          if (p.sharp < blurFloor) out.rejected.blur.push({ t: p.t, sharp: Math.round(p.sharp), floor: Math.round(blurFloor) });
          else afterBlur.push(p);
        });
      }
    }
    var finalPicks = afterBlur;
    if (thumbs && (!want || opt.dedupe)) {
      var keptList = [];
      afterBlur.forEach(function (cand) {
        var th = thumbs[cand.i], matchIdx = -1;
        if (th) {
          for (var kk = 0; kk < keptList.length; kk++) {
            var prev = keptList[kk];
            if (thumbs[prev.i] && isSameFrame(thumbs[prev.i], th, thW, thH)) { matchIdx = kk; break; }
          }
        }
        if (matchIdx < 0) { keptList.push(cand); return; }
        var ex2 = keptList[matchIdx];
        if (cand.sharp > ex2.sharp * 1.05) {
          out.rejected.duplicate.push({ t: ex2.t, dupOf: cand.t, why: '重複（より鮮明なコマを採用）' });
          keptList[matchIdx] = cand;
        } else {
          out.rejected.duplicate.push({ t: cand.t, dupOf: ex2.t, why: '重複' });
        }
      });
      keptList.sort(function (a, b) { return a.t - b.t; });
      finalPicks = keptList;
    }
    out.dropped = Math.max(0, finalPicks.length - max);
    out.pages = finalPicks.slice(0, max);
    return out;
  }
  /** v46〜v59 の判定（診断で今の版と比べるためだけに残す）：動画全体の分布から決めた1つのしきい値でめくりを探す */
  function segmentPagesV59(m, ts, sharp, opt) {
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
  function shiftOf(a, b, w, h, maxFrac) {
    var mf = maxFrac == null ? 0.15 : maxFrac;
    function prof(g, cols) {
      var n = cols ? w : h, p = new Float64Array(n), s = 0, i, x, y;
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) p[cols ? x : y] += g[y * w + x];
      for (i = 0; i < n; i++) { p[i] /= cols ? h : w; s += p[i]; }
      s /= n; for (i = 0; i < n; i++) p[i] -= s;
      return p;
    }
    function best(pa, pb) {
      var n = pa.length, S = Math.max(1, Math.round(n * mf)), bd = 0, bc = Infinity;
      for (var d = -S; d <= S; d++) {
        var c = 0, cnt = 0;
        for (var i = Math.max(0, -d); i < Math.min(n, n - d); i++) { c += Math.abs(pa[i] - pb[i + d]); cnt++; }
        c /= cnt; if (c < bc - 1e-9 || (Math.abs(c - bc) < 1e-9 && Math.abs(d) < Math.abs(bd))) { bc = c; bd = d; }
      }
      return bd + 0;   // pb[i+d]≈pa[i] → 中身は d だけ動いた（+0 で -0 を 0 に）
    }
    return { x: best(prof(a, true), prof(b, true)), y: best(prof(a, false), prof(b, false)) };
  }
  /** 縮小グレー2枚の類似度（微小な手ぶれ位置合わせあり）→ { ncc, mad, flat } */
  function frameSim(a, b, w, h) {
    if (!a || !b || a.length !== b.length || !a.length) return { ncc: 0, mad: Infinity, flat: false };
    var dx = 0, dy = 0, W2 = w || 0, H2 = h || 0;
    if (W2 && H2 && W2 * H2 === a.length) {
      var sh = shiftOf(a, b, W2, H2, 0.08);
      dx = sh.x; dy = sh.y;
    } else {
      W2 = a.length; H2 = 1;
    }
    var n = 0, sa = 0, sb = 0, mad = 0, x, y, ia, ib;
    for (y = Math.max(0, -dy); y < Math.min(H2, H2 - dy); y++) {
      ia = y * W2; ib = (y + dy) * W2 + dx;
      for (x = Math.max(0, -dx); x < Math.min(W2, W2 - dx); x++) {
        var va = a[ia + x], vb = b[ib + x];
        sa += va; sb += vb; mad += Math.abs(va - vb); n++;
      }
    }
    if (!n) return { ncc: 0, mad: Infinity, flat: false };
    var ma = sa / n, mb = sb / n, num = 0, da = 0, db = 0;
    for (y = Math.max(0, -dy); y < Math.min(H2, H2 - dy); y++) {
      ia = y * W2; ib = (y + dy) * W2 + dx;
      for (x = Math.max(0, -dx); x < Math.min(W2, W2 - dx); x++) {
        var ea = a[ia + x] - ma, eb = b[ib + x] - mb;
        num += ea * eb; da += ea * ea; db += eb * eb;
      }
    }
    var va2 = da / n, vb2 = db / n;
    if (va2 < 4 && vb2 < 4) return { ncc: mad / n <= 8 ? 1 : 0, mad: mad / n, flat: true };
    var den = Math.sqrt(da * db);
    return { ncc: den > 0 ? num / den : 0, mad: mad / n, flat: false };
  }
  /** 縮小グレー2枚が同じページ（重複コマ）か */
  function isSameFrame(a, b, w, h) {
    var s = frameSim(a, b, w, h);
    if (s.flat) return s.mad <= 8;
    return (s.ncc >= 0.88 && s.mad <= 14) || s.ncc >= 0.94;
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
  /** samples から差・ずれ・ずらして重ねた差を出す（1回だけ。ページ数を変えて切り出し直すときは使い回す） */
  function measure(samples) {
    if (samples._meas) return samples._meas;
    var m = [Infinity], i, s0 = samples[0], me = {
      m: m,
      ts: samples.map(function (x) { return x.t; }),
      sharp: samples.map(function (x) { return x.sharp; }),
      thumbs: samples.map(function (x) { return x.thumb; }),
      thumbW: (s0 && s0.w) || 0,
      thumbH: (s0 && s0.h) || 0
    };
    for (i = 1; i < samples.length; i++) m.push(meanDiff(samples[i].thumb, samples[i - 1].thumb));
    if (s0 && s0.w && s0.h) {
      var sx = [0], sy = [0], mr = [Infinity];
      for (i = 1; i < samples.length; i++) {
        var d = shiftOf(samples[i - 1].thumb, samples[i].thumb, s0.w, s0.h);
        sx.push(d.x); sy.push(d.y);
        mr.push(shiftedDiff(samples[i - 1].thumb, samples[i].thumb, s0.w, s0.h, d.x, d.y));
      }
      // めくりは「ずらしても重ならない差」でも確かめる（カメラを左右に動かした・手が流れただけなら小さい）
      me.shift = { x: sx, y: sy, w: s0.w, h: s0.h }; me.flipDiff = mr;
    }
    try { Object.defineProperty(samples, '_meas', { value: me, configurable: true }); } catch (e) { samples._meas = me; }
    return me;
  }
  /** samples: [{t, thumb, w?, h?, sharp}] → segmentPages の結果に m を足したもの。opt.pages＝ページ数（空・0なら自動） */
  function pickPages(samples, opt) {
    var me = measure(samples);
    opt = Object.assign({}, opt || {});
    if (me.shift && !opt.shift) { opt.shift = me.shift; opt.flipDiff = me.flipDiff; }
    if (!opt.thumbs && me.thumbs && me.thumbs.length && me.thumbs[0]) { opt.thumbs = me.thumbs; opt.thumbW = me.thumbW; opt.thumbH = me.thumbH; }
    var r = segmentPages(me.m, me.ts, me.sharp, opt);
    r.m = me.m;
    return r;
  }
  /** 1つ前の版（v59）の結果（診断の比較用） */
  function pickPagesV59(samples) {
    var me = measure(samples);
    var r = segmentPagesV59(me.m, me.ts, me.sharp, me.shift ? { shift: me.shift, flipDiff: me.flipDiff } : {});
    r.m = me.m;
    return r;
  }
  var TbFrames = { STEP: STEP, shiftOf: shiftOf, frameSim: frameSim, isSameFrame: isSameFrame, segmentPages: segmentPages, segmentPagesV59: segmentPagesV59, localBase: localBase, MAX_PAGES: MAX_PAGES, stepFor: stepFor, toGray: toGray, meanDiff: meanDiff, lapVar: lapVar, pickPages: pickPages, pickPagesV59: pickPagesV59 };
  if (typeof module !== 'undefined' && module.exports) module.exports = TbFrames;
  root.TbFrames = TbFrames;
})(typeof window !== 'undefined' ? window : this);


(function () {
  if (typeof document === 'undefined') return;
  var $ = function (id) { return document.getElementById(id); };
  var F = window.TbFrames;
  var THUMB = 96, SHARP_SIDE = 320, OUT_SIDE = 1600, QUALITY = 0.8;
  var CHUNK_MAX_BYTES = 3.5 * 1024 * 1024, CHUNK_MAX_FRAMES = 10;   // tb_video_ingest の1チャンク上限
  var STAGE_CLASS = { '送信中': 'wait', '書き起こし中': 'wait', '書き起こし済み': 'done', '失敗': 'err', '中止': 'off', '取り消し済み': 'off' };
  var JOBS_SHOWN = 3;   // 「最近の読み取り」に出す数（新しい順。4件目からは出さないだけで、Drive のジョブ・ファイルはそのまま。v65〜）
  var st = null;   // {subject, pages:[{t, dataUrl, keep}], jobId, next, busy}
  var opened = false, cancelRun = 0;

  function e(s) { return esc(s == null ? '' : s); }
  function hm(iso) { var m = String(iso || '').match(/^\d{4}-(\d{2})-(\d{2})T(\d{2}:\d{2})/); return m ? (+m[1]) + '/' + (+m[2]) + ' ' + m[3] : ''; }
  function msg(text, cls) { var el = $('tbMsg'); el.className = cls || 'muted'; el.textContent = text || ''; }
  function step(name) {
    ['tbPick', 'tbWork', 'tbReview', 'tbDone'].forEach(function (id) { $(id).classList.toggle('hidden', id !== name); });
    var pc = $('tbPatchCard');
    if (pc) pc.classList.toggle('hidden', name !== 'tbPick' || !($('tbSubject') && $('tbSubject').value));
  }

  // ---- 送った写真の小さい控え（この端末の IndexedDB。無ければ開いている間だけメモリ）
  // 「最近の読み取り」で書き起こせなかった写真を目で見分けるため。Drive からは取らない。30日で消す
  var Thumbs = (function () {
    var DB = 'ikkatsu-textbook', STORE = 'thumbs', KEEP_MS = 30 * 864e5, mem = {}, dbp = null;
    function key(jobId, n) { return String(jobId) + '|' + n; }
    function db() {
      if (dbp) return dbp;
      dbp = new Promise(function (res) {
        var idb = null;
        try { idb = window.indexedDB; } catch (e) {}
        if (!idb) return res(null);
        try {
          var rq = idb.open(DB, 1);
          rq.onupgradeneeded = function () { rq.result.createObjectStore(STORE); };
          rq.onsuccess = function () { res(rq.result); };
          rq.onerror = rq.onblocked = function () { res(null); };
        } catch (e) { res(null); }
      });
      return dbp;
    }
    function tx(mode, fn) {
      return db().then(function (d) {
        if (!d) return fn(null);
        return new Promise(function (res) {
          try {
            var t = d.transaction(STORE, mode), s = t.objectStore(STORE), out = { v: null };
            fn(s, out);
            t.oncomplete = function () { res(out.v); };
            t.onerror = t.onabort = function () { res(null); };
          } catch (e) { res(null); }
        });
      });
    }
    function put(jobId, n, url) {
      if (!jobId || !n || !url) return Promise.resolve();
      var k = key(jobId, n), v = { url: url, at: Date.now() };
      mem[k] = v;
      return tx('readwrite', function (s) {
        if (!s) return;
        s.put(v, k);
        var old = Date.now() - KEEP_MS, c = s.openCursor();   // 古い控えを消す
        c.onsuccess = function () { var cur = c.result; if (!cur) return; if (!cur.value || cur.value.at < old) cur.delete(); cur.continue(); };
      });
    }
    function get(jobId, n) {
      var k = key(jobId, n);
      if (mem[k]) return Promise.resolve(mem[k].url);
      return tx('readonly', function (s, out) {
        if (!s) return;
        var g = s.get(k);
        g.onsuccess = function () { out.v = g.result ? g.result.url : null; };
      });
    }
    return { put: put, get: get };
  })();
  var THUMB_SIDE = 240;
  /** data URL → 長辺 240px の小さい JPEG（読めなければ null） */
  function smallJpeg(dataUrl) {
    return new Promise(function (res) {
      if (typeof Image === 'undefined') return res(null);
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, sc = Math.min(1, THUMB_SIDE / Math.max(w, h));
          if (!w || !h) return res(null);
          var cv = document.createElement('canvas');
          cv.width = Math.round(w * sc); cv.height = Math.round(h * sc);
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          res(cv.toDataURL('image/jpeg', 0.7));
        } catch (e) { res(null); }
      };
      img.onerror = function () { res(null); };
      img.src = dataUrl;
    });
  }
  /** 送った1枚の控えを残す（送るのは待たせない・失敗しても何もしない） */
  function keepThumb(jobId, n, dataUrl) {
    smallJpeg(dataUrl).then(function (u) { if (u) return Thumbs.put(jobId, n, u); }).catch(function () {});
  }
  /** 「最近の読み取り」の写真の枠に、この端末に残っている控えを入れる */
  function fillThumbs(box) {
    if (!box || !box.querySelectorAll) return;
    box.querySelectorAll('.tb-fail-img').forEach(function (el) {
      var job = el.dataset.job, n = Number(el.dataset.n);
      Thumbs.get(job, n).then(function (u) { return u || thumbFromApi(job, n); }).then(function (u) {
        if (u) el.innerHTML = '<img src="' + u + '" alt="' + e(el.dataset.n) + '枚目の写真">';
        else { el.classList.add('none'); el.textContent = '写真なし'; el.title = 'この写真はこの端末に残っていません（別の端末で送った・30日より前など）'; }
      });
    });
  }
  /** この端末に控えが無い写真：API（tb_thumb）から Drive の小さい版をもらい、縮めて控えに入れる。同じ写真は同時に1回だけ聞く */
  var thumbAsk = {};
  function thumbFromApi(job, n) {
    var k = job + '|' + n;
    if (thumbAsk[k]) return thumbAsk[k];
    var pr = api('tb_thumb', { jobId: job, n: n }).then(function (r) {
      if (!r || !r.ok || !r.image) return null;
      return smallJpeg(r.image).then(function (u) { u = u || r.image; Thumbs.put(job, n, u); return u; });
    }, function () { return null; });
    thumbAsk[k] = pr;
    pr.then(function () { delete thumbAsk[k]; });
    return pr;
  }
  /** 切り出した順番の言い方（14 → 「14枚目」。教科書のページ番号が分かっていれば「14枚目（p.148）」） */
  function nthLabel(n, pageNo) { return n + '枚目' + (pageNo ? '（p.' + e(pageNo) + '）' : ''); }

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
    if (window.Inbox) Inbox.load();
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
    var sub = $('tbSubject').value, ok = !!sub;
    ['tbShootIn', 'tbChooseIn'].forEach(function (id) { $(id).disabled = !ok; });
    $('tbPickHint').classList.toggle('hidden', ok);
    if (ok) loadSubjectStatus(sub);
    else { patchStatus = null; patchQueue = []; var pc = $('tbPatchCard'); if (pc) pc.classList.add('hidden'); }
  }

  // ---- 科目まとめの状況・欠けページ一括差し込み（v68〜）
  var patchStatus = null, patchQueue = [], patchOneFor = '', patchBusy = false;
  function patchMsg(text, cls) { var el = $('tbPatchMsg'); if (el) { el.className = cls || 'muted'; el.textContent = text || ''; } }
  function normalizePn(v) {
    var s = String(v == null ? '' : v).replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
    return s.replace(/[‐－―—–~〜～]/g, '-').replace(/^\s*(p\.?|ｐ|ページ|page)\s*/i, '').replace(/\s*-\s*/g, '-').trim().slice(0, 20);
  }
  function loadSubjectStatus(subject) {
    var pc = $('tbPatchCard');
    if (!pc || !subject) return;
    if (!$('tbPick').classList.contains('hidden')) pc.classList.remove('hidden');
    var sum = $('tbPatchSummary');
    if (sum) sum.textContent = 'まとめの状況を確認しています…';
    api('tb_subject_status', { subject: subject }).then(function (r) {
      if ($('tbSubject').value !== subject) return;
      if (!r || !r.ok) { patchStatus = null; if (sum) sum.textContent = 'まとめの状況を取得できませんでした'; renderPatchCard(); return; }
      patchStatus = r;
      renderPatchCard();
    }, function (err) {
      if (err && err.auth) return;
      if ($('tbSubject').value !== subject) return;
      patchStatus = null;
      if (sum) sum.textContent = 'まとめの状況を確認できませんでした';
      renderPatchCard();
    });
  }
  function renderPatchCard() {
    var pc = $('tbPatchCard');
    if (!pc) return;
    var sub = $('tbSubject').value;
    pc.classList.toggle('hidden', !sub || $('tbPick').classList.contains('hidden'));
    var sum = $('tbPatchSummary'), chips = $('tbPatchMissing'), qbox = $('tbPatchQueue'), acts = $('tbPatchActions'), sbtn = $('tbPatchSend');
    if (sum && patchStatus) {
      if (!patchStatus.exists) {
        sum.textContent = 'まだまとめがありません（下の動画読み取りから始められます）';
      } else {
        var miss = patchStatus.missing || [];
        var parts = ['まとめ ' + patchStatus.totalEntries + '件'];
        if (patchStatus.pageRange) parts.push('p.' + String(patchStatus.pageRange).replace('-', '〜p.'));
        parts.push(miss.length ? '欠け ' + miss.length + 'ページ' : '欠け 0ページ');
        if (patchStatus.unnumberedCount) parts.push('番号なし ' + patchStatus.unnumberedCount + '件');
        if (patchStatus.unreadableCount) parts.push('[読めない] ' + patchStatus.unreadableCount + '箇所');
        sum.textContent = parts.join('・');
      }
    }
    var queuedMap = {};
    patchQueue.forEach(function (it) { var pn = normalizePn(it.pageNumber); if (pn) queuedMap[pn] = true; });
    if (chips) {
      var missList = (patchStatus && patchStatus.missing) || [];
      chips.innerHTML = missList.length
        ? missList.map(function (pn) {
            return '<button type="button" class="tb-miss-chip' + (queuedMap[pn] ? ' queued' : '') + '" data-pn="' + e(pn) + '">p.' + e(pn) + '</button>';
          }).join('')
        : (patchStatus && patchStatus.exists ? '<div class="muted" style="font-size:13px">欠けページはありません</div>' : '');
      if (chips.querySelectorAll) chips.querySelectorAll('button').forEach(function (b) {
        b.onclick = function () {
          patchOneFor = b.dataset.pn;
          var inp = $('tbPatchOneIn'); if (inp) { inp.value = ''; inp.click(); }
        };
      });
    }
    if (qbox) {
      qbox.innerHTML = patchQueue.map(function (it, i) {
        return '<div class="tb-patch-item" data-i="' + i + '"><img src="' + it.dataUrl + '" alt="差し込み ' + (i + 1) + '">' +
          '<span>p.</span><input type="text" class="tb-patch-pno" value="' + e(it.pageNumber) + '" data-i="' + i + '" inputmode="numeric" placeholder="番号">' +
          '<button type="button" class="btn secondary small" data-rm="' + i + '">外す</button></div>';
      }).join('');
      if (qbox.querySelectorAll) {
        qbox.querySelectorAll('input').forEach(function (inp) {
          inp.oninput = function () { var idx = +inp.dataset.i; if (patchQueue[idx]) patchQueue[idx].pageNumber = normalizePn(inp.value); renderPatchChipsOnly(); };
        });
        qbox.querySelectorAll('button').forEach(function (btn) {
          btn.onclick = function () { patchQueue.splice(+btn.dataset.rm, 1); renderPatchCard(); };
        });
      }
    }
    if (acts && sbtn) {
      acts.classList.toggle('hidden', patchQueue.length === 0);
      sbtn.disabled = patchBusy || patchQueue.length === 0;
      sbtn.textContent = patchQueue.length + 'ページを差し込む';
    }
  }
  function renderPatchChipsOnly() {
    var chips = $('tbPatchMissing');
    if (!chips || !chips.querySelectorAll) return;
    var queuedMap = {};
    patchQueue.forEach(function (it) { var pn = normalizePn(it.pageNumber); if (pn) queuedMap[pn] = true; });
    chips.querySelectorAll('button').forEach(function (b) { b.classList.toggle('queued', !!queuedMap[b.dataset.pn]); });
  }
  function nextUnqueuedMissing() {
    var miss = (patchStatus && patchStatus.missing) || [];
    var used = {};
    patchQueue.forEach(function (it) { var pn = normalizePn(it.pageNumber); if (pn) used[pn] = true; });
    for (var i = 0; i < miss.length; i++) if (!used[miss[i]]) return miss[i];
    return '';
  }
  function addPatchFiles(files, fixedPn) {
    var arr = Array.prototype.slice.call(files || []);
    if (!arr.length) return;
    patchMsg('写真を縮めています…');
    var idx = 0;
    function stepOne() {
      if (idx >= arr.length) { patchMsg(''); renderPatchCard(); return; }
      var file = arr[idx++];
      var pn = fixedPn || nextUnqueuedMissing();
      return photoToJpeg(file).then(function (dataUrl) {
        if (patchQueue.length >= F.MAX_PAGES) { renderPatchCard(); patchMsg('一度に差し込めるのは' + F.MAX_PAGES + '枚までです', 'error'); return; }
        patchQueue.push({ pageNumber: normalizePn(pn), dataUrl: dataUrl });
        return stepOne();
      }, function (err) {
        patchMsg('写真を読めませんでした: ' + err.message, 'error');
        return stepOne();
      });
    }
    return stepOne();
  }
  function makePatchChunks(list) {
    var chunks = [], cur = [], bytes = 0;
    list.forEach(function (p, i) {
      var b64Len = Math.ceil(String(p.dataUrl || '').length * 0.75);
      if (cur.length && (cur.length >= CHUNK_MAX_FRAMES || bytes + b64Len > CHUNK_MAX_BYTES)) {
        chunks.push(cur); cur = []; bytes = 0;
      }
      cur.push({ seq: i + 1, pageNumber: normalizePn(p.pageNumber), image: p.dataUrl });
      bytes += b64Len;
    });
    if (cur.length) chunks.push(cur);
    return chunks;
  }
  function sendPatch() {
    var sub = $('tbSubject').value;
    if (!sub || !patchQueue.length || patchBusy) return;
    for (var i = 0; i < patchQueue.length; i++) {
      if (!normalizePn(patchQueue[i].pageNumber)) {
        patchMsg((i + 1) + '枚目のページ番号を入力してください', 'error');
        return;
      }
    }
    patchBusy = true; renderPatchCard();
    var list = patchQueue.slice(), chunks = makePatchChunks(list), cidx = 0, jobId = '';
    function sendChunk(tries) {
      if (cidx >= chunks.length) return Promise.resolve();
      var frs = chunks[cidx], lastSeq = frs[frs.length - 1].seq;
      patchMsg('欠けページの写真を送っています… ' + frs[0].seq + '〜' + lastSeq + ' / ' + list.length + '枚');
      var payload = { totalFrames: list.length, pages: frs, final: cidx === chunks.length - 1 };
      if (!jobId) payload.subject = sub; else payload.jobId = jobId;
      return api('tb_patch_pages', payload).then(function (r) {
        if (!r || !r.ok) throw canceledErr(r || {});
        jobId = r.jobId || jobId;
        frs.forEach(function (fr) { keepThumb(jobId, fr.seq, fr.image); });
        cidx++;
        return sendChunk(0);
      }, function (err) {
        if (tries < 1 && !err.auth && !err.canceled) return sendChunk(tries + 1);
        throw err;
      });
    }
    return sendChunk(0).then(function () {
      patchBusy = false; patchQueue = [];
      renderPatchCard();
      patchMsg(list.length + 'ページ分の差し込みを受け付けました。数分のうちに書き起こして欠けを埋めます', 'ok');
      reloadAllJobs();
      loadSubjectStatus(sub);
      if (window.Inbox) Inbox.load();
    }).catch(function (err) {
      patchBusy = false; renderPatchCard();
      if (!err.auth) patchMsg('差し込みを送れませんでした: ' + err.message, 'error');
    });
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

  // ---- 診断：動きの大きさのグラフと数値（送るとき、数値の文字だけ tb_start の diag で渡し、ジョブのフォルダの 診断.txt に残る）
  function r1(x) { return Math.round(x * 10) / 10; }
  function buildDbg(samples, r) {
    r = r || F.pickPages(samples);
    var r59 = F.pickPagesV59(samples), m = r.m.slice(1).filter(isFinite);
    var srt = m.slice().sort(function (a, b) { return a - b; });
    var qt = function (q) { return srt.length ? srt[Math.min(srt.length - 1, Math.floor(q * (srt.length - 1)))] : 0; };
    var ts = samples.map(function (x) { return x.t; }), L = [], tt = function (x) { return r1(x.t); }, ver = window.APP_VERSION || '今';
    var fl = function (f) { return r1(f.t) + '(山' + Math.round(f.peak) + '/普段' + r1(f.loc) + ' 強さ' + r1(f.ex) + (f.strong ? '' : f.cnt >= 2 ? ' 足し' : ' 足し1コマ') + ')'; };
    L.push('教科書読み取りの診断 ' + (window.APP_VERSION || ''));
    L.push('動画 ' + (st && st.info || '?') + '・コマ ' + r1(r.step) + '秒ごと ' + samples.length + '枚（最後 ' + r1(ts[ts.length - 1]) + '秒）');
    L.push('差分: 最小 ' + r1(qt(0)) + ' / 25% ' + r1(qt(0.25)) + ' / 中央 ' + r1(qt(0.5)) + ' / 75% ' + r1(qt(0.75)) + ' / 90% ' + r1(qt(0.9)) + ' / 最大 ' + r1(qt(1)));
    L.push('めくりの基準（局所）: 普段の揺れ＝前後2秒の差の中央値。めくり＝普段×' + r.ratio + ' 以上 かつ 普段＋' + r1(r.add) + ' 以上・2コマ以上続く・1.5秒以上離す（全体の25%点 ' + r1(r.base) + '）');
    L.push('ページ数の指定: ' + (r.want ? r.want + ' → 区切り ' + (r.want - 1) + ' か所を選ぶ／選べた ' + r.flips.length + (r.short ? '／あと ' + r.short + ' 枚足りない' : '') : 'なし（自動）'));
    L.push('ページ数: ' + ver + ' ' + r.pages.length + ' / v59 ' + r59.pages.length);
    var rej = r.rejected || { midFlip: [], blur: [], duplicate: [], flat: [] };
    L.push('除外: めくり途中 ' + (rej.midFlip || []).length + '・ブレ ' + (rej.blur || []).length + '・重複 ' + (rej.duplicate || []).length + '・平ら ' + (rej.flat || []).length);
    L.push('ページ: ' + r.pages.map(function (p) { return r1(p.t) + (p.why && p.why !== '1枚' ? (p.why === 'パン' ? 'パ' : '半') : ''); }).join(' '));
    L.push('区切り ' + r.flips.length + '（足し＝ページ数に合わせて、めくりに届かなかった山から足した）: ' + r.flips.map(fl).join(' '));
    var un = r.cands.filter(function (c) { return !c.used; }).sort(function (a, b) { return b.ex - a.ex; }).slice(0, 20);
    L.push('区切りにしなかった山（強い順・20まで。1.5秒以内に強い山がある・基準に届かない）: ' + un.map(fl).join(' '));
    if (r.typical) L.push('めくり間隔の中央値 ' + r1(r.typical) + '秒（' + r1(r.longT) + '秒以上の区間は前半・後半から1枚ずつ。自動のときだけ）');
    L.push('区間 ' + r.segs.length + '（ずれ＝区間の中で横・縦に動いた幅の%）: ' + r.segs.map(function (x) { return r1(x.t0) + '-' + r1(x.t1) + ' ' + (x.why || x.kind) + (x.pan != null ? ' ずれ' + x.pan + '%' : '') + (x.split != null ? ' 分' + r1(x.split) : ''); }).join(' / '));
    var ng = r.segs.filter(function (x) { return x.kind !== 'page'; });
    L.push('ページにしなかった間 ' + ng.length + ': ' + ng.map(function (x) { return r1(x.t0) + '-' + r1(x.t1) + (x.kind === 'flat' ? '平ら' : '短い'); }).join(' '));
    if (r.pans && r.pans.length) L.push('めくりにしなかった山（ずらせば重なる＝カメラを動かした）: ' + r.pans.map(function (x) { return r1(x.t) + '(山' + Math.round(x.peak) + '→' + Math.round(x.rest) + ')'; }).join(' '));
    L.push('v59（全体で1つのしきい値）: 静か ' + r1(r59.base) + ' / 動き ' + r1(r59.act) + ' / めくり ' + r1(r59.thr) + '・めくり ' + r59.flips.length + '回');
    L.push('v59 ページ: ' + r59.pages.map(tt).join(' '));
    L.push('差分（' + r1(r.step) + '秒ごと・整数。最初は0秒→次）:');
    L.push(r.m.slice(1).map(function (x) { return Math.round(x); }).join(' '));
    L.push('普段の揺れ（前後2秒の差の中央値・整数）:');
    L.push(r.loc.slice(1).map(function (x) { return Math.round(x); }).join(' '));
    if (r.fm) { L.push('ずらして重ねた差:'); L.push(r.fm.slice(1).map(function (x) { return Math.round(x); }).join(' ')); }
    if (r.shift) { L.push('横のずれ（px/' + r.shift.w + '）:'); L.push(r.shift.x.slice(1).join(' ')); L.push('縦のずれ（px/' + r.shift.h + '）:'); L.push(r.shift.y.slice(1).join(' ')); }
    var head = 'ページ数 ' + ver + '：' + r.pages.length + (r.want ? '（指定 ' + r.want + (r.short ? '・あと ' + r.short + ' 枚' : '') + '）' : '（自動）') + '　v59：' + r59.pages.length + '　（区切り ' + r.flips.length + 'か所）';
    return { r: r, r59: r59, samples: ts, text: L.join('\n'), head: head };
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
    var lim = function (i) { return Math.max(r.loc[i] * r.ratio, r.loc[i] + r.add); };   // めくりの基準（その場所での）
    var ls = r.loc.slice(1).filter(isFinite).sort(function (a, b) { return a - b; });
    var yMax = Math.max(10, ls.length ? (ls[ls.length - 1] + r.add) * 1.3 : 0, ms.length ? ms[Math.floor(0.98 * (ms.length - 1))] : 0);
    var X = function (t) { return padL + t / tEnd * pw; }, Y = function (v) { return padT + ph - Math.min(v, yMax) / yMax * ph; };
    c.font = '10px sans-serif'; c.fillStyle = '#8e8e93'; c.strokeStyle = '#e5e5ea'; c.lineWidth = 1;
    var tick = tEnd > 120 ? 20 : tEnd > 40 ? 10 : 5;
    for (var t = 0; t <= tEnd; t += tick) { c.beginPath(); c.moveTo(X(t), padT); c.lineTo(X(t), padT + ph); c.stroke(); c.fillText(t + 's', X(t) - 6, H - 4); }
    function curve(arr, col, dash) {
      c.save(); c.strokeStyle = col; c.setLineDash(dash || []); c.beginPath();
      for (var j = 1; j < arr.length; j++) { var xx = X(ts[j]), yy = Y(arr[j]); if (j === 1) c.moveTo(xx, yy); else c.lineTo(xx, yy); }
      c.stroke(); c.restore();
    }
    c.fillStyle = 'rgba(208,49,45,0.10)';   // めくりの動いている範囲
    r.flips.forEach(function (f) { c.fillRect(X(f.t0), padT, Math.max(2, X(f.t1) - X(f.t0)), ph); });
    if (r.fm) curve(r.fm, 'rgba(47,111,219,0.45)');   // ずらして重ねた差（薄い線）
    curve(r.m, '#5b6b80');
    c.save(); c.strokeStyle = '#8e8e93'; c.setLineDash([2, 3]); c.beginPath(); c.moveTo(padL, Y(r.base)); c.lineTo(padL + pw, Y(r.base)); c.stroke(); c.restore();
    curve(r.loc, '#e08a00');   // 普段の揺れ（前後2秒の中央値）
    curve(r.loc.map(function (x, i) { return i ? lim(i) : x; }), '#d0312d', [5, 3]);   // めくりの基準
    c.fillStyle = '#8e8e93'; c.fillText(String(Math.round(r.base)), 2, Y(r.base) + 3); c.fillText(String(Math.round(yMax)), 2, padT + 3);
    function tri(t, col, up) {
      var x = X(t), y = up ? padT + ph + 2 : padT - 2; c.fillStyle = col; c.beginPath();
      if (up) { c.moveTo(x, y); c.lineTo(x - 4, y + 7); c.lineTo(x + 4, y + 7); } else { c.moveTo(x, y); c.lineTo(x - 4, y - 7); c.lineTo(x + 4, y - 7); }
      c.fill();
    }
    r.flips.forEach(function (f) {   // 選んだ区切り（赤＝めくり・橙＝ページ数に合わせて足した）
      c.fillStyle = f.strong ? '#d0312d' : '#e08a00'; c.beginPath(); c.arc(X(f.t), Y(f.peak), 2.5, 0, Math.PI * 2); c.fill();
    });
    c.strokeStyle = '#1e9e4a'; c.setLineDash([2, 2]);   // 区間を2つに分けた所
    r.segs.forEach(function (x) { if (x.split != null) { c.beginPath(); c.moveTo(X(x.split), padT); c.lineTo(X(x.split), padT + ph); c.stroke(); } });
    c.setLineDash([]);
    r.pages.forEach(function (p) { tri(p.t, '#1e9e4a', true); });
    d.r59.pages.forEach(function (p) { tri(p.t, '#2f6fdb', false); });
  }
  /** 送るときに API に渡す診断の文字（見出し・数値・送ったページ）。診断が無ければ '' */
  function diagForSend(list) {
    var d = st && st.dbgData;
    if (!d || !d.text) return '';
    var off = [];
    st.pages.forEach(function (p, i) { if (!p.keep) off.push((i + 1) + '（' + r1(p.t) + '秒）'); });
    return [d.head, d.text,
      '送ったページ: ' + list.length + '枚（1枚目から順に ' + list.map(function (p) { return r1(p.t); }).join(' ') + ' 秒）',
      '見直しで外したページ: ' + (off.length ? off.join(' ') : 'なし'),
      '教科: ' + st.subject + '・送った日時: ' + new Date().toISOString()].join('\n');
  }
  function copyDbg() {
    var ta = $('tbDbgText');
    var done = function () { $('tbDbgCopy').textContent = 'コピーしました'; setTimeout(function () { $('tbDbgCopy').textContent = '数値をコピー'; }, 2000); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(done, function () { ta.select(); });
    else { ta.focus(); ta.select(); try { document.execCommand('copy'); done(); } catch (e) {} }
  }

  /** ページ数の欄 → 数（空・読めなければ 0＝自動。1〜最大40） */
  function readPages(id) {
    var el = $(id), x = el ? parseInt(String(el.value).replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }), 10) : NaN;
    return isFinite(x) && x >= 1 ? Math.min(F.MAX_PAGES, x) : 0;
  }
  /** 任意の開始・終了ページ範囲 → {start, end} または null */
  function readPageRange() {
    var sEl = $('tbStartPage'), eEl = $('tbEndPage');
    var parse = function (el) {
      if (!el) return 0;
      var x = parseInt(String(el.value || '').replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }), 10);
      return isFinite(x) && x >= 1 ? x : 0;
    };
    var s = parse(sEl), en = parse(eEl);
    return (s >= 1 && en >= s && en - s <= 100) ? { start: s, end: en } : null;
  }
  function rejectedCounts(rej) {
    rej = rej || {};
    return {
      midFlip: (rej.midFlip || []).length,
      blur: (rej.blur || []).length,
      duplicate: (rej.duplicate || []).length,
      flat: (rej.flat || []).length
    };
  }
  function filterSummaryText(rej) {
    var c = rejectedCounts(rej), parts = [];
    if (c.midFlip) parts.push('めくり途中 ' + c.midFlip + '件');
    if (c.blur) parts.push('ブレ ' + c.blur + '件');
    if (c.duplicate) parts.push('重複 ' + c.duplicate + '件');
    if (c.flat) parts.push('暗すぎ/白飛び ' + c.flat + '件');
    return parts.length ? '自動除外：' + parts.join('・') : '';
  }
  /** シーク。途中で画面が消えて（裏に回って）失敗したら、戻るのを待って動画を読み直し、同じ場所からもう一度 */
  function seekR(v, t, file, my) {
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
  /** 選んだコマを写真にする（st.pages に入れる） */
  function cutPages(r, samples, v, file, my) {
    st.dropped = r.dropped; st.want = r.want; st.short = r.short; st.rejected = r.rejected || { midFlip: [], blur: [], duplicate: [], flat: [] }; st.pages = [];
    st.videoMeta = {
      name: (file && file.name) ? String(file.name).slice(0, 120) : '',
      durationSec: isFinite(v.duration) ? Math.round(v.duration * 10) / 10 : 0,
      width: v.videoWidth || 0,
      height: v.videoHeight || 0,
      sampleStepSec: r.step || 0,
      sampledFrames: samples.length,
      flipCount: (r.flips || []).length,
      rejected: rejectedCounts(st.rejected)
    };
    try { st.dbgData = buildDbg(samples, r); } catch (e) { st.dbgData = null; }
    diag.move = '局所 普段×' + r.ratio + '・+' + r.add.toFixed(1) + (r.want ? '・指定 ' + r.want : '');
    if (!r.pages.length) st.diag = diagText(v);   // 見つからなかったときの手がかり（真っ黒なら描けていない）
    var k = 0;
    $('tbWorkText').textContent = '動画からコマを切り出しています… 0 / ' + r.pages.length + 'ページ。' + WAIT_NOTE;
    function shot() {
      if (my !== cancelRun) throw new Error('cancel');
      if (k >= r.pages.length) return;
      var p = r.pages[k++];
      return seekR(v, p.t, file, my).then(function () {
        if (my !== cancelRun) throw new Error('cancel');
        st.pages.push({ t: p.t, sharp: Math.round((p.sharp || 0) * 10) / 10, dataUrl: draw(v, OUT_SIDE).toDataURL('image/jpeg', QUALITY), keep: true });
        $('tbBar').style.width = (90 + Math.round(k / r.pages.length * 10)) + '%';
        $('tbWorkText').textContent = '動画からコマを切り出しています… ' + k + ' / ' + r.pages.length + 'ページ。' + WAIT_NOTE;
        return shot();
      });
    }
    return shot();
  }
  function cutDone() {
    var v = $('tbVideo');
    st.busy = '';
    v.removeAttribute('src'); v.load();
    if (curUrl) { URL.revokeObjectURL(curUrl); curUrl = ''; }
    delete st.recutOld;
    review();
    renderDbg(st.dbgData);
  }

  function analyze(file) {
    var my = ++cancelRun, subject = $('tbSubject').value, want = readPages('tbPages'), pageRange = readPageRange();
    st = { subject: subject, pages: [], pageRange: pageRange, busy: 'cut' };
    step('tbWork'); $('tbBar').style.width = '0%'; msg(''); showDiag(''); renderDbg(null);
    $('tbWorkText').textContent = '動画を読み込んでいます…（' + WAIT_NOTE + '）';
    wakeOn();
    var v = $('tbVideo'), samples = [], small = document.createElement('canvas'), mid = document.createElement('canvas');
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
        return seekR(v, t, file, my).then(function () {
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
      st.samples = samples; st.file = file;   // ページ数を変えて切り出し直すときに使う（この端末の中だけ）
      return cutPages(F.pickPages(samples, { pages: want }), samples, v, file, my);
    }).then(function () {
      if (my !== cancelRun) return;
      cutDone();
    }).catch(function (err) {
      if (my !== cancelRun) return;
      if (err.message !== 'cancel' && samples.length > 5) { try { renderDbg(buildDbg(samples, F.pickPages(samples, { pages: want }))); } catch (e) {} }   // 途中まででも、動きのグラフは出す
      st = null;
      wakeOff();
      step('tbPick');
      if (err.message === 'cancel') { msg(''); return; }
      msg(err.message, 'error');
      if (!err.screenOff) showDiag(diagText(v));   // 画面が消えて止まったときは、動画の手がかりは出さない
    });
  }
  /** 見直しの画面から：ページ数を変えて切り出し直す（取ったコマの数値は覚えているので、動画を頭から見直さない） */
  function recut() {
    if (!st || st.busy || !st.samples || !st.file || st.jobId) return;
    var want = readPages('tbRePages'), my = ++cancelRun, old = st.recutOld = { pages: st.pages, dbg: st.dbgData, want: st.want, short: st.short, dropped: st.dropped };
    var v = $('tbVideo'), file = st.file;
    st.busy = 'cut';
    step('tbWork'); $('tbBar').style.width = '90%'; msg(''); showDiag('');
    $('tbWorkText').textContent = '切り出し直しています…（' + WAIT_NOTE + '）';
    wakeOn();
    loadVideo(file).then(function () {
      return cutPages(F.pickPages(st.samples, { pages: want }), st.samples, v, file, my);
    }).then(function () {
      if (my !== cancelRun) return;
      cutDone();
    }).catch(function (err) {
      if (my !== cancelRun || !st) return;
      recutBack();
      if (err.message !== 'cancel') msg('切り出し直せませんでした: ' + err.message, 'error');
    });
  }
  /** 切り出し直しをやめた・失敗した：前のページに戻す */
  function recutBack() {
    var old = st.recutOld;
    st.pages = old.pages; st.dbgData = old.dbg; st.want = old.want; st.short = old.short; st.dropped = old.dropped; st.busy = '';
    delete st.recutOld;
    wakeOff(); review(); renderDbg(old.dbg);
  }

  // ---- 見直す（外す・向きを直す）
  function kept() { return st.pages.filter(function (p) { return p.keep; }); }
  function review() {
    step('tbReview');
    var n = kept().length;
    $('tbRevHead').textContent = st.subject + '：' + st.pages.length + 'ページ見つかりました' + (st.want ? '（ページ数 ' + st.want + ' を指定）' : '') + (st.dropped ? '（' + TbFrames.MAX_PAGES + '枚を超えた ' + st.dropped + '枚は入れていません。分けて撮ってください）' : '');
    var sh = $('tbShort');
    sh.textContent = st.short ? '区切りにできる所が足りず、あと ' + st.short + ' 枚足りません。足りない所は2ページ以上が1枚にまとまっているかもしれません（動画を見て、そのページだけ撮り直してください）' : '';
    sh.classList.toggle('hidden', !st.short);
    var can = !!(st.samples && st.file && !st.jobId);
    $('tbRecutRow').classList.toggle('hidden', !can);
    if (can && document.activeElement !== $('tbRePages')) $('tbRePages').value = st.want || '';
    showDiag(st.pages.length ? '' : st.diag || '');
    $('tbRevInfo').textContent = st.info ? '動画 ' + st.info : '';
    var fi = $('tbFilterInfo');
    if (fi) {
      var ft = filterSummaryText(st.rejected);
      fi.textContent = ft;
      fi.classList.toggle('hidden', !ft);
    }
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

  // ---- 送る（動画主経路：tb_video_ingest でまとめて／チャンクで送る）。途中で失敗したら「続きから送る」
  function makeChunks(list) {
    var chunks = [], cur = [], bytes = 0;
    list.forEach(function (p, i) {
      var b64Len = Math.ceil(String(p.dataUrl || '').length * 0.75);
      if (cur.length && (cur.length >= CHUNK_MAX_FRAMES || bytes + b64Len > CHUNK_MAX_BYTES)) {
        chunks.push(cur); cur = []; bytes = 0;
      }
      cur.push({ seq: i + 1, timestampSec: Math.round(p.t * 100) / 100, sharp: p.sharp || 0, image: p.dataUrl });
      bytes += b64Len;
    });
    if (cur.length) chunks.push(cur);
    return chunks;
  }
  function send() {
    var list = kept();
    if (!list.length || st.busy) return;
    st.busy = 'send';
    wakeOn();
    var h0 = hides, me = st;
    $('tbSend').disabled = true; $('tbRotate').disabled = true;
    var chunks = st.chunks || (st.chunks = makeChunks(list));
    st.chunkIdx = st.chunkIdx || 0;
    var dg = diagForSend(list);
    function sendChunk(tries) {
      if (st.chunkIdx >= chunks.length) return Promise.resolve();
      var frs = chunks[st.chunkIdx];
      var lastSeq = frs[frs.length - 1].seq;
      msg('動画から切り出したコマを送っています… ' + frs[0].seq + '〜' + lastSeq + ' / ' + list.length + 'ページ。' + WAIT_NOTE);
      var payload = { totalFrames: list.length, frames: frs, final: st.chunkIdx === chunks.length - 1 };
      if (!st.jobId) {
        payload.subject = st.subject;
        if (st.videoMeta) payload.video = st.videoMeta;
        if (st.pageRange) payload.pageRange = st.pageRange;
        if (dg) payload.diag = dg;
      } else {
        payload.jobId = st.jobId;
      }
      return api('tb_video_ingest', payload).then(function (r) {
        if (!r || !r.ok) throw canceledErr(r || {});
        st.jobId = r.jobId || st.jobId;
        frs.forEach(function (fr) { keepThumb(st.jobId, fr.seq, fr.image); });
        st.next = lastSeq + 1;
        st.chunkIdx++;
        return sendChunk(0);
      }, function (err) {
        if (tries < 1 && !err.auth && !err.canceled) return sendChunk(tries + 1);
        throw err;
      });
    }
    sendChunk(0).then(function () {
      st.busy = '';
      wakeOff();
      step('tbDone');
      $('tbDoneText').textContent = st.subject + ' の動画から切り出した ' + list.length + 'ページを送りました。数分のうちに書き起こし・ページ順整理・欠け検出が始まります。進み具合は下と、勉強 > 予想問題作成 に出ます。';
      msg('');
      loadJobs('tbViewJobs');
      if (window.Inbox) Inbox.load();
    }).catch(function (err) {
      if (st !== me) return;
      st.busy = '';
      if (err.canceled) {   // 「最近の読み取り」で中止された：続きは送らない
        wakeOff(); st = null; step('tbPick');
        msg('この読み取りは中止されました（残りのページは送っていません）');
        reloadAllJobs();
        return;
      }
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
      msg((off ? '画面が消えたので送信が止まりました。「続きから送る」を押してください' : '送れませんでした: ' + err.message) + (st.jobId ? '（' + Math.max(0, (st.next || 1) - 1) + 'ページまでは届いています）' : ''), 'error');
      $('tbSend').disabled = false; $('tbSend').textContent = st.jobId ? '続きから送る（' + st.next + 'ページ目から）' : kept().length + 'ページを送る';
    });
  }

  /** API の「中止された」答え → canceled 付きのエラー（送るのをやめる） */
  function canceledErr(r) { var er = new Error(r.error || '送れませんでした'); if (r.canceled) er.canceled = true; return er; }

  // ---- 進み具合
  /** 新しい順に JOBS_SHOWN 件（API は10件まで返す。残りは出さないだけ） */
  function recentJobs(jobs) {
    return (jobs || []).slice().sort(function (a, b) { return String(b.createdAt || '') > String(a.createdAt || '') ? 1 : String(b.createdAt || '') < String(a.createdAt || '') ? -1 : 0; }).slice(0, JOBS_SHOWN);
  }
  /** 中止・取り消しのボタンと、その結果の表示 */
  function jobActHtml(j) {
    var L = [];
    if (j.stage === '中止') L.push('<div class="muted">' + e(hm(j.canceledAt)) + ' に中止しました。まとめには入れていません</div>');
    if (j.stage === '取り消し済み') {
      var rv = j.revoke || {}, rm = rv.removed || [], rs = rv.restored || [];
      L.push('<div class="muted">' + e(hm(j.revokedAt)) + ' に取り消しました。' +
        (rm.length ? 'まとめから外したページ：' + rm.map(function (x) { return x === '番号なし' ? '番号なし' : 'p.' + e(x); }).join('・') + '。' : 'まとめに入っていたページはありませんでした。') +
        (rs.length ? rs.map(function (x) { return 'p.' + e(x.page); }).join('・') + ' は前の読み取りの内容に戻しました。' : '') + '</div>');
    }
    var btn = '';
    if (j.canCancel) btn = '<button type="button" class="btn secondary small" data-act="cancel">' + (j.redo ? '書き起こし直しを中止' : '読み取りを中止') + '</button>';
    else if (j.canRevoke) btn = '<button type="button" class="btn secondary small" data-act="revoke">この読み取りを取り消す</button>';
    if (btn) L.push('<div class="tb-fail-btns">' + btn + '</div><div class="tb-fail-msg muted"></div>');
    return L.length ? '<div class="tb-jobact" data-job="' + e(j.id) + '">' + L.join('') + '</div>' : '';
  }
  function jobsHtml(r) {
    if (!r.jobs.length) return '<div class="muted">まだ読み取りはありません</div>';
    var shown = recentJobs(r.jobs);
    return shown.map(function (j) {
      var closed = j.stage === '中止' || j.stage === '取り消し済み';
      var nums = j.stage === '送信中' ? '届いた ' + j.received + ' / ' + j.expected
        : '書き起こし ' + j.ok + ' / ' + j.received +
          (j.retrying ? '・<span class="tb-retry-cnt">自動再試行待ち ' + j.retrying + '</span>' : '') +
          (j.failed ? '・<span class="error">失敗 ' + j.failed + '（' + failList(j).map(function (f) { return nthLabel(f.n, f.pageNumber); }).join('・') + '）</span>' : '');
      var rl = j.stage === '書き起こし中' ? (j.retryingDetail || []) : [];
      var retryHtml = rl.length ? '<div class="tb-retry-wait">' + rl.map(function (rt) {
        var nextHm = rt.nextRetryAt ? hm(rt.nextRetryAt) : '';
        return '<div><b>' + nthLabel(rt.n, rt.pageNumber) + '</b>：一時エラーのため自動再試行待ち（' + e(rt.autoRetries) + '/' + e(rt.maxAutoRetries || 3) + '回' + (nextHm ? '・次 ' + e(nextHm) + ' ごろ' : '') + '）' +
          (rt.error ? '<span class="muted"> — ' + e(rt.error) + '</span>' : '') + '</div>';
      }).join('') + '</div>' : '';
      // 書き起こせなかった写真：もう一度読ませる・撮り直す（送っている途中・自動再試行待ちは出さない）
      // 番号は動画から切り出した順番（何枚目）。書き起こせていないので、教科書のページ番号はふつう分からない
      var fl = j.stage === '送信中' || closed ? [] : (j.failedDetail || []);
      var fails = retryHtml + (fl.length ? '<div class="muted tb-fail-note">「○枚目」は動画から切り出した順番です（教科書のページ番号ではありません）</div>' : '') + fl.map(function (f) {
        return '<div class="tb-fail" data-job="' + e(j.id) + '" data-n="' + f.n + '"><div class="tb-fail-row">' +
          '<div class="tb-fail-img" data-job="' + e(j.id) + '" data-n="' + f.n + '"></div>' +
          '<div><b>' + nthLabel(f.n, f.pageNumber) + '</b> の写真を書き起こせませんでした' +
          (f.autoRetries ? '<span class="muted">（自動再試行 ' + e(f.autoRetries) + '回後も失敗）</span>' : '') +
          (f.error ? '<span class="muted">：' + e(f.error) + '</span>' : '') + '</div></div>' +
          '<div class="tb-fail-btns"><button type="button" class="btn secondary small" data-act="retry">もう一度読ませる</button>' +
          '<button type="button" class="btn secondary small" data-act="retake">撮り直す</button></div><div class="tb-fail-msg muted"></div></div>';
      }).join('');
      // ページ番号が抜けている：そのページだけ再撮影（足す）
      var miss = j.stage === '送信中' || closed ? [] : (j.missing || []);
      var missHtml = miss.slice(0, 10).map(function (pn) {
        return '<div class="tb-fail tb-miss" data-job="' + e(j.id) + '" data-page="' + e(pn) + '"><div><b>p.' + e(pn) + '</b> が欠けています' +
          (j.failed ? '<span class="muted">（書き起こせなかった写真のページかもしれません）</span>' : '') + '</div>' +
          '<div class="tb-fail-btns"><button type="button" class="btn secondary small" data-act="retake">このページだけ再撮影（p.' + e(pn) + '）</button></div>' +
          '<div class="tb-fail-msg muted"></div></div>';
      }).join('') + (miss.length > 10 ? '<div class="muted">ほかにも ' + (miss.length - 10) + 'ページ欠けています（' + miss.slice(10).map(function (x) { return 'p.' + e(x); }).join('・') + '）</div>' : '');
      var dups = (j.dups || []).length ? '<div class="muted">同じページ番号が2枚以上：' + j.dups.map(function (x) { return 'p.' + e(x); }).join('・') + '（よく読めている方を使いました）</div>' : '';
      var unnum = (j.unnumbered || []).length ? '<div class="muted">ページ番号が読めなかったコマ：' + j.unnumbered.map(function (x) { return e(x) + '枚目'; }).join('・') + '</div>' : '';
      var recHtml = '';
      if (j.reconcile && !closed && j.stage !== '送信中') {
        var rc = j.reconcile;
        if (rc.inferred && rc.inferred.length) {
          var infShow = rc.inferred.slice(0, 6).map(function (x) { return e(x.n) + '枚目→p.' + e(x.pageNumber); }).join('・');
          recHtml += '<div class="muted">番号を推定：' + rc.inferred.length + '件（' + infShow + (rc.inferred.length > 6 ? ' ほか' : '') + '）</div>';
        }
        if (!rc.okMatch && (rc.shortfall > 0 || (rc.dropped && rc.dropped.length))) {
          recHtml += '<div class="tb-reconcile-warn">突き合わせ不一致：投入 ' + e(rc.received) + '枚に対し反映 ' + e(rc.entries) + '件' +
            (rc.shortfall > 0 ? '（不足 ' + e(rc.shortfall) + '件）' : '') +
            ((rc.dropped && rc.dropped.length) ? '・重複除外 ' + rc.dropped.map(function (d) { return (d.n ? e(d.n) + '枚目' : 'コマ') + (d.pageNumber ? '（p.' + e(d.pageNumber) + '）' : ''); }).join('・') : '') + '</div>';
        }
      }
      fails += missHtml + dups + unnum + recHtml;
      var meta = [];
      if (j.source === 'video') meta.push('動画');
      if (j.source === 'photo_patch') meta.push('写真差し込み');
      if (j.pageRange) meta.push('p.' + e(String(j.pageRange).replace('-', '〜p.')));
      if (j.video && j.video.rejected) {
        var rj = j.video.rejected, rp = [];
        if (rj.midFlip) rp.push('めくり途中' + rj.midFlip);
        if (rj.blur) rp.push('ブレ' + rj.blur);
        if (rj.duplicate) rp.push('重複' + rj.duplicate);
        if (rp.length) meta.push('除外 ' + rp.join('・'));
      }
      var metaStr = meta.length ? '　' + meta.join('・') : '';
      return '<div class="tb-job" data-job="' + e(j.id) + '"><div class="top"><b>' + e(j.subject) + '</b><span class="badge ' + (STAGE_CLASS[j.stage] || '') + '">' + e(j.stage) + '</span></div>' +
        '<div class="muted">' + e(hm(j.createdAt)) + metaStr + '　' + nums + (j.error ? '<br><span class="error">' + e(j.error) + '</span>' : '') + '</div>' + jobActHtml(j) + fails +
        '<div class="tb-diagrec" data-job="' + e(j.id) + '"><button type="button" class="btn secondary small" data-act="diag">診断を見る</button><div class="tb-diagrec-body hidden"></div></div></div>';
    }).join('') + '<div class="muted tb-checked">' + e(r.checkedAt) + ' 時点・新しい' + shown.length + '件。書き起こしたものは 予想問題/2026秋/科目フォルダ/教科書読み取り_科目.md にまとまります</div>';
  }
  /** 失敗した写真の一覧（failedDetail があればそれ。ページ番号 pageNumber が分かっていれば付いてくる） */
  function failList(j) {
    if (j.failedDetail && j.failedDetail.length) return j.failedDetail;
    return (j.failedPages || []).map(function (n) { return { n: n }; });
  }
  function loadJobs(boxId) {
    var box = $(boxId);
    if (!box) return;
    api('tb_list', {}).then(function (r) {
      (r.jobs || []).forEach(function (j) { lastJobs[j.id] = j; });
      box.className = ''; box.innerHTML = jobsHtml(r); fillThumbs(box);
    }, function (err) {
      if (!err.auth) { box.className = 'error'; box.textContent = '進み具合を読めませんでした: ' + err.message; }
    });
  }

  var lastJobs = {};   // 確かめの文に使う（科目・日時・ページ数）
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
    var sent = '';
    photoToJpeg(file).then(function (img) {
      rowMsg(x.row, '送っています…');
      sent = img;
      var p = { jobId: x.jobId, image: img };
      if (x.n) p.n = x.n; else p.pageNumber = x.pageNumber;
      return api('tb_retake', p);
    }).then(function (r) {
      if (!r.ok) throw new Error(r.error);
      if (r.n) keepThumb(x.jobId, r.n, sent);   // 撮り直した写真を、その番号の控えにする
      rowMsg(x.row, '撮り直しを送りました。数分のうちに書き起こします', 'ok');
      setTimeout(reloadAllJobs, 1500);
      if (window.Inbox) Inbox.load();
    }).catch(function (err) {
      rowBusy(x.row, false);
      if (!err.auth) rowMsg(x.row, '送れませんでした: ' + err.message, 'error');
    });
  }
  /** 「診断を見る」：そのジョブの 診断.txt を読んで出す（もう一度押すと閉じる）。記録が無ければそう言う */
  function onDiagClick(b) {
    var wrap = b.closest('.tb-diagrec'), body = wrap.querySelector('.tb-diagrec-body');
    if (!body.classList.contains('hidden')) { body.classList.add('hidden'); b.textContent = '診断を見る'; return; }
    b.disabled = true; body.classList.remove('hidden'); body.className = 'tb-diagrec-body muted'; body.textContent = '読んでいます…';
    api('tb_diag', { jobId: wrap.dataset.job }).then(function (r) {
      b.disabled = false; b.textContent = '診断を閉じる';
      if (!r || !r.ok) throw new Error(r && r.error || '読めませんでした');
      if (!r.text) { body.className = 'tb-diagrec-body muted'; body.textContent = '診断の記録はありません'; return; }
      body.className = 'tb-diagrec-body';
      body.innerHTML = '<textarea class="tb-dbg-text" readonly></textarea><button type="button" class="btn secondary small" data-act="diagcopy">数値をコピー</button>';
      body.querySelector('textarea').value = r.text;
    }).catch(function (err) {
      b.disabled = false; b.textContent = '診断を見る';
      if (!err.auth) { body.className = 'tb-diagrec-body error'; body.textContent = '診断を読めませんでした: ' + err.message; }
    });
  }
  function copyText(ta, btn) {
    var done = function () { btn.textContent = 'コピーしました'; setTimeout(function () { btn.textContent = '数値をコピー'; }, 2000); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(done, function () { ta.select(); });
    else { ta.focus(); ta.select(); try { document.execCommand('copy'); done(); } catch (e) {} }
  }
  /** 中止・取り消し：押す前に1回だけ確かめる。取り消しのあとに戻すボタンは無い（取り消し前のまとめは Drive にコピーが残る） */
  function onJobAct(b) {
    var box = b.closest('.tb-jobact'), jobId = box.dataset.job, job = lastJobs[jobId] || {};
    var name = '「' + (job.subject || '') + ' ' + hm(job.createdAt) + '」';
    var act = b.dataset.act, q, call, done;
    if (act === 'cancel') {
      q = job.redo ? name + 'の書き起こし直しを中止しますか？\n科目のまとめは今のままです。待っているページは「書き起こせなかった」のままになります。'
        : name + 'の読み取りを中止しますか？\n' + (job.stage === '送信中' ? '残りのページは受け取らず、' : '') + '書き起こしはここで止め、科目のまとめには入れません。中止したあとで続きはできません。';
      call = 'tb_cancel';
      done = function (r) { return r.redoCanceled ? '書き起こし直しを中止しました' : '中止しました'; };
    } else {
      q = name + 'の読み取りを取り消しますか？\nこの動画で読んだページ（' + (job.ok || 0) + 'ページ）を 教科書読み取り_' + (job.subject || '') + ' のまとめから外します。' +
        '同じページを前の読み取りでも読んでいれば、その内容に戻します。\n取り消す前のまとめは 取り消し前_' + (job.subject || '') + '_日時 として Drive に残ります。取り消したあとで戻すボタンはありません。';
      call = 'tb_revoke';
      done = function (r) {
        var rm = r.removed || [], rs = r.restored || [];
        return '取り消しました（まとめから ' + rm.length + 'ページ外し、' + rs.length + 'ページを前の読み取りの内容に戻しました）';
      };
    }
    if (!confirm(q)) return;
    rowBusy(box, true); rowMsg(box, act === 'cancel' ? '中止しています…' : '取り消しています…');
    api(call, { jobId: jobId }).then(function (r) {
      if (!r || !r.ok) throw new Error(r && r.error || 'できませんでした');
      rowMsg(box, r.already ? 'もう' + r.stage + 'です' : done(r), 'ok');
      setTimeout(reloadAllJobs, 1500);
      if (window.Inbox) Inbox.load();
    }).catch(function (err) {
      rowBusy(box, false);
      if (!err.auth) rowMsg(box, 'できませんでした: ' + err.message, 'error');
    });
  }
  function onFailClick(ev) {
    var ja = ev.target.closest && ev.target.closest('.tb-jobact button');
    if (ja) { onJobAct(ja); return; }
    var d = ev.target.closest && ev.target.closest('.tb-diagrec button');
    if (d) {
      if (d.dataset.act === 'diagcopy') copyText(d.closest('.tb-diagrec').querySelector('textarea'), d);
      else onDiagClick(d);
      return;
    }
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
      if (window.Inbox) Inbox.load();
    }).catch(function (err) {
      rowBusy(row, false);
      if (!err.auth) rowMsg(row, 'できませんでした: ' + err.message, 'error');
    });
  }

  window.Textbook = { open: open, close: close, loadJobs: function () { loadJobs('tbJobs'); }, retakePage: retakePage, photoToJpeg: photoToJpeg };

  document.addEventListener('DOMContentLoaded', function () {
    $('tbOpen').onclick = open;
    var openEp = $('tbOpenFromEp');
    if (openEp) openEp.onclick = function () {
      var epSel = $('epSubject'), sub = epSel ? epSel.value : '';
      open();
      if (sub) { var s = $('tbSubject'); if (s) { s.value = sub; syncPick(); } }
    };
    $('tbBack').onclick = close;
    $('tbSubject').onchange = syncPick;
    ['tbShootIn', 'tbChooseIn'].forEach(function (id) {
      $(id).onchange = function () { var f = this.files[0]; this.value = ''; if (f) analyze(f); };
    });
    $('tbCancel').onclick = function () {
      cancelRun++;
      if (st && st.recutOld) { recutBack(); msg('切り出し直しをやめました（前のページのままです）'); return; }
      st = null; wakeOff(); step('tbPick'); msg('やめました');
    };
    $('tbRotate').onclick = rotateAll;
    $('tbSend').onclick = send;
    $('tbDbgCopy').onclick = copyDbg;
    $('tbRecut').onclick = recut;
    $('tbAgain').onclick = function () { cancelRun++; st = null; wakeOff(); step('tbPick'); msg(''); };
    $('tbNew').onclick = function () { st = null; step('tbPick'); msg(''); };
    var tbJobsReload = $('tbJobsReload');
    if (tbJobsReload) tbJobsReload.onclick = function () { loadJobs('tbJobs'); };
    $('tbViewJobsReload').onclick = function () { loadJobs('tbViewJobs'); };
    document.addEventListener('click', onFailClick);
    $('tbRetakeIn').onchange = function () { var f = this.files[0]; this.value = ''; onRetakeFile(f); };
    var pMulti = $('tbPatchMultiIn');
    if (pMulti) pMulti.onchange = function () { var fs = Array.prototype.slice.call(this.files || []); this.value = ''; addPatchFiles(fs, ''); };
    var pOne = $('tbPatchOneIn');
    if (pOne) pOne.onchange = function () { var fs = Array.prototype.slice.call(this.files || []), pn = patchOneFor; patchOneFor = ''; this.value = ''; addPatchFiles(fs, pn); };
    var pAddOne = $('tbPatchAddOne');
    if (pAddOne) pAddOne.onclick = function () {
      var pn = normalizePn(($('tbPatchPageNo') || {}).value);
      if (!pn) { patchMsg('追加するページ番号を入力してください', 'error'); return; }
      patchOneFor = pn;
      if (pOne) { pOne.value = ''; pOne.click(); }
    };
    var pSend = $('tbPatchSend');
    if (pSend) pSend.onclick = sendPatch;
    window.addEventListener('beforeunload', function (ev) { if (st && st.busy === 'send') { ev.preventDefault(); ev.returnValue = ''; } });
  });
})();
