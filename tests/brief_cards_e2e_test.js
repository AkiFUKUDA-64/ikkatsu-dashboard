// 議題#064 A5 段階1カード：API（段階1カード.js + あなた待ち.js）と画面（js/inbox.js）の検証（合成データのみ）
// 実行: node tests/brief_cards_e2e_test.js
// 検証内容:
//  A. API 単体（tests/fake_gas.js 上で ../ikkatsu-api/段階1カード.js と あなた待ち.js を直接実行）
//     - 正常系（12状態20件）・読み取り専用（brief_cards.json へ書かない）・swipe へ混ぜない
//     - 全異常系コード（NO_FILE / TWO_FILES / EMPTY再読込 / BAD_JSON / BAD_KIND / BAD_SCHEMA / TEST_MIXED /
//       BAD_SEQ / BAD_TIME / BAD_BODY / HASH / BAD_CARD / DUPLICATE / COUNT / BAD_PATH / APPROVAL / STALE）
//  B. 実 Chrome CDP E2E（合成データのみ）
//     1. 12状態が正しい組（承認待ち→そのほかの本人待ち→処理中→終わり）と文言で出る・件数は waiting のみ加算
//     2. 承認・確定・送信・却下ボタンやリンクが無い（表示のみ）
//     3. 終わり5件上限＋「ほか n件」、期限切れ waiting の「期限切れ（反映待ち）」、tainted の「外部Web由来」、stopAll バナー
//     4. STALE で中身と「古い」「n分前の情報です」が出る
//     5. HASH 等で中身が出ず「段階1カードを表示できません（コード）」が出、ほかの「あなた待ち」項目は出る
//     6. NO_FILE / EMPTY / BAD_JSON / total===0 の表示
//     7. <img onerror> を含む one_line_task / fail_reason が文字のまま出て実行されない（XSS なし）
//     8. briefCards が無い古い API でも画面が壊れない
//     9. 折りたたみパネルの開閉動作・コンソール/ページエラーゼロ
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { spawn } = require('child_process');
const { makeGas } = require('./fake_gas');

const WEB = path.join(__dirname, '..');
const API_DIR = process.env.IKKATSU_API_DIR || path.join(WEB, '..', 'ikkatsu-api');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
function sha256(s) { return crypto.createHash('sha256').update(String(s), 'utf8').digest('hex'); }

const STATES = ['received', 'checked', 'proposed', 'confirmed', 'queued', 'running', 'submitted', 'verified', 'reported', 'failed', 'expired', 'stopped'];

function fmtJst(ms) {
  const d = new Date(ms + 9 * 3600000);
  const p = (n) => ('0' + n).slice(-2);
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}+09:00`;
}

// 12状態をすべて含む合成20件の body を生成（機械層 bcSynthRows_ / bcBody_ と同形）
function makeSynthDoc(opts) {
  opts = opts || {};
  const nowMs = opts.nowMs || Date.now();
  const genAt = opts.generatedAt || fmtJst(nowMs - 5 * 60000);
  const futureExp = opts.approvalExpiresAt || fmtJst(nowMs + 90 * 60000);
  const futureDl = opts.deadline || fmtJst(nowMs + 24 * 3600000);
  const issuedAt = fmtJst(nowMs - 30 * 60000);
  const routes = [['gemini_api', 'gemini_api', 'meal_plan', '献立'], ['manual', 'claude_chat', 'critique_review', '批判レビュー'], ['meeting', 'meeting', 'meeting', '3者会議']];
  const cards = [];
  for (let i = 0; i < 20; i++) {
    const st = STATES[i % STATES.length];
    const r = routes[i % 3];
    const id = 'B-00000000-' + ('00' + (i + 1)).slice(-3);
    const ap = r[0] === 'gemini_api' ? 'none' : 'before_run';
    const seen = ['submitted', 'verified', 'reported'].includes(st);
    const card = {
      brief_id: id, state: st, group: '', next: '',
      kind: r[2], kind_label: r[3], route: r[0], window: r[1],
      one_line_task: '【合成】段階1カードの確かめ ' + (i + 1),
      tier: String((i % 2) + 1), approval: ap,
      approval_expires_at: st === 'confirmed' && ap !== 'none' ? futureExp : '',
      deadline: futureDl, issued_at: issuedAt, updated_at: issuedAt,
      parent: 'none', tainted: i % 2 === 0,
      result: st === 'failed' ? 'failed' : ['verified', 'reported'].includes(st) ? 'verified' : '',
      fail_reason: st === 'failed' ? '【合成】照合不合格' : '',
      verified_at: ['verified', 'reported'].includes(st) ? issuedAt : '',
      artifact: seen ? 'AI連携/out/' + id + '/' : ''
    };
    if (i === 13) {
      Object.assign(card, {
        state: 'confirmed', route: 'manual', window: 'claude_chat', kind: 'critique_review', kind_label: '批判レビュー',
        approval: 'before_run', approval_expires_at: futureExp, result: '', verified_at: '', artifact: ''
      });
    }
    if (card.state === 'proposed') card.next = 'confirm';
    else if (card.state === 'confirmed' && card.approval !== 'none') card.next = 'approve';
    else if (card.state === 'queued' && card.route !== 'gemini_api') card.next = 'send';
    else if (card.state === 'running' && card.route !== 'gemini_api') card.next = 'paste_result';
    else if (card.state === 'stopped') card.next = 'check_stopped';
    card.group = card.next ? 'waiting' : (['verified', 'reported', 'failed', 'expired'].includes(card.state) ? 'done' : 'working');
    cards.push(card);
  }
  cards.sort((a, b) => (a.brief_id < b.brief_id ? 1 : -1));
  const open = cards.filter((c) => c.group !== 'done');
  const done = cards.filter((c) => c.group === 'done');
  const ordered = open.concat(done);
  if (opts.extraCards) opts.extraCards.forEach((c) => ordered.push(c));
  const counts = {};
  STATES.forEach((s) => { counts[s] = 0; });
  ordered.forEach((c) => { counts[c.state] = (counts[c.state] || 0) + 1; });
  const omitted = Number(opts.omitted) || 0;
  if (omitted > 0) counts.reported += omitted;
  const body = {
    total: ordered.length + omitted,
    omitted,
    counts,
    stop_all: !!opts.stopAll,
    approval_cards: ordered.filter((c) => c.next === 'approve').map((c) => ({
      brief_id: c.brief_id, window: c.window, one_line_task: c.one_line_task,
      no_send_no_purchase: c.tier !== '3', expires_at: c.approval_expires_at
    })),
    cards: ordered
  };
  const doc = {
    schema: 1, kind: 'brief_cards', test: !!opts.test, seq: opts.seq || 5,
    generated_at: genAt, stale_after_min: 90,
    body_hash: sha256(canon(body)), body
  };
  return doc;
}

// ============================================================
// Part A: API 単体テスト（fake_gas.js + 段階1カード.js + あなた待ち.js）
// ============================================================
function runApiTests() {
  console.log('Part A: API 単体テスト（fake_gas.js）');
  const g = makeGas();
  // getInbox() が呼ぶ周辺関数の最小スタブ
  g.ctx.getAiTips = () => ({ judge: [], maybe: [] });
  g.ctx.apprRuleMode_ = () => 'legacy';
  g.ctx.getSweepPosts = () => ({ todaySubmitted: 0, todayRejected: 0, dailyLimit: 3, remaining: 3, machineStopped: false, queuedCount: 0, notice: '' });
  g.ctx.spInboxItems_ = () => [];
  g.ctx.swWonItems_ = () => [];
  g.ctx.getReports = () => ({ reports: [] });
  g.ctx.readState_ = () => ({ meeting_waiting: [], user_actions: [{ project: 'focus', label: '【合成】集中ガード通知' }] });
  g.load(path.join(API_DIR, '段階1カード.js'));
  g.load(path.join(API_DIR, 'あなた待ち.js'));

  const nowMs = Date.parse('2026-12-27T18:00:00+09:00');

  // 1. ファイルなし -> NO_FILE
  let ib = g.ctx.getInbox();
  assert.strictEqual(ib.briefCards.available, false);
  assert.strictEqual(ib.briefCards.code, 'NO_FILE');
  assert.strictEqual(ib.swipe.length, 1, '通常の通知はそのまま出る');
  console.log('  ok  A1: NO_FILE でも getInbox の他項目は壊れない');

  // 2. 正常ファイル -> 20件読み込み・書き込み0回・swipe に混ぜない
  const doc = makeSynthDoc({ nowMs: Date.now(), seq: 10 });
  const f = g.addFile('brief_cards.json', JSON.stringify(doc));
  ib = g.ctx.getInbox();
  assert.strictEqual(ib.briefCards.available, true);
  assert.strictEqual(ib.briefCards.stale, false);
  assert.strictEqual(ib.briefCards.total, 20);
  assert.strictEqual(ib.briefCards.cards.length, 20);
  assert.strictEqual(ib.briefCards.approvalCards.length, 1);
  assert.strictEqual(g.props.BRIEF_CARDS_LAST_SEQ, '10');
  assert.strictEqual(f.writes, 0, 'API は brief_cards.json に一切書かない');
  assert.strictEqual(ib.swipe.every((x) => x.kind !== 'brief'), true, 'swipe にブリーフを混ぜない');
  assert.strictEqual(ib.swipe.length, 1);
  console.log('  ok  A2: 正常読み込み（20件）・書き込み0回・swipe 混入なし');

  // 3. seq 巻き戻り -> BAD_SEQ で中身を出さない
  const oldSeqDoc = makeSynthDoc({ nowMs: Date.now(), seq: 9 });
  f.content = JSON.stringify(oldSeqDoc);
  ib = g.ctx.getInbox();
  assert.strictEqual(ib.briefCards.available, false);
  assert.strictEqual(ib.briefCards.code, 'BAD_SEQ');
  assert.strictEqual(ib.briefCards.cards, undefined);
  console.log('  ok  A3: seq 巻き戻り（BAD_SEQ）を拒否');

  // 4. STALE（90分超）-> available:true, stale:true, code:'STALE'
  const staleDoc = makeSynthDoc({ nowMs: Date.now(), seq: 11, generatedAt: fmtJst(Date.now() - 120 * 60000) });
  f.content = JSON.stringify(staleDoc);
  ib = g.ctx.getInbox();
  assert.strictEqual(ib.briefCards.available, true);
  assert.strictEqual(ib.briefCards.stale, true);
  assert.strictEqual(ib.briefCards.code, 'STALE');
  assert.strictEqual(ib.briefCards.cards.length, 20);
  console.log('  ok  A4: STALE は stale:true で中身を返す');

  // 5. bcCheck_ の全異常コード
  const mut = (fn, rehash) => {
    const d = makeSynthDoc({ nowMs, seq: 11 });
    fn(d);
    if (rehash) d.body_hash = sha256(canon(d.body));
    return JSON.stringify(d);
  };
  const errCases = [
    ['EMPTY', ''],
    ['BAD_JSON', '{"schema":1'],
    ['BAD_KIND', mut((d) => { d.kind = 'other'; })],
    ['BAD_SCHEMA', mut((d) => { d.schema = 2; })],
    ['TEST_MIXED', mut((d) => { d.test = true; })],
    ['BAD_SEQ', mut((d) => { d.seq = 10; })],
    ['BAD_TIME', mut((d) => { d.generated_at = fmtJst(nowMs + 10 * 60000); })],
    ['BAD_BODY', mut((d) => { d.body = {}; })],
    ['HASH', mut((d) => { d.body.cards[0].state = 'verified'; }, false)],
    ['BAD_CARD', mut((d) => { d.body.cards[0].state = 'bogus'; }, true)],
    ['DUPLICATE', mut((d) => { d.body.cards.push(d.body.cards[0]); }, true)],
    ['COUNT', mut((d) => { d.body.cards.pop(); }, true)],
    ['BAD_PATH', mut((d) => { d.body.cards[0].artifact = 'https://evil.example/'; }, true)],
    ['APPROVAL', mut((d) => { d.body.approval_cards = []; }, true)]
  ];
  for (const [want, raw] of errCases) {
    const r = g.ctx.bcCheck_(raw, { now: nowMs, lastSeq: 11, test: false });
    assert.strictEqual(r.ok, false, want);
    assert.strictEqual(r.code, want, `expected ${want}, got ${r.code}`);
    assert.strictEqual(r.doc, undefined, `${want} must not return doc`);
  }
  console.log('  ok  A5: bcCheck_ 異常系 14コードすべて一致');

  // 6. EMPTY の1回再読込リカバリ
  const validText = JSON.stringify(makeSynthDoc({ nowMs: Date.now(), seq: 12 }));
  let reads = ['', validText];
  const origGetBlob = f.getBlob;
  f.getBlob = () => ({ getDataAsString: () => reads.shift() });
  ib = g.ctx.getInbox();
  assert.strictEqual(ib.briefCards.available, true);
  assert.strictEqual(ib.briefCards.seq, 12);
  f.getBlob = origGetBlob;
  console.log('  ok  A6: EMPTY の1回再読込リカバリ成功');

  // 7. 同名2ファイル -> TWO_FILES
  g.addFile('brief_cards.json', validText);
  ib = g.ctx.getInbox();
  assert.strictEqual(ib.briefCards.available, false);
  assert.strictEqual(ib.briefCards.code, 'TWO_FILES');
  console.log('  ok  A7: TWO_FILES 検知');
}

// ============================================================
// Part B: 実 Chrome CDP E2E テスト
// ============================================================
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };

function makeBaseInbox(briefCards, includeKey) {
  const base = {
    aiJudge: 0, aiMaybe: 0, posts: 0, sweepCandidatesCount: 0, sweepBatches: [],
    sweepReady: { candidates: 0, posts: 0, total: 0 }, sweepRunning: { candidates: 0 },
    sweepPostMeta: null, sweepWon: [], rules: [],
    meetings: [{ num: '064', title: '【合成】通常項目の確認' }],
    reportActions: [], tbIssues: [], opsAnomalies: [],
    swipe: [{ key: 'notice:0123456789abcdef', kind: 'notice', project: 'focus', label: '【合成】集中ガード通知', title: '【合成】集中ガード通知' }],
    hidden: [], errors: [], checkedAt: '18:00'
  };
  if (includeKey !== false) base.briefCards = briefCards;
  return base;
}

function startServer(getInboxFn, getUserActionsFn) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/__api' && req.method === 'POST') {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          const parsed = JSON.parse(body);
          let data = {};
          if (parsed.action === 'session') data = { exp: Date.now() + 86400000 };
          else if (parsed.action === 'bundle') data = { user_actions: getUserActionsFn(), meetings: {}, sweep: {}, reports: {}, grad_dev: {}, automations: {} };
          else if (parsed.action === 'user_actions') data = getUserActionsFn();
          else if (parsed.action === 'inbox') data = getInboxFn();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, data }));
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
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('waitFor timeout: ' + expr);
  };
  return { send, evalJs, waitFor, pageErrors, close: async () => { try { ws.close(); } catch (e) {} try { proc.kill(); } catch (e) {} } };
}

(async () => {
  runApiTests();
  console.log('\nPart B: 実 Chrome CDP E2E テスト（合成データ）');

  const g = makeGas();
  g.load(path.join(API_DIR, '段階1カード.js'));

  const nowMs = Date.now();
  const expHm = (() => {
    const d = new Date(nowMs + 90 * 60000 + 9 * 3600000);
    return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2);
  })();
  const synthDoc = makeSynthDoc({ nowMs, seq: 1 });
  const synthFile = g.addFile('brief_cards.json', JSON.stringify(synthDoc));

  let currentInbox = makeBaseInbox(g.ctx.getBriefCards_(), true);
  let currentUserActions = [{ project: 'focus', label: '【合成】集中ガード通知' }];

  const { server, port } = await startServer(() => currentInbox, () => currentUserActions);
  const ch = await launchChrome('about:blank');
  const FAKE_KEY = 'b'.repeat(96);

  async function reloadInbox(nextInbox) {
    currentInbox = nextInbox;
    await ch.evalJs(`window.Inbox.load()`);
    await new Promise((r) => setTimeout(r, 200));
  }

  try {
    await ch.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `localStorage.setItem('ikkatsu_session', JSON.stringify({ key: '${FAKE_KEY}', exp: Date.now() + 86400000 }));
               if (navigator.serviceWorker) navigator.serviceWorker.register = () => Promise.resolve();`
    });
    await ch.send('Page.navigate', { url: 'http://127.0.0.1:' + port + '/' });
    await ch.waitFor('document.getElementById("ibBriefPanel") && document.querySelectorAll("#ibBriefPanel .bc-card").length === 20');

    // 1. 12状態が正しい組と文言で出る + 並び順 + 件数は waiting(8件) のみ加算
    const s1 = await ch.evalJs(`({
      waitCount: document.getElementById('waitCount').textContent,
      swipeBtn: document.getElementById('ibOpen') ? document.getElementById('ibOpen').textContent : '',
      secOrder: [...document.querySelectorAll('#ibBriefPanel .bc-sec')].map(el => el.dataset.bcSec),
      countsBySec: Object.fromEntries([...document.querySelectorAll('#ibBriefPanel .bc-sec')].map(el => [el.dataset.bcSec, el.querySelectorAll('.bc-card').length])),
      states: [...new Set([...document.querySelectorAll('#ibBriefPanel .bc-card')].map(el => el.dataset.state))].sort(),
      apprText: document.querySelector('#ibBriefPanel [data-bc-sec="approve"]').textContent,
      waitText: document.querySelector('#ibBriefPanel [data-bc-sec="waiting"]').textContent,
      workText: document.querySelector('#ibBriefPanel [data-bc-sec="working"]').textContent,
      doneText: document.querySelector('#ibBriefPanel [data-bc-sec="done"]').textContent,
      taintedCount: document.querySelectorAll('#ibBriefPanel .bc-tainted').length,
      buttonsInPanel: document.querySelectorAll('#ibBriefPanel button, #ibBriefPanel input, #ibBriefPanel textarea, #ibBriefPanel a').length,
      panelTag: document.getElementById('ibBriefPanel').tagName,
      panelOpen: document.getElementById('ibBriefPanel').open
    })`);
    // normal rows: meeting #064 (1) + focus notice (1) = 2; brief waiting = 8 (1 approve + 7 other waiting) -> 10件
    assert.strictEqual(s1.waitCount, '10件', 'あなた待ち件数は通常2件 + brief waiting 8件 = 10件（working/done は足さない）');
    assert.strictEqual(s1.swipeBtn, 'はい/いいえでさばく（1件）', 'swipe にブリーフは入らない');
    assert.deepStrictEqual(s1.secOrder, ['approve', 'waiting', 'working', 'done'], '並び: 承認待ち→そのほかの本人待ち→処理中→終わり');
    assert.deepStrictEqual(s1.countsBySec, { approve: 1, waiting: 7, working: 7, done: 5 });
    assert.deepStrictEqual(s1.states, STATES.slice().sort(), '12状態すべて表示');
    assert.ok(s1.apprText.includes('承認待ち（期限 ' + expHm + '）'), s1.apprText);
    assert.ok(s1.apprText.includes('ここでは承認できません（表示のみ）'), s1.apprText);
    assert.ok(s1.waitText.includes('確定待ち'), s1.waitText);
    assert.ok(s1.waitText.includes('貼り付け待ち'), s1.waitText);
    assert.ok(s1.waitText.includes('結果の貼り付け待ち'), s1.waitText);
    assert.ok(s1.waitText.includes('停止中・確認が必要'), s1.waitText);
    assert.ok(s1.workText.includes('受付済み') && s1.workText.includes('確認済み') && s1.workText.includes('確定済み') && s1.workText.includes('照合待ち'), s1.workText);
    assert.ok(s1.doneText.includes('合格') && s1.doneText.includes('報告済み') && s1.doneText.includes('失敗（【合成】照合不合格）') && s1.doneText.includes('期限切れ'), s1.doneText);
    assert.ok(s1.doneText.includes('AI連携/out/B-00000000-020/'), '置き場所を文字列で表示');
    assert.ok(s1.taintedCount > 0, '外部Web由来の印が付く');
    assert.strictEqual(s1.buttonsInPanel, 0, '2: 承認・確定・送信・却下ボタンやリンクが一切無い');
    assert.strictEqual(s1.panelTag, 'DETAILS');
    assert.strictEqual(s1.panelOpen, true);
    console.log('  ok  B1・B2: 12状態の組・並び・文言・waiting件数加算・ボタン/リンク0件を確認');

    // 2. パネル折りたたみ開閉の確認
    await ch.evalJs(`document.querySelector('#ibBriefPanel > summary').click()`);
    assert.strictEqual(await ch.evalJs(`document.getElementById('ibBriefPanel').open`), false, 'クリックで畳める');
    await ch.evalJs(`document.querySelector('#ibBriefPanel > summary').click()`);
    assert.strictEqual(await ch.evalJs(`document.getElementById('ibBriefPanel').open`), true, '再クリックで開ける');
    console.log('  ok  B3: 折りたたみパネルの開閉を確認');

    // 3. 終わり5件上限＋「ほか n件」、期限切れ waiting（「期限切れ（反映待ち）」）、stopAll バナー
    const extraDone1 = {
      brief_id: 'B-00000000-021', state: 'verified', group: 'done', next: '',
      kind: 'meal_plan', kind_label: '献立', route: 'gemini_api', window: 'gemini_api',
      one_line_task: '【合成】追加の完了 21', tier: '1', approval: 'none',
      approval_expires_at: '', deadline: fmtJst(nowMs + 3600000), issued_at: fmtJst(nowMs - 3600000),
      updated_at: fmtJst(nowMs - 3600000), parent: 'none', tainted: false,
      result: 'verified', fail_reason: '', verified_at: fmtJst(nowMs - 3600000), artifact: 'AI連携/out/B-00000000-021/'
    };
    const extraDone2 = Object.assign({}, extraDone1, { brief_id: 'B-00000000-022', one_line_task: '【合成】追加の完了 22', artifact: 'AI連携/out/B-00000000-022/' });
    const moreDoc = makeSynthDoc({
      nowMs, seq: 2, stopAll: true, omitted: 3,
      approvalExpiresAt: fmtJst(nowMs - 10 * 60000), // 承認期限切れ
      extraCards: [extraDone1, extraDone2]
    });
    synthFile.content = JSON.stringify(moreDoc);
    await reloadInbox(makeBaseInbox(g.ctx.getBriefCards_(), true));
    await ch.waitFor('document.getElementById("ibBriefStop") && document.querySelector("#ibBriefPanel .bc-more")');
    const s3 = await ch.evalJs(`({
      stopText: document.getElementById('ibBriefStop').textContent,
      doneCards: document.querySelectorAll('#ibBriefPanel [data-bc-sec="done"] .bc-card').length,
      moreText: document.querySelector('#ibBriefPanel .bc-more').textContent,
      apprText: document.querySelector('#ibBriefPanel [data-bc-sec="approve"]').textContent
    })`);
    assert.ok(/STOP_ALL/.test(s3.stopText), s3.stopText);
    assert.strictEqual(s3.doneCards, 5, '終わりは新しい5件だけ表示');
    assert.strictEqual(s3.moreText, 'ほか 5件', '残り2件 + omitted 3件 = ほか 5件');
    assert.ok(s3.apprText.includes('期限切れ（反映待ち）'), s3.apprText);
    console.log('  ok  B4: 終わり5件上限＋「ほか 5件」・期限切れ（反映待ち）・STOP_ALL バナーを確認');

    // 4. STALE -> 中身を出し、「古い」「n分前の情報です」と出る
    const staleDoc = makeSynthDoc({ nowMs, seq: 3, generatedAt: fmtJst(nowMs - 125 * 60000) });
    synthFile.content = JSON.stringify(staleDoc);
    await reloadInbox(makeBaseInbox(g.ctx.getBriefCards_(), true));
    await ch.waitFor('document.getElementById("ibBriefStale")');
    const s4 = await ch.evalJs(`({
      staleBanner: document.getElementById('ibBriefStale').textContent,
      summaryText: document.querySelector('#ibBriefPanel > summary').textContent,
      cards: document.querySelectorAll('#ibBriefPanel .bc-card').length
    })`);
    assert.ok(s4.staleBanner.includes('古い') && /12\d分前の情報です/.test(s4.staleBanner), s4.staleBanner);
    assert.ok(s4.summaryText.includes('古い'), s4.summaryText);
    assert.strictEqual(s4.cards, 20, 'STALE でも中身は表示する');
    console.log('  ok  B5: STALE で中身と「古い」「n分前の情報です」が出る');

    // 5. HASH 異常 -> 中身を出さず「段階1カードを表示できません（HASH）」、他の項目はそのまま出る
    await reloadInbox(makeBaseInbox({ available: false, stale: false, code: 'HASH', cards: synthDoc.body.cards }, true));
    await ch.waitFor('document.getElementById("ibBriefMsg") && /HASH/.test(document.getElementById("ibBriefMsg").textContent)');
    const s5 = await ch.evalJs(`({
      msg: document.getElementById('ibBriefMsg').textContent,
      cards: document.querySelectorAll('#ibBriefPanel .bc-card').length,
      waitCount: document.getElementById('waitCount').textContent,
      waitRows: [...document.querySelectorAll('#waitBody .wait-list li')].map(el => el.textContent)
    })`);
    assert.strictEqual(s5.msg, '段階1カードを表示できません（HASH）');
    assert.strictEqual(s5.cards, 0, 'available:false のときはカードが渡ってきても出さない');
    assert.strictEqual(s5.waitCount, '2件', '異常時は段階1カードを件数に足さない');
    assert.ok(s5.waitRows.some((t) => /会議 #064/.test(t)) && s5.waitRows.some((t) => /集中ガード通知/.test(t)), '他項目は通常通り表示');
    console.log('  ok  B6: HASH で中身非表示＋理由表示＋他項目維持を確認');

    // 6. NO_FILE / EMPTY / BAD_JSON / total===0
    await reloadInbox(makeBaseInbox({ available: false, stale: false, code: 'NO_FILE' }, true));
    await ch.waitFor('/まだありません/.test(document.getElementById("ibBriefMsg").textContent)');
    assert.strictEqual(await ch.evalJs(`document.getElementById('ibBriefMsg').textContent`), '段階1カードはまだありません');

    await reloadInbox(makeBaseInbox({ available: false, stale: false, code: 'EMPTY' }, true));
    await ch.waitFor('/読み取り中です/.test(document.getElementById("ibBriefMsg").textContent)');
    assert.strictEqual(await ch.evalJs(`document.getElementById('ibBriefMsg').textContent`), '読み取り中です。少し待って更新してください');

    await reloadInbox(makeBaseInbox({ available: false, stale: false, code: 'BAD_JSON' }, true));
    await ch.waitFor('document.getElementById("ibBriefPanel").dataset.bcCode === "BAD_JSON"');
    assert.strictEqual(await ch.evalJs(`document.getElementById('ibBriefMsg').textContent`), '読み取り中です。少し待って更新してください');

    await reloadInbox(makeBaseInbox({ available: true, stale: false, code: '', total: 0, omitted: 0, counts: {}, stopAll: false, approvalCards: [], cards: [] }, true));
    await ch.waitFor('!document.getElementById("ibBriefPanel")');
    assert.strictEqual(await ch.evalJs(`document.getElementById('waitCount').textContent`), '2件');
    console.log('  ok  B7: NO_FILE / EMPTY / BAD_JSON / total===0 を確認');

    // 7. XSS 耐性: <img onerror> を含む one_line_task / fail_reason が文字のまま出る
    const xssPayload = '<img src=x onerror="window.__xss1=1"> https://evil.example/a';
    const xssFail = '<img src=x onerror="window.__xss2=1">';
    const xssDoc = makeSynthDoc({ nowMs, seq: 4 });
    xssDoc.body.cards[0].one_line_task = xssPayload;
    const failedCard = xssDoc.body.cards.find((c) => c.state === 'failed');
    failedCard.fail_reason = xssFail;
    xssDoc.body_hash = sha256(canon(xssDoc.body));
    synthFile.content = JSON.stringify(xssDoc);
    await reloadInbox(makeBaseInbox(g.ctx.getBriefCards_(), true));
    await ch.waitFor('document.getElementById("ibBriefPanel") && document.querySelectorAll("#ibBriefPanel .bc-card").length === 20');
    const s7 = await ch.evalJs(`({
      xss1: window.__xss1 || null,
      xss2: window.__xss2 || null,
      imgs: document.querySelectorAll('#ibBriefPanel img').length,
      links: document.querySelectorAll('#ibBriefPanel a').length,
      text: document.getElementById('ibBriefPanel').textContent
    })`);
    assert.strictEqual(s7.xss1, null, 'one_line_task の onerror が実行されていない');
    assert.strictEqual(s7.xss2, null, 'fail_reason の onerror が実行されていない');
    assert.strictEqual(s7.imgs, 0, '<img> 要素が生成されていない');
    assert.strictEqual(s7.links, 0, 'URL がリンク化されていない');
    assert.ok(s7.text.includes(xssPayload), 'one_line_task が文字のまま出ている');
    assert.ok(s7.text.includes('失敗（' + xssFail + '）'), 'fail_reason が文字のまま出ている');
    console.log('  ok  B8: <img onerror> の文字出力・XSS遮断・非リンク化を確認');

    // 8. briefCards が無い古い API でも画面が壊れない
    await reloadInbox(makeBaseInbox(undefined, false));
    await ch.waitFor('!document.getElementById("ibBriefPanel")');
    const s8 = await ch.evalJs(`({
      waitCount: document.getElementById('waitCount').textContent,
      waitRows: [...document.querySelectorAll('#waitBody .wait-list li')].length,
      hasErr: !!document.querySelector('#waitBody .ib-err')
    })`);
    assert.strictEqual(s8.waitCount, '2件');
    assert.strictEqual(s8.waitRows, 2);
    assert.strictEqual(s8.hasErr, false);
    console.log('  ok  B9: briefCards 無しの古い API でも画面が正常動作');

    assert.deepStrictEqual(ch.pageErrors, [], 'ページエラーゼロ: ' + ch.pageErrors.join('\n'));
    console.log('\nbrief_cards_e2e_test 完了（全項目 OK）');
  } finally {
    await ch.close();
    server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
