// ダッシュボード整理（v70・2026-12-25）の実 Chrome CDP E2E 検証（外部依存ゼロ：Node 26 標準 http/WebSocket + Chrome + gas_mock）
// 検証項目（1〜7）：
//  1. 会議：「議題を出す（発議）」フォームが存在しない。判断待ちフォームは正常動作。AI活用の1枚下書きボタンは無く「まとめて会議に出す」は動作。
//  2. 予想問題：「作成済みの予想問題」リストと #epView が存在しない。「予想問題を作る」と「教科書の読み取り」は残る。
//  3. 振り分け：☰メニュー項目・#routePage・window.Route が存在しない。
//  4. 成績：「累積GPA」は表示のまま、「卒業までの進捗」「区分別の単位」は初期表示で畳まれ（open=false）、クリックで展開できる。
//  5. 教科書読み取りの自動再試行：HTTP 503 一時エラー時は「自動再試行待ち」表示（トップのあなた待ちには出ない）→ 上限3回失敗後に最終失敗としてトップに表示。
//  6. あなた待ちの一本化：会議判断待ち・レポート承認/添付待ち・ルール提案・懸賞当選・教科書差し込み失敗・運用台帳異常・AI活用がトップに集約され、タップで該当画面へ遷移。懸賞の候補/投稿承認はチャット承認へ戻したためトップに出ず、懸賞タブは当選日カレンダーのみ表示。カメラは残存。
//  7. 運用台帳：正常時はトップに一切表示せず（0件・バッジ非表示）、台帳画面も「異常はありません」＋全件折りたたみ。異常時のみトップに掲出し、台帳画面で異常項目のみ展開＋正常項目折りたたみ。
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');

const WEB = path.join(__dirname, '..');
const API_MOCK = process.env.API_MOCK || path.join(__dirname, '..', '..', 'ai-tips-collector', 'tests', 'gas_mock.js');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const M = require(API_MOCK);
M.setNow(Date.now());
M.props.DISCORD_WEBHOOK_KADAI = 'https://FAKE_DISCORD/webhook';
M.props.SWEEP_POST_KEY_MUSE = 'S'.repeat(40);
M.props.RULE_PROPOSAL_KEY_MUSE = 'R'.repeat(40);

let mockState = {
  updated_at: '2026-12-25 18:00',
  user_actions: [
    { project: 'focus', label: '偽：集中ガードが止まっています' }
  ],
  meeting_waiting: [
    { num: '070', title: '整理後の会議判断テスト', summary: '要約', recommendation: 'A ― 推奨案', recommend_key: 'A', options: [{ key: 'A', text: '案A' }, { key: 'B', text: '案B' }], questions: [] }
  ],
  reports: [
    { rpt: 'RPT-020', subject: '偽教養科目', theme: '偽テーマ', state: '黒豆承認待ち', round: 1, updated: '2026-12-25 17:00', file_url: 'https://docs.example/r20' },
    { rpt: 'RPT-021', subject: '偽手動科目', theme: '添付待ち課題', state: '添付待ち', round: 0, updated: '2026-12-25 17:30', file_url: '' }
  ],
  report_startable: [],
  sweep: {
    candidates: [
      { id: 'sw1', name: '偽懸賞A', deadline: '2026-12-30', url: 'https://example.com/sw1', verdict: 'OK', note: '', prize: 'ギフト券' }
    ],
    entries: []
  },
  projects: [
    { id: 'lms', name: '大学課題同期', owner: 'GAS', last_run: '2026-12-25T17:45:00', stale_after_min: 120, status: 'ok', category: 'life' },
    { id: 'meal', name: '週次献立', owner: 'Muse', last_run: '2026-12-25T10:00:00', stale_after_min: 10080, status: 'ok', category: 'life' }
  ]
};
M.ctx.__state = () => mockState;
M.vm.runInContext('readState_ = function(){ return __state(); };', M.ctx);

// 偽の成績データ
const fakeGrades = {
  asOf: '2026-12-25 時点',
  requiredTotal: 124,
  categories: [
    { name: '教養科目', earned: 24, taking: 4, required: 28, children: [] },
    { name: '専門科目', earned: 60, taking: 12, required: 80, children: [] }
  ],
  semesters: [
    {
      key: '2026-spring', name: '2026春',
      courses: [
        { name: '線形代数', credits: 2, grade: 'A+', cat: '基礎専門' },
        { name: '電磁気学Ⅰ', credits: 2, grade: 'A', cat: '専門' }
      ]
    },
    {
      key: '2026-fall', name: '2026秋',
      courses: [
        { name: '情報処理', credits: 2, grade: null, cat: '専門' }
      ]
    }
  ]
};

// 科目フォルダと教科書読み取りの仕込み
const subjFolder = M.root.createFolder('32461_偽電磁気');
const jpeg = (mark) => Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.from('MARK:' + mark)]).toString('base64');
let geminiMode = '503';
M.setGemini((prompt, payload) => {
  if (/体制プロフィール/.test(prompt)) {
    return JSON.stringify({ results: [{ id: 'c1', maybeDone: false, reason: '' }] });
  }
  const b64 = payload.contents[0].parts[1].inline_data.data;
  const mark = Buffer.from(b64, 'base64').toString('utf8').split('MARK:')[1] || '';
  if (mark.startsWith('FAIL503') && geminiMode === '503') return { status: 503 };
  return JSON.stringify({ page_number: '15', chapter: '第1章', section: '1.1', body: 'テスト本文', figures: [], unreadable: [] });
});

// AI活用カード（採用済み1枚）
M.coll('aitc_put', {
  baseVersion: 0,
  upserts: [{
    id: 'c1', tags: ['Claude'], title: '整理テストAIカード', author: '@test', posted_at: '2026-12-25T10:00:00+09:00',
    likes: 50, content: '便利な使い方', merits: ['速い'], demerits: ['なし'], score: 4, similar: 0,
    url: 'https://x.com/test/status/999', reported_on: '2026-12-25', source: 'yahoo', status: 'ready',
    maybe_judged: true, maybe_done: false
  }]
});
M.call('ai_tips_decide', { id: 'c1', d: 'adopt' });

// 懸賞X投稿予定（1件）＋懸賞候補（単一ストア 1件）
M.post({ action: 'sp_submit', skey: M.props.SWEEP_POST_KEY_MUSE, params: { text: 'テスト投稿予定です' } });
M.post({ action: 'sc_submit', skey: M.props.SWEEP_POST_KEY_MUSE, params: { slot: 'morning', items: [{ id: 'sw1', name: '偽懸賞A', deadline: '2026-12-30', url: 'https://example.com/sw1', verdict: 'OK', note: '', prize: 'ギフト券' }] } });

// 運用台帳（最初は全件正常にセットアップ。mode: false=正常 / true=個別異常 / 'obs_stale'=ops_observed生成停止）
function setLedgerState(mode) {
  const now = Date.now();
  const iso = (minAgo) => M.ctx.Utilities.formatDate(new Date(now - minAgo * 60000), 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm:ssXXX");
  const abnormal = mode === true;
  const obsStale = mode === 'obs_stale';
  const lg = {
    schema_version: 1, rev: 7, updated_at: iso(60), updated_by: 'Antigravity',
    settings: { green_factor: 2, late_factor: 4, review_days: 30, notify: true, notify_channel: '課題' },
    projects: [
      { id: 'lms', name: '大学課題同期', status: '稼働', kind: 'scheduled', roles: { design: 'Gemini', build: 'Claude', run: 'GAS', decide: '本人' }, runner: 'GAS', trigger: '60m', expected_interval_min: 60, max_pending_min: null, observe: [{ type: 'state_last_run', key: 'lms' }], source_of_truth: [], unverified: [], reviewed_at: '2026-12-24', reviewed_by: '本人', retired_at: null, replaced_by: null, note: '' },
      { id: 'textbook', name: '教科書読み取り', status: '稼働', kind: 'event', roles: { design: 'Claude', build: 'Claude', run: 'GAS', decide: '本人' }, runner: 'GAS', trigger: '5m', expected_interval_min: 5, max_pending_min: null, observe: [{ type: 'heartbeat', key: 'textbook' }], source_of_truth: [], unverified: [], reviewed_at: '2026-12-24', reviewed_by: '本人', retired_at: null, replaced_by: null, note: '' },
      { id: 'ops_observed', name: '実績定期生成（運用台帳）', status: '稼働', kind: 'scheduled', roles: { design: 'Muse', build: 'Muse', run: 'VM', decide: '本人' }, runner: 'VM', trigger: '15m', expected_interval_min: 15, max_pending_min: null, observe: [{ type: 'file_updated', name: 'ops_observed.json' }], source_of_truth: [], unverified: [], reviewed_at: '2026-12-24', reviewed_by: '本人', retired_at: null, replaced_by: null, note: '' }
    ]
  };
  const obs = {
    schema_version: 1, generated_at: iso(obsStale ? 600 : 1), ledger_rev_seen: 7,
    runs: {
      lms: { last_run_at: iso(obsStale ? 615 : (abnormal ? 300 : 15)), source: 'state_last_run', ok: true, note: '' },
      textbook: { last_run_at: iso(obsStale ? 605 : 2), source: 'heartbeat', ok: !abnormal, note: abnormal ? 'timeout' : '' },
      ops_observed: { last_run_at: iso(obsStale ? 600 : 1), source: 'self', ok: true, note: '' }
    },
    unknown_heartbeats: obsStale ? ['hb_old.txt'] : [],
    diffs: (abnormal || obsStale) ? [{ key: 'stopped:lms', type: '稼働なのに止まっている', id: 'lms', first_seen: iso(30), notified: false }] : []
  };
  const writeRoot = (name, obj) => {
    const it = M.root.getFilesByName(name);
    if (it.hasNext()) it.next().setContent(JSON.stringify(obj));
    else M.root.createFile(name, JSON.stringify(obj), 'application/json');
  };
  writeRoot('ops_ledger.json', lg);
  writeRoot('ops_observed.json', obs);
  M.vm.runInContext("cacheDrop_(['ops_view']);", M.ctx);
}
setLedgerState(false);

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
            const parsed = JSON.parse(body);
            if (parsed.action === 'grades') {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true, data: fakeGrades }));
              return;
            }
            if (parsed.action === 'exam_subjects') {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true, data: [{ name: '偽電磁気', folderUrl: '', deliverable: null }] }));
              return;
            }
            const r = M.post(parsed);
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
  const listRes = await fetch(baseHttp + '/json/list');
  const pages = await listRes.json();
  const pageTarget = pages.find((p) => p.type === 'page');
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let nextId = 1;
  const pending = new Map();
  const pageErrors = [];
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
  const close = async () => {
    try { ws.close(); } catch (e) {}
    try { proc.kill(); } catch (e) {}
  };
  return { send, evalJs, waitFor, pageErrors, close };
}

(async () => {
  const { server, port } = await startServer();
  const origin = 'http://127.0.0.1:' + port;
  const ch = await launchChrome('about:blank');
  try {
    await ch.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `localStorage.setItem('ikkatsu_session', JSON.stringify({ key: '${M.KEY}', exp: Date.now() + 86400000 }));
               if (navigator.serviceWorker) navigator.serviceWorker.register = () => Promise.resolve();`
    });

    // ---- まず HTTP 503 で自動再試行待ちの差し込みジョブを1つ仕込む ----
    const patchJob = M.call('tb_patch_pages', { subject: '偽電磁気', totalFrames: 1, pages: [{ seq: 1, pageNumber: '15', image: jpeg('FAIL503') }] });
    assert.strictEqual(M.vm.runInContext('textbookRun()', M.ctx), 'waiting 1');

    await ch.send('Page.navigate', { url: origin + '/' });
    await ch.waitFor('document.getElementById("home") && !document.getElementById("home").classList.contains("hidden") && document.getElementById("ibOpen")');

    // === 検証 1・2・3・カメラ残存・運用台帳正常時ゼロ表示 ===
    const domCheck = await ch.evalJs(`({
      hasMpSend: !!document.getElementById('mpSend'),
      hasMpTitle: !!document.getElementById('mpTitle'),
      hasEpList: !!document.getElementById('epList'),
      hasEpView: !!document.getElementById('epView'),
      hasRouteMenu: !!document.querySelector('#menu button[data-page="振り分け"]'),
      hasRoutePage: !!document.getElementById('routePage'),
      hasRouteGlobal: typeof window.Route !== 'undefined',
      hasMdViewGlobal: typeof window.MdView !== 'undefined',
      hasSweepPostsGlobal: typeof window.SweepPosts !== 'undefined',
      hasIbSweepPanel: !!document.getElementById('ibSweepPanel'),
      hasCamBtn: !!document.getElementById('camOpen'),
      hasTbOpenBtn: !!document.getElementById('tbOpen'),
      ledgerBadgeHidden: document.getElementById('menuLedgerBadge').classList.contains('hidden'),
      waitText: document.getElementById('waitBody').textContent,
      waitRows: [...document.querySelectorAll('#waitBody .wait-list li')].map(li => li.textContent.replace('›','').trim())
    })`);
    assert.strictEqual(domCheck.hasMpSend, false, '1: 発議フォーム送信ボタンが無い');
    assert.strictEqual(domCheck.hasMpTitle, false, '1: 発議フォーム入力欄が無い');
    assert.strictEqual(domCheck.hasEpList, false, '2: 作成済みの予想問題リストが無い');
    assert.strictEqual(domCheck.hasEpView, false, '2: 予想問題ビューアが無い');
    assert.strictEqual(domCheck.hasRouteMenu, false, '3: 振り分けメニュー項目が無い');
    assert.strictEqual(domCheck.hasRoutePage, false, '3: 振り分けページが無い');
    assert.strictEqual(domCheck.hasRouteGlobal, false, '3: route.js は読み込まれていない');
    assert.strictEqual(domCheck.hasMdViewGlobal, false, '2: mdview.js は読み込まれていない');
    assert.strictEqual(domCheck.hasSweepPostsGlobal, false, '6: sweepposts.js は読み込まれていない');
    assert.strictEqual(domCheck.hasIbSweepPanel, false, '6: 懸賞承認パネルはトップに出ない');
    assert.strictEqual(domCheck.hasCamBtn, true, 'カメラボタンは残っている');
    assert.strictEqual(domCheck.hasTbOpenBtn, true, '動画（教科書の読み取り）ボタンは残っている');
    assert.strictEqual(domCheck.ledgerBadgeHidden, true, '7: 正常時は台帳メニューバッジ非表示');
    assert.ok(!/運用台帳/.test(domCheck.waitText), '7: 正常時はトップに運用台帳を出さない: ' + domCheck.waitText);
    assert.ok(!/教科書差し込み失敗/.test(domCheck.waitText), '5: 自動再試行待ち中はトップあなた待ちに出さない: ' + domCheck.waitText);
    // 6: 承認・判断待ち・添付待ちがトップあなた待ちに集約され、懸賞承認項目は出ない
    assert.ok(domCheck.waitRows.some(r => /会議 #070/.test(r)), '6: 会議判断待ちがトップに集約: ' + JSON.stringify(domCheck.waitRows));
    assert.ok(domCheck.waitRows.some(r => /RPT-020.*承認/.test(r)), '6: レポート承認がトップに集約');
    assert.ok(domCheck.waitRows.some(r => /RPT-021.*添付待ち/.test(r)), '6: レポート添付待ちがトップに集約');
    assert.ok(!domCheck.waitRows.some(r => /投稿予定|懸賞の応募候補/.test(r)), '6: 懸賞承認項目はあなた待ちに出ない: ' + JSON.stringify(domCheck.waitRows));
    console.log('  ok  1・2・3・5(再試行待ち非通知)・6(トップ集約・懸賞承認除外)・7(台帳正常時非表示)');

    // === 検証 4: 成績タブ（累積GPA表示・進捗と区分別は初期折りたたみ） ===
    await ch.evalJs(`document.querySelector('#menu button[data-page="勉強"][data-tab="grade"]').click()`);
    await ch.waitFor('!document.getElementById("gradeBody").classList.contains("hidden")');
    const gradeState = await ch.evalJs(`({
      gpaText: document.getElementById('gCum').textContent,
      progTag: document.getElementById('gProgCard').tagName,
      progOpen: document.getElementById('gProgCard').open,
      progMini: document.getElementById('gProgMini').textContent,
      catsTag: document.getElementById('gCatsCard').tagName,
      catsOpen: document.getElementById('gCatsCard').open
    })`);
    assert.strictEqual(gradeState.gpaText, '4.50', '4: 累積GPAはそのまま表示');
    assert.strictEqual(gradeState.progTag, 'DETAILS');
    assert.strictEqual(gradeState.progOpen, false, '4: 卒業までの進捗は初期折りたたみ');
    assert.ok(/修得 4 \/ 124単位/.test(gradeState.progMini), gradeState.progMini);
    assert.strictEqual(gradeState.catsTag, 'DETAILS');
    assert.strictEqual(gradeState.catsOpen, false, '4: 区分別の単位は初期折りたたみ');
    await ch.evalJs(`document.querySelector('#gProgCard summary').click(); document.querySelector('#gCatsCard summary').click();`);
    assert.strictEqual(await ch.evalJs(`document.getElementById('gProgCard').open && document.getElementById('gCatsCard').open`), true, '4: タップで展開できる');
    console.log('  ok  4: 成績（累積GPA表示のまま・卒業までの進捗/区分別の単位は初期折りたたみ＆展開可）');

    // === 検証 2 & 5: 勉強→予想問題タブ（自動再試行待ち表示・予想問題を作るは残存・作成済みリストは無し） ===
    await ch.evalJs(`document.querySelector('#studyTabs button[data-tab="ep"]').click()`);
    await ch.waitFor('/自動再試行待ち/.test(document.getElementById("tbJobs").textContent)');
    const epInfo = await ch.evalJs(`({
      hasEpSubject: !!document.getElementById('epSubject'),
      hasEpSend: !!document.getElementById('epSend'),
      tbHtml: document.getElementById('tbJobs').innerHTML
    })`);
    assert.ok(epInfo.hasEpSubject && epInfo.hasEpSend, '2: 予想問題を作るフォームは残る');
    assert.ok(/一時エラーのため自動再試行待ち（1\/3回/.test(epInfo.tbHtml), epInfo.tbHtml);
    assert.ok(!/data-act="retry"/.test(epInfo.tbHtml), '5: 自動再試行待ち中は手動再試行ボタンを出さない');
    console.log('  ok  2・5: 予想問題作成タブ＆教科書読み取りの自動再試行待ち表示');

    // === 検証 1: AI活用の採用タブ（1枚下書きボタン削除・まとめて会議に出すは残存） ===
    await ch.evalJs(`document.querySelector('#menu button[data-page="AI活用"][data-tab="adopt"]').click()`);
    await ch.waitFor('document.querySelector("#aitList .ait-row")');
    const aiCheck = await ch.evalJs(`({
      hasOldProposeBtn: !!document.querySelector('#aitList button[data-act="propose"]'),
      hasCheckbox: !!document.querySelector('#aitList input[data-pick="c1"]')
    })`);
    assert.strictEqual(aiCheck.hasOldProposeBtn, false, '1: 発議フォーム依存の1枚下書きボタンは削除済み');
    assert.strictEqual(aiCheck.hasCheckbox, true, 'AI活用のチェック選択は維持');
    await ch.evalJs(`document.querySelector('#aitList input[data-pick="c1"]').click();`);
    await ch.waitFor('!document.getElementById("aitPickBar").classList.contains("hidden")');
    await ch.evalJs(`document.getElementById('aitPickGo').click();`);
    await ch.waitFor('!document.getElementById("aitBundleBox").classList.contains("hidden") && /整理テストAIカード/.test(document.getElementById("aitBundleBody").textContent)');
    await ch.evalJs(`document.getElementById('aitBundleNo').click();`);
    console.log('  ok  1: AI活用（1枚下書き削除・まとめて会議に出す確認モーダル正常動作）');

    // === 検証 6: 懸賞タブは当選日カレンダー表示のみ（承認カードは削除済み） ===
    await ch.evalJs(`document.querySelector('#menu button[data-page="自動化"][data-tab="sweep"]').click()`);
    await ch.waitFor('document.querySelector("#seList .se-cal")');
    const sweepOrder = await ch.evalJs(`({
      order: [...document.getElementById('sweepTab').children].map(el => el.id),
      seTag: document.getElementById('seSection').tagName,
      hasScBox: !!document.getElementById('scBox'),
      hasSpSection: !!document.getElementById('spSection')
    })`);
    assert.deepStrictEqual(sweepOrder.order, ['seSection'], '6: 懸賞タブは当選日カレンダー（seSection）のみ');
    assert.strictEqual(sweepOrder.seTag, 'SECTION');
    assert.strictEqual(sweepOrder.hasScBox, false);
    assert.strictEqual(sweepOrder.hasSpSection, false);
    console.log('  ok  6: 懸賞タブ（承認カード削除・当選日カレンダー表示のみ）');

    // === 検証 7 (正常時): 運用台帳画面は「異常はありません」＋全件折りたたみ ===
    await ch.evalJs(`document.querySelector('#menu button[data-page="運用台帳"]').click()`);
    await ch.waitFor('/異常はありません/.test(document.getElementById("olHead").textContent)');
    const ledgerNormal = await ch.evalJs(`({
      head: document.getElementById('olHead').textContent,
      directItems: document.querySelectorAll('#olList > .ol-item').length,
      foldOpen: document.getElementById('olNormalFold').open,
      foldItems: document.querySelectorAll('#olNormalFold .ol-item').length
    })`);
    assert.strictEqual(ledgerNormal.directItems, 0, '7: 正常時は展開カード0件');
    assert.strictEqual(ledgerNormal.foldOpen, false, '7: 正常時は全項目が折りたたまれている');
    assert.strictEqual(ledgerNormal.foldItems, 3);
    console.log('  ok  7: 運用台帳画面（正常時は最小表示＋全件折りたたみ）');

    // === 検証 5 (最終失敗) & 6 & 7 (異常時): 自動再試行上限到達＋運用台帳異常発生 → トップ集約＆ジャンプ ===
    const realNow = Date.now();
    for (let i = 0; i < 3; i++) {
      M.setNow(M.getNow() + 16 * 60 * 1000);
      M.vm.runInContext('textbookRun()', M.ctx);
    }
    M.setNow(realNow);
    setLedgerState(true);
    await ch.evalJs(`document.getElementById('menuHome').click();`);
    await ch.waitFor('/教科書差し込み失敗/.test(document.getElementById("waitBody").textContent) && /運用台帳の異常/.test(document.getElementById("waitBody").textContent)');
    const abHome = await ch.evalJs(`({
      rows: [...document.querySelectorAll('#waitBody .wait-list li')].map(li => li.textContent.replace('›','').trim()),
      badge: document.getElementById('menuLedgerBadge').textContent,
      badgeHidden: document.getElementById('menuLedgerBadge').classList.contains('hidden')
    })`);
    assert.ok(abHome.rows.some(r => /教科書差し込み失敗：偽電磁気/.test(r)), JSON.stringify(abHome.rows));
    assert.ok(abHome.rows.some(r => /運用台帳の異常/.test(r)), JSON.stringify(abHome.rows));
    assert.strictEqual(abHome.badgeHidden, false, '7: 異常時は台帳メニューバッジが表示される');
    assert.ok(Number(abHome.badge) >= 2);

    // 差し込み失敗をタップ → 教科書読み取りの該当ジョブへ遷移し「自動再試行 3回後も失敗」が出る
    await ch.evalJs(`[...document.querySelectorAll('#waitBody .wait-go')].find(b => /教科書差し込み失敗/.test(b.textContent)).click()`);
    await ch.waitFor('!document.getElementById("studyPage").classList.contains("hidden") && /自動再試行 3回後も失敗/.test(document.getElementById("tbJobs").textContent)');
    assert.ok(await ch.evalJs(`!!document.querySelector('#tbJobs .tb-job[data-job="${patchJob.jobId}"]')`), '6: 該当ジョブ行へジャンプ可能');

    // ホームに戻り「運用台帳の異常」をタップ → 異常項目だけ展開・正常は0件（2件とも異常）
    await ch.evalJs(`document.getElementById('menuHome').click();`);
    await ch.waitFor('/運用台帳の異常/.test(document.getElementById("waitBody").textContent)');
    await ch.evalJs(`[...document.querySelectorAll('#waitBody .wait-go')].find(b => /運用台帳の異常/.test(b.textContent)).click()`);
    await ch.waitFor('!document.getElementById("ledgerPage").classList.contains("hidden") && /異常があります/.test(document.getElementById("olHead").textContent)');
    const ledgerAb = await ch.evalJs(`({
      directItems: document.querySelectorAll('#olList > .ol-item').length,
      extraVisible: !document.getElementById('olExtra').classList.contains('hidden'),
      extraText: document.getElementById('olExtra').textContent
    })`);
    assert.strictEqual(ledgerAb.directItems, 2, '7: 異常項目が展開表示される');
    assert.strictEqual(ledgerAb.extraVisible, true, '7: 食い違いが表示される');
    assert.ok(/食い違い/.test(ledgerAb.extraText));
    console.log('  ok  5・6・7: 自動再試行上限後の失敗集約＆運用台帳異常時のトップ表示・画面展開ジャンプ');

    // === 検証 6: 当選があるときは懸賞タブの当選日カレンダーへジャンプして確認できる ===
    M.post({ action: 'sw_entry', skey: M.props.SWEEP_POST_KEY_MUSE, params: { id: 'x:win1', platform: 'x', name: '偽当選懸賞', prize: 'ギフト券', status: 'won' } });
    await ch.evalJs(`document.getElementById('menuHome').click();`);
    await ch.waitFor('/懸賞に当選：偽当選懸賞/.test(document.getElementById("waitBody").textContent)');
    await ch.evalJs(`[...document.querySelectorAll('#waitBody .wait-go')].find(b => /懸賞に当選/.test(b.textContent)).click()`);
    await ch.waitFor('!document.getElementById("sweepTab").classList.contains("hidden") && /偽当選懸賞/.test(document.getElementById("seList").textContent)');
    console.log('  ok  6: 懸賞当選時は当選日カレンダーへジャンプして確認できる');

    // === 検証 8 (v71): 教科書失敗行の手動「既読」・戻す・対象ページ取り込みによる自動消去 ===
    await ch.evalJs(`document.getElementById('menuHome').click();`);
    await ch.waitFor('/教科書差し込み失敗/.test(document.getElementById("waitBody").textContent)');
    // 一覧行の「既読」ボタンで手動消去 → 「見た・見送りにしたもの」に入り「戻す」で復活する
    await ch.evalJs(`document.querySelector('#waitBody .wait-dismiss').click()`);
    await ch.waitFor('!/教科書差し込み失敗/.test(document.querySelector("#waitBody .wait-list") ? document.querySelector("#waitBody .wait-list").textContent : "") && /見た・見送りにしたもの/.test(document.getElementById("waitBody").textContent)');
    await ch.evalJs(`document.querySelector('#waitBody .ib-hidden summary').click(); document.querySelector('#waitBody [data-unmark^="tb:"]').click();`);
    await ch.waitFor('/教科書差し込み失敗/.test(document.querySelector("#waitBody .wait-list").textContent)');
    // 同じ p.15 が別差し込みで成功すると、古い失敗項目が自動で消える（見た一覧にも残らない）
    geminiMode = 'ok';
    M.call('tb_patch_pages', { subject: '偽電磁気', totalFrames: 1, pages: [{ seq: 1, pageNumber: '15', image: jpeg('OK15') }] });
    assert.strictEqual(M.vm.runInContext('textbookRun()', M.ctx), 'idle 1');
    await ch.evalJs(`document.getElementById('menuHome').click();`);
    await ch.waitFor('!/教科書差し込み失敗/.test(document.getElementById("waitBody").textContent)');
    console.log('  ok  8 (v71): 教科書失敗の手動「既読」・戻す＆対象ページ取り込み後の自動消去');

    // === 検証 9 (v72): ops_observed.json が古いときは「実績生成の停止」1件に集約され、台帳画面で停止バナー表示 ===
    setLedgerState('obs_stale');
    await ch.evalJs(`document.getElementById('menuHome').click();`);
    await ch.waitFor('/運用台帳の異常：実績生成の停止/.test(document.getElementById("waitBody").textContent)');
    const staleHome = await ch.evalJs(`({
      opsRows: [...document.querySelectorAll('#waitBody .wait-list li')].map(li => li.textContent.replace('›','').trim()).filter(t => /運用台帳/.test(t)),
      badge: document.getElementById('menuLedgerBadge').textContent,
      badgeHidden: document.getElementById('menuLedgerBadge').classList.contains('hidden')
    })`);
    assert.strictEqual(staleHome.opsRows.length, 1, '9: トップの運用台帳異常は1件に集約: ' + JSON.stringify(staleHome.opsRows));
    assert.ok(/実績生成の停止/.test(staleHome.opsRows[0]), staleHome.opsRows[0]);
    assert.strictEqual(staleHome.badgeHidden, false);
    assert.strictEqual(staleHome.badge, '1', '9: メニューバッジも1件');
    await ch.evalJs(`[...document.querySelectorAll('#waitBody .wait-go')].find(b => /実績生成の停止/.test(b.textContent)).click()`);
    await ch.waitFor('!document.getElementById("ledgerPage").classList.contains("hidden") && !!document.getElementById("olObsStaleCard")');
    const staleLedger = await ch.evalJs(`({
      barText: document.getElementById('olObsStaleBar') ? document.getElementById('olObsStaleBar').textContent : '',
      directItems: document.querySelectorAll('#olList > .ol-item').length,
      foldOpen: document.getElementById('olNormalFold').open,
      foldSum: document.querySelector('#olNormalFold summary').textContent,
      extraHidden: document.getElementById('olExtra').classList.contains('hidden'),
      summaryHasWarn: !!document.querySelector('#olSummary .ol-stale-txt'),
      badge: document.getElementById('menuLedgerBadge').textContent
    })`);
    assert.ok(/実績生成が停止しています/.test(staleLedger.barText), staleLedger.barText);
    assert.strictEqual(staleLedger.directItems, 1, '9: 展開カードは実績生成停止の1枚のみ');
    assert.strictEqual(staleLedger.foldOpen, false, '9: 個別項目は判定保留として折りたたまれる');
    assert.ok(/判定保留中の項目を表示（3件/.test(staleLedger.foldSum), staleLedger.foldSum);
    assert.strictEqual(staleLedger.extraHidden, true, '9: 古い差分は赤表示せず隠す');
    assert.strictEqual(staleLedger.summaryHasWarn, true, '9: サマリの実績作成時刻を警告表示');
    assert.strictEqual(staleLedger.badge, '1');
    console.log('  ok  9 (v72): ops_observed 停滞時の1件集約（トップ・バッジ・台帳画面）');

    // === 検証 10 (v72): 自動化画面の heartbeat/実態ファイル連動と status 連動 ===
    // sw_entry は上記検証6で呼ばれているため hb_sweep.txt が既に作られているはず
    M.vm.runInContext("opsHeartbeat_('ai_tips', true); cacheDrop_(['ops_hbs', 'auto_fg_morning', 'auto_sweep_entries']);", M.ctx);
    M.root.createFile('focus_guard_morning_status.json', JSON.stringify({ status: 'done' }), 'application/json');
    mockState.projects = [
      { id: 'sweep', name: '懸賞運用', owner: 'Muse/スクリプト', last_run: '2026-12-16T07:34:08', stale_after_min: 1560, status: 'ok', category: 'life' },
      { id: 'ai_tips', name: 'AI活用カード収集', owner: 'VM', last_run: '2026-12-16T22:30:26.602Z', stale_after_min: 1560, status: 'ok', category: 'life' },
      { id: 'focus_morning', name: '朝の編成と保険', owner: 'VM/GAS', last_run: '2026-12-16T20:51:20.167Z', stale_after_min: 1560, status: 'ok', category: 'life' },
      { id: 'old_late', name: '本当に遅れている項目', owner: 'GAS', last_run: '2026-12-16T00:00:00', stale_after_min: 60, status: 'ok', category: 'life' },
      { id: 'routing', name: '振り分け（#058）', owner: 'Claude Code', last_run: '', stale_after_min: 0, status: 'retired', category: 'life' }
    ];
    const autoRes = M.call('automations', {});
    const byAuto = {};
    autoRes.items.forEach((x) => { byAuto[x.id] = x; });
    assert.strictEqual(byAuto.sweep.judge, 'ok', '10: sweep は hb_sweep / sweep_entries 連動で正常: ' + JSON.stringify(byAuto.sweep));
    assert.strictEqual(byAuto.sweep.status, 'ok');
    assert.strictEqual(byAuto.ai_tips.judge, 'ok', '10: ai_tips は hb_ai_tips 連動で正常');
    assert.strictEqual(byAuto.focus_morning.judge, 'ok', '10: focus_morning は実ファイル更新時刻連動で正常');
    assert.strictEqual(byAuto.old_late.judge, 'late', '10: 遅れている項目は judge=late');
    assert.strictEqual(byAuto.old_late.status, 'late', '10: status も判定連動で late（ok固定にならない）');
    assert.strictEqual(byAuto.routing, undefined, '10: 退役した routing は自動化一覧に出ない');
    await ch.evalJs(`document.querySelector('#menu button[data-page="自動化"][data-tab="list"]').click(); document.getElementById('autoReload').click();`);
    await ch.waitFor('/本当に遅れている項目/.test(document.getElementById("autoList").textContent)');
    const autoDom = await ch.evalJs(`({
      lateBadge: document.getElementById('autoLate').textContent,
      html: document.getElementById('autoList').textContent
    })`);
    assert.strictEqual(autoDom.lateBadge, '遅れ 1件', autoDom.lateBadge);
    assert.ok(!/状態: late/.test(autoDom.html), '10: 遅れバッジと重複する生の「状態: late」は出さない');
    console.log('  ok  10 (v72): 自動化画面の heartbeat 連動・status 判定連動・退役除外');

    assert.deepStrictEqual(ch.pageErrors, [], 'ページエラーゼロ: ' + ch.pageErrors.join('\n'));
    console.log('\ndashboard_cleanup_e2e_test 完了（全項目 OK）');
  } finally {
    await ch.close();
    server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
