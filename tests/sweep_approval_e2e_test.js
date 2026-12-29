// Driveフォルダ独立化追随＆懸賞承認UI削除（v78・2026-12-29）の実 Chrome CDP E2E 検証
// 検証内容：
//  1. あなた待ち（ホーム）：sc_submit / sp_submit / legacy project:'sweep' があっても懸賞承認項目は一切残らない（当選通知のみ表示）
//  2. 懸賞タブ：当選日カレンダー（#seSection）のみ表示され、承認UI（#scBox / #swList / #spSection / SweepPosts）が削除されている
//  3. 応募記録（sw_entry）→ 当選日カレンダー（sw_list）→ 当選確認（sw_ack）が正常動作する（朝11＋昼10＝今日21件）
//  4. 勉強 > レポート作成：レポート一覧（RPT-001 / RPT-002）がダッシュボードに表示される
//  5. 教科書読み取り：電磁気学Ⅰの tb_subject_status が従来どおり返り、画面表記が「予想問題/2026秋/...」になっている
//  6. 勉強 > ノート：3階層サブフォルダの確定稿フォールバック＋授業資料/2026秋/電磁気学Ⅰ参照が正常表示され、旧パス表記が残らない
//  7. コンソール/ページエラーゼロ
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');

const WEB = path.join(__dirname, '..');
const API_MOCK = process.env.API_MOCK || path.join(__dirname, '..', '..', 'ai-tips-collector', 'tests', 'gas_mock.js');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const M = require(API_MOCK);
M.setNow(Date.parse('2026-12-29T10:00:00+09:00'));
const SKEY = 'S'.repeat(40);
M.props.SWEEP_POST_KEY_MUSE = SKEY;
const muse = (action, params) => M.post({ action, skey: SKEY, params: params || {} }).data;

// 偽フォルダ分離：EP（予想問題/2026秋）・MAT（授業資料/2026秋）・NT（オリジナルノート）・AI（root）
const epRoot = M.root.createFolder('予想問題_2026秋');
const matRoot = M.root.createFolder('授業資料_2026秋');
const ntRoot = M.root.createFolder('オリジナルノート');
const epEm = epRoot.createFolder('32471_電磁気学Ⅰ');
epEm.createFile('予想問題_電磁気学Ⅰ.md', '# 予想問題 電磁気学Ⅰ\n', 'text/markdown');
epEm.createFile('教科書読み取り_電磁気学Ⅰ.json', JSON.stringify({
  schema: 1,
  subject: '電磁気学Ⅰ',
  updated_at: '2026-12-28T12:00:00+09:00',
  pages: [
    { key: 'p1', page_number: '1', chapter: '第1章', section: '1.1', body: 'クーロンの法則', figures: [], unreadable: [], job: 'tb1', job_folder: '教科書読み取り/20261228_120000', image: 'pages/p01.jpg', image_file_id: 'img1', transcribed_at: '2026-12-28T12:00:00+09:00' },
    { key: 'p2', page_number: '2', chapter: '第1章', section: '1.2', body: 'ガウスの定理', figures: [], unreadable: [], job: 'tb1', job_folder: '教科書読み取り/20261228_120000', image: 'pages/p02.jpg', image_file_id: 'img2', transcribed_at: '2026-12-28T12:00:00+09:00' },
    { key: 'p4', page_number: '4', chapter: '第1章', section: '1.4', body: '電位', figures: [], unreadable: [], job: 'tb1', job_folder: '教科書読み取り/20261228_120000', image: 'pages/p04.jpg', image_file_id: 'img4', transcribed_at: '2026-12-28T12:00:00+09:00' }
  ]
}), 'application/json');
epEm.createFile('教科書読み取り_電磁気学Ⅰ.md', '# 教科書読み取り_電磁気学Ⅰ\n', 'text/markdown');
matRoot.createFolder('電磁気学Ⅰ');

const ntTerm = ntRoot.createFolder('2026秋');
const ntEm = ntTerm.createFolder('電磁気学Ⅰ');
ntEm.createFile('ノート確定稿_電磁気学Ⅰ_部1_2.md', '科目：電磁気学Ⅰ テスト対策 部1（第1〜5回）｜テスト：2027-01-13（水）14:55\n\nまとめ本文', 'text/markdown');
const schedFile = M.root.createFile('テスト日程表.md', [
  '# テスト日程表（2026年度秋学期）',
  '| 科目 | 実施回 | テスト日 | 時刻 | 対策開始 | 状態 | 必要コマ | ノートページ | 部ページの状態 |',
  '|---|---|---|---|---|---|---|---|---|',
  '| 電磁気学Ⅰ (6A) | 第14回 | 2027-01-13（水） | 14:55 | 2027-01-06 | 有効 | 6 | 電磁気学 | 完成 |'
].join('\n'), 'text/markdown');

const origGetFolder = M.ctx.DriveApp.getFolderById;
const origGetFile = M.ctx.DriveApp.getFileById;
M.ctx.DriveApp.getFolderById = (id) => {
  if (id === M.vm.runInContext('EP_FOLDER_ID', M.ctx)) return epRoot;
  if (id === M.vm.runInContext('MATERIALS_FOLDER_ID', M.ctx)) return matRoot;
  if (id === M.vm.runInContext('NT_FOLDER_ID', M.ctx)) return ntRoot;
  return origGetFolder(id);
};
M.ctx.DriveApp.getFileById = (id) => {
  if (id === M.vm.runInContext('NT_SCHEDULE_ID', M.ctx)) return schedFile;
  return origGetFile(id);
};

// dashboard_state にレポート一覧・会議待ち・旧 sweep user_actions を仕込む
M.ctx.__state = () => ({
  updated_at: '2026-12-29 09:50',
  user_actions: [
    { project: 'sweep', label: '旧懸賞承認の通知（出てはいけない）' },
    { project: 'focus', label: '集中ガードの通常通知' }
  ],
  meeting_waiting: [],
  reports: [
    { rpt: 'RPT-001', subject: '物理学実験', theme: '熱の仕事当量', deadline: '2026-12-20', state: '完了', folder_url: 'https://drive.example/rpt1' },
    { rpt: 'RPT-002', subject: '電磁気学Ⅰ', theme: '静電界レポート', deadline: '2027-01-10', state: 'Claude再作成待ち', folder_url: 'https://drive.example/rpt2' }
  ],
  report_startable: [],
  sweep: { candidates: [], entries: [] },
  projects: []
});
M.vm.runInContext('readState_ = function(){ return __state(); };', M.ctx);

// チャット承認待ちの候補・投稿案を仕込んでも、ダッシュボードのあなた待ちには一切出ないことを確認する
assert.ok(muse('sc_submit', { slot: 'morning', date: '2026-12-29', items: [
  { id: 'c_1', name: '候補1', prize: 'ギフト券', deadline: '2026-12-31', url: 'https://x.com/t/status/1', verdict: 'OK' }
] }).ok);
assert.ok(muse('sp_submit', { text: 'チャット承認待ちの通常投稿案', slot: 'morning' }).ok);

// 応募記録（sw_entry）：朝11件・昼10件（計21件）＋当選1件
const batch = [];
for (let k = 1; k <= 11; k++) batch.push({ id: 'x:am-' + k, platform: 'x', name: '朝実績 ' + k, prize: '賞品' + k, applied_at: '2026-12-29T09:15:00+09:00' });
for (let k = 1; k <= 10; k++) batch.push({ id: 'x:pm-' + k, platform: 'x', name: '昼実績 ' + k, prize: '昼賞品' + k, applied_at: '2026-12-29T13:15:00+09:00' });
assert.ok(muse('sw_entry', { entries: batch }).ok);
assert.ok(muse('sw_entry', { id: 'x:won-1', platform: 'x', name: '当選キャンペーン', prize: 'コーヒー券', status: 'won', applied_at: '2026-12-25T10:00:00+09:00' }).ok);

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/__api' && req.method === 'POST') {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          try {
            const r = M.post(JSON.parse(body));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(r ? JSON.stringify(r) : '');
          } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: String(e && e.message || e) }));
          }
        });
        return;
      }
      if (u.pathname === '/config.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        res.end("var RULES_LABEL='ルール';var APP_VERSION='v78';window.APP_CONFIG={API_URL:'/__api',CLIENT_ID:'fake'};\n");
        return;
      }
      const rel = decodeURIComponent(u.pathname === '/' ? 'index.html' : u.pathname.replace(/^\/+/, ''));
      const fp = path.join(WEB, rel);
      if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
        fs.createReadStream(fp).pipe(res);
      } else {
        res.writeHead(404); res.end('not found');
      }
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function launchChrome(url) {
  const proc = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--mute-audio', '--remote-debugging-port=0', '--window-size=430,900', url
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let errBuf = '';
    const timer = setTimeout(() => reject(new Error('Chrome startup timeout: ' + errBuf)), 20000);
    proc.stderr.on('data', (d) => {
      errBuf += d.toString();
      const m = errBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on('exit', (c) => { clearTimeout(timer); reject(new Error('Chrome exited ' + c + ': ' + errBuf)); });
  });
  const baseHttp = wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '');
  const pages = await (await fetch(baseHttp + '/json/list')).json();
  const ws = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let nextId = 1;
  const pending = new Map(), pageErrors = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.rej(new Error(msg.error.message)); else p.res(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      pageErrors.push(JSON.stringify(msg.params.exceptionDetails));
    }
  };
  const send = (method, params) => new Promise((res, rej) => {
    const id = nextId++;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  await send('Page.enable'); await send('Runtime.enable');
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const waitFor = async (expr, ms = 12000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await evalJs('Boolean(' + expr + ')')) return;
      await new Promise((r) => setTimeout(r, 120));
    }
    throw new Error('waitFor timeout: ' + expr);
  };
  return { send, evalJs, waitFor, pageErrors, close: async () => { try { ws.close(); } catch (e) {} try { proc.kill(); } catch (e) {} } };
}

(async () => {
  const { server, port } = await startServer();
  const ch = await launchChrome('about:blank');
  try {
    await ch.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `localStorage.setItem('ikkatsu_session', JSON.stringify({ key: '${M.KEY}', exp: Date.now() + 86400000 }));
               if (navigator.serviceWorker) navigator.serviceWorker.register = () => Promise.resolve();`
    });
    await ch.send('Page.navigate', { url: 'http://127.0.0.1:' + port + '/' });
    await ch.waitFor('document.getElementById("waitBody") && /懸賞に当選：当選キャンペーン/.test(document.getElementById("waitBody").textContent)');

    // 1. ホーム「あなた待ち」に懸賞承認項目が残らないこと（当選通知と通常通知のみ）
    const home = await ch.evalJs(`({
      waitText: document.getElementById('waitBody').textContent,
      hasSweepPanel: !!document.getElementById('ibSweepPanel'),
      hasSweepPostsObj: typeof window.SweepPosts !== 'undefined'
    })`);
    assert.strictEqual(home.hasSweepPanel, false, 'ホームに懸賞承認パネルが無い');
    assert.strictEqual(home.hasSweepPostsObj, false, 'SweepPosts が読み込まれていない');
    assert.ok(!/懸賞の応募候補|懸賞の投稿予定|旧懸賞承認/.test(home.waitText), home.waitText);
    assert.ok(/懸賞に当選：当選キャンペーン/.test(home.waitText), '当選通知は残る');
    assert.ok(/集中ガードの通常通知/.test(home.waitText), '他の通知は残る');
    console.log('  ok  1: あなた待ちに懸賞承認項目が残らない（当選通知・他通知のみ）');

    // 2. 懸賞タブは当選日カレンダー（#seSection）のみ＋今日21件＋当選確認
    await ch.evalJs(`document.querySelector('#menu button[data-page="自動化"][data-tab="sweep"]').click()`);
    await ch.waitFor('document.getElementById("seTodayBadge") && /今日 21件/.test(document.getElementById("seTodayBadge").textContent)');
    const sweepDom = await ch.evalJs(`({
      hasScBox: !!document.getElementById('scBox'),
      hasSwList: !!document.getElementById('swList'),
      hasSpSection: !!document.getElementById('spSection'),
      hasSeSection: !!document.getElementById('seSection'),
      badge: document.getElementById('seTodayBadge').textContent,
      seText: document.getElementById('seList').textContent
    })`);
    assert.strictEqual(sweepDom.hasScBox, false);
    assert.strictEqual(sweepDom.hasSwList, false);
    assert.strictEqual(sweepDom.hasSpSection, false);
    assert.strictEqual(sweepDom.hasSeSection, true);
    assert.strictEqual(sweepDom.badge, '今日 21件');
    assert.ok(/朝 11件 ／ 昼 10件 ／ 夜 0件/.test(sweepDom.seText), sweepDom.seText);
    assert.ok(/当選キャンペーン/.test(sweepDom.seText), sweepDom.seText);
    // 当選を確認
    await ch.evalJs(`document.querySelector('#seList [data-ack]').click()`);
    await ch.waitFor('!document.querySelector("#seList [data-ack]")');
    console.log('  ok  2・3: 懸賞タブは当選日カレンダーのみ表示（今日21件・内訳・当選確認 OK）');

    // 3. 勉強 > レポート作成 にレポート一覧が表示される
    await ch.evalJs(`document.querySelector('#menu button[data-page="勉強"][data-tab="report"]').click()`);
    await ch.waitFor('/RPT-002/.test(document.getElementById("rpList").textContent) && /RPT-001/.test(document.getElementById("rpFinished").textContent)');
    console.log('  ok  4: レポート一覧（RPT-001・RPT-002）がダッシュボードに表示');

    // 4. 教科書読み取りの科目ステータスが電磁気学Ⅰで従来どおり返ること＋画面UI表示＆新パス表記
    const tbSt = M.call('tb_subject_status', { subject: '電磁気学Ⅰ' });
    assert.strictEqual(tbSt.exists, true);
    assert.strictEqual(tbSt.totalEntries, 3);
    assert.strictEqual(tbSt.numberedCount, 3);
    assert.strictEqual(tbSt.pageRange, '1-4');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(tbSt.missing)), ['3']);
    await ch.evalJs(`document.querySelector('#menu button[data-page="勉強"][data-tab="ep"]').click()`);
    await ch.waitFor('/電磁気学Ⅰ/.test(document.getElementById("epSubject").textContent)');
    await ch.evalJs(`document.getElementById('tbOpenFromEp').click()`);
    await ch.waitFor('!document.getElementById("tbView").classList.contains("hidden") && document.querySelector("#tbSubject option[value=\'電磁気学Ⅰ\']")');
    await ch.evalJs(`const s = document.getElementById('tbSubject'); s.value = '電磁気学Ⅰ'; s.dispatchEvent(new Event('change'));`);
    await ch.waitFor('!document.getElementById("tbPatchCard").classList.contains("hidden") && /p\\.1〜p\\.4/.test(document.getElementById("tbPatchSummary").textContent)');
    const tbUi = await ch.evalJs(`({
      summary: document.getElementById('tbPatchSummary').textContent,
      missing: document.getElementById('tbPatchMissing').textContent,
      epText: document.getElementById('epTab').textContent
    })`);
    assert.ok(/p\.1〜p\.4/.test(tbUi.summary) && /欠け 1ページ/.test(tbUi.summary), tbUi.summary);
    assert.ok(/p\.3/.test(tbUi.missing), tbUi.missing);
    assert.ok(!/AI管理\/予想問題/.test(tbUi.epText), '旧パス表記なし');
    await ch.evalJs(`document.getElementById('tbBack').click()`);
    console.log('  ok  5: 教科書読み取りの科目ステータス（電磁気学Ⅰ・1-4・欠けp.3）＆画面表示 OK');

    // 5. 勉強 > ノート で3階層確定稿フォールバックが表示されること
    await ch.evalJs(`document.querySelector('#menu button[data-page="勉強"][data-tab="note"]').click()`);
    await ch.waitFor('/電磁気学Ⅰ/.test(document.getElementById("ntStudyBody").textContent)');
    const noteText = await ch.evalJs(`document.getElementById('ntStudyBody').textContent`);
    assert.ok(/電磁気学Ⅰ/.test(noteText) && /確定稿あり/.test(noteText) && /確定稿を開く/.test(noteText), noteText);
    assert.ok(!/AI管理\/オリジナルノート/.test(noteText), '旧パス表記なし');
    console.log('  ok  6: ノート画面でサブフォルダ確定稿フォールバック＆新パス表記 OK');

    assert.deepStrictEqual(ch.pageErrors, [], 'ページエラーゼロ: ' + ch.pageErrors.join('\n'));
    console.log('\nsweep_approval_e2e_test (v78) 完了（全項目 OK）');
  } finally {
    await ch.close();
    server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
