// AI活用の採用カード一括発議 → 掲示板 agent-room 発議キュー移行（案B-1）の実 Chrome CDP E2E 検証
// 外部依存ゼロ（Node 標準 http/WebSocket + Chrome + gas_mock）。本物には一切送信しない。
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');

const WEB = process.env.IKKATSU_WEB_DIR || path.join(__dirname, '..');
const API_MOCK = process.env.API_MOCK || path.join(__dirname, '..', '..', 'ai-tips-collector', 'tests', 'gas_mock.js');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const M = require(API_MOCK);
M.setNow(Date.parse('2026-12-29T17:00:00+09:00'));

const THEME = { 1: '議事録の要約', 2: '議事録の要約', 3: '議事録の要約' };
const card = (i, extra) => Object.assign({
  id: 'c' + i, tags: i % 2 ? ['Claude'] : ['Gemini'], title: '偽カード' + i + '：' + (THEME[i] || '長文') + 'のやり方',
  author: '@fake' + i, posted_at: '2026-12-28T10:00:00+09:00', likes: 20 + i,
  content: '偽の要約' + i + ' <img src=x onerror=alert(1)>',
  merits: ['偽メリット' + i], demerits: ['偽デメリット' + i], score: 4, similar: 0,
  url: 'https://x.com/fake' + i + '/status/' + (2000000 + i),
  note_url: i === 1 ? 'https://note.com/n/n111111111111' : undefined,
  reported_on: '2026-12-29', source: 'yahoo', status: 'ready', maybe_judged: true, maybe_done: false
}, extra || {});

M.setGemini((p) => {
  if (/もう使っていそうかを「本人の体制プロフィール」だけを見て/.test(p)) {
    const ids = [...p.matchAll(/^id: (\S+)$/mg)].map(m => m[1]);
    return JSON.stringify({ results: ids.map(id => ({ id, maybeDone: id === 'c2', reason: id === 'c2' ? '偽：プロフィールの朝の要約と同じ' : '' })) });
  }
  const i = (p.match(/タイトル: 偽カード(\d+)/) || [])[1];
  return JSON.stringify({ memo: '・偽の実装メモ' + i, theme: THEME[i] || '長文', maybeDone: false, reason: '' });
});

M.coll('aitc_put', { baseVersion: 0, upserts: [1, 2, 3].map(i => card(i)) });
for (let i = 1; i <= 3; i++) {
  M.call('ai_tips_decide', { id: 'c' + i, d: 'adopt' });
  M.call('ai_tips_memo', { id: 'c' + i });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/__api' && req.method === 'POST') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
          const parsed = JSON.parse(body);
          const r = M.post(parsed);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(r ? JSON.stringify(r) : '');
        });
        return;
      }
      if (u.pathname === '/config.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        res.end("var RULES_LABEL='ルール';var APP_VERSION='v77';window.APP_CONFIG={API_URL:'/__api',CLIENT_ID:'fake'};\n");
        return;
      }
      const rel = decodeURIComponent(u.pathname === '/' ? 'index.html' : u.pathname.replace(/^\/+/, ''));
      const fp = path.join(WEB, rel);
      if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
        fs.createReadStream(fp).pipe(res);
      } else { res.writeHead(404); res.end('not found'); }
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
  const pageTarget = pages.find(p => p.type === 'page');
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
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error('waitFor timeout: ' + expr);
  };
  const close = async () => { try { ws.close(); } catch (e) {} try { proc.kill(); } catch (e) {} };
  return { send, evalJs, waitFor, pageErrors, close };
}

(async () => {
  const { server, port } = await startServer();
  const origin = 'http://127.0.0.1:' + port;
  const ch = await launchChrome('about:blank');
  const intakes = () => M.fetchLog.filter(x => /FAKE_INTAKE/.test(x.url));
  try {
    await ch.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `localStorage.setItem('ikkatsu_session', JSON.stringify({ key: '${M.KEY}', exp: Date.now() + 86400000 }));
               if (navigator.serviceWorker) navigator.serviceWorker.register = () => Promise.resolve();`
    });
    await ch.send('Page.navigate', { url: origin + '/' });
    await ch.waitFor('document.getElementById("home") && !document.getElementById("home").classList.contains("hidden")');

    // 採用タブへ移動
    await ch.evalJs(`document.querySelector('#menu button[data-page="AI活用"][data-tab="adopt"]').click()`);
    await ch.waitFor('document.querySelectorAll("#aitList .ait-row").length === 3');

    // 旧1枚発議ボタンは無く、テーマ選択で「まとめて掲示板へ発議」が出る
    assert.strictEqual(await ch.evalJs(`!!document.querySelector('#aitList button[data-act="propose"]')`), false);
    await ch.evalJs(`document.querySelector('.ait-ghead button[data-gpick="議事録の要約"]').click()`);
    await ch.waitFor('!document.getElementById("aitPickBar").classList.contains("hidden")');
    assert.strictEqual(await ch.evalJs(`document.getElementById('aitPickGo').textContent`), 'まとめて掲示板へ発議');

    // 確認モーダル：まとめ名・投稿形式・文字数・再確認フラグ
    await ch.evalJs(`document.getElementById('aitPickGo').click()`);
    await ch.waitFor('!document.getElementById("aitBundleBox").classList.contains("hidden") && /まとめ名/.test(document.getElementById("aitBundleBody").textContent)');
    const modal = await ch.evalJs(`({
      head: document.getElementById('aitBundleH').textContent,
      body: document.getElementById('aitBundleBody').textContent,
      disabled: document.getElementById('aitBundleYes').disabled
    })`);
    assert.strictEqual(modal.head, 'まとめて掲示板へ発議');
    assert.ok(modal.body.includes('AI活用まとめ：議事録の要約（3件）'));
    assert.ok(modal.body.includes('## カード名・要約・出典URL'));
    assert.ok(/\/ 24000字/.test(modal.body));
    assert.ok(modal.body.includes('偽：プロフィールの朝の要約と同じ'));
    assert.strictEqual(modal.disabled, false);

    // c2 を外して 2枚で送る
    await ch.evalJs(`document.querySelector('#aitBundleBody button[data-bout="c2"]').click()`);
    await ch.waitFor('/（2件）/.test(document.getElementById("aitBundleBody").textContent)');
    await ch.evalJs(`document.getElementById('aitBundleYes').click()`);
    await ch.waitFor('document.getElementById("aitBundleBox").classList.contains("hidden")');

    // 旧会議受け口には一切送らず、発議キューに入り画面に反映される
    assert.strictEqual(intakes().length, 0, '旧会議受け口への送信は0件');
    const after = await ch.evalJs(`({
      msg: document.getElementById('aitMsg').textContent,
      quota: document.querySelector('.ait-quota').textContent,
      rows: [...document.querySelectorAll('#aitList .ait-row')].map(el => el.dataset.id)
    })`);
    assert.ok(/発議キューに追加しました（2枚/.test(after.msg), after.msg);
    assert.ok(/今日はあと4件/.test(after.quota) && /掲示板への投稿待ち 1件/.test(after.quota), after.quota);
    assert.deepStrictEqual(after.rows, ['c2']);

    // VM 側のキュー取得 → 掲示板投稿後の消し込み（branch_id 記録）
    const q = M.coll('aitc_propose_queue').data;
    assert.strictEqual(q.count, 1);
    assert.strictEqual(q.items[0].parent_id, 1);
    assert.strictEqual(q.items[0].date, '2026-12-29');
    assert.ok(q.items[0].body.includes('## 偽カード1：議事録の要約のやり方\n\n要約: 偽の要約1 <img src=x onerror=alert(1)>\n出典URL: https://x.com/fake1/status/2000001\nnote: https://note.com/n/n111111111111'));
    assert.ok(q.items[0].body.includes('## 偽カード3：議事録の要約のやり方\n\n要約: 偽の要約3 <img src=x onerror=alert(1)>\n出典URL: https://x.com/fake3/status/2000003'));
    const ack = M.coll('aitc_propose_ack', { id: q.items[0].id, branch_id: 19, message_id: 101 }).data;
    assert.ok(ack.ok && ack.branch_id === 19 && ack.remaining === 0);
    const log = M.fileJson('ai_tips_decisions.json').meeting_log;
    assert.strictEqual(log.length, 2);
    assert.strictEqual(log[0].branch_id, 19);
    assert.strictEqual(log[0].note, 'https://note.com/n/n111111111111');
    assert.strictEqual(log[0].num, undefined);

    // 更新すると「掲示板への投稿待ち」が消える
    await ch.evalJs(`document.getElementById('aitReload').click()`);
    await ch.waitFor('!/掲示板への投稿待ち/.test(document.querySelector(".ait-quota").textContent)');

    // 24,000字超過時はモーダルで警告し「送る」を無効化する
    const big = [];
    for (let i = 10; i < 31; i++) big.push(card(i, { content: 'あ'.repeat(1200) }));
    const cx = M.coll('aitc_context').data;
    assert.ok(M.coll('aitc_put', { baseVersion: cx.cardsVersion, upserts: big }).data.ok);
    big.forEach(c => M.call('ai_tips_decide', { id: c.id, d: 'adopt' }));
    await ch.evalJs(`document.getElementById('aitReload').click()`);
    await ch.waitFor('document.querySelectorAll("#aitList .ait-row").length === 22');
    await ch.evalJs(`document.querySelectorAll('#aitList input[data-pick]').forEach(x => { if (!x.checked) x.click(); })`);
    await ch.evalJs(`document.getElementById('aitPickGo').click()`);
    await ch.waitFor('!document.getElementById("aitBundleBox").classList.contains("hidden") && /上限（24000字）を超えている/.test(document.getElementById("aitBundleBody").textContent)');
    assert.strictEqual(await ch.evalJs(`document.getElementById('aitBundleYes').disabled`), true, '24000字超過時は送る無効');

    // 旧1枚発議APIは廃止済み
    assert.strictEqual(M.post({ action: 'ai_tips_propose', key: M.KEY, params: { id: 'c2' } }).ok, false);
    assert.strictEqual(M.post({ action: 'ai_tips_propose_draft', key: M.KEY, params: { id: 'c2' } }).ok, false);

    assert.deepStrictEqual(ch.pageErrors, [], 'ページエラーゼロ: ' + ch.pageErrors.join('\n'));
    console.log('ai_tips_board_queue_e2e_test 完了（全項目 OK）');
  } finally {
    await ch.close();
    server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
