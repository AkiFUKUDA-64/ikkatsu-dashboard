// 作業層 API 合格条件 1〜8＋第1回・第2回レビュー全防御検証の自動試験（すべて架空データ・偽GAS環境）
// 実行: node tests/work_layer_test.js
'use strict';
var path = require('path');
var assert = require('assert');
var makeGas = require('./fake_gas').makeGas;

var WORK_JS = path.join(__dirname, '..', 'gas', '作業層.js');

function makeWorkHarness(initialNowIso, opts) {
  opts = opts || {};
  var g = makeGas();
  var ctx = g.ctx;
  var nowMs = Date.parse(initialNowIso || '2026-12-31T10:00:00+09:00');
  var spreadsheets = {};
  var discordPosts = [];
  var lockEvents = [];
  var formatCalls = [];
  var insertRowsCalls = [];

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
    var maxRows = opts.initialMaxRows || 1000;
    return {
      _name: name,
      _rows: rows,
      _setMaxRows: function (n) { maxRows = n; },
      getName: function () { return name; },
      getLastRow: function () { return rows.length; },
      getMaxRows: function () { return maxRows; },
      insertRowsAfter: function (after, howMany) {
        insertRowsCalls.push({ sheet: name, after: after, howMany: howMany });
        maxRows += howMany;
      },
      appendRow: function (arr) { rows.push(arr.slice()); },
      getRange: function (r, c, numR, numC) {
        if (r + numR - 1 > maxRows) {
          throw new Error('Sheet row out of bounds: ' + (r + numR - 1) + ' > maxRows(' + maxRows + ')');
        }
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
    fetch: function (url, opts2) {
      discordPosts.push({ url: url, payload: JSON.parse(opts2.payload) });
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
    discordPosts: discordPosts, lockEvents: lockEvents, formatCalls: formatCalls, insertRowsCalls: insertRowsCalls,
    setNow: function (iso) { nowMs = Date.parse(iso); },
    advanceMin: function (m) { nowMs += m * 60000; },
    getSpreadsheet: function () { return spreadsheets[g.props.WORK_SHEET_ID]; },
    ss: function () { return spreadsheets[g.props.WORK_SHEET_ID]; },
    rows: function (name) { return ctx.wkReadRows_(spreadsheets[g.props.WORK_SHEET_ID], name); },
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
check('1) ソロ指示が担当へ直接入る（一覧取得は何回しても止まらない・未開始報告は拒否）', function () {
  var memRes = h.ai('ムニン', 'wk_memory', { unit_id: 'u_lms', summary: 'LMS同期は60分周期で動かす', body: '架空記憶' });
  assert.strictEqual(memRes.ok, true);

  var sub = h.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】ソロ指示テスト：課題同期の動作確認' });
  assert.strictEqual(sub.data.request.status, '作業中');
  assert.strictEqual(sub.data.request.assignee, 'フギン');

  for (var k = 0; k < 3; k++) {
    var listRes = h.ai('フギン', 'wk_next', { request_id: sub.data.request.id });
    assert.strictEqual(listRes.data.mode, 'list');
    assert.strictEqual(listRes.data.items[0].start_count, 0);
  }
  // start:true 未呼び出しでの wk_report は NOT_STARTED で拒否
  assert.strictEqual(h.ai('フギン', 'wk_report', { request_id: sub.data.request.id, result: '未開始報告' }).code, 'NOT_STARTED');

  var startRes = h.ai('フギン', 'wk_next', { request_id: sub.data.request.id, start: true });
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
  assert.strictEqual(h.ai('ムニン', 'wk_next', { request_id: sub.data.request.id }).data.items.length, 1);
  assert.strictEqual(h.ai('Claude', 'wk_next', { request_id: sub.data.request.id }).data.items.length, 0);
  assert.strictEqual(h.ai('フギン', 'wk_route', { request_id: sub.data.request.id, assignee: 'Claude' }).code, 'FORBIDDEN_ROLE');
  assert.strictEqual(h.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'Claude' }).ok, true);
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

check('4) deploy中身必須・content/hash不一致拒否・承認後改変拒否・2回目受領拒否', function () {
  var subA = h.owner('wk_submit', { unit_id: 'u_ikkatsu', body: '【架空】改ざん検知試験A' });
  h.ai('ムニン', 'wk_route', { request_id: subA.data.request.id, assignee: 'フギン' });

  // deploy は content なし・空文字で発行不可
  assert.strictEqual(h.ai('フギン', 'wk_gate', {
    request_id: subA.data.request.id, kind: 'deploy', target: 't', what_changes: 'c', audit_result: 'a', rollback: 'r'
  }).code, 'CONTENT_REQUIRED');
  assert.strictEqual(h.ai('フギン', 'wk_gate', {
    request_id: subA.data.request.id, kind: 'deploy', target: 't', what_changes: 'c', audit_result: 'a', rollback: 'r', content: ''
  }).code, 'CONTENT_REQUIRED');

  var gateA = h.ai('フギン', 'wk_gate', {
    request_id: subA.data.request.id, kind: 'deploy', target: 'pwa-test-A',
    what_changes: 'Aの変更', audit_result: '監査OK', rollback: 'git revert A', content: 'release-bundle-v1'
  });
  assert.strictEqual(gateA.data.has_content, true);
  assert.strictEqual(h.owner('wk_decide', { approval_id: gateA.data.approval_id, decision: 'approve', hash: gateA.data.hash }).ok, true);

  // content 未指定・空文字は拒否
  assert.strictEqual(h.ai('フギン', 'wk_claim', { approval_id: gateA.data.approval_id }).code, 'CONTENT_REQUIRED');
  assert.strictEqual(h.ai('フギン', 'wk_claim', { approval_id: gateA.data.approval_id, content: '' }).code, 'CONTENT_REQUIRED');

  // 正しい content_hash に改変 content を添えても拒否（すり抜け防止）
  assert.strictEqual(h.ai('フギン', 'wk_claim', {
    approval_id: gateA.data.approval_id, content_hash: gateA.data.content_hash, content: 'tampered-body'
  }).code, 'CONTENT_HASH_MISMATCH');

  // 承認後に中身を変えて受領 → 無効化拒否
  assert.strictEqual(h.ai('フギン', 'wk_claim', { approval_id: gateA.data.approval_id, content: 'release-bundle-v2-tampered' }).code, 'CONTENT_CHANGED');

  // 正常カードB: 1回目受領成功、2回目拒否
  var subB = h.owner('wk_submit', { unit_id: 'u_ikkatsu', body: '【架空】1回限り受領試験B' });
  h.ai('ムニン', 'wk_route', { request_id: subB.data.request.id, assignee: 'フギン' });
  var gateB = h.ai('フギン', 'wk_gate', {
    request_id: subB.data.request.id, kind: 'deploy', target: 'pwa-test-B',
    what_changes: 'Bの変更', audit_result: '監査OK', rollback: 'git revert B', content: 'release-bundle-B'
  });
  assert.strictEqual(h.owner('wk_decide', { approval_id: gateB.data.approval_id, decision: 'approve', hash: gateB.data.hash }).ok, true);
  assert.strictEqual(h.ai('フギン', 'wk_claim', { approval_id: gateB.data.approval_id, content: 'release-bundle-B', content_hash: gateB.data.content_hash }).data.claimed, true);
  assert.strictEqual(h.ai('フギン', 'wk_claim', { approval_id: gateB.data.approval_id, content: 'release-bundle-B' }).code, 'ALREADY_USED');
});

check('5) 同じ依頼を2回開始するとその単位だけ止まる＋単位再開／全体再開の両方で作業中開始回数リセット', function () {
  var h5 = makeWorkHarness('2026-12-31T10:00:00+09:00');
  h5.ctx.wkInit();
  var s1 = h5.owner('wk_submit', { unit_id: 'u_textbook', body: '【架空】2回開始テスト対象' });
  var s2 = h5.owner('wk_submit', { unit_id: 'u_materials', body: '【架空】別単位は動き続ける' });

  assert.strictEqual(h5.ai('フギン', 'wk_next', { request_id: s1.data.request.id, start: true }).data.items[0].start_count, 1);
  var n2 = h5.ai('フギン', 'wk_next', { request_id: s1.data.request.id, start: true });
  assert.strictEqual(n2.data.stopped, true);
  assert.strictEqual(n2.data.stopped_units[0].unit_id, 'u_textbook');

  // 別単位（u_materials）で1回開始しておく（状態は「作業中」・開始回数 1）
  assert.strictEqual(h5.ai('フギン', 'wk_next', { request_id: s2.data.request.id, start: true }).data.items[0].start_count, 1);

  // 単位再開で「停止」だけでなく「作業中」の依頼も開始回数が 0 に戻る
  assert.strictEqual(h5.owner('wk_resume', { unit_id: 'u_materials' }).ok, true);
  assert.strictEqual(h5.owner('wk_unit', { unit_id: 'u_materials' }).data.requests[0].start_count, 0);
  // 再度1回開始できる
  assert.strictEqual(h5.ai('フギン', 'wk_next', { request_id: s2.data.request.id, start: true }).data.items[0].start_count, 1);

  // 全体停止 → 全体再開でも「作業中」の開始回数が 0 に戻る
  h5.owner('wk_stop', { scope: 'global', reason: 'テスト全体停止' });
  h5.owner('wk_resume', { scope: 'global' });
  assert.strictEqual(h5.owner('wk_unit', { unit_id: 'u_materials' }).data.requests[0].start_count, 0);
});

check('6) ダミー個人情報（報告・承認カード発行双方）で全体停止し本人だけ再開可', function () {
  var h6 = makeWorkHarness('2026-12-31T10:00:00+09:00');
  h6.ctx.wkInit();
  var sub = h6.owner('wk_submit', { unit_id: 'u_board', body: '【架空】個人情報遮断テスト' });
  h6.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'フギン' });
  h6.ai('フギン', 'wk_next', { request_id: sub.data.request.id, start: true });

  // wk_report での全体停止
  var piiRep = h6.ai('フギン', 'wk_report', {
    request_id: sub.data.request.id,
    result: '氏名: テスト花子 / 電話: 090-0000-0000 / メール: dummy.user@example.test / 学籍番号: S0000001'
  });
  assert.strictEqual(piiRep.ok, false);
  assert.strictEqual(piiRep.stopped, true);
  assert.strictEqual(piiRep.scope, 'global');
  assert.ok(h6.progressContent('u_board').indexOf('現在の状態: 全体停止') >= 0);
  assert.strictEqual(h6.ai('ムニン', 'wk_memory', { unit_id: 'u_board', summary: '停止中', body: 'NG' }).code, 'GLOBAL_STOPPED');
  assert.strictEqual(h6.ai('フギン', 'wk_resume', { scope: 'global' }).code, 'FORBIDDEN_AI_KEY');
  assert.strictEqual(h6.owner('wk_resume', { scope: 'global' }).ok, true);
  assert.strictEqual(h6.progressContent('u_board').indexOf('現在の状態: 全体停止'), -1);

  // wk_gate での全体停止
  var piiGate = h6.ai('フギン', 'wk_gate', {
    request_id: sub.data.request.id, kind: 'deploy', target: 'deploy',
    what_changes: '変更', audit_result: 'OK', rollback: '戻す', content: 'taro20010405@example.com'
  });
  assert.strictEqual(piiGate.ok, false);
  assert.strictEqual(piiGate.stopped, true);
  assert.strictEqual(piiGate.scope, 'global');
  assert.ok(h6.progressContent('u_board').indexOf('現在の状態: 全体停止') >= 0);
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
  var edge = h7.owner('wk_graph', { today: '2026-12-31' }).data.ai_edges.filter(function (e) {
    return (e.a === 'AI-A' && e.b === 'AI-B') || (e.a === 'AI-B' && e.b === 'AI-A');
  })[0];
  assert.strictEqual(edge.strength, 0.237);
  assert.strictEqual(edge.label, '0.237');
});

check('8) 進捗ファイルが状態変更ごとに更新', function () {
  var h8 = makeWorkHarness('2026-12-31T09:00:00+09:00');
  h8.ctx.wkInit();
  var sub = h8.owner('wk_submit', { unit_id: 'u_board', body: '【架空】進捗更新テスト' });
  assert.ok(h8.progressContent('u_board').indexOf('現在の状態: 振り分け待ち') >= 0);
  h8.advanceMin(5);
  h8.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'フギン' });
  assert.ok(h8.progressContent('u_board').indexOf('現在の状態: 作業中') >= 0);
  h8.ai('フギン', 'wk_next', { request_id: sub.data.request.id, start: true });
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
// 第1回・第2回レビュー必須防御試験（防御を外したら必ず落ちる）
// ------------------------------------------------------------
check('防御A) 台帳「状態」直接書換による無承認受領の遮断＋種類・依頼id・期限・根拠3行の個別改ざん検知', function () {
  // (1) 台帳の「状態」を wk_decide なしで直接「承認済み」へ改ざん → UNVERIFIED_APPROVAL で拒否
  var ha = makeWorkHarness('2026-12-31T10:00:00+09:00');
  ha.ctx.wkInit();
  var s0 = ha.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】直接書換試験' });
  var g0 = ha.ai('フギン', 'wk_gate', {
    request_id: s0.data.request.id, kind: 'deploy', target: 't0',
    what_changes: 'c0', audit_result: 'a0', rollback: 'r0', content: 'p0'
  });
  var apSh0 = ha.getSpreadsheet().getSheetByName('承認');
  apSh0._rows.find(function (r) { return r[0] === g0.data.approval_id; })[8] = '承認済み';
  assert.strictEqual(ha.ai('フギン', 'wk_claim', { approval_id: g0.data.approval_id, content: 'p0' }).code, 'UNVERIFIED_APPROVAL');

  // (2) 種類・依頼id・対象・何が変わるか・監査結果・戻し方・期限を1列ずつ改ざん → すべて HASH_MISMATCH（または FORBIDDEN_KIND）で拒否
  var tamperCols = [
    { col: 1, val: 'REQ-TAMPERED', name: '依頼id', want: 'HASH_MISMATCH' },
    { col: 2, val: 'delete', name: '種類', want: 'FORBIDDEN_KIND' },
    { col: 3, val: '改ざん対象', name: '対象', want: 'HASH_MISMATCH' },
    { col: 4, val: '改ざん変更点', name: '何が変わるか', want: 'HASH_MISMATCH' },
    { col: 5, val: '改ざん監査', name: '監査結果', want: 'HASH_MISMATCH' },
    { col: 6, val: '改ざん戻し方', name: '戻し方', want: 'HASH_MISMATCH' },
    { col: 9, val: '2027-01-10T10:00:00+09:00', name: '期限', want: 'HASH_MISMATCH' }
  ];
  tamperCols.forEach(function (tc) {
    var ht = makeWorkHarness('2026-12-31T10:00:00+09:00');
    ht.ctx.wkInit();
    var st = ht.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】列改ざん:' + tc.name });
    var gt = ht.ai('フギン', 'wk_gate', {
      request_id: st.data.request.id, kind: 'deploy', target: 't',
      what_changes: 'c', audit_result: 'a', rollback: 'r', content: 'p'
    });
    assert.strictEqual(ht.owner('wk_decide', { approval_id: gt.data.approval_id, decision: 'approve', hash: gt.data.hash }).ok, true);
    var sh = ht.getSpreadsheet().getSheetByName('承認');
    sh._rows.find(function (r) { return r[0] === gt.data.approval_id; })[tc.col] = tc.val;
    var res = ht.ai('フギン', 'wk_claim', { approval_id: gt.data.approval_id, content: 'p' });
    assert.strictEqual(res.code, tc.want, tc.name + ' 改ざんは ' + tc.want + ' になるべき (実際: ' + res.code + ')');
  });

  // (3) send→deploy へ種類を昇格改ざんしても HASH_MISMATCH で拒否
  var hKind = makeWorkHarness('2026-12-31T10:00:00+09:00');
  hKind.ctx.wkInit();
  var sk = hKind.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】種類昇格改ざん' });
  var gk = hKind.ai('フギン', 'wk_gate', {
    request_id: sk.data.request.id, kind: 'send', target: 't',
    what_changes: 'c', audit_result: 'a', rollback: 'r', content: 'p'
  });
  assert.strictEqual(hKind.owner('wk_decide', { approval_id: gk.data.approval_id, decision: 'approve', hash: gk.data.hash }).ok, true);
  hKind.getSpreadsheet().getSheetByName('承認')._rows.find(function (r) { return r[0] === gk.data.approval_id; })[2] = 'deploy';
  assert.strictEqual(hKind.ai('フギン', 'wk_claim', { approval_id: gk.data.approval_id, content: 'p' }).code, 'HASH_MISMATCH');
});

check('防御B) PII精度改善（taro20010405/090-2012-1201/080-2005-0101・used_memory_ids・wk_memory.field・誤検知3件修正）', function () {
  var hp = makeWorkHarness('2026-12-31T10:00:00+09:00');
  hp.ctx.wkInit();

  var mustDetect = [
    'taro20010405@example.com',
    '090-2012-1201',
    '080-2005-0101',
    '０９０－１２３４－５６７８',
    '090 1234 5678',
    '+81-90-1234-5678',
    '渋谷区神南1-2-3',
    '東京都渋谷区神南1-2-3',
    '氏名 山田太郎',
    '学籍番号 S20260001',
    'Co-Authored-By: Real User <real.user@example.com>'
  ];
  mustDetect.forEach(function (txt) {
    assert.ok(hp.ctx.wkDetectPii_(txt), 'PII検知漏れ: ' + txt);
  });

  var mustAllow = [
    '株式市場は10-20%下落',
    '住所 の検査を追加',
    '東京都渋谷区の天気',
    'Co-Authored-By: Claude Opus 4 <noreply@anthropic.com>',
    'ファイル backup_20261231_093000.json を確認',
    '連絡先: なし / 氏名: なし / 住所: 未設定'
  ];
  mustAllow.forEach(function (txt) {
    assert.strictEqual(hp.ctx.wkDetectPii_(txt), '', 'PII誤検知: ' + txt);
  });

  // used_memory_ids にメール混入 → 全体停止し進捗ファイルにメールが残らない
  var r1 = hp.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】used_memory_ids試験' });
  hp.ai('フギン', 'wk_next', { request_id: r1.data.request.id, start: true });
  var repLeak = hp.ai('フギン', 'wk_report', {
    request_id: r1.data.request.id, result: '正常', used_memory_ids: ['leak@example.test']
  });
  assert.strictEqual(repLeak.code, 'PII_DETECTED');
  assert.strictEqual(hp.progressContent('u_lms').indexOf('leak@example.test'), -1);
  hp.owner('wk_resume', { scope: 'global' });

  // wk_memory の field に PII → 全体停止
  var memFieldPii = hp.ai('ムニン', 'wk_memory', {
    unit_id: 'u_lms', field: '090-2012-1201', summary: '正常要約', body: '正常本文'
  });
  assert.strictEqual(memFieldPii.code, 'PII_DETECTED');
});

check('防御C) 期限切れカードの復帰経路（本人再作業戻し＋AI再発行）', function () {
  var he = makeWorkHarness('2026-12-31T10:00:00+09:00');
  he.ctx.wkInit();
  // (1) 本人 wk_assign(reopen_expired: true) で期限切れ依頼を振り分け待ちへ戻せる
  var s1 = he.owner('wk_submit', { unit_id: 'u_work_layer', body: '【架空】期限切れ復帰1' });
  he.ai('ムニン', 'wk_route', { request_id: s1.data.request.id, assignee: 'フギン' });
  var g1 = he.ai('フギン', 'wk_gate', {
    request_id: s1.data.request.id, kind: 'deploy', target: 't1',
    what_changes: 'c1', audit_result: 'a1', rollback: 'r1', content: 'v1'
  });
  he.advanceMin(25 * 60);
  var reopened = he.owner('wk_assign', { request_id: s1.data.request.id, reopen_expired: true });
  assert.strictEqual(reopened.ok, true);
  assert.strictEqual(reopened.data.status, '振り分け待ち');
  assert.strictEqual(reopened.data.assignee, 'ムニン');

  // (2) AI wk_gate で期限切れから直接再発行できる
  var s2 = he.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】期限切れ再発行2' });
  var g2 = he.ai('フギン', 'wk_gate', {
    request_id: s2.data.request.id, kind: 'deploy', target: 't2',
    what_changes: 'c2', audit_result: 'a2', rollback: 'r2', content: 'v2'
  });
  he.advanceMin(25 * 60);
  var g2Re = he.ai('フギン', 'wk_gate', {
    request_id: s2.data.request.id, kind: 'deploy', target: 't2-new',
    what_changes: 'c2-new', audit_result: 'a2', rollback: 'r2', content: 'v2-new'
  });
  assert.strictEqual(g2Re.ok, true);
  assert.strictEqual(g2Re.data.reissued, true);
  assert.notStrictEqual(g2Re.data.approval_id, g2.data.approval_id);
});

check('防御D) シート1000行上限自動拡張＋例外時finally flush順＋ロック失敗', function () {
  // maxRows を小さく設定して上限超過書き込み＋wk_claim での不整合なしを確認
  var hm = makeWorkHarness('2026-12-31T10:00:00+09:00', { initialMaxRows: 3 });
  hm.ctx.wkInit();
  assert.ok(hm.insertRowsCalls.length > 0, '上限超過時に insertRowsAfter が呼ばれること');

  // 出来事シートの残行が0の状態で wk_claim しても事前拡張で成功する
  var sm = hm.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】上限境界claim' });
  var gm = hm.ai('フギン', 'wk_gate', {
    request_id: sm.data.request.id, kind: 'deploy', target: 'tm',
    what_changes: 'cm', audit_result: 'am', rollback: 'rm', content: 'pm'
  });
  assert.strictEqual(hm.owner('wk_decide', { approval_id: gm.data.approval_id, decision: 'approve', hash: gm.data.hash }).ok, true);
  var evSh = hm.getSpreadsheet().getSheetByName('出来事');
  evSh._setMaxRows(evSh.getLastRow()); // ちょうど満杯にする
  var claimOk = hm.ai('フギン', 'wk_claim', { approval_id: gm.data.approval_id, content: 'pm' });
  assert.strictEqual(claimOk.ok, true);
  assert.strictEqual(claimOk.data.claimed, true);

  // 例外スロー時（期限切れエラー）でも finally で flush() → unlock の順で呼ばれる
  var sEx = hm.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】例外flush試験' });
  var gEx = hm.ai('フギン', 'wk_gate', {
    request_id: sEx.data.request.id, kind: 'deploy', target: 'tx',
    what_changes: 'cx', audit_result: 'ax', rollback: 'rx', content: 'px'
  });
  hm.advanceMin(25 * 60);
  hm.lockEvents.length = 0;
  var exRes = hm.owner('wk_decide', { approval_id: gEx.data.approval_id, decision: 'approve', hash: gEx.data.hash });
  assert.strictEqual(exRes.code, 'EXPIRED');
  assert.deepStrictEqual(hm.lockEvents, ['lock', 'flush', 'unlock']);

  // ロック競合時は LOCK_BUSY
  hm.ctx.__lockBusy = true;
  assert.strictEqual(hm.owner('wk_submit', { unit_id: 'u_lms', body: 'ロック失敗' }).code, 'LOCK_BUSY');
  hm.ctx.__lockBusy = false;
});

check('防御E) 状態・担当者ガード、数式無害化、引数なし鍵発行、通知済み掃除', function () {
  var hs = makeWorkHarness('2026-12-31T10:00:00+09:00');
  delete hs.g.props['WORK_KEY_GROK'];
  assert.strictEqual(hs.ctx.wkSetupAiKeyGrok().prop, 'WORK_KEY_GROK');
  hs.ctx.wkInit();

  var fRes = hs.owner('wk_submit', { unit_id: 'u_lms', body: '=IMPORTXML("https://x.test","//a")', next_step: '進捗100%' });
  assert.strictEqual(fRes.data.request.body, "'=IMPORTXML(\"https://x.test\",\"//a\")");
  assert.strictEqual(fRes.data.request.next_step, '進捗100%');

  var sub = hs.owner('wk_submit', { unit_id: 'u_work_layer', body: '【架空】状態遷移ガード' });
  hs.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'Claude' });
  var g = hs.ai('Claude', 'wk_gate', {
    request_id: sub.data.request.id, kind: 'send', target: 't',
    what_changes: 'c', audit_result: 'a', rollback: 'r'
  });
  assert.strictEqual(g.data.has_content, false);
  // 承認待ち中に report / verify / route 不可
  assert.strictEqual(hs.ai('Claude', 'wk_report', { request_id: sub.data.request.id, result: 'NG' }).code, 'INVALID_STATE');
  assert.strictEqual(hs.ai('フギン', 'wk_verify', { request_id: sub.data.request.id, pass: true }).code, 'INVALID_STATE');
  assert.strictEqual(hs.ai('ムニン', 'wk_route', { request_id: sub.data.request.id, assignee: 'フギン' }).code, 'INVALID_STATE');
  // 却下済み後も不可
  assert.strictEqual(hs.owner('wk_decide', { approval_id: g.data.approval_id, decision: 'reject', hash: g.data.hash }).ok, true);
  assert.strictEqual(hs.ai('Claude', 'wk_report', { request_id: sub.data.request.id, result: 'NG' }).code, 'INVALID_STATE');
});

check('防御F) content非文字列拒否（[object Object]改変すり抜け防止）', function () {
  var h = makeWorkHarness('2026-12-31T10:00:00+09:00');
  h.ctx.wkInit();
  var sub = h.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】型検査テスト' });
  var rid = sub.data.request.id;

  // wk_gate にオブジェクト・配列・数値を渡すと INVALID_CONTENT_TYPE
  assert.strictEqual(h.ai('フギン', 'wk_gate', {
    request_id: rid, kind: 'deploy', target: 'obj-test',
    what_changes: 'c', audit_result: 'a', rollback: 'r', content: { ver: 1 }
  }).code, 'INVALID_CONTENT_TYPE');
  assert.strictEqual(h.ai('フギン', 'wk_gate', {
    request_id: rid, kind: 'send', target: 'arr-test',
    what_changes: 'c', audit_result: 'a', rollback: 'r', payload: ['a', 'b']
  }).code, 'INVALID_CONTENT_TYPE');
  assert.strictEqual(h.ai('フギン', 'wk_gate', {
    request_id: rid, kind: 'deploy', target: 'num-test',
    what_changes: 'c', audit_result: 'a', rollback: 'r', content: 12345
  }).code, 'INVALID_CONTENT_TYPE');

  // オブジェクト内に PII がある場合は全体停止まで到達する
  var piiObj = h.ai('フギン', 'wk_gate', {
    request_id: rid, kind: 'deploy', target: 'pii-obj',
    what_changes: 'c', audit_result: 'a', rollback: 'r', content: { email: 'leak@example.com' }
  });
  assert.strictEqual(piiObj.code, 'PII_DETECTED');
  assert.strictEqual(h.owner('wk_resume', { scope: 'global' }).ok, true);

  // 正常な文字列 content で発行・承認後、wk_claim に別オブジェクトを渡しても INVALID_CONTENT_TYPE で拒否
  var gOk = h.ai('フギン', 'wk_gate', {
    request_id: rid, kind: 'deploy', target: 'str-ok',
    what_changes: 'c', audit_result: 'a', rollback: 'r', content: 'valid-string-v1'
  });
  assert.strictEqual(gOk.ok, true);
  assert.strictEqual(h.owner('wk_decide', {
    approval_id: gOk.data.approval_id, decision: 'approve', hash: gOk.data.hash
  }).ok, true);
  assert.strictEqual(h.ai('フギン', 'wk_claim', {
    approval_id: gOk.data.approval_id, content: { ver: 2 }
  }).code, 'INVALID_CONTENT_TYPE');
  // 元の正当文字列なら受領可能
  assert.strictEqual(h.ai('フギン', 'wk_claim', {
    approval_id: gOk.data.approval_id, content: 'valid-string-v1'
  }).ok, true);
});

check('防御G) ID欄PII検査（wk_memory id/request_id）と出来事伏せ字（wk_missing meeting_id等）', function () {
  var h = makeWorkHarness('2026-12-31T10:00:00+09:00');
  h.ctx.wkInit();

  // 1) wk_memory の id にメールアドレス → 全体停止＆ファイル未作成＆出来事に生メールなし
  var leakEmail = 'memleak@example.com';
  var m1 = h.ai('ムニン', 'wk_memory', {
    id: leakEmail, unit_id: 'u_lms', summary: '正常要約', body: '正常本文'
  });
  assert.strictEqual(m1.code, 'PII_DETECTED');
  var memFolder = h.ctx.DriveApp.getFolderById(h.g.props['WORK_MEMORY_FOLDER_ID']);
  assert.strictEqual(memFolder.getFilesByName(leakEmail + '.md').hasNext(), false);
  var evs1 = h.rows('出来事');
  assert.ok(evs1.every(function (e) { return JSON.stringify(e).indexOf(leakEmail) < 0; }), '出来事に生メールを残さないこと');
  assert.strictEqual(h.owner('wk_resume', { scope: 'global' }).ok, true);

  // 2) wk_memory の request_id に電話番号 → 全体停止＆出来事に生電話なし
  var leakPhone = '090-1234-5678';
  var m2 = h.ai('ムニン', 'wk_memory', {
    unit_id: 'u_lms', request_id: leakPhone, summary: '正常要約', body: '正常本文'
  });
  assert.strictEqual(m2.code, 'PII_DETECTED');
  var evs2 = h.rows('出来事');
  assert.ok(evs2.every(function (e) { return JSON.stringify(e).indexOf(leakPhone) < 0; }), '出来事に生電話番号を残さないこと');
  assert.strictEqual(h.owner('wk_resume', { scope: 'global' }).ok, true);

  // 3) wk_memory の非PII不正id（パストラバーサル等）→ INVALID_MEMORY_ID
  var mBad = h.ai('ムニン', 'wk_memory', {
    id: '../escape', unit_id: 'u_lms', summary: '正常要約', body: '正常本文'
  });
  assert.strictEqual(mBad.code, 'INVALID_MEMORY_ID');

  // 4) wk_missing の meeting_id に電話番号 → 全体停止＆出来事に伏せ字のみ・生値なし
  var leakMtg = '080-9876-5432';
  var ms = h.ai('フギン', 'wk_missing', { unit_id: 'u_meeting', meeting_id: leakMtg, reason: '欠損' });
  assert.strictEqual(ms.code, 'PII_DETECTED');
  var evs3 = h.rows('出来事');
  var lastEv = evs3[evs3.length - 1];
  assert.strictEqual(lastEv['依頼id'], '[REDACTED]');
  assert.ok(evs3.every(function (e) { return JSON.stringify(e).indexOf(leakMtg) < 0; }), '出来事にmeeting_id生値を残さないこと');
  assert.ok(String(lastEv['何を']).indexOf('電話番号') >= 0);
});

check('防御H) PII判定の後退防止（新規3住所検知・2日付文字列許可）', function () {
  var h = makeWorkHarness('2026-12-31T10:00:00+09:00');
  h.ctx.wkInit();
  [
    '住所は横浜市中区本町1-2-3です',
    'さいたま市浦和区高砂3-1-4',
    'つくば市天王台1-1-1'
  ].forEach(function (s) {
    assert.ok(h.ctx.wkDetectPii_(s), '住所を検知するべき: ' + s);
  });
  [
    '2026-01-05 120件を処理',
    'log-2026-01-02-1030.txt'
  ].forEach(function (s) {
    assert.strictEqual(h.ctx.wkDetectPii_(s), '', '誤検知してはいけない: ' + s);
  });
});

check('防御I) 本人確認待ち完了・無効カード復帰・記憶id原子検証と重複防止', function () {
  var h = makeWorkHarness('2026-12-31T10:00:00+09:00');
  h.ctx.wkInit();

  // 1) wk_verify(needs_owner:true) → あなた待ち → wk_done({request_id}) で完了
  var sub1 = h.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】本人確認待ち完了テスト' });
  var r1 = sub1.data.request.id;
  h.ai('フギン', 'wk_next', { start: true, request_id: r1 });
  // 途中書き込み防止テスト: 2件目の記憶idが不正なら1件目も書かれない
  var badRep = h.ai('フギン', 'wk_report', { request_id: r1, result: '報告', used_memory_ids: ['M001', 'bad/id'] });
  assert.strictEqual(badRep.code, 'INVALID_MEMORY_ID');
  assert.strictEqual(h.rows('記憶使用').length, 0, '不正id混入時に途中書き込みしないこと');

  // 同一呼出内の重複 ['M001', 'M001'] は1件のみ記録
  var okRep1 = h.ai('フギン', 'wk_report', { request_id: r1, result: '報告1', used_memory_ids: ['M001', 'M001'] });
  assert.strictEqual(okRep1.ok, true);
  assert.strictEqual(h.rows('記憶使用').length, 1);

  // 不合格→再開始→同日再報告でも同じ (日付,AI,M001,r1) は二重記録しない
  assert.strictEqual(h.ai('フギン', 'wk_verify', { request_id: r1, pass: false, reason: 'やり直し' }).ok, true);
  h.ai('フギン', 'wk_next', { start: true, request_id: r1 });
  var okRep2 = h.ai('フギン', 'wk_report', { request_id: r1, result: '報告2', used_memory_ids: ['M001'] });
  assert.strictEqual(okRep2.ok, true);
  assert.strictEqual(h.rows('記憶使用').length, 1, '同日再報告で記憶使用が二重記録されないこと');

  var vNeed = h.ai('フギン', 'wk_verify', { request_id: r1, pass: true, needs_owner: true, next_step: '出力を確認してください' });
  assert.strictEqual(vNeed.data.status, 'あなた待ち');
  var doneRes = h.owner('wk_done', { request_id: r1 });
  assert.strictEqual(doneRes.ok, true);
  assert.strictEqual(doneRes.data.status, '完了');

  // 2) needs_owner:true のあなた待ちを wk_assign(reopen:true) で再作業へ戻す経路も確認
  var sub1b = h.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】本人確認待ち戻しテスト' });
  var r1b = sub1b.data.request.id;
  h.ai('フギン', 'wk_next', { start: true, request_id: r1b });
  h.ai('フギン', 'wk_report', { request_id: r1b, result: '完了報告' });
  h.ai('フギン', 'wk_verify', { request_id: r1b, pass: true, needs_owner: true });
  var reopenNeed = h.owner('wk_assign', { request_id: r1b, reopen: true });
  assert.strictEqual(reopenNeed.ok, true);
  assert.strictEqual(reopenNeed.data.status, '作業中');

  // 3) 承認前に台帳改ざん→wk_decideで「無効」→本人戻し(wk_assign)とAI再発行(wk_gate)の両方を確認
  var subInvA = h.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】無効カード本人戻し' });
  var gInvA = h.ai('フギン', 'wk_gate', {
    request_id: subInvA.data.request.id, kind: 'deploy', target: 'inv-a',
    what_changes: 'c', audit_result: 'a', rollback: 'r', content: 'v1'
  });
  var shA = h.ss().getSheetByName('承認');
  var idxA = shA._rows.findIndex(function (row) { return row[0] === gInvA.data.approval_id; });
  shA._rows[idxA][3] = 'tampered-target'; // 承認前に台帳改ざん
  assert.strictEqual(h.owner('wk_decide', {
    approval_id: gInvA.data.approval_id, decision: 'approve', hash: gInvA.data.hash
  }).code, 'HASH_MISMATCH');
  assert.strictEqual(shA._rows[idxA][8], '無効');
  var recOwner = h.owner('wk_assign', { request_id: subInvA.data.request.id, reopen: true });
  assert.strictEqual(recOwner.ok, true);
  assert.strictEqual(recOwner.data.status, '作業中');

  var subInvB = h.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】無効カードAI再発行' });
  var gInvB = h.ai('フギン', 'wk_gate', {
    request_id: subInvB.data.request.id, kind: 'deploy', target: 'inv-b',
    what_changes: 'c', audit_result: 'a', rollback: 'r', content: 'v1'
  });
  var idxB = shA._rows.findIndex(function (row) { return row[0] === gInvB.data.approval_id; });
  shA._rows[idxB][3] = 'tampered-target-b';
  assert.strictEqual(h.owner('wk_decide', {
    approval_id: gInvB.data.approval_id, decision: 'approve', hash: gInvB.data.hash
  }).code, 'HASH_MISMATCH');
  assert.strictEqual(shA._rows[idxB][8], '無効');
  var gReissue = h.ai('フギン', 'wk_gate', {
    request_id: subInvB.data.request.id, kind: 'deploy', target: 'inv-b-v2',
    what_changes: 'c2', audit_result: 'a2', rollback: 'r2', content: 'v2'
  });
  assert.strictEqual(gReissue.ok, true);
  assert.strictEqual(gReissue.data.reissued, true);
});

check('防御J) 受領時（未承認・期限切れ・全体停止・単位停止）と発行・報告時の全体停止ガード', function () {
  var h = makeWorkHarness('2026-12-31T10:00:00+09:00');
  h.ctx.wkInit();
  var sub = h.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】受領・停止ガード確認' });
  var rid = sub.data.request.id;
  h.ai('フギン', 'wk_next', { start: true, request_id: rid });

  // 全体停止中は wk_report / wk_gate が GLOBAL_STOPPED
  assert.strictEqual(h.owner('wk_stop', { scope: 'global', reason: '検査停止' }).ok, true);
  assert.strictEqual(h.ai('フギン', 'wk_report', { request_id: rid, result: 'x' }).code, 'GLOBAL_STOPPED');
  assert.strictEqual(h.ai('フギン', 'wk_gate', {
    request_id: rid, kind: 'deploy', target: 't', what_changes: 'c', audit_result: 'a', rollback: 'r', content: 'p'
  }).code, 'GLOBAL_STOPPED');
  assert.strictEqual(h.owner('wk_resume', { scope: 'global' }).ok, true);

  // 未承認（待ち）カードは wk_claim で NOT_APPROVED
  var g1 = h.ai('フギン', 'wk_gate', {
    request_id: rid, kind: 'deploy', target: 't1', what_changes: 'c', audit_result: 'a', rollback: 'r', content: 'p1'
  });
  assert.strictEqual(h.ai('フギン', 'wk_claim', { approval_id: g1.data.approval_id, content: 'p1' }).code, 'NOT_APPROVED');

  // 承認後、全体停止中は wk_claim で GLOBAL_STOPPED
  assert.strictEqual(h.owner('wk_decide', { approval_id: g1.data.approval_id, decision: 'approve', hash: g1.data.hash }).ok, true);
  assert.strictEqual(h.owner('wk_stop', { scope: 'global', reason: '受領時全体停止' }).ok, true);
  var clGlobal = h.ai('フギン', 'wk_claim', { approval_id: g1.data.approval_id, content: 'p1' });
  assert.strictEqual(clGlobal.code, 'GLOBAL_STOPPED');
  assert.strictEqual(h.owner('wk_resume', { scope: 'global' }).ok, true);

  // 単位停止中は wk_claim で UNIT_STOPPED
  assert.strictEqual(h.owner('wk_stop', { scope: 'unit', unit_id: 'u_lms', reason: '受領時単位停止' }).ok, true);
  var clUnit = h.ai('フギン', 'wk_claim', { approval_id: g1.data.approval_id, content: 'p1' });
  assert.strictEqual(clUnit.code, 'UNIT_STOPPED');
  assert.strictEqual(h.owner('wk_resume', { scope: 'unit', unit_id: 'u_lms' }).ok, true);

  // 承認後に25時間経過したら wk_claim で EXPIRED
  h.advanceMin(25 * 60);
  var clExp = h.ai('フギン', 'wk_claim', { approval_id: g1.data.approval_id, content: 'p1' });
  assert.strictEqual(clExp.code, 'EXPIRED');
});

check('防御K) 日付直後の電話番号検知・誤停止3文通過・使用済み/過去期限切れカードの判定', function () {
  var h = makeWorkHarness('2026-12-31T10:00:00+09:00');
  h.ctx.wkInit();

  // 1) 日付直後の電話番号を見逃さない
  [
    '2026-01-05 090-1234-5678 に連絡',
    '2026-01-05 03-1234-5678',
    '2026/01/05 090-1234-5678',
    '2026-01-05 090 1234 5678'
  ].forEach(function (s) {
    assert.ok(h.ctx.wkDetectPii_(s), '日付直後の電話番号を検知するべき: ' + s);
  });

  // 実API経路でも全体停止し、出来事・進捗ファイル・Discordへ番号が残らない
  var subPii = h.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】日付＋電話検証' });
  var rPii = subPii.data.request.id;
  h.ai('フギン', 'wk_next', { start: true, request_id: rPii });
  var piiRep = h.ai('フギン', 'wk_report', { request_id: rPii, result: '2026-01-05 090-1234-5678 に連絡' });
  assert.strictEqual(piiRep.code, 'PII_DETECTED');
  assert.ok(h.rows('出来事').every(function (e) { return JSON.stringify(e).indexOf('090-1234-5678') < 0; }));
  assert.strictEqual(h.progressContent('u_lms').indexOf('090-1234-5678'), -1);
  assert.ok(h.discordPosts.every(function (d) { return JSON.stringify(d).indexOf('090-1234-5678') < 0; }));
  assert.strictEqual(h.owner('wk_resume', { scope: 'global' }).ok, true);

  // 2) 誤停止解消（日付ログ＋助数詞3文）を通す
  [
    '2026-01-05 120件を処理',
    'log-2026-01-02-1030.txt',
    '処理の区切りを2-3回',
    'テストの市販薬は1-2種',
    '学習区分ごとに1-3件'
  ].forEach(function (s) {
    assert.strictEqual(h.ctx.wkDetectPii_(s), '', '誤検知してはいけない: ' + s);
  });

  // 3) 使用済み承認カードが25時間経過しても expired:false かつ owner_confirm_waiting:true
  var subUsed = h.owner('wk_submit', { unit_id: 'u_materials', body: '【架空】使用済みカード後の本人確認待ち' });
  var rUsed = subUsed.data.request.id;
  var gUsed = h.ai('フギン', 'wk_gate', {
    request_id: rUsed, kind: 'deploy', target: 'used-card',
    what_changes: 'c', audit_result: 'a', rollback: 'r', content: 'v1'
  });
  assert.strictEqual(h.owner('wk_decide', { approval_id: gUsed.data.approval_id, decision: 'approve', hash: gUsed.data.hash }).ok, true);
  assert.strictEqual(h.ai('フギン', 'wk_claim', { approval_id: gUsed.data.approval_id, content: 'v1' }).ok, true);
  h.ai('フギン', 'wk_next', { start: true, request_id: rUsed });
  h.ai('フギン', 'wk_report', { request_id: rUsed, result: 'deploy実行済み' });
  h.ai('フギン', 'wk_verify', { request_id: rUsed, pass: true, needs_owner: true, next_step: '反映結果を確認してください' });
  h.advanceMin(26 * 60);
  var unitRes = h.owner('wk_unit', { unit_id: 'u_materials', request_id: rUsed });
  var reqInfo = unitRes.data.requests.filter(function (x) { return x.id === rUsed; })[0];
  assert.strictEqual(reqInfo.owner_confirm_waiting, true);
  assert.strictEqual(reqInfo.gates[0].status, '使用済み');
  assert.strictEqual(reqInfo.gates[0].expired, false, '使用済みカードは24時間経過後も期限切れにしないこと');
});

check('防御L) 画面hash照合・報告担当AI制限・検証時全体停止ガード', function () {
  var h = makeWorkHarness('2026-12-31T10:00:00+09:00');
  h.ctx.wkInit();

  // 1) 画面hash照合: 不一致・空hashで wk_decide は HASH_MISMATCH を返しカードは「待ち」のまま
  var sub1 = h.owner('wk_submit', { unit_id: 'u_lms', body: '【架空】画面hash照合テスト' });
  var g1 = h.ai('フギン', 'wk_gate', {
    request_id: sub1.data.request.id, kind: 'deploy', target: 'hash-check',
    what_changes: 'c', audit_result: 'a', rollback: 'r', content: 'v1'
  });
  assert.strictEqual(h.owner('wk_decide', {
    approval_id: g1.data.approval_id, decision: 'approve', hash: '0'.repeat(64)
  }).code, 'HASH_MISMATCH');
  assert.strictEqual(h.owner('wk_decide', {
    approval_id: g1.data.approval_id, decision: 'approve', hash: ''
  }).code, 'HASH_MISMATCH');
  var gateRow = h.rows('承認').filter(function (x) { return x.id === g1.data.approval_id; })[0];
  assert.strictEqual(gateRow['状態'], '待ち');

  // 2) 報告できる担当AI確認: Claude担当の作業中依頼をフギン・ムニンが wk_report すると FORBIDDEN_ASSIGNEE
  var sub2 = h.owner('wk_submit', { unit_id: 'u_work_layer', body: '【架空】報告担当AI制限テスト' });
  var r2 = sub2.data.request.id;
  assert.strictEqual(h.ai('ムニン', 'wk_route', { request_id: r2, assignee: 'Claude' }).ok, true);
  assert.strictEqual(h.ai('Claude', 'wk_next', { start: true, request_id: r2 }).ok, true);
  assert.strictEqual(h.ai('フギン', 'wk_report', { request_id: r2, result: '代理報告NG' }).code, 'FORBIDDEN_ASSIGNEE');
  assert.strictEqual(h.ai('ムニン', 'wk_report', { request_id: r2, result: '代理報告NG' }).code, 'FORBIDDEN_ASSIGNEE');
  assert.strictEqual(h.ai('Claude', 'wk_report', { request_id: r2, result: '正規担当報告OK' }).ok, true);

  // 3) 検証時全体停止: 全体停止中はフギンの wk_verify を GLOBAL_STOPPED で拒否し、状態は確認中のまま
  assert.strictEqual(h.owner('wk_stop', { scope: 'global', reason: '検証時全体停止テスト' }).ok, true);
  assert.strictEqual(h.ai('フギン', 'wk_verify', { request_id: r2, pass: true }).code, 'GLOBAL_STOPPED');
  var reqRow = h.rows('依頼').filter(function (x) { return x.id === r2; })[0];
  assert.strictEqual(reqRow['状態'], '確認中');
  assert.strictEqual(h.owner('wk_resume', { scope: 'global' }).ok, true);
  assert.strictEqual(h.ai('フギン', 'wk_verify', { request_id: r2, pass: true }).ok, true);
});

console.log('\n全 ' + pass + ' 件の作業層 API・防御試験に合格しました');
