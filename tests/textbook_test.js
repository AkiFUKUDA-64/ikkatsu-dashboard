// 教科書読み取りのページの見つけ方（js/textbook.js の TbFrames）を偽の差分系列で試す：node tests/textbook_test.js
// 実際の動画は使わない。報告のあった動画（1080×1920・110.7秒・0.1秒ごと1107コマ・30ページ）の
// めくりの山（±1.2秒で一番高い・17以上の26か所）を、手持ちの揺れ（前半 9〜60秒は大きめ・カメラがゆっくり流れる）に乗せて作る。
// ・自動：26〜30ページ（v59 までの全体しきい値より多い）
// ・ページ数30：ちょうど30ページ、めくり同士は1.5秒以上
// ・候補が足りないとき short（あと何枚）
// ・カメラを動かしただけの山（ずらせば重なる）はめくりにしない
'use strict';
var path = require('path');
var assert = require('assert');
var F = require(path.join(__dirname, '..', 'js', 'textbook.js'));
var pass = 0;
function ok(name, fn) { fn(); pass++; console.log('  ok  ' + name); }

var PEAKS = [[1.2, 25], [2.6, 23], [8.8, 41], [16.6, 25], [19.0, 19], [23.6, 26], [25.9, 21], [32.2, 22], [35.8, 18], [39.8, 21], [44.0, 18], [49.5, 18], [51.7, 20], [54.1, 19], [58.0, 19], [59.8, 28], [63.0, 19], [67.2, 28], [72.7, 37], [76.3, 25], [82.6, 29], [85.4, 21], [88.3, 27], [94.0, 27], [99.8, 30], [104.8, 26]];

function rng(seed) { var s = seed >>> 0; return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

/** 偽の動画：m（前のコマとの差）・rm（ずらして重ねた差）・shift・sharp */
function fakeVideo(seed, opt) {
  opt = opt || {};
  var R = rng(seed), n = 1107, step = 0.1, ts = [], m = [Infinity], rm = [Infinity], sx = [0], sy = [0], sharp = [], i;
  for (i = 0; i < n; i++) ts.push(Math.round(i * step * 10) / 10);
  for (i = 1; i < n; i++) {
    var t = ts[i], front = t >= 9 && t < 60;
    var v = front ? 7 + R() * 5 : 5.5 + R() * 3.5;          // 手持ちの揺れ（前半は大きめ）
    if (R() < (front ? 0.03 : 0.015)) v += 3 + R() * 5;     // 一瞬のぶれ（1コマ）
    if (opt.quiet) v = 0.5 + R() * 0.5;
    m.push(v); rm.push(v * (0.65 + R() * 0.15));
    sx.push(front && i % 20 === 0 ? 1 : 0); sy.push(0);    // 前半はカメラがゆっくり横に流れる（50秒で約25px＝画面幅の約半分）
  }
  var peaks = opt.peaks || PEAKS;
  peaks.forEach(function (p, j) {
    var c = Math.round(p[0] / step), h = p[1], shape = [0.45, 0.8, 1, 0.75, 0.45];
    for (var k = -2; k <= 2; k++) {
      var x = h * shape[k + 2] * (k ? 0.9 + R() * 0.2 : 1);
      if (c + k > 0 && c + k < n && x > m[c + k]) { m[c + k] = x; rm[c + k] = x * (0.85 + R() * 0.1); }
    }
    if (j % 3 === 0 && !opt.noGrab) {   // ページをつかむ小さな山（0.9秒前）
      var g = c - 9;
      [0.5, 0.6, 0.5].forEach(function (f, q) { var x2 = h * f; if (g + q > 0 && x2 > m[g + q]) { m[g + q] = x2; rm[g + q] = x2 * 0.85; } });
    }
  });
  (opt.pans || []).forEach(function (p) {   // カメラを動かしただけ：差は大きいが、ずらせば重なる
    var c = Math.round(p[0] / step);
    for (var k = -2; k <= 2; k++) { m[c + k] = p[1] * [0.5, 0.8, 1, 0.8, 0.5][k + 2]; rm[c + k] = 4 + R(); sx[c + k] = 3; }
  });
  for (i = 0; i < n; i++) {
    var mv = Math.max(isFinite(m[i]) ? m[i] : 0, i + 1 < n ? m[i + 1] : 0);
    sharp.push(mv > 14 ? 10 + R() * 20 : 60 + R() * 40);
  }
  return { m: m, ts: ts, sharp: sharp, opt: { flipDiff: rm, shift: { x: sx, y: sy, w: 54, h: 96 } } };
}
function run(v, extra) { return F.segmentPages(v.m, v.ts, v.sharp, Object.assign({}, v.opt, extra || {})); }
function times(r) { return r.pages.map(function (p) { return p.t.toFixed(1); }).join(' '); }

var SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

ok('局所の基準線：前後2秒の中央値（そのコマは除く）', function () {
  var m = [Infinity]; for (var i = 1; i < 60; i++) m.push(i === 30 ? 40 : 8);
  var loc = F.localBase(m, 0.1, 2);
  assert.strictEqual(loc[30], 8);
  assert.strictEqual(loc[10], 8);
});

ok('自動：26か所の例で 26〜30ページ（10通りの揺れ）', function () {
  SEEDS.forEach(function (s) {
    var v = fakeVideo(s), r = run(v);
    assert.ok(r.pages.length >= 26 && r.pages.length <= 30, 'seed ' + s + ': ' + r.pages.length + 'ページ ' + times(r));
    assert.strictEqual(r.mode, 'auto');
  });
  var r1 = run(fakeVideo(1));
  console.log('      例 seed1：' + r1.pages.length + 'ページ・めくり ' + r1.flips.length + '：' + r1.flips.map(function (f) { return f.t.toFixed(1) + '(' + Math.round(f.peak) + '/' + Math.round(f.loc) + ')'; }).join(' '));
});

ok('自動：山の 24 か所以上を拾い、例にない所（揺れが重なった所）は多くても1か所', function () {
  SEEDS.forEach(function (s) {
    var r = run(fakeVideo(s)), hit = 0;
    var extra = r.flips.filter(function (f) { return !PEAKS.some(function (p) { return Math.abs(p[0] - f.t) <= 0.3 + 1e-6; }); });
    assert.ok(extra.length <= 1, 'seed ' + s + ': 例にない所 ' + extra.map(function (f) { return f.t; }).join(' '));
    PEAKS.forEach(function (p) { if (r.flips.some(function (f) { return Math.abs(p[0] - f.t) <= 0.3 + 1e-6; })) hit++; });
    assert.ok(hit >= 24, 'seed ' + s + ': ' + hit + ' か所');
  });
});

ok('自動：前半（9〜60秒）のそっとめくった山（18〜26）も区切りになる', function () {
  SEEDS.forEach(function (s) {
    var r = run(fakeVideo(s)), front = r.pages.filter(function (p) { return p.t >= 9 && p.t < 60; });
    assert.ok(front.length >= 12, 'seed ' + s + ': 前半 ' + front.length + 'ページ');
  });
});

ok('v59（全体で1つのしきい値）より多く取れる（比較用）', function () {
  SEEDS.forEach(function (s) {
    var v = fakeVideo(s), r = run(v), o = F.segmentPagesV59(v.m, v.ts, v.sharp, v.opt);
    assert.ok(r.pages.length > o.pages.length, 'seed ' + s + ': 今 ' + r.pages.length + ' / v59 ' + o.pages.length);
  });
  var v1 = fakeVideo(1);
  console.log('      例 seed1：v59 は ' + F.segmentPagesV59(v1.m, v1.ts, v1.sharp, v1.opt).pages.length + 'ページ');
});

ok('ページ数30：ちょうど30ページ・足りない 0・めくり同士は1.5秒以上', function () {
  SEEDS.forEach(function (s) {
    var r = run(fakeVideo(s), { pages: 30 });
    assert.strictEqual(r.pages.length, 30, 'seed ' + s + ': ' + times(r));
    assert.strictEqual(r.short, 0);
    assert.strictEqual(r.flips.length, 29);
    for (var k = 1; k < r.flips.length; k++) assert.ok(r.flips[k].t - r.flips[k - 1].t >= 1.5 - 1e-6, 'seed ' + s + ' 間隔 ' + r.flips[k - 1].t + '→' + r.flips[k].t);
    for (k = 1; k < r.pages.length; k++) assert.ok(r.pages[k].t > r.pages[k - 1].t, '時刻順');
    // 報告の山は全部区切りに入っている（2.6 は 1.2 から1.5秒未満なので、強い 1.2 の方だけ）
    PEAKS.filter(function (p) { return p[0] !== 2.6; }).forEach(function (p) { assert.ok(r.flips.some(function (f) { return Math.abs(p[0] - f.t) <= 0.3 + 1e-6; }), 'seed ' + s + ': ' + p[0] + ' が入っていない'); });
    // ページは めくりとめくりの間に1枚ずつ
    var cuts = [-1].concat(r.flips.map(function (f) { return f.t; }), [1e9]);
    for (k = 0; k < 30; k++) assert.ok(r.pages[k].t >= cuts[k] - 0.2 && r.pages[k].t <= cuts[k + 1] + 0.2, 'seed ' + s + ' ページ ' + (k + 1) + ' が区間の外');
  });
});

ok('ページ数26：強い順に25か所（例の先頭の手ぶれ 1.2/2.6 のどちらかが外れる程度）', function () {
  var r = run(fakeVideo(3), { pages: 26 });
  assert.strictEqual(r.pages.length, 26);
  assert.strictEqual(r.flips.length, 25);
  assert.ok(r.flips.some(function (f) { return Math.abs(f.t - 8.8) < 0.31; }) && r.flips.some(function (f) { return Math.abs(f.t - 72.7) < 0.31; }), '大きな山は残る');
});

ok('ページ数が候補より多いとき：取れた分だけ・short にあと何枚', function () {
  var v = fakeVideo(1, { quiet: true, noGrab: true, peaks: [[10, 30], [20, 30], [30, 30], [40, 30]] });
  var r = run(v, { pages: 10 });
  assert.strictEqual(r.flips.length, 4);
  assert.strictEqual(r.pages.length, 5);
  assert.strictEqual(r.short, 5);
  assert.strictEqual(run(v).pages.length >= 5, true);
});

ok('ページ数1：区切らず1枚', function () {
  var r = run(fakeVideo(2), { pages: 1 });
  assert.strictEqual(r.pages.length, 1); assert.strictEqual(r.flips.length, 0); assert.strictEqual(r.short, 0);
});

ok('カメラを動かしただけの山（ずらせば重なる）はめくりにしない', function () {
  var v = fakeVideo(4, { pans: [[70, 35], [91, 30]] }), r = run(v);
  assert.ok(!r.flips.some(function (f) { return Math.abs(f.t - 70) < 0.5 || Math.abs(f.t - 91) < 0.5; }), r.flips.map(function (f) { return f.t; }).join(' '));
  assert.ok(r.pans.some(function (p) { return Math.abs(p.t - 70) < 0.5; }));
  var r30 = run(v, { pages: 30 });
  assert.ok(!r30.flips.some(function (f) { return Math.abs(f.t - 70) < 0.5; }), 'ページ数指定でも使わない');
});

ok('静かな動画（三脚）でも、はっきりしためくりだけ区切る（揺れの小さな山は数えない）', function () {
  var v = fakeVideo(5, { quiet: true, noGrab: true, peaks: [[5, 20], [12, 25], [20, 18], [33, 30]] });
  var r = run(v);
  assert.strictEqual(r.flips.length, 4, r.flips.map(function (f) { return f.t; }).join(' '));
  assert.ok(r.pages.length >= 5 && r.pages.length <= 7, r.pages.length + ' ' + times(r));
});

ok('ページは区間の中の止まっているコマ（めくりの最中は選ばない）', function () {
  var v = fakeVideo(6), r = run(v);
  r.pages.forEach(function (p) { assert.ok(v.sharp[p.i] >= 60, p.t + ' は動いている途中'); });
});

ok('最大40枚', function () {
  var peaks = []; for (var t = 2; t < 108; t += 2) peaks.push([t, 30]);
  var r = run(fakeVideo(7, { quiet: true, noGrab: true, peaks: peaks }));
  assert.strictEqual(r.pages.length, 40); assert.ok(r.dropped > 0);
});

// ---- v67：めくり途中・ブレ・重複コマ除外 & 高速めくり（thumbs あり）
function texPage(k, w, h, blur) {
  var g = new Uint8Array(w * h), x = ((k + 1) * 2654435761) >>> 0;
  for (var i = 0; i < g.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    var v = 40 + (x % 180);
    g[i] = blur ? Math.round(v * 0.15 + 128 * 0.85) : v;
  }
  return g;
}
function flipNoise(seed, w, h) {
  var g = new Uint8Array(w * h), x = (seed * 9973 + 1) >>> 0;
  for (var i = 0; i < g.length; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; g[i] = x >>> 24; }
  return g;
}

ok('めくり途中除外：停止が短い区間や動きが大きい区間は rejected.midFlip に入り採用しない', function () {
  var m = [Infinity, 1, 1, 1, 1, 40, 45, 42, 40, 42, 45, 40, 1, 1, 1, 1];
  var ts = m.map(function (_, i) { return +(i * 0.1).toFixed(1); });
  var sharp = m.map(function (v) { return v > 15 ? 8 : 120; });
  var r = F.segmentPages(m, ts, sharp);
  assert.strictEqual(r.pages.length, 2);
  r.pages.forEach(function (p) { assert.ok(p.sharp >= 100); });
  // 2つのめくり（1.5秒以上離れた別ページ）の間に2コマだけ短い区間（0.2秒未満）があるとき rejected.midFlip に入る
  var W = 24, H = 32, ss = [], tt = 0, fn = 0;
  var add = function (g, sh) { ss.push({ t: +tt.toFixed(2), thumb: g, w: W, h: H, sharp: sh }); tt += 0.1; };
  for (var i = 0; i < 8; i++) add(texPage(1, W, H, false), 150);
  for (var j = 0; j < 4; j++) add(flipNoise(++fn, W, H), 5);
  for (var q = 0; q < 2; q++) add(texPage(2, W, H, false), 150);   // 0.2秒＝短すぎてめくり途中扱い
  for (var j2 = 0; j2 < 4; j2++) add(flipNoise(++fn, W, H), 5);
  for (var i2 = 0; i2 < 8; i2++) add(texPage(3, W, H, false), 150);
  var r2 = F.pickPages(ss);
  assert.ok(r2.rejected.midFlip.length >= 1, JSON.stringify(r2.rejected));
  assert.strictEqual(r2.pages.length, 2, JSON.stringify(r2.pages));
  r2.pages.forEach(function (p) { assert.ok(p.sharp >= 100); });
});

ok('相対ブレ除外：他ページが鮮明な中で極端にボケた1区間は rejected.blur に除外される', function () {
  var W = 24, H = 32, samples = [], t = 0, fn = 0;
  var add = function (g, sh) { samples.push({ t: +t.toFixed(2), thumb: g, w: W, h: H, sharp: sh }); t += 0.1; };
  var flip = function () { for (var i = 0; i < 4; i++) add(flipNoise(++fn, W, H), 5); };
  var hold = function (k, cnt, sh, blur) { for (var i = 0; i < cnt; i++) add(texPage(k, W, H, blur), sh); };
  hold(1, 8, 180, false); flip();
  hold(2, 8, 22, true); flip();      // 極端にブレた区間（MIN_SHARP=15以上だが中央値180の22%未満）
  hold(3, 8, 190, false); flip();
  hold(4, 8, 175, false);
  var r = F.pickPages(samples);
  assert.strictEqual(r.pages.length, 3, 'ブレた1ページを除外');
  assert.strictEqual(r.rejected.blur.length, 1, JSON.stringify(r.rejected));
  r.pages.forEach(function (p) { assert.ok(p.sharp >= 170); });
});

ok('重複コマ除外：長い停止（2.2秒）の同一ページは1枚、戻りページ A→B→A も重複除外で2枚', function () {
  var W = 24, H = 32, samples = [], t = 0, fn = 0;
  var add = function (g, sh) { samples.push({ t: +t.toFixed(2), thumb: g, w: W, h: H, sharp: sh }); t += 0.1; };
  var flip = function () { for (var i = 0; i < 5; i++) add(flipNoise(++fn, W, H), 5); };
  var hold = function (k, cnt, sh) { for (var i = 0; i < cnt; i++) add(texPage(k, W, H, false), sh + (i === 2 ? 10 : 0)); };
  hold(1, 22, 150); flip();  // 長い停止
  hold(2, 10, 150); flip();
  hold(1, 10, 180);          // 戻りページ（より鮮明）
  var r = F.pickPages(samples);
  assert.strictEqual(r.pages.length, 2, 'A と B の2枚だけ');
  assert.ok(r.rejected.duplicate.length >= 1, JSON.stringify(r.rejected));
  // 戻りページ側（sharp 190）が残っている
  assert.ok(r.pages.some(function (p) { return p.sharp >= 180; }), JSON.stringify(r.pages));
});

ok('高速めくり（thumbs あり）：0.3秒停止＋0.4秒めくり連続20ページを取りこぼさない', function () {
  var W = 24, H = 32, samples = [], t = 0, fn = 0;
  for (var k = 0; k < 20; k++) {
    if (k) for (var j = 0; j < 4; j++, t += 0.1) samples.push({ t: +t.toFixed(2), thumb: flipNoise(++fn, W, H), w: W, h: H, sharp: 5 });
    for (var i = 0; i < 3; i++, t += 0.1) samples.push({ t: +t.toFixed(2), thumb: texPage(k, W, H, false), w: W, h: H, sharp: 150 });
  }
  var r = F.pickPages(samples);
  assert.strictEqual(r.flips.length, 19);
  assert.strictEqual(r.pages.length, 20);
  assert.strictEqual(r.rejected.duplicate.length, 0);
});

console.log(pass + ' 件 ok');
