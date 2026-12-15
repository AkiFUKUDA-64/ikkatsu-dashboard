// 教科書読み取りの画面（js/textbook.js の後半）を、偽の DOM・偽の動画で通しで動かす：node tests/textbook_ui_test.js
// 本物の動画・API・Drive は使わない（api() は偽物で、送信はしない）。
// ・ページ数を入れずに選ぶ → 自動でページを切り出し、見直し画面・診断（基準線・指定なし・v59 との比較）が出る
// ・ページ数を入れて選ぶ → その数ちょうど
// ・ページ数が多すぎる → 「あと N 枚足りません」
// ・見直し画面で「この数で切り出し直す」→ 動画を頭から見直さず、その数に
// ・切り出し直しを「やめる」→ 前のページのまま
'use strict';
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var assert = require('assert');

var SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'textbook.js'), 'utf8');
var pass = 0;
var TESTS = [];
function ok(name, fn) { TESTS.push([name, fn]); }

// ---- 偽の動画：PAGES 枚のページを、FLIPS の時刻に 0.4秒かけてめくる。手持ちの揺れとして毎コマ少しずつ明るさが揺れる
var DUR = 24, FLIPS = [3, 6.5, 9, 12.5, 15, 18, 21];   // 8ページ
function pageAt(t) { var k = 0; FLIPS.forEach(function (f) { if (t >= f + 0.4) k++; }); return k; }
function flipping(t) { return FLIPS.some(function (f) { return t > f && t < f + 0.4; }); }
function pixel(t, x, y, W, H) {
  var k = pageAt(t), u = x / W, v = y / H;
  var bx = Math.floor(u * 12), by = Math.floor(v * 20), h = ((k + 1) * 73856093 ^ bx * 19349663 ^ by * 83492791) >>> 0;
  var base = 40 + (h % 180);   // ページごとに違う模様（くり返しのない升目。ずれの推定が迷わない）
  if (flipping(t)) base = (base + 128 + Math.round(60 * Math.sin((t * 37 + u * 9 + v * 5)))) / 2;   // めくっている途中
  var wob = Math.round(6 * Math.sin(t * 13.7 + u * 2) + 4 * Math.sin(t * 29.3 + v * 3));          // 手持ちの揺れ
  return Math.max(0, Math.min(255, base + wob));
}

function makeEnv() {
  var els = {}, listeners = {}, seeks = { n: 0 };
  function classList() {
    var set = {};
    return { add: function (c) { set[c] = 1; }, remove: function (c) { delete set[c]; }, contains: function (c) { return !!set[c]; },
      toggle: function (c, on) { if (on === undefined) on = !set[c]; if (on) set[c] = 1; else delete set[c]; return on; } };
  }
  function ctx2d(cv) {
    var noop = function () {};
    return { setTransform: noop, clearRect: noop, beginPath: noop, moveTo: noop, lineTo: noop, stroke: noop, fillText: noop, save: noop, restore: noop,
      setLineDash: noop, fillRect: noop, arc: noop, fill: noop, translate: noop, rotate: noop,
      drawImage: function (src) { cv._t = src && src._isVideo ? src.currentTime : 0; },
      getImageData: function (x0, y0, W, H) {
        var d = new Uint8ClampedArray(W * H * 4);
        for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) { var g = pixel(cv._t, x, y, W, H), i = (y * W + x) * 4; d[i] = d[i + 1] = d[i + 2] = g; d[i + 3] = 255; }
        return { data: d };
      } };
  }
  function elem(id) {
    var el = { id: id, classList: classList(), style: {}, textContent: '', value: '', innerHTML: '', disabled: false, dataset: {}, open: false, files: [],
      width: 0, height: 0, clientWidth: 340, clientHeight: 180,
      addEventListener: function () {}, removeEventListener: function () {}, focus: function () {}, select: function () {},
      querySelectorAll: function () { return []; } };
    el.getContext = function () { return el._ctx || (el._ctx = ctx2d(el)); };
    el.toDataURL = function () { return 'data:image/jpeg;base64,AAAA' + el._t; };
    return el;
  }
  // 偽の video
  var v = elem('tbVideo'), vl = {};
  v._isVideo = true; v.duration = DUR; v.videoWidth = 1080; v.videoHeight = 1920; v.readyState = 4; v.networkState = 1; v.error = null; v._ct = 0;
  Object.defineProperty(v, 'currentTime', { get: function () { return v._ct; }, set: function (t) { v._ct = t; seeks.n++; setTimeout(function () { fire('seeked'); }, 0); } });
  function fire(name) { (vl[name] || []).slice().forEach(function (f) { f(); }); }
  v.addEventListener = function (n, f) { (vl[n] = vl[n] || []).push(f); };
  v.removeEventListener = function (n, f) { vl[n] = (vl[n] || []).filter(function (g) { return g !== f; }); };
  v.setAttribute = v.removeAttribute = v.pause = v.load = function () {};
  v.play = function () { setTimeout(function () { fire('playing'); }, 0); return Promise.resolve(); };
  els.tbVideo = v;
  var document = {
    hidden: false, body: { style: {} }, activeElement: null,
    getElementById: function (id) { return els[id] || (els[id] = elem(id)); },
    createElement: function () { return elem('canvas'); },
    addEventListener: function (n, f) { (listeners[n] = listeners[n] || []).push(f); }
  };
  var apiCalls = [];
  var win = {
    document: document, navigator: { userAgent: 'node-test' }, devicePixelRatio: 1, APP_VERSION: 'v60',
    URL: { createObjectURL: function () { return 'blob:x'; }, revokeObjectURL: function () {} },
    setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise, Uint8Array: Uint8Array, Uint8ClampedArray: Uint8ClampedArray, Float64Array: Float64Array,
    Math: Math, Object: Object, Array: Array, String: String, Number: Number, Error: Error, isFinite: isFinite, parseInt: parseInt, JSON: JSON, Infinity: Infinity,
    confirm: function () { return true; }, matchMedia: function () { return { matches: false }; }, addEventListener: function () {},
    esc: function (s) { return String(s); },
    api: function (name, p) { apiCalls.push(name); return Promise.resolve(name === 'exam_subjects' ? [{ name: '数学' }] : { ok: true, jobs: [] }); }
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(SRC, win, { filename: 'textbook.js' });
  (listeners.DOMContentLoaded || []).forEach(function (f) { f(); });
  return { win: win, $: document.getElementById, seeks: seeks, apiCalls: apiCalls };
}
/** 見直し画面になる（または選ぶ画面に戻る）まで待つ */
function waitReview(env) {
  return new Promise(function (res, rej) {
    var t0 = Date.now();
    (function poll() {
      var $ = env.$;
      if (!$('tbReview').classList.contains('hidden') && $('tbRevHead').textContent) return res();
      if ($('tbMsg').className === 'error') return rej(new Error('エラー: ' + $('tbMsg').textContent + ' / ' + $('tbDiag').textContent));
      if (Date.now() - t0 > 60000) return rej(new Error('時間切れ: ' + $('tbWorkText').textContent));
      setTimeout(poll, 5);
    })();
  });
}
function pick(env, pages) {
  var $ = env.$;
  env.win.Textbook.open();
  $('tbSubject').value = '数学';
  $('tbPages').value = pages == null ? '' : String(pages);
  $('tbRevHead').textContent = '';
  $('tbChooseIn').files = [{ size: 1000, type: 'video/quicktime' }];
  $('tbChooseIn').onchange.call($('tbChooseIn'));
  return waitReview(env);
}
function count(env) { var m = env.$('tbSend').textContent.match(/^(\d+)ページを送る$/); return m ? +m[1] : -1; }

var env;
ok('ページ数なし：自動で8ページ前後・診断に基準線と「指定なし」・v59 と比べる行', function () {
  env = makeEnv();
  return pick(env).then(function () {
    var $ = env.$, n = count(env), txt = $('tbDbgText').value;
    assert.ok(n >= 7 && n <= 10, n + 'ページ ' + $('tbRevHead').textContent + '\n' + txt.split('\n').slice(0, 12).join('\n'));
    assert.ok(/ページ数の指定: なし（自動）/.test(txt));
    assert.ok(/めくりの基準（局所）: 普段の揺れ＝前後2秒の差の中央値/.test(txt));
    assert.ok(/ページ数: v60 \d+ \/ v59 \d+/.test(txt), 'v60/v59 の行');
    assert.ok(/普段の揺れ（前後2秒の差の中央値・整数）:/.test(txt));
    assert.ok(!/v43|v44/.test(txt), '古い比較は出さない');
    assert.ok(/（自動）　v59：/.test($('tbDbgHead').textContent), $('tbDbgHead').textContent);
    assert.ok($('tbShort').classList.contains('hidden'));
    assert.ok(!$('tbRecutRow').classList.contains('hidden'), '切り出し直しの欄が出る');
    assert.ok(env.apiCalls.indexOf('tb_start') < 0, '送っていない');
    if (process.env.SHOW) console.log($('tbDbgHead').textContent + '\n' + txt.split('\n').slice(0, 16).join('\n'));
  });
});
ok('ページ数 8：ちょうど8ページ・見出しに指定', function () {
  env = makeEnv();
  return pick(env, 8).then(function () {
    var $ = env.$;
    assert.strictEqual(count(env), 8);
    assert.ok(/ページ数 8 を指定/.test($('tbRevHead').textContent));
    assert.ok(/ページ数の指定: 8 → 区切り 7 か所を選ぶ／選べた 7/.test($('tbDbgText').value), $('tbDbgText').value.split('\n')[4]);
    assert.ok(/（指定 8）/.test($('tbDbgHead').textContent));
    assert.strictEqual($('tbRePages').value, 8);
  });
});
ok('ページ数が多すぎる（40）：「あと N 枚足りません」', function () {
  env = makeEnv();
  return pick(env, 40).then(function () {
    var $ = env.$, n = count(env), m = $('tbShort').textContent.match(/あと (\d+) 枚足りません/);
    assert.ok(m, $('tbShort').textContent);
    assert.ok(!$('tbShort').classList.contains('hidden'));
    assert.strictEqual(n + +m[1], 40, n + ' + ' + m[1]);
    assert.ok(new RegExp('あと ' + m[1] + ' 枚').test($('tbDbgHead').textContent));
  });
});
ok('見直し画面で切り出し直す：動画を頭から見直さず、指定の数に', function () {
  env = makeEnv();
  return pick(env).then(function () {
    var $ = env.$, before = env.seeks.n;
    $('tbRePages').value = '5'; $('tbRevHead').textContent = '';
    $('tbRecut').onclick();
    return waitReview(env).then(function () {
      assert.strictEqual(count(env), 5);
      assert.ok(env.seeks.n - before <= 8, 'シーク ' + (env.seeks.n - before) + ' 回（写真の分だけ）');
      assert.ok(/ページ数 5 を指定/.test($('tbRevHead').textContent));
      $('tbRePages').value = ''; $('tbRevHead').textContent = '';
      $('tbRecut').onclick();
      return waitReview(env);
    }).then(function () { assert.ok(count(env) >= 7, '空に戻すと自動'); });
  });
});
ok('切り出し直しを「やめる」：前のページのまま', function () {
  env = makeEnv();
  return pick(env, 8).then(function () {
    var $ = env.$;
    $('tbRePages').value = '3';
    $('tbRecut').onclick();
    $('tbCancel').onclick();
    assert.ok(!$('tbReview').classList.contains('hidden'));
    assert.strictEqual(count(env), 8);
    assert.ok(/前のページのまま/.test($('tbMsg').textContent));
    return new Promise(function (r) { setTimeout(r, 200); }).then(function () { assert.strictEqual(count(env), 8, '後から書き換わらない'); });
  });
});
TESTS.reduce(function (p, t) {
  return p.then(function () { return t[1](); }).then(function () { pass++; console.log('  ok  ' + t[0]); });
}, Promise.resolve()).then(function () { console.log(pass + ' 件 ok'); }, function (e) { console.error(e); process.exit(1); });
