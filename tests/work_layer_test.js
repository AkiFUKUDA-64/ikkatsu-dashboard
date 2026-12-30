// 作業層 API 合格条件 1〜8＋防御検証（レビュー指摘全項目）の自動試験（すべて架空データ・偽GAS環境）
// 実行: node tests/work_layer_test.js
'use strict';
var path = require('path');
var assert = require('assert');
var makeGas = require('./fake_gas').makeGas;

var WORK_JS = path.join(__dirname, '..', 'gas', '作業層.js');

function makeWorkHarness(initialNowIso) {
  var g = makeGas();
  var ctx = g.ctx;
  var nowMs = Date.parse(initialNowIso || '2026-12-31T10:00:00+09:00');
  var spreadsheets = {};
  var discordPosts = [];
  var lockEvents = [];
  var formatCalls = [];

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
          setNumberFormat: function (fmt) {
            formatCalls.push({ sheet: name, r: r, c: c, fmt: fmt });
            return this;
          },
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
    },
    flush: function () { lockEvents.push('flush'); }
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
        tryLock: function (ms) {
          var ok = l.tryLock(ms);
          lockEvents.push(ok ? 'lock' : 'lock_fail');
          return ok;
        },
        releaseLock: function () {
          lockEvents.push('unlock');
          l.releaseLock();
        }
      };
    }
  };

  ctx.DriveApp.getFoldersByName = function (name) {
    var list = Object.keys(g.folders).map(function (k) { return g.folders[k]; }).filter(function (f) { return f.name === name; });
    var i = 0;
    return { hasNext: function () { return i < list.length; }, next: function () { return list[i++]; } };
  };

  g.load(WORK_JS);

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
    discordPosts: discordPosts, lockEvents: lockEvents, formatCalls: formatCalls,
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
assert.strictEqual(initRes.unit_count, 22);

// ------------------------------------------------------------
// 合格条件 1〜8
// ------------------------------------------------------------
check('1) ソロ指示が担当へ直接入る（一覧取得は何回しても止まらない）', function () {
  var memRes = h.ai('ムニン', 'wk_memory', { unit_id: 'u_lms', summary: 'LMS同期は60分周期で動かす', body: '架空記憶' });
  assert.strictEqual(memRes.ok, true);

  var sub = h.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】ソロ指示テスト：課題同期の動作確認' });
  assert.strictEqual(sub.ok, true);
  assert.strictEqual(sub.data.request.status, '作業中');
  assert.strictEqual(sub.data.request.assignee, 'フギン');

  // 一覧取得（受信確認）を3回連続しても開始回数が増えず停止しない
  for (var k = 0; k < 3; k++) {
    var listRes = h.ai('フギン', 'wk_next', { request_id: sub.data.request.id });
    assert.strictEqual(listRes.ok, true);
    assert.strictEqual(listRes.data.mode, 'list');
    assert.strictEqual(listRes.data.items.length, 1);
    assert.strictEqual(listRes.data.items[0].start_count, 0);
    assert.strictEqual(listRes.data.items[0].memories.length, 1);
  }
  // 明示開始（start: true）で初めて start_count が 1 になる
  var startRes = h.ai('フギン', 'wk_next', { request_id: sub.data.request.id, start: true });
  assert.strictEqual(startRes.ok, true);
  assert.strictEqual(startRes.data.mode, 'start');
  assert.strictEqual(startRes.data.items[0].start_count, 1);
});

check('2) 複数所属指示がムニンに入り振り分け後に担当へ届く（ムニン不在複数所属はエラー）', function () {
  var badUnitErr = null;
  try {
    h.ctx.wkRegisterUnit({ id: 'u_bad', field: '開発', name: '不正テスト', assignees: ['Claude', 'フギン'] });
  } catch (e) { badUnitErr = e; }
  assert.ok(badUnitErr && badUnitErr.code === 'MUNIN_REQUIRED');

  var sub = h.owner('wk_submit', { unit_id: 'u_work_layer', body: '【架空】複数所属テスト' });
  assert.strictEqual(sub.data.request.status, '振り分け待ち');
  assert.strictEqual(sub.data.request.assignee, 'ムニン');

  var muninBox = h.ai('ムニン', 'wk_next', { request_id: sub.data.request.id });
  assert.strictEqual(muninBox.data.items.length, 1);
  assert.strictEqual(h.ai('Claude', 'wk_next', { request_id: sub.data.request.id }).data.items.length, 0);

  assert.strictEqual(h.ai('フギン', 'wk_route', { request_id: sub.data.request.id, assignee: 'Claude' }).code, 'FORBIDDEN_ROLE');
  var routed = h.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'Claude' });
  assert.strictEqual(routed.ok, true);
  assert.strictEqual(h.ai('Claude', 'wk_next', { request_id: sub.data.request.id, start: true }).data.items.length, 1);
});

check('3) AIの鍵でwk_decide（および本人専用操作）を呼ぶと拒否', function () {
  var sub = h.owner('wk_submit', { unit_id: 'u_ikkatsu', body: '【架空】権限試験用依頼' });
  h.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'フギン' });
  var gate = h.ai('フギン', 'wk_gate', {
    request_id: sub.data.request.id, kind: 'deploy', target: 'test-deploy-v79',
    what_changes: '変更点', audit_result: '監査OK', rollback: 'git revert', content: 'artifact-v1'
  });
  assert.strictEqual(gate.ok, true);

  assert.strictEqual(h.ai('フギン', 'wk_decide', { approval_id: gate.data.approval_id, decision: 'approve', hash: gate.data.hash }).code, 'FORBIDDEN_AI_KEY');
  assert.strictEqual(h.post({ action: 'wk_decide', key: h.KEYS['ムニン'], params: { approval_id: gate.data.approval_id, decision: 'approve', hash: gate.data.hash } }).code, 'UNAUTHORIZED');
  assert.strictEqual(h.ai('ムニン', 'wk_resume', { scope: 'global' }).code, 'FORBIDDEN_AI_KEY');
});

check('4) 承認後に中身を変えるとwk_claim拒否・content未指定拒否・2回目のwk_claimも拒否', function () {
  var subA = h.owner('wk_submit', { unit_id: 'u_ikkatsu', body: '【架空】改ざん検知試験A' });
  h.ai('ムニン', 'wk_route', { request_id: subA.data.request.id, assignee: 'フギン' });
  var gateA = h.ai('フギン', 'wk_gate', {
    request_id: subA.data.request.id, kind: 'deploy', target: 'pwa-test-A',
    what_changes: 'Aの変更', audit_result: '監査OK', rollback: 'git revert A', content: 'release-bundle-v1'
  });
  assert.strictEqual(h.owner('wk_decide', { approval_id: gateA.data.approval_id, decision: 'approve', hash: 'wrong' }).code, 'HASH_MISMATCH');
  assert.strictEqual(h.owner('wk_decide', { approval_id: gateA.data.approval_id, decision: 'approve', hash: gateA.data.hash }).ok, true);

  // content も content_hash も送らない受領は必ず拒否
  var noContent = h.ai('フギン', 'wk_claim', { approval_id: gateA.data.approval_id });
  assert.strictEqual(noContent.ok, false);
  assert.strictEqual(noContent.code, 'CONTENT_REQUIRED');

  // 承認後に中身を変えると拒否＋無効化
  var tampered = h.ai('フギン', 'wk_claim', { approval_id: gateA.data.approval_id, content: 'release-bundle-v2-tampered' });
  assert.strictEqual(tampered.ok, false);
  assert.strictEqual(tampered.code, 'CONTENT_CHANGED');

  // 正常カードB: content_hash 指定で1回目受領成功、2回目拒否
  var subB = h.owner('wk_submit', { unit_id: 'u_ikkatsu', body: '【架空】1回限り受領試験B' });
  h.ai('ムニン', 'wk_route', { request_id: subB.data.request.id, assignee: 'フギン' });
  var gateB = h.ai('フギン', 'wk_gate', {
    request_id: subB.data.request.id, kind: 'deploy', target: 'pwa-test-B',
    what_changes: 'Bの変更', audit_result: '監査OK', rollback: 'git revert B', content: 'release-bundle-B'
  });
  assert.strictEqual(h.owner('wk_decide', { approval_id: gateB.data.approval_id, decision: 'approve', hash: gateB.data.hash }).ok, true);
  assert.strictEqual(h.ai('ムニン', 'wk_claim', { approval_id: gateB.data.approval_id, content: 'release-bundle-B' }).code, 'FORBIDDEN_ROLE');

  var c1 = h.ai('フギン', 'wk_claim', { approval_id: gateB.data.approval_id, content_hash: gateB.data.content_hash });
  assert.strictEqual(c1.ok, true);
  assert.strictEqual(c1.data.claimed, true);
  // 使用済みになったメタプロパティは掃除される
  assert.strictEqual(h.g.props['WORK_GATE_META_' + gateB.data.approval_id], undefined);

  var c2 = h.ai('フギン', 'wk_claim', { approval_id: gateB.data.approval_id, content: 'release-bundle-B' });
  assert.strictEqual(c2.ok, false);
  assert.strictEqual(c2.code, 'ALREADY_USED');
});

check('5) 同じ依頼を2回開始するとその単位だけ止まり、再開で開始回数がリセットされる', function () {
  var sub1 = h.owner('wk_submit', { unit_id: 'u_textbook', body: '【架空】2回開始テスト対象' });
  var subOther = h.owner('wk_submit', { unit_id: 'u_materials', body: '【架空】別単位は動き続ける' });

  // 1回目開始
  var n1 = h.ai('フギン', 'wk_next', { request_id: sub1.data.request.id, start: true });
  assert.strictEqual(n1.data.items.length, 1);
  assert.strictEqual(n1.data.items[0].start_count, 1);

  // 2回目開始 → u_textbook のみ停止
  var n2 = h.ai('フギン', 'wk_next', { request_id: sub1.data.request.id, start: true });
  assert.strictEqual(n2.data.stopped, true);
  assert.strictEqual(n2.data.items.length, 0);
  assert.strictEqual(n2.data.stopped_units[0].unit_id, 'u_textbook');

  // 別単位（u_materials）は動き続ける
  assert.strictEqual(h.ai('フギン', 'wk_next', { request_id: subOther.data.request.id, start: true }).data.items.length, 1);
  assert.strictEqual(h.owner('wk_unit', { unit_id: 'u_textbook' }).data.unit.status, '停止');
  assert.strictEqual(h.owner('wk_unit', { unit_id: 'u_materials' }).data.unit.status, '稼働');

  // 本人が再開 → 開始回数が 0 へリセットされ、再度の1回目開始が通る
  assert.strictEqual(h.owner('wk_resume', { unit_id: 'u_textbook' }).ok, true);
  var afterResume = h.ai('フギン', 'wk_next', { request_id: sub1.data.request.id, start: true });
  assert.strictEqual(afterResume.data.stopped, false);
  assert.strictEqual(afterResume.data.items.length, 1);
  assert.strictEqual(afterResume.data.items[0].start_count, 1);
});

check('6) ダミー個人情報送信で全体停止（wk_memory停止・進捗ファイル反映）し本人だけ再開可', function () {
  var sub = h.owner('wk_submit', { unit_id: 'u_board', body: '【架空】個人情報遮断テスト' });
  h.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'フギン' });

  var piiRep = h.ai('フギン', 'wk_report', {
    request_id: sub.data.request.id,
    result: '氏名: テスト花子 / 電話: 090-0000-0000 / メール: dummy.user@example.test / 学籍番号: S0000001'
  });
  assert.strictEqual(piiRep.ok, false);
  assert.strictEqual(piiRep.stopped, true);
  assert.strictEqual(piiRep.scope, 'global');
  assert.strictEqual(piiRep.code, 'PII_DETECTED');

  // Discord通知に個人情報が含まれない
  var lastDiscord = h.discordPosts[h.discordPosts.length - 1];
  assert.strictEqual(lastDiscord.payload.content.indexOf('dummy.user@example.test'), -1);
  assert.strictEqual(lastDiscord.payload.content.indexOf('090-0000-0000'), -1);

  // 進捗ファイルに全体停止が反映されている
  assert.ok(h.progressContent('u_board').indexOf('現在の状態: 全体停止') >= 0, '全体停止が進捗ファイルへ反映されること');

  // 全体停止中は wk_next / wk_memory ともに停止
  assert.strictEqual(h.ai('ムニン', 'wk_next', {}).data.stopped, true);
  assert.strictEqual(h.ai('ムニン', 'wk_memory', { unit_id: 'u_board', summary: '停止中の書込テスト', body: 'NG' }).code, 'GLOBAL_STOPPED');

  // AI鍵で wk_resume 拒否、本人のみ再開可
  assert.strictEqual(h.ai('フギン', 'wk_resume', { scope: 'global' }).code, 'FORBIDDEN_AI_KEY');
  var ownerResume = h.owner('wk_resume', { scope: 'global' });
  assert.strictEqual(ownerResume.ok, true);
  assert.strictEqual(ownerResume.data.global_stop.active, false);
  assert.strictEqual(h.progressContent('u_board').indexOf('現在の状態: 全体停止'), -1, '再開後は進捗ファイルの現在状態から全体停止表記が解除されること');
});

check('7) 強さ検算: S=0.237（小数第3位まで・同日重複排除・未計測表示）', function () {
  var h7 = makeWorkHarness('2026-12-31T12:00:00+09:00');
  h7.ctx.wkInit();
  var sh = h7.getSpreadsheet().getSheetByName('記憶使用');
  sh.appendRow(['2026-12-31', 'AI-A', 'M1', 'REQ-T1']);
  sh.appendRow(['2026-12-31', 'AI-A', 'M1', 'REQ-T2']);
  sh.appendRow(['2026-12-28', 'AI-A', 'M1', 'REQ-T3']);
  sh.appendRow(['2026-12-30', 'AI-A', 'M2', 'REQ-T4']);
  sh.appendRow(['2026-12-29', 'AI-B', 'M1', 'REQ-T5']);
  sh.appendRow(['2026-12-31', 'AI-B', 'M3', 'REQ-T6']);

  var graph = h7.owner('wk_graph', { today: '2026-12-31' });
  var edge = graph.data.ai_edges.filter(function (e) {
    return (e.a === 'AI-A' && e.b === 'AI-B') || (e.a === 'AI-B' && e.b === 'AI-A');
  })[0];
  assert.strictEqual(edge.measured, true);
  assert.strictEqual(edge.strength, 0.237);
  assert.strictEqual(edge.label, '0.237');

  var hEmpty = makeWorkHarness('2026-12-31T12:00:00+09:00');
  hEmpty.ctx.wkInit();
  var gEmpty = hEmpty.owner('wk_graph', { today: '2026-12-31' });
  assert.strictEqual(gEmpty.data.measured, false);
  assert.ok(gEmpty.data.ai_edges.every(function (e) { return e.measured === false && e.strength === null && e.label === '未計測'; }));
});

check('8) 進捗ファイルが状態変更ごとに更新', function () {
  var h8 = makeWorkHarness('2026-12-31T09:00:00+09:00');
  h8.ctx.wkInit();
  var sub = h8.owner('wk_submit', { unit_id: 'u_board', body: '【架空】進捗更新テスト' });
  assert.ok(h8.progressContent('u_board').indexOf('現在の状態: 振り分け待ち') >= 0);

  h8.advanceMin(5);
  h8.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'フギン' });
  assert.ok(h8.progressContent('u_board').indexOf('現在の状態: 作業中') >= 0);

  h8.advanceMin(5);
  h8.ai('フギン', 'wk_report', { request_id: sub.data.request.id, result: '【架空】完了報告' });
  assert.ok(h8.progressContent('u_board').indexOf('現在の状態: 確認中') >= 0);

  h8.advanceMin(5);
  h8.ai('フギン', 'wk_verify', { request_id: sub.data.request.id, pass: true });
  var md4 = h8.progressContent('u_board');
  assert.ok(md4.indexOf('現在の状態: 完了') >= 0);
  assert.ok(md4.indexOf('更新時刻: 2026-12-31T09:15:00+09:00') >= 0);
});

// ------------------------------------------------------------
// レビュー必須修正の防御検証（防御を外したら必ず落ちる試験群）
// ------------------------------------------------------------
check('防御1) 期限切れ・未承認・停止中・台帳改ざん（期限/種類）・依頼本文変更の受領拒否', function () {
  var hd = makeWorkHarness('2026-12-31T10:00:00+09:00');
  hd.ctx.wkInit();

  // (a) 未承認カードの wk_claim → 拒否
  var s1 = hd.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】未承認テスト' });
  var g1 = hd.ai('フギン', 'wk_gate', {
    request_id: s1.data.request.id, kind: 'deploy', target: 't1',
    what_changes: 'c1', audit_result: 'a1', rollback: 'r1', content: 'p1'
  });
  assert.strictEqual(hd.ai('フギン', 'wk_claim', { approval_id: g1.data.approval_id, content: 'p1' }).code, 'NOT_APPROVED');

  // (b) 期限切れカード（24時間超）の wk_claim → 拒否
  assert.strictEqual(hd.owner('wk_decide', { approval_id: g1.data.approval_id, decision: 'approve', hash: g1.data.hash }).ok, true);
  hd.advanceMin(24 * 60 + 5);
  assert.strictEqual(hd.ai('フギン', 'wk_claim', { approval_id: g1.data.approval_id, content: 'p1' }).code, 'EXPIRED');

  // (c) 停止中（全体停止 / 単位停止）の wk_claim → 拒否
  hd.setNow('2026-12-31T10:00:00+09:00');
  var s2 = hd.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】停止中受領テスト' });
  var g2 = hd.ai('フギン', 'wk_gate', {
    request_id: s2.data.request.id, kind: 'deploy', target: 't2',
    what_changes: 'c2', audit_result: 'a2', rollback: 'r2', content: 'p2'
  });
  assert.strictEqual(hd.owner('wk_decide', { approval_id: g2.data.approval_id, decision: 'approve', hash: g2.data.hash }).ok, true);
  hd.owner('wk_stop', { scope: 'global', reason: 'テスト全体停止' });
  assert.strictEqual(hd.ai('フギン', 'wk_claim', { approval_id: g2.data.approval_id, content: 'p2' }).code, 'GLOBAL_STOPPED');
  hd.owner('wk_resume', { scope: 'global' });
  hd.owner('wk_stop', { scope: 'unit', unit_id: 'u_lms', reason: 'テスト単位停止' });
  assert.strictEqual(hd.ai('フギン', 'wk_claim', { approval_id: g2.data.approval_id, content: 'p2' }).code, 'UNIT_STOPPED');
  hd.owner('wk_resume', { unit_id: 'u_lms' });

  // (d) 承認シートの期限を直接改ざん → HASH_MISMATCH で拒否
  var apSh = hd.getSpreadsheet().getSheetByName('承認');
  var targetRow = apSh._rows.find(function (r) { return r[0] === g2.data.approval_id; });
  targetRow[9] = '2027-01-10T10:00:00+09:00'; // 期限を勝手に延長
  assert.strictEqual(hd.ai('フギン', 'wk_claim', { approval_id: g2.data.approval_id, content: 'p2' }).code, 'HASH_MISMATCH');

  // (e) 依頼本文を承認後にシート上で直接変更 → CONTENT_CHANGED で拒否
  var s3 = hd.owner('wk_submit', { unit_id: 'u_materials', body: '【架空】元の依頼本文' });
  var g3 = hd.ai('フギン', 'wk_gate', {
    request_id: s3.data.request.id, kind: 'deploy', target: 't3',
    what_changes: 'c3', audit_result: 'a3', rollback: 'r3', content: 'p3'
  });
  assert.strictEqual(hd.owner('wk_decide', { approval_id: g3.data.approval_id, decision: 'approve', hash: g3.data.hash }).ok, true);
  var reqSh = hd.getSpreadsheet().getSheetByName('依頼');
  var reqRow = reqSh._rows.find(function (r) { return r[0] === s3.data.request.id; });
  reqRow[2] = '【架空】承認後に改ざんされた依頼本文';
  assert.strictEqual(hd.ai('フギン', 'wk_claim', { approval_id: g3.data.approval_id, content: 'p3' }).code, 'CONTENT_CHANGED');
});

check('防御2) LockService失敗・flush順・文字列固定書式・数式無害化・100%保持', function () {
  var hl = makeWorkHarness('2026-12-31T10:00:00+09:00');
  hl.ctx.wkInit();
  // ロック取得→flush→ロック解放の順序を確認
  var last3 = hl.lockEvents.slice(-3);
  assert.deepStrictEqual(last3, ['lock', 'flush', 'unlock']);

  // ロック失敗時はシートに書き込まず LOCK_BUSY で落ちる
  var beforeRows = hl.getSpreadsheet().getSheetByName('依頼').getLastRow();
  hl.ctx.__lockBusy = true;
  var busyRes = hl.owner('wk_submit', { unit_id: 'u_lms', body: 'ロック競合テスト' });
  assert.strictEqual(busyRes.ok, false);
  assert.strictEqual(busyRes.code, 'LOCK_BUSY');
  assert.strictEqual(hl.getSpreadsheet().getSheetByName('依頼').getLastRow(), beforeRows);
  hl.ctx.__lockBusy = false;

  // 数式無害化と 100% 保持・setNumberFormat('@')
  var fRes = hl.owner('wk_submit', { unit_id: 'u_lms', body: '=IMPORTXML("https://x.test","//a")', next_step: '進捗100%' });
  assert.strictEqual(fRes.ok, true);
  var rRow = hl.getSpreadsheet().getSheetByName('依頼')._rows.slice(-1)[0];
  assert.strictEqual(rRow[2], "'=IMPORTXML(\"https://x.test\",\"//a\")");
  assert.strictEqual(rRow[5], '進捗100%');
  assert.ok(hl.formatCalls.some(function (fc) { return fc.sheet === '依頼' && fc.fmt === '@'; }));
});

check('防御3) 状態・担当者チェック（AIが承認待ち・却下済み・他AI担当を動かせない）', function () {
  var hs = makeWorkHarness('2026-12-31T10:00:00+09:00');
  hs.ctx.wkInit();

  var sub = hs.owner('wk_submit', { unit_id: 'u_work_layer', body: '【架空】状態遷移ガード試験' });
  // 振り分け待ち中に report / verify / gate は不可
  assert.strictEqual(hs.ai('Claude', 'wk_report', { request_id: sub.data.request.id, result: '先走り' }).code, 'INVALID_STATE');
  assert.strictEqual(hs.ai('フギン', 'wk_verify', { request_id: sub.data.request.id, pass: true }).code, 'INVALID_STATE');
  assert.strictEqual(hs.ai('Claude', 'wk_gate', { request_id: sub.data.request.id, kind: 'deploy', target: 't', what_changes: 'c', audit_result: 'a', rollback: 'r' }).code, 'INVALID_STATE');

  // Claude へ振り分け後、別AI（Antigravity）の wk_report は不可、ムニンの再振り分けも不可
  hs.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'Claude' });
  assert.strictEqual(hs.ai('Antigravity', 'wk_report', { request_id: sub.data.request.id, result: '他AI報告' }).code, 'FORBIDDEN_ASSIGNEE');
  assert.strictEqual(hs.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'フギン' }).code, 'INVALID_STATE');

  // 承認待ち（あなた待ち）中は wk_report / wk_verify / wk_route / wk_gate すべて不可
  var g = hs.ai('Claude', 'wk_gate', { request_id: sub.data.request.id, kind: 'deploy', target: 't', what_changes: 'c', audit_result: 'a', rollback: 'r', content: 'v1' });
  assert.strictEqual(g.ok, true);
  assert.strictEqual(hs.ai('Claude', 'wk_report', { request_id: sub.data.request.id, result: '承認待ち上書き' }).code, 'INVALID_STATE');
  assert.strictEqual(hs.ai('フギン', 'wk_verify', { request_id: sub.data.request.id, pass: true }).code, 'INVALID_STATE');
  assert.strictEqual(hs.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'フギン' }).code, 'INVALID_STATE');

  // 却下済み（完了）後も wk_report / wk_verify / wk_route すべて不可
  assert.strictEqual(hs.owner('wk_decide', { approval_id: g.data.approval_id, decision: 'reject', hash: g.data.hash }).ok, true);
  assert.strictEqual(hs.ai('Claude', 'wk_report', { request_id: sub.data.request.id, result: '却下後復活' }).code, 'INVALID_STATE');
  assert.strictEqual(hs.ai('フギン', 'wk_verify', { request_id: sub.data.request.id, pass: true }).code, 'INVALID_STATE');
  assert.strictEqual(hs.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'Claude' }).code, 'INVALID_STATE');
});

check('防御4) PII全入口・全欄検査、精度改善（見逃し・誤検知防止）、承認済みsend回避防止', function () {
  var hp = makeWorkHarness('2026-12-31T10:00:00+09:00');
  hp.ctx.wkInit();

  // 正検知（見逃してはいけないケース）
  var mustDetect = [
    '連絡先 ０９０－１２３４－５６７８',
    '電話 090 1234 5678',
    '国際番号 +81-90-1234-5678',
    '届け先 渋谷区神南1-2-3',
    '氏名 山田太郎',
    '学籍番号 S20260001'
  ];
  mustDetect.forEach(function (txt) {
    assert.ok(hp.ctx.wkDetectPii_(txt), 'PII検知漏れ: ' + txt);
  });

  // 非検知（誤検知してはいけないケース）
  var mustAllow = [
    '変更しました\nCo-Authored-By: Claude Opus 4 <noreply@anthropic.com>',
    'ファイル名 backup_20261231_093000.json を確認',
    '連絡先: なし / 氏名: なし / 住所: 未設定'
  ];
  mustAllow.forEach(function (txt) {
    assert.strictEqual(hp.ctx.wkDetectPii_(txt), '', 'PII誤検知: ' + txt);
  });

  // wk_report の next_step に PII → 全体停止
  var r1 = hp.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】next_step PII試験' });
  var rep1 = hp.ai('フギン', 'wk_report', { request_id: r1.data.request.id, result: 'OK', next_step: '渋谷区神南1-2-3へ確認' });
  assert.strictEqual(rep1.code, 'PII_DETECTED');
  hp.owner('wk_resume', { scope: 'global' });

  // wk_gate の target に PII → Discord送信前に全体停止（生PIIはDiscordへ飛ばない）
  var gPii = hp.ai('フギン', 'wk_gate', {
    request_id: r1.data.request.id, kind: 'send', target: '０９０－１２３４－５６７８宛て',
    what_changes: '案内', audit_result: 'OK', rollback: '訂正'
  });
  assert.strictEqual(gPii.code, 'PII_DETECTED');
  assert.ok(hp.discordPosts.every(function (d) { return d.payload.content.indexOf('０９０') === -1; }));
  hp.owner('wk_resume', { scope: 'global' });

  // wk_verify の next_step に PII → Discord送信前に全体停止
  assert.strictEqual(hp.ai('フギン', 'wk_report', { request_id: r1.data.request.id, result: '正常結果' }).ok, true);
  var vPii = hp.ai('フギン', 'wk_verify', { request_id: r1.data.request.id, pass: true, needs_owner: true, next_step: '氏名 山田太郎 に確認' });
  assert.strictEqual(vPii.code, 'PII_DETECTED');
  assert.ok(hp.discordPosts.every(function (d) { return d.payload.content.indexOf('山田太郎') === -1; }));
  hp.owner('wk_resume', { scope: 'global' });

  // 承認済み send を別依頼や別内容（PII差し替え）に悪用 → 拒否＋全体停止
  var rSend = hp.owner('wk_submit', { unit_id: 'u_materials', body: '【架空】send承認試験' });
  var gSend = hp.ai('フギン', 'wk_gate', {
    request_id: rSend.data.request.id, kind: 'send', target: '案内通知',
    what_changes: '定型案内送信', audit_result: 'OK', rollback: '訂正送信', content: '定型の安全な本文のみ'
  });
  assert.strictEqual(hp.owner('wk_decide', { approval_id: gSend.data.approval_id, decision: 'approve', hash: gSend.data.hash }).ok, true);
  var rOther = hp.owner('wk_submit', { unit_id: 'u_textbook', body: '【架空】別依頼' });
  var bypassAttempt = hp.ai('フギン', 'wk_report', {
    request_id: rOther.data.request.id,
    approval_id: gSend.data.approval_id,
    result: '横流し +81-90-1234-5678'
  });
  assert.strictEqual(bypassAttempt.code, 'PII_DETECTED');
});

check('防御5) 引数なしAI鍵発行関数・通知済みプロパティ上限掃除・検証不合格3回停止・会議欠損停止', function () {
  var hx = makeWorkHarness('2026-12-31T08:00:00+09:00');
  delete hx.g.props['WORK_KEY_GROK'];
  var kRes = hx.ctx.wkSetupAiKeyGrok();
  assert.strictEqual(kRes.ok, true);
  assert.strictEqual(kRes.prop, 'WORK_KEY_GROK');
  assert.ok(hx.g.props['WORK_KEY_GROK'].length >= 32);

  hx.ctx.wkInit();

  // 検証不合格3回連続 → 単位停止
  var rFail = hx.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】3回不合格テスト' });
  for (var k = 1; k <= 3; k++) {
    assert.strictEqual(hx.ai('フギン', 'wk_report', { request_id: rFail.data.request.id, result: '試行' + k }).ok, true);
    var v = hx.ai('フギン', 'wk_verify', { request_id: rFail.data.request.id, pass: false, reason: '不足' + k });
    assert.strictEqual(v.data.stopped, k === 3);
  }
  assert.strictEqual(hx.owner('wk_unit', { unit_id: 'u_lms' }).data.unit.status, '停止');

  // 会議欠損 → u_meeting 停止
  assert.strictEqual(hx.ai('フギン', 'wk_missing', { meeting_id: 'M-999', reason: 'Claude応答欠損' }).ok, true);
  assert.strictEqual(hx.owner('wk_unit', { unit_id: 'u_meeting' }).data.unit.status, '停止');

  // 30分超振り分け待ち通知 → 振り分け後は WORK_OVERDUE_NOTIFIED から掃除される
  var rWait = hx.owner('wk_submit', { unit_id: 'u_grad', body: '【架空】滞留テスト' });
  hx.advanceMin(35);
  hx.owner('wk_home', {});
  var notif1 = JSON.parse(hx.g.props.WORK_OVERDUE_NOTIFIED || '{}');
  assert.ok(notif1[rWait.data.request.id]);
  hx.ai('ムニン', 'wk_route', { request_id: rWait.data.request.id, assignee: 'Claude' });
  hx.owner('wk_home', {});
  var notif2 = JSON.parse(hx.g.props.WORK_OVERDUE_NOTIFIED || '{}');
  assert.strictEqual(notif2[rWait.data.request.id], undefined, '振り分け済みのIDは通知済みプロパティから掃除されること');
});

console.log('\n全 ' + pass + ' 件の作業層 API・防御試験に合格しました');
