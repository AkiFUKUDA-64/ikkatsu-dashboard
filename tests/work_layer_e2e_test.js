// 合格条件 9＋レビュー強化 E2E 検証（実 Chrome CDP）
// ・幅 390px（固定値 390 比較）と 1280px（固定値 1280 比較）で横はみ出しゼロ
// ・作業層の承認ボタン・全停止ボタン・全体再開ボタン・単位停止/再開ボタンを実クリック検証
// ・期限切れカードの承認ボタン非表示を確認
// ・既存ルール提案の変更前後比較表＋送信前取り消し（取り消すボタンでAPI未送信）を確認
// ・v78で削除したX投稿承認UIが復活していないことを確認
// ・XSS遮断＆既存全17タブ回帰＆コンソール/ページエラー0件
// 実行: node tests/work_layer_e2e_test.js
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');
const { makeGas } = require('./fake_gas');

const WEB = path.join(__dirname, '..');
const WORK_JS = path.join(WEB, 'gas', '作業層.js');
const CHROME = process.env.CHROME ||
  (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome'
    : '/opt/ms-playwright/chromium-1255/chrome-linux64/chrome');

const OWNER_KEY = 'a'.repeat(96);

function makeServerBackend() {
  const g = makeGas();
  const ctx = g.ctx;
  let nowMs = Date.parse('2026-12-31T10:00:00+09:00');
  const spreadsheets = {};
  const legacyCalls = [];
  const workCalls = [];

  const RealDate = Date;
  function FakeDate() {
    if (arguments.length === 0) return new RealDate(nowMs);
    if (arguments.length === 1) return new RealDate(arguments[0]);
    return new (Function.prototype.bind.apply(RealDate, [null].concat(Array.prototype.slice.call(arguments))))();
  }
  FakeDate.now = () => nowMs;
  FakeDate.parse = RealDate.parse;
  FakeDate.UTC = RealDate.UTC;
  FakeDate.prototype = RealDate.prototype;
  ctx.Date = FakeDate;
  ctx.aitNowIso_ = () => ctx.Utilities.formatDate(new FakeDate(), 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm:ssXXX");

  function makeSheet(name) {
    const rows = [];
    return {
      _rows: rows,
      getName: () => name,
      getLastRow: () => rows.length,
      appendRow: (arr) => rows.push(arr.slice()),
      getRange: (r, c, nr, nc) => ({
        setNumberFormat: () => {},
        getValues: () => {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const src = rows[r - 1 + i] || [];
            const line = [];
            for (let j = 0; j < nc; j++) line.push(src[c - 1 + j] === undefined ? '' : src[c - 1 + j]);
            out.push(line);
          }
          return out;
        },
        setValues: (vals) => {
          for (let i = 0; i < vals.length; i++) {
            if (!rows[r - 1 + i]) rows[r - 1 + i] = [];
            for (let j = 0; j < vals[i].length; j++) rows[r - 1 + i][c - 1 + j] = vals[i][j];
          }
        }
      })
    };
  }
  ctx.SpreadsheetApp = {
    create: (name) => {
      const id = 'ss_e2e';
      const sheets = [makeSheet('シート1')];
      const ss = {
        getId: () => id,
        getSheets: () => sheets.slice(),
        getSheetByName: (n) => sheets.find((s) => s.getName() === n) || null,
        insertSheet: (n) => { const s = makeSheet(n); sheets.push(s); return s; },
        deleteSheet: (s) => { const idx = sheets.indexOf(s); if (idx >= 0) sheets.splice(idx, 1); }
      };
      spreadsheets[id] = ss;
      const f = g.addFile(name, ''); f.id = id; f.getId = () => id; f.moveTo = (fl) => { f.parent = fl.getId(); };
      g.files[id] = f;
      return ss;
    },
    openById: (id) => spreadsheets[id],
    flush: () => {}
  };
  ctx.UrlFetchApp = { fetch: () => ({ getResponseCode: () => 200 }) };
  ctx.DriveApp.getFoldersByName = (name) => {
    const list = Object.keys(g.folders).map((k) => g.folders[k]).filter((f) => f.name === name);
    let i = 0;
    return { hasNext: () => i < list.length, next: () => list[i++] };
  };

  g.load(WORK_JS);
  g.props['WORK_KEY_ムニン'] = 'E2E_KEY_MUNIN_' + '1'.repeat(24);
  g.props['WORK_KEY_フギン'] = 'E2E_KEY_HUGIN_' + '2'.repeat(24);
  ctx.wkInit();

  // 架空データ投入:
  // 1) 有効な承認カード（XSS ペイロード含む）
  ctx.wkMemory({ unit_id: 'u_ikkatsu', summary: '画面変更は幅390pxと1280pxで確認する', body: '架空記憶' }, 'ムニン');
  const sub1 = ctx.wkSubmit({ unit_id: 'u_ikkatsu', body: '【架空】テスト反映承認 <img src=x onerror="window.__xss=1">' });
  ctx.wkRoute({ request_id: sub1.request.id, assignee: 'フギン' }, 'ムニン');
  const gate1 = ctx.wkGate({
    request_id: sub1.request.id,
    kind: 'deploy',
    target: 'test-deploy <script>window.__xss=2</script>',
    what_changes: '作業層画面をテスト反映',
    audit_result: '独立監査OK（秘密情報なし）',
    rollback: 'git revert で1手順復元',
    content: 'e2e-v79'
  }, 'フギン');

  // 2) 期限切れ承認カード（25時間前に発行された状態を作る）
  const subExp = ctx.wkSubmit({ unit_id: 'u_board', body: '【架空】期限切れカード表示確認' });
  ctx.wkRoute({ request_id: subExp.request.id, assignee: 'フギン' }, 'ムニン');
  const savedNow = nowMs;
  nowMs = savedNow - 26 * 3600 * 1000;
  const gateExp = ctx.wkGate({
    request_id: subExp.request.id,
    kind: 'deploy',
    target: 'expired-deploy-card',
    what_changes: '期限切れ検証',
    audit_result: '監査OK',
    rollback: '戻し方',
    content: 'exp-v1'
  }, 'フギン');
  nowMs = savedNow;

  // 3) 通常のソロ稼働依頼
  const sub2 = ctx.wkSubmit({ unit_id: 'u_lms', body: '【架空】ソロ稼働テスト依頼' });
  assert.ok(sub2.ok);

  let legacyRulesState = [
    { id: 'rp_e2e_1', key: 'rule:rp_e2e_1', tabName: 'LMS除外', row: 2, before: ['旧キーワード', 'ON'], after: ['新キーワード', 'OFF'], reason: '【架空】重複除外', source: 'フギン', count: 1, at: '2026-12-31T09:00:00+09:00' }
  ];

  const opsViewData = () => {
    const iso = (minAgo) => new Date(Date.now() - minAgo * 60000).toISOString();
    return {
      ledger: { schema_version: 1, rev: 1, updated_at: iso(10), updated_by: 'テスト' },
      observed: { schema_version: 1, generated_at: iso(2), ledger_rev_seen: 1 },
      settings: { green_factor: 2, late_factor: 4, review_days: 30 },
      items: [
        {
          project: { id: 'lms', name: '大学課題同期', status: '稼働', kind: 'scheduled', roles: { design: 'Gemini', build: 'Claude', run: 'GAS', decide: '本人' }, expected_interval_min: 60, observe: [{ type: 'state_last_run' }], unverified: [], reviewed_at: '2026-12-30' },
          observed: { last_run_at: iso(15), source: 'state_last_run', ok: true }
        },
        {
          project: { id: 'ops_stopped', name: '架空停止ジョブ', status: '稼働', kind: 'scheduled', roles: { design: 'ムニン', build: 'フギン', run: 'VM', decide: '本人' }, expected_interval_min: 15, observe: [{ type: 'heartbeat' }], unverified: [], reviewed_at: '2026-12-30' },
          observed: { last_run_at: iso(120), source: 'heartbeat', ok: true }
        }
      ],
      diffs: [],
      not_in_ledger: [],
      errors: {}
    };
  };

  function handle(body) {
    const wkRes = ctx.wkHandlePost_(body);
    if (wkRes !== null) return wkRes;
    if (body.key !== OWNER_KEY) return null;
    const a = body.action, p = body.params || {};
    const ok = (d) => ({ ok: true, data: d });

    if (a.startsWith('wk_')) workCalls.push({ action: a, params: p });
    if (a === 'wk_home') return ok(ctx.wkHome(p));
    if (a === 'wk_unit') return ok(ctx.wkUnit(p));
    if (a === 'wk_submit') return ok(ctx.wkSubmit(p));
    if (a === 'wk_assign') return ok(ctx.wkAssign(p));
    if (a === 'wk_decide') return ok(ctx.wkDecide(p));
    if (a === 'wk_done') return ok(ctx.wkDone(p));
    if (a === 'wk_stop') return ok(ctx.wkStop(p));
    if (a === 'wk_resume') return ok(ctx.wkResume(p));
    if (a === 'wk_graph') return ok(ctx.wkGraph(p));
    if (a === 'wk_records') return ok(ctx.wkRecords(p));

    if (a === 'ops_view') return ok(opsViewData());
    if (a === 'inbox') return ok({
      meetings: [], reportActions: [], rules: legacyRulesState, sweepWon: [], tbIssues: [], opsAnomalies: [],
      aiJudge: 0, aiMaybe: 0, hidden: [], errors: [],
      // X投稿データがあっても承認箱に復活表示されないことを検証する
      sweepBatches: [{ batchId: 'b1', slot: 'morning', date: '2026-12-31', posts: [{ id: 'sp_hidden_1', text: 'チャット承認専用のため非表示', status: 'pending' }], candidates: [] }],
      swipe: legacyRulesState.map((r) => Object.assign({ kind: 'rule' }, r))
    });
    if (a === 'rule_proposal_decide') {
      legacyCalls.push({ action: a, params: p });
      legacyRulesState = legacyRulesState.filter((x) => x.id !== p.id);
      return ok({ ok: true, id: p.id, yes: p.yes });
    }
    const guardData = {
      checkedAt: '2026-12-31 10:00',
      lms: { rules: [], recurring: [] }, grad: { rules: [] }, ep: { items: [] }, aikw: { items: [] },
      schedule: { items: [] }, memo: { items: [] }, items: { items: [] }
    };
    const gradDevData = { checkedAt: '2026-12-31 10:00', grad: null, dev: [], build: null };
    const reportsData = { checkedAt: '2026-12-31 10:00', reports: [], startable: [], subjects: [] };
    const gradesData = {
      asOf: '2026-12-31', requiredTotal: 124, categories: [],
      semesters: [{ key: '2026-fall', name: '2026秋', courses: [{ name: '電磁気学Ⅰ', credits: 2, grade: 'A', cat: '専門' }] }]
    };
    const notesData = { checkedAt: '2026-12-31 10:00', study: [], grad: [], subjects: [], requests: [] };
    if (a === 'bundle') return ok({
      user_actions: [{ project: 'focus', label: '【架空】テスト通知' }],
      automations: { checkedAt: '2026-12-31 10:00', updatedAt: '2026-12-31 09:55', lateCount: 0, items: [{ name: '大学課題同期', owner: 'GAS', judge: 'ok', status: 'ok', lastRun: '09:45', ago: '15分前' }] },
      meetings: { checkedAt: '2026-12-31 10:00', items: [] },
      reports: reportsData,
      exam_subjects: [{ name: '電磁気学Ⅰ' }],
      grades: gradesData,
      grad_records: { items: [] },
      grad_dev: gradDevData,
      guard: guardData,
      notes: notesData
    });
    if (a === 'user_actions') return ok([{ project: 'focus', label: '【架空】テスト通知' }]);
    if (a === 'meetings') return ok({ checkedAt: '2026-12-31 10:00', items: [] });
    if (a === 'automations') return ok({ checkedAt: '2026-12-31 10:00', updatedAt: '2026-12-31 09:55', lateCount: 0, items: [{ name: '大学課題同期', owner: 'GAS', judge: 'ok', status: 'ok', lastRun: '09:45', ago: '15分前' }] });
    if (a === 'sw_list') return ok({ ok: true, won: [], active: [], overdue: [], pending: [], closed: [], recent: [], todayCount: 0, today: [], slots: {}, avgDays: 14, avgFrom: 'default', checkedAt: '2026-12-31 10:00' });
    if (a === 'guard') return ok(guardData);
    if (a === 'reports') return ok(reportsData);
    if (a === 'exam_subjects') return ok([{ name: '電磁気学Ⅰ' }]);
    if (a === 'tb_jobs' || a === 'tb_list') return ok({ ok: true, jobs: [] });
    if (a === 'grades') return ok(gradesData);
    if (a === 'notes') return ok(notesData);
    if (a === 'grad_records') return ok({ items: [] });
    if (a === 'grad_dev') return ok(gradDevData);
    if (a === 'ai_tips') return ok({ checkedAt: '2026-12-31 10:00', judge: [], hold: [], adopt: [], reject: [], maybe: [], tags: [] });
    return ok({});
  }

  return { handle, legacyCalls, workCalls, gate1, gateExp };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png'
};

function startServer(backend) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/__api' && req.method === 'POST') {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          try {
            const out = backend.handle(JSON.parse(body));
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(out ? JSON.stringify(out) : '');
          } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: String(e && e.message || e) }));
          }
        });
        return;
      }
      if (u.pathname === '/config.js') {
        const raw = fs.readFileSync(path.join(WEB, 'config.js'), 'utf8')
          .replace(/API_URL:\s*'[^']*'/, "API_URL: '/__api'");
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        res.end(raw);
        return;
      }
      let rel = u.pathname === '/' ? 'index.html' : u.pathname.replace(/^\/+/, '');
      const full = path.join(WEB, rel);
      if (!full.startsWith(WEB) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const ext = path.extname(full);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function launchChrome(url) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-e2e-'));
  const proc = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--remote-debugging-port=0', '--user-data-dir=' + userDataDir, url
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error('Chrome startup timeout: ' + buf)), 15000);
    proc.stderr.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
    proc.on('exit', (code) => { clearTimeout(t); reject(new Error('Chrome exited: ' + code + ' ' + buf)); });
  });

  const httpBase = wsUrl.replace(/^ws:\/\//, 'http://').replace(/\/devtools\/browser\/.*$/, '');
  const list = await fetch(httpBase + '/json/list').then((r) => r.json());
  const pageTarget = list.find((t) => t.type === 'page');
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let id = 0;
  const inflight = new Map();
  const errors = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && inflight.has(msg.id)) {
      const { resolve, reject } = inflight.get(msg.id);
      inflight.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const ed = msg.params.exceptionDetails || {};
      errors.push('PageException: ' + (ed.exception && ed.exception.description || ed.text || JSON.stringify(ed)));
    } else if (msg.method === 'Console.messageAdded' && msg.params.message.level === 'error') {
      const txt = msg.params.message.text || '';
      if (!/gsi\/client|ERR_CONNECTION|Failed to load resource/.test(txt)) errors.push('ConsoleError: ' + txt);
    }
  };

  function send(method, params) {
    return new Promise((resolve, reject) => {
      const cid = ++id;
      inflight.set(cid, { resolve, reject });
      ws.send(JSON.stringify({ id: cid, method, params: params || {} }));
    });
  }

  await send('Runtime.enable');
  await send('Console.enable');
  await send('Page.enable');

  async function evalJs(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + JSON.stringify(r.exceptionDetails));
    return r.result ? r.result.value : undefined;
  }

  async function setViewport(w, h) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w <= 500 });
    await new Promise((r) => setTimeout(r, 120));
  }

  async function close() {
    try { ws.close(); } catch (e) {}
    try { proc.kill('SIGTERM'); } catch (e) {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
  }

  return { send, evalJs, setViewport, errors, close };
}

async function waitFor(fn, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < (timeoutMs || 6000)) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('waitFor timed out');
}

(async function main() {
  const backend = makeServerBackend();
  const { server, port } = await startServer(backend);
  const url = 'http://127.0.0.1:' + port + '/';
  let chrome;
  try {
    chrome = await launchChrome(url);
    await chrome.setViewport(1280, 800);
    await chrome.send('Page.navigate', { url });
    await waitFor(() => chrome.evalJs(`location.origin.startsWith('http://127.0.0.1') && document.readyState === 'complete'`));
    await chrome.evalJs(`localStorage.setItem('ikkatsu_session', JSON.stringify({ key: '${OWNER_KEY}', exp: Date.now() + 86400000 }));`);
    await chrome.send('Page.reload', { ignoreCache: true });
    await waitFor(() => chrome.evalJs(`!!document.getElementById('home') && !document.getElementById('home').classList.contains('hidden')`));
    // window.confirm を自動許可にして停止ボタンを実操作する
    await chrome.evalJs(`window.confirm = () => true;`);

    // 固定値（390 または 1280）と厳密比較する横はみ出し検査
    const checkNoOverflow = async (expectedWidth, label) => {
      const m = await chrome.evalJs(`({ inner: window.innerWidth, scroll: document.documentElement.scrollWidth })`);
      assert.strictEqual(m.inner, expectedWidth, `viewport幅不一致 (${label}): innerWidth=${m.inner} !== ${expectedWidth}`);
      assert.ok(m.scroll <= expectedWidth, `横はみ出し検知 (${label}): scrollWidth=${m.scroll} > ${expectedWidth}`);
      return m;
    };

    // --- 1280px デスクトップ検証 ---
    await checkNoOverflow(1280, '1280px ホーム(既存)');
    await chrome.evalJs(`document.querySelector('#menu button[data-page="作業層"]').click();`);
    await waitFor(() => chrome.evalJs(`document.querySelectorAll('#workPage .wk-req-row').length >= 3`));
    await waitFor(() => chrome.evalJs(`!!document.getElementById('wkDecisionBox')`));

    const topInfo = await chrome.evalJs(`({
      appr: document.getElementById('wkStatAppr')?.textContent,
      mach: document.getElementById('wkStatMach')?.textContent,
      stopBtn: !!document.getElementById('wkGlobalStopBtn'),
      xss: window.__xss || null
    })`);
    // 承認待ち件数は有効な新規1 + 既存ルール1 = 2件（期限切れ1とX投稿は含めない）
    assert.ok(topInfo.appr.includes('2'), '承認待ち件数は有効分のみ2件: ' + topInfo.appr);
    assert.ok(topInfo.mach.includes('停止中の機械: 1件'));
    assert.strictEqual(topInfo.stopBtn, true);
    assert.strictEqual(topInfo.xss, null);

    // 右ペインの固定順: 判断を求める一文 → 根拠3行 → 承認/修正/却下
    const decCheck = await chrome.evalJs(`(() => {
      const box = document.getElementById('wkDecisionBox');
      const p = box.querySelector('.wk-dec-prompt');
      const reasons = box.querySelectorAll('.wk-dec-reasons li');
      const btns = Array.from(box.querySelectorAll('.wk-dec-btns button')).map(b => b.textContent.trim());
      return { reasonCount: reasons.length, btns, orderOk: p.compareDocumentPosition(reasons[0]) === 4 && reasons[2].compareDocumentPosition(box.querySelector('.wk-dec-btns')) === 4 };
    })()`);
    assert.strictEqual(decCheck.reasonCount, 3);
    assert.deepStrictEqual(decCheck.btns, ['承認', '修正', '却下']);
    assert.strictEqual(decCheck.orderOk, true);
    await checkNoOverflow(1280, '1280px 作業層ホーム');

    // 実操作1: 承認箱で X投稿UI非復活・期限切れボタン非表示・ルール前後比較＋10秒取り消し・作業層承認ボタン実クリック
    await chrome.evalJs(`document.querySelector('.wk-nav-top [data-wktab="approvals"]').click();`);
    await waitFor(() => chrome.evalJs(`!!document.getElementById('wkApprovalsView')`));
    await checkNoOverflow(1280, '1280px 作業層承認箱');

    const apCheck = await chrome.evalJs(`(() => {
      const hasXBtn = !!document.querySelector('[data-sp-id]');
      const expCard = document.querySelector('[data-gate-id="${backend.gateExp.approval_id}"]');
      const expHasBtn = expCard ? !!expCard.querySelector('[data-decide]') : true;
      const expText = expCard ? expCard.textContent : '';
      const diffTable = document.querySelector('.wk-rule-diff');
      const diffText = diffTable ? diffTable.textContent : '';
      return { hasXBtn, expHasBtn, expHasLabel: expText.includes('期限切れ'), hasDiff: !!diffTable && diffText.includes('旧キーワード') && diffText.includes('新キーワード') };
    })()`);
    console.log('  [承認箱チェック]', JSON.stringify(apCheck));
    assert.strictEqual(apCheck.hasXBtn, false, 'v78で削除したX投稿承認UIを復活させないこと');
    assert.strictEqual(apCheck.expHasBtn, false, '期限切れカードに承認ボタンを出さないこと');
    assert.strictEqual(apCheck.expHasLabel, true, '期限切れ表示があること');
    assert.strictEqual(apCheck.hasDiff, true, 'ルール提案に変更前後比較表があること');

    // ルール提案ボタン押下 → 10秒取り消しバー表示 → 取り消す押下でAPI未送信のまま戻る
    await chrome.evalJs(`document.querySelector('[data-rp-id="rp_e2e_1"][data-rp-yes="1"]').click();`);
    await waitFor(() => chrome.evalJs(`!!document.getElementById('wkRuleUndoBar')`));
    await chrome.evalJs(`document.getElementById('wkRuleUndoBtn').click();`);
    await waitFor(() => chrome.evalJs(`!document.getElementById('wkRuleUndoBar') && !!document.querySelector('[data-rp-id="rp_e2e_1"]')`));
    assert.strictEqual(backend.legacyCalls.length, 0, '送信前取り消しで rule_proposal_decide が呼ばれないこと');

    // 作業層の承認ボタンを実クリック → wk_decide が hash 付きで呼ばれ、承認カードが消える
    await chrome.evalJs(`document.querySelector('[data-decide="approve"][data-aid="${backend.gate1.approval_id}"]').click();`);
    await waitFor(() => chrome.evalJs(`!document.querySelector('[data-decide="approve"][data-aid="${backend.gate1.approval_id}"]')`));
    assert.ok(backend.workCalls.some((c) => c.action === 'wk_decide' && c.params.approval_id === backend.gate1.approval_id && c.params.hash === backend.gate1.hash));

    // 実操作2: 全停止ボタン → バナー表示 → 全体再開ボタン → バナー消失
    await chrome.evalJs(`document.getElementById('wkGlobalStopBtn').click();`);
    await waitFor(() => chrome.evalJs(`!!document.getElementById('wkGlobalStopBanner')`));
    assert.ok(backend.workCalls.some((c) => c.action === 'wk_stop' && c.params.scope === 'global'));
    await chrome.evalJs(`document.getElementById('wkBannerResumeBtn').click();`);
    await waitFor(() => chrome.evalJs(`!document.getElementById('wkGlobalStopBanner') && !!document.getElementById('wkGlobalStopBtn')`));
    assert.ok(backend.workCalls.some((c) => c.action === 'wk_resume' && c.params.scope === 'global'));

    // 実操作3: ホームで単位停止ボタン → 単位再開ボタン
    await chrome.evalJs(`document.querySelector('.wk-nav-top [data-wktab="home"]').click();`);
    await waitFor(() => chrome.evalJs(`!!document.getElementById('wkUnitStopBtn')`));
    await chrome.evalJs(`document.getElementById('wkUnitStopBtn').click();`);
    await waitFor(() => chrome.evalJs(`!!document.getElementById('wkUnitResumeBtn')`));
    assert.ok(backend.workCalls.some((c) => c.action === 'wk_stop' && c.params.scope === 'unit'));
    await chrome.evalJs(`document.getElementById('wkUnitResumeBtn').click();`);
    await waitFor(() => chrome.evalJs(`!document.getElementById('wkUnitResumeBtn') && !!document.getElementById('wkUnitStopBtn')`));
    assert.ok(backend.workCalls.some((c) => c.action === 'wk_resume' && !!c.params.unit_id));

    // グループ一覧（6分野・22単位）＆記録＋2D記憶グラフ
    await chrome.evalJs(`document.querySelector('.wk-nav-top [data-wktab="groups"]').click();`);
    await waitFor(() => chrome.evalJs(`document.querySelectorAll('.wk-unit-card').length === 22`));
    assert.strictEqual(await chrome.evalJs(`document.querySelectorAll('.wk-field-h').length`), 6);
    await checkNoOverflow(1280, '1280px 作業層グループ');

    await chrome.evalJs(`document.querySelector('.wk-nav-top [data-wktab="records"]').click();`);
    await waitFor(() => chrome.evalJs(`!!document.querySelector('.wk-svg')`));
    assert.ok((await chrome.evalJs(`document.getElementById('wkRecordsView').textContent`)).includes('未計測'));
    await checkNoOverflow(1280, '1280px 作業層記録');

    // --- 390px スマホ幅検証（固定値 390 比較） ---
    await chrome.setViewport(390, 844);
    await chrome.evalJs(`document.querySelector('.wk-nav-bottom [data-wktab="home"]').click();`);
    await waitFor(() => chrome.evalJs(`document.querySelectorAll('.wk-nav-bottom .wk-nav-btn').length === 4`));
    const mobNavLabels = await chrome.evalJs(`Array.from(document.querySelectorAll('.wk-nav-bottom .wk-nav-btn')).map(b => b.textContent.replace(/\\d+$/, '').trim())`);
    assert.deepStrictEqual(mobNavLabels, ['ホーム', 'グループ', '承認箱', '記録']);
    await checkNoOverflow(390, '390px 作業層ホーム');

    await chrome.evalJs(`document.querySelector('#workPage .wk-req-row').click();`);
    await waitFor(() => chrome.evalJs(`document.getElementById('wkRightPane').classList.contains('mobile-open')`));
    await checkNoOverflow(390, '390px 作業層詳細(全画面)');
    await chrome.evalJs(`document.getElementById('wkCloseMobDetail').click();`);
    await waitFor(() => chrome.evalJs(`!document.getElementById('wkRightPane').classList.contains('mobile-open')`));

    for (const tab of ['groups', 'approvals', 'records']) {
      await chrome.evalJs(`document.querySelector('.wk-nav-bottom [data-wktab="${tab}"]').click();`);
      await new Promise((r) => setTimeout(r, 150));
      await checkNoOverflow(390, '390px 作業層 ' + tab);
    }

    // --- 既存全17タブ回帰検証（390px & 1280px 固定値比較） ---
    const existingPages = [
      { sel: '#menuHome', name: 'ホーム' },
      { sel: '#menu button[data-page="会議"]', name: '会議' },
      { sel: '#menu button[data-page="自動化"][data-tab="list"]', name: '自動化:管理' },
      { sel: '#menu button[data-page="自動化"][data-tab="sweep"]', name: '自動化:懸賞' },
      { sel: '#menu button[data-page="自動化"][data-tab="rules"]', name: '自動化:ルール' },
      { sel: '#menu button[data-page="運用台帳"]', name: '運用台帳' },
      { sel: '#menu button[data-page="勉強"][data-tab="report"]', name: '勉強:レポート' },
      { sel: '#menu button[data-page="勉強"][data-tab="ep"]', name: '勉強:予想問題' },
      { sel: '#menu button[data-page="勉強"][data-tab="grade"]', name: '勉強:成績' },
      { sel: '#menu button[data-page="勉強"][data-tab="note"]', name: '勉強:ノート' },
      { sel: '#menu button[data-page="院試"][data-tab="rec"]', name: '院試:間違い' },
      { sel: '#menu button[data-page="院試"][data-tab="checkin"]', name: '院試:チェックイン' },
      { sel: '#menu button[data-page="院試"][data-tab="rules"]', name: '院試:ルール' },
      { sel: '#menu button[data-page="院試"][data-tab="scores"]', name: '院試:スコア' },
      { sel: '#menu button[data-page="院試"][data-tab="note"]', name: '院試:ノート' },
      { sel: '#menu button[data-page="AI活用"][data-tab="judge"]', name: 'AI活用:判定' },
      { sel: '#menu button[data-page="開発"]', name: '開発' }
    ];

    for (const vp of [{ w: 390, h: 844 }, { w: 1280, h: 800 }]) {
      await chrome.setViewport(vp.w, vp.h);
      for (const p of existingPages) {
        await chrome.evalJs(`document.querySelector('${p.sel}').click();`);
        await new Promise((r) => setTimeout(r, 80));
        await checkNoOverflow(vp.w, `${vp.w}px 既存:${p.name}`);
      }
    }

    assert.strictEqual(chrome.errors.length, 0, 'コンソール/ページエラーあり: ' + chrome.errors.join(' | '));
    console.log('\n[PASS] 9) 幅390px/1280px固定値比較・承認/停止/再開ボタン実操作・期限切れ非表示・ルール比較&取り消し・X投稿非復活・既存全17タブ回帰（エラー0件）');
  } finally {
    if (chrome) await chrome.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
