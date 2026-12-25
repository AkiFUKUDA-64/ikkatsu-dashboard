// 教科書動画読み取りの短いサンプル動画 E2E 検証（外部依存ゼロ：Node 26 標準 http/WebSocket + 実 Chrome + gas_mock）
// 実行: node tests/textbook_video_e2e_test.js
// ・サンプルA（正常5ページ p.10〜p.14）：めくり途中・長い停止(2.2秒)・ブレ区間・戻りページ重複を含む実 .webm を生成し、
//   #tbChooseIn へ投入 → ちょうど5枚切り出し → tb_video_ingest のみ送信（tb_page は0回）→ textbookRun() →
//   まとめ JSON（12キー維持）・MD に p.10〜p.14 が欠けなくページ番号順で揃うことを検証。
// ・サンプルB（1ページ欠け p.10,11,13,14）：missing:['12'] 検出・Discord 通知・UIの「このページだけ再撮影（p.12）」表示を確認し、
//   p.12 だけ tb_retake → textbookRun() → missing:[] ＆ p.10〜p.14 が揃うことを検証。
// ・本物の予想問題フォルダ・本番APIには一切触らない。
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');

const WEB = path.join(__dirname, '..');
const API_MOCK = path.join(__dirname, '..', '..', 'ai-tips-collector', 'tests', 'gas_mock.js');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const M = require(API_MOCK);
M.props.DISCORD_WEBHOOK_KADAI = 'https://FAKE_DISCORD/webhook';
M.ctx.__state = () => ({ updated_at: '2026-12-24 21:00', user_actions: [], meeting_waiting: [] });
M.vm.runInContext('readState_ = function(){ return __state(); };', M.ctx);
const subj = M.root.createFolder('32461_偽科目');

// CDP でデコードしたページ番号のキューまたは MARK から偽 Gemini の応答を組み立てる
let geminiPageResolver = null;
M.setGemini((prompt, payload) => {
  const b64 = payload.contents[0].parts[1].inline_data.data;
  const pageNo = geminiPageResolver ? geminiPageResolver(b64) : '0';
  return JSON.stringify({
    page_number: String(pageNo),
    chapter: '第1章',
    section: '1.' + pageNo,
    body: 'サンプル動画から読み取った p.' + pageNo + ' の本文 $f(x)=x^2$',
    figures: ['図 ' + pageNo + '.1'],
    unreadable: []
  });
});

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

const apiCalls = [];
const apiLog = [];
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
            const prm = parsed.params || {};
            apiCalls.push(parsed.action);
            apiLog.push({
              action: parsed.action,
              subject: prm.subject,
              jobId: prm.jobId,
              totalFrames: prm.totalFrames,
              final: prm.final,
              pageNumbers: Array.isArray(prm.pages) ? prm.pages.map((p) => p.pageNumber) : undefined
            });
            if (parsed.action === 'exam_subjects') {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true, data: [
                { name: '偽科目', folderUrl: '', deliverable: null },
                { name: '偽科目C', folderUrl: '', deliverable: null },
                { name: '偽電磁気学', folderUrl: '', deliverable: null }
              ] }));
              return;
            }
            const out = M.post(parsed);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(out ? JSON.stringify(out) : '');
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: String(err) }));
          }
        });
        return;
      }
      if (u.pathname === '/sw.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript' });
        res.end('self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));');
        return;
      }
      if (u.pathname === '/config.js') {
        const cfg = fs.readFileSync(path.join(WEB, 'config.js'), 'utf8')
          .replace(/API_URL:\s*'[^']+'/, "API_URL: '/__api'");
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        res.end(cfg);
        return;
      }
      const rel = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname);
      const fp = path.join(WEB, rel);
      if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
        res.end(fs.readFileSync(fp));
        return;
      }
      res.writeHead(404); res.end('not found');
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, url: 'http://127.0.0.1:' + server.address().port });
    });
  });
}

function launchChrome() {
  return new Promise((resolve, reject) => {
    const proc = spawn(CHROME, [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--mute-audio',
      '--remote-debugging-port=0',
      'about:blank'
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let buf = '', done = false;
    const timer = setTimeout(() => { if (!done) { done = true; proc.kill(); reject(new Error('Chrome startup timeout: ' + buf)); } }, 15000);
    proc.stderr.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const m = buf.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/);
      if (m && !done) { done = true; clearTimeout(timer); resolve({ proc, browserWs: m[1] }); }
    });
    proc.on('exit', (code) => {
      if (!done) { done = true; clearTimeout(timer); reject(new Error('Chrome exited early: ' + code + ' ' + buf)); }
    });
  });
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.openP = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });
  }
  async send(method, params) {
    await this.openP;
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error('Page eval error: ' + JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails));
    }
    return r.result ? r.result.value : undefined;
  }
  close() { try { this.ws.close(); } catch (e) {} }
}

async function createPageCdp(browserWsUrl) {
  const bCdp = new CDP(browserWsUrl);
  const { targetId } = await bCdp.send('Target.createTarget', { url: 'about:blank' });
  const port = new URL(browserWsUrl).port;
  const res = await fetch('http://127.0.0.1:' + port + '/json/list');
  const targets = await res.json();
  const target = targets.find((t) => t.id === targetId);
  const pCdp = new CDP(target.webSocketDebuggerUrl);
  await pCdp.send('Page.enable');
  await pCdp.send('Runtime.enable');
  await pCdp.send('DOM.enable');
  return { bCdp, pCdp };
}

async function setInputFiles(pCdp, selector, files) {
  const { root } = await pCdp.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await pCdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  if (!nodeId) throw new Error('Selector not found: ' + selector);
  await pCdp.send('DOM.setFileInputFiles', { nodeId, files });
}

async function waitFor(cdp, expr, timeoutMs, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = await cdp.eval(expr);
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  const dbg = await cdp.eval('({ msg: (document.getElementById("tbMsg")||{}).textContent, work: (document.getElementById("tbWorkText")||{}).textContent, rev: (document.getElementById("tbRevHead")||{}).textContent })');
  throw new Error('Timeout waiting for ' + label + ' / state=' + JSON.stringify(dbg));
}

// ブラウザ内でサンプル動画を生成して #tbChooseIn に投入する関数
const GEN_AND_FEED_FN = `async function(plan, filename) {
  const W = 480, H = 640;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  cv.style.cssText = 'position:fixed;left:0;top:0;width:48px;height:64px;z-index:9999;pointer-events:none';
  document.body.appendChild(cv);
  const cx = cv.getContext('2d');

  // 各ページに固有の色ブロック（右上端に5ビットのページIDカラーバー）＋大きなレイアウト差分を描画
  function drawPage(pno, dx, blur) {
    cx.save();
    cx.filter = blur ? 'blur(9px)' : 'none';
    cx.fillStyle = '#555';
    cx.fillRect(0, 0, W, H);
    cx.translate(dx, 0);
    // ページごとの背景色・帯パターン
    const idx = pno - 10;
    const pal = ['#fffaf0', '#f0f7ff', '#f3fff0', '#fff0f7', '#f7f0ff'];
    cx.fillStyle = pal[idx % pal.length];
    cx.fillRect(24, 24, W - 48, H - 48);
    // 大きな幾何ブロック（縮小グレーでも明確に別ページと判定可能）
    cx.fillStyle = '#1d1d1f';
    for (let b = 0; b < 4; b++) {
      const bit = ((idx + 1) >> b) & 1;
      if (bit) cx.fillRect(40 + b * 95, 110 + ((idx + b) % 3) * 140, 82, 110);
      else cx.strokeRect(40 + b * 95, 110 + ((idx + b) % 3) * 140, 82, 110);
    }
    cx.font = 'bold 56px sans-serif';
    cx.fillStyle = '#000';
    cx.fillText('p.' + pno, 160, 88);
    cx.font = '20px sans-serif';
    for (let r = 0; r < 14; r++) {
      const len = 8 + ((pno * 7 + r * 5) % 10);
      cx.fillText(('第' + pno + '頁行' + r + ' ').repeat(4).slice(0, len * 2), 48, 250 + r * 24);
    }
    cx.fillStyle = '#000';
    cx.fillRect(36 + idx * 75, H - 90, 90, 42);
    cx.restore();

    // デコード用 8bit パターン（左上に大きく配置：R>180=1, R<80=0）
    if (!blur) {
      cx.save();
      cx.filter = 'none';
      const sw = 18;
      // 同期マーカー: 青
      cx.fillStyle = 'rgb(0,0,255)'; cx.fillRect(28, 28, sw, sw);
      for (let bit = 0; bit < 6; bit++) {
        const on = (pno >> bit) & 1;
        cx.fillStyle = on ? 'rgb(255,0,0)' : 'rgb(0,255,0)';
        cx.fillRect(28 + (bit + 1) * sw, 28, sw, sw);
      }
      cx.restore();
    }
  }

  const stream = cv.captureStream(30);
  const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8') ? 'video/webm;codecs=vp8' : 'video/webm';
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4000000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise((r) => { rec.onstop = r; });

  drawPage(plan[0].p, 0, false);
  rec.start(100);
  const t0 = performance.now();
  let k = 0, segStart = 0;
  await new Promise((res) => {
    function step() {
      const el = (performance.now() - t0) / 1000;
      while (k < plan.length && el - segStart > plan[k].dur) { segStart += plan[k].dur; k++; }
      if (k >= plan.length) return res();
      const s = plan[k], f = (el - segStart) / s.dur;
      if (s.kind === 'hold') drawPage(s.p, 0, !!s.blur);
      else drawPage(f < 0.5 ? s.from : s.to, f < 0.5 ? -f * W * 1.8 : (1 - f) * W * 1.8, false);
      setTimeout(step, 20);
    }
    step();
  });
  rec.stop();
  await stopped;
  cv.remove();
  const blob = new Blob(chunks, { type: 'video/webm' });
  const file = new File([blob], filename, { type: 'video/webm' });

  // フォームに投入
  document.getElementById('tbSubject').value = '偽科目';
  document.getElementById('tbPages').value = '';
  document.getElementById('tbStartPage').value = '';
  document.getElementById('tbEndPage').value = '';
  const dt = new DataTransfer();
  dt.items.add(file);
  const inp = document.getElementById('tbChooseIn');
  inp.files = dt.files;
  inp.onchange.call(inp);
  return { size: blob.size, type: blob.type, mime };
}`;

// ブラウザ内の canvas で実保存 JPEG からページ番号ビットを読み取る
const DECODE_PAGE_FN = `async function(dataUrl) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = img.naturalWidth; cv.height = img.naturalHeight;
      const cx = cv.getContext('2d');
      cx.drawImage(img, 0, 0);
      const sw = 18;
      let pno = 0;
      for (let bit = 0; bit < 6; bit++) {
        const d = cx.getImageData(28 + (bit + 1) * sw + 9, 28 + 9, 1, 1).data;
        if (d[0] > d[1]) pno |= (1 << bit);
      }
      res(pno);
    };
    img.onerror = () => res(0);
    img.src = dataUrl;
  });
}`;

async function decodeJobPages(pCdp, jobId) {
  const sf = JSON.parse(M.root.getFilesByName('textbook_jobs.json').next().getBlob().getDataAsString());
  const job = sf.jobs.find((j) => j.id === jobId);
  const map = new Map();
  for (const p of job.pages) {
    const bytes = M.ctx.DriveApp.getFileById(p.file_id).getBlob().getBytes();
    const b64 = Buffer.from(bytes).toString('base64');
    const decoded = await pCdp.eval('(' + DECODE_PAGE_FN + ')(' + JSON.stringify('data:image/jpeg;base64,' + b64) + ')');
    map.set(b64, decoded);
  }
  return map;
}

(async () => {
  const { server, url } = await startServer();
  const { proc, browserWs } = await launchChrome();
  const { bCdp, pCdp } = await createPageCdp(browserWs);
  try {
    // セッションを事前投入してログイン画面をスキップ
    await pCdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: "localStorage.setItem('ikkatsu_session', JSON.stringify({ key: '" + M.KEY + "', exp: Date.now() + 86400000 }));"
    });
    await pCdp.eval('1');
    await pCdp.send('Page.navigate', { url });
    await waitFor(pCdp, 'document.getElementById("home") && !document.getElementById("home").classList.contains("hidden")', 15000, 'home visible');

    // 教科書読み取りを開く
    await pCdp.eval('document.getElementById("tbOpen").click(); true');
    await waitFor(pCdp, 'document.querySelectorAll("#tbSubject option").length > 1', 10000, 'subjects loaded');

    // ---------- サンプルA: 正常5ページ（p.10〜p.14）----------
    const planA = [
      { kind: 'hold', p: 10, dur: 1.0 },
      { kind: 'flip', from: 10, to: 11, dur: 0.45 },
      { kind: 'hold', p: 11, dur: 2.2 },               // 長い停止 → 重複分割されない
      { kind: 'flip', from: 11, to: 12, dur: 0.45 },
      { kind: 'hold', p: 12, dur: 0.9 },               // 鮮明区間
      { kind: 'hold', p: 12, dur: 0.6, blur: true },   // ブレ区間 → 選ばれない
      { kind: 'flip', from: 12, to: 11, dur: 0.45 },
      { kind: 'hold', p: 11, dur: 0.9 },               // 戻りページ重複 → 除外される
      { kind: 'flip', from: 11, to: 13, dur: 0.45 },
      { kind: 'hold', p: 13, dur: 1.0 },
      { kind: 'flip', from: 13, to: 14, dur: 0.45 },
      { kind: 'hold', p: 14, dur: 1.0 }
    ];
    apiCalls.length = 0;
    const vidA = await pCdp.eval('(' + GEN_AND_FEED_FN + ')(' + JSON.stringify(planA) + ', "sample_a.webm")');
    await waitFor(pCdp, '!document.getElementById("tbReview").classList.contains("hidden") && document.getElementById("tbRevHead").textContent.length > 0', 60000, 'sample A review');

    const infoA = await pCdp.eval(`({
      head: document.getElementById('tbRevHead').textContent,
      revInfo: document.getElementById('tbRevInfo').textContent,
      filterInfo: document.getElementById('tbFilterInfo').textContent,
      times: Array.from(document.querySelectorAll('#tbGrid .tb-t')).map(e => e.textContent),
      count: document.querySelectorAll('#tbGrid .tb-cell').length
    })`);
    console.log('[Sample A] video:', vidA, 'extracted:', infoA);
    assert.strictEqual(infoA.count, 5, 'サンプルAはちょうど5枚抽出されるべき: ' + JSON.stringify(infoA));

    // 送信（tb_video_ingest のみ）
    await pCdp.eval('document.getElementById("tbSend").click(); true');
    await waitFor(pCdp, '!document.getElementById("tbDone").classList.contains("hidden")', 30000, 'sample A sent');
    assert.ok(apiCalls.includes('tb_video_ingest'), 'tb_video_ingest が呼ばれた');
    assert.ok(!apiCalls.includes('tb_start') && !apiCalls.includes('tb_page') && !apiCalls.includes('tb_finish'), 'ページ単位APIは0回: ' + apiCalls.join(','));

    const stateA = JSON.parse(M.root.getFilesByName('textbook_jobs.json').next().getBlob().getDataAsString());
    const jobA = stateA.jobs[0];
    assert.strictEqual(jobA.source, 'video');
    assert.strictEqual(jobA.pages.length, 5);
    const mapA = await decodeJobPages(pCdp, jobA.id);
    const decodedListA = Array.from(mapA.values());
    console.log('[Sample A] decoded saved JPEGs:', decodedListA);
    assert.deepStrictEqual(decodedListA, [10, 11, 12, 13, 14], '実保存JPEGが p.10〜p.14 の5枚であること');

    geminiPageResolver = (b64) => mapA.get(b64) || 0;
    const ndA = M.discordLog.length;
    M.vm.runInContext('textbookRun()', M.ctx);
    const jobADone = JSON.parse(M.root.getFilesByName('textbook_jobs.json').next().getBlob().getDataAsString()).jobs.find((j) => j.id === jobA.id);
    assert.strictEqual(jobADone.stage, '書き起こし済み');
    assert.deepStrictEqual(jobADone.missing, []);
    assert.strictEqual(jobADone.page_range, '10-14');
    assert.strictEqual(M.discordLog.length, ndA, '欠けなしなので Discord 通知なし');
    const mergedA = JSON.parse(subj.getFilesByName('教科書読み取り_偽科目.json').next().getBlob().getDataAsString());
    assert.deepStrictEqual(mergedA.pages.map((p) => p.page_number), ['10', '11', '12', '13', '14']);
    assert.deepStrictEqual(Object.keys(mergedA.pages[0]), ['key', 'page_number', 'chapter', 'section', 'body', 'figures', 'unreadable', 'job', 'job_folder', 'image', 'image_file_id', 'transcribed_at']);
    const mdA = subj.getFilesByName('教科書読み取り_偽科目.md').next().getBlob().getDataAsString();
    assert.ok(/## p\.10/.test(mdA) && /## p\.12/.test(mdA) && /## p\.14/.test(mdA));
    console.log('[Sample A] OK: missing=[], page_range=' + jobADone.page_range + ', merged=' + mergedA.pages.map((p) => 'p.' + p.page_number).join(', '));

    // ---------- サンプルB: 1ページ欠け（p.10, 11, 13, 14 — p.12 欠落）----------
    await pCdp.eval('document.getElementById("tbNew").click(); true');
    await waitFor(pCdp, '!document.getElementById("tbPick").classList.contains("hidden")', 5000, 'sample B pick');
    const planB = [
      { kind: 'hold', p: 10, dur: 1.0 },
      { kind: 'flip', from: 10, to: 11, dur: 0.45 },
      { kind: 'hold', p: 11, dur: 1.0 },
      { kind: 'flip', from: 11, to: 13, dur: 0.45 },
      { kind: 'hold', p: 13, dur: 1.0 },
      { kind: 'flip', from: 13, to: 14, dur: 0.45 },
      { kind: 'hold', p: 14, dur: 1.0 }
    ];
    apiCalls.length = 0;
    const vidB = await pCdp.eval('(' + GEN_AND_FEED_FN + ')(' + JSON.stringify(planB) + ', "sample_b_missing.webm")');
    await waitFor(pCdp, '!document.getElementById("tbReview").classList.contains("hidden") && document.getElementById("tbRevHead").textContent.length > 0', 60000, 'sample B review');
    const infoB = await pCdp.eval(`({
      count: document.querySelectorAll('#tbGrid .tb-cell').length,
      times: Array.from(document.querySelectorAll('#tbGrid .tb-t')).map(e => e.textContent)
    })`);
    console.log('[Sample B] video:', vidB, 'extracted:', infoB);
    assert.strictEqual(infoB.count, 4, 'サンプルBは4枚抽出されるべき');

    await pCdp.eval('document.getElementById("tbSend").click(); true');
    await waitFor(pCdp, '!document.getElementById("tbDone").classList.contains("hidden")', 30000, 'sample B sent');
    assert.ok(!apiCalls.includes('tb_page'));

    const stateB = JSON.parse(M.root.getFilesByName('textbook_jobs.json').next().getBlob().getDataAsString());
    const jobB = stateB.jobs.find((j) => j.id !== jobA.id);
    const mapB = await decodeJobPages(pCdp, jobB.id);
    const decodedListB = Array.from(mapB.values());
    console.log('[Sample B] decoded saved JPEGs:', decodedListB);
    assert.deepStrictEqual(decodedListB, [10, 11, 13, 14]);

    geminiPageResolver = (b64) => mapB.get(b64) || 12;
    const ndB = M.discordLog.length;
    M.vm.runInContext('textbookRun()', M.ctx);
    const jobBDone = JSON.parse(M.root.getFilesByName('textbook_jobs.json').next().getBlob().getDataAsString()).jobs.find((j) => j.id === jobB.id);
    assert.deepStrictEqual(jobBDone.missing, ['12'], 'p.12 欠落を検出するべき');
    assert.strictEqual(M.discordLog.length, ndB + 1, '欠け検出で Discord 通知が出るべき');
    assert.ok(/p\.12/.test(M.discordLog[ndB].content), M.discordLog[ndB].content);

    // UI で「p.12 が欠けています / このページだけ再撮影（p.12）」が出ることを確認
    await pCdp.eval('document.getElementById("tbViewJobsReload").click(); true');
    await waitFor(pCdp, '/このページだけ再撮影（p\\.12）/.test(document.getElementById("tbViewJobs").innerHTML)', 10000, 'missing p.12 retake button');

    // p.12 だけ tb_retake で再撮影送信 → missing 解消
    const sampleRetakeJpg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.from('RETAKE_P12')]).toString('base64');
    const rt = M.call('tb_retake', { jobId: jobB.id, pageNumber: '12', image: 'data:image/jpeg;base64,' + sampleRetakeJpg });
    assert.ok(rt.ok);
    M.vm.runInContext('textbookRun()', M.ctx);
    const jobBFixed = JSON.parse(M.root.getFilesByName('textbook_jobs.json').next().getBlob().getDataAsString()).jobs.find((j) => j.id === jobB.id);
    assert.deepStrictEqual(jobBFixed.missing, []);
    assert.strictEqual(jobBFixed.page_range, '10-14');
    const mergedB = JSON.parse(subj.getFilesByName('教科書読み取り_偽科目.json').next().getBlob().getDataAsString());
    assert.deepStrictEqual(mergedB.pages.map((p) => p.page_number), ['10', '11', '12', '13', '14']);
    console.log('[Sample B] OK: detected missing=[12], Discord notified, UI retake button shown, after tb_retake(p.12) missing=[], merged=' + mergedB.pages.map((p) => 'p.' + p.page_number).join(', '));

    // ---------- サンプルC: 章頭番号なし(p.20) + 途中読取不能(p.22) + 欠け(p.24) を tb_patch_pages で差し込み→欠け0 ----------
    const subjC = M.root.createFolder('偽科目C');
    const jpgC = (mark) => Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.from('MARK:' + mark)]).toString('base64');
    const prevResolver = geminiPageResolver;
    const cMap = new Map();
    geminiPageResolver = (b64) => {
      if (cMap.has(b64)) return cMap.get(b64);
      const raw = Buffer.from(b64, 'base64').toString('utf8');
      if (raw.includes('MARK:')) {
        const pn = raw.split('MARK:')[1];
        return pn === 'none' ? '' : pn;
      }
      return prevResolver ? prevResolver(b64) : '0';
    };
    const rC = M.call('tb_video_ingest', {
      subject: '偽科目C',
      totalFrames: 5,
      pageRange: { start: 20, end: 25 },
      frames: [
        { seq: 1, image: 'data:image/jpeg;base64,' + jpgC('none') },
        { seq: 2, image: 'data:image/jpeg;base64,' + jpgC('21') },
        { seq: 3, image: 'data:image/jpeg;base64,' + jpgC('none') },
        { seq: 4, image: 'data:image/jpeg;base64,' + jpgC('23') },
        { seq: 5, image: 'data:image/jpeg;base64,' + jpgC('25') }
      ]
    });
    assert.ok(rC.ok);
    M.vm.runInContext('textbookRun()', M.ctx);
    const jobCDone = JSON.parse(M.root.getFilesByName('textbook_jobs.json').next().getBlob().getDataAsString()).jobs.find((j) => j.id === rC.jobId);
    assert.deepStrictEqual(jobCDone.pages.map((p) => p.page_number), ['20', '21', '22', '23', '25'], '章頭p.20と途中p.22が推定される');
    assert.deepStrictEqual(jobCDone.missing, ['24'], '欠けはp.24のみ');
    const stC0 = M.call('tb_subject_status', { subject: '偽科目C' });
    assert.deepStrictEqual(stC0.missing, ['24']);
    const pC = M.call('tb_patch_pages', {
      subject: '偽科目C',
      totalFrames: 1,
      final: true,
      pages: [{ seq: 1, pageNumber: '24', image: 'data:image/jpeg;base64,' + jpgC('21') }] // OCRが隣ページ21を誤読しても24優先
    });
    assert.ok(pC.ok && pC.source === 'photo_patch');
    M.vm.runInContext('textbookRun()', M.ctx);
    const stC1 = M.call('tb_subject_status', { subject: '偽科目C' });
    assert.deepStrictEqual(stC1.missing, [], 'tb_patch_pages 後に欠け 0');
    const mergedC = JSON.parse(subjC.getFilesByName('教科書読み取り_偽科目C.json').next().getBlob().getDataAsString());
    assert.deepStrictEqual(mergedC.pages.map((p) => p.page_number), ['20', '21', '22', '23', '24', '25']);
    console.log('[Sample C] OK: head/interp inferred [20,21,22,23,25], missing=[24] patched via tb_patch_pages (user_override), final missing=[]');

    // ---------- サンプルD: 実ブラウザでの欠け19ページ一括差し込み（#tbPatchMultiIn）＆ 1枚追加（#tbPatchAddOne / #tbPatchOneIn）----------
    const subjD = M.root.createFolder('偽電磁気学');
    const rD = M.call('tb_video_ingest', {
      subject: '偽電磁気学',
      totalFrames: 2,
      pageRange: { start: 1, end: 21 },
      frames: [
        { seq: 1, image: 'data:image/jpeg;base64,' + jpgC('1') },
        { seq: 2, image: 'data:image/jpeg;base64,' + jpgC('21') }
      ]
    });
    assert.ok(rD.ok);
    M.vm.runInContext('textbookRun()', M.ctx);
    const stD0 = M.call('tb_subject_status', { subject: '偽電磁気学' });
    assert.strictEqual(stD0.missing.length, 19, 'p.2〜p.20 の19ページ欠けを準備');

    // 実ブラウザの canvas で本物の JPEG ファイルを20枚（欠け19枚＋追加1枚）書き出す
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-patch-e2e-'));
    const patchFiles19 = [];
    let patchFileOne = '';
    try {
      const b64List = await pCdp.eval(`(() => {
        const out = [];
        for (let i = 0; i < 20; i++) {
          const cv = document.createElement('canvas');
          cv.width = 240; cv.height = 320;
          const cx = cv.getContext('2d');
          cx.fillStyle = '#fff'; cx.fillRect(0, 0, 240, 320);
          cx.fillStyle = '#111'; cx.font = 'bold 36px sans-serif';
          cx.fillText('p.' + (i + 2), 60, 160);
          out.push(cv.toDataURL('image/jpeg', 0.85).split(',')[1]);
        }
        return out;
      })()`);
      for (let i = 0; i < 19; i++) {
        const fp = path.join(tmpDir, 'miss_' + String(i + 2).padStart(2, '0') + '.jpg');
        fs.writeFileSync(fp, Buffer.from(b64List[i], 'base64'));
        patchFiles19.push(fp);
      }
      patchFileOne = path.join(tmpDir, 'one_22.jpg');
      fs.writeFileSync(patchFileOne, Buffer.from(b64List[19], 'base64'));

      // 画面を「選ぶ」ステップへ戻して「偽電磁気学」を選択 → 欠け19ページカード表示を確認
      await pCdp.eval(`(() => {
        document.getElementById('tbNew').click();
        const sel = document.getElementById('tbSubject');
        sel.value = '偽電磁気学';
        sel.onchange();
        return true;
      })()`);
      await waitFor(pCdp, '/欠け 19ページ/.test(document.getElementById("tbPatchSummary").textContent) && document.querySelectorAll("#tbPatchMissing .tb-miss-chip").length === 19', 10000, 'patch card 19 missing');

      // 1) 「欠けページの写真をまとめて選ぶ」（#tbPatchMultiIn）に実ブラウザ経由で19枚を同時投入
      apiLog.length = 0;
      await setInputFiles(pCdp, '#tbPatchMultiIn', patchFiles19);
      await waitFor(pCdp, 'document.querySelectorAll("#tbPatchQueue .tb-patch-item").length === 19 && !document.getElementById("tbPatchActions").classList.contains("hidden")', 20000, 'patch queue 19 items');

      const multiState = await pCdp.eval(`(() => {
        const items = Array.from(document.querySelectorAll('#tbPatchQueue .tb-patch-item'));
        return {
          inputValue: document.getElementById('tbPatchMultiIn').value,
          inputFilesLen: document.getElementById('tbPatchMultiIn').files.length,
          count: items.length,
          imgsOk: items.every((el) => { const im = el.querySelector('img'); return !!(im && im.src.startsWith('data:image/jpeg;base64,')); }),
          pnos: items.map((el) => el.querySelector('.tb-patch-pno').value),
          queuedChips: document.querySelectorAll('#tbPatchMissing .tb-miss-chip.queued').length,
          sendText: document.getElementById('tbPatchSend').textContent,
          sendDisabled: document.getElementById('tbPatchSend').disabled
        };
      })()`);
      console.log('[Sample D multi] UI:', { count: multiState.count, imgsOk: multiState.imgsOk, queuedChips: multiState.queuedChips, sendText: multiState.sendText, inputFilesLen: multiState.inputFilesLen });
      assert.strictEqual(multiState.inputValue, '', '選択後に input.value は空にリセットされる');
      assert.strictEqual(multiState.inputFilesLen, 0, '選択後に input.files は空にリセットされる');
      assert.strictEqual(multiState.count, 19);
      assert.strictEqual(multiState.imgsOk, true);
      assert.deepStrictEqual(multiState.pnos, Array.from({ length: 19 }, (_, i) => String(i + 2)));
      assert.strictEqual(multiState.queuedChips, 19);
      assert.strictEqual(multiState.sendText, '19ページを差し込む');
      assert.strictEqual(multiState.sendDisabled, false);

      // 1b) 1件外して欠けチップ（p.20）クリック → #tbPatchOneIn で再追加できることも確認
      await pCdp.eval(`(() => {
        const rmBtns = document.querySelectorAll('#tbPatchQueue button[data-rm]');
        rmBtns[rmBtns.length - 1].click();
        return true;
      })()`);
      await waitFor(pCdp, 'document.querySelectorAll("#tbPatchQueue .tb-patch-item").length === 18 && !document.querySelector("#tbPatchMissing .tb-miss-chip[data-pn=\\"20\\"]").classList.contains("queued")', 5000, 'removed 19th item');
      await pCdp.eval('document.querySelector("#tbPatchMissing .tb-miss-chip[data-pn=\\"20\\"]").click(); true');
      await setInputFiles(pCdp, '#tbPatchOneIn', [patchFiles19[18]]);
      await waitFor(pCdp, 'document.querySelectorAll("#tbPatchQueue .tb-patch-item").length === 19 && document.querySelector("#tbPatchMissing .tb-miss-chip[data-pn=\\"20\\"]").classList.contains("queued")', 10000, 'chip re-add p.20');

      // 送信ボタン押下 → 2チャンク（10枚＋9枚）で tb_patch_pages 送信
      await pCdp.eval('document.getElementById("tbPatchSend").click(); true');
      await waitFor(pCdp, '/19ページ分の差し込みを受け付けました/.test(document.getElementById("tbPatchMsg").textContent)', 20000, 'patch 19 sent');
      const patchReqs19 = apiLog.filter((x) => x.action === 'tb_patch_pages');
      assert.strictEqual(patchReqs19.length, 2, '19ページは2チャンク（10+9）で送信される: ' + JSON.stringify(patchReqs19));
      assert.strictEqual(patchReqs19[0].totalFrames, 19);
      assert.strictEqual(patchReqs19[0].final, false);
      assert.strictEqual(patchReqs19[0].pageNumbers.length, 10);
      assert.strictEqual(patchReqs19[1].final, true);
      assert.strictEqual(patchReqs19[1].pageNumbers.length, 9);

      // 書き起こし実行 → 欠け 0 ＆ 21ページ揃う
      geminiPageResolver = () => '0'; // explicit_page 優先で差し込み番号が使われる
      M.vm.runInContext('textbookRun()', M.ctx);
      const stD1 = M.call('tb_subject_status', { subject: '偽電磁気学' });
      assert.deepStrictEqual(stD1.missing, [], '19ページ差し込み後に欠け 0');
      assert.strictEqual(stD1.totalEntries, 21);

      // 2) 「この番号で1枚追加」（#tbPatchAddOne → #tbPatchOneIn）でも実ブラウザ経由で割当表示→送信できる
      apiLog.length = 0;
      await pCdp.eval(`(() => {
        document.getElementById('tbPatchPageNo').value = '22';
        document.getElementById('tbPatchAddOne').click();
        return true;
      })()`);
      await setInputFiles(pCdp, '#tbPatchOneIn', [patchFileOne]);
      await waitFor(pCdp, 'document.querySelectorAll("#tbPatchQueue .tb-patch-item").length === 1 && !document.getElementById("tbPatchActions").classList.contains("hidden")', 10000, 'patch queue 1 item');

      const oneState = await pCdp.eval(`(() => {
        const item = document.querySelector('#tbPatchQueue .tb-patch-item');
        const im = item && item.querySelector('img');
        return {
          inputValue: document.getElementById('tbPatchOneIn').value,
          inputFilesLen: document.getElementById('tbPatchOneIn').files.length,
          imgOk: !!(im && im.src.startsWith('data:image/jpeg;base64,')),
          pno: item && item.querySelector('.tb-patch-pno').value,
          sendText: document.getElementById('tbPatchSend').textContent
        };
      })()`);
      console.log('[Sample D one] UI:', oneState);
      assert.strictEqual(oneState.inputValue, '');
      assert.strictEqual(oneState.inputFilesLen, 0);
      assert.strictEqual(oneState.imgOk, true);
      assert.strictEqual(oneState.pno, '22');
      assert.strictEqual(oneState.sendText, '1ページを差し込む');

      await pCdp.eval('document.getElementById("tbPatchSend").click(); true');
      await waitFor(pCdp, '/1ページ分の差し込みを受け付けました/.test(document.getElementById("tbPatchMsg").textContent)', 10000, 'patch 1 sent');
      const patchReqs1 = apiLog.filter((x) => x.action === 'tb_patch_pages');
      assert.strictEqual(patchReqs1.length, 1);
      assert.deepStrictEqual(patchReqs1[0].pageNumbers, ['22']);

      M.vm.runInContext('textbookRun()', M.ctx);
      const mergedD = JSON.parse(subjD.getFilesByName('教科書読み取り_偽電磁気学.json').next().getBlob().getDataAsString());
      assert.deepStrictEqual(mergedD.pages.map((p) => p.page_number), Array.from({ length: 22 }, (_, i) => String(i + 1)));
      console.log('[Sample D] OK: real Chrome #tbPatchMultiIn (19 files -> 2 chunks) and #tbPatchOneIn (1 file) UI -> tb_patch_pages -> merged p.1..p.22');
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }

    console.log('E2E 検証 完了（全件 OK）');
  } finally {
    try { pCdp.close(); } catch (e) {}
    try { bCdp.close(); } catch (e) {}
    try { proc.kill(); } catch (e) {}
    try { server.close(); } catch (e) {}
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
