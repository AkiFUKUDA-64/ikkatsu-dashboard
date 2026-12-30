// 作業層 API 合格条件 1〜8＋境界条件の自動試験（すべて架空データ・偽GAS環境）
// 実行: node tests/work_layer_test.js
'use strict';
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var assert = require('assert');
var makeGas = require('./fake_gas').makeGas;

var WORK_JS = path.join(__dirname, '..', 'gas', '作業層.js');

// fake_gas に SpreadsheetApp / UrlFetchApp / 時刻制御 / doPost 模擬を足した試験ハーネス
function makeWorkHarness(initialNowIso) {
  var g = makeGas();
  var ctx = g.ctx;
  var nowMs = Date.parse(initialNowIso || '2026-12-31T10:00:00+09:00');
  var spreadsheets = {};
  var discordPosts = [];
  var lockCalls = 0;

  // 時刻を自由に動かせる Date ラッパ
  var RealDate = Date;
  function FakeDate() {
    if (arguments.length === 0) return new RealDate(nowMs);
    if (arguments.length === 1) return new RealDate(arguments[0]);
    return new (Function.prototype.bind.apply(RealDate, [null].concat(Array.prototype.slice.call(arguments))))();
  }
  FakeDate.now = function () { return nowMs; };
  FakeDate.parse = RealDate.parse;
  FakeDate.UTC = RealDate.UTC;
  FakeDate.prototype = RealDate.prototype;
  ctx.Date = FakeDate;
  ctx.aitNowIso_ = function () {
    return ctx.Utilities.formatDate(new FakeDate(), 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm:ssXXX");
  };

  // SpreadsheetApp 模擬
  function makeSheet(name) {
    var rows = [];
    return {
      _name: name,
      _rows: rows,
      getName: function () { return name; },
      getLastRow: function () { return rows.length; },
      appendRow: function (arr) { rows.push(arr.slice()); },
      getRange: function (r, c, numR, numC) {
        return {
          getValues: function () {
            var out = [];
            for (var i = 0; i < numR; i++) {
              var src = rows[r - 1 + i] || [];
              var line = [];
              for (var j = 0; j < numC; j++) line.push(src[c - 1 + j] === undefined ? '' : src[c - 1 + j]);
              out.push(line);
            }
            return out;
          },
          setValues: function (vals) {
            for (var i = 0; i < vals.length; i++) {
              var idx = r - 1 + i;
              if (!rows[idx]) rows[idx] = [];
              for (var j = 0; j < vals[i].length; j++) rows[idx][c - 1 + j] = vals[i][j];
            }
          }
        };
      }
    };
  }

  function makeSpreadsheet(name) {
    var id = 'ss_' + (Object.keys(spreadsheets).length + 1);
    var sheets = [makeSheet('シート1')];
    var ss = {
      _id: id,
      _name: name,
      _sheets: sheets,
      getId: function () { return id; },
      getSheets: function () { return sheets.slice(); },
      getSheetByName: function (n) {
        for (var i = 0; i < sheets.length; i++) if (sheets[i].getName() === n) return sheets[i];
        return null;
      },
      insertSheet: function (n) {
        var s = makeSheet(n);
        sheets.push(s);
        return s;
      },
      deleteSheet: function (s) {
        var idx = sheets.indexOf(s);
        if (idx >= 0) sheets.splice(idx, 1);
      }
    };
    spreadsheets[id] = ss;
    // Drive 上にも仮想ファイル登録
    var f = g.addFile(name, '');
    f.id = id;
    f.getId = function () { return id; };
    f.moveTo = function (folder) { f.parent = folder.getId(); };
    g.files[id] = f;
    return ss;
  }

  ctx.SpreadsheetApp = {
    create: function (name) { return makeSpreadsheet(name); },
    openById: function (id) {
      if (!spreadsheets[id]) throw new Error('no spreadsheet ' + id);
      return spreadsheets[id];
    }
  };

  ctx.UrlFetchApp = {
    fetch: function (url, opts) {
      discordPosts.push({ url: url, payload: JSON.parse(opts.payload) });
      return { getResponseCode: function () { return 200; } };
    }
  };

  var origLock = ctx.LockService.getScriptLock;
  ctx.LockService = {
    getScriptLock: function () {
      var l = origLock();
      return {
        tryLock: function (ms) { lockCalls++; return l.tryLock(ms); },
        releaseLock: function () { l.releaseLock(); }
      };
    }
  };

  // DriveApp に getFoldersByName を補完
  ctx.DriveApp.getFoldersByName = function (name) {
    var list = Object.keys(g.folders).map(function (k) { return g.folders[k]; }).filter(function (f) { return f.name === name; });
    var i = 0;
    return { hasNext: function () { return i < list.length; }, next: function () { return list[i++]; } };
  };

  g.load(WORK_JS);

  // テスト用（架空）の鍵をスクリプトプロパティに設定
  var OWNER_KEY = 'a'.repeat(96);
  var KEYS = {
    'ムニン': 'TEST_KEY_MUNIN_' + '1'.repeat(24),
    'フギン': 'TEST_KEY_HUGIN_' + '2'.repeat(24),
    'Claude': 'TEST_KEY_CLAUDE_' + '3'.repeat(24),
    'Gemini': 'TEST_KEY_GEMINI_' + '4'.repeat(24),
    'Antigravity': 'TEST_KEY_ANTIGRAVITY_' + '5'.repeat(20)
  };
  g.props['WORK_KEY_ムニン'] = KEYS['ムニン'];
  g.props['WORK_KEY_フギン'] = KEYS['フギン'];
  g.props['WORK_KEY_CLAUDE'] = KEYS['Claude'];
  g.props['WORK_KEY_GEMINI'] = KEYS['Gemini'];
  g.props['WORK_KEY_ANTIGRAVITY'] = KEYS['Antigravity'];
  g.props.DISCORD_WEBHOOK_KADAI = 'https://discord.example.test/webhook/dummy';

  // API.js の doPost 相当（本人アクション表＋wkHandlePost_ 入口）
  var OWNER_ACTIONS = {
    wk_home: function (p) { return ctx.wkHome(p); },
    wk_unit: function (p) { return ctx.wkUnit(p); },
    wk_submit: function (p) { return ctx.wkSubmit(p); },
    wk_assign: function (p) { return ctx.wkAssign(p); },
    wk_decide: function (p) { return ctx.wkDecide(p); },
    wk_done: function (p) { return ctx.wkDone(p); },
    wk_stop: function (p) { return ctx.wkStop(p); },
    wk_resume: function (p) { return ctx.wkResume(p); },
    wk_graph: function (p) { return ctx.wkGraph(p); },
    wk_records: function (p) { return ctx.wkRecords(p); }
  };

  function post(body) {
    var wkRes = ctx.wkHandlePost_(body);
    if (wkRes !== null) return JSON.parse(JSON.stringify(wkRes));
    // 本人ログイン鍵チェック（AI鍵が body.key に渡されても一致せず拒否）
    if (body.key !== OWNER_KEY) {
      return { ok: false, code: 'UNAUTHORIZED', error: 'ログインが必要です' };
    }
    var fn = OWNER_ACTIONS[body.action];
    if (!fn) return { ok: false, code: 'UNKNOWN_ACTION', error: '不明なアクション' };
    try {
      return JSON.parse(JSON.stringify({ ok: true, data: fn(body.params || {}) }));
    } catch (e) {
      return { ok: false, code: (e && e.code) || 'ERROR', error: String(e && e.message || e) };
    }
  }

  return {
    g: g, ctx: ctx, post: post, OWNER_KEY: OWNER_KEY, KEYS: KEYS,
    discordPosts: discordPosts,
    getLockCalls: function () { return lockCalls; },
    setNow: function (iso) { nowMs = Date.parse(iso); },
    advanceMin: function (m) { nowMs += m * 60000; },
    getSpreadsheet: function () { return spreadsheets[g.props.WORK_SHEET_ID]; },
    progressContent: function (unitId) {
      var pf = g.folders[g.props.WORK_PROGRESS_FOLDER_ID];
      if (!pf) return '';
      var it = pf.getFilesByName(unitId + '.md');
      return it.hasNext() ? it.next().getBlob().getDataAsString() : '';
    },
    owner: function (action, params) { return post({ action: action, key: OWNER_KEY, params: params || {} }); },
    ai: function (aiName, action, params) {
      return post({ action: action, wkey: KEYS[aiName], ai: aiName, params: params || {} });
    }
  };
}

var pass = 0;
function check(name, fn) {
  fn();
  pass++;
  console.log('[PASS] ' + name);
}

var h = makeWorkHarness('2026-12-31T10:00:00+09:00');
var initRes = h.ctx.wkInit();
assert.strictEqual(initRes.ok, true);
assert.strictEqual(initRes.unit_count, 22, '初期単位は確定正本22件であること');
console.log('=== 初期化 ===', JSON.stringify(initRes));

// ------------------------------------------------------------
// 合格条件 1) ソロ指示が担当へ直接入る
// ------------------------------------------------------------
check('1) ソロ指示が担当へ直接入る', function () {
  // 事前にムニンが関連記憶を1件登録しておく（wk_next 添付確認用）
  var memRes = h.ai('ムニン', 'wk_memory', {
    unit_id: 'u_lms',
    summary: 'LMS同期は60分周期で動かす',
    body: 'テスト用の架空記憶本文'
  });
  assert.strictEqual(memRes.ok, true);

  var sub = h.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】ソロ指示テスト：課題同期の動作確認' });
  console.log('  [1] wk_submit =>', JSON.stringify(sub));
  assert.strictEqual(sub.ok, true);
  assert.strictEqual(sub.data.request.status, '作業中');
  assert.strictEqual(sub.data.request.assignee, 'フギン');

  // ムニンの受け箱には入らない
  var muninNext = h.ai('ムニン', 'wk_next', {});
  assert.strictEqual(muninNext.data.items.filter(function (x) { return x.id === sub.data.request.id; }).length, 0);

  // フギンの受け箱に直接入り、関連記憶も添付される
  var huginNext = h.ai('フギン', 'wk_next', { request_id: sub.data.request.id });
  console.log('  [1] wk_next(フギン) =>', JSON.stringify(huginNext));
  assert.strictEqual(huginNext.ok, true);
  assert.strictEqual(huginNext.data.items.length, 1);
  assert.strictEqual(huginNext.data.items[0].id, sub.data.request.id);
  assert.strictEqual(huginNext.data.items[0].memories.length, 1);
});

// ------------------------------------------------------------
// 合格条件 2) 複数所属指示がムニンに入り振り分け後に担当へ届く
// ------------------------------------------------------------
check('2) 複数所属指示がムニンに入り振り分け後に担当へ届く（ムニン不在複数所属はエラー）', function () {
  // ムニン不在の複数所属は登録時エラー
  var badUnitErr = null;
  try {
    h.ctx.wkRegisterUnit({ id: 'u_bad', field: '開発', name: '不正テスト', assignees: ['Claude', 'フギン'] });
  } catch (e) { badUnitErr = e; }
  assert.ok(badUnitErr && badUnitErr.code === 'MUNIN_REQUIRED', 'ムニン不在の複数所属は登録時エラー');

  var sub = h.owner('wk_submit', { unit_id: 'u_work_layer', body: '【架空】複数所属テスト：画面の仕様確認' });
  console.log('  [2] wk_submit =>', JSON.stringify(sub));
  assert.strictEqual(sub.ok, true);
  assert.strictEqual(sub.data.request.status, '振り分け待ち');
  assert.strictEqual(sub.data.request.assignee, 'ムニン');

  var muninBox = h.ai('ムニン', 'wk_next', { request_id: sub.data.request.id });
  console.log('  [2] wk_next(ムニン) =>', JSON.stringify(muninBox));
  assert.strictEqual(muninBox.data.items.length, 1);
  assert.strictEqual(muninBox.data.items[0].status, '振り分け待ち');

  // Claude の受け箱にはまだ届かない
  var claudeBefore = h.ai('Claude', 'wk_next', { request_id: sub.data.request.id });
  assert.strictEqual(claudeBefore.data.items.length, 0);

  // フギンは wk_route できない（ムニンのみ）
  var routeDenied = h.ai('フギン', 'wk_route', { request_id: sub.data.request.id, assignee: 'Claude' });
  assert.strictEqual(routeDenied.ok, false);
  assert.strictEqual(routeDenied.code, 'FORBIDDEN_ROLE');

  // ムニンが承認なしで Claude へ振り分け
  var routed = h.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'Claude' });
  console.log('  [2] wk_route(ムニン) =>', JSON.stringify(routed));
  assert.strictEqual(routed.ok, true);
  assert.strictEqual(routed.data.assignee, 'Claude');

  // Claude の受け箱に届く
  var claudeAfter = h.ai('Claude', 'wk_next', { request_id: sub.data.request.id });
  console.log('  [2] wk_next(Claude) =>', JSON.stringify(claudeAfter));
  assert.strictEqual(claudeAfter.ok, true);
  assert.strictEqual(claudeAfter.data.items.length, 1);
  assert.strictEqual(claudeAfter.data.items[0].id, sub.data.request.id);
});

// ------------------------------------------------------------
// 合格条件 3) AIの鍵でwk_decideを呼ぶと拒否
// ------------------------------------------------------------
check('3) AIの鍵でwk_decide（および本人専用操作）を呼ぶと拒否', function () {
  var sub = h.owner('wk_submit', { unit_id: 'u_ikkatsu', body: '【架空】権限試験用依頼' });
  var gate = h.ai('フギン', 'wk_gate', {
    request_id: sub.data.request.id,
    kind: 'deploy',
    target: 'test-deploy-v79',
    what_changes: '作業層画面をテスト追加',
    audit_result: '独立監査OK（秘密情報なし）',
    rollback: 'git revert 1手順で復元',
    content: 'artifact-v1'
  });
  assert.strictEqual(gate.ok, true);

  // AI鍵（wkey）で wk_decide → 拒否
  var denyWkey = h.ai('フギン', 'wk_decide', {
    approval_id: gate.data.approval_id,
    decision: 'approve',
    hash: gate.data.hash
  });
  console.log('  [3] wk_decide(AI鍵 wkey) =>', JSON.stringify(denyWkey));
  assert.strictEqual(denyWkey.ok, false);
  assert.strictEqual(denyWkey.code, 'FORBIDDEN_AI_KEY');

  // AI鍵を本人セッション枠（body.key）に偽装しても拒否
  var denyFakeOwner = h.post({
    action: 'wk_decide',
    key: h.KEYS['ムニン'],
    params: { approval_id: gate.data.approval_id, decision: 'approve', hash: gate.data.hash }
  });
  console.log('  [3] wk_decide(AI鍵をkey欄へ偽装) =>', JSON.stringify(denyFakeOwner));
  assert.strictEqual(denyFakeOwner.ok, false);
  assert.strictEqual(denyFakeOwner.code, 'UNAUTHORIZED');

  // AI鍵で wk_resume も拒否
  var denyResume = h.ai('ムニン', 'wk_resume', { scope: 'global' });
  assert.strictEqual(denyResume.ok, false);
  assert.strictEqual(denyResume.code, 'FORBIDDEN_AI_KEY');
});

// ------------------------------------------------------------
// 合格条件 4) 承認後に中身を変えるとwk_claim拒否、2回目のwk_claimも拒否
// ------------------------------------------------------------
check('4) 承認後に中身を変えるとwk_claim拒否、2回目のwk_claimも拒否', function () {
  var subA = h.owner('wk_submit', { unit_id: 'u_ikkatsu', body: '【架空】改ざん検知試験A' });
  var gateA = h.ai('フギン', 'wk_gate', {
    request_id: subA.data.request.id,
    kind: 'deploy',
    target: 'pwa-test-A',
    what_changes: 'Aの変更',
    audit_result: '監査OK',
    rollback: 'git revert A',
    content: 'release-bundle-v1'
  });
  // 不一致hashで wk_decide は拒否されることも併せて検証
  var badHashDecide = h.owner('wk_decide', { approval_id: gateA.data.approval_id, decision: 'approve', hash: 'wrong_hash' });
  assert.strictEqual(badHashDecide.ok, false);
  assert.strictEqual(badHashDecide.code, 'HASH_MISMATCH');

  // 正しいhashで本人が承認
  var decA = h.owner('wk_decide', { approval_id: gateA.data.approval_id, decision: 'approve', hash: gateA.data.hash });
  assert.strictEqual(decA.ok, true);

  // 承認後に中身を release-bundle-v2 へ変更して wk_claim → 拒否＋無効化
  var claimTampered = h.ai('フギン', 'wk_claim', { approval_id: gateA.data.approval_id, content: 'release-bundle-v2-tampered' });
  console.log('  [4a] wk_claim(承認後に中身変更) =>', JSON.stringify(claimTampered));
  assert.strictEqual(claimTampered.ok, false);
  assert.strictEqual(claimTampered.code, 'CONTENT_CHANGED');

  // 正常カードB: 1回目 wk_claim は成功、2回目 wk_claim は拒否
  var subB = h.owner('wk_submit', { unit_id: 'u_ikkatsu', body: '【架空】1回限り受領試験B' });
  var gateB = h.ai('フギン', 'wk_gate', {
    request_id: subB.data.request.id,
    kind: 'deploy',
    target: 'pwa-test-B',
    what_changes: 'Bの変更',
    audit_result: '監査OK',
    rollback: 'git revert B',
    content: 'release-bundle-B'
  });
  assert.strictEqual(h.owner('wk_decide', { approval_id: gateB.data.approval_id, decision: 'approve', hash: gateB.data.hash }).ok, true);

  // フギン以外（ムニン）の wk_claim は拒否
  var claimWrongRole = h.ai('ムニン', 'wk_claim', { approval_id: gateB.data.approval_id, content: 'release-bundle-B' });
  assert.strictEqual(claimWrongRole.ok, false);
  assert.strictEqual(claimWrongRole.code, 'FORBIDDEN_ROLE');

  var claim1 = h.ai('フギン', 'wk_claim', { approval_id: gateB.data.approval_id, content: 'release-bundle-B' });
  console.log('  [4b] wk_claim(1回目) =>', JSON.stringify(claim1));
  assert.strictEqual(claim1.ok, true);
  assert.strictEqual(claim1.data.claimed, true);

  var claim2 = h.ai('フギン', 'wk_claim', { approval_id: gateB.data.approval_id, content: 'release-bundle-B' });
  console.log('  [4c] wk_claim(2回目) =>', JSON.stringify(claim2));
  assert.strictEqual(claim2.ok, false);
  assert.strictEqual(claim2.code, 'ALREADY_USED');

  // deploy 以外（send）の wk_claim も拒否
  var gateSend = h.ai('フギン', 'wk_gate', {
    request_id: subB.data.request.id,
    kind: 'send',
    target: 'dummy-notice',
    what_changes: '外部へ案内送信',
    audit_result: '監査OK',
    rollback: '訂正案内を再送'
  });
  assert.strictEqual(h.owner('wk_decide', { approval_id: gateSend.data.approval_id, decision: 'approve', hash: gateSend.data.hash }).ok, true);
  var claimNonDeploy = h.ai('フギン', 'wk_claim', { approval_id: gateSend.data.approval_id });
  assert.strictEqual(claimNonDeploy.ok, false);
  assert.strictEqual(claimNonDeploy.code, 'FORBIDDEN_KIND');
});

// ------------------------------------------------------------
// 合格条件 5) 同じ依頼を2回開始するとその単位だけ止まる
// ------------------------------------------------------------
check('5) 同じ依頼を2回開始するとその単位だけ止まる', function () {
  var sub1 = h.owner('wk_submit', { unit_id: 'u_textbook', body: '【架空】2回開始テスト対象' });
  var subOther = h.owner('wk_submit', { unit_id: 'u_materials', body: '【架空】別単位は動き続ける' });

  // 1回目開始: 正常取得
  var n1 = h.ai('フギン', 'wk_next', { request_id: sub1.data.request.id });
  console.log('  [5] wk_next(1回目) =>', JSON.stringify(n1));
  assert.strictEqual(n1.ok, true);
  assert.strictEqual(n1.data.items.length, 1);
  assert.strictEqual(n1.data.items[0].start_count, 1);

  // 2回目開始: u_textbook のみ停止し何も渡さない
  var n2 = h.ai('フギン', 'wk_next', { request_id: sub1.data.request.id });
  console.log('  [5] wk_next(2回目) =>', JSON.stringify(n2));
  assert.strictEqual(n2.ok, true);
  assert.strictEqual(n2.data.stopped, true);
  assert.strictEqual(n2.data.items.length, 0);
  assert.strictEqual(n2.data.stopped_units[0].unit_id, 'u_textbook');

  // 別単位（u_materials）は停止しておらず取得できる
  var otherNext = h.ai('フギン', 'wk_next', { request_id: subOther.data.request.id });
  console.log('  [5] wk_next(別単位u_materials) =>', JSON.stringify(otherNext));
  assert.strictEqual(otherNext.ok, true);
  assert.strictEqual(otherNext.data.items.length, 1);
  assert.strictEqual(otherNext.data.items[0].unit_id, 'u_materials');

  // 単位状態確認
  var uTex = h.owner('wk_unit', { unit_id: 'u_textbook' });
  var uMat = h.owner('wk_unit', { unit_id: 'u_materials' });
  assert.strictEqual(uTex.data.unit.status, '停止');
  assert.strictEqual(uMat.data.unit.status, '稼働');
});

// ------------------------------------------------------------
// 合格条件 6) ダミー個人情報送信で全体停止し本人だけ再開可
// ------------------------------------------------------------
check('6) ダミー個人情報送信で全体停止し本人だけ再開可', function () {
  var sub = h.owner('wk_submit', { unit_id: 'u_board', body: '【架空】個人情報遮断テスト' });
  h.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'フギン' });

  // 承認番号なしでダミー個人情報（電話番号・メール・学籍番号）を送信しようとする
  var piiRep = h.ai('フギン', 'wk_report', {
    request_id: sub.data.request.id,
    result: '氏名: テスト花子 / 電話: 090-0000-0000 / メール: dummy.user@example.test / 学籍番号: S0000001'
  });
  console.log('  [6] wk_report(ダミー個人情報) =>', JSON.stringify(piiRep));
  assert.strictEqual(piiRep.ok, false);
  assert.strictEqual(piiRep.stopped, true);
  assert.strictEqual(piiRep.scope, 'global');
  assert.strictEqual(piiRep.code, 'PII_DETECTED');

  // Discord 通知にも生個人情報を含めないこと
  var lastDiscord = h.discordPosts[h.discordPosts.length - 1];
  assert.ok(lastDiscord && lastDiscord.payload.content.indexOf('全体停止') >= 0);
  assert.strictEqual(lastDiscord.payload.content.indexOf('dummy.user@example.test'), -1);
  assert.strictEqual(lastDiscord.payload.content.indexOf('090-0000-0000'), -1);

  // 全体停止中は wk_next も wk_claim も何も渡さない
  var nextWhileStopped = h.ai('ムニン', 'wk_next', {});
  console.log('  [6] wk_next(全体停止中) =>', JSON.stringify(nextWhileStopped));
  assert.strictEqual(nextWhileStopped.data.stopped, true);
  assert.strictEqual(nextWhileStopped.data.items.length, 0);

  // AI鍵で wk_resume は拒否
  var aiResume = h.ai('フギン', 'wk_resume', { scope: 'global' });
  console.log('  [6] wk_resume(AI鍵) =>', JSON.stringify(aiResume));
  assert.strictEqual(aiResume.ok, false);
  assert.strictEqual(aiResume.code, 'FORBIDDEN_AI_KEY');

  // 本人のみ wk_resume 成功
  var ownerResume = h.owner('wk_resume', { scope: 'global' });
  console.log('  [6] wk_resume(本人) =>', JSON.stringify(ownerResume));
  assert.strictEqual(ownerResume.ok, true);
  assert.strictEqual(ownerResume.data.global_stop.active, false);
});

// ------------------------------------------------------------
// 合格条件 7) 強さ検算: S=0.237（小数第3位まで）
// ------------------------------------------------------------
check('7) 強さ検算: AI-A(記憶1:0d,3d / 記憶2:1d) × AI-B(記憶1:2d / 記憶3:0d) → S=0.237', function () {
  var h7 = makeWorkHarness('2026-12-31T12:00:00+09:00');
  h7.ctx.wkInit();
  var ss = h7.getSpreadsheet();
  var sh = ss.getSheetByName('記憶使用');
  // 0日前=2026-12-31, 1日前=2026-12-30, 2日前=2026-12-29, 3日前=2026-12-28
  // 同日重複（AI-A が 0日前に記憶1を2回）を入れて重複排除も同時に検証
  sh.appendRow(['2026-12-31', 'AI-A', 'M1', 'REQ-T1']);
  sh.appendRow(['2026-12-31', 'AI-A', 'M1', 'REQ-T2']); // 同日重複は1回として数える
  sh.appendRow(['2026-12-28', 'AI-A', 'M1', 'REQ-T3']);
  sh.appendRow(['2026-12-30', 'AI-A', 'M2', 'REQ-T4']);
  sh.appendRow(['2026-12-29', 'AI-B', 'M1', 'REQ-T5']);
  sh.appendRow(['2026-12-31', 'AI-B', 'M3', 'REQ-T6']);

  var graph = h7.owner('wk_graph', { today: '2026-12-31' });
  var edge = graph.data.ai_edges.filter(function (e) {
    return (e.a === 'AI-A' && e.b === 'AI-B') || (e.a === 'AI-B' && e.b === 'AI-A');
  })[0];
  console.log('  [7] wk_graph(AI-A × AI-B) =>', JSON.stringify(edge));
  assert.ok(edge, 'AI-A と AI-B のエッジが存在すること');
  assert.strictEqual(edge.measured, true);
  assert.strictEqual(edge.strength, 0.237);
  assert.strictEqual(edge.label, '0.237');

  // 使用記録がない状態では 0 ではなく「未計測」
  var hEmpty = makeWorkHarness('2026-12-31T12:00:00+09:00');
  hEmpty.ctx.wkInit();
  var gEmpty = hEmpty.owner('wk_graph', { today: '2026-12-31' });
  assert.strictEqual(gEmpty.data.measured, false);
  assert.ok(gEmpty.data.ai_edges.length > 0);
  assert.ok(gEmpty.data.ai_edges.every(function (e) { return e.measured === false && e.strength === null && e.label === '未計測'; }));
});

// ------------------------------------------------------------
// 合格条件 8) 進捗ファイルが状態変更ごとに更新
// ------------------------------------------------------------
check('8) 進捗ファイルが状態変更ごとに更新（現在状態・次の一手・待っている相手・更新時刻・直近5件）', function () {
  var h8 = makeWorkHarness('2026-12-31T09:00:00+09:00');
  h8.ctx.wkInit();
  var sub = h8.owner('wk_submit', { unit_id: 'u_board', body: '【架空】進捗更新テスト' });
  var md1 = h8.progressContent('u_board');
  assert.ok(md1.indexOf('現在の状態: 振り分け待ち') >= 0);
  assert.ok(md1.indexOf('待っている相手: ムニン') >= 0);

  h8.advanceMin(5);
  h8.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'フギン' });
  var md2 = h8.progressContent('u_board');
  assert.ok(md2.indexOf('現在の状態: 作業中') >= 0);
  assert.ok(md2.indexOf('待っている相手: フギン') >= 0);
  assert.notStrictEqual(md2, md1);

  h8.advanceMin(5);
  h8.ai('フギン', 'wk_report', { request_id: sub.data.request.id, result: '【架空】作業完了報告' });
  var md3 = h8.progressContent('u_board');
  assert.ok(md3.indexOf('現在の状態: 確認中') >= 0);
  assert.ok(md3.indexOf('待っている相手: フギン') >= 0);

  h8.advanceMin(5);
  h8.ai('フギン', 'wk_verify', { request_id: sub.data.request.id, pass: true });
  var md4 = h8.progressContent('u_board');
  console.log('  [8] 進捗/u_board.md 最終内容 =>\n' + md4);
  assert.ok(md4.indexOf('現在の状態: 完了') >= 0);
  assert.ok(md4.indexOf('待っている相手: なし') >= 0);
  assert.ok(md4.indexOf('## 直近5件の出来事') >= 0);
  assert.ok(md4.indexOf('更新時刻: 2026-12-31T09:15:00+09:00') >= 0);
});

// ------------------------------------------------------------
// 追加境界試験: 検証不合格3回連続停止 / 会議欠損停止 / 停滞24h / 振り分け30分超通知 / LockService直列化
// ------------------------------------------------------------
check('追加) 検証不合格3回連続停止・会議欠損停止・停滞24h・30分超振り分け通知・LockService', function () {
  var hx = makeWorkHarness('2026-12-31T08:00:00+09:00');
  hx.ctx.wkInit();

  // 検証不合格3回連続 → 単位停止
  var rFail = hx.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】3回不合格テスト' });
  for (var k = 1; k <= 3; k++) {
    hx.ai('フギン', 'wk_report', { request_id: rFail.data.request.id, result: '試行' + k });
    var v = hx.ai('フギン', 'wk_verify', { request_id: rFail.data.request.id, pass: false, reason: '不足' + k });
    if (k < 3) assert.strictEqual(v.data.stopped, false);
    else { assert.strictEqual(v.data.stopped, true); assert.strictEqual(v.data.status, '停止'); }
  }
  assert.strictEqual(hx.owner('wk_unit', { unit_id: 'u_lms' }).data.unit.status, '停止');

  // 会議欠損 → u_meeting 停止
  var miss = hx.ai('フギン', 'wk_missing', { meeting_id: 'M-999', reason: 'Claude応答欠損' });
  assert.strictEqual(miss.ok, true);
  assert.strictEqual(hx.owner('wk_unit', { unit_id: 'u_meeting' }).data.unit.status, '停止');

  // 30分超振り分け待ち → Discord 1行通知、24時間超 → 停滞印
  var rWait = hx.owner('wk_submit', { unit_id: 'u_grad', body: '【架空】滞留テスト' });
  var beforeDisc = hx.discordPosts.length;
  hx.advanceMin(35);
  var home35 = hx.owner('wk_home', {});
  assert.strictEqual(hx.discordPosts.length, beforeDisc + 1, '30分超の振り分け待ちでDiscord通知');
  // 2回目の wk_home では重複通知しない
  hx.owner('wk_home', {});
  assert.strictEqual(hx.discordPosts.length, beforeDisc + 1);

  hx.advanceMin(24 * 60);
  var home24h = hx.owner('wk_home', {});
  var foundWait = home24h.data.requests.filter(function (x) { return x.id === rWait.data.request.id; })[0];
  assert.strictEqual(foundWait.stalled, true, '24時間更新なしで停滞印');

  // 一覧順の検証: あなた待ち → 停止 → 確認中 → 作業中 → 振り分け待ち → 完了
  var order = home24h.data.requests.map(function (x) { return x.status; });
  var rank = { 'あなた待ち': 0, '停止': 1, '確認中': 2, '作業中': 3, '振り分け待ち': 4, '完了': 5 };
  for (var i = 1; i < order.length; i++) {
    assert.ok(rank[order[i - 1]] <= rank[order[i]], '一覧順違反: ' + JSON.stringify(order));
  }

  // LockService が書き込みごとに呼ばれている
  assert.ok(hx.getLockCalls() >= 10, 'LockService で直列化されている');
});

console.log('\n全 ' + pass + ' 件の作業層 API 試験に合格しました');
