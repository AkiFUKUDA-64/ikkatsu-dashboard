// 運用台帳（議題#060）：一括管理API に足すファイル。Apps Script のエディタで「運用台帳」という名前のファイルを作り、これをそのまま貼る。
// ・台帳 ops_ledger.json（Drive「AI管理」直下）：書くのはこのファイルの ledger_set だけ（rev チェック・書き手の確認・項目の検査・秘密値らしき文字列の拒否）
//     書き手は Muse と Claude の2者。それぞれの鍵 LEDGER_KEY_MUSE／LEDGER_KEY_CLAUDE（スクリプトプロパティ、32文字以上）で呼ぶ
//     書き手の一覧はスクリプトプロパティ LEDGER_WRITERS（カンマ区切り。無ければ「Muse,Claude」）
//     本人は画面の「確認した」ボタン（ledger_review）で、その行の reviewed_at／reviewed_by だけ更新できる
// ・実績 ops_observed.json（統合管理だけが書く）と dashboard_state.json は読むだけ
// ・ops_view：台帳＋実績＋state を id でつないで返す。鮮度の判定（色）は画面で毎回計算する（ここでは保存も判定もしない）
// ・hb_<id>.txt（AI管理/ops_hb）：1行目に「ISO時刻 ok」か「ISO時刻 ng 理由」。#059 の VM ハートビートと同じ書式
//     hb_textbook（教科書読み取り.js）、hb_ai_tips（収集の aitc_context を受けたとき。14分以上あけて。API.js）
// ・ops_view が呼ばれた回数を日ごと（JST）に数える（スクリプトプロパティ OPS_VIEW_COUNTS・7日より古い日は消す）。読むのは ops_view_counts
// ・setupLedgerKeyMuse：エディタで本人が実行して LEDGER_KEY_MUSE を作る（すでにあれば止める）
// ・ファイル ID はスクリプトプロパティ（OPS_LEDGER_FILE_ID・OPS_OBSERVED_FILE_ID・OPS_HB_FOLDER_ID）。無ければ AI管理 直下から名前で1つだけ探して覚える
//   このファイルには ID・鍵を書かない
// 使う共通の関数：AI_FOLDER_ID（API.js）、readState_（送信.js）、cached_／cacheDrop_（キャッシュ.js）、sha256Hex_（認証.js）、aitNowIso_（AI活用.js）

var OL_LEDGER_NAME = 'ops_ledger.json';
var OL_OBSERVED_NAME = 'ops_observed.json';
var OL_HB_FOLDER_NAME = 'ops_hb';
var OL_LEDGER_PROP = 'OPS_LEDGER_FILE_ID';
var OL_OBSERVED_PROP = 'OPS_OBSERVED_FILE_ID';
var OL_HB_PROP = 'OPS_HB_FOLDER_ID';
var OL_WRITERS_PROP = 'LEDGER_WRITERS';
var OL_WRITERS_DEFAULT = 'Muse,Claude';
var OL_VIEW_TTL_SEC = 60;
var OL_MAX_CHARS = 200000;   // 台帳1ファイルの大きさの上限（文字数）
var OL_MAX_PROJECTS = 200;

var OL_STATUS = ['稼働', '停止', '廃止', '計画'];
var OL_KIND = ['scheduled', 'event', 'manual'];
var OL_ROLE_KEYS = ['design', 'build', 'run', 'decide'];
var OL_ROLE_VALUES = ['Claude', 'Claude Code', 'Muse', 'Gemini', 'Antigravity', '本人', 'GAS', 'VM', 'なし'];
var OL_OBSERVE_TYPES = ['state_last_run', 'file_updated', 'heartbeat'];
// 会議#060 の確定値（台帳の settings が無い・欠けているときに使う）
var OL_SETTINGS_DEFAULT = { green_factor: 2, late_factor: 4, review_days: 30, notify: true, notify_channel: '課題' };
var OL_TOP_KEYS = ['schema_version', 'rev', 'updated_at', 'updated_by', 'settings', 'projects'];
var OL_PROJECT_KEYS = ['id', 'name', 'status', 'kind', 'roles', 'runner', 'trigger', 'expected_interval_min', 'max_pending_min',
  'observe', 'source_of_truth', 'unverified', 'reviewed_at', 'reviewed_by', 'retired_at', 'replaced_by', 'note'];
var OL_UNVERIFIED_FIELDS = ['name', 'status', 'kind', 'roles', 'roles.design', 'roles.build', 'roles.run', 'roles.decide',
  'runner', 'trigger', 'expected_interval_min', 'max_pending_min', 'observe', 'source_of_truth', 'note'];

// ---------- 書き手 ----------

function olWriters_() {
  var raw = PropertiesService.getScriptProperties().getProperty(OL_WRITERS_PROP) || OL_WRITERS_DEFAULT;
  return raw.split(',').map(function (s) { return s.trim(); }).filter(function (s) { return /^[A-Za-z][A-Za-z0-9_]{0,19}$/.test(s); });
}

/** 書き手の名前と鍵（wkey）を確かめる。正しければ一覧どおりの綴りの名前、違えば '' */
function olCheckWriter_(writer, key) {
  writer = String(writer || '');
  var hit = '';
  olWriters_().forEach(function (w) { if (w.toLowerCase() === writer.toLowerCase()) hit = w; });
  if (!hit) return '';
  var want = PropertiesService.getScriptProperties().getProperty('LEDGER_KEY_' + hit.toUpperCase()) || '';
  key = String(key || '');
  if (want.length < 32 || key.length !== want.length) return '';
  var a = sha256Hex_(key), b = sha256Hex_(want), diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0 ? hit : '';
}

// ---------- ファイル ----------

/** スクリプトプロパティの ID で開く。無ければ AI管理 直下から名前で1つだけ探して覚える。見つからなければ null */
function olFile_(prop, name) {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty(prop);
  if (id) {
    try { var f = DriveApp.getFileById(id); if (!f.isTrashed()) return f; } catch (e) {}
    throw new Error(name + ' を開けません（スクリプトプロパティ ' + prop + ' を確かめてください）');
  }
  var it = DriveApp.getFolderById(AI_FOLDER_ID).getFilesByName(name), hits = [];
  while (it.hasNext()) { var x = it.next(); if (!x.isTrashed()) hits.push(x); }
  if (hits.length > 1) throw new Error('AI管理 に ' + name + ' が' + hits.length + 'つあります（' + prop + ' を設定してください）');
  if (!hits.length) return null;
  props.setProperty(prop, hits[0].getId());
  return hits[0];
}

/** JSON ファイルを読む。{exists, data, updated}。壊れていれば投げる */
function olReadJson_(prop, name) {
  var file = olFile_(prop, name);
  if (!file) return { exists: false, data: null, updated: '', file: null };
  var text = file.getBlob().getDataAsString('UTF-8').replace(/^﻿/, '').trim(), d;
  try { d = JSON.parse(text); } catch (e) { throw new Error(name + ' が JSON として読めません'); }
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error(name + ' の中身がオブジェクトではありません');
  return { exists: true, data: d, updated: Utilities.formatDate(file.getLastUpdated(), 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm:ssXXX"), file: file };
}

// ---------- 秘密値らしき文字列 ----------

var OL_SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*KEY-----/, '鍵の文字列'],
  [/\b(?:AKfyc[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_|xox[abprs]-|ya29\.|GOCSPX-)/, 'APIキー・トークンの形'],
  [/\bBearer\s+[A-Za-z0-9._~+\/-]{8,}/i, 'Bearer トークン'],
  [/discord(?:app)?\.com\/api\/webhooks\//i, 'Discord の Webhook URL'],
  [/https?:\/\/\S*[?&](?:key|token|sig|signature|secret|access_token)=/i, '鍵の付いた URL'],
  [/(?:password|passwd|pwd|secret|token|api[_ -]?key|apikey|client[_ -]?secret|合言葉|パスワード|暗証)\s*[:=：＝]\s*\S/i, '「パスワード: …」の形'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, 'メールアドレス'],
  [/\b[0-9a-f]{32,}\b/i, '長い16進数'],
  // 数字と英字が混ざった25文字以上の並び（Drive のファイル ID・鍵の多く）
  [/(?=[A-Za-z0-9_-]*[0-9])(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{25,}/, '長い英数字の並び（ID・鍵の形）']
];

/** 秘密値らしければ理由、そうでなければ ''（文字列そのものは返さない） */
function olSecretReason_(s) {
  s = String(s == null ? '' : s);
  for (var i = 0; i < OL_SECRET_PATTERNS.length; i++) if (OL_SECRET_PATTERNS[i][0].test(s)) return OL_SECRET_PATTERNS[i][1];
  return '';
}

// ---------- 項目の検査 ----------

function olIsInt_(v, min, max) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= min && v <= max; }
function olIsDate_(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z')); }
function olIsIso_(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.test(v); }

/**
 * 台帳を検査して、決まった項目だけの新しいオブジェクトにする。
 * 戻り値 {errors:[…], ledger}。errors が空なら ledger を書いてよい（rev・updated_* は呼び手が付ける）
 */
function olValidate_(d) {
  var errs = [], add = function (m) { if (errs.length < 50) errs.push(m); };
  var str = function (path, v, max, required) {
    if (v == null || v === '') { if (required) add(path + ' がありません'); return ''; }
    if (typeof v !== 'string') { add(path + ' は文字で書いてください'); return ''; }
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(v)) add(path + ' に制御文字があります');
    if (v.length > max) add(path + ' は' + max + '文字までです');
    var why = olSecretReason_(v);
    if (why) add(path + ' に秘密値らしき文字列があります（' + why + '）。台帳には秘密値・キー・ID・合言葉を書かないでください');
    return v;
  };
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { errors: ['台帳がオブジェクトではありません'], ledger: null };
  Object.keys(d).forEach(function (k) { if (OL_TOP_KEYS.indexOf(k) < 0) add('知らない項目 ' + str('(項目名)', k, 40) + ' があります'); });
  if (d.schema_version !== 1) add('schema_version は 1 です');

  // settings
  var s = d.settings == null ? {} : d.settings, set = {};
  if (typeof s !== 'object' || Array.isArray(s)) { add('settings がオブジェクトではありません'); s = {}; }
  Object.keys(s).forEach(function (k) { if (!(k in OL_SETTINGS_DEFAULT)) add('settings に知らない項目 ' + str('(項目名)', k, 40) + ' があります'); });
  set.green_factor = s.green_factor == null ? OL_SETTINGS_DEFAULT.green_factor : s.green_factor;
  set.late_factor = s.late_factor == null ? OL_SETTINGS_DEFAULT.late_factor : s.late_factor;
  set.review_days = s.review_days == null ? OL_SETTINGS_DEFAULT.review_days : s.review_days;
  set.notify = s.notify == null ? OL_SETTINGS_DEFAULT.notify : s.notify;
  set.notify_channel = s.notify_channel == null ? OL_SETTINGS_DEFAULT.notify_channel : s.notify_channel;
  if (!(typeof set.green_factor === 'number' && set.green_factor >= 1 && set.green_factor <= 50)) add('settings.green_factor は 1〜50 の数です');
  if (!(typeof set.late_factor === 'number' && set.late_factor > set.green_factor && set.late_factor <= 100)) add('settings.late_factor は green_factor より大きく 100 以下の数です');
  if (!olIsInt_(set.review_days, 1, 365)) add('settings.review_days は 1〜365 の整数です');
  if (typeof set.notify !== 'boolean') add('settings.notify は true／false です');
  str('settings.notify_channel', set.notify_channel, 40, false);

  // projects
  var ps = d.projects, out = [], ids = {};
  if (!Array.isArray(ps)) { add('projects が配列ではありません'); ps = []; }
  if (ps.length > OL_MAX_PROJECTS) add('projects は ' + OL_MAX_PROJECTS + '件までです');
  ps.forEach(function (p, i) {
    var at = 'projects[' + i + ']';
    if (!p || typeof p !== 'object' || Array.isArray(p)) { add(at + ' がオブジェクトではありません'); return; }
    Object.keys(p).forEach(function (k) { if (OL_PROJECT_KEYS.indexOf(k) < 0) add(at + ' に知らない項目 ' + str('(項目名)', k, 40) + ' があります'); });
    var id = p.id;
    if (typeof id !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(id)) add(at + '.id は英小文字で始まる英小文字・数字・_ の40文字までです');
    else if (ids[id]) add(at + '.id「' + id + '」が重なっています');
    else ids[id] = true;
    at = 'projects[' + (typeof id === 'string' && id ? id : i) + ']';
    var q = { id: id };
    q.name = str(at + '.name', p.name, 60, true);
    if (OL_STATUS.indexOf(p.status) < 0) add(at + '.status は ' + OL_STATUS.join('／') + ' のどれかです');
    q.status = p.status;
    if (OL_KIND.indexOf(p.kind) < 0) add(at + '.kind は ' + OL_KIND.join('／') + ' のどれかです');
    q.kind = p.kind;
    // roles：4つとも必要。値は決まった名前、または決まった名前の配列（1〜5個）
    var r = p.roles, roles = {};
    if (!r || typeof r !== 'object' || Array.isArray(r)) { add(at + '.roles がありません'); r = {}; }
    Object.keys(r).forEach(function (k) { if (OL_ROLE_KEYS.indexOf(k) < 0) add(at + '.roles に知らない担当 ' + str('(項目名)', k, 40) + ' があります'); });
    OL_ROLE_KEYS.forEach(function (k) {
      var v = r[k], list = Array.isArray(v) ? v : [v];
      if (v == null || !list.length || list.length > 5 || list.some(function (x) { return OL_ROLE_VALUES.indexOf(x) < 0; })) {
        add(at + '.roles.' + k + ' は ' + OL_ROLE_VALUES.join('、') + ' のどれか（複数なら配列）です');
      }
      roles[k] = Array.isArray(v) ? v.slice() : v;
    });
    q.roles = roles;
    q.runner = str(at + '.runner', p.runner, 100, false);
    q.trigger = str(at + '.trigger', p.trigger, 100, false);
    ['expected_interval_min', 'max_pending_min'].forEach(function (k) {
      if (p[k] != null && !olIsInt_(p[k], 1, 525600)) add(at + '.' + k + ' は 1〜525600 の整数か null です');
      q[k] = p[k] == null ? null : p[k];
    });
    // observe：実績の見方。key は state の id・スクリプトプロパティ名・hb の id（ID そのものは書かない）
    var ob = p.observe == null ? [] : p.observe;
    if (!Array.isArray(ob) || ob.length > 5) { add(at + '.observe は5件までの配列です'); ob = []; }
    q.observe = ob.map(function (o, j) {
      var oa = at + '.observe[' + j + ']';
      if (!o || typeof o !== 'object' || Array.isArray(o)) { add(oa + ' がオブジェクトではありません'); return null; }
      Object.keys(o).forEach(function (k) { if (['type', 'key', 'label'].indexOf(k) < 0) add(oa + ' に知らない項目 ' + str('(項目名)', k, 40) + ' があります'); });
      if (OL_OBSERVE_TYPES.indexOf(o.type) < 0) add(oa + '.type は ' + OL_OBSERVE_TYPES.join('／') + ' のどれかです');
      var keyOk = o.type === 'file_updated' ? /^[A-Z][A-Z0-9_]{0,59}$/ : /^[a-z][a-z0-9_.-]{0,59}$/;
      if (typeof o.key !== 'string' || !keyOk.test(o.key)) {
        add(oa + '.key は ' + (o.type === 'file_updated' ? 'スクリプトプロパティ名（英大文字・数字・_）' : '英小文字で始まる id') + ' です');
      }
      var x = { type: o.type, key: o.key };
      if (o.label != null) x.label = str(oa + '.label', o.label, 40, false);
      return x;
    }).filter(Boolean);
    var sot = p.source_of_truth == null ? [] : p.source_of_truth;
    if (!Array.isArray(sot) || sot.length > 10) { add(at + '.source_of_truth は10件までの配列です'); sot = []; }
    q.source_of_truth = sot.map(function (o, j) {
      var sa = at + '.source_of_truth[' + j + ']';
      if (!o || typeof o !== 'object' || Array.isArray(o)) { add(sa + ' がオブジェクトではありません'); return null; }
      Object.keys(o).forEach(function (k) { if (['label', 'where'].indexOf(k) < 0) add(sa + ' に知らない項目 ' + str('(項目名)', k, 40) + ' があります'); });
      // 正本リンクは名前だけ（URL・ID は書かない。会議#060）
      var where = str(sa + '.where', o.where, 60, true);
      if (/https?:\/\//i.test(where)) add(sa + '.where は名前だけで書いてください（URL は書かない）');
      return { label: str(sa + '.label', o.label, 40, true), where: where };
    }).filter(Boolean);
    var uv = p.unverified == null ? [] : p.unverified;
    if (!Array.isArray(uv) || uv.length > 20) { add(at + '.unverified は20件までの配列です'); uv = []; }
    uv.forEach(function (f) {
      if (OL_UNVERIFIED_FIELDS.indexOf(f) < 0 && !(typeof f === 'string' && /^observe\[[0-4]\]$/.test(f))) {
        add(at + '.unverified に知らない項目名 ' + str('(項目名)', String(f), 40) + ' があります');
      }
    });
    q.unverified = uv.slice();
    if (p.reviewed_at != null && !olIsDate_(p.reviewed_at)) add(at + '.reviewed_at は YYYY-MM-DD か null です');
    q.reviewed_at = p.reviewed_at == null ? null : p.reviewed_at;
    var who = olWriters_().concat(['本人']);
    if (p.reviewed_by != null && p.reviewed_by !== '' && who.indexOf(p.reviewed_by) < 0) add(at + '.reviewed_by は ' + who.join('／') + ' のどれかです');
    q.reviewed_by = p.reviewed_by == null ? '' : p.reviewed_by;
    if (p.retired_at != null && !olIsDate_(p.retired_at)) add(at + '.retired_at は YYYY-MM-DD か null です');
    q.retired_at = p.retired_at == null ? null : p.retired_at;
    if (p.replaced_by != null && !(typeof p.replaced_by === 'string' && /^[a-z][a-z0-9_]{0,39}$/.test(p.replaced_by))) add(at + '.replaced_by は id か null です');
    q.replaced_by = p.replaced_by == null ? null : p.replaced_by;
    q.note = str(at + '.note', p.note, 300, false);
    out.push(q);
  });
  return { errors: errs, ledger: { schema_version: 1, rev: 0, updated_at: '', updated_by: '', settings: set, projects: out } };
}

/** 台帳の文字（書き込む形）。人が読み比べやすいよう2字下げ */
function olLedgerText_(lg) { return JSON.stringify(lg, null, 2) + '\n'; }

// ---------- 読む ----------

function olReadLedger_() {
  var r = olReadJson_(OL_LEDGER_PROP, OL_LEDGER_NAME);
  if (r.exists && !olIsInt_(r.data.rev, 0, 1e9)) throw new Error(OL_LEDGER_NAME + ' の rev が正しくありません');
  return r;
}

/** ledger_get（画面・書き手）：台帳そのものと rev */
function ledgerGet() {
  var r = olReadLedger_();
  if (!r.exists) return { exists: false, rev: 0, ledger: null };
  return { exists: true, rev: r.data.rev, ledger: r.data, fileUpdated: r.updated };
}

// ---------- 書く ----------

/** ロックの中で今の台帳を読み、work(今の台帳 or null) が返した台帳を rev+1 で書く */
function olWrite_(baseRev, writer, work) {
  if (!olIsInt_(baseRev, 0, 1e9)) return { ok: false, error: 'rev（もとにした版の番号）は0以上の整数で送ってください' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'ほかの書き込みが終わらないため、書いていません' };
  try {
    var cur = olReadLedger_();   // 壊れていれば投げる（上書きで消さない）
    var curRev = cur.exists ? cur.data.rev : 0;
    if (curRev !== baseRev) return { ok: false, conflict: true, rev: curRev, error: '台帳が先に更新されています（いまの rev ' + curRev + '）。読み直してからやり直してください' };
    var next = work(cur.exists ? cur.data : null);
    if (next.error) return { ok: false, error: next.error, details: next.details };
    var lg = next.ledger;
    lg.rev = curRev + 1;
    lg.updated_at = aitNowIso_();
    lg.updated_by = writer;
    var text = olLedgerText_(lg);
    if (text.length > OL_MAX_CHARS) return { ok: false, error: '台帳が大きすぎます（' + OL_MAX_CHARS + '文字まで）' };
    if (cur.exists) cur.file.setContent(text);
    else {
      var f = DriveApp.getFolderById(AI_FOLDER_ID).createFile(OL_LEDGER_NAME, text, 'application/json');
      PropertiesService.getScriptProperties().setProperty(OL_LEDGER_PROP, f.getId());
    }
    cacheDrop_(['ops_view']);
    return { ok: true, rev: lg.rev, updated_at: lg.updated_at };
  } finally { lock.releaseLock(); }
}

/** ledger_set（書き手 Muse／Claude だけ）。req: {rev: もとにした rev（新規は0）, ledger: 台帳全体} */
function ledgerSet(req, writer) {
  req = req || {};
  if (olWriters_().indexOf(writer) < 0) return { ok: false, error: '台帳の書き手ではありません' };
  var v = olValidate_(req.ledger);
  if (v.errors.length) return { ok: false, error: '台帳の項目が正しくないため、書いていません', details: v.errors };
  return olWrite_(req.rev, writer, function () { return { ledger: v.ledger }; });
}

/** ledger_review（画面の「確認した」ボタン・本人）：1行の reviewed_at を今日に、reviewed_by を「本人」に。ほかは変えない */
function ledgerReview(req) {
  req = req || {};
  var id = String(req.id || '');
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(id)) return { ok: false, error: 'id が正しくありません' };
  return olWrite_(req.rev, '本人', function (cur) {
    if (!cur) return { error: '台帳がまだありません' };
    var hit = (cur.projects || []).filter(function (p) { return p && p.id === id; })[0];
    if (!hit) return { error: '台帳に「' + id + '」がありません' };
    hit.reviewed_at = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
    hit.reviewed_by = '本人';
    var v = olValidate_(cur);   // 書く前にもう一度まるごと検査（壊れた台帳に足さない）
    if (v.errors.length) return { error: '台帳の中身に正しくない項目があるため、書いていません（書き手に直してもらってください）', details: v.errors };
    return { ledger: v.ledger };
  });
}

// ---------- 重ねて見る ----------

/** ops_view（画面）：台帳＋実績＋state を id でつないで返す。判定は画面で（ここでは色を決めない）。呼ばれた回数を日ごとに数える */
function getOpsView() {
  olCountView_();
  return cached_('ops_view', OL_VIEW_TTL_SEC, olBuildView_);
}

function olBuildView_() {
  var out = { now: aitNowIso_(), errors: {}, ledger: null, observed: null, items: [], not_in_ledger: [], diffs: [] };
  var lg = null, obs = null, state = null;
  try {
    var L = olReadLedger_();
    if (L.exists) lg = L.data; else out.errors.ledger = '台帳 ' + OL_LEDGER_NAME + ' がまだありません';
    if (lg) out.ledger = { rev: lg.rev, updated_at: String(lg.updated_at || ''), updated_by: String(lg.updated_by || ''), file_updated: L.updated };
  } catch (e) { out.errors.ledger = '台帳が読めません: ' + e.message; }
  try {
    var O = olReadJson_(OL_OBSERVED_PROP, OL_OBSERVED_NAME);
    if (O.exists) obs = O.data; else out.errors.observed = '実績 ' + OL_OBSERVED_NAME + ' がまだありません（統合管理が作るまで state の last_run だけで見ます）';
    if (obs) out.observed = { generated_at: String(obs.generated_at || ''), ledger_rev_seen: obs.ledger_rev_seen == null ? null : obs.ledger_rev_seen, file_updated: O.updated };
  } catch (e2) { out.errors.observed = '実績が読めません: ' + e2.message; }
  try { state = readState_(); } catch (e3) { out.errors.state = 'dashboard_state.json が読めません'; }

  var settings = {}, s = (lg && lg.settings) || {};
  Object.keys(OL_SETTINGS_DEFAULT).forEach(function (k) { settings[k] = s[k] == null ? OL_SETTINGS_DEFAULT[k] : s[k]; });
  out.settings = settings;

  var stateById = {};
  ((state && state.projects) || []).forEach(function (p) {
    if (p && typeof p.id === 'string') {
      stateById[p.id] = { name: String(p.name || ''), owner: String(p.owner || ''), status: String(p.status || ''), last_run: p.last_run ? String(p.last_run) : '', category: String(p.category || '') };
    }
  });
  out.state_updated_at = state ? String(state.updated_at || '') : '';
  var runs = (obs && obs.runs && typeof obs.runs === 'object') ? obs.runs : {};
  var inLedger = {};
  ((lg && lg.projects) || []).forEach(function (p) {
    if (!p || typeof p.id !== 'string') return;
    inLedger[p.id] = true;
    var stateKeys = (p.observe || []).filter(function (o) { return o && o.type === 'state_last_run'; }).map(function (o) { return o.key; });
    var st = stateById[stateKeys[0] || p.id] || null;
    out.items.push({ project: p, observed: Object.prototype.hasOwnProperty.call(runs, p.id) ? runs[p.id] : null, state: st, state_key: stateKeys[0] || '' });
  });
  if (lg) {
    Object.keys(runs).forEach(function (id) { if (!inLedger[id]) out.not_in_ledger.push({ id: id, from: '実績', last_run_at: String((runs[id] && runs[id].last_run_at) || '') }); });
    ((obs && obs.unknown_heartbeats) || []).forEach(function (n) { out.not_in_ledger.push({ id: String(n), from: '動いた記録', last_run_at: '' }); });
  }
  out.diffs = ((obs && obs.diffs) || []).filter(function (x) { return x && typeof x === 'object'; });
  return out;
}

// ---------- 動いた記録（hb_<id>.txt） ----------

/** AI管理/ops_hb/hb_<id>.txt を1行で上書きする（「ISO時刻 ok」か「ISO時刻 ng 理由」）。失敗しても呼び手の処理は止めない */
function opsHeartbeat_(id, ok, why) {
  try {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(String(id))) return false;
    var line = aitNowIso_() + (ok ? ' ok' : ' ng ' + String(why || '').replace(/[\r\n\t]+/g, ' ').slice(0, 120)) + '\n';
    var folder = olHbFolder_(), name = 'hb_' + id + '.txt';
    var it = folder.getFilesByName(name), file = null;
    while (it.hasNext()) { var x = it.next(); if (!x.isTrashed()) { file = x; break; } }
    if (file) file.setContent(line);
    else folder.createFile(name, line, 'text/plain');
    return true;
  } catch (e) {
    console.error('hb_' + id + ' を書けませんでした: ' + (e && e.message || e));
    return false;
  }
}

function olHbFolder_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty(OL_HB_PROP);
  if (id) return DriveApp.getFolderById(id);
  var parent = DriveApp.getFolderById(AI_FOLDER_ID), it = parent.getFoldersByName(OL_HB_FOLDER_NAME), hits = [];
  while (it.hasNext()) { var x = it.next(); if (!x.isTrashed()) hits.push(x); }
  if (hits.length > 1) throw new Error('AI管理 に ' + OL_HB_FOLDER_NAME + ' が' + hits.length + 'つあります（' + OL_HB_PROP + ' を設定してください）');
  var f = hits[0] || parent.createFolder(OL_HB_FOLDER_NAME);
  props.setProperty(OL_HB_PROP, f.getId());
  return f;
}

/** 前に書いてから min 分以上たっているときだけ hb_<id>.txt を「ISO時刻 ok」で上書きする（前に書いた時刻はスクリプトプロパティ OPS_HB_LAST_<ID>）。
 *  AI活用の収集（VM）の aitc_context から呼ぶ（API.js）。失敗しても呼び手の処理は止めない */
function opsHeartbeatEvery_(id, min) {
  try {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(String(id))) return false;
    var props = PropertiesService.getScriptProperties(), k = 'OPS_HB_LAST_' + String(id).toUpperCase();
    var last = Number(props.getProperty(k)) || 0, now = Date.now();
    if (last > now + 60000) last = 0;   // 先の時刻が入っていたら無いものとして扱う
    if (now - last < min * 60000) return false;
    if (!opsHeartbeat_(id, true)) return false;
    props.setProperty(k, String(now));
    return true;
  } catch (e) {
    console.error('hb_' + id + ' の間隔を確かめられませんでした: ' + (e && e.message || e));
    return false;
  }
}

// ---------- 台帳画面を開いた回数（ops_view） ----------
// スクリプトプロパティ OPS_VIEW_COUNTS に {"YYYY-MM-DD"(JST): 回数} の JSON。7日より古い日（今日から8日前より前）は数えるときに消す

var OL_VIEW_COUNT_PROP = 'OPS_VIEW_COUNTS';
var OL_VIEW_COUNT_DAYS = 7;

function olJstDay_(ms) { return Utilities.formatDate(new Date(ms), 'Asia/Tokyo', 'yyyy-MM-dd'); }

/** 今日（JST）から何日前か（日付どうしの差） */
function olDaysAgo_(today, d) { return Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(d + 'T00:00:00Z')) / 86400000); }

/** 正しい日付で、今日から OL_VIEW_COUNT_DAYS 日前までの日だけ残す */
function olCountKeep_(c, today) {
  var out = {};
  Object.keys(c || {}).forEach(function (d) {
    var n = Number(c[d]);
    if (!olIsDate_(d) || !(n > 0) || Math.floor(n) !== n) return;
    var ago = olDaysAgo_(today, d);
    if (ago >= 0 && ago <= OL_VIEW_COUNT_DAYS) out[d] = n;
  });
  return out;
}

function olCountRead_() {
  var raw = PropertiesService.getScriptProperties().getProperty(OL_VIEW_COUNT_PROP), c;
  try { c = JSON.parse(raw || '{}'); } catch (e) { c = {}; }
  return c && typeof c === 'object' && !Array.isArray(c) ? c : {};
}

/** ops_view が呼ばれたら今日（JST）の回数を1つ足す。ロックが取れないときは数えない（画面の表示は止めない） */
function olCountView_() {
  try {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(3000)) return false;
    try {
      var today = olJstDay_(Date.now()), c = olCountKeep_(olCountRead_(), today);
      c[today] = (c[today] || 0) + 1;
      PropertiesService.getScriptProperties().setProperty(OL_VIEW_COUNT_PROP, JSON.stringify(c));
      return true;
    } finally { lock.releaseLock(); }
  } catch (e) {
    console.error('ops_view の回数を数えられませんでした: ' + (e && e.message || e));
    return false;
  }
}

/** ops_view_counts（画面・読み取り）：今日から7日前までの日ごとの回数（無い日は0）。書かない */
function opsViewCounts() {
  var today = olJstDay_(Date.now()), c = olCountKeep_(olCountRead_(), today), days = [], total = 0;
  for (var i = OL_VIEW_COUNT_DAYS; i >= 0; i--) {
    var d = new Date(Date.parse(today + 'T00:00:00Z') - i * 86400000).toISOString().slice(0, 10);
    days.push({ date: d, count: c[d] || 0 });
    total += c[d] || 0;
  }
  return { today: today, days: days, total: total };
}

// ---------- 書き手の鍵（エディタで本人が実行） ----------

var OL_MUSE_KEY_PROP = 'LEDGER_KEY_MUSE';
var OL_MUSE_HANDOFF_NAME = 'ledger_key_muse_handoff.txt';

/** ファイルを自分（持ち主）だけが読める状態か。リンク共有なし・持ち主のほかに編集者・閲覧者がいない（フォルダから受け継いだ共有も含む） */
function olOnlyMe_(file) {
  if (file.getSharingAccess() !== DriveApp.Access.PRIVATE) return false;
  var owner = String(file.getOwner().getEmail() || '').toLowerCase(), others = 0;
  file.getEditors().concat(file.getViewers()).forEach(function (u) {
    if (String(u.getEmail() || '').toLowerCase() !== owner) others++;
  });
  return others === 0;
}

/**
 * エディタで1回だけ実行：Muse が ledger_set に使う鍵を作る。
 * ・Utilities で作ったランダムな値（64文字）をスクリプトプロパティ LEDGER_KEY_MUSE に入れ、同じ値を AI管理 直下の
 *   ledger_key_muse_handoff.txt（自分だけが読める）に1つ置く。ログには最後の4文字だけ出す
 * ・LEDGER_KEY_MUSE がもうある・受け渡しファイルがもうある・自分だけにできないときは何も変えずに止める
 * ・LEDGER_KEY_CLAUDE は作らない
 */
function setupLedgerKeyMuse() {
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) { console.log('止めました: ほかの書き込みが終わらないため、何も変えていません'); return 'busy'; }
  try {
    if (props.getProperty(OL_MUSE_KEY_PROP)) {
      console.log('止めました: ' + OL_MUSE_KEY_PROP + ' はもうあります（上書きしません。作り直すなら、先にプロパティを消してください）');
      return 'exists';
    }
    var folder = DriveApp.getFolderById(AI_FOLDER_ID), it = folder.getFilesByName(OL_MUSE_HANDOFF_NAME);
    while (it.hasNext()) {
      if (!it.next().isTrashed()) {
        console.log('止めました: AI管理 に ' + OL_MUSE_HANDOFF_NAME + ' がもうあります（古い受け渡しファイルを消してから実行してください）');
        return 'file_exists';
      }
    }
    var key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('鍵を作れませんでした');
    var file = folder.createFile(OL_MUSE_HANDOFF_NAME, key + '\n', 'text/plain');
    var only = false;
    try {
      file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
      only = olOnlyMe_(file);
    } catch (e) { only = false; }
    if (!only) {
      file.setTrashed(true);
      console.log('止めました: 受け渡しファイルを自分だけが読める状態にできませんでした（AI管理 が共有されているかもしれません）。ファイルはゴミ箱に入れ、鍵は入れていません');
      return 'not_private';
    }
    try { props.setProperty(OL_MUSE_KEY_PROP, key); }
    catch (e2) { file.setTrashed(true); throw e2; }
    console.log('OK: ' + OL_MUSE_KEY_PROP + ' を入れ、AI管理/' + OL_MUSE_HANDOFF_NAME + '（自分だけ）に置きました。鍵の最後の4文字 …' + key.slice(-4) +
      '。Muse に渡したら、受け渡しファイルは消してください');
    return 'ok';
  } finally { lock.releaseLock(); }
}

// ---------- エディタで確かめる（読むだけ） ----------

/** エディタで実行：台帳・実績・state を読んで、つないだ件数だけ出す（何も書かない） */
function testOpsViewRead() {
  REQ_FORCE_ = true;
  var v = olBuildView_();
  console.log('台帳 rev ' + (v.ledger ? v.ledger.rev : '-') + '・' + v.items.length + '件／実績 ' + (v.observed ? v.observed.generated_at : 'なし') +
    '／台帳にない ' + v.not_in_ledger.length + '件／食い違い ' + v.diffs.length + '件' + (Object.keys(v.errors).length ? '／' + JSON.stringify(v.errors) : ''));
}
