// 懸賞の回ごと・項目ごとダッシュボード承認（v74・2026-12-26）の実 Chrome CDP E2E 検証
// 検証内容：
//  1. ホーム「あなた待ち」に朝（候補10件［除外1・要注意1含む］＋投稿案1件）・昼（候補3件＋投稿案1件）・夜（機械層停止中の保留投稿案1件）の回ごと承認パネルが表示される
//  2. 項目ごとの個別却下、通常投稿案の文面編集＋個別承認が動作し、「承認済み・実行待ち」帯表示＋Discord「懸賞」通知1通
//  3. 朝の回の「この回をすべて承認」→ 確認ダイアログ → 残り候補（除外除く）が一括承認され、Discord通知が1通にまとまる
//  4. 昼の回でチェック選択→「選択 2件を却下」が動作し、Discord通知は飛ばない
//  5. 機械層停止中（APPROVAL_STOP）バナーが表示され、停止中に保留提出された夜の投稿案をホーム「あなた待ち」でそのまま承認できる
//  6. sweep_ready API で承認済み・実行待ち一覧が全件取得でき、機械層再開後の a3Tick() で保留投稿案が機械層へ自動同期される
//  7. 懸賞タブでも承認済み・実行待ち一覧と「承認を取り消す」が動作し、コンソール/ページエラーゼロ
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');

const WEB = path.join(__dirname, '..');
const API_MOCK = path.join(__dirname, '..', '..', 'ai-tips-collector', 'tests', 'gas_mock.js');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const M = require(API_MOCK);
M.setNow(Date.parse('2026-12-26T09:00:00+09:00'));
const SKEY = 'S'.repeat(40);
M.props.SWEEP_POST_KEY_MUSE = SKEY;
M.props.DISCORD_WEBHOOK_SWEEP = 'https://FAKE_DISCORD/sweep_e2e';
const muse = (action, params) => M.post({ action, skey: SKEY, params: params || {} }).data;

// まず machine モード（A4切替済み）を再現
M.root.createFile('sweep_posts.json', JSON.stringify({ schema: 1, version: 1, updated_at: '2026-12-26T08:00:00+09:00', posts: [], counts: {} }), 'application/json');
M.ctx.a3Tick();
assert.strictEqual(M.ctx.apprPostMode_(), 'machine', 'A4 machine モードでテスト開始');

M.ctx.__state = () => ({
  updated_at: '2026-12-26 09:00',
  user_actions: [],
  meeting_waiting: [],
  reports: [],
  report_startable: [],
  sweep: { candidates: [], entries: [] },
  projects: []
});
M.vm.runInContext('readState_ = function(){ return __state(); };', M.ctx);

// 朝の回：候補10件（うち1件除外・1件要注意）＋通常投稿案1件
const morningItems = [];
for (let i = 1; i <= 9; i++) {
  morningItems.push({
    id: 'm_' + i, name: '朝キャンペーン ' + i, prize: 'ギフト券 ' + i + '00円',
    deadline: '2026-12-30', url: 'https://x.com/test/status/' + i, action: 'フォロー＆RP',
    verdict: i === 2 ? '要注意' : 'OK', note: i === 2 ? '引用必須' : ''
  });
}
morningItems.push({ id: 'm_ex', name: '朝キャンペーン 除外', deadline: '2026-12-30', url: 'https://x.com/test/status/99', verdict: '除外', note: '対象外' });
const mSub = muse('sc_submit', { slot: 'morning', date: '2026-12-26', items: morningItems });
assert.ok(mSub.ok && mSub.addedCount === 10);
const mPost = muse('sp_submit', { text: 'おはようございます！今日もコツコツ応募します。', slot: 'morning', batch_id: mSub.batchId });
assert.ok(mPost.ok && !mPost.queued);

// 昼の回：候補3件＋通常投稿案1件
const nSub = muse('sc_submit', { slot: 'noon', date: '2026-12-26', items: [
  { id: 'n_1', name: '昼キャンペーン 1', prize: 'コーヒー券', deadline: '2026-12-30', url: 'https://x.com/noon/status/1', verdict: 'OK' },
  { id: 'n_2', name: '昼キャンペーン 2', prize: 'お菓子セット', deadline: '2026-12-30', url: 'https://x.com/noon/status/2', verdict: 'OK' },
  { id: 'n_3', name: '昼キャンペーン 3', prize: 'ポイント', deadline: '2026-12-30', url: 'https://x.com/noon/status/3', verdict: 'OK' }
] });
assert.ok(nSub.ok && nSub.addedCount === 3);
const nPost = muse('sp_submit', { text: 'お昼休憩！午後のキャンペーンもチェック。', slot: 'noon', batch_id: nSub.batchId });
assert.ok(nPost.ok);

// 夜の回：機械層自動停止中（APPROVAL_STOP）に通常投稿案を提出 → 保留キューで受け付けられる
M.setMlStopped(true);
const nightPost = muse('sp_submit', { text: '夜の通常投稿案（停止中に提出）', slot: 'night', batch_id: '2026-12-26_night' });
assert.ok(nightPost.ok && nightPost.queued && nightPost.machineStopped, JSON.stringify(nightPost));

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
        res.end("var RULES_LABEL='ルール';var APP_VERSION='v76';window.APP_CONFIG={API_URL:'/__api',CLIENT_ID:'fake'};\n");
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
    await ch.waitFor('document.getElementById("ibSweepPanel") && document.querySelectorAll("#ibSweepPanel .swb-batch").length === 3');

    // 1. 朝・昼・夜の3回＋機械層停止中バナー表示の確認
    const init = await ch.evalJs(`({
      batches: [...document.querySelectorAll('#ibSweepPanel .swb-batch')].map(el => ({
        id: el.dataset.batch,
        head: el.querySelector('.swb-head').textContent.trim(),
        cands: el.querySelectorAll('.swb-cand').length,
        posts: el.querySelectorAll('.swb-post').length
      })),
      banner: document.querySelector('#ibSweepPanel .sp-banner') ? document.querySelector('#ibSweepPanel .sp-banner').textContent : '',
      exApproveDisabled: document.querySelector('[data-swb-cand="approve"][data-id="m_ex"]').disabled
    })`);
    assert.strictEqual(init.batches.length, 3);
    assert.strictEqual(init.batches.find(b => b.id === mSub.batchId).cands, 10);
    assert.strictEqual(init.batches.find(b => b.id === mSub.batchId).posts, 1);
    assert.ok(/APPROVAL_STOP/.test(init.banner), init.banner);
    assert.strictEqual(init.exApproveDisabled, true, '除外候補の承認ボタンは無効');
    console.log('  ok  1: ホームあなた待ちに朝・昼・夜の回ごとパネル＆停止中バナー表示');

    // 2. 項目ごと操作：m_9 を個別却下 → mPost の文面を編集して個別承認
    const disc0 = M.discordLog.length;
    await ch.evalJs(`document.querySelector('[data-swb-cand="reject"][data-id="m_9"]').click()`);
    await ch.waitFor('!document.querySelector(\'[data-cand="m_9"]\')');
    assert.strictEqual(M.discordLog.length, disc0, '個別却下では通知しない');

    await ch.evalJs(`
      const ta = document.querySelector('textarea[data-swb-ta="${mPost.id}"]');
      ta.value = 'おはようございます！今日も元気に懸賞応募します（編集済み）';
      ta.dispatchEvent(new Event('input'));
      document.querySelector('[data-swb-post="approve"][data-id="${mPost.id}"]').click();
    `);
    await ch.waitFor('!document.querySelector(\'[data-post="' + mPost.id + '"]\') && document.getElementById("ibSweepReadyBar")');
    assert.strictEqual(M.discordLog.length, disc0 + 1, '投稿案の個別承認で Discord「懸賞」へ1通通知');
    console.log('  ok  2: 項目ごと却下＆投稿案の文面編集＋個別承認→実行待ち帯＆Discord通知');

    // 3. 回ごと一括承認：朝の回の残り（候補8件、除外1件除く）を一括承認
    const disc1 = M.discordLog.length;
    await ch.evalJs(`document.querySelector('[data-swb-batch="approve"][data-batch="${mSub.batchId}"]').click()`);
    await ch.waitFor('!document.getElementById("confirmBox").classList.contains("hidden")');
    const cMsg = await ch.evalJs(`document.getElementById("confirmMsg").textContent`);
    assert.ok(/応募候補: 8件/.test(cMsg), cMsg);
    await ch.evalJs(`document.getElementById("confirmYes").click()`);
    await ch.waitFor('/応募候補 8件/.test(document.getElementById("ibSweepReadyBar").textContent)');
    assert.strictEqual(M.discordLog.length, disc1 + 1, '回ごと一括承認は候補8件でも1通にまとめて通知');
    assert.ok(/応募候補: 8件/.test(M.discordLog[M.discordLog.length - 1].content));
    console.log('  ok  3: 朝の回の回ごと一括承認（8件）→ Discord 1通に集約通知');

    // 4. チェック選択操作：昼の回で n_1・n_2 をチェックして「選択 2件を却下」
    const disc2 = M.discordLog.length;
    await ch.evalJs(`document.querySelector('input[data-swb-chk="c"][data-id="n_1"]').click()`);
    await ch.waitFor('document.querySelector(\'[data-swb-sel="reject"][data-batch="' + nSub.batchId + '"]\')');
    await ch.evalJs(`document.querySelector('input[data-swb-chk="c"][data-id="n_2"]').click()`);
    await ch.waitFor('/選択 2件を承認/.test(document.querySelector(\'[data-swb-sel="approve"][data-batch="' + nSub.batchId + '"]\').textContent)');
    await ch.evalJs(`document.querySelector('[data-swb-sel="reject"][data-batch="${nSub.batchId}"]').click()`);
    await ch.waitFor('!document.getElementById("confirmBox").classList.contains("hidden")');
    await ch.evalJs(`document.getElementById("confirmYes").click()`);
    await ch.waitFor('!document.querySelector(\'[data-cand="n_1"]\') && !document.querySelector(\'[data-cand="n_2"]\')');
    assert.strictEqual(M.discordLog.length, disc2, '選択却下では通知しない');
    console.log('  ok  4: チェック選択まとめて却下（2件）正常動作');

    // 5. 機械層停止中（APPROVAL_STOP）のまま夜の保留投稿案を承認
    await ch.evalJs(`document.querySelector('[data-swb-post="approve"][data-id="${nightPost.id}"]').click()`);
    await ch.waitFor('!document.querySelector(\'[data-post="' + nightPost.id + '"]\') && /投稿案 2件/.test(document.getElementById("ibSweepReadyBar").textContent)');
    const ready = muse('sweep_ready', {});
    assert.strictEqual(ready.candidates.length, 8);
    assert.strictEqual(ready.posts.length, 2);
    assert.ok(ready.posts.some(p => p.id === mPost.id && /編集済み/.test(p.postText)));
    assert.ok(ready.posts.some(p => p.id === nightPost.id));
    console.log('  ok  5: 機械層停止中でも保留投稿案を承認でき、sweep_ready に全実行待ちが反映');

    // 6. 機械層再開 → a3Tick() で保留投稿案＋オーバーレイ承認が機械層へ自動同期
    M.setMlStopped(false);
    const tick = M.ctx.a3Tick();
    assert.ok(tick.ok && tick.a4_queue_flush.synced >= 2 && tick.a4_queue_flush.remaining === 0, JSON.stringify(tick));
    const mlPosts = M.mlItems('sweep_post');
    assert.ok(mlPosts.some(p => p.id === mPost.id && p.status === 'approved' && /編集済み/.test(p.final_text)));
    assert.ok(mlPosts.some(p => p.id === nightPost.id && p.status === 'approved'));
    console.log('  ok  6: 機械層再開後の a3Tick() で保留投稿案と承認オーバーレイが完全同期');

    // 7. 懸賞タブで実行待ち一覧表示＆「承認を取り消す」＆旧代理応募ボタンの完全削除を確認
    await ch.evalJs(`document.querySelector('#menu button[data-page="自動化"][data-tab="sweep"]').click()`);
    await ch.waitFor('/承認済み・実行待ち（8件）/.test(document.getElementById("scBox").textContent)');
    const noProxy = await ch.evalJs(`({
      hasSendChecked: !!document.getElementById('swSendChecked'),
      hasSendAll: !!document.getElementById('swSendAll'),
      chkCount: document.querySelectorAll('.swChk').length,
      retryCount: document.querySelectorAll('.swRetry').length,
      hasSubmitSweepApprove: typeof window.RUN.submitSweepApprove !== 'undefined'
    })`);
    assert.strictEqual(noProxy.hasSendChecked, false, '8: 旧「チェックしたものを代理応募」ボタンが無い');
    assert.strictEqual(noProxy.hasSendAll, false, '8: 旧「全部を代理応募」ボタンが無い');
    assert.strictEqual(noProxy.chkCount, 0, '8: 旧代理応募チェックボックスが無い');
    assert.strictEqual(noProxy.retryCount, 0, '8: 旧もう一度承認（代理応募）ボタンが無い');
    assert.strictEqual(noProxy.hasSubmitSweepApprove, false, '8: RUN.submitSweepApprove が削除されている');
    await ch.evalJs(`document.querySelector('#scBox [data-sc-act="cancel"][data-id="m_1"]').click()`);
    await ch.waitFor('/承認済み・実行待ち（7件）/.test(document.getElementById("scBox").textContent)');
    assert.strictEqual(muse('sweep_ready', {}).candidates.length, 7);
    console.log('  ok  7・8: 懸賞タブの実行待ち・取り消し＆旧代理応募ボタン/コードの完全削除を確認');

    // 9. 今日（2026-12-26）の応募数整合性：朝11件・昼10件（計21件）を sw_entry バッチ＋sc_result で記録し画面表示を検証
    const morningBatch = [];
    for (let k = 1; k <= 11; k++) {
      morningBatch.push({ id: 'x:am-' + k, platform: 'x', name: '朝実績 ' + k, prize: '賞品' + k, applied_at: '2026-12-26T10:05:00+09:00' });
    }
    assert.ok(muse('sw_entry', { entries: morningBatch }).ok);
    const noonBatch = [];
    for (let k = 1; k <= 8; k++) {
      noonBatch.push({ id: 'x:pm-' + k, platform: 'x', name: '昼実績 ' + k, prize: '昼賞品' + k, applied_at: '2026-12-26T13:30:00+09:00' });
    }
    assert.ok(muse('sw_entry', { entries: noonBatch }).ok);
    // 残り2件は sc_result(done) 経由（昼13:45実行）で自動反映させ、朝11＋昼10＝計21件にする
    const sr2 = muse('sc_result', { results: [
      { id: 'm_2', status: 'done', applied_at: '2026-12-26T13:45:00+09:00', result_url: 'https://x.com/me/status/801' },
      { id: 'm_3', status: 'done', applied_at: '2026-12-26T13:46:00+09:00', result_url: 'https://x.com/me/status/802' }
    ] });
    assert.ok(sr2.ok && sr2.recordedEntries === 2, JSON.stringify(sr2));

    await ch.evalJs(`document.getElementById('swReload').click()`);
    await ch.waitFor('/今日 21件/.test(document.getElementById("seTodayBadge").textContent)');
    await ch.evalJs(`document.querySelector('#seSection > summary').click()`);
    await ch.waitFor('/朝 11件/.test(document.getElementById("seList").textContent) && /昼 10件/.test(document.getElementById("seList").textContent)');
    const countDom = await ch.evalJs(`({
      badge: document.getElementById('seTodayBadge').textContent,
      topText: document.querySelector('#seList .se-xtop').textContent,
      slotsText: document.querySelector('#seList .se-slots').textContent,
      detailSum: document.querySelector('#seList .se-today summary').textContent,
      detailRows: document.querySelectorAll('#seList .se-trow').length
    })`);
    assert.strictEqual(countDom.badge, '今日 21件');
    assert.ok(/今日のX応募21件/.test(countDom.topText.replace(/\s+/g, '')), countDom.topText);
    assert.ok(/朝 11件 ／ 昼 10件 ／ 夜 0件/.test(countDom.slotsText) && /最終記録 12\/26/.test(countDom.slotsText), countDom.slotsText);
    assert.strictEqual(countDom.detailSum, '今日記録された応募を見る（21件）');
    assert.strictEqual(countDom.detailRows, 21);
    console.log('  ok  9: 今日の応募数整合（朝11＋昼10＝21件・内訳・最終記録時刻・明細21件が画面と完全一致）');

    assert.deepStrictEqual(ch.pageErrors, [], 'ページエラーゼロ: ' + ch.pageErrors.join('\n'));
    console.log('\nsweep_approval_e2e_test 完了（全項目 OK）');
  } finally {
    await ch.close();
    server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
