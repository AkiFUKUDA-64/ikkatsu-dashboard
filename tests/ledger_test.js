// 運用台帳（議題#060）の API 側を偽の Drive で試す：node tests/ledger_test.js
// ・ledger_set：新規作成・rev 衝突・不正な値・秘密値らしき文字列・書き手でない名前を断る
// ・ledger_review：reviewed_at だけ変わる・rev 衝突を断る
// ・ops_view：台帳＋実績＋state を id でつなぐ・台帳にない id を出す
// ・hb：AI管理/ops_hb/hb_textbook.txt に「ISO時刻 ok」1行・hb_ai_tips は14分以上あけて
// ・ops_view の日ごとの回数（ops_view_counts）・書き手の鍵 setupLedgerKeyMuse（偽のプロパティと Drive だけ）
// ・--dump <file> を付けると、画面の試験用に ops_view の結果を JSON で書き出す
'use strict';
var path = require('path');
var fs = require('fs');
var assert = require('assert');
var makeGas = require('./fake_gas').makeGas;

var ROOT = path.join(__dirname, '..');
var API_DIR = process.env.IKKATSU_API_DIR || path.join(ROOT, '..', 'ikkatsu-api');
var LEDGER_SRC = path.join(API_DIR, '運用台帳.js');
if (!fs.existsSync(LEDGER_SRC)) {
  throw new Error('現行の 運用台帳.js が見つかりません: ' + LEDGER_SRC + '（環境変数 IKKATSU_API_DIR で指定可）');
}
var g = makeGas();
g.load(LEDGER_SRC);
var c = g.ctx;
var pass = 0;
function same(a, b, m) { assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), m); }   // vm の中のオブジェクトは JSON で比べる
function ok(name, fn) { fn(); pass++; console.log('  ok  ' + name); }

var MIN = 60000, now = Date.now();
function iso(msAgo) { return c.Utilities.formatDate(new Date(now - msAgo), 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm:ssXXX"); }
function local(msAgo) { return c.Utilities.formatDate(new Date(now - msAgo), 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm:ss"); }   // state の last_run（JST・時差なし）
function day(daysAgo) { return c.Utilities.formatDate(new Date(now - daysAgo * 1440 * MIN), 'Asia/Tokyo', 'yyyy-MM-dd'); }

function proj(id, name, status, kind, extra) {
  var p = {
    id: id, name: name, status: status, kind: kind,
    roles: { design: 'Claude', build: 'Claude Code', run: 'GAS', decide: '本人' },
    runner: '', trigger: '', expected_interval_min: null, max_pending_min: null,
    observe: [], source_of_truth: [{ label: '仕様メモ', where: 'Muse記憶' }], unverified: [],
    reviewed_at: day(1), reviewed_by: 'Claude', retired_at: null, replaced_by: null, note: ''
  };
  Object.keys(extra || {}).forEach(function (k) { p[k] = extra[k]; });
  return p;
}

// 偽の台帳（5種類以上の札が出るように作る）
function fakeLedger() {
  return {
    schema_version: 1,
    settings: { green_factor: 2, late_factor: 4, review_days: 30, notify: true, notify_channel: '課題' },
    projects: [
      proj('lms', '大学課題同期', '稼働', 'scheduled', { roles: { design: 'Gemini', build: 'Antigravity', run: 'GAS', decide: '本人' }, expected_interval_min: 60, observe: [{ type: 'state_last_run', key: 'lms' }], unverified: ['roles.design', 'roles.build'], runner: 'GAS: LMS同期', trigger: '時間主導 約60分ごと' }),
      proj('grad', '院試の日課とチェックイン', '稼働', 'scheduled', { roles: { design: 'Muse', build: 'Muse', run: 'VM', decide: '本人' }, expected_interval_min: 1440, observe: [{ type: 'state_last_run', key: 'grad' }] }),
      proj('sweep', '懸賞運用', '稼働', 'scheduled', { roles: { design: 'Muse', build: 'Muse', run: ['VM', 'Muse'], decide: '本人' }, expected_interval_min: 1440, observe: [{ type: 'state_last_run', key: 'sweep' }] }),
      proj('meal', '週次献立', '稼働', 'scheduled', { expected_interval_min: 10080, observe: [{ type: 'state_last_run', key: 'meal' }], unverified: ['roles.design', 'roles.build', 'roles.run'] }),
      proj('infra', '自動復旧・監視', '稼働', 'scheduled', { roles: { design: 'なし', build: 'Muse', run: ['VM', 'GAS'], decide: '本人' }, expected_interval_min: 15, observe: [{ type: 'heartbeat', key: 'infra' }], unverified: ['expected_interval_min'] }),
      proj('exam_predict', '予想問題', '停止', 'event', { roles: { design: 'なし', build: 'Muse', run: 'VM', decide: '本人' }, expected_interval_min: 30, observe: [{ type: 'heartbeat', key: 'exam_predict' }], note: '学期外は止める' }),
      proj('textbook', '教科書読み取り', '稼働', 'event', { roles: { design: ['Claude', '本人'], build: 'Claude Code', run: ['GAS', 'Gemini'], decide: '本人' }, expected_interval_min: 5, observe: [{ type: 'heartbeat', key: 'textbook' }] }),
      proj('report', 'レポート作成サイクル', '稼働', 'event', { roles: { design: ['Claude', 'Muse'], build: ['Muse', 'Claude Code'], run: ['GAS', 'Claude', 'Gemini'], decide: '本人' }, expected_interval_min: 15, max_pending_min: 120, observe: [{ type: 'state_last_run', key: 'report' }] }),
      proj('routing', '振り分け（#058）', '稼働', 'manual', { roles: { design: 'Claude', build: 'Claude Code', run: 'なし', decide: '本人' }, observe: [{ type: 'file_updated', key: 'ROUTING_LOG_FILE_ID', label: '使われた日' }], reviewed_at: day(60) }),
      proj('dev', '開発プロジェクト', '稼働', 'manual', { roles: { design: 'なし', build: 'なし', run: 'なし', decide: '本人' } }),
      proj('old_meal', '旧献立', '廃止', 'scheduled', { roles: { design: 'なし', build: 'なし', run: 'なし', decide: '本人' }, retired_at: day(10), replaced_by: 'meal' })
    ]
  };
}

console.log('ledger_set');
var KEY_MUSE = 'm'.repeat(40), KEY_CLAUDE = 'c'.repeat(40);
g.props.LEDGER_KEY_MUSE = KEY_MUSE;
g.props.LEDGER_KEY_CLAUDE = KEY_CLAUDE;

ok('鍵の確認：正しい鍵だけ通る・書き手でない名前は断る', function () {
  assert.strictEqual(c.olCheckWriter_('Muse', KEY_MUSE), 'Muse');
  assert.strictEqual(c.olCheckWriter_('claude', KEY_CLAUDE), 'Claude');
  assert.strictEqual(c.olCheckWriter_('Muse', KEY_CLAUDE), '');
  assert.strictEqual(c.olCheckWriter_('Gemini', KEY_MUSE), '');
  g.props.LEDGER_KEY_GEMINI = 'g'.repeat(40);
  assert.strictEqual(c.olCheckWriter_('Gemini', 'g'.repeat(40)), '', '一覧（Muse,Claude）に無ければ鍵があっても断る');
  g.props.LEDGER_KEY_SHORT = 'x';
  g.props.LEDGER_WRITERS = 'Muse,Claude,Short';
  assert.strictEqual(c.olCheckWriter_('Short', 'x'), '', '32文字未満の鍵は使えない');
  delete g.props.LEDGER_WRITERS;
});

ok('書き手でない名前で ledgerSet を呼ぶと断る', function () {
  var r = c.ledgerSet({ rev: 0, ledger: fakeLedger() }, '本人');
  assert.strictEqual(r.ok, false);
  assert.ok(!g.fileByName('ops_ledger.json'));
});

ok('新規作成（rev 0 → 1）・updated_by はサーバーが付ける', function () {
  var lg = fakeLedger(); lg.updated_by = 'だれか'; lg.rev = 999;
  var r = c.ledgerSet({ rev: 0, ledger: lg }, 'Muse');
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.rev, 1);
  var saved = JSON.parse(g.fileByName('ops_ledger.json').content);
  assert.strictEqual(saved.rev, 1);
  assert.strictEqual(saved.updated_by, 'Muse');
  assert.strictEqual(saved.projects.length, 11);
  assert.ok(g.props.OPS_LEDGER_FILE_ID, 'ファイル ID をプロパティに覚える');
});

ok('rev 衝突：古い rev では書かない', function () {
  var before = g.fileByName('ops_ledger.json').content;
  var r = c.ledgerSet({ rev: 0, ledger: fakeLedger() }, 'Claude');
  assert.strictEqual(r.ok, false); assert.strictEqual(r.conflict, true); assert.strictEqual(r.rev, 1);
  var r2 = c.ledgerSet({ rev: 5, ledger: fakeLedger() }, 'Claude');
  assert.strictEqual(r2.conflict, true);
  var r3 = c.ledgerSet({ rev: '1', ledger: fakeLedger() }, 'Claude');
  assert.strictEqual(r3.ok, false, '文字の rev は断る');
  assert.strictEqual(g.fileByName('ops_ledger.json').content, before);
});

ok('正しい rev なら書ける（1 → 2）', function () {
  var r = c.ledgerSet({ rev: 1, ledger: fakeLedger() }, 'Claude');
  assert.strictEqual(r.ok, true); assert.strictEqual(r.rev, 2);
  assert.strictEqual(JSON.parse(g.fileByName('ops_ledger.json').content).updated_by, 'Claude');
});

function rejects(name, mutate, want) {
  ok('不正な値を断る：' + name, function () {
    var before = g.fileByName('ops_ledger.json').content;
    var lg = fakeLedger(); mutate(lg);
    var r = c.ledgerSet({ rev: 2, ledger: lg }, 'Muse');
    assert.strictEqual(r.ok, false, name + ' が通ってしまった');
    var all = (r.details || []).join('\n');
    assert.ok(new RegExp(want).test(all), name + ': 理由に /' + want + '/ がない: ' + all);
    assert.strictEqual(g.fileByName('ops_ledger.json').content, before, '書いていない');
  });
}
rejects('status が4つ以外', function (l) { l.projects[0].status = '稼動中'; }, 'status');
rejects('kind が3つ以外', function (l) { l.projects[0].kind = 'cron'; }, 'kind');
rejects('roles の担当名が一覧外', function (l) { l.projects[0].roles.run = 'ChatGPT'; }, 'roles.run');
rejects('roles が欠けている', function (l) { delete l.projects[0].roles.decide; }, 'roles.decide');
rejects('知らない項目', function (l) { l.projects[0].owner = 'Muse'; }, '知らない項目');
rejects('id の重なり', function (l) { l.projects[1].id = 'lms'; }, '重なって');
rejects('id の形', function (l) { l.projects[0].id = 'LMS-1'; }, '\\.id');
rejects('間隔が文字', function (l) { l.projects[0].expected_interval_min = '60'; }, 'expected_interval_min');
rejects('reviewed_at の形', function (l) { l.projects[0].reviewed_at = '12/15'; }, 'reviewed_at');
rejects('late_factor ≤ green_factor', function (l) { l.settings.late_factor = 2; }, 'late_factor');
rejects('observe.type', function (l) { l.projects[0].observe = [{ type: 'ping', key: 'lms' }]; }, 'observe\\[0\\]\\.type');
rejects('unverified の項目名', function (l) { l.projects[0].unverified = ['password']; }, 'unverified');
rejects('正本リンクに URL', function (l) { l.projects[0].source_of_truth = [{ label: '仕様', where: 'https://docs.google.com/x' }]; }, '名前だけ');
rejects('schema_version', function (l) { l.schema_version = 2; }, 'schema_version');

console.log('秘密値らしき文字列');
rejects('Drive ID の形（note）', function (l) { l.projects[0].note = 'state は 1AbCdEfGhIjKlMnOpQrStUvWxYz012345 を見る'; }, '秘密値らしき文字列');
rejects('API キー（runner）', function (l) { l.projects[0].runner = 'AIzaSyD-abcdefghijklmnopqrstuvwxyz012'; }, '秘密値らしき文字列');
rejects('合言葉（note）', function (l) { l.projects[0].note = '合言葉: ひらけごま'; }, '秘密値らしき文字列');
rejects('パスワード（trigger）', function (l) { l.projects[0].trigger = 'password=hunter2'; }, '秘密値らしき文字列');
rejects('メールアドレス（name）', function (l) { l.projects[0].name = 'someone@example.com の通知'; }, '秘密値らしき文字列');
rejects('Webhook URL（note）', function (l) { l.projects[0].note = 'https://discord.com/api/webhooks/123/abc'; }, '秘密値らしき文字列');
rejects('長い16進数（source_of_truth）', function (l) { l.projects[0].source_of_truth = [{ label: '鍵', where: 'deadbeefdeadbeefdeadbeefdeadbeef' }]; }, '秘密値らしき文字列');
rejects('GitHub トークン（note）', function (l) { l.projects[0].note = 'ghp_abcdefghijklmnopqrstuvwxyz0123'; }, '秘密値らしき文字列');
ok('秘密値の理由に文字列そのものを出さない', function () {
  var lg = fakeLedger(); lg.projects[0].note = 'ghp_abcdefghijklmnopqrstuvwxyz0123';
  var r = c.ledgerSet({ rev: 2, ledger: lg }, 'Muse');
  assert.ok(!JSON.stringify(r).includes('ghp_abcdefghijklmnopqrstuvwxyz0123'));
});
ok('ふつうの文は通す（誤検出しない）', function () {
  ['GAS: LMS同期', '時間主導 約60分ごと', 'fgCheckBlockStart 毎分', 'focus_guard_morning_status.json の更新時刻', 'VM（02:15ごろ）＋GAS保険（06:15〜06:45）', 'テスト対策.gs と note_watch.gs', '2026-12-15T12:45:00+09:00 ok', 'トークン上限が近い']
    .forEach(function (s) { assert.strictEqual(c.olSecretReason_(s), '', s); });
});

console.log('ledger_review（画面の「確認した」）');
ok('reviewed_at と reviewed_by だけ変わり、rev が上がる', function () {
  var before = JSON.parse(g.fileByName('ops_ledger.json').content);
  var r = c.ledgerReview({ id: 'routing', rev: 2 });
  assert.strictEqual(r.ok, true, JSON.stringify(r)); assert.strictEqual(r.rev, 3);
  var after = JSON.parse(g.fileByName('ops_ledger.json').content);
  var b = before.projects.filter(function (p) { return p.id === 'routing'; })[0];
  var a = after.projects.filter(function (p) { return p.id === 'routing'; })[0];
  assert.strictEqual(a.reviewed_at, day(0)); assert.strictEqual(a.reviewed_by, '本人');
  assert.strictEqual(after.updated_by, '本人');
  delete a.reviewed_at; delete a.reviewed_by; delete b.reviewed_at; delete b.reviewed_by;
  same(a, b, 'ほかの項目は変わらない');
  same(after.projects.filter(function (p) { return p.id !== 'routing'; }), before.projects.filter(function (p) { return p.id !== 'routing'; }));
});
ok('古い rev・無い id・おかしな id は断る', function () {
  assert.strictEqual(c.ledgerReview({ id: 'routing', rev: 2 }).conflict, true);
  assert.strictEqual(c.ledgerReview({ id: 'nope', rev: 3 }).ok, false);
  assert.strictEqual(c.ledgerReview({ id: '../x', rev: 3 }).ok, false);
  assert.strictEqual(JSON.parse(g.fileByName('ops_ledger.json').content).rev, 3);
});
ok('壊れた台帳には書かない（上書きで消さない）', function () {
  var f = g.fileByName('ops_ledger.json'), keep = f.content;
  f.content = '{ broken';
  assert.throws(function () { c.ledgerReview({ id: 'routing', rev: 3 }); }, /JSON として読めません/);
  assert.throws(function () { c.ledgerSet({ rev: 3, ledger: fakeLedger() }, 'Muse'); }, /JSON として読めません/);
  assert.strictEqual(f.content, '{ broken');
  f.content = keep;
});

console.log('ops_view');
// 確認日を戻す（routing を「未確認」の例にしておく）
(function () {
  var lg = fakeLedger();
  var r = c.ledgerSet({ rev: 3, ledger: lg }, 'Claude');
  assert.strictEqual(r.ok, true);
})();
g.addFile('ops_observed.json', JSON.stringify({
  schema_version: 1, generated_at: iso(2 * MIN), ledger_rev_seen: 4,
  runs: {
    lms: { last_run_at: iso(30 * MIN), source: 'state_last_run', ok: true, note: '' },
    sweep: { last_run_at: iso(3 * 1440 * MIN), source: 'state_last_run', ok: true, note: '' },
    meal: { last_run_at: iso(50 * 1440 * MIN), source: 'state_last_run', ok: true, note: '' },
    exam_predict: { last_run_at: iso(20 * 1440 * MIN), source: 'heartbeat', ok: true, note: '' },
    textbook: { last_run_at: iso(3 * MIN), source: 'heartbeat', ok: true, note: '' },
    report: { last_run_at: iso(10 * MIN), source: 'state_last_run', ok: true, note: '', pending_since: iso(5 * 60 * MIN) },
    routing: { last_run_at: iso(2 * 1440 * MIN), source: 'file_updated', ok: true, note: '' },
    shorts: { last_run_at: iso(60 * MIN), source: 'heartbeat', ok: true, note: '' }
  },
  unknown_heartbeats: ['hb_old_job.txt'],
  diffs: [{ key: 'stopped_running:meal', type: '稼働なのに止まっている', id: 'meal', first_seen: iso(3 * 60 * MIN), notified: true }]
}));
c.__state = { updated_at: local(5 * MIN), projects: [
  { id: 'lms', name: '大学課題同期', owner: 'スクリプト', last_run: local(30 * MIN), category: 'life' },
  { id: 'grad', name: '院試', owner: 'Muse', last_run: local(2 * 60 * MIN), category: 'life' },
  { id: 'report-RPT-001', name: 'レポート1件', owner: 'Claude', last_run: local(10 * MIN), category: 'study' }
] };
var view;
ok('台帳＋実績＋state を id でつなぐ', function () {
  c.REQ_FORCE_ = true;
  view = c.getOpsView();
  c.REQ_FORCE_ = false;
  same(view.errors, {});
  assert.strictEqual(view.ledger.rev, 4);
  assert.strictEqual(view.items.length, 11);
  var by = {}; view.items.forEach(function (x) { by[x.project.id] = x; });
  assert.strictEqual(by.lms.observed.source, 'state_last_run');
  assert.strictEqual(by.lms.state.last_run, local(30 * MIN));
  assert.strictEqual(by.grad.observed, null, '実績に無い');
  assert.strictEqual(by.grad.state.last_run, local(2 * 60 * MIN), 'state はつながる');
  assert.strictEqual(by.infra.observed, null); assert.strictEqual(by.infra.state, null);
  same(view.settings, { green_factor: 2, late_factor: 4, review_days: 30, notify: true, notify_channel: '課題' });
});
ok('台帳にない id（実績・動いた記録）を出す', function () {
  var ids = view.not_in_ledger.map(function (x) { return x.id + '/' + x.from; }).sort();
  same(ids, ['hb_old_job.txt/動いた記録', 'shorts/実績']);
  assert.strictEqual(view.diffs.length, 1);
});
ok('実績ファイルが無くても台帳と state だけで返す', function () {
  var f = g.fileByName('ops_observed.json'); f.trashed = true; delete g.props.OPS_OBSERVED_FILE_ID;
  c.REQ_FORCE_ = true;
  var v = c.olBuildView_();
  c.REQ_FORCE_ = false;
  assert.ok(/まだありません/.test(v.errors.observed));
  assert.strictEqual(v.items.length, 11);
  f.trashed = false;
});
ok('書いたら ops_view の覚えを捨てる', function () {
  c.getOpsView();
  assert.ok(g.cache['c1:ops_view']);
  c.ledgerReview({ id: 'dev', rev: 4 });
  assert.ok(!g.cache['c1:ops_view']);
  // routing の未確認を残すため、dev の確認だけ（rev 5）
});

console.log('動いた記録（hb）');
ok('hb_textbook.txt に「ISO時刻 ok」1行・2回目は上書き', function () {
  assert.strictEqual(c.opsHeartbeat_('textbook', true), true);
  var f = g.fileByName('hb_textbook.txt');
  assert.ok(f, 'ファイルができる');
  assert.strictEqual(g.folders[f.parent].name, 'ops_hb');
  assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00 ok\n$/.test(f.content), f.content);
  c.opsHeartbeat_('textbook', false, 'Gemini が\n落ちた');
  assert.ok(/^\S+ ng Gemini が 落ちた\n$/.test(f.content), f.content);
  assert.strictEqual(Object.keys(g.files).filter(function (k) { return g.files[k].name === 'hb_textbook.txt'; }).length, 1, '1ファイルだけ');
  assert.strictEqual(Object.keys(g.folders).filter(function (k) { return g.folders[k].name === 'ops_hb'; }).length, 1, 'フォルダも1つだけ');
});
ok('おかしな id は書かない・Drive の失敗で投げない', function () {
  assert.strictEqual(c.opsHeartbeat_('../x', true), false);
  var keep = c.DriveApp.getFolderById; c.DriveApp.getFolderById = function () { throw new Error('Drive down'); };
  delete g.props.OPS_HB_FOLDER_ID;
  var orig = console.error; console.error = function () {};
  assert.strictEqual(c.opsHeartbeat_('textbook', true), false);
  console.error = orig; c.DriveApp.getFolderById = keep;
});

console.log('動いた記録（ai_tips・14分以上あけて）');
ok('最初は書く・14分たっていなければ書かない・14分たてば上書き', function () {
  delete g.props.OPS_HB_LAST_AI_TIPS;
  assert.strictEqual(c.opsHeartbeatEvery_('ai_tips', 14), true);
  var f = g.fileByName('hb_ai_tips.txt');
  assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00 ok\n$/.test(f.content), f.content);
  var w = f.writes;
  assert.strictEqual(c.opsHeartbeatEvery_('ai_tips', 14), false, 'すぐ後は書かない');
  g.props.OPS_HB_LAST_AI_TIPS = String(Date.now() - 13 * MIN - 50000);
  assert.strictEqual(c.opsHeartbeatEvery_('ai_tips', 14), false, '13分50秒では書かない');
  assert.strictEqual(f.writes, w);
  g.props.OPS_HB_LAST_AI_TIPS = String(Date.now() - 14 * MIN);
  assert.strictEqual(c.opsHeartbeatEvery_('ai_tips', 14), true, '14分で書く');
  assert.strictEqual(f.writes, w + 1);
  assert.strictEqual(Object.keys(g.files).filter(function (k) { return g.files[k].name === 'hb_ai_tips.txt'; }).length, 1, '1ファイルだけ');
  g.props.OPS_HB_LAST_AI_TIPS = String(Date.now() + 3600000);
  assert.strictEqual(c.opsHeartbeatEvery_('ai_tips', 14), true, '先の時刻が入っていたら書く');
});
ok('書けなかったときは時刻を覚えない（次の回に書く）', function () {
  delete g.props.OPS_HB_LAST_AI_TIPS;
  var keep = c.DriveApp.getFolderById; c.DriveApp.getFolderById = function () { throw new Error('Drive down'); };
  var hb = g.props.OPS_HB_FOLDER_ID; delete g.props.OPS_HB_FOLDER_ID;
  var orig = console.error; console.error = function () {};
  assert.strictEqual(c.opsHeartbeatEvery_('ai_tips', 14), false);
  console.error = orig; c.DriveApp.getFolderById = keep; g.props.OPS_HB_FOLDER_ID = hb;
  assert.ok(!g.props.OPS_HB_LAST_AI_TIPS);
});

console.log('ops_view の回数');
ok('呼ぶたびに今日（JST）が1つ増える・7日より古い日は消える・読むだけでは変わらない', function () {
  var today = c.Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  function ago(n) { return new Date(Date.parse(today + 'T00:00:00Z') - n * 86400000).toISOString().slice(0, 10); }
  var seed = {}; seed[ago(7)] = 3; seed[ago(8)] = 5; seed[ago(30)] = 1; seed['bad'] = 2; seed[ago(1)] = 'x';
  g.props.OPS_VIEW_COUNTS = JSON.stringify(seed);
  c.getOpsView(); c.getOpsView(); c.REQ_FORCE_ = true; c.getOpsView(); c.REQ_FORCE_ = false;
  var kept = JSON.parse(g.props.OPS_VIEW_COUNTS);
  var want = {}; want[today] = 3; want[ago(7)] = 3;
  same(kept, want);
  var before = g.props.OPS_VIEW_COUNTS, r = c.opsViewCounts();
  assert.strictEqual(g.props.OPS_VIEW_COUNTS, before, '読むだけ');
  assert.strictEqual(r.today, today);
  assert.strictEqual(r.days.length, 8);
  assert.strictEqual(r.days[0].date, ago(7)); assert.strictEqual(r.days[0].count, 3);
  assert.strictEqual(r.days[7].date, today); assert.strictEqual(r.days[7].count, 3);
  assert.strictEqual(r.total, 6);
});
ok('プロパティが壊れていても表示は止めない・ロックが取れなければ数えない', function () {
  g.props.OPS_VIEW_COUNTS = '{壊れ';
  var v = c.getOpsView(); assert.ok(v && v.items);
  assert.strictEqual(c.opsViewCounts().total, 1);
  c.__lockBusy = true;
  c.getOpsView();
  c.__lockBusy = false;
  assert.strictEqual(c.opsViewCounts().total, 1);
});

console.log('書き手の鍵（setupLedgerKeyMuse）');
ok('すでに LEDGER_KEY_MUSE があれば何も変えずに止める', function () {
  var log = console.log; console.log = function () {};
  var r = c.setupLedgerKeyMuse();
  console.log = log;
  assert.strictEqual(r, 'exists');
  assert.strictEqual(g.props.LEDGER_KEY_MUSE, KEY_MUSE);
  assert.ok(!g.fileByName('ledger_key_muse_handoff.txt'));
});
ok('無ければ作る：プロパティとファイルが同じ値・ログは最後の4文字だけ・Claude の鍵は作らない・その鍵で Muse として ledger_set の入口を通る', function () {
  delete g.props.LEDGER_KEY_MUSE; delete g.props.LEDGER_KEY_CLAUDE;
  var lines = [], log = console.log; console.log = function (s) { lines.push(String(s)); };
  var r = c.setupLedgerKeyMuse();
  console.log = log;
  assert.strictEqual(r, 'ok');
  var key = g.props.LEDGER_KEY_MUSE;
  assert.ok(/^[0-9a-f]{64}$/.test(key), '64文字の乱数');
  var f = g.fileByName('ledger_key_muse_handoff.txt');
  assert.strictEqual(f.content, key + '\n');
  assert.strictEqual(f.parent, g.root.id, 'AI管理 直下');
  assert.strictEqual(f.access, 'PRIVATE');
  assert.ok(lines.join('\n').indexOf(key.slice(-4)) >= 0);
  assert.ok(lines.join('\n').indexOf(key.slice(0, 8)) < 0, 'ログに鍵の頭は出ない');
  assert.ok(!g.props.LEDGER_KEY_CLAUDE);
  assert.strictEqual(c.olCheckWriter_('Muse', key), 'Muse');
  assert.strictEqual(c.olCheckWriter_('Claude', key), '');
  console.log = function () {};
  assert.strictEqual(c.setupLedgerKeyMuse(), 'exists', '2回目は止める');
  console.log = log;
  assert.strictEqual(g.props.LEDGER_KEY_MUSE, key);
  f.trashed = true;
});
ok('受け渡しファイルが残っていれば止める・AI管理 が共有されていればファイルをゴミ箱に入れ鍵は入れない', function () {
  delete g.props.LEDGER_KEY_MUSE;
  var log = console.log; console.log = function () {};
  var old = g.addFile('ledger_key_muse_handoff.txt', 'x');
  assert.strictEqual(c.setupLedgerKeyMuse(), 'file_exists');
  assert.ok(!g.props.LEDGER_KEY_MUSE);
  old.trashed = true;
  g.root.shared = ['someone@example.test'];
  assert.strictEqual(c.setupLedgerKeyMuse(), 'not_private');
  g.root.shared = undefined;
  console.log = log;
  assert.ok(!g.props.LEDGER_KEY_MUSE);
  var live = Object.keys(g.files).map(function (k) { return g.files[k]; }).filter(function (x) { return x.name === 'ledger_key_muse_handoff.txt' && !x.trashed; });
  assert.strictEqual(live.length, 0);
  g.props.LEDGER_KEY_MUSE = KEY_MUSE;
});

var dump = process.argv.indexOf('--dump');
if (dump > 0) {
  c.REQ_FORCE_ = true;
  fs.writeFileSync(process.argv[dump + 1], JSON.stringify(c.getOpsView(), null, 2));
  console.log('ops_view を書き出しました: ' + process.argv[dump + 1]);
}

console.log('運用台帳の異常抽出（olAnomaliesForInbox_）');
ok('異常があるときだけ抽出し、OPS_VIEW_COUNTS は増やさない', function () {
  var cntBefore = c.opsViewCounts().total;
  c.cacheDrop_(['ops_view']);
  var ab = c.olAnomaliesForInbox_();
  assert.ok(ab.length > 0, '遅れ・止まっている疑い・記録なし・食い違い・台帳にない を検出');
  assert.ok(ab.some(function (x) { return x.id === 'meal' && /止まっている疑い/.test(x.reason); }), JSON.stringify(ab));
  assert.ok(ab.some(function (x) { return x.id === 'sweep' && /遅れ/.test(x.reason); }), JSON.stringify(ab));
  assert.ok(ab.some(function (x) { return x.id === 'report' && /滞留/.test(x.reason); }), JSON.stringify(ab));
  assert.ok(ab.some(function (x) { return x.id === '_diffs'; }), JSON.stringify(ab));
  assert.ok(ab.some(function (x) { return x.id === '_not_in_ledger'; }), JSON.stringify(ab));
  assert.strictEqual(c.opsViewCounts().total, cntBefore, 'あなた待ち用の確認では台帳閲覧回数を増やさない');
});
ok('全件正常（遅れ・止まり・ng・差分なし）なら空配列を返す', function () {
  var obs = g.fileByName('ops_observed.json'), keepObs = obs.content;
  var lgFile = g.fileByName('ops_ledger.json'), keepLg = lgFile.content;
  var healthyLg = {
    schema_version: 1, rev: 10, updated_at: iso(60 * MIN), updated_by: 'Muse',
    settings: { green_factor: 2, late_factor: 4, review_days: 30, notify: true, notify_channel: '課題' },
    projects: [
      proj('lms', '大学課題同期', '稼働', 'scheduled', { expected_interval_min: 60, observe: [{ type: 'state_last_run', key: 'lms' }] }),
      proj('textbook', '教科書読み取り', '稼働', 'event', { expected_interval_min: 5, observe: [{ type: 'heartbeat', key: 'textbook' }] }),
      proj('dev', '開発', '稼働', 'manual', {}),
      proj('old_meal', '旧献立', '廃止', 'scheduled', {})
    ]
  };
  lgFile.content = JSON.stringify(healthyLg);
  obs.content = JSON.stringify({
    schema_version: 1, generated_at: iso(1 * MIN), ledger_rev_seen: 10,
    runs: {
      lms: { last_run_at: iso(20 * MIN), source: 'state_last_run', ok: true, note: '' },
      textbook: { last_run_at: iso(2 * MIN), source: 'heartbeat', ok: true, note: '' }
    },
    unknown_heartbeats: [], diffs: []
  });
  c.cacheDrop_(['ops_view']);
  same(c.olAnomaliesForInbox_(), []);
  // 前回 ng が出たら異常として検出
  obs.content = JSON.stringify({
    schema_version: 1, generated_at: iso(1 * MIN), ledger_rev_seen: 10,
    runs: {
      lms: { last_run_at: iso(20 * MIN), source: 'state_last_run', ok: true, note: '' },
      textbook: { last_run_at: iso(2 * MIN), source: 'heartbeat', ok: false, note: 'error' }
    },
    unknown_heartbeats: [], diffs: []
  });
  c.cacheDrop_(['ops_view']);
  var abNg = c.olAnomaliesForInbox_();
  assert.strictEqual(abNg.length, 1);
  assert.strictEqual(abNg[0].id, 'textbook');
  assert.ok(/前回 ng/.test(abNg[0].reason));
  lgFile.content = keepLg; obs.content = keepObs; c.cacheDrop_(['ops_view']);
});

console.log('実績生成停止（ops_observed.json 停滞）の検知と1件集約');
ok('ops_observed が古いときは個別異常・差分を出さず「実績生成の停止」1件だけに集約する', function () {
  var obs = g.fileByName('ops_observed.json'), keepObs = obs.content;
  var lgFile = g.fileByName('ops_ledger.json'), keepLg = lgFile.content;
  var lg = fakeLedger();
  lg.projects.push(proj('ops_observed', '実績定期生成（運用台帳）', '稼働', 'scheduled', { expected_interval_min: 15, observe: [{ type: 'file_updated', name: 'ops_observed.json' }] }));
  lgFile.content = JSON.stringify(Object.assign({}, lg, { rev: 20, updated_at: iso(10 * MIN), updated_by: 'Muse' }));
  // 10時間前で止まった ops_observed（全プロジェクトが古く見え、diffs と unknown_heartbeats もある状態）
  obs.content = JSON.stringify({
    schema_version: 1, generated_at: iso(600 * MIN), ledger_rev_seen: 20,
    runs: {
      lms: { last_run_at: iso(610 * MIN), source: 'state_last_run', ok: true, note: '' },
      sweep: { last_run_at: iso(3 * 1440 * MIN), source: 'state_last_run', ok: true, note: '' },
      meal: { last_run_at: iso(50 * 1440 * MIN), source: 'state_last_run', ok: true, note: '' },
      textbook: { last_run_at: iso(605 * MIN), source: 'heartbeat', ok: true, note: '' },
      report: { last_run_at: iso(610 * MIN), source: 'state_last_run', ok: true, note: '' },
      ops_observed: { last_run_at: iso(600 * MIN), source: 'self', ok: true, note: '' }
    },
    unknown_heartbeats: ['hb_old_job.txt'],
    diffs: [{ key: 'stale_running:lms', type: '稼働なのに止まっている疑い', id: 'lms', first_seen: iso(300 * MIN), notified: false }]
  });
  c.cacheDrop_(['ops_view']);
  var viewStale = c.olBuildView_();
  var st = c.olObservedStatus_(viewStale, Date.now());
  assert.strictEqual(st.present, true);
  assert.strictEqual(st.stale, true);
  assert.strictEqual(st.thresholdMin, 30, '15分 × green_factor(2) = 30分');
  var ab = c.olAnomaliesForInbox_();
  assert.strictEqual(ab.length, 1, '12件誤爆せず1件に集約: ' + JSON.stringify(ab));
  assert.strictEqual(ab[0].id, '_observed_stale');
  assert.strictEqual(ab[0].name, '実績生成の停止');
  assert.strictEqual(ab[0].kind, 'observed_stale');
  assert.ok(/最終作成/.test(ab[0].reason) && /保留/.test(ab[0].reason), ab[0].reason);

  // 54分前（15分間隔の項目が連鎖誤爆し始める時間帯）でも確実に1件集約する
  obs.content = JSON.stringify({
    schema_version: 1, generated_at: iso(54 * MIN), ledger_rev_seen: 20,
    runs: {
      lms: { last_run_at: iso(65 * MIN), source: 'state_last_run', ok: true, note: '' },
      textbook: { last_run_at: iso(55 * MIN), source: 'heartbeat', ok: true, note: '' },
      ops_observed: { last_run_at: iso(54 * MIN), source: 'self', ok: true, note: '' }
    },
    unknown_heartbeats: [], diffs: []
  });
  c.cacheDrop_(['ops_view']);
  var ab54 = c.olAnomaliesForInbox_();
  assert.strictEqual(ab54.length, 1);
  assert.strictEqual(ab54[0].id, '_observed_stale');

  // generated_at が壊れている・空のときも生成停止として1件に集約
  obs.content = JSON.stringify({ schema_version: 1, generated_at: '', ledger_rev_seen: 20, runs: {}, unknown_heartbeats: [], diffs: [] });
  c.cacheDrop_(['ops_view']);
  var abEmpty = c.olAnomaliesForInbox_();
  assert.strictEqual(abEmpty.length, 1);
  assert.strictEqual(abEmpty[0].id, '_observed_stale');

  // 閾値以内（14分前）なら通常判定へ復帰し、生成時刻基準なので5分間隔のtextbookも誤爆しない
  obs.content = JSON.stringify({
    schema_version: 1, generated_at: iso(14 * MIN), ledger_rev_seen: 20,
    runs: {
      lms: { last_run_at: iso(20 * MIN), source: 'state_last_run', ok: true, note: '' },
      textbook: { last_run_at: iso(16 * MIN), source: 'heartbeat', ok: true, note: '' },
      ops_observed: { last_run_at: iso(14 * MIN), source: 'self', ok: true, note: '' }
    },
    unknown_heartbeats: [], diffs: []
  });
  c.cacheDrop_(['ops_view']);
  var abFresh = c.olAnomaliesForInbox_();
  assert.ok(!abFresh.some(function (x) { return x.id === '_observed_stale'; }), JSON.stringify(abFresh));
  assert.ok(!abFresh.some(function (x) { return x.id === 'textbook'; }), '正常15分周期内でtextbookが誤爆しない: ' + JSON.stringify(abFresh));

  lgFile.content = keepLg; obs.content = keepObs; c.cacheDrop_(['ops_view']);
});

ok('olReadHeartbeatsMap_ と olReadAiFileUpdated_ が実ファイルを読める', function () {
  c.opsHeartbeat_('sweep', true);
  c.opsHeartbeat_('broken_job', false, 'timeout');
  var map = c.olReadHeartbeatsMap_();
  assert.ok(map.sweep && map.sweep.ok === true && map.sweep.ms > 0, JSON.stringify(map));
  assert.ok(map.broken_job && map.broken_job.ok === false && /timeout/.test(map.broken_job.note), JSON.stringify(map));
  g.addFile('sweep_entries.json', '{"entries":[]}');
  var sf = c.olReadAiFileUpdated_('sweep_entries.json');
  assert.ok(sf && sf.ms > 0 && sf.ok === true, JSON.stringify(sf));
});

console.log('\n' + pass + ' 件 OK');
