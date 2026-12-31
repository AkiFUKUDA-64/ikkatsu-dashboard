// 管理（ikkatsu-dashboard）v80 画面削減の単独 E2E 試験（実 Chrome + モック API）:
//   node tests/v80_reduction_e2e_test.js
// ・外部リポジトリ（../ikkatsu-api 等）不要で単体実行できる
// ・架空データのみ使用（秘密値・個人情報なし）
// ・削減した6項目（会議 / 自動化>管理 / 自動化>台帳 / 勉強>レポート作成 / 勉強>予想問題作成 / 開発）が DOM に存在しないこと
// ・残した全機能（ホーム: カメラ・教科書読み取り・あなた待ち / 自動化: 懸賞カレンダー・ルール7サブタブ /
//   勉強: 成績5.0↔4.0・ノート / 院試: 5タブ全機能 / AI活用: 独立表示5タブ）が実 Chrome でエラー0件で動くこと
// ・390px / 1280px で横はみ出しがないこと
'use strict';

var fs = require('fs');
var path = require('path');
var http = require('http');
var os = require('os');
var assert = require('assert');
var cp = require('child_process');

var ROOT = path.join(__dirname, '..');
var CHROME = process.env.CHROME_BIN || '/usr/bin/google-chrome';
var MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

var FAKE_KEY = 'a'.repeat(96);

function mockApiResponse(action, params) {
  var today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  var nextDay = new Date(Date.now() + (9 + 48) * 3600e3).toISOString().slice(0, 10);
  switch (action) {
    case 'bundle':
      return {
        user_actions: [
          { project: 'sweep_won', label: '当選確認: テスト景品A' },
          { project: 'meeting', label: '旧会議通知（リンク無効確認用）' }
        ]
      };
    case 'user_actions':
      return [
        { project: 'sweep_won', label: '当選確認: テスト景品A' },
        { project: 'meeting', label: '旧会議通知（リンク無効確認用）' }
      ];
    case 'inbox':
      return {
        ok: true,
        checkedAt: '2026-12-31 12:00',
        rules: [],
        meetings: [],
        reportActions: [],
        sweepWon: [],
        tbIssues: [],
        opsAnomalies: [],
        aiJudge: 1,
        aiMaybe: 1,
        swipe: [],
        hidden: [],
        briefCards: []
      };
    case 'tb_list':
      return {
        ok: true,
        jobs: [
          {
            id: 'tb_demo_1',
            subject: 'テスト線形代数',
            status: 'done',
            pages: 12,
            createdAt: '2026-12-30T10:00:00+09:00',
            updatedAt: '2026-12-30T10:05:00+09:00',
            pageOk: 12,
            pageFail: 0
          }
        ]
      };
    case 'exam_subjects':
      return [{ name: 'テスト線形代数' }, { name: 'テスト微分積分' }];
    case 'sw_list':
      return {
        ok: true,
        checkedAt: '2026-12-31 12:00',
        todayX: 5,
        won: [],
        active: [
          {
            id: 'sw_1',
            name: '架空キャンペーンA',
            platform: 'x',
            prize: '架空ギフト券',
            deadline: today,
            announceDate: nextDay,
            appliedAt: today + 'T09:00:00+09:00',
            status: 'applied',
            url: 'https://example.com/sweep-a'
          }
        ],
        past: [],
        recent: []
      };
    case 'guard':
      return {
        checkedAt: '2026-12-31 12:00',
        sheetUrl: 'https://docs.google.com/spreadsheets/d/dummy',
        lms: { rules: [{ enabled: true, pattern: 'テスト科目*', keyword: 'アンケート', period: '', memo: '架空ルール' }] },
        grad: { rules: [{ enabled: true, pattern: '実験*', keyword: '連絡', period: '', memo: '' }] },
        recurring: { generatedAt: '2026-12-30 08:00', items: [] },
        ep: { missing: false, rules: [{ enabled: true, keyword: 'ガイダンス', subject: '', memo: '' }] },
        aikw: { missing: false, ais: ['Claude', 'Gemini', 'Muse'], rules: [{ enabled: true, ai: 'Claude', query: 'Claude 活用', exclude: '広告', memo: '' }] },
        days: ['平日', '月', '火', '水', '木', '金', '土', '日'],
        schedule: [
          { day: '月', start: '09:00', end: '10:30', content: 'テスト講義A', kubun: '授業', memo: '' }
        ],
        memos: [
          { subject: 'テスト線形代数', room: 'A101', teacher: '架空教員', memo: '持ち込み不可' }
        ],
        items: [
          { enabled: true, kind: '科目', cond: 'テスト線形代数', item: '電卓', memo: '' }
        ]
      };
    case 'grades':
      return {
        asOf: '2026-12-31 時点（架空データ）',
        requiredTotal: 124,
        categories: [
          { name: '専門科目', earned: 40, taking: 4, required: 60, children: [] }
        ],
        semesters: [
          {
            key: '2026_spring',
            name: '2026春',
            courses: [
              { name: 'テストアルゴリズム', credits: 2, cls: '必修', cat: '専門', grade: 'A+' },
              { name: 'テスト線形代数', credits: 2, cls: '必修', cat: '専門', grade: 'A' }
            ]
          }
        ]
      };
    case 'notes':
      return {
        checkedAt: '2026-12-31 12:00',
        requests: [],
        tests: [],
        gradSubjects: ['線形代数', '微積分'],
        notion: {
          ok: true,
          pages: [
            {
              title: params && params.kind === 'grad' ? '院試・線形代数まとめ（架空）' : 'テスト対策・アルゴリズム（架空）',
              url: 'https://www.notion.so/dummy-note',
              editedLabel: '12/30 10:00'
            }
          ]
        }
      };
    case 'grad_dev':
      return {
        checkedAt: '2026-12-31 12:00',
        updatedAt: '2026-12-31 11:00',
        grad: {
          name: '院試勉強（架空）',
          judge: 'ok',
          status: 'ok',
          lastCheckin: '2026-12-30',
          ago: '1日前',
          summary: '線形代数第2章まで完了。次週は固有値へ。',
          nextGoal: '固有値と対角化の問題集を1周する',
          owner: 'ムニン・Claude',
          nextAction: '次回: 2027-01-03',
          rules: ['毎日30分は過去問または基礎問題を解く', '間違えた問題は即記録する'],
          rulesUrl: 'https://docs.google.com/document/d/dummy',
          scores: [
            { date: '2026-11-01', kind: 'scordia', total: 680, listening: 350, reading: 330 },
            { date: '2026-12-15', kind: 'ip', total: 745, listening: 385, reading: 360 }
          ]
        },
        dev: [],
        build: null
      };
    case 'grad_records':
      return {
        ok: true,
        total: 1,
        records: [
          { i: 0, date: '2026-12-30', subject: 'math', label: '1.3 例題2（架空）' }
        ]
      };
    case 'ai_tips':
      return {
        checkedAt: '2026-12-31 12:00',
        lastRun: { at: '2026-12-31T07:00:00+09:00', status: 'ok' },
        judge: [
          {
            id: 'tip_j1',
            serial: 101,
            title: '架空AI活用カード（判定待ち）',
            tags: ['Claude'],
            score: 4,
            likes: 120,
            content: 'テスト用の本文です。',
            merits: ['時短できる'],
            demerits: ['設定が必要'],
            url: 'https://example.com/tip1',
            dec: { holdCount: 0 }
          }
        ],
        hold: [
          { id: 'tip_h1', serial: 102, title: '架空AI活用カード（保留）', tags: ['Gemini'], score: 3, likes: 40, content: '保留テスト', merits: ['手軽'], demerits: ['要検証'], url: 'https://example.com/tip2', dec: { at: '2026-12-30', holdUntil: '2027-01-06', holdCount: 1 } }
        ],
        adopt: [
          { id: 'tip_a1', serial: 103, title: '架空AI活用カード（採用）', tags: ['Muse'], score: 5, likes: 300, content: '採用テスト', merits: ['効果大'], demerits: ['なし'], url: 'https://example.com/tip3', dec: { at: '2026-12-30', theme: '自動化' } }
        ],
        reject: [
          { id: 'tip_r1', serial: 104, title: '架空AI活用カード（不採用）', tags: ['Claude'], score: 2, likes: 10, content: '不採用テスト', merits: ['特になし'], demerits: ['不要'], url: 'https://example.com/tip4', dec: { at: '2026-12-30' } }
        ],
        maybe: [
          { id: 'tip_m1', serial: 105, title: '架空AI活用カード（導入済みかも）', tags: ['Claude'], score: 4, likes: 80, content: '導入済みかもテスト', merits: ['便利'], demerits: ['重複'], maybeWhy: '既存運用と類似', maybeSince: '2026-12-30', url: 'https://example.com/tip5' }
        ]
      };
    default:
      return { ok: true };
  }
}

function startServer() {
  return new Promise(function (resolve) {
    var server = http.createServer(function (req, res) {
      var u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/api' && req.method === 'POST') {
        var chunks = [];
        req.on('data', function (c) { chunks.push(c); });
        req.on('end', function () {
          var body = {};
          try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) {}
          var data = mockApiResponse(body.action, body.params || {});
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, data: data }));
        });
        return;
      }
      var rel = u.pathname === '/' ? '/index.html' : u.pathname;
      if (rel === '/config.js') {
        var orig = fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8');
        var patched = orig.replace(/API_URL:\s*'[^']*'/, "API_URL: 'http://127.0.0.1:" + server.address().port + "/api'");
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(patched);
        return;
      }
      if (rel === '/index.html') {
        var html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
        // ローカル試験のため外部 GSI スクリプト読み込みを省略し、connect-src に localhost を許可
        html = html.replace(/<script src="https:\/\/accounts\.google\.com\/gsi\/client" async><\/script>/, '');
        html = html.replace(/connect-src 'self'/, "connect-src 'self' http://127.0.0.1:" + server.address().port);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }
      var filePath = path.join(ROOT, rel.replace(/^\/+/, ''));
      if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      var ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', function () { resolve(server); });
  });
}

function launchChrome(port) {
  var userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ikkatsu-v80-e2e-'));
  var proc = cp.spawn(CHROME, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--remote-debugging-port=' + port,
    '--user-data-dir=' + userDir,
    'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  return { proc: proc, userDir: userDir };
}

function waitForCdp(port) {
  return new Promise(function (resolve, reject) {
    var deadline = Date.now() + 15000;
    function poll() {
      http.get('http://127.0.0.1:' + port + '/json/list', function (res) {
        var buf = '';
        res.on('data', function (d) { buf += d; });
        res.on('end', function () {
          try {
            var list = JSON.parse(buf);
            var page = list.find(function (t) { return t.type === 'page' && t.webSocketDebuggerUrl; });
            if (page) return resolve(page.webSocketDebuggerUrl);
          } catch (e) {}
          if (Date.now() > deadline) return reject(new Error('CDP timeout'));
          setTimeout(poll, 150);
        });
      }).on('error', function () {
        if (Date.now() > deadline) return reject(new Error('CDP connect timeout'));
        setTimeout(poll, 150);
      });
    }
    poll();
  });
}

function connectCdp(wsUrl) {
  return new Promise(function (resolve, reject) {
    var ws = new WebSocket(wsUrl);
    var id = 0, pending = {}, listeners = [];
    ws.addEventListener('open', function () {
      resolve({
        send: function (method, params) {
          return new Promise(function (res, rej) {
            var cid = ++id;
            pending[cid] = { res: res, rej: rej };
            ws.send(JSON.stringify({ id: cid, method: method, params: params || {} }));
          });
        },
        onEvent: function (fn) { listeners.push(fn); },
        close: function () { ws.close(); }
      });
    });
    ws.addEventListener('error', reject);
    ws.addEventListener('message', function (ev) {
      var msg = JSON.parse(String(ev.data));
      if (msg.id && pending[msg.id]) {
        var p = pending[msg.id]; delete pending[msg.id];
        if (msg.error) p.rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.res(msg.result);
      } else if (msg.method) {
        listeners.forEach(function (fn) { fn(msg); });
      }
    });
  });
}

async function run() {
  var server = await startServer();
  var baseUrl = 'http://127.0.0.1:' + server.address().port;
  var cdpPort = 9320 + Math.floor(Math.random() * 500);
  var chrome = launchChrome(cdpPort);
  var cdp = null;
  var errors = [];
  var pass = 0;
  function ok(name) { pass++; console.log('  ok  ' + name); }

  try {
    var wsUrl = await waitForCdp(cdpPort);
    cdp = await connectCdp(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

    cdp.onEvent(function (ev) {
      if (ev.method === 'Runtime.exceptionThrown') {
        var d = ev.params.exceptionDetails;
        errors.push('exception: ' + (d.exception && d.exception.description ? d.exception.description : d.text));
      } else if (ev.method === 'Runtime.consoleAPICalled' && ev.params.type === 'error') {
        errors.push('console.error: ' + ev.params.args.map(function (a) { return a.value || a.description || ''; }).join(' '));
      }
    });

    async function evalJs(expr) {
      var r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('eval error: ' + JSON.stringify(r.exceptionDetails));
      return r.result ? r.result.value : undefined;
    }

    async function waitUntil(expr, desc, timeoutMs) {
      var end = Date.now() + (timeoutMs || 5000);
      while (Date.now() < end) {
        if (await evalJs(expr)) return;
        await new Promise(function (r) { setTimeout(r, 80); });
      }
      throw new Error('waitUntil timeout: ' + desc);
    }

    async function assertNoOverflow(label, width) {
      var m = await evalJs('({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })');
      assert.ok(m.sw <= m.cw, label + ' @' + width + 'px 横はみ出し: scrollWidth=' + m.sw + ' > clientWidth=' + m.cw);
    }

    // セッションを localStorage に事前設定するため、まず開いてログイン状態を注入
    await cdp.send('Page.navigate', { url: baseUrl + '/' });
    await waitUntil('document.readyState === "complete"', 'initial load');
    await evalJs('localStorage.setItem("ikkatsu_session", JSON.stringify({ key: ' + JSON.stringify(FAKE_KEY) + ', exp: Date.now() + 86400000 }))');
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitUntil('document.readyState === "complete" && !!document.getElementById("home") && !document.getElementById("home").classList.contains("hidden")', 'home visible');
    await waitUntil('!!document.getElementById("waitBody") && document.getElementById("waitBody").textContent.indexOf("テスト景品A") >= 0', 'home inbox rendered');

    // 1. タイトル・版番号・削除済み要素の不在
    var boot = await evalJs(`({
      title: document.title,
      h1: document.getElementById('title').textContent,
      ver: window.APP_VERSION,
      removedIds: ['meetPage', 'devPage', 'ledgerPage', 'autoListTab', 'reportTab', 'epTab']
        .filter(function (id) { return !!document.getElementById(id); }),
      menuItems: Array.from(document.querySelectorAll('#menu button[data-page]')).map(function (b) {
        return b.dataset.page + ':' + (b.dataset.tab || '') + ':' + b.textContent.trim();
      }),
      deadLinkButton: !!document.querySelector('#waitBody button.wait-go[data-i]') &&
        Array.from(document.querySelectorAll('#waitBody button.wait-go')).some(function (b) { return b.textContent.indexOf('旧会議通知') >= 0; }),
      hasCam: !!document.getElementById('camOpen'),
      hasTb: !!document.getElementById('tbOpen')
    })`);
    assert.strictEqual(boot.title, '管理');
    assert.strictEqual(boot.h1, '管理');
    assert.strictEqual(boot.ver, 'v80');
    assert.deepStrictEqual(boot.removedIds, [], '削除済みDOMが残存: ' + JSON.stringify(boot.removedIds));
    assert.ok(!boot.menuItems.some(function (x) { return /^(会議|開発|運用台帳):/.test(x) || /^自動化:list:/.test(x) || /^勉強:(report|ep):/.test(x); }),
      '削除済みメニューが残存: ' + JSON.stringify(boot.menuItems));
    assert.strictEqual(boot.deadLinkButton, false, '削除済み会議へのリンクボタンが出てはいけない');
    assert.strictEqual(boot.hasCam, true);
    assert.strictEqual(boot.hasTb, true);
    ok('1. タイトル「管理」・v80・削除済み6項目がDOM/メニューに存在しない');

    // 2. ホーム：教科書読み取りモーダル（#tbOpen → #tbView → #tbViewJobs）
    await evalJs('document.getElementById("tbOpen").click()');
    await waitUntil('!document.getElementById("tbView").classList.contains("hidden")', 'tbView visible');
    await waitUntil('document.getElementById("tbViewJobs").textContent.indexOf("テスト線形代数") >= 0', 'tbViewJobs loaded');
    await evalJs('document.getElementById("tbBack").click()');
    await waitUntil('document.getElementById("tbView").classList.contains("hidden")', 'tbView closed');
    ok('2. ホーム：動画（教科書の読み取り）が開き履歴を読み込んで閉じられる');

    // 3. 自動化：懸賞カレンダー（デフォルト）＋ルール7サブタブ
    await evalJs('document.querySelector("#menu button[data-page=\\"自動化\\"][data-tab=\\"sweep\\"]").click()');
    await waitUntil('!document.getElementById("autoPage").classList.contains("hidden") && !document.getElementById("sweepTab").classList.contains("hidden")', 'sweep tab visible');
    await waitUntil('document.getElementById("seList").textContent.indexOf("架空キャンペーンA") >= 0', 'sweep entries loaded');
    await assertNoOverflow('自動化>懸賞', 1280);

    await evalJs('document.querySelector("#autoTabs button[data-tab=\\"rules\\"]").click()');
    await waitUntil('!document.getElementById("rulesTab").classList.contains("hidden")', 'rules tab visible');
    await waitUntil('document.getElementById("guardBody").textContent.indexOf("テスト科目*") >= 0', 'guard lms loaded');
    var guardTabs = [
      ['lms', 'LMS除外ルール'],
      ['grad', '院試カウント除外'],
      ['ep', '予想問題除外'],
      ['aikw', 'AI活用キーワード'],
      ['schedule', 'テスト講義A'],
      ['memo', 'テスト線形代数'],
      ['items', '電卓']
    ];
    for (var gi = 0; gi < guardTabs.length; gi++) {
      var gt = guardTabs[gi];
      await evalJs('document.querySelector("#guardTabs button[data-g=\\"' + gt[0] + '\\"]").click()');
      await waitUntil('document.getElementById("guardBody").textContent.indexOf(' + JSON.stringify(gt[1]) + ') >= 0', 'guard subtab ' + gt[0]);
    }
    await assertNoOverflow('自動化>ルール', 1280);
    ok('3. 自動化：懸賞カレンダーとルール全7サブタブが動作する');

    // 4. 勉強：成績（5.0↔4.0切替）＋ノート（Notionリンク）
    await evalJs('document.querySelector("#menu button[data-page=\\"勉強\\"][data-tab=\\"grade\\"]").click()');
    await waitUntil('!document.getElementById("studyPage").classList.contains("hidden") && !document.getElementById("gradeBody").classList.contains("hidden")', 'grade loaded');
    var gpa5 = await evalJs('document.getElementById("gCum").textContent.trim()');
    assert.strictEqual(gpa5, '4.50', '立命館式GPAは4.50のはず: ' + gpa5);
    await evalJs('document.querySelector("#gradeMode button[data-mode=\\"c\\"]").click()');
    var gpa4 = await evalJs('document.getElementById("gCum").textContent.trim()');
    assert.strictEqual(gpa4, '3.50', '変換4.0式GPAは3.50のはず: ' + gpa4);
    await assertNoOverflow('勉強>成績', 1280);

    await evalJs('document.querySelector("#studyTabs button[data-tab=\\"note\\"]").click()');
    await waitUntil('!document.getElementById("noteTab").classList.contains("hidden")', 'study note tab');
    await waitUntil('document.getElementById("ntStudyBody").textContent.indexOf("テスト対策・アルゴリズム（架空）") >= 0', 'study notion link');
    await assertNoOverflow('勉強>ノート', 1280);
    ok('4. 勉強：成績（5.0=4.50 ↔ 4.0=3.50）とノート（Notionリンク）が動作する');

    // 5. 院試：5タブすべて
    await evalJs('document.querySelector("#menu button[data-page=\\"院試\\"][data-tab=\\"rec\\"]").click()');
    await waitUntil('!document.getElementById("gradPage").classList.contains("hidden")', 'gradPage visible');
    await waitUntil('document.getElementById("grList").textContent.indexOf("1.3 例題2（架空）") >= 0', 'grad records loaded');

    await evalJs('document.querySelector("#gradTabs button[data-tab=\\"checkin\\"]").click()');
    await waitUntil('document.getElementById("gradBody").textContent.indexOf("院試勉強（架空）") >= 0', 'grad checkin loaded');

    await evalJs('document.querySelector("#gradTabs button[data-tab=\\"rules\\"]").click()');
    await waitUntil('document.getElementById("gradRulesBody").textContent.indexOf("毎日30分は過去問") >= 0', 'grad rules loaded');

    await evalJs('document.querySelector("#gradTabs button[data-tab=\\"scores\\"]").click()');
    await waitUntil('document.getElementById("gradScoresBody").querySelector("svg.sc-chart") !== null', 'grad scores svg chart');

    await evalJs('document.querySelector("#gradTabs button[data-tab=\\"note\\"]").click()');
    await waitUntil('document.getElementById("ntGradBody").textContent.indexOf("院試・線形代数まとめ（架空）") >= 0', 'grad notion link');
    await assertNoOverflow('院試', 1280);
    ok('5. 院試：全5タブ（間違いの記録・チェックイン・ルール・スコア・ノート）が動作する');

    // 6. AI活用：独立表示5タブすべて
    await evalJs('document.querySelector("#menu button[data-page=\\"AI活用\\"][data-tab=\\"judge\\"]").click()');
    await waitUntil('!document.getElementById("aiPage").classList.contains("hidden")', 'aiPage visible');
    await waitUntil('document.getElementById("aitStack").textContent.indexOf("架空AI活用カード（判定待ち）") >= 0', 'ai judge loaded');
    var maybeBadge = await evalJs('document.getElementById("aitMaybeBadge").textContent.trim()');
    assert.strictEqual(maybeBadge, '1', '導入済みかも件数バッジが1であること');

    var aiTabs = [
      ['hold', '架空AI活用カード（保留）'],
      ['adopt', '架空AI活用カード（採用）'],
      ['reject', '架空AI活用カード（不採用）'],
      ['maybe', '架空AI活用カード（導入済みかも）']
    ];
    for (var ai = 0; ai < aiTabs.length; ai++) {
      var at = aiTabs[ai];
      await evalJs('document.querySelector("#aiTabs button[data-tab=\\"' + at[0] + '\\"]").click()');
      await waitUntil('document.getElementById("aitList").textContent.indexOf(' + JSON.stringify(at[1]) + ') >= 0', 'ai tab ' + at[0]);
    }
    await assertNoOverflow('AI活用', 1280);
    ok('6. AI活用：独立表示と全5タブ（判定・保留・採用・不採用・導入済みかも）が動作する');

    // 7. 390px モバイル幅で全残存画面の横はみ出し確認
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await assertNoOverflow('AI活用', 390);
    await evalJs('document.getElementById("back").click()');
    await waitUntil('!document.getElementById("home").classList.contains("hidden")', 'back to home');
    await assertNoOverflow('ホーム', 390);
    await evalJs('document.querySelector("#menu button[data-page=\\"自動化\\"][data-tab=\\"sweep\\"]").click()');
    await assertNoOverflow('自動化>懸賞', 390);
    await evalJs('document.querySelector("#autoTabs button[data-tab=\\"rules\\"]").click()');
    await assertNoOverflow('自動化>ルール', 390);
    await evalJs('document.querySelector("#menu button[data-page=\\"勉強\\"][data-tab=\\"grade\\"]").click()');
    await assertNoOverflow('勉強>成績', 390);
    await evalJs('document.querySelector("#menu button[data-page=\\"院試\\"][data-tab=\\"scores\\"]").click()');
    await assertNoOverflow('院試>スコア', 390);
    ok('7. 390px・1280px とも全残存画面で横はみ出しなし');

    assert.deepStrictEqual(errors, [], 'コンソール/ページエラーが発生: ' + errors.join('\n'));
    ok('8. 全操作通してコンソールエラー・未処理例外 0件');
    console.log(pass + ' 件 ok');
  } finally {
    if (cdp) try { cdp.close(); } catch (e) {}
    try { chrome.proc.kill('SIGKILL'); } catch (e) {}
    try { fs.rmSync(chrome.userDir, { recursive: true, force: true }); } catch (e) {}
    server.close();
  }
}

run().catch(function (err) {
  console.error('FAIL:', err && err.stack ? err.stack : err);
  process.exit(1);
});
