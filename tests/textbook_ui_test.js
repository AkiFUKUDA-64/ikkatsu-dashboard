// 教科書読み取りの画面（js/textbook.js の後半）を、偽の DOM・偽の動画で通しで動かす：node tests/textbook_ui_test.js
// 本物の動画・API・Drive は使わない（api() は偽物で、送信はしない）。
// ・ページ数を入れずに選ぶ → 自動でページを切り出し、見直し画面・診断（基準線・指定なし・v59 との比較）が出る
// ・ページ数を入れて選ぶ → その数ちょうど
// ・ページ数が多すぎる → 「あと N 枚足りません」
// ・見直し画面で「この数で切り出し直す」→ 動画を頭から見直さず、その数に
// ・切り出し直しを「やめる」→ 前のページのまま
// ・最近の読み取り：写真の控えが無ければ tb_thumb・「診断を見る」（tb_diag）・送るとき診断を tb_start に渡す
// ・動画主経路（v67）：tb_video_ingest でまとめて（大きい場合はチャンクで）送る。tb_start / tb_page / tb_finish は呼ばない
// ・見直し画面の除外件数表示（#tbFilterInfo）・欠けページの「このページだけ再撮影（p.XX）」ボタン表示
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

// 偽の Image：src を入れると少しあとで読めたことにする
function FakeImage() { var self = this; this.naturalWidth = 1600; this.naturalHeight = 1200;
  Object.defineProperty(this, 'src', { set: function () { setTimeout(function () { if (self.onload) self.onload(); }, 0); } }); }
function makeEnv(opt) {
  opt = opt || {};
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
    var _val = '', _files = [];
    var el = { id: id, classList: classList(), style: {}, textContent: '', innerHTML: '', disabled: false, dataset: {}, open: false,
      width: 0, height: 0, clientWidth: 340, clientHeight: 180,
      click: function () { el._clicked = (el._clicked || 0) + 1; },
      addEventListener: function () {}, removeEventListener: function () {}, focus: function () {}, select: function () {},
      querySelectorAll: function () { return []; } };
    // 実ブラウザの <input type="file"> と同じく、files は live で value='' 代入時に中身が破壊的に空になる
    Object.defineProperty(el, 'files', {
      get: function () { return _files; },
      set: function (arr) { _files = Array.isArray(arr) ? arr : Array.prototype.slice.call(arr || []); }
    });
    Object.defineProperty(el, 'value', {
      get: function () { return _val; },
      set: function (v) { _val = v; if (v === '') _files.length = 0; }
    });
    el.getContext = function () { return el._ctx || (el._ctx = ctx2d(el)); };
    el.toDataURL = function () { return 'data:image/jpeg;base64,' + (opt.padData ? 'A'.repeat(opt.padData) : 'AAAA') + el._t; };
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
  var apiCalls = [], apiLog = [];
  var win = {
    document: document, navigator: { userAgent: 'node-test' }, devicePixelRatio: 1, APP_VERSION: 'v62',
    URL: { createObjectURL: function () { return 'blob:x'; }, revokeObjectURL: function () {} },
    setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise, Uint8Array: Uint8Array, Uint8ClampedArray: Uint8ClampedArray, Float64Array: Float64Array,
    Math: Math, Object: Object, Array: Array, String: String, Number: Number, Error: Error, isFinite: isFinite, parseInt: parseInt, JSON: JSON, Infinity: Infinity,
    confirm: function () { return true; }, matchMedia: function () { return { matches: false }; }, addEventListener: function () {},
    esc: function (s) { return String(s); },
    api: function (name, p) {
      apiCalls.push(name); apiLog.push([name, p]);
      var r = opt.api && opt.api(name, p);
      if (r !== undefined) return Promise.resolve(r);
      return Promise.resolve(name === 'exam_subjects' ? [{ name: '数学' }] : { ok: true, jobs: [] });
    },
    Image: FakeImage
  };
  if (opt.indexedDB) win.indexedDB = opt.indexedDB;
  win.window = win;
  vm.createContext(win);
  vm.runInContext(SRC, win, { filename: 'textbook.js' });
  (listeners.DOMContentLoaded || []).forEach(function (f) { f(); });
  return { win: win, $: document.getElementById, seeks: seeks, apiCalls: apiCalls, apiLog: apiLog, listeners: listeners };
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
    assert.ok(/ページ数: v6\d \d+ \/ v59 \d+/.test(txt), '今の版/v59 の行');
    assert.ok(/普段の揺れ（前後2秒の差の中央値・整数）:/.test(txt));
    assert.ok(!/v43|v44/.test(txt), '古い比較は出さない');
    assert.ok(/（自動）　v59：/.test($('tbDbgHead').textContent), $('tbDbgHead').textContent);
    assert.ok($('tbShort').classList.contains('hidden'));
    assert.ok(!$('tbRecutRow').classList.contains('hidden'), '切り出し直しの欄が出る');
    assert.ok(env.apiCalls.indexOf('tb_video_ingest') < 0 && env.apiCalls.indexOf('tb_start') < 0, '送っていない');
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
// ---- 最近の読み取り（偽の tb_list）
function failJob(id, detail) {
  return { id: id, subject: '数学', stage: '書き起こし済み', createdAt: '2026-12-15T10:00:00+09:00', expected: 40, received: 40,
    ok: 40 - detail.length, failed: detail.length, error: '', failedPages: detail.map(function (f) { return f.n; }), failedDetail: detail, missing: [], dups: [] };
}
/** 「最近の読み取り」の箱：innerHTML から写真の枠を拾えるようにする（偽の DOM は HTML を解かないので） */
function jobsBox(env) {
  var box = env.$('tbViewJobs');
  box.querySelectorAll = function (sel) {
    if (sel !== '.tb-fail-img') return [];
    var out = [], re = /<div class="tb-fail-img" data-job="([^"]*)" data-n="(\d+)"><\/div>/g, m;
    while ((m = re.exec(box.innerHTML))) out.push({ dataset: { job: m[1], n: m[2] }, innerHTML: '', textContent: '', title: '', classList: { add: function (c) { this[c] = true; } } });
    box._imgs = out;
    return out;
  };
  return box;
}
function tick(ms) { return new Promise(function (r) { setTimeout(r, ms || 30); }); }
function loadList(env) { env.win.Textbook.open(); return tick(); }

ok('最近の読み取り：失敗は「14枚目」と出し、p14 とは言わない（見出しの行も）', function () {
  var list = { jobs: [failJob('J1', [{ n: 14, error: '止まりました' }, { n: 32, error: '' }])], checkedAt: '10:30' };
  env = makeEnv({ api: function (n) { if (n === 'tb_list') return list; } });
  var box = jobsBox(env);
  return loadList(env).then(function () {
    var h = box.innerHTML;
    assert.ok(/失敗 2（14枚目・32枚目）/.test(h), h);
    assert.ok(/<b>14枚目<\/b> の写真を書き起こせませんでした/.test(h));
    assert.ok(/<b>32枚目<\/b>/.test(h));
    assert.ok(!/\bp14\b|\bp32\b|>p\d/.test(h), 'p14 のような言い方が残っている');
    assert.ok(/切り出した順番です（教科書のページ番号ではありません）/.test(h));
    assert.strictEqual((h.match(/data-act="retry"/g) || []).length, 2);
    assert.strictEqual((h.match(/data-act="retake"/g) || []).length, 2);
    // この端末に控えが無い → 「写真なし」
    assert.strictEqual(box._imgs.length, 2);
    box._imgs.forEach(function (im) { assert.strictEqual(im.textContent, '写真なし'); assert.ok(im.classList.none); });
  });
});
ok('ページ番号が分かっている写真は「14枚目（p.148）」と併記', function () {
  var list = { jobs: [failJob('J1', [{ n: 14, pageNumber: '148' }, { n: 15 }])], checkedAt: '10:30' };
  env = makeEnv({ api: function (n) { if (n === 'tb_list') return list; } });
  var box = jobsBox(env);
  return loadList(env).then(function () {
    assert.ok(/失敗 2（14枚目（p\.148）・15枚目）/.test(box.innerHTML), box.innerHTML);
    assert.ok(/<b>14枚目（p\.148）<\/b>/.test(box.innerHTML));
  });
});
ok('送った写真の控えが、書き起こせなかった写真の枠に出る（tb_video_ingest 一括送信・tb_page は呼ばない）', function () {
  var list = { jobs: [], checkedAt: '10:30' };
  env = makeEnv({ api: function (n, p) {
    if (n === 'tb_list') return list;
    if (n === 'tb_video_ingest') return { ok: true, jobId: 'JOB7', stage: '書き起こし中', received: p.frames.length, expected: p.totalFrames, source: 'video' };
  } });
  var box = jobsBox(env);
  return pick(env, 8).then(function () {
    env.$('tbSend').onclick();
    return tick(200);
  }).then(function () {
    var ing = env.apiLog.filter(function (x) { return x[0] === 'tb_video_ingest'; });
    assert.strictEqual(ing.length, 1, '8枚は1回でまとめて送る');
    assert.strictEqual(ing[0][1].frames.length, 8);
    assert.strictEqual(ing[0][1].final, true);
    assert.strictEqual(ing[0][1].video.width, 1080);
    assert.strictEqual(ing[0][1].video.height, 1920);
    assert.ok(!env.apiCalls.some(function (x) { return x === 'tb_start' || x === 'tb_page' || x === 'tb_finish'; }), 'ページ単位APIは呼ばない');
    list.jobs = [failJob('JOB7', [{ n: 3 }, { n: 99 }])];
    env.win.Textbook.open();
    return tick();
  }).then(function () {
    var im3 = box._imgs[0], im99 = box._imgs[1];
    assert.ok(/^<img src="data:image\/jpeg;base64,[^"]*" alt="3枚目の写真">$/.test(im3.innerHTML), im3.innerHTML);
    assert.strictEqual(im99.textContent, '写真なし', '送っていない番号は写真なし');
  });
});
ok('「もう一度読ませる」「撮り直す」：前と同じ API・同じ番号（撮り直した写真が控えになる）', function () {
  var list = { jobs: [failJob('J1', [{ n: 14 }])], checkedAt: '10:30' };
  env = makeEnv({ api: function (n, p) {
    if (n === 'tb_list') return list;
    if (n === 'tb_retry' || n === 'tb_retake') return { ok: true, n: p.n };
  } });
  var box = jobsBox(env), clicked = 0;
  env.$('tbRetakeIn').click = function () { clicked++; };
  function click(act) {
    var msgEl = { className: '', textContent: '' }, btn = { dataset: { act: act }, disabled: false };
    var row = { dataset: { job: 'J1', n: '14' }, querySelector: function () { return msgEl; }, querySelectorAll: function () { return [btn]; } };
    btn.closest = function (sel) { return sel === '.tb-fail' ? row : sel === '.tb-fail button' ? btn : null; };
    env.listeners.click.forEach(function (f) { f({ target: btn }); });
    return msgEl;
  }
  return loadList(env).then(function () {
    var m = click('retry');
    return tick().then(function () {
      var call = env.apiLog.filter(function (x) { return x[0] === 'tb_retry'; });
      assert.strictEqual(JSON.stringify(call.map(function (x) { return x[1]; })), JSON.stringify([{ jobId: 'J1', n: 14 }]));
      assert.ok(/もう一度読ませます/.test(m.textContent), m.textContent);
      click('retake');
      assert.strictEqual(clicked, 1, '写真を選ぶ欄を開く');
      env.$('tbRetakeIn').files = [{ size: 10, type: 'image/jpeg' }];
      env.$('tbRetakeIn').onchange.call(env.$('tbRetakeIn'));
      return tick(100);
    }).then(function () {
      var call = env.apiLog.filter(function (x) { return x[0] === 'tb_retake'; });
      assert.strictEqual(call.length, 1);
      assert.strictEqual(call[0][1].jobId, 'J1'); assert.strictEqual(call[0][1].n, 14); assert.ok(!('pageNumber' in call[0][1]));
      env.win.Textbook.open();
      return tick();
    }).then(function () {
      assert.ok(/alt="14枚目の写真"/.test(box._imgs[0].innerHTML), '撮り直した写真が控えになる');
    });
  });
});
ok('この端末に控えが無い写真は API（tb_thumb）から取り、控えに入れる（2回目は API を呼ばない）。取れなければ「写真なし」', function () {
  var list = { jobs: [failJob('OLDJOB', [{ n: 14 }, { n: 32 }])], checkedAt: '10:30' };
  env = makeEnv({ api: function (n, p) {
    if (n === 'tb_list') return list;
    if (n === 'tb_thumb') return p.n === 14 ? { ok: true, image: 'data:image/png;base64,UE5H', thumb: true } : { ok: true, image: null };
  } });
  var box = jobsBox(env);
  return loadList(env).then(function () {
    assert.ok(/^<img src="data:image\/jpeg;base64,[^"]*" alt="14枚目の写真">$/.test(box._imgs[0].innerHTML), box._imgs[0].innerHTML);
    assert.strictEqual(box._imgs[1].textContent, '写真なし');
    var asked = env.apiLog.filter(function (x) { return x[0] === 'tb_thumb'; }).map(function (x) { return x[1].jobId + '|' + x[1].n; });
    assert.strictEqual(asked.sort().join(','), 'OLDJOB|14,OLDJOB|32');
    env.win.Textbook.open();
    return tick();
  }).then(function () {
    var asked = env.apiLog.filter(function (x) { return x[0] === 'tb_thumb'; }).map(function (x) { return x[1].n; });
    assert.strictEqual(asked.join(','), '14,32,32', '14枚目は控えから（もう聞かない）');
    assert.ok(/alt="14枚目の写真"/.test(box._imgs[0].innerHTML));
  });
});
ok('tb_thumb が無い古い API・通信の失敗でも「写真なし」で止まらない', function () {
  var list = { jobs: [failJob('J1', [{ n: 3 }])], checkedAt: '' };
  env = makeEnv({ api: function (n) {
    if (n === 'tb_list') return list;
    if (n === 'tb_thumb') return { ok: false, error: '知らない action' };
  } });
  var box = jobsBox(env);
  return loadList(env).then(function () { assert.strictEqual(box._imgs[0].textContent, '写真なし'); });
});
ok('送るとき、診断の文字・動画メタを tb_video_ingest に渡す（ページ単位APIは使わない）', function () {
  env = makeEnv({ api: function (n, p) {
    if (n === 'tb_video_ingest') return { ok: true, jobId: 'JD', stage: '書き起こし中', received: p.frames.length, expected: p.totalFrames };
  } });
  return pick(env, 8).then(function () {
    var $ = env.$, dbg = $('tbDbgText').value;
    assert.ok(dbg.length > 100);
    assert.ok(/除外: めくり途中 \d+・ブレ \d+・重複 \d+・平ら \d+/.test(dbg), '診断に除外行');
    $('tbStartPage').value = '10'; $('tbEndPage').value = '17';
    // pageRange は analyze 時点で読まれるので再指定して送る
    return pick(env, 8);
  }).then(function () {
    var $ = env.$, dbg = $('tbDbgText').value;
    $('tbSend').onclick();
    return tick(200).then(function () {
      var ing = env.apiLog.filter(function (x) { return x[0] === 'tb_video_ingest'; });
      assert.strictEqual(ing.length, 1);
      var p = ing[0][1], d = p.diag;
      assert.strictEqual(p.totalFrames, 8); assert.strictEqual(p.subject, '数学');
      assert.deepStrictEqual(JSON.parse(JSON.stringify(p.pageRange)), { start: 10, end: 17 });
      assert.ok(p.video && p.video.rejected && typeof p.video.sampledFrames === 'number');
      assert.ok(typeof d === 'string' && d.indexOf(dbg) >= 0, '画面の数値そのものが入っている');
      assert.ok(/^ページ数 v6\d：8（指定 8）/.test(d), d.split('\n')[0]);
      assert.ok(/ページ数の指定: 8 → 区切り 7 か所を選ぶ／選べた 7/.test(d));
      assert.ok(/\n区切り 7/.test(d));
      assert.ok(/送ったページ: 8枚（1枚目から順に [\d. ]+ 秒）/.test(d));
      assert.ok(/見直しで外したページ: なし/.test(d));
      assert.ok(!env.apiCalls.some(function (x) { return x === 'tb_start' || x === 'tb_page' || x === 'tb_finish'; }));
    });
  });
});
ok('外したページも診断に書く（送るのは残したページだけ）', function () {
  env = makeEnv({ api: function (n, p) {
    if (n === 'tb_video_ingest') return { ok: true, jobId: 'JE', stage: '書き起こし中', received: p.frames.length, expected: p.totalFrames };
  } });
  var btns = [];
  env.$('tbGrid').querySelectorAll = function () { btns = [0, 1, 2, 3, 4, 5, 6, 7].map(function (i) { return { dataset: { i: String(i) } }; }); return btns; };
  return pick(env, 8).then(function () {
    btns[1].onclick();   // 2枚目を外す
    assert.strictEqual(count(env), 7);
    env.$('tbSend').onclick();
    return tick(200);
  }).then(function () {
    var p = env.apiLog.filter(function (x) { return x[0] === 'tb_video_ingest'; })[0][1], d = p.diag;
    assert.strictEqual(p.totalFrames, 7);
    assert.strictEqual(p.frames.length, 7);
    assert.ok(/送ったページ: 7枚/.test(d), d.slice(-300));
    assert.ok(/見直しで外したページ: 2（[\d.]+秒）/.test(d), d.slice(-300));
  });
});
ok('「診断を見る」：記録があれば文字とコピー、無ければ「診断の記録はありません」。もう一度押すと閉じる', function () {
  var list = { jobs: [failJob('JA', []), failJob('JB', [])], checkedAt: '' };
  env = makeEnv({ api: function (n, p) {
    if (n === 'tb_list') return list;
    if (n === 'tb_diag') return { ok: true, text: p.jobId === 'JA' ? '教科書読み取りの診断 v61\nページ数の指定: 30' : null };
  } });
  var box = jobsBox(env);
  function fakeRec(job) {
    var ta = { value: '', focus: function () {}, select: function () {} }, copyBtn = { dataset: { act: 'diagcopy' }, textContent: '数値をコピー' };
    var body = { className: 'tb-diagrec-body hidden', textContent: '', innerHTML: '', classList: { contains: function (c) { return body.className.split(' ').indexOf(c) >= 0; }, add: function (c) { body.className += ' ' + c; }, remove: function (c) { body.className = body.className.split(' ').filter(function (x) { return x !== c; }).join(' '); } },
      querySelector: function () { return ta; } };
    var wrap = { dataset: { job: job }, querySelector: function (s) { return s === 'textarea' ? ta : body; } };
    var btn = { dataset: { act: 'diag' }, textContent: '診断を見る', disabled: false, closest: function (s) { return s === '.tb-diagrec button' ? btn : s === '.tb-diagrec' ? wrap : null; } };
    copyBtn.closest = function (s) { return s === '.tb-diagrec button' ? copyBtn : s === '.tb-diagrec' ? wrap : null; };
    return { btn: btn, body: body, ta: ta, copyBtn: copyBtn };
  }
  function click(target) { env.listeners.click.forEach(function (f) { f({ target: target }); }); }
  var a = fakeRec('JA'), b = fakeRec('JB'), copied = [];
  env.win.navigator.clipboard = { writeText: function (t) { copied.push(t); return Promise.resolve(); } };
  return loadList(env).then(function () {
    assert.strictEqual((box.innerHTML.match(/data-act="diag">診断を見る</g) || []).length, 2, '各ジョブに「診断を見る」');
    click(a.btn); click(b.btn);
    assert.strictEqual(a.body.textContent, '読んでいます…');
    return tick();
  }).then(function () {
    assert.strictEqual(a.ta.value, '教科書読み取りの診断 v61\nページ数の指定: 30');
    assert.ok(/data-act="diagcopy"/.test(a.body.innerHTML));
    assert.strictEqual(b.body.textContent, '診断の記録はありません');
    click(a.copyBtn);
    return tick();
  }).then(function () {
    assert.strictEqual(copied[0], '教科書読み取りの診断 v61\nページ数の指定: 30');
    assert.strictEqual(a.copyBtn.textContent, 'コピーしました');
    click(a.btn);
    assert.ok(a.body.classList.contains('hidden'), 'もう一度押すと閉じる');
    assert.strictEqual(a.btn.textContent, '診断を見る');
    var asked = env.apiLog.filter(function (x) { return x[0] === 'tb_diag'; }).map(function (x) { return x[1].jobId; });
    assert.strictEqual(asked.join(','), 'JA,JB');
    assert.ok(!env.apiLog.some(function (x) { return x[0] === 'tb_retry' || x[0] === 'tb_retake'; }), '直すボタンは押されていない');
  });
});
// ---- v65：直近3件だけ・中止・取り消し
function jobAt(id, stage, at, extra) {
  var j = failJob(id, []); j.stage = stage; j.createdAt = at;
  j.canCancel = stage === '送信中' || stage === '書き起こし中'; j.canRevoke = stage === '書き起こし済み';
  return Object.assign(j, extra || {});
}
/** .tb-jobact のボタンを押す（偽の DOM は HTML を解かないので、行と文の欄を作って渡す） */
function clickAct(env, jobId, act) {
  var msgEl = { className: '', textContent: '' }, btn = { dataset: { act: act }, disabled: false };
  var box = { dataset: { job: jobId }, querySelector: function () { return msgEl; }, querySelectorAll: function () { return [btn]; } };
  btn.closest = function (sel) { return sel === '.tb-jobact button' ? btn : sel === '.tb-jobact' ? box : null; };
  env.listeners.click.forEach(function (f) { f({ target: btn }); });
  return { msg: msgEl, btn: btn };
}
ok('最近の読み取り：新しい順に3件だけ（4件目からは出さない。API には頼まない）', function () {
  var list = { jobs: [jobAt('J2', '書き起こし済み', '2026-12-12T10:00:00+09:00'), jobAt('J5', '書き起こし済み', '2026-12-19T10:00:00+09:00'),
    jobAt('J1', '失敗', '2026-12-11T10:00:00+09:00'), jobAt('J4', '送信中', '2026-12-18T10:00:00+09:00'), jobAt('J3', '書き起こし済み', '2026-12-13T10:00:00+09:00')], checkedAt: '10:30' };
  env = makeEnv({ api: function (n) { if (n === 'tb_list') return list; } });
  var box = jobsBox(env);
  return loadList(env).then(function () {
    var ids = (box.innerHTML.match(/class="tb-diagrec" data-job="([^"]+)"/g) || []).map(function (x) { return x.match(/"(J\d)"/)[1]; });
    assert.deepStrictEqual(ids, ['J5', 'J4', 'J3']);
    assert.ok(/新しい3件/.test(box.innerHTML));
    assert.ok(!env.apiLog.some(function (x) { return /cancel|revoke|delete/.test(x[0]); }), '消すような API は呼ばない');
  });
});
ok('中止：送信中・書き起こし中にボタン。確かめで「いいえ」なら送らない、「はい」で tb_cancel', function () {
  var list = { jobs: [jobAt('J4', '送信中', '2026-12-18T10:00:00+09:00', { received: 3, expected: 8 }), jobAt('J3', '書き起こし中', '2026-12-17T10:00:00+09:00')], checkedAt: '10:30' };
  env = makeEnv({ api: function (n) { if (n === 'tb_list') return list; if (n === 'tb_cancel') return { ok: true, stage: '中止' }; } });
  var box = jobsBox(env), asked = [];
  return loadList(env).then(function () {
    assert.strictEqual((box.innerHTML.match(/data-act="cancel">読み取りを中止</g) || []).length, 2);
    assert.ok(!/data-act="revoke"/.test(box.innerHTML));
    env.win.confirm = function (q) { asked.push(q); return false; };
    clickAct(env, 'J4', 'cancel');
    return tick();
  }).then(function () {
    assert.strictEqual(asked.length, 1); assert.ok(/数学 12\/18 10:00」の読み取りを中止しますか/.test(asked[0]) && /まとめには入れません/.test(asked[0]), asked[0]);
    assert.ok(!env.apiLog.some(function (x) { return x[0] === 'tb_cancel'; }), '「いいえ」なら送らない');
    env.win.confirm = function (q) { asked.push(q); return true; };
    var c = clickAct(env, 'J3', 'cancel');
    return tick().then(function () { return c; });
  }).then(function (c) {
    var call = env.apiLog.filter(function (x) { return x[0] === 'tb_cancel'; });
    assert.strictEqual(JSON.stringify(call.map(function (x) { return x[1]; })), JSON.stringify([{ jobId: 'J3' }]));
    assert.strictEqual(asked.length, 2, '確かめは1回だけ');
    assert.ok(/中止しました/.test(c.msg.textContent), c.msg.textContent);
  });
});
ok('書き起こし直し（もう一度読ませた）の中止は「書き起こし直しを中止」・まとめは今のまま、と確かめる', function () {
  var list = { jobs: [jobAt('J3', '書き起こし中', '2026-12-17T10:00:00+09:00', { redo: true })], checkedAt: '10:30' };
  env = makeEnv({ api: function (n) { if (n === 'tb_list') return list; if (n === 'tb_cancel') return { ok: true, stage: '書き起こし済み', redoCanceled: true }; } });
  var box = jobsBox(env), asked = [];
  return loadList(env).then(function () {
    assert.ok(/data-act="cancel">書き起こし直しを中止</.test(box.innerHTML));
    env.win.confirm = function (q) { asked.push(q); return true; };
    var c = clickAct(env, 'J3', 'cancel');
    return tick().then(function () {
      assert.ok(/書き起こし直しを中止しますか/.test(asked[0]) && /今のまま/.test(asked[0]), asked[0]);
      assert.ok(/書き起こし直しを中止しました/.test(c.msg.textContent));
    });
  });
});
ok('取り消し：書き起こし済みにボタン。確かめ（ページ数・取り消し前_ のコピー・戻すボタンは無い）→ tb_revoke', function () {
  var list = { jobs: [jobAt('J5', '書き起こし済み', '2026-12-19T10:00:00+09:00', { ok: 12 })], checkedAt: '10:30' };
  env = makeEnv({ api: function (n) { if (n === 'tb_list') return list; if (n === 'tb_revoke') return { ok: true, stage: '取り消し済み', removed: ['22', '23', '番号なし'], restored: [{ page: '22', job: 'J1' }], backup: ['x.json'] }; } });
  var box = jobsBox(env), asked = [];
  return loadList(env).then(function () {
    assert.ok(/data-act="revoke">この読み取りを取り消す</.test(box.innerHTML));
    assert.ok(!/data-act="cancel"/.test(box.innerHTML));
    env.win.confirm = function (q) { asked.push(q); return false; };
    clickAct(env, 'J5', 'revoke');
    return tick();
  }).then(function () {
    assert.ok(!env.apiLog.some(function (x) { return x[0] === 'tb_revoke'; }));
    var q = asked[0];
    assert.ok(/取り消しますか/.test(q) && /12ページ/.test(q) && /教科書読み取り_数学 のまとめから外します/.test(q) && /前の読み取り/.test(q) && /取り消し前_数学_日時/.test(q) && /戻すボタンはありません/.test(q), q);
    env.win.confirm = function () { return true; };
    var c = clickAct(env, 'J5', 'revoke');
    return tick().then(function () { return c; });
  }).then(function (c) {
    var call = env.apiLog.filter(function (x) { return x[0] === 'tb_revoke'; });
    assert.strictEqual(JSON.stringify(call.map(function (x) { return x[1]; })), JSON.stringify([{ jobId: 'J5' }]));
    assert.ok(/まとめから 3ページ外し、1ページを前の読み取りの内容に戻しました/.test(c.msg.textContent), c.msg.textContent);
  });
});
ok('中止・取り消し済みの読み取り：結果を出し、直すボタン・中止・取り消しのボタンは出さない', function () {
  var list = { jobs: [
    jobAt('J5', '取り消し済み', '2026-12-19T10:00:00+09:00', { failed: 1, failedPages: [2], failedDetail: [{ n: 2, error: 'x' }], missing: ['30'], revokedAt: '2026-12-20T09:05:00+09:00', revoke: { removed: ['22', '番号なし'], restored: [{ page: '22', job: 'J1' }] } }),
    jobAt('J4', '中止', '2026-12-18T10:00:00+09:00', { canceledAt: '2026-12-18T10:03:00+09:00' })], checkedAt: '10:30' };
  env = makeEnv({ api: function (n) { if (n === 'tb_list') return list; } });
  var box = jobsBox(env);
  return loadList(env).then(function () {
    var h = box.innerHTML;
    assert.ok(/12\/20 09:05 に取り消しました。まとめから外したページ：p\.22・番号なし。p\.22 は前の読み取りの内容に戻しました/.test(h), h);
    assert.ok(/12\/18 10:03 に中止しました。まとめには入れていません/.test(h), h);
    assert.ok(!/data-act="(retry|retake|cancel|revoke)"/.test(h), h);
    assert.ok(/badge off">取り消し済み/.test(h) && /badge off">中止/.test(h));
  });
});
ok('送っている途中に中止された（2チャンク目の tb_video_ingest が canceled）：残りは送らない', function () {
  var sentN = 0;
  env = makeEnv({ padData: 1200000, api: function (n, p) {
    if (n === 'tb_list') return { jobs: [], checkedAt: '' };
    if (n === 'tb_video_ingest') {
      sentN++;
      return sentN >= 2 ? { ok: false, canceled: true, error: 'この読み取りは中止されました' } : { ok: true, jobId: 'JOBC', stage: '送信中', received: p.frames.length, expected: p.totalFrames };
    }
  } });
  return pick(env, 8).then(function () { env.$('tbSend').onclick(); return tick(250); }).then(function () {
    assert.strictEqual(sentN, 2, '1チャンク目→2チャンク目で中止→再送しない');
    assert.ok(!env.apiCalls.some(function (x) { return x === 'tb_finish' || x === 'tb_page'; }));
    assert.ok(/中止されました/.test(env.$('tbMsg').textContent), env.$('tbMsg').textContent);
    assert.ok(!env.$('tbPick').classList.contains('hidden'), '選ぶ画面に戻る');
  });
});
ok('欠けページ・動画メタ・番号なしコマの表示：「このページだけ再撮影（p.XX）」ボタン', function () {
  var j = jobAt('JV', '書き起こし済み', '2026-12-24T10:00:00+09:00', {
    source: 'video', pageRange: '10-14',
    video: { durationSec: 18, width: 1080, height: 1920, rejected: { midFlip: 2, blur: 1, duplicate: 3, flat: 0 } },
    missing: ['12'], unnumbered: [5]
  });
  var list = { jobs: [j], checkedAt: '10:30' };
  env = makeEnv({ api: function (n) { if (n === 'tb_list') return list; } });
  var box = jobsBox(env);
  return loadList(env).then(function () {
    var h = box.innerHTML;
    assert.ok(/動画・p\.10〜p\.14・除外 めくり途中2・ブレ1・重複3/.test(h), h);
    assert.ok(/<b>p\.12<\/b> が欠けています/.test(h), h);
    assert.ok(/このページだけ再撮影（p\.12）/.test(h), h);
    assert.ok(/ページ番号が読めなかったコマ：5枚目/.test(h), h);
  });
});
// ---- v68：tb_subject_status 欠けチップ表示・tb_patch_pages 複数チャンク差し込み・reconcile 表示
ok('教科選択で tb_subject_status を呼び、全欠けページのチップを表示する', function () {
  var st = { ok: true, subject: '数学', exists: true, totalEntries: 145, numberedCount: 145, unnumberedCount: 0, unreadableCount: 440,
             pageRange: '1-166', missing: ['7', '8', '10', '160'], updatedAt: '2026-12-25T10:00:00+09:00' };
  env = makeEnv({ api: function (n) { if (n === 'tb_subject_status') return st; if (n === 'tb_list') return { jobs: [], checkedAt: '10:00' }; } });
  return loadList(env).then(function () {
    env.$('tbSubject').value = '数学';
    env.$('tbSubject').onchange();
    return tick(50);
  }).then(function () {
    assert.ok(env.apiCalls.indexOf('tb_subject_status') >= 0);
    assert.ok(/欠け 4ページ/.test(env.$('tbPatchSummary').textContent), env.$('tbPatchSummary').textContent);
    assert.ok(/\[読めない\] 440箇所/.test(env.$('tbPatchSummary').textContent), env.$('tbPatchSummary').textContent);
    var ch = env.$('tbPatchMissing').innerHTML;
    assert.ok(/data-pn="7">p\.7</.test(ch) && /data-pn="160">p\.160</.test(ch), ch);
  });
});
ok('tb_patch_pages：複数写真を一括追加すると未キュー欠け番号を自動割当し、チャンク送信できる', function () {
  var st = { ok: true, subject: '数学', exists: true, totalEntries: 10, numberedCount: 10, unnumberedCount: 0, unreadableCount: 0,
             pageRange: '1-13', missing: ['4', '5', '6'], updatedAt: '' };
  var chunkSeq = 0;
  env = makeEnv({ padData: 1200000, api: function (n, p) {
    if (n === 'tb_subject_status') return st;
    if (n === 'tb_list') return { jobs: [], checkedAt: '10:00' };
    if (n === 'tb_patch_pages') {
      chunkSeq++;
      return { ok: true, jobId: 'JPATCH', stage: p.final ? '書き起こし中' : '送信中', received: p.pages.length, expected: p.totalFrames, source: 'photo_patch' };
    }
  } });
  // FakeImage が canvas.toDataURL を返すため、padData が反映される
  return loadList(env).then(function () {
    env.$('tbSubject').value = '数学';
    env.$('tbSubject').onchange();
    return tick(50);
  }).then(function () {
    var inp = env.$('tbPatchMultiIn');
    inp.files = [{ size: 100, type: 'image/jpeg' }, { size: 100, type: 'image/jpeg' }, { size: 100, type: 'image/jpeg' }];
    inp.onchange.call(inp);
    return tick(120);
  }).then(function () {
    var qh = env.$('tbPatchQueue').innerHTML;
    assert.ok(/value="4"/.test(qh) && /value="5"/.test(qh) && /value="6"/.test(qh), qh);
    assert.strictEqual(env.$('tbPatchSend').textContent, '3ページを差し込む');
    return env.$('tbPatchSend').onclick();
  }).then(function () {
    return tick(120);
  }).then(function () {
    var calls = env.apiLog.filter(function (x) { return x[0] === 'tb_patch_pages'; });
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0][1].totalFrames, 3);
    assert.strictEqual(calls[0][1].pages.map(function (p) { return p.pageNumber; }).join(','), '4,5,6');
    assert.strictEqual(env.$('tbPatchMultiIn').files.length, 0, '選択後に input.value="" で live FileList は空になる');
    assert.ok(/差し込みを受け付けました/.test(env.$('tbPatchMsg').textContent), env.$('tbPatchMsg').textContent);
  });
});
ok('tb_patch_pages：この番号で1枚追加（tbPatchOneIn）でも live FileList が消える前に追加・送信できる', function () {
  var st = { ok: true, subject: '電磁気学Ⅰ', exists: true, totalEntries: 10, numberedCount: 10, unnumberedCount: 0, unreadableCount: 0,
             pageRange: '1-12', missing: ['4', '9'], updatedAt: '' };
  env = makeEnv({ api: function (n, p) {
    if (n === 'tb_subject_status') return st;
    if (n === 'tb_list') return { jobs: [], checkedAt: '10:00' };
    if (n === 'tb_patch_pages') {
      return { ok: true, jobId: 'JPATCH1', stage: '書き起こし中', received: p.pages.length, expected: p.totalFrames, source: 'photo_patch' };
    }
  } });
  return loadList(env).then(function () {
    env.$('tbSubject').value = '電磁気学Ⅰ';
    env.$('tbSubject').onchange();
    return tick(50);
  }).then(function () {
    env.$('tbPatchPageNo').value = '9';
    env.$('tbPatchAddOne').onclick();
    var inp = env.$('tbPatchOneIn');
    inp.files = [{ size: 100, type: 'image/jpeg' }];
    inp.onchange.call(inp);
    return tick(80);
  }).then(function () {
    var qh = env.$('tbPatchQueue').innerHTML;
    assert.ok(/value="9"/.test(qh), qh);
    assert.strictEqual(env.$('tbPatchSend').textContent, '1ページを差し込む');
    assert.strictEqual(env.$('tbPatchOneIn').files.length, 0);
    return env.$('tbPatchSend').onclick();
  }).then(function () {
    return tick(80);
  }).then(function () {
    var calls = env.apiLog.filter(function (x) { return x[0] === 'tb_patch_pages'; });
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0][1].totalFrames, 1);
    assert.strictEqual(calls[0][1].pages[0].pageNumber, '9');
    assert.ok(/1ページ分の差し込みを受け付けました/.test(env.$('tbPatchMsg').textContent), env.$('tbPatchMsg').textContent);
  });
});
ok('jobsHtml：写真差し込みラベル・番号推定件数・突き合わせ不一致警告を表示する', function () {
  var jPatch = jobAt('JP', '書き起こし済み', '2026-12-25T10:00:00+09:00', { source: 'photo_patch', pageRange: '7-12' });
  var jWarn = jobAt('JW', '書き起こし済み', '2026-12-25T09:00:00+09:00', {
    source: 'video', pageRange: '49-53',
    reconcile: {
      expected: 5, received: 5, ok: 5, failed: 0, entries: 4,
      inferred: [{ n: 1, pageNumber: '49', source: 'inferred_head' }],
      dropped: [{ n: 3, pageNumber: '', why: '重複' }],
      missing: ['51'], shortfall: 1, okMatch: false
    }
  });
  env = makeEnv({ api: function (n) { if (n === 'tb_list') return { jobs: [jPatch, jWarn], checkedAt: '10:30' }; } });
  var box = jobsBox(env);
  return loadList(env).then(function () {
    var h = box.innerHTML;
    assert.ok(/写真差し込み/.test(h), h);
    assert.ok(/番号を推定：1件（1枚目→p\.49）/.test(h), h);
    assert.ok(/突き合わせ不一致：投入 5枚に対し反映 4件（不足 1件）/.test(h), h);
  });
});
ok('jobsHtml：自動再試行待ち中は「自動再試行待ち」を出し、最終失敗時は自動再試行回数を添える', function () {
  var jRetrying = jobAt('JR', '書き起こし中', '2026-12-25T11:00:00+09:00', {
    ok: 1, received: 2, retrying: 1, failed: 0, failedPages: [], failedDetail: [],
    retryingDetail: [{ n: 2, autoRetries: 1, maxAutoRetries: 3, nextRetryAt: '2026-12-25T11:05:00+09:00', error: 'Gemini が応答しませんでした（HTTP 503）', pageNumber: '12' }]
  });
  var jFinalFail = jobAt('JF', '失敗', '2026-12-25T10:00:00+09:00', {
    ok: 0, received: 1, retrying: 0, failed: 1, failedPages: [1],
    failedDetail: [{ n: 1, error: 'Gemini が応答しませんでした（HTTP 503）', retries: 0, retakes: 0, pageNumber: '99', autoRetries: 3 }]
  });
  env = makeEnv({ api: function (n) { if (n === 'tb_list') return { jobs: [jRetrying, jFinalFail], checkedAt: '11:01' }; } });
  var box = jobsBox(env);
  return loadList(env).then(function () {
    var h = box.innerHTML;
    assert.ok(/自動再試行待ち 1/.test(h), h);
    assert.ok(/一時エラーのため自動再試行待ち（1\/3回・次 12\/25 11:05 ごろ）/.test(h), h);
    assert.ok(/data-job="JR"/.test(h), 'ジャンプ用の data-job 属性が付く');
    assert.ok(/自動再試行 3回後も失敗/.test(h), h);
  });
});
if (process.env.FAKE_IDB) {
  // 本物に近い IndexedDB（fake-indexeddb）で、控えが「画面を開き直しても」残ること：FAKE_IDB=<fake-indexeddb のパス> node tests/textbook_ui_test.js
  ok('IndexedDB：開き直した画面（新しい env）でも控えが読める・30日より古い控えは消える', function () {
    var idb = require(process.env.FAKE_IDB).indexedDB, list = { jobs: [], checkedAt: '' };
    var api = function (n, p) {
      if (n === 'tb_list') return list;
      if (n === 'tb_video_ingest') return { ok: true, jobId: 'JOB9', stage: '書き起こし中', received: p.frames.length, expected: p.totalFrames };
    };
    env = makeEnv({ api: api, indexedDB: idb });
    // 古い控えを1つ入れておく
    return new Promise(function (res) {
      var rq = idb.open('ikkatsu-textbook', 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore('thumbs'); };
      rq.onsuccess = function () { var t = rq.result.transaction('thumbs', 'readwrite'); t.objectStore('thumbs').put({ url: 'data:old', at: Date.now() - 31 * 864e5 }, 'OLD|1'); t.oncomplete = function () { rq.result.close(); res(); }; };
    }).then(function () { return pick(env, 8); }).then(function () { env.$('tbSend').onclick(); return tick(400); }).then(function () {
      var env2 = makeEnv({ api: api, indexedDB: idb }), box = jobsBox(env2);
      list.jobs = [failJob('JOB9', [{ n: 5 }]), failJob('OLD', [{ n: 1 }])];
      env2.win.Textbook.open();
      return tick(200).then(function () {
        assert.ok(/alt="5枚目の写真"/.test(box._imgs[0].innerHTML), '新しい画面でも読める');
        assert.strictEqual(box._imgs[1].textContent, '写真なし', '古い控えは消えている');
      });
    });
  });
}
TESTS.reduce(function (p, t) {
  return p.then(function () { return t[1](); }).then(function () { pass++; console.log('  ok  ' + t[0]); });
}, Promise.resolve()).then(function () { console.log(pass + ' 件 ok'); }, function (e) { console.error(e); process.exit(1); });
