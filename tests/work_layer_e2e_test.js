// 合格条件 9＋第2回レビュー強化 E2E 検証（実 Chrome CDP）
// ・幅 390px（固定値 390 比較）と 1280px（固定値 1280 比較）で横はみ出しゼロ
// ・作業層の承認・全停止・全体再開・単位停止/再開・期限切れ再作業戻しボタンを実クリック検証
// ・中身なし（has_content: false）表示、期限切れカードの承認ボタン非表示を確認
// ・既存ルール提案: 2件を0.5秒差で連続承認して両方送信されること＋API ok:false 時に失敗表示になること＋取り消し機能を確認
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
    let maxRows = 1000;
    return {
      _rows: rows,
      getName: () => name,
      getLastRow: () => rows.length,
      getMaxRows: () => maxRows,
      insertRowsAfter: (after, howMany) => { maxRows += howMany; },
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

  // 1) 有効な deploy 承認カード（XSS ペイロード含む）
  ctx.wkMemory({ unit_id: 'u_ikkatsu', summary: '画面変更は幅390pxと1280pxで確認する', body: '架空記憶' }, 'ムニン');
  const sub1 = ctx.wkSubmit({ unit_id: 'u_ikkatsu', body: '【架空】テスト反映承認 <img src=x onerror="window.__xss=1">' });
  ctx.wkRoute({ request_id: sub1.request.id, assignee: 'フギン' }, 'ムニン');
  const gate1 = ctx.wkGate({
    request_id: sub1.request.id, kind: 'deploy',
    target: 'test-deploy <script>window.__xss=2</script>',
    what_changes: '作業層画面をテスト反映', audit_result: '独立監査OK（秘密情報なし）',
    rollback: 'git revert で1手順復元', content: 'e2e-v79'
  }, 'フギン');

  // 2) 中身なし（has_content: false）の非deployカード
  const subNoContent = ctx.wkSubmit({ unit_id: 'u_daily', body: '【架空】中身なしカード確認' });
  ctx.wkRoute({ request_id: subNoContent.request.id, assignee: 'フギン' }, 'ムニン');
  const gateNoContent = ctx.wkGate({
    request_id: subNoContent.request.id, kind: 'send',
    target: 'notice-no-content', what_changes: '案内のみ', audit_result: '監査OK', rollback: '訂正'
  }, 'フギン');

  // 3) 期限切れ承認カード（26時間前）
  const subExp = ctx.wkSubmit({ unit_id: 'u_board', body: '【架空】期限切れカード表示確認' });
  ctx.wkRoute({ request_id: subExp.request.id, assignee: 'フギン' }, 'ムニン');
  const savedNow = nowMs;
  nowMs = savedNow - 26 * 3600 * 1000;
  const gateExp = ctx.wkGate({
    request_id: subExp.request.id, kind: 'deploy', target: 'expired-deploy-card',
    what_changes: '期限切れ検証', audit_result: '監査OK', rollback: '戻し方', content: 'exp-v1'
  }, 'フギン');
  nowMs = savedNow;

  // 4) 本人確認待ち依頼（wk_verify needs_owner:true）
  const subOwnerWait = ctx.wkSubmit({ unit_id: 'u_materials', body: '【架空】本人確認待ち（完了ボタン確認）' });
  ctx.wkNext({ start: true, request_id: subOwnerWait.request.id }, 'フギン');
  ctx.wkReport({ request_id: subOwnerWait.request.id, result: '資料整理完了' }, 'フギン');
  ctx.wkVerify({ request_id: subOwnerWait.request.id, pass: true, needs_owner: true, next_step: '出力結果を確認して完了してください' }, 'フギン');

  // 5) 承認前改ざんで「無効」になった承認カードを持つ依頼
  const subInvalidGate = ctx.wkSubmit({ unit_id: 'u_textbook', body: '【架空】無効カード復帰確認' });
  const gInv = ctx.wkGate({
    request_id: subInvalidGate.request.id, kind: 'deploy', target: 'invalidated-card',
    what_changes: '改ざん検証', audit_result: '監査OK', rollback: '戻し方', content: 'inv-v1'
  }, 'フギン');
  const apSh = spreadsheets[g.props['WORK_SHEET_ID']].getSheetByName('承認');
  const invRowIdx = apSh._rows.findIndex((row) => row[0] === gInv.approval_id);
  apSh._rows[invRowIdx][3] = 'tampered-before-approve';
  try {
    ctx.wkDecide({ approval_id: gInv.approval_id, decision: 'approve', hash: gInv.hash });
  } catch (e) {}

  // 5b) 使用済み承認カード（発行から26時間経過）の後に本人確認待ちになった依頼
  const subUsedThenConfirm = ctx.wkSubmit({ unit_id: 'u_focus', body: '【架空】使用済みカード26h後の本人確認待ち' });
  ctx.wkRoute({ request_id: subUsedThenConfirm.request.id, assignee: 'フギン' }, 'ムニン');
  nowMs = savedNow - 26 * 3600 * 1000;
  const gUsedOld = ctx.wkGate({
    request_id: subUsedThenConfirm.request.id, kind: 'deploy', target: 'used-old-deploy',
    what_changes: '旧反映', audit_result: '監査OK', rollback: '戻し方', content: 'used-v1'
  }, 'フギン');
  ctx.wkDecide({ approval_id: gUsedOld.approval_id, decision: 'approve', hash: gUsedOld.hash });
  ctx.wkClaim({ approval_id: gUsedOld.approval_id, content: 'used-v1' }, 'フギン');
  ctx.wkNext({ start: true, request_id: subUsedThenConfirm.request.id }, 'フギン');
  ctx.wkReport({ request_id: subUsedThenConfirm.request.id, result: '反映完了報告' }, 'フギン');
  ctx.wkVerify({ request_id: subUsedThenConfirm.request.id, pass: true, needs_owner: true, next_step: '反映後の確認をお願いします' }, 'フギン');
  nowMs = savedNow;

  // 5c) 過去に期限切れカードが残る依頼が再作業後に本人確認待ちになったケース（新規カード未発行）
  const subPastExpThenConfirm = ctx.wkSubmit({ unit_id: 'u_sweep', body: '【架空】過去期限切れカード残存の本人確認待ち' });
  ctx.wkRoute({ request_id: subPastExpThenConfirm.request.id, assignee: 'フギン' }, 'ムニン');
  nowMs = savedNow - 26 * 3600 * 1000;
  ctx.wkGate({
    request_id: subPastExpThenConfirm.request.id, kind: 'deploy', target: 'past-exp-card',
    what_changes: '旧試行', audit_result: '監査OK', rollback: '戻し方', content: 'old-v1'
  }, 'フギン');
  nowMs = savedNow;
  ctx.wkAssign({ request_id: subPastExpThenConfirm.request.id, assignee: 'フギン', reopen_expired: true });
  ctx.wkNext({ start: true, request_id: subPastExpThenConfirm.request.id }, 'フギン');
  ctx.wkReport({ request_id: subPastExpThenConfirm.request.id, result: 'カード不要で再作業完了' }, 'フギン');
  ctx.wkVerify({ request_id: subPastExpThenConfirm.request.id, pass: true, needs_owner: true, next_step: '過去期限切れがあっても完了可能' }, 'フギン');

  // 6) 通常のソロ稼働依頼
  ctx.wkSubmit({ unit_id: 'u_lms', body: '【架空】ソロ稼働テスト依頼' });

  // 既存ルール提案3件（1件取り消し確認・2件連続承認で「1件目失敗→2件目成功」の順を確認）
  let legacyRulesState = [
    { id: 'rp_undo', key: 'rule:rp_undo', tabName: 'LMS除外', row: 2, before: ['旧キーワード', 'ON'], after: ['新キーワード', 'OFF'], reason: '【架空】取り消し確認', source: 'フギン', count: 1, at: '2026-12-31T09:00:00+09:00' },
    { id: 'rp_seq_fail_first', key: 'rule:rp_seq_fail_first', tabName: '院試除外', row: 3, before: ['C'], after: ['D'], reason: '【架空】連続送信1(失敗応答)', source: 'フギン', count: 1, at: '2026-12-31T09:01:00+09:00' },
    { id: 'rp_seq_ok_after_fail', key: 'rule:rp_seq_ok_after_fail', tabName: 'LMS除外', row: 4, before: ['A'], after: ['B'], reason: '【架空】連続送信2(成功応答)', source: 'フギン', count: 1, at: '2026-12-31T09:02:00+09:00' }
  ];

  const opsViewData = () => {
    const iso = (minAgo) => new Date(Date.now() - minAgo * 60000).toISOString();
    return {
      ledger: { schema_version: 1, rev: 1, updated_at: iso(10), updated_by: 'テスト' },
      observed: { schema_version: 1, generated_at: iso(2), ledger_rev_seen: 1 },
      settings: { green_factor: 2, late_factor: 4, review_days: 30 },
      items: [
        { project: { id: 'lms', name: '大学課題同期', status: '稼働', kind: 'scheduled', roles: { design: 'Gemini', build: 'Claude', run: 'GAS', decide: '本人' }, expected_interval_min: 60, observe: [{ type: 'state_last_run' }], unverified: [], reviewed_at: '2026-12-30' }, observed: { last_run_at: iso(15), source: 'state_last_run', ok: true } },
        { project: { id: 'ops_stopped', name: '架空停止ジョブ', status: '稼働', kind: 'scheduled', roles: { design: 'ムニン', build: 'フギン', run: 'VM', decide: '本人' }, expected_interval_min: 15, observe: [{ type: 'heartbeat' }], unverified: [], reviewed_at: '2026-12-30' }, observed: { last_run_at: iso(120), source: 'heartbeat', ok: true } }
      ],
      diffs: [], not_in_ledger: [], errors: {}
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
      sweepBatches: [{ batchId: 'b1', slot: 'morning', date: '2026-12-31', posts: [{ id: 'sp_hidden_1', text: 'チャット承認専用のため非表示', status: 'pending' }], candidates: [] }],
      swipe: legacyRulesState.map((r) => Object.assign({ kind: 'rule' }, r))
    });
    if (a === 'rule_proposal_decide') {
      legacyCalls.push({ action: a, params: p });
      if (p.id === 'rp_seq_fail_first') {
        return ok({ ok: false, error: '模擬エラー：対象行が既に変更されています' });
      }
      legacyRulesState = legacyRulesState.filter((x) => x.id !== p.id);
      return ok({ ok: true, id: p.id, yes: p.yes });
    }
    const guardData = { checkedAt: '2026-12-31 10:00', lms: { rules: [], recurring: [] }, grad: { rules: [] }, ep: { items: [] }, aikw: { items: [] }, schedule: { items: [] }, memo: { items: [] }, items: { items: [] } };
    const gradDevData = { checkedAt: '2026-12-31 10:00', grad: null, dev: [], build: null };
    const reportsData = { checkedAt: '2026-12-31 10:00', reports: [], startable: [], subjects: [] };
    const gradesData = { asOf: '2026-12-31', requiredTotal: 124, categories: [], semesters: [{ key: '2026-fall', name: '2026秋', courses: [{ name: '電磁気学Ⅰ', credits: 2, grade: 'A', cat: '専門' }] }] };
    const notesData = { checkedAt: '2026-12-31 10:00', study: [], grad: [], subjects: [], requests: [] };
    if (a === 'bundle') return ok({
      user_actions: [{ project: 'focus', label: '【架空】テスト通知' }],
      automations: { checkedAt: '2026-12-31 10:00', updatedAt: '2026-12-31 09:55', lateCount: 0, items: [{ name: '大学課題同期', owner: 'GAS', judge: 'ok', status: 'ok', lastRun: '09:45', ago: '15分前' }] },
      meetings: { checkedAt: '2026-12-31 10:00', items: [] }, reports: reportsData, exam_subjects: [{ name: '電磁気学Ⅰ' }],
      grades: gradesData, grad_records: { items: [] }, grad_dev: gradDevData, guard: guardData, notes: notesData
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

  return { handle, legacyCalls, workCalls, gate1, gateNoContent, gateExp, subExp, subOwnerWait, subInvalidGate, subUsedThenConfirm, subPastExpThenConfirm };
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };

function startServer(backend) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/__api' && req.method === 'POST') {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          const out = backend.handle(JSON.parse(body));
          // rule_proposal_decide にわずかな遅延を入れて連続送信の競合を再現させる
          const delay = body.includes('rule_proposal_decide') ? 120 : 0;
          setTimeout(() => {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(out ? JSON.stringify(out) : '');
          }, delay);
        });
        return;
      }
      if (u.pathname === '/config.js') {
        const raw = fs.readFileSync(path.join(WEB, 'config.js'), 'utf8').replace(/API_URL:\s*'[^']*'/, "API_URL: '/__api'");
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        res.end(raw);
        return;
      }
      let rel = u.pathname === '/' ? 'index.html' : u.pathname.replace(/^\/+/, '');
      const full = path.join(WEB, rel);
      if (!full.startsWith(WEB) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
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
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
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
      const cid = ++id; inflight.set(cid, { resolve, reject });
      ws.send(JSON.stringify({ id: cid, method, params: params || {} }));
    });
  }
  await send('Runtime.enable'); await send('Console.enable'); await send('Page.enable');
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
    await chrome.evalJs(`window.confirm = () => true;`);

    const checkNoOverflow = async (expectedWidth, label) => {
      const m = await chrome.evalJs(`({ inner: window.innerWidth, scroll: document.documentElement.scrollWidth })`);
      assert.strictEqual(m.inner, expectedWidth, `viewport幅不一致 (${label}): ${m.inner} !== ${expectedWidth}`);
      assert.ok(m.scroll <= expectedWidth, `横はみ出し検知 (${label}): scrollWidth=${m.scroll} > ${expectedWidth}`);
    };

    await checkNoOverflow(1280, '1280px ホーム(既存)');
    await chrome.evalJs(`document.querySelector('#menu button[data-page="作業層"]').click();`);
    await waitFor(() => chrome.evalJs(`document.querySelectorAll('#workPage .wk-req-row').length >= 4`));
    await waitFor(() => chrome.evalJs(`!!document.getElementById('wkDecisionBox')`));
    assert.strictEqual(await chrome.evalJs(`window.__xss || null`), null);

    // 承認箱: 中身なし表示・期限切れ再作業戻し・X投稿非復活・ルール提案前後比較＆取り消し＆連続送信＆ok:false失敗表示
    await chrome.evalJs(`document.querySelector('.wk-nav-top [data-wktab="approvals"]').click();`);
    await waitFor(() => chrome.evalJs(`!!document.getElementById('wkApprovalsView')`));
    await checkNoOverflow(1280, '1280px 作業層承認箱');

    const apCheck = await chrome.evalJs(`(() => {
      const hasXBtn = !!document.querySelector('[data-sp-id]');
      const noContentCard = document.querySelector('[data-gate-id="${backend.gateNoContent.approval_id}"]');
      const expCard = document.querySelector('[data-gate-id="${backend.gateExp.approval_id}"]');
      const diffTable = document.querySelector('.wk-rule-diff');
      return {
        hasXBtn,
        noContentBadge: noContentCard ? noContentCard.textContent.includes('中身なし') : false,
        expHasDecideBtn: expCard ? !!expCard.querySelector('[data-decide]') : true,
        expHasReopenBtn: expCard ? !!expCard.querySelector('[data-reopen-rid]') : false,
        hasDiff: !!diffTable && diffTable.textContent.includes('旧キーワード') && diffTable.textContent.includes('新キーワード')
      };
    })()`);
    console.log('  [承認箱チェック]', JSON.stringify(apCheck));
    assert.strictEqual(apCheck.hasXBtn, false);
    assert.strictEqual(apCheck.noContentBadge, true, '中身なしバッジが表示されること');
    assert.strictEqual(apCheck.expHasDecideBtn, false, '期限切れカードに承認ボタンを出さないこと');
    assert.strictEqual(apCheck.expHasReopenBtn, true, '期限切れカードに再作業へ戻すボタンがあること');
    assert.strictEqual(apCheck.hasDiff, true);

    // 期限切れカードの「再作業へ戻す」ボタン実クリック → 復帰して期限切れカードが消える
    await chrome.evalJs(`document.querySelector('[data-reopen-rid="${backend.subExp.request.id}"]').click();`);
    await waitFor(() => chrome.evalJs(`!document.querySelector('[data-reopen-rid="${backend.subExp.request.id}"]')`));
    assert.ok(backend.workCalls.some((c) => c.action === 'wk_assign' && c.params.reopen_expired === true));

    // ルール提案 1件目: 10秒猶予中に「取り消す」→ API 未送信
    await chrome.evalJs(`document.querySelector('[data-rp-id="rp_undo"][data-rp-yes="1"]').click();`);
    await waitFor(() => chrome.evalJs(`!!document.getElementById('wkRuleUndoBar')`));
    await chrome.evalJs(`document.getElementById('wkRuleUndoBtn').click();`);
    await waitFor(() => chrome.evalJs(`!document.getElementById('wkRuleUndoBar') && !!document.querySelector('[data-rp-id="rp_undo"]')`));
    assert.strictEqual(backend.legacyCalls.length, 0);

    // ルール提案 2件を短い時間差（50ms差・猶予150ms）で「1件目失敗→2件目成功」の順で連続承認
    // ・失敗通知が後続成功で上書きされないこと
    // ・成功した2件目は即座に一覧から消えて再押しできないこと（失敗した1件目は再試行用に残る）
    await chrome.evalJs(`window.WorkLayer._setRuleUndoMs(150);`);
    await chrome.evalJs(`document.querySelector('[data-rp-id="rp_seq_fail_first"][data-rp-yes="1"]').click();`);
    await new Promise((r) => setTimeout(r, 50));
    await chrome.evalJs(`document.querySelector('[data-rp-id="rp_seq_ok_after_fail"][data-rp-yes="1"]').click();`);
    await waitFor(() => Promise.resolve(backend.legacyCalls.length === 2), 4000);
    await waitFor(() => chrome.evalJs(`(() => {
      const err = document.querySelector('.wk-notice-err');
      const okGone = !document.querySelector('[data-rule-id="rp_seq_ok_after_fail"]');
      const failLeft = !!document.querySelector('[data-rule-id="rp_seq_fail_first"]');
      return !!err && err.textContent.includes('模擬エラー') && err.textContent.includes('成功 1件') && okGone && failLeft;
    })()`), 4000);
    assert.deepStrictEqual(backend.legacyCalls.map((c) => c.params.id), ['rp_seq_fail_first', 'rp_seq_ok_after_fail']);
    await chrome.evalJs(`window.WorkLayer._setRuleUndoMs(10000);`);

    // 作業層の承認・全停止・全体再開・本人確認待ち完了・無効カード復帰・単位停止/再開ボタンを実操作
    await chrome.evalJs(`document.querySelector('[data-decide="approve"][data-aid="${backend.gate1.approval_id}"]').click();`);
    await waitFor(() => chrome.evalJs(`!document.querySelector('[data-decide="approve"][data-aid="${backend.gate1.approval_id}"]')`));

    await chrome.evalJs(`document.getElementById('wkGlobalStopBtn').click();`);
    await waitFor(() => chrome.evalJs(`!!document.getElementById('wkGlobalStopBanner')`));
    await chrome.evalJs(`document.getElementById('wkBannerResumeBtn').click();`);
    await waitFor(() => chrome.evalJs(`!document.getElementById('wkGlobalStopBanner')`));

    // ホームで本人確認待ち（needs_owner:true）依頼を開き、「確認して完了にする」で完了できること
    await chrome.evalJs(`document.querySelector('.wk-nav-top [data-wktab="home"]').click();`);
    for (const rid of [backend.subOwnerWait.request.id, backend.subUsedThenConfirm.request.id, backend.subPastExpThenConfirm.request.id]) {
      await waitFor(() => chrome.evalJs(`!!document.querySelector('.wk-req-row[data-req="${rid}"]')`));
      await chrome.evalJs(`document.querySelector('.wk-req-row[data-req="${rid}"]').click();`);
      await waitFor(() => chrome.evalJs(`!!document.getElementById('wkOwnerConfirmDoneBtn') && document.getElementById('wkOwnerConfirmDoneBtn').dataset.rid === '${rid}' && !document.getElementById('wkDecisionBox').textContent.includes('有効期限切れ')`));
      await chrome.evalJs(`document.getElementById('wkOwnerConfirmDoneBtn').click();`);
      await waitFor(() => chrome.evalJs(`!document.getElementById('wkOwnerConfirmDoneBtn')`));
      assert.ok(backend.workCalls.some((c) => c.action === 'wk_done' && c.params.request_id === rid), 'wk_done が呼ばれること: ' + rid);
    }

    // ホームで「無効」承認カードを持つ依頼を開き、無効表示と「再作業へ戻す」実操作で復帰できること
    await chrome.evalJs(`document.querySelector('.wk-req-row[data-req="${backend.subInvalidGate.request.id}"]').click();`);
    await waitFor(() => chrome.evalJs(`!!document.querySelector('#wkDecisionBox [data-reopen-rid="${backend.subInvalidGate.request.id}"]') && document.getElementById('wkDecisionBox').textContent.includes('無効')`));
    await chrome.evalJs(`document.querySelector('#wkDecisionBox [data-reopen-rid="${backend.subInvalidGate.request.id}"]').click();`);
    await waitFor(() => chrome.evalJs(`!document.querySelector('#wkDecisionBox [data-reopen-rid="${backend.subInvalidGate.request.id}"]')`));
    assert.ok(backend.workCalls.some((c) => c.action === 'wk_assign' && c.params.request_id === backend.subInvalidGate.request.id && c.params.reopen === true));

    // 単位停止・単位再開ボタンを実操作
    await waitFor(() => chrome.evalJs(`!!document.getElementById('wkUnitStopBtn')`));
    await chrome.evalJs(`document.getElementById('wkUnitStopBtn').click();`);
    await waitFor(() => chrome.evalJs(`!!document.getElementById('wkUnitResumeBtn')`));
    await chrome.evalJs(`document.getElementById('wkUnitResumeBtn').click();`);
    await waitFor(() => chrome.evalJs(`!document.getElementById('wkUnitResumeBtn')`));

    // 390px 固定値検証＋既存全17タブ回帰
    await chrome.setViewport(390, 844);
    await chrome.evalJs(`document.querySelector('.wk-nav-bottom [data-wktab="home"]').click();`);
    await checkNoOverflow(390, '390px 作業層ホーム');
    await chrome.evalJs(`document.querySelector('#workPage .wk-req-row').click();`);
    await waitFor(() => chrome.evalJs(`document.getElementById('wkRightPane').classList.contains('mobile-open')`));
    await checkNoOverflow(390, '390px 作業層詳細');
    await chrome.evalJs(`document.getElementById('wkCloseMobDetail').click();`);
    for (const tab of ['groups', 'approvals', 'records']) {
      await chrome.evalJs(`document.querySelector('.wk-nav-bottom [data-wktab="${tab}"]').click();`);
      await new Promise((r) => setTimeout(r, 120));
      await checkNoOverflow(390, '390px 作業層 ' + tab);
    }

    const existingPages = [
      '#menuHome', '#menu button[data-page="会議"]',
      '#menu button[data-page="自動化"][data-tab="list"]', '#menu button[data-page="自動化"][data-tab="sweep"]', '#menu button[data-page="自動化"][data-tab="rules"]',
      '#menu button[data-page="運用台帳"]',
      '#menu button[data-page="勉強"][data-tab="report"]', '#menu button[data-page="勉強"][data-tab="ep"]', '#menu button[data-page="勉強"][data-tab="grade"]', '#menu button[data-page="勉強"][data-tab="note"]',
      '#menu button[data-page="院試"][data-tab="rec"]', '#menu button[data-page="院試"][data-tab="checkin"]', '#menu button[data-page="院試"][data-tab="rules"]', '#menu button[data-page="院試"][data-tab="scores"]', '#menu button[data-page="院試"][data-tab="note"]',
      '#menu button[data-page="AI活用"][data-tab="judge"]', '#menu button[data-page="開発"]'
    ];
    for (const vp of [{ w: 390, h: 844 }, { w: 1280, h: 800 }]) {
      await chrome.setViewport(vp.w, vp.h);
      for (const sel of existingPages) {
        await chrome.evalJs(`document.querySelector('${sel}').click();`);
        await new Promise((r) => setTimeout(r, 60));
        await checkNoOverflow(vp.w, `${vp.w}px 既存:${sel}`);
      }
    }

    assert.strictEqual(chrome.errors.length, 0, 'コンソール/ページエラーあり: ' + chrome.errors.join(' | '));
    console.log('\n[PASS] 9) 幅390px/1280px固定値比較・連続ルール失敗維持＆成功除外・本人確認待ち完了・無効/期限切れ復帰・中身なし表示・承認/停止/再開実操作・既存全17タブ回帰（エラー0件）');
  } finally {
    if (chrome) await chrome.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
