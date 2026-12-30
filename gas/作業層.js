// 作業層（複数AIへの指示・状態・承認・記憶共有）: 一括管理API に新規追加するファイル。
// ・スプレッドシート「作業層_台帳」（5シート: 単位 / 依頼 / 承認 / 記憶使用 / 出来事）
// ・Drive「AI管理/作業層/」配下に 進捗/<単位id>.md と 記憶/索引.md（＋項目本文 <記憶id>.md）
// ・書き込みはすべて LockService.getScriptLock() で直列化し、finally で必ず SpreadsheetApp.flush() 後にロック解放
// ・シート書き込みは1000行上限を自動拡張し、列書式を文字列（'@'）固定＋数式インジェクション（= 等）を無害化
// ・承認カードは台帳外（スクリプトプロパティ）の本人承認記録と照合し、シート直接改ざんによる無承認受領を遮断
// ・個人情報ポリシー: AI経路（wk_gate / wk_report / wk_memory 等）では生個人情報を一切扱わない（検知時は承認番号の有無にかかわらず全体停止）。
//   個人情報を含む実送信は本人が直接実行して wk_done で完了する。
// ・既存の機械層GAS（#064）・会議監視・集中ガード・掲示板・既存承認処理の中身は変更しない
// ・このファイルには鍵・個人情報・実Drive IDを一切書かない
// 依存する既存共通関数（無ければ内部フォールバックを使用）:
//   AI_FOLDER_ID, sha256Hex_, aitNowIso_, authCheck_, json_, empty_, getOpsView

var WK_SHEET_NAME = '作業層_台帳';
var WK_ROOT_FOLDER_NAME = '作業層';
var WK_PROGRESS_FOLDER_NAME = '進捗';
var WK_MEMORY_FOLDER_NAME = '記憶';
var WK_MEMORY_INDEX_NAME = '索引.md';

var WK_PROP_SHEET_ID = 'WORK_SHEET_ID';
var WK_PROP_ROOT_FOLDER_ID = 'WORK_ROOT_FOLDER_ID';
var WK_PROP_PROGRESS_FOLDER_ID = 'WORK_PROGRESS_FOLDER_ID';
var WK_PROP_MEMORY_FOLDER_ID = 'WORK_MEMORY_FOLDER_ID';
var WK_PROP_GLOBAL_STOP = 'WORK_GLOBAL_STOP';
var WK_PROP_OVERDUE_NOTIFIED = 'WORK_OVERDUE_NOTIFIED';
var WK_PROP_UNIT_FAILS = 'WORK_UNIT_FAILS';
var WK_PROP_GATE_META_PREFIX = 'WORK_GATE_META_';

var WK_LOCK_MS = 15000;
var WK_APPROVAL_TTL_MS = 24 * 3600 * 1000;
var WK_STALLED_MS = 24 * 3600 * 1000;
var WK_OVERDUE_ROUTE_MS = 30 * 60 * 1000;
var WK_MEMORY_ATTACH_MAX = 10;
var WK_HALF_LIFE_DAYS = 14;
var WK_OVERDUE_MAX_ENTRIES = 100;

var WK_FIELDS = ['窓口', '学習', '生活', '機械層', '経済', '開発'];
var WK_STATUSES = ['あなた待ち', '停止', '確認中', '作業中', '振り分け待ち', '完了'];
var WK_STATUS_ORDER = {
  'あなた待ち': 0,
  '停止': 1,
  '確認中': 2,
  '作業中': 3,
  '振り分け待ち': 4,
  '完了': 5
};
var WK_GATE_KINDS = ['deploy', 'delete', 'send', 'purchase'];
var WK_GATE_KIND_LABEL = {
  deploy: '本番反映',
  delete: '削除',
  send: '外部送信',
  purchase: '購入'
};

var WK_OWNER_ACTIONS = [
  'wk_home', 'wk_unit', 'wk_submit', 'wk_assign', 'wk_decide',
  'wk_done', 'wk_stop', 'wk_resume', 'wk_graph', 'wk_records'
];
var WK_AI_ACTIONS = [
  'wk_next', 'wk_report', 'wk_verify', 'wk_route',
  'wk_memory', 'wk_gate', 'wk_claim', 'wk_missing'
];

var WK_AI_PROP_ALIASES = {
  'ムニン': ['WORK_KEY_ムニン', 'WORK_KEY_MUNIN'],
  'フギン': ['WORK_KEY_フギン', 'WORK_KEY_HUGIN'],
  'Claude': ['WORK_KEY_CLAUDE', 'WORK_KEY_Claude'],
  'Claude Code': ['WORK_KEY_CLAUDE_CODE', 'WORK_KEY_Claude_Code'],
  'Gemini': ['WORK_KEY_GEMINI', 'WORK_KEY_Gemini'],
  'Antigravity': ['WORK_KEY_ANTIGRAVITY', 'WORK_KEY_Antigravity'],
  'Grok': ['WORK_KEY_GROK', 'WORK_KEY_Grok']
};

var WK_SHEET_SCHEMAS = {
  '単位': ['id', '分野', '名前', '担当', '状態', '停止理由'],
  '依頼': ['id', '単位id', '本文', '状態', '担当', '次の一手', '開始回数', '不合格連続数', '作成', '更新'],
  '承認': ['id', '依頼id', '種類', '対象', '何が変わるか', '監査結果', '戻し方', 'hash', '状態', '期限', '使用時刻'],
  '記憶使用': ['日付', 'AI', '記憶id', '依頼id'],
  '出来事': ['時刻', '単位id', '依頼id', '誰が', '何を']
};

// 確定正本 22単位（複数所属には必ずムニンを含む。論文調査は削除済み）
var WK_INITIAL_UNITS = [
  // 窓口 (6)
  { id: 'u_work_layer', field: '窓口', name: '作業層', assignees: ['Claude', 'Antigravity', 'フギン', 'ムニン'] },
  { id: 'u_ikkatsu', field: '窓口', name: '一括管理', assignees: ['Antigravity', 'フギン', 'ムニン'] },
  { id: 'u_board', field: '窓口', name: '掲示板', assignees: ['フギン', 'ムニン'] },
  { id: 'u_meeting', field: '窓口', name: '3者AI会議', assignees: ['Claude', 'Gemini', 'ムニン'] },
  { id: 'u_aitips', field: '窓口', name: 'AI活用カード', assignees: ['ムニン', 'Gemini', 'Grok'] },
  { id: 'u_daily', field: '窓口', name: '日次報告・進捗共有', assignees: ['ムニン', 'フギン'] },
  // 学習 (7)
  { id: 'u_lms', field: '学習', name: 'LMS同期・課題管理', assignees: ['フギン'] },
  { id: 'u_materials', field: '学習', name: '授業資料の自動保存', assignees: ['フギン'] },
  { id: 'u_report', field: '学習', name: 'レポート作成', assignees: ['Claude', 'Gemini', 'ムニン'] },
  { id: 'u_notes', field: '学習', name: 'オリジナルノート・テスト対策', assignees: ['Claude', 'Gemini', 'フギン', 'ムニン'] },
  { id: 'u_exam', field: '学習', name: '予想問題・ノートに吸収', assignees: ['Gemini', 'フギン', 'ムニン'] },
  { id: 'u_textbook', field: '学習', name: '教科書読み取り', assignees: ['フギン'] },
  { id: 'u_grad', field: '学習', name: '院試勉強', assignees: ['ムニン', 'Claude'] },
  // 生活 (3)
  { id: 'u_focus', field: '生活', name: '集中ガード', assignees: ['フギン', 'Claude Code', 'ムニン'] },
  { id: 'u_sweep', field: '生活', name: '懸賞', assignees: ['フギン', 'ムニン'] },
  { id: 'u_meal', field: '生活', name: '献立・買い物リスト', assignees: ['Gemini', 'フギン', 'ムニン'] },
  // 機械層 (2)
  { id: 'u_mech_gas', field: '機械層', name: '承認・収集GAS #064', assignees: ['フギン', 'Claude Code', 'Antigravity', 'ムニン'] },
  { id: 'u_monitor', field: '機械層', name: '自動復旧・監視', assignees: ['フギン', 'Antigravity', 'ムニン'] },
  // 経済 (2)
  { id: 'u_stock', field: '経済', name: '株価予測実験', assignees: ['ムニン', 'Antigravity'], optional_assignees: ['Claude'] },
  { id: 'u_shanfro', field: '経済', name: 'シャンフロYouTube動画', assignees: ['ムニン', 'Claude'] },
  // 開発 (2)
  { id: 'u_hakosuu', field: '開発', name: '数式キーボード「はこすう」', assignees: ['Antigravity', 'Claude Code', 'ムニン'] },
  { id: 'u_latency', field: '開発', name: '遅延計測ツール', assignees: ['Antigravity', 'Claude Code', 'ムニン'] }
];

// ---------- 共通ユーティリティ ----------

function wkProps_() {
  return PropertiesService.getScriptProperties();
}

function wkNowDate_() {
  return new Date();
}

function wkNowMs_() {
  return wkNowDate_().getTime();
}

function wkNowIso_() {
  if (typeof aitNowIso_ === 'function') return aitNowIso_();
  return Utilities.formatDate(wkNowDate_(), 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function wkTodayJst_() {
  return Utilities.formatDate(wkNowDate_(), 'Asia/Tokyo', 'yyyy-MM-dd');
}

function wkParseMs_(iso) {
  if (!iso) return NaN;
  var s = String(iso).trim().replace(' ', 'T');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += 'T00:00:00+09:00';
  else if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) s += '+09:00';
  return Date.parse(s);
}

function wkSha256_(s) {
  if (typeof sha256Hex_ === 'function') return sha256Hex_(String(s));
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8);
  var out = '';
  for (var i = 0; i < bytes.length; i++) {
    var v = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    out += ('0' + v.toString(16)).slice(-2);
  }
  return out;
}

function wkConstEq_(a, b) {
  a = String(a || '');
  b = String(b || '');
  if (!a || a.length !== b.length) return false;
  var ha = wkSha256_(a), hb = wkSha256_(b), diff = 0;
  for (var i = 0; i < ha.length; i++) diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return diff === 0;
}

function wkErr_(code, message) {
  var e = new Error(message);
  e.code = code;
  return e;
}

/** 書き込みはすべて LockService で直列化し、例外時も含め finally で必ず SpreadsheetApp.flush() 後にロック解放 */
function wkWithLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(WK_LOCK_MS)) {
    throw wkErr_('LOCK_BUSY', '他の書き込み処理が実行中です。少し待ってからやり直してください');
  }
  try {
    return fn();
  } finally {
    try {
      if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') {
        SpreadsheetApp.flush();
      }
    } catch (fe) {}
    try { lock.releaseLock(); } catch (le) {}
  }
}

/** 数式インジェクション対策（= / + / @ / 数式風の先頭 - を無害化）。文字列固定書式と併用する */
function wkSanitizeCell_(v) {
  var s = v == null ? '' : String(v);
  if (/^[\t\r\n ]*=/.test(s) || /^[\t\r\n ]*[+@]/.test(s) || /^[\t\r\n ]*-\s*[A-Za-z0-9_(]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function wkParseAssignees_(v) {
  if (Array.isArray(v)) {
    return v.map(function (x) { return String(x || '').trim(); }).filter(Boolean);
  }
  return String(v || '').split(/[,、・]/).map(function (x) { return x.trim(); }).filter(Boolean);
}

function wkFormatAssignees_(list) {
  return wkParseAssignees_(list).join(',');
}

function wkShortId_(prefix) {
  var u = Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
  var ts = Utilities.formatDate(wkNowDate_(), 'Asia/Tokyo', 'yyyyMMddHHmmss');
  return prefix + '-' + ts + '-' + u;
}

function wkReadJsonProp_(key, fallback) {
  var raw = wkProps_().getProperty(key);
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch (e) { return fallback; }
}

function wkWriteJsonProp_(key, obj) {
  wkProps_().setProperty(key, JSON.stringify(obj));
}

// ---------- 認証・権限チェック ----------

function wkKnownAiNames_() {
  var set = {};
  Object.keys(WK_AI_PROP_ALIASES).forEach(function (k) { set[k] = true; });
  WK_INITIAL_UNITS.forEach(function (u) {
    u.assignees.forEach(function (a) { set[a] = true; });
    (u.optional_assignees || []).forEach(function (a) { set[a] = true; });
  });
  return Object.keys(set);
}

function wkPropNamesForAi_(aiName) {
  var name = String(aiName || '').trim();
  if (!name) return [];
  if (WK_AI_PROP_ALIASES[name]) return WK_AI_PROP_ALIASES[name];
  var norm = name.replace(/\s+/g, '_');
  return ['WORK_KEY_' + norm, 'WORK_KEY_' + norm.toUpperCase()];
}

function wkCheckAiKey_(aiName, key) {
  key = String(key || '');
  if (key.length < 32) return '';
  var props = wkProps_();
  var candidates = aiName ? [String(aiName).trim()] : wkKnownAiNames_();
  if (aiName) {
    var lower = String(aiName).trim().toLowerCase();
    var known = wkKnownAiNames_();
    for (var k = 0; k < known.length; k++) {
      if (known[k].toLowerCase() === lower) { candidates = [known[k]]; break; }
    }
  }
  for (var i = 0; i < candidates.length; i++) {
    var name = candidates[i];
    var pnames = wkPropNamesForAi_(name);
    for (var j = 0; j < pnames.length; j++) {
      var want = props.getProperty(pnames[j]) || '';
      if (want.length >= 32 && wkConstEq_(key, want)) return name;
    }
  }
  return '';
}

function wkIsOwnerAction_(action) {
  return WK_OWNER_ACTIONS.indexOf(String(action || '')) >= 0;
}

function wkIsAiAction_(action) {
  return WK_AI_ACTIONS.indexOf(String(action || '')) >= 0;
}

function wkHandlePost_(body) {
  if (!body || typeof body !== 'object') return null;
  var action = String(body.action || '');
  var params = (body.params && typeof body.params === 'object') ? body.params : {};
  var aiKey = typeof body.wkey === 'string' ? body.wkey
    : (typeof body.ai_key === 'string' ? body.ai_key
      : (typeof body.work_key === 'string' ? body.work_key : ''));

  if (wkIsOwnerAction_(action) && aiKey) {
    return { ok: false, code: 'FORBIDDEN_AI_KEY', error: '本人専用操作はAIの鍵では実行できません' };
  }

  if (wkIsAiAction_(action)) {
    if (!aiKey) {
      return { ok: false, code: 'AI_KEY_REQUIRED', error: 'AI鍵が必要です' };
    }
    var ai = wkCheckAiKey_(params.ai || body.ai || '', aiKey);
    if (!ai) {
      return { ok: false, code: 'INVALID_AI_KEY', error: 'AI鍵が正しくありません' };
    }
    try {
      var data = wkDispatchAi_(action, params, ai);
      if (data && data.ok === false) return data;
      return { ok: true, data: data };
    } catch (e) {
      return { ok: false, code: (e && e.code) || 'ERROR', error: String(e && e.message || e) };
    }
  }

  return null;
}

function wkDispatchAi_(action, params, ai) {
  params = params || {};
  if (action === 'wk_next') return wkNext(params, ai);
  if (action === 'wk_report') return wkReport(params, ai);
  if (action === 'wk_verify') return wkVerify(params, ai);
  if (action === 'wk_route') return wkRoute(params, ai);
  if (action === 'wk_memory') return wkMemory(params, ai);
  if (action === 'wk_gate') return wkGate(params, ai);
  if (action === 'wk_claim') return wkClaim(params, ai);
  if (action === 'wk_missing') return wkMissing(params, ai);
  throw wkErr_('UNKNOWN_ACTION', '不明なAIアクションです: ' + action);
}

// ---------- Drive フォルダ・スプレッドシート管理 ----------

function wkAiRootFolder_() {
  if (typeof AI_FOLDER_ID !== 'undefined' && AI_FOLDER_ID) {
    return DriveApp.getFolderById(AI_FOLDER_ID);
  }
  var it = DriveApp.getFoldersByName('AI管理');
  if (it.hasNext()) return it.next();
  throw new Error('AI管理フォルダが見つかりません');
}

function wkGetOrCreateSubFolder_(parent, name, propKey) {
  var props = wkProps_();
  var saved = props.getProperty(propKey);
  if (saved) {
    try {
      var f = DriveApp.getFolderById(saved);
      if (f && (!f.isTrashed || !f.isTrashed())) return f;
    } catch (e) {}
  }
  var it = parent.getFoldersByName(name);
  var folder = it.hasNext() ? it.next() : parent.createFolder(name);
  props.setProperty(propKey, folder.getId());
  return folder;
}

function wkFolders_() {
  var aiRoot = wkAiRootFolder_();
  var workRoot = wkGetOrCreateSubFolder_(aiRoot, WK_ROOT_FOLDER_NAME, WK_PROP_ROOT_FOLDER_ID);
  var progress = wkGetOrCreateSubFolder_(workRoot, WK_PROGRESS_FOLDER_NAME, WK_PROP_PROGRESS_FOLDER_ID);
  var memory = wkGetOrCreateSubFolder_(workRoot, WK_MEMORY_FOLDER_NAME, WK_PROP_MEMORY_FOLDER_ID);
  return { aiRoot: aiRoot, root: workRoot, progress: progress, memory: memory };
}

function wkGetOrCreateSpreadsheet_() {
  var props = wkProps_();
  var saved = props.getProperty(WK_PROP_SHEET_ID);
  if (saved) {
    try {
      var ss = SpreadsheetApp.openById(saved);
      if (ss) return ss;
    } catch (e) {}
  }
  var folders = wkFolders_();
  var existing = folders.root.getFilesByName(WK_SHEET_NAME);
  if (existing.hasNext()) {
    var f = existing.next();
    props.setProperty(WK_PROP_SHEET_ID, f.getId());
    return SpreadsheetApp.openById(f.getId());
  }
  var created = SpreadsheetApp.create(WK_SHEET_NAME);
  try {
    var file = DriveApp.getFileById(created.getId());
    if (file && file.moveTo) file.moveTo(folders.root);
  } catch (e) {}
  props.setProperty(WK_PROP_SHEET_ID, created.getId());
  return created;
}

/** 1000行上限を超過しないよう必要行を事前に追加してから文字列固定で書き込む */
function wkEnsureRowCapacity_(sh, neededRow) {
  if (typeof sh.getMaxRows === 'function' && typeof sh.insertRowsAfter === 'function') {
    var maxRows = sh.getMaxRows();
    if (neededRow > maxRows) {
      sh.insertRowsAfter(maxRows, Math.max(100, neededRow - maxRows));
    }
  }
}

function wkAppendRow_(sh, arr) {
  var rowIndex = sh.getLastRow() + 1;
  wkEnsureRowCapacity_(sh, rowIndex);
  var clean = arr.map(wkSanitizeCell_);
  var rng = sh.getRange(rowIndex, 1, 1, clean.length);
  if (typeof rng.setNumberFormat === 'function') rng.setNumberFormat('@');
  rng.setValues([clean]);
  return rowIndex;
}

function wkEnsureSheets_(ss) {
  var names = Object.keys(WK_SHEET_SCHEMAS);
  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    var cols = WK_SHEET_SCHEMAS[name];
    var sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      wkAppendRow_(sh, cols);
    }
  }
  var all = ss.getSheets();
  if (all.length > names.length) {
    for (var j = 0; j < all.length; j++) {
      var sname = all[j].getName();
      if (names.indexOf(sname) < 0 && all[j].getLastRow() === 0) {
        try { ss.deleteSheet(all[j]); } catch (e) {}
      }
    }
  }
}

function wkValidateUnit_(u) {
  if (!u || !u.id || !u.name) throw wkErr_('INVALID_UNIT', '単位の id と 名前 は必須です');
  if (WK_FIELDS.indexOf(u.field) < 0) {
    throw wkErr_('INVALID_FIELD', '分野は ' + WK_FIELDS.join('・') + ' のいずれかにしてください: ' + u.field);
  }
  var assignees = wkParseAssignees_(u.assignees);
  if (!assignees.length) throw wkErr_('INVALID_ASSIGNEES', '担当AIを1名以上指定してください');
  if (assignees.length >= 2 && assignees.indexOf('ムニン') < 0) {
    throw wkErr_('MUNIN_REQUIRED', '複数所属の単位にはムニンを含める必要があります: ' + u.name);
  }
  return assignees;
}

function wkSeedUnitsIfEmpty_(ss) {
  var sh = ss.getSheetByName('単位');
  if (sh.getLastRow() > 1) return;
  for (var i = 0; i < WK_INITIAL_UNITS.length; i++) {
    var u = WK_INITIAL_UNITS[i];
    var assignees = wkValidateUnit_(u);
    wkAppendRow_(sh, [u.id, u.field, u.name, wkFormatAssignees_(assignees), '稼働', '']);
  }
}

function wkEnsureMemoryIndex_(folders) {
  var it = folders.memory.getFilesByName(WK_MEMORY_INDEX_NAME);
  if (it.hasNext()) return it.next();
  var header = '# 作業層 共有記憶 索引\n\n<!-- 1行索引: - [M001] (単位id/分野) 要約 | file:M001.md | updated:YYYY-MM-DD -->\n';
  return folders.memory.createFile(WK_MEMORY_INDEX_NAME, header, 'text/markdown');
}

function wkStorage_() {
  var ss = wkGetOrCreateSpreadsheet_();
  wkEnsureSheets_(ss);
  wkSeedUnitsIfEmpty_(ss);
  var folders = wkFolders_();
  wkEnsureMemoryIndex_(folders);
  return { ss: ss, folders: folders };
}

function wkInit() {
  return wkWithLock_(function () {
    var st = wkStorage_();
    var units = wkReadRows_(st.ss, '単位');
    for (var i = 0; i < units.length; i++) {
      wkWriteProgressFile_(st, units[i].id);
    }
    return {
      ok: true,
      sheet_id: st.ss.getId(),
      unit_count: units.length,
      progress_folder_id: st.folders.progress.getId(),
      memory_folder_id: st.folders.memory.getId()
    };
  });
}

function wkRegisterUnit(params) {
  return wkWithLock_(function () {
    var st = wkStorage_();
    var u = {
      id: String((params && params.id) || '').trim(),
      field: String((params && params.field) || '').trim(),
      name: String((params && params.name) || '').trim(),
      assignees: wkParseAssignees_(params && params.assignees)
    };
    var assignees = wkValidateUnit_(u);
    var existing = wkFindById_(st.ss, '単位', u.id);
    if (existing) throw wkErr_('DUPLICATE_UNIT', '既に同じ単位idが存在します: ' + u.id);
    wkAppendRow_(st.ss.getSheetByName('単位'), [u.id, u.field, u.name, wkFormatAssignees_(assignees), '稼働', '']);
    wkAppendEvent_(st.ss, u.id, '', '本人', '単位を登録: ' + u.name);
    wkWriteProgressFile_(st, u.id);
    return { ok: true, unit: wkFindById_(st.ss, '単位', u.id).row };
  });
}

// ---------- シート読み書きヘルパ ----------

function wkReadRows_(ss, sheetName) {
  var sh = ss.getSheetByName(sheetName);
  if (!sh) return [];
  var lastRow = sh.getLastRow();
  var cols = WK_SHEET_SCHEMAS[sheetName];
  if (lastRow <= 1) return [];
  var values = sh.getRange(2, 1, lastRow - 1, cols.length).getValues();
  var rows = [];
  for (var i = 0; i < values.length; i++) {
    var obj = {};
    for (var j = 0; j < cols.length; j++) {
      var val = values[i][j];
      if (val instanceof Date) {
        val = Utilities.formatDate(val, 'Asia/Tokyo', cols[j] === '日付' ? 'yyyy-MM-dd' : "yyyy-MM-dd'T'HH:mm:ssXXX");
      }
      obj[cols[j]] = val == null ? '' : String(val);
    }
    obj._row = i + 2;
    rows.push(obj);
  }
  return rows;
}

function wkFindById_(ss, sheetName, id) {
  var rows = wkReadRows_(ss, sheetName);
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].id === String(id)) return { row: rows[i], rowIndex: rows[i]._row };
  }
  return null;
}

function wkUpdateRow_(ss, sheetName, rowIndex, rowObj) {
  var sh = ss.getSheetByName(sheetName);
  var cols = WK_SHEET_SCHEMAS[sheetName];
  wkEnsureRowCapacity_(sh, rowIndex);
  var arr = [];
  for (var i = 0; i < cols.length; i++) {
    var v = rowObj[cols[i]];
    arr.push(wkSanitizeCell_(v));
  }
  var rng = sh.getRange(rowIndex, 1, 1, cols.length);
  if (typeof rng.setNumberFormat === 'function') rng.setNumberFormat('@');
  rng.setValues([arr]);
}

function wkAppendEvent_(ss, unitId, reqId, actor, what) {
  wkAppendRow_(ss.getSheetByName('出来事'), [wkNowIso_(), String(unitId || ''), String(reqId || ''), String(actor || ''), String(what || '')]);
}

// ---------- 全体停止・Discord通知・個人情報検知 ----------

function wkGetGlobalStop_() {
  var s = wkReadJsonProp_(WK_PROP_GLOBAL_STOP, null);
  if (!s || !s.active) return { active: false, reason: '', at: '', by: '' };
  return { active: true, reason: String(s.reason || ''), at: String(s.at || ''), by: String(s.by || '') };
}

function wkSetGlobalStop_(active, reason, by) {
  if (!active) {
    wkProps_().deleteProperty(WK_PROP_GLOBAL_STOP);
    return { active: false, reason: '', at: '', by: '' };
  }
  var obj = { active: true, reason: String(reason || '手動停止'), at: wkNowIso_(), by: String(by || '本人') };
  wkWriteJsonProp_(WK_PROP_GLOBAL_STOP, obj);
  return obj;
}

function wkNotifyDiscord_(line) {
  try {
    var url = wkProps_().getProperty('DISCORD_WEBHOOK_KADAI') || '';
    if (!url || !/^https:\/\//.test(url)) return false;
    var clean = String(line || '').replace(/[\r\n]+/g, ' ').slice(0, 180);
    if (wkDetectPii_(clean)) {
      clean = '【作業層・通知遮断】個人情報検知のため通知本文を伏せました（画面で確認してください）';
    }
    UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ content: clean }),
      muteHttpExceptions: true
    });
    return true;
  } catch (e) {
    return false;
  }
}

function wkNormalizeForPii_(text) {
  var s = String(text || '');
  s = s.replace(/[\uFF01-\uFF5E]/g, function (ch) {
    return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0);
  });
  s = s.replace(/\u3000/g, ' ');
  s = s.replace(/[‐‑‒–—―ー−]/g, '-');
  return s;
}

/**
 * 個人情報検知（見逃し防止・誤検知防止の両立）:
 * ・Co-Authored-By 除外は noreply@ を含むメール行のみ
 * ・電話番号はJP実桁数（10〜11桁）検証により「2026-01-05 120件」「log-2026-01-02-1030.txt」を誤検知せず、
 *   「090-2012-1201」「080-2005-0101」「０９０－１２３４－５６７８」「090 1234 5678」「+81-...」を確実検知
 * ・住所はひらがな市名・政令指定都市の市区連続（「横浜市中区」「さいたま市浦和区」「つくば市」）も検知しつつ、
 *   「株式市場は10-20%下落」「住所 の検査を追加」「東京都渋谷区の天気」を誤検知しない
 */
function wkDetectPii_(text) {
  var s = wkNormalizeForPii_(text);
  if (!s) return '';

  // 1. Co-Authored-By の noreply メール行のみ除外
  s = s.replace(/^\s*Co-Authored-By\s*:[^\r\n<]*<[^>\s]*noreply[^>\s]*@[^>\s]+>\s*$/gim, ' ');
  // 「連絡先: なし」「氏名: 未設定」等の明示なし表記を除外
  s = s.replace(/(?:氏名|本名|フルネーム|住所|電話番号|電話|連絡先|メールアドレス|メール|学籍番号)\s*:?\s*(?:なし|無し|未設定|不要|不明|該当なし|N\/A|none|-|—)(?=$|[\s、。,\n\/）\)])/gi, ' ');
  // REQ-/APR- 形式の作業層IDのみ除外
  s = s.replace(/\b(?:REQ|APR)-\d{14}-[A-Za-z0-9]+\b/g, ' ');

  // 2. メールアドレス（taro20010405@example.com 等を確実検知）
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(s)) return 'メールアドレス';

  // 3. 電話番号（+81 / ハイフン・空白区切り10〜11桁 / 連続10〜11桁）
  // 桁数不一致時は一致位置の1文字後ろから再探索し、「2026-01-05 090-1234-5678」等の日付直後の番号見逃しを防ぐ
  if (/\+81[\s-]?(?:\(0\))?[\s-]?\d{1,4}[\s-]?\d{1,4}[\s-]?\d{3,4}/.test(s)) return '電話番号(+81)';
  var sepPhoneRe = /(?:^|[^\d])(0\d{1,4}[\s-]\d{1,4}[\s-]\d{3,4})(?=$|[^\d])/g;
  var pm;
  while ((pm = sepPhoneRe.exec(s)) !== null) {
    var digits = pm[1].replace(/\D/g, '');
    if (digits.length === 10 || digits.length === 11) return '電話番号';
    sepPhoneRe.lastIndex = pm.index + 1;
  }
  if (/(?:^|[^\d])0(?:[789]0\d{8}|[1-9]\d{8,9})(?:$|[^\d])/.test(s)) return '電話番号';

  // 4. 郵便番号・住所
  if (/〒\s*\d{3}-?\d{4}/.test(s)) return '郵便番号・住所';
  // 都道府県あり住所（「東京都渋谷区の天気」は除外し町名＋番地/丁目まで含む具体住所を検知）
  if (/(?:東京都|北海道|(?:京都|大阪)府|[\u4e00-\u9fff]{2,3}県)[\u4e00-\u9fff\u3040-\u30ff]{1,10}(?:市(?:[\u4e00-\u9fff\u3040-\u30ff]{1,6}区)?|区|町|村)(?![のをはがにでと])[\u4e00-\u9fff\u3040-\u30ff]{0,11}(?![をはがにでと])[\u4e00-\u9fff\u3040-\u30ff](?:\d+丁目|\d+-\d+(?:-\d+)?(?![%％回種件個枚本人分秒日週月年名社台点円万億倍割])|\d+番地?)/.test(s)) {
    return '住所';
  }
  // 都道府県なし住所（ひらがな市名・政令指定都市の市区連続も検知。「処理の区切りを2-3回」「テストの市販薬は1-2種」「学習区分ごとに1-3件」「株式市場は10-20%下落」等は除外）
  if (/(?:^|[\s、。,:：（(「『はがにへのを])[\u4e00-\u9fff\u3040-\u30ff]{1,6}(?![のをはがにでと])[\u4e00-\u9fff\u3040-\u30ff](?:市(?:[\u4e00-\u9fff\u3040-\u30ff]{1,6}区)?|区|郡)(?![場民価値況内外立営長議役政販切分画間域別のをはがにでと])[\u4e00-\u9fff\u3040-\u30ff]{0,11}(?![をはがにでと])[\u4e00-\u9fff\u3040-\u30ff](?:\d+丁目|\d+-\d+(?:-\d+)?(?![%％回種件個枚本人分秒日週月年名社台点円万億倍割])|\d+番地?)/.test(s)) {
    return '住所';
  }
  if (/(?:^|[\s、。,:：（(「『はがにへのを])[\u4e00-\u9fff\u3040-\u30ff]{1,6}(?![のをはがにでと])[\u4e00-\u9fff\u3040-\u30ff](?:町|村)(?![民長役場議会のをはがにでと])[\u4e00-\u9fff\u3040-\u30ff0-9-]{0,10}(?![をはがにでと])[\u4e00-\u9fff\u3040-\u30ff0-9-]?(?:\d+丁目|\d+-\d+(?:-\d+)?(?![%％回種件個枚本人分秒日週月年名社台点円万億倍割])|\d+番地?)/.test(s)) {
    return '住所';
  }

  // 5. 学籍番号
  if (/学籍番号\s*:?\s*[A-Za-z0-9-]{4,}/.test(s)) return '学籍番号';

  // 6. 氏名・連絡先（コロンあり／コロンなし。「住所 の検査を追加」等の助詞・メタ語は誤検知除外）
  if (/(?:氏名|本名|フルネーム|住所|電話番号|連絡先|メールアドレス)\s*:\s*[^\s、。,\/）\)]+/.test(s)) return '氏名・連絡先';
  if (/(?:氏名|本名|フルネーム)\s+(?!(?:の|を|は|が|に|で|と|へ|から|まで|検査|確認|追加|削除|変更|更新|欄|項目))[\u4e00-\u9fff\u3040-\u30ffA-Za-z]{2,}/.test(s)) {
    return '氏名';
  }
  if (/(?:住所)\s+(?:〒|東京都|北海道|(?:京都|大阪)府|[\u4e00-\u9fff]{2,3}県|[\u4e00-\u9fff\u3040-\u30ff]{2,7}(?:市|区|郡|町|村)[^\s]*\d)/.test(s)) {
    return '住所';
  }
  if (/(?:電話番号|連絡先|メールアドレス)\s+(?!(?:の|を|は|が|に|で|と|へ|から|まで|検査|確認|追加|削除|変更|更新|欄|項目))[^\s、。,\/）\)]{3,}/.test(s)) {
    return '連絡先';
  }

  return '';
}

function wkSafeEventId_(val, fallback) {
  var s = String(val || '').trim();
  if (!s) return fallback || '';
  if (wkDetectPii_(s) || !/^[A-Za-z0-9_-]{1,48}$/.test(s)) return '[REDACTED]';
  return s;
}

/**
 * 全入口・全欄 PII 検査（AI経路では生個人情報を一切許可しない）。
 * 検知時は承認番号の有無にかかわらず即時全体停止を発動し、生文字列は一切保存・通知しない。
 */
function wkGuardPiiOrStop_(st, texts, ai, unitId, reqId) {
  var joined = (texts || []).map(function (x) {
    return typeof x === 'string' ? x : JSON.stringify(x == null ? '' : x);
  }).join('\n');
  var hit = wkDetectPii_(joined);
  if (!hit) return null;
  var safeUnit = wkSafeEventId_(unitId, 'ALL');
  if (safeUnit === '[REDACTED]') safeUnit = 'ALL';
  var safeReq = wkSafeEventId_(reqId, '');
  var gs = wkTriggerGlobalStop_(st, 'AI経路で個人情報（' + hit + '）を検知', ai, safeUnit, safeReq);
  return {
    ok: false,
    stopped: true,
    scope: 'global',
    code: 'PII_DETECTED',
    pii_type: hit,
    global_stop: gs,
    error: 'AI経路で個人情報（' + hit + '）を検知したため全体停止しました（個人情報を含む実送信は本人が直接実行し wk_done で完了してください）'
  };
}

function wkTriggerGlobalStop_(st, reason, by, unitId, reqId) {
  var safeUnit = wkSafeEventId_(unitId, 'ALL');
  if (safeUnit === '[REDACTED]') safeUnit = 'ALL';
  var safeReq = wkSafeEventId_(reqId, '');
  var gs = wkSetGlobalStop_(true, reason, by);
  wkAppendEvent_(st.ss, safeUnit, safeReq, by || 'システム', '全体停止: ' + reason);
  wkNotifyDiscord_('【作業層・全体停止】' + reason + '（再開は本人のみ）');
  wkRefreshProgressForGlobalChange_(st, safeUnit === 'ALL' ? '' : safeUnit);
  return gs;
}

function wkRefreshProgressForGlobalChange_(st, focusUnitId) {
  var touched = {};
  if (focusUnitId) touched[focusUnitId] = true;
  var reqs = wkReadRows_(st.ss, '依頼');
  for (var i = 0; i < reqs.length; i++) {
    if (reqs[i]['状態'] !== '完了' && reqs[i]['単位id']) touched[reqs[i]['単位id']] = true;
  }
  var ids = Object.keys(touched);
  if (!ids.length) ids = ['u_work_layer'];
  for (var j = 0; j < ids.length; j++) {
    try { wkWriteProgressFile_(st, ids[j]); } catch (e) {}
  }
}

// ---------- Drive 進捗ファイル更新 ----------

function wkFileUrl_(file) {
  if (!file) return '';
  if (typeof file.getUrl === 'function') {
    var u = file.getUrl();
    if (u) return u;
  }
  return 'https://drive.google.com/file/d/' + file.getId() + '/view';
}

function wkWaitingPartner_(req, unit, globalStop) {
  if (globalStop && globalStop.active) return '本人（全体停止中）';
  if (unit && unit['状態'] === '停止') return '本人（単位停止中）';
  if (!req) return 'なし';
  var s = req['状態'];
  if (s === 'あなた待ち' || s === '停止') return '本人';
  if (s === '確認中') return 'フギン';
  if (s === '振り分け待ち') return 'ムニン';
  if (s === '作業中') return req['担当'] || '担当AI';
  return 'なし';
}

function wkWriteProgressFile_(st, unitId) {
  var unitFound = wkFindById_(st.ss, '単位', unitId);
  if (!unitFound) return null;
  var u = unitFound.row;
  var gs = wkGetGlobalStop_();
  var reqs = wkReadRows_(st.ss, '依頼').filter(function (r) { return r['単位id'] === unitId; });
  reqs.sort(function (a, b) {
    var oa = WK_STATUS_ORDER[a['状態']] != null ? WK_STATUS_ORDER[a['状態']] : 9;
    var ob = WK_STATUS_ORDER[b['状態']] != null ? WK_STATUS_ORDER[b['状態']] : 9;
    if (oa !== ob) return oa - ob;
    return (wkParseMs_(b['更新']) || 0) - (wkParseMs_(a['更新']) || 0);
  });
  var topReq = reqs[0] || null;
  var events = wkReadRows_(st.ss, '出来事').filter(function (e) {
    return e['単位id'] === unitId || e['単位id'] === 'ALL';
  });
  var recent5 = events.slice(-5).reverse();

  var curStatus = gs.active ? ('全体停止（' + gs.reason + '）')
    : (u['状態'] === '停止' ? ('停止（' + (u['停止理由'] || '理由なし') + '）')
      : (topReq ? topReq['状態'] : '待機（稼働）'));
  var nextStep = gs.active ? '本人が原因確認後に全体再開'
    : (u['状態'] === '停止' ? '本人が原因確認後に再開'
      : (topReq ? (topReq['次の一手'] || '未設定') : '依頼待ち'));
  var waitingFor = wkWaitingPartner_(topReq, u, gs);
  var nowIso = wkNowIso_();

  var lines = [
    '# 進捗: ' + u['名前'] + ' (' + u.id + ')',
    '',
    '- 分野: ' + u['分野'],
    '- 担当: ' + u['担当'],
    '- 現在の状態: ' + curStatus,
    '- 次の一手: ' + nextStep,
    '- 待っている相手: ' + waitingFor,
    '- 更新時刻: ' + nowIso,
    '',
    '## 直近5件の出来事'
  ];
  if (!recent5.length) {
    lines.push('- （まだ出来事はありません）');
  } else {
    for (var i = 0; i < recent5.length; i++) {
      var ev = recent5[i];
      lines.push((i + 1) + '. [' + ev['時刻'] + '] ' + ev['誰が'] + ': ' + ev['何を'] + (ev['依頼id'] ? ' (' + ev['依頼id'] + ')' : ''));
    }
  }
  var content = lines.join('\n') + '\n';
  var fileName = unitId + '.md';
  var it = st.folders.progress.getFilesByName(fileName);
  var file;
  if (it.hasNext()) {
    file = it.next();
    file.setContent(content);
  } else {
    file = st.folders.progress.createFile(fileName, content, 'text/markdown');
  }
  return { file: file, url: wkFileUrl_(file), content: content };
}

function wkReadProgressFile_(st, unitId) {
  var it = st.folders.progress.getFilesByName(unitId + '.md');
  if (!it.hasNext()) return { url: '', content: '' };
  var f = it.next();
  return { url: wkFileUrl_(f), content: f.getBlob().getDataAsString() };
}

// ---------- 記憶索引読み書き ----------

function wkParseMemoryIndex_(text) {
  var lines = String(text || '').split(/\r?\n/);
  var entries = [];
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    var m = line.match(/^-\s*\[([^\]]+)\]\s*\(([^/)]+)\/([^)]+)\)\s*(.+?)\s*\|\s*file:([^\s|]+)\s*\|\s*updated:(\d{4}-\d{2}-\d{2})/);
    if (m) {
      entries.push({
        id: m[1].trim(),
        unit_id: m[2].trim(),
        field: m[3].trim(),
        summary: m[4].trim(),
        file: m[5].trim(),
        updated: m[6].trim(),
        line: line
      });
    }
  }
  return entries;
}

function wkListMemories_(st) {
  var idxFile = wkEnsureMemoryIndex_(st.folders);
  return wkParseMemoryIndex_(idxFile.getBlob().getDataAsString());
}

function wkRelatedMemories_(st, unitId, field, limit) {
  limit = limit || WK_MEMORY_ATTACH_MAX;
  var all = wkListMemories_(st);
  var exact = [];
  var sameField = [];
  for (var i = 0; i < all.length; i++) {
    var m = all[i];
    if (m.unit_id === unitId) exact.push(m);
    else if (field && m.field === field) sameField.push(m);
  }
  return exact.concat(sameField).slice(0, limit);
}

// ---------- 承認ハッシュ・台帳外承認証明・期限切れ判定 ----------

function wkGateHash_(approvalId, reqId, kind, expiresAt, target, whatChanges, auditResult, rollback, contentHash) {
  var payload = JSON.stringify({
    approval_id: String(approvalId || ''),
    request_id: String(reqId || ''),
    kind: String(kind || ''),
    expires_at: String(expiresAt || ''),
    target: wkSanitizeCell_(target),
    what_changes: wkSanitizeCell_(whatChanges),
    audit_result: wkSanitizeCell_(auditResult),
    rollback: wkSanitizeCell_(rollback),
    content_hash: String(contentHash || '')
  });
  return wkSha256_(payload);
}

function wkGateMetaKey_(approvalId) {
  return WK_PROP_GATE_META_PREFIX + String(approvalId);
}

function wkCleanupGateMeta_(approvalId) {
  try { wkProps_().deleteProperty(wkGateMetaKey_(approvalId)); } catch (e) {}
}

/**
 * content / payload / content_hash を解決する。
 * ・両方指定された場合は必ず一致確認し、不一致なら CONTENT_HASH_MISMATCH を投げる。
 * ・requireNonEmpty が true（deploy）の場合、空文字列 "" や未指定を拒否する。
 */
function wkResolveContentHash_(params, requireNonEmpty) {
  params = params || {};
  var hasContentProp = Object.prototype.hasOwnProperty.call(params, 'content') && params.content !== undefined && params.content !== null;
  var hasPayloadProp = Object.prototype.hasOwnProperty.call(params, 'payload') && params.payload !== undefined && params.payload !== null;
  if (hasContentProp && typeof params.content !== 'string') {
    throw wkErr_('INVALID_CONTENT_TYPE', 'content は文字列で指定してください');
  }
  if (hasPayloadProp && typeof params.payload !== 'string') {
    throw wkErr_('INVALID_CONTENT_TYPE', 'payload は文字列で指定してください');
  }
  var hasRaw = hasContentProp || hasPayloadProp;
  var rawStr = hasContentProp ? params.content : (hasPayloadProp ? params.payload : '');
  var hasHash = Object.prototype.hasOwnProperty.call(params, 'content_hash') &&
    params.content_hash !== undefined && params.content_hash !== null && String(params.content_hash).trim() !== '';
  if (hasHash && typeof params.content_hash !== 'string') {
    throw wkErr_('INVALID_CONTENT_HASH', 'content_hash は文字列で指定してください');
  }
  var hashStr = hasHash ? params.content_hash.trim().toLowerCase() : '';

  if (hasHash && !/^[0-9a-f]{64}$/.test(hashStr)) {
    throw wkErr_('INVALID_CONTENT_HASH', 'content_hash は64文字のSHA-256 hex文字列で指定してください');
  }
  if (requireNonEmpty) {
    if (!hasRaw && !hasHash) {
      throw wkErr_('CONTENT_REQUIRED', 'content（空不可）または content_hash（SHA-256）の指定が必須です');
    }
    if (hasRaw && rawStr === '') {
      throw wkErr_('CONTENT_REQUIRED', 'content は空文字にできません');
    }
  }
  if (hasRaw && hasHash) {
    var computed = wkSha256_(rawStr);
    if (!wkConstEq_(computed, hashStr)) {
      throw wkErr_('CONTENT_HASH_MISMATCH', 'content と content_hash が一致しません');
    }
    return { hash: computed, hasContent: rawStr !== '' };
  }
  if (hasHash) return { hash: hashStr, hasContent: true };
  if (hasRaw) return { hash: wkSha256_(rawStr), hasContent: rawStr !== '' };
  return { hash: wkSha256_(''), hasContent: false };
}

function wkVerifyGateIntegrity_(ss, gateRow, claimParams, requireOwnerProof) {
  var meta = wkReadJsonProp_(wkGateMetaKey_(gateRow.id), null);
  var storedContentHash = meta ? String(meta.content_hash || '') : '';
  if (!storedContentHash) {
    return { ok: false, code: 'HASH_MISMATCH', error: '承認メタ情報が欠損しているため無効です' };
  }
  var sheetHash = wkGateHash_(
    gateRow.id, gateRow['依頼id'], gateRow['種類'], gateRow['期限'],
    gateRow['対象'], gateRow['何が変わるか'], gateRow['監査結果'], gateRow['戻し方'],
    storedContentHash
  );
  if (!wkConstEq_(sheetHash, gateRow['hash'])) {
    return { ok: false, code: 'HASH_MISMATCH', error: '承認カードの項目（種類・期限・依頼id・対象・根拠等）が承認後に変更されたため無効です' };
  }
  if (requireOwnerProof) {
    if (!meta.approved_by_owner || !wkConstEq_(meta.approved_hash, gateRow['hash'])) {
      return { ok: false, code: 'UNVERIFIED_APPROVAL', error: '本人承認（wk_decide）のサーバー記録と一致しないため受領を拒否しました' };
    }
  }
  if (meta.req_body_hash && gateRow['依頼id']) {
    var reqF = wkFindById_(ss, '依頼', gateRow['依頼id']);
    if (!reqF || !wkConstEq_(wkSha256_(reqF.row['本文']), meta.req_body_hash)) {
      return { ok: false, code: 'CONTENT_CHANGED', error: '承認後に依頼本文が変更されたため無効です' };
    }
  }
  if (claimParams) {
    if (claimParams.hash && !wkConstEq_(claimParams.hash, gateRow['hash'])) {
      return { ok: false, code: 'HASH_MISMATCH', error: '指定されたhashが承認時と一致しません' };
    }
    var resolved;
    try {
      resolved = wkResolveContentHash_(claimParams, true);
    } catch (re) {
      return { ok: false, code: re.code || 'CONTENT_REQUIRED', error: re.message };
    }
    var claimHash = wkGateHash_(
      gateRow.id,
      ('request_id' in claimParams) ? claimParams.request_id : gateRow['依頼id'],
      ('kind' in claimParams) ? claimParams.kind : gateRow['種類'],
      ('expires_at' in claimParams) ? claimParams.expires_at : gateRow['期限'],
      ('target' in claimParams) ? claimParams.target : gateRow['対象'],
      ('what_changes' in claimParams) ? claimParams.what_changes : gateRow['何が変わるか'],
      ('audit_result' in claimParams) ? claimParams.audit_result : gateRow['監査結果'],
      ('rollback' in claimParams) ? claimParams.rollback : gateRow['戻し方'],
      resolved.hash
    );
    if (!wkConstEq_(claimHash, gateRow['hash'])) {
      return { ok: false, code: 'CONTENT_CHANGED', error: '承認後に中身が変更されたため無効です' };
    }
  }
  return { ok: true, meta: meta };
}

/** 依頼に有効な（未期限切れの待ち／未使用の承認済み）承認カードが存在するか判定 */
function wkHasActiveGate_(ss, reqId) {
  var gates = wkReadRows_(ss, '承認').filter(function (g) { return g['依頼id'] === String(reqId); });
  var nowMs = wkNowMs_();
  for (var i = 0; i < gates.length; i++) {
    var g = gates[i];
    var expMs = wkParseMs_(g['期限']);
    var isExp = !isNaN(expMs) && nowMs > expMs;
    if (g['状態'] === '待ち' && !isExp) return true;
    if (g['状態'] === '承認済み' && !g['使用時刻'] && !isExp) return true;
  }
  return false;
}

/** あなた待ち依頼に紐づく承認カードがすべて期限切れまたは無効（有効な待ち・承認済みが無い）か判定 */
function wkHasOnlyExpiredGate_(ss, reqId) {
  var gates = wkReadRows_(ss, '承認').filter(function (g) { return g['依頼id'] === String(reqId); });
  if (!gates.length) return false;
  var nowMs = wkNowMs_();
  var sawRecoverable = false;
  for (var i = 0; i < gates.length; i++) {
    var g = gates[i];
    var expMs = wkParseMs_(g['期限']);
    var isExp = !isNaN(expMs) && nowMs > expMs;
    if (g['状態'] === '待ち' && !isExp) return false;
    if (g['状態'] === '承認済み' && !g['使用時刻'] && !isExp) return false;
    if (g['状態'] === '期限切れ' || g['状態'] === '無効' || ((g['状態'] === '待ち' || g['状態'] === '承認済み') && isExp)) {
      sawRecoverable = true;
    }
  }
  return sawRecoverable;
}

function wkMarkExpiredGatesForReq_(ss, reqId) {
  var gates = wkReadRows_(ss, '承認');
  var nowMs = wkNowMs_();
  for (var i = 0; i < gates.length; i++) {
    var g = gates[i];
    if (g['依頼id'] !== String(reqId)) continue;
    var expMs = wkParseMs_(g['期限']);
    if ((g['状態'] === '待ち' || g['状態'] === '承認済み') && !isNaN(expMs) && nowMs > expMs) {
      g['状態'] = '期限切れ';
      wkUpdateRow_(ss, '承認', g._row, g);
      wkCleanupGateMeta_(g.id);
    }
  }
}

// ---------- 30分超の振り分け待ちチェック ----------

function wkCheckOverdueRouting_(ss) {
  var reqs = wkReadRows_(ss, '依頼');
  var notified = wkReadJsonProp_(WK_PROP_OVERDUE_NOTIFIED, {});
  var nowMs = wkNowMs_();
  var activeWaiting = {};
  var sent = [];
  for (var i = 0; i < reqs.length; i++) {
    var r = reqs[i];
    if (r['状態'] !== '振り分け待ち') continue;
    activeWaiting[r.id] = true;
    var refMs = wkParseMs_(r['更新'] || r['作成']);
    if (isNaN(refMs)) continue;
    if (nowMs - refMs > WK_OVERDUE_ROUTE_MS && !notified[r.id]) {
      wkNotifyDiscord_('【作業層・振り分け待ち30分超】' + r.id + '（単位: ' + r['単位id'] + '）の振り分けが30分以上止まっています');
      notified[r.id] = wkNowIso_();
      sent.push(r.id);
    }
  }
  var pruned = {};
  var keys = Object.keys(notified).filter(function (k) { return !!activeWaiting[k]; });
  if (keys.length > WK_OVERDUE_MAX_ENTRIES) keys = keys.slice(-WK_OVERDUE_MAX_ENTRIES);
  for (var j = 0; j < keys.length; j++) pruned[keys[j]] = notified[keys[j]];
  if (sent.length || keys.length !== Object.keys(notified).length) {
    wkWriteJsonProp_(WK_PROP_OVERDUE_NOTIFIED, pruned);
  }
  return sent;
}

// ---------- 記憶共有グラフの強さ計算 ----------

function wkDateDiffDays_(todayYmd, pastYmd) {
  var t = Date.parse(String(todayYmd) + 'T00:00:00+09:00');
  var p = Date.parse(String(pastYmd) + 'T00:00:00+09:00');
  if (isNaN(t) || isNaN(p)) return 0;
  return Math.max(0, Math.round((t - p) / 86400000));
}

function wkComputeMemoryStrength_(usageRows, todayYmd) {
  todayYmd = todayYmd || wkTodayJst_();
  var seen = {};
  var u = {};
  var memAis = {};
  var aiSet = {};
  for (var i = 0; i < usageRows.length; i++) {
    var row = usageRows[i];
    var day = String(row['日付'] || row.date || '').slice(0, 10);
    var ai = String(row['AI'] || row.ai || '').trim();
    var mem = String(row['記憶id'] || row.memory_id || '').trim();
    if (!day || !ai || !mem) continue;
    var dedupKey = ai + '\u0000' + mem + '\u0000' + day;
    if (seen[dedupKey]) continue;
    seen[dedupKey] = true;
    var days = wkDateDiffDays_(todayYmd, day);
    var w = Math.pow(0.5, days / WK_HALF_LIFE_DAYS);
    if (!u[ai]) u[ai] = {};
    u[ai][mem] = (u[ai][mem] || 0) + w;
    if (!memAis[mem]) memAis[mem] = {};
    memAis[mem][ai] = true;
    aiSet[ai] = true;
  }

  function pairStrength(a, b) {
    var ua = u[a] || {};
    var ub = u[b] || {};
    var mems = {};
    Object.keys(ua).forEach(function (m) { mems[m] = true; });
    Object.keys(ub).forEach(function (m) { mems[m] = true; });
    var keys = Object.keys(mems);
    if (!keys.length) return { measured: false, strength: null, label: '未計測' };
    var num = 0, den = 0;
    for (var j = 0; j < keys.length; j++) {
      var m = keys[j];
      var va = ua[m] || 0;
      var vb = ub[m] || 0;
      num += Math.min(va, vb);
      den += Math.max(va, vb);
    }
    if (den <= 0) return { measured: false, strength: null, label: '未計測' };
    var raw = num / den;
    return {
      measured: true,
      strength: Number(raw.toFixed(3)),
      raw: raw,
      label: raw.toFixed(3)
    };
  }

  return { u: u, memAis: memAis, ais: Object.keys(aiSet), pairStrength: pairStrength };
}

// ============================================================
// 本人用 API（10種：既存ログイン鍵のみ許可、AI鍵は拒否）
// ============================================================

function wkFormatGate_(g, nowMs) {
  nowMs = nowMs || wkNowMs_();
  var expMs = wkParseMs_(g['期限']);
  var isExpirable = g['状態'] === '待ち' || (g['状態'] === '承認済み' && !g['使用時刻']);
  var expired = g['状態'] === '期限切れ' || (isExpirable && !isNaN(expMs) && nowMs > expMs);
  var meta = wkReadJsonProp_(wkGateMetaKey_(g.id), null);
  var hasContent = meta ? (meta.has_content !== false) : true;
  return {
    id: g.id,
    request_id: g['依頼id'],
    kind: g['種類'],
    kind_label: WK_GATE_KIND_LABEL[g['種類']] || g['種類'],
    target: g['対象'],
    what_changes: g['何が変わるか'],
    audit_result: g['監査結果'],
    rollback: g['戻し方'],
    hash: g['hash'],
    status: g['状態'],
    expires_at: g['期限'],
    expired: expired,
    has_content: hasContent,
    used_at: g['使用時刻'] || ''
  };
}

function wkHome(params) {
  var st = wkStorage_();
  wkCheckOverdueRouting_(st.ss);
  var units = wkReadRows_(st.ss, '単位');
  var reqs = wkReadRows_(st.ss, '依頼');
  var gates = wkReadRows_(st.ss, '承認');
  var events = wkReadRows_(st.ss, '出来事');
  var gs = wkGetGlobalStop_();
  var nowMs = wkNowMs_();

  var unitMap = {};
  for (var i = 0; i < units.length; i++) unitMap[units[i].id] = units[i];

  var pendingGateByReq = {};
  var approvedGateByReq = {};
  var pendingGates = [];
  for (var g = 0; g < gates.length; g++) {
    var gt = gates[g];
    var expMs = wkParseMs_(gt['期限']);
    var expired = !isNaN(expMs) && nowMs > expMs;
    if (gt['状態'] === '待ち') {
      if (!pendingGateByReq[gt['依頼id']] || !expired) pendingGateByReq[gt['依頼id']] = gt;
      if (!expired) pendingGates.push(gt);
    } else if (gt['状態'] === '承認済み' && !expired && !gt['使用時刻']) {
      approvedGateByReq[gt['依頼id']] = gt;
    }
  }

  var lastEventByUnit = {};
  for (var e = 0; e < events.length; e++) lastEventByUnit[events[e]['単位id']] = events[e];

  var enrichedReqs = reqs.map(function (r) {
    var u = unitMap[r['単位id']] || {};
    var updMs = wkParseMs_(r['更新'] || r['作成']);
    var stalled = r['状態'] !== '完了' && !isNaN(updMs) && (nowMs - updMs >= WK_STALLED_MS);
    var pg = pendingGateByReq[r.id] || null;
    var ag = approvedGateByReq[r.id] || null;
    return {
      id: r.id,
      unit_id: r['単位id'],
      unit_name: u['名前'] || r['単位id'],
      field: u['分野'] || '',
      body: r['本文'],
      status: r['状態'],
      assignee: r['担当'],
      next_step: r['次の一手'],
      start_count: Number(r['開始回数']) || 0,
      fail_streak: Number(r['不合格連続数']) || 0,
      created_at: r['作成'],
      updated_at: r['更新'],
      stalled: stalled,
      waiting_for: wkWaitingPartner_(r, u, gs),
      pending_gate: pg ? wkFormatGate_(pg, nowMs) : null,
      approved_gate: ag ? wkFormatGate_(ag, nowMs) : null
    };
  });

  enrichedReqs.sort(function (a, b) {
    var oa = WK_STATUS_ORDER[a.status] != null ? WK_STATUS_ORDER[a.status] : 9;
    var ob = WK_STATUS_ORDER[b.status] != null ? WK_STATUS_ORDER[b.status] : 9;
    if (oa !== ob) return oa - ob;
    return (wkParseMs_(b.updated_at) || 0) - (wkParseMs_(a.updated_at) || 0);
  });

  var enrichedUnits = units.map(function (u) {
    var uReqs = enrichedReqs.filter(function (r) { return r.unit_id === u.id; });
    var activeReq = uReqs[0] || null;
    var lastEv = lastEventByUnit[u.id] || null;
    var latestLine = activeReq ? (activeReq.next_step || activeReq.body)
      : (lastEv ? (lastEv['誰が'] + ': ' + lastEv['何を']) : '待機中');
    var displayStatus = u['状態'] === '停止' ? '停止' : (activeReq ? activeReq.status : '稼働');
    return {
      id: u.id,
      field: u['分野'],
      name: u['名前'],
      assignees: wkParseAssignees_(u['担当']),
      status: u['状態'],
      display_status: displayStatus,
      stop_reason: u['停止理由'] || '',
      latest_line: latestLine,
      active_request_count: uReqs.filter(function (r) { return r.status !== '完了'; }).length
    };
  });

  return {
    checked_at: wkNowIso_(),
    global_stop: gs,
    pending_approvals_count: pendingGates.length,
    pending_gates: gates.filter(function (x) { return x['状態'] === '待ち'; }).map(function (x) { return wkFormatGate_(x, nowMs); }),
    approved_waiting_done: gates.filter(function (x) {
      return x['状態'] === '承認済み' && x['種類'] !== 'deploy' && !x['使用時刻'];
    }).map(function (x) { return wkFormatGate_(x, nowMs); }),
    requests: enrichedReqs,
    units: enrichedUnits,
    fields: WK_FIELDS
  };
}

function wkUnit(params) {
  params = params || {};
  var st = wkStorage_();
  var unitId = String(params.unit_id || '').trim();
  var reqId = String(params.request_id || '').trim();
  if (!unitId && reqId) {
    var rf = wkFindById_(st.ss, '依頼', reqId);
    if (rf) unitId = rf.row['単位id'];
  }
  if (!unitId) throw wkErr_('UNIT_REQUIRED', 'unit_id を指定してください');
  var uf = wkFindById_(st.ss, '単位', unitId);
  if (!uf) throw wkErr_('UNIT_NOT_FOUND', '単位が見つかりません: ' + unitId);
  var u = uf.row;
  var gs = wkGetGlobalStop_();
  var nowMs = wkNowMs_();

  var reqs = wkReadRows_(st.ss, '依頼').filter(function (r) { return r['単位id'] === unitId; });
  var gates = wkReadRows_(st.ss, '承認');
  var gateMap = {};
  gates.forEach(function (g) {
    if (!gateMap[g['依頼id']]) gateMap[g['依頼id']] = [];
    gateMap[g['依頼id']].push(wkFormatGate_(g, nowMs));
  });

  reqs.sort(function (a, b) {
    var oa = WK_STATUS_ORDER[a['状態']] != null ? WK_STATUS_ORDER[a['状態']] : 9;
    var ob = WK_STATUS_ORDER[b['状態']] != null ? WK_STATUS_ORDER[b['状態']] : 9;
    if (oa !== ob) return oa - ob;
    return (wkParseMs_(b['更新']) || 0) - (wkParseMs_(a['更新']) || 0);
  });

  var allEvents = wkReadRows_(st.ss, '出来事');
  var ownerConfirmByReq = {};
  for (var ei = 0; ei < allEvents.length; ei++) {
    var ev = allEvents[ei];
    var erid = ev['依頼id'];
    if (!erid) continue;
    var what = String(ev['何を'] || '');
    if (what.indexOf('検証合格') === 0) {
      ownerConfirmByReq[erid] = true;
    } else if (
      what.indexOf('承認カード発行') === 0 ||
      what.indexOf('承認カード再発行') === 0 ||
      what.indexOf('承認カード無効化') === 0 ||
      what.indexOf('承認カード期限切れ') === 0
    ) {
      ownerConfirmByReq[erid] = false;
    }
  }

  var events = allEvents.filter(function (e) {
    if (reqId) return e['依頼id'] === reqId || (e['単位id'] === unitId && !e['依頼id']) || e['単位id'] === 'ALL';
    return e['単位id'] === unitId || e['単位id'] === 'ALL';
  }).slice(-40);

  var memories = wkRelatedMemories_(st, unitId, u['分野'], WK_MEMORY_ATTACH_MAX);
  var prog = wkReadProgressFile_(st, unitId);

  return {
    global_stop: gs,
    unit: {
      id: u.id,
      field: u['分野'],
      name: u['名前'],
      assignees: wkParseAssignees_(u['担当']),
      status: u['状態'],
      stop_reason: u['停止理由'] || ''
    },
    requests: reqs.map(function (r) {
      var updMs = wkParseMs_(r['更新'] || r['作成']);
      return {
        id: r.id,
        unit_id: r['単位id'],
        body: r['本文'],
        status: r['状態'],
        assignee: r['担当'],
        next_step: r['次の一手'],
        start_count: Number(r['開始回数']) || 0,
        fail_streak: Number(r['不合格連続数']) || 0,
        created_at: r['作成'],
        updated_at: r['更新'],
        stalled: r['状態'] !== '完了' && !isNaN(updMs) && (nowMs - updMs >= WK_STALLED_MS),
        waiting_for: wkWaitingPartner_(r, u, gs),
        owner_confirm_waiting: r['状態'] === 'あなた待ち' && ownerConfirmByReq[r.id] === true,
        gates: gateMap[r.id] || []
      };
    }),
    events: events.map(function (e) {
      return { at: e['時刻'], unit_id: e['単位id'], request_id: e['依頼id'], actor: e['誰が'], what: e['何を'] };
    }),
    memories: memories,
    progress_url: prog.url,
    progress_md: prog.content
  };
}

function wkSubmit(params) {
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var unitId = String(params.unit_id || '').trim();
    var body = String(params.body || '').trim();
    if (!unitId) throw wkErr_('UNIT_REQUIRED', '単位を選んでください');
    if (!body) throw wkErr_('BODY_REQUIRED', '依頼内容を入力してください');
    var uf = wkFindById_(st.ss, '単位', unitId);
    if (!uf) throw wkErr_('UNIT_NOT_FOUND', '単位が見つかりません: ' + unitId);
    var u = uf.row;
    var assignees = wkParseAssignees_(u['担当']);
    if (!assignees.length) throw wkErr_('INVALID_ASSIGNEES', '単位の担当AIが未設定です');
    if (assignees.length >= 2 && assignees.indexOf('ムニン') < 0) {
      throw wkErr_('MUNIN_REQUIRED', 'ムニン不在の複数所属単位には登録できません');
    }

    var isSolo = assignees.length === 1;
    var status = isSolo ? '作業中' : '振り分け待ち';
    var assignee = isSolo ? assignees[0] : 'ムニン';
    var nextStep = String(params.next_step || '').trim() ||
      (isSolo ? (assignee + 'が作業を開始') : 'ムニンが担当AIを振り分け');
    var nowIso = wkNowIso_();
    var reqId = wkShortId_('REQ');

    wkAppendRow_(st.ss.getSheetByName('依頼'), [
      reqId, unitId, body, status, assignee, nextStep, 0, 0, nowIso, nowIso
    ]);
    wkAppendEvent_(st.ss, unitId, reqId, '本人',
      '依頼登録（' + (isSolo ? 'ソロ→' + assignee : '複数→ムニン振り分け待ち') + '）: ' + body.slice(0, 80));
    var prog = wkWriteProgressFile_(st, unitId);

    return {
      ok: true,
      request: {
        id: reqId,
        unit_id: unitId,
        body: wkSanitizeCell_(body),
        status: status,
        assignee: assignee,
        next_step: wkSanitizeCell_(nextStep),
        start_count: 0,
        fail_streak: 0,
        created_at: nowIso,
        updated_at: nowIso
      },
      progress_url: prog ? prog.url : ''
    };
  });
}

function wkAssign(params) {
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var reqId = String(params.request_id || '').trim();
    var assignee = String(params.assignee || '').trim();
    var reopenFlag = params.reopen_expired === true || params.reopen === true;
    if (!reqId) throw wkErr_('INVALID_PARAMS', 'request_id が必要です');
    var rf = wkFindById_(st.ss, '依頼', reqId);
    if (!rf) throw wkErr_('REQUEST_NOT_FOUND', '依頼が見つかりません');
    var r = rf.row;

    var uf = wkFindById_(st.ss, '単位', r['単位id']);
    var allowed = uf ? wkParseAssignees_(uf.row['担当']) : [];
    var isSolo = allowed.length === 1;

    // 期限切れ・無効カードまたは本人確認待ち（有効な承認カードなし）のあなた待ち依頼を再作業／振り分け待ちへ復帰可能にする
    var ownerWaitReopen = false;
    var hadRecoverableGate = false;
    if (r['状態'] === 'あなた待ち') {
      if (wkHasActiveGate_(st.ss, reqId)) {
        throw wkErr_('INVALID_STATE', '有効な承認待ち／未実行カードがあるため振り分けできません');
      }
      hadRecoverableGate = wkHasOnlyExpiredGate_(st.ss, reqId);
      wkMarkExpiredGatesForReq_(st.ss, reqId);
      ownerWaitReopen = true;
    } else if (r['状態'] === '完了') {
      throw wkErr_('INVALID_STATE', '完了済みの依頼は振り分けできません');
    }

    if (reopenFlag && !assignee) {
      r['状態'] = isSolo ? '作業中' : '振り分け待ち';
      r['担当'] = isSolo ? allowed[0] : 'ムニン';
      r['開始回数'] = '0';
      var reasonLabel = hadRecoverableGate ? '期限切れ・無効カード' : '本人確認待ち';
      r['次の一手'] = String(params.next_step || '').trim() ||
        (isSolo ? (allowed[0] + 'が' + reasonLabel + 'から再作業・再発行') : ('ムニンが' + reasonLabel + 'の依頼を再振り分け'));
      r['更新'] = wkNowIso_();
      wkUpdateRow_(st.ss, '依頼', rf.rowIndex, r);
      wkAppendEvent_(st.ss, r['単位id'], reqId, '本人', reasonLabel + 'から復帰: ' + r['状態'] + '（' + r['担当'] + '）');
      var progRe = wkWriteProgressFile_(st, r['単位id']);
      return { ok: true, request_id: reqId, status: r['状態'], assignee: r['担当'], reopened: true, progress_url: progRe ? progRe.url : '' };
    }

    if (!assignee) throw wkErr_('INVALID_PARAMS', 'assignee が必要です');
    var allowedCheck = allowed.slice();
    if (r['単位id'] === 'u_stock' && allowedCheck.indexOf('Claude') < 0) allowedCheck.push('Claude');
    if (allowedCheck.length && allowedCheck.indexOf(assignee) < 0) {
      throw wkErr_('INVALID_ASSIGNEE', assignee + ' はこの単位の担当ではありません');
    }

    r['状態'] = (ownerWaitReopen && !isSolo && assignee === 'ムニン') ? '振り分け待ち' : '作業中';
    r['担当'] = assignee;
    r['開始回数'] = '0';
    var reassignLabel = hadRecoverableGate ? '期限切れ・無効カード再振り分け' : (ownerWaitReopen ? '本人確認待ちから再振り分け' : '代わり振り分け');
    r['次の一手'] = String(params.next_step || '').trim() ||
      (ownerWaitReopen ? (assignee + 'へ' + reassignLabel) : (assignee + 'が作業を開始（本人代わり振り分け）'));
    r['更新'] = wkNowIso_();
    wkUpdateRow_(st.ss, '依頼', rf.rowIndex, r);
    wkAppendEvent_(st.ss, r['単位id'], reqId, '本人', reassignLabel + ': ' + assignee);
    var prog = wkWriteProgressFile_(st, r['単位id']);
    return { ok: true, request_id: reqId, status: r['状態'], assignee: assignee, reopened: ownerWaitReopen, progress_url: prog ? prog.url : '' };
  });
}

function wkDecide(params) {
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var approvalId = String(params.approval_id || '').trim();
    var decision = String(params.decision || '').trim();
    var hash = String(params.hash || '').trim();
    var comment = String(params.comment || '').trim();
    if (!approvalId) throw wkErr_('APPROVAL_REQUIRED', 'approval_id が必要です');
    if (['approve', 'revise', 'reject'].indexOf(decision) < 0) {
      throw wkErr_('INVALID_DECISION', 'decision は approve / revise / reject のいずれかです');
    }
    var gf = wkFindById_(st.ss, '承認', approvalId);
    if (!gf) throw wkErr_('APPROVAL_NOT_FOUND', '承認カードが見つかりません');
    var g = gf.row;
    if (g['状態'] !== '待ち') {
      throw wkErr_('ALREADY_DECIDED', 'この承認カードは既に処理済みです（状態: ' + g['状態'] + '）');
    }
    var rfPre = g['依頼id'] ? wkFindById_(st.ss, '依頼', g['依頼id']) : null;
    var unitIdPre = rfPre ? rfPre.row['単位id'] : '';
    var expMs = wkParseMs_(g['期限']);
    if (!isNaN(expMs) && wkNowMs_() > expMs) {
      g['状態'] = '期限切れ';
      wkUpdateRow_(st.ss, '承認', gf.rowIndex, g);
      wkCleanupGateMeta_(approvalId);
      wkAppendEvent_(st.ss, unitIdPre, g['依頼id'], '本人', '承認カード期限切れ: ' + approvalId);
      if (unitIdPre) wkWriteProgressFile_(st, unitIdPre);
      throw wkErr_('EXPIRED', '承認カードの有効期限（24時間）が切れています');
    }
    if (!hash || !wkConstEq_(hash, g['hash'])) {
      throw wkErr_('HASH_MISMATCH', '画面表示時のhashと一致しないため拒否しました（内容が変更された可能性があります）');
    }
    var integ = wkVerifyGateIntegrity_(st.ss, g, null, false);
    if (!integ.ok) {
      g['状態'] = '無効';
      wkUpdateRow_(st.ss, '承認', gf.rowIndex, g);
      wkCleanupGateMeta_(approvalId);
      wkAppendEvent_(st.ss, unitIdPre, g['依頼id'], '本人', '承認カード無効化（' + integ.code + '）: ' + approvalId);
      if (unitIdPre) wkWriteProgressFile_(st, unitIdPre);
      throw wkErr_(integ.code, integ.error);
    }

    var rf = rfPre || wkFindById_(st.ss, '依頼', g['依頼id']);
    var nowIso = wkNowIso_();
    var unitId = rf ? rf.row['単位id'] : '';

    if (decision === 'approve') {
      g['状態'] = '承認済み';
      wkUpdateRow_(st.ss, '承認', gf.rowIndex, g);
      // 台帳外（スクリプトプロパティ）に本人承認証明を保存（シート直接改ざんによるバイパスを遮断）
      var meta = integ.meta || wkReadJsonProp_(wkGateMetaKey_(approvalId), {});
      meta.approved_by_owner = true;
      meta.approved_at = nowIso;
      meta.approved_hash = g['hash'];
      wkWriteJsonProp_(wkGateMetaKey_(approvalId), meta);

      if (rf) {
        if (g['種類'] === 'deploy') {
          rf.row['状態'] = '作業中';
          rf.row['担当'] = 'フギン';
          rf.row['開始回数'] = '0';
          rf.row['次の一手'] = 'フギンが承認済みdeployを受領・反映';
        } else {
          rf.row['状態'] = 'あなた待ち';
          rf.row['担当'] = '本人';
          rf.row['次の一手'] = '承認済み（' + (WK_GATE_KIND_LABEL[g['種類']] || g['種類']) + '）を本人が実行して「済み」を押す';
        }
        rf.row['更新'] = nowIso;
        wkUpdateRow_(st.ss, '依頼', rf.rowIndex, rf.row);
      }
      wkAppendEvent_(st.ss, unitId, g['依頼id'], '本人', '承認: ' + approvalId + ' (' + g['種類'] + ')');
    } else if (decision === 'revise') {
      g['状態'] = '修正依頼';
      wkUpdateRow_(st.ss, '承認', gf.rowIndex, g);
      wkCleanupGateMeta_(approvalId);
      if (rf) {
        var uf = wkFindById_(st.ss, '単位', unitId);
        var assignees = uf ? wkParseAssignees_(uf.row['担当']) : [];
        rf.row['状態'] = assignees.length > 1 ? '振り分け待ち' : '作業中';
        rf.row['担当'] = assignees.length > 1 ? 'ムニン' : (assignees[0] || rf.row['担当']);
        rf.row['開始回数'] = '0';
        rf.row['次の一手'] = '修正依頼: ' + (comment || '内容を見直し');
        rf.row['更新'] = nowIso;
        wkUpdateRow_(st.ss, '依頼', rf.rowIndex, rf.row);
      }
      wkAppendEvent_(st.ss, unitId, g['依頼id'], '本人', '修正依頼: ' + approvalId + (comment ? ' / ' + comment : ''));
    } else {
      g['状態'] = '却下';
      wkUpdateRow_(st.ss, '承認', gf.rowIndex, g);
      wkCleanupGateMeta_(approvalId);
      if (rf) {
        rf.row['状態'] = '完了';
        rf.row['担当'] = '';
        rf.row['次の一手'] = '却下済み' + (comment ? '（' + comment + '）' : '');
        rf.row['更新'] = nowIso;
        wkUpdateRow_(st.ss, '依頼', rf.rowIndex, rf.row);
      }
      wkAppendEvent_(st.ss, unitId, g['依頼id'], '本人', '却下: ' + approvalId + (comment ? ' / ' + comment : ''));
    }

    var prog = unitId ? wkWriteProgressFile_(st, unitId) : null;
    return {
      ok: true,
      approval_id: approvalId,
      decision: decision,
      status: g['状態'],
      progress_url: prog ? prog.url : ''
    };
  });
}

function wkDone(params) {
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var approvalId = String(params.approval_id || '').trim();
    var reqId = String(params.request_id || '').trim();
    var nowIso = wkNowIso_();

    if (approvalId) {
      var gf = wkFindById_(st.ss, '承認', approvalId);
      if (!gf) throw wkErr_('APPROVAL_NOT_FOUND', '承認カードが見つかりません');
      if (gf.row['状態'] !== '承認済み' || gf.row['使用時刻']) {
        throw wkErr_('INVALID_STATE', '承認済みかつ未使用のカードのみ完了にできます');
      }
      gf.row['状態'] = '使用済み';
      gf.row['使用時刻'] = nowIso;
      wkUpdateRow_(st.ss, '承認', gf.rowIndex, gf.row);
      wkCleanupGateMeta_(approvalId);
      if (!reqId) reqId = gf.row['依頼id'];
    }
    if (!reqId) throw wkErr_('REQUEST_REQUIRED', 'request_id または approval_id が必要です');
    var rf = wkFindById_(st.ss, '依頼', reqId);
    if (!rf) throw wkErr_('REQUEST_NOT_FOUND', '依頼が見つかりません');
    if (rf.row['状態'] === '完了') {
      throw wkErr_('INVALID_STATE', 'この依頼は既に完了しています');
    }
    rf.row['状態'] = '完了';
    rf.row['担当'] = '';
    rf.row['次の一手'] = '完了（本人実行済み）';
    rf.row['更新'] = nowIso;
    wkUpdateRow_(st.ss, '依頼', rf.rowIndex, rf.row);
    wkAppendEvent_(st.ss, rf.row['単位id'], reqId, '本人', '実行済みとして完了' + (approvalId ? ' (' + approvalId + ')' : ''));
    var prog = wkWriteProgressFile_(st, rf.row['単位id']);
    return { ok: true, request_id: reqId, approval_id: approvalId, status: '完了', progress_url: prog ? prog.url : '' };
  });
}

function wkStop(params) {
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var reason = String(params.reason || '本人による手動停止').trim();
    var isGlobal = params.all === true || params.scope === 'global' || !params.unit_id;
    if (isGlobal) {
      var gs = wkTriggerGlobalStop_(st, reason, '本人', '', '');
      return { ok: true, scope: 'global', global_stop: gs };
    }
    var unitId = String(params.unit_id).trim();
    var uf = wkFindById_(st.ss, '単位', unitId);
    if (!uf) throw wkErr_('UNIT_NOT_FOUND', '単位が見つかりません: ' + unitId);
    uf.row['状態'] = '停止';
    uf.row['停止理由'] = reason;
    wkUpdateRow_(st.ss, '単位', uf.rowIndex, uf.row);
    var nowIso = wkNowIso_();
    var reqs = wkReadRows_(st.ss, '依頼');
    for (var i = 0; i < reqs.length; i++) {
      if (reqs[i]['単位id'] === unitId && reqs[i]['状態'] !== '完了' && reqs[i]['状態'] !== '停止') {
        reqs[i]['状態'] = '停止';
        reqs[i]['担当'] = '本人';
        reqs[i]['次の一手'] = '停止中（' + reason + '）・本人が再開';
        reqs[i]['更新'] = nowIso;
        wkUpdateRow_(st.ss, '依頼', reqs[i]._row, reqs[i]);
      }
    }
    wkAppendEvent_(st.ss, unitId, '', '本人', '単位停止: ' + reason);
    wkNotifyDiscord_('【作業層・単位停止】' + uf.row['名前'] + '（理由: ' + reason + '）');
    var prog = wkWriteProgressFile_(st, unitId);
    return { ok: true, scope: 'unit', unit_id: unitId, status: '停止', reason: reason, progress_url: prog ? prog.url : '' };
  });
}

function wkResume(params) {
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var isGlobal = params.all === true || params.scope === 'global' || !params.unit_id;
    var nowIso = wkNowIso_();
    if (isGlobal) {
      var gs = wkSetGlobalStop_(false, '', '本人');
      var allReqs = wkReadRows_(st.ss, '依頼');
      for (var k = 0; k < allReqs.length; k++) {
        if (allReqs[k]['状態'] === '作業中' && Number(allReqs[k]['開始回数']) > 0) {
          allReqs[k]['開始回数'] = '0';
          allReqs[k]['更新'] = nowIso;
          wkUpdateRow_(st.ss, '依頼', allReqs[k]._row, allReqs[k]);
        }
      }
      wkAppendEvent_(st.ss, 'ALL', '', '本人', '全体停止を再開');
      wkRefreshProgressForGlobalChange_(st, '');
      return { ok: true, scope: 'global', global_stop: gs };
    }
    var unitId = String(params.unit_id).trim();
    var uf = wkFindById_(st.ss, '単位', unitId);
    if (!uf) throw wkErr_('UNIT_NOT_FOUND', '単位が見つかりません: ' + unitId);
    uf.row['状態'] = '稼働';
    uf.row['停止理由'] = '';
    wkUpdateRow_(st.ss, '単位', uf.rowIndex, uf.row);

    var fails = wkReadJsonProp_(WK_PROP_UNIT_FAILS, {});
    delete fails[unitId];
    wkWriteJsonProp_(WK_PROP_UNIT_FAILS, fails);

    var assignees = wkParseAssignees_(uf.row['担当']);
    var isSolo = assignees.length === 1;
    var reqs = wkReadRows_(st.ss, '依頼');
    for (var i = 0; i < reqs.length; i++) {
      if (reqs[i]['単位id'] !== unitId) continue;
      if (reqs[i]['状態'] === '停止') {
        reqs[i]['状態'] = isSolo ? '作業中' : '振り分け待ち';
        reqs[i]['担当'] = isSolo ? assignees[0] : 'ムニン';
        reqs[i]['開始回数'] = '0';
        reqs[i]['不合格連続数'] = '0';
        reqs[i]['次の一手'] = '再開済み（' + reqs[i]['担当'] + 'へ受け渡し）';
        reqs[i]['更新'] = nowIso;
        wkUpdateRow_(st.ss, '依頼', reqs[i]._row, reqs[i]);
      } else if (reqs[i]['状態'] === '作業中') {
        // 停止状態だけでなく「作業中」のまま残った依頼も開始回数・不合格連続数をリセット
        reqs[i]['開始回数'] = '0';
        reqs[i]['不合格連続数'] = '0';
        reqs[i]['更新'] = nowIso;
        wkUpdateRow_(st.ss, '依頼', reqs[i]._row, reqs[i]);
      }
    }
    wkAppendEvent_(st.ss, unitId, '', '本人', '単位を再開');
    var prog = wkWriteProgressFile_(st, unitId);
    return { ok: true, scope: 'unit', unit_id: unitId, status: '稼働', progress_url: prog ? prog.url : '' };
  });
}

function wkGraph(params) {
  params = params || {};
  var st = wkStorage_();
  var units = wkReadRows_(st.ss, '単位');
  var usage = wkReadRows_(st.ss, '記憶使用');
  var memories = wkListMemories_(st);
  var todayYmd = String(params.today || '') || wkTodayJst_();

  var calc = wkComputeMemoryStrength_(usage, todayYmd);

  var aiMap = {};
  for (var i = 0; i < units.length; i++) {
    var u = units[i];
    var list = wkParseAssignees_(u['担当']);
    for (var j = 0; j < list.length; j++) {
      var a = list[j];
      if (!aiMap[a]) aiMap[a] = { id: a, name: a, units: [], fields: {}, usage_total: 0 };
      aiMap[a].units.push(u.id);
      aiMap[a].fields[u['分野']] = true;
    }
  }
  calc.ais.forEach(function (a) {
    if (!aiMap[a]) aiMap[a] = { id: a, name: a, units: [], fields: {}, usage_total: 0 };
  });
  Object.keys(calc.u).forEach(function (a) {
    var sum = 0;
    Object.keys(calc.u[a]).forEach(function (m) { sum += calc.u[a][m]; });
    aiMap[a].usage_total = Number(sum.toFixed(3));
  });
  var aiNames = Object.keys(aiMap).sort();

  var memMap = {};
  memories.forEach(function (m) {
    memMap[m.id] = {
      id: m.id,
      summary: m.summary,
      unit_id: m.unit_id,
      field: m.field,
      updated: m.updated,
      used_by: Object.keys(calc.memAis[m.id] || {}),
      ai_count: Object.keys(calc.memAis[m.id] || {}).length
    };
  });
  Object.keys(calc.memAis).forEach(function (mid) {
    if (!memMap[mid]) {
      memMap[mid] = {
        id: mid,
        summary: mid,
        unit_id: '',
        field: '窓口',
        updated: '',
        used_by: Object.keys(calc.memAis[mid]),
        ai_count: Object.keys(calc.memAis[mid]).length
      };
    }
  });
  var memNodes = Object.keys(memMap).map(function (k) { return memMap[k]; });

  var distPairs = {};
  for (var ui = 0; ui < units.length; ui++) {
    var as = wkParseAssignees_(units[ui]['担当']);
    for (var x = 0; x < as.length; x++) {
      for (var y = x + 1; y < as.length; y++) {
        var pair = [as[x], as[y]].sort();
        var pk = pair[0] + '::' + pair[1];
        if (!distPairs[pk]) distPairs[pk] = { a: pair[0], b: pair[1], shared_units: [] };
        distPairs[pk].shared_units.push(units[ui].id);
      }
    }
  }

  var hasUsage = usage.length > 0;
  var aiEdges = [];
  for (var p = 0; p < aiNames.length; p++) {
    for (var q = p + 1; q < aiNames.length; q++) {
      var aName = aiNames[p], bName = aiNames[q];
      var s = calc.pairStrength(aName, bName);
      var dp = distPairs[aName + '::' + bName];
      if (s.measured && s.strength > 0) {
        aiEdges.push({
          a: aName, b: bName,
          measured: true, strength: s.strength, label: s.label,
          kind: 'strength', shared_units: dp ? dp.shared_units : []
        });
      } else if (dp) {
        aiEdges.push({
          a: aName, b: bName,
          measured: false, strength: null, label: '未計測',
          kind: 'distribution', shared_units: dp.shared_units
        });
      }
    }
  }

  var aiMemEdges = [];
  memNodes.forEach(function (mn) {
    if (mn.used_by.length) {
      mn.used_by.forEach(function (aName) {
        aiMemEdges.push({
          ai: aName, memory_id: mn.id,
          measured: true, weight: Number(((calc.u[aName] && calc.u[aName][mn.id]) || 0).toFixed(3))
        });
      });
    } else if (mn.unit_id) {
      var uf = units.filter(function (x) { return x.id === mn.unit_id; })[0];
      if (uf) {
        wkParseAssignees_(uf['担当']).forEach(function (aName) {
          aiMemEdges.push({ ai: aName, memory_id: mn.id, measured: false, weight: null });
        });
      }
    }
  });

  return {
    today: todayYmd,
    measured: hasUsage,
    summary_label: hasUsage ? ('使用記録 ' + usage.length + '件') : '未計測（配布関係を表示中）',
    ais: aiNames.map(function (a) {
      return { id: a, name: a, units: aiMap[a].units, fields: Object.keys(aiMap[a].fields), usage_total: aiMap[a].usage_total };
    }),
    memories: memNodes,
    ai_edges: aiEdges,
    ai_memory_edges: aiMemEdges
  };
}

function wkRecords(params) {
  var st = wkStorage_();
  var reqs = wkReadRows_(st.ss, '依頼');
  var gates = wkReadRows_(st.ss, '承認');
  var events = wkReadRows_(st.ss, '出来事');
  var units = wkReadRows_(st.ss, '単位');
  var nowMs = wkNowMs_();
  var unitMap = {};
  units.forEach(function (u) { unitMap[u.id] = u; });

  var history = reqs.filter(function (r) {
    return r['状態'] === '完了' || r['状態'] === '停止';
  }).map(function (r) {
    var u = unitMap[r['単位id']] || {};
    return {
      id: r.id, unit_id: r['単位id'], unit_name: u['名前'] || r['単位id'], field: u['分野'] || '',
      body: r['本文'], status: r['状態'], next_step: r['次の一手'],
      created_at: r['作成'], updated_at: r['更新']
    };
  }).sort(function (a, b) {
    return (wkParseMs_(b.updated_at) || 0) - (wkParseMs_(a.updated_at) || 0);
  });

  var gateHistory = gates.filter(function (g) {
    return g['状態'] !== '待ち';
  }).map(function (g) { return wkFormatGate_(g, nowMs); }).reverse();

  return {
    requests: history,
    approvals: gateHistory,
    events: events.slice(-60).reverse().map(function (e) {
      return { at: e['時刻'], unit_id: e['単位id'], request_id: e['依頼id'], actor: e['誰が'], what: e['何を'] };
    })
  };
}

// ============================================================
// AI用 API（8種：AIごとの鍵 WORK_KEY_<名前> で認証）
// ============================================================

function wkNext(params, ai) {
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var gs = wkGetGlobalStop_();
    if (gs.active) {
      return { ok: true, stopped: true, scope: 'global', reason: gs.reason, items: [] };
    }
    var units = wkReadRows_(st.ss, '単位');
    var unitMap = {};
    units.forEach(function (u) { unitMap[u.id] = u; });
    var reqs = wkReadRows_(st.ss, '依頼');

    var isStart = params.start === true || params.mode === 'start';
    var targetReqId = String(params.request_id || '').trim();
    if (isStart && !targetReqId) {
      throw wkErr_('REQUEST_REQUIRED', '作業を開始するとき（start: true）は request_id の指定が必要です');
    }

    var items = [];
    var stoppedUnits = [];
    var nowIso = wkNowIso_();

    for (var i = 0; i < reqs.length; i++) {
      var r = reqs[i];
      if (targetReqId && r.id !== targetReqId) continue;
      if (r['担当'] !== ai) continue;
      var u = unitMap[r['単位id']];
      if (!u || u['状態'] === '停止') continue;

      var validState = false;
      if (r['状態'] === '作業中') validState = true;
      else if (r['状態'] === '振り分け待ち' && ai === 'ムニン') validState = true;
      else if (r['状態'] === '確認中' && ai === 'フギン') validState = true;
      if (!validState) continue;

      if (r['状態'] === '作業中' && isStart) {
        var cnt = (Number(r['開始回数']) || 0) + 1;
        if (cnt >= 2) {
          r['開始回数'] = String(cnt);
          r['状態'] = '停止';
          r['担当'] = '本人';
          r['次の一手'] = '同一依頼の2回開始を検知したため停止・本人が確認して再開';
          r['更新'] = nowIso;
          wkUpdateRow_(st.ss, '依頼', r._row, r);

          var stopReason = '同一依頼の2回開始検知 (' + r.id + ')';
          u['状態'] = '停止';
          u['停止理由'] = stopReason;
          wkUpdateRow_(st.ss, '単位', u._row, u);

          wkAppendEvent_(st.ss, u.id, r.id, ai, '単位停止: ' + stopReason);
          wkNotifyDiscord_('【作業層・単位停止】' + u['名前'] + '：' + stopReason);
          wkWriteProgressFile_(st, u.id);
          stoppedUnits.push({ unit_id: u.id, request_id: r.id, reason: stopReason });
          continue;
        }
        r['開始回数'] = String(cnt);
        r['更新'] = nowIso;
        wkUpdateRow_(st.ss, '依頼', r._row, r);
        wkAppendEvent_(st.ss, u.id, r.id, ai, '作業開始（1回目）');
        wkWriteProgressFile_(st, u.id);
      }

      var mems = wkRelatedMemories_(st, u.id, u['分野'], WK_MEMORY_ATTACH_MAX);
      var prog = wkReadProgressFile_(st, u.id);
      items.push({
        id: r.id,
        unit_id: u.id,
        unit_name: u['名前'],
        field: u['分野'],
        body: r['本文'],
        status: r['状態'],
        assignee: r['担当'],
        next_step: r['次の一手'],
        start_count: Number(r['開始回数']) || 0,
        memories: mems.map(function (m) { return m.line; }),
        memory_ids: mems.map(function (m) { return m.id; }),
        progress_url: prog.url
      });
    }

    return {
      ok: true,
      ai: ai,
      mode: isStart ? 'start' : 'list',
      stopped: stoppedUnits.length > 0 && items.length === 0,
      stopped_units: stoppedUnits,
      items: items
    };
  });
}

function wkReport(params, ai) {
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var reqId = String(params.request_id || '').trim();
    var resultText = String(params.result || params.body || '').trim();
    var outboundText = String(params.outbound || params.send_body || '').trim();
    var nextStep = String(params.next_step || '').trim();
    var candidates = Array.isArray(params.memory_candidates) ? params.memory_candidates : [];
    var usedMems = Array.isArray(params.used_memory_ids) ? params.used_memory_ids : [];

    var rfPre = reqId ? wkFindById_(st.ss, '依頼', reqId) : null;
    var uIdPre = rfPre ? rfPre.row['単位id'] : '';

    // 全欄 PII 検査（request_id・used_memory_ids も含め検査し、検知時は進捗ファイル・出来事へ書く前に全体停止）
    var piiStop = wkGuardPiiOrStop_(
      st,
      [reqId, resultText, outboundText, nextStep, candidates, usedMems],
      ai, uIdPre, reqId
    );
    if (piiStop) return piiStop;

    var globalStop = wkGetGlobalStop_();
    if (globalStop.active) {
      throw wkErr_('GLOBAL_STOPPED', '全体停止中のため報告を受け付けられません');
    }
    if (!reqId) throw wkErr_('REQUEST_REQUIRED', 'request_id が必要です');
    var rf = rfPre || wkFindById_(st.ss, '依頼', reqId);
    if (!rf) throw wkErr_('REQUEST_NOT_FOUND', '依頼が見つかりません');
    var r = rf.row;

    if (r['状態'] !== '作業中') {
      throw wkErr_('INVALID_STATE', '作業中以外の依頼は報告できません（現在の状態: ' + r['状態'] + '）');
    }
    if (r['担当'] !== ai) {
      throw wkErr_('FORBIDDEN_ASSIGNEE', 'この依頼の担当AI（' + r['担当'] + '）のみ報告できます');
    }
    // 2回開始検知がバイパスされないよう、開始（wk_next start:true）を経ていない報告を拒否
    if ((Number(r['開始回数']) || 0) < 1) {
      throw wkErr_('NOT_STARTED', '先に wk_next(start: true) で作業を開始してから報告してください');
    }
    var uf = wkFindById_(st.ss, '単位', r['単位id']);
    if (uf && uf.row['状態'] === '停止') {
      throw wkErr_('UNIT_STOPPED', '単位が停止中のため報告を受け付けられません');
    }

    // 事前検証（途中書き込み防止）＋同一呼出・同日同一依頼の再報告による二重記録防止
    var validMems = [];
    var seenInCall = {};
    for (var i = 0; i < usedMems.length; i++) {
      var mid = String(usedMems[i] || '').trim();
      if (!mid) continue;
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(mid)) {
        throw wkErr_('INVALID_MEMORY_ID', '記憶idの形式が不正です: ' + mid.slice(0, 20));
      }
      if (seenInCall[mid]) continue;
      seenInCall[mid] = true;
      validMems.push(mid);
    }

    var today = wkTodayJst_();
    var usageSh = st.ss.getSheetByName('記憶使用');
    var existingUsage = wkReadRows_(st.ss, '記憶使用');
    var existingSet = {};
    for (var eu = 0; eu < existingUsage.length; eu++) {
      var er = existingUsage[eu];
      var ek = String(er['日付'] || '') + '\u0000' + String(er['AI'] || '') + '\u0000' +
        String(er['記憶id'] || '') + '\u0000' + String(er['依頼id'] || '');
      existingSet[ek] = true;
    }
    var toWriteMems = [];
    for (var vm = 0; vm < validMems.length; vm++) {
      var uk = today + '\u0000' + ai + '\u0000' + validMems[vm] + '\u0000' + reqId;
      if (!existingSet[uk]) {
        toWriteMems.push(validMems[vm]);
        existingSet[uk] = true;
      }
    }
    if (toWriteMems.length) {
      wkEnsureRowCapacity_(usageSh, usageSh.getLastRow() + toWriteMems.length);
      for (var wm = 0; wm < toWriteMems.length; wm++) {
        wkAppendRow_(usageSh, [today, ai, toWriteMems[wm], reqId]);
      }
    }

    r['状態'] = '確認中';
    r['担当'] = 'フギン';
    r['次の一手'] = nextStep || 'フギンが報告内容を検証';
    r['更新'] = wkNowIso_();
    wkUpdateRow_(st.ss, '依頼', rf.rowIndex, r);

    var summary = '結果報告: ' + resultText.slice(0, 120) +
      (validMems.length ? ' [使用記憶:' + validMems.join(',') + ']' : '') +
      (candidates.length ? ' [記憶候補:' + candidates.length + '件]' : '');
    wkAppendEvent_(st.ss, r['単位id'], reqId, ai, summary);
    var prog = wkWriteProgressFile_(st, r['単位id']);
    return {
      ok: true,
      request_id: reqId,
      status: r['状態'],
      used_memory_count: toWriteMems.length,
      memory_candidates_count: candidates.length,
      progress_url: prog ? prog.url : ''
    };
  });
}

function wkVerify(params, ai) {
  if (ai !== 'フギン') throw wkErr_('FORBIDDEN_ROLE', 'wk_verify はフギンのみ実行できます');
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var reqId = String(params.request_id || '').trim();
    var reason = String(params.reason || '').trim();
    var nextStep = String(params.next_step || '').trim();

    var rfPre = reqId ? wkFindById_(st.ss, '依頼', reqId) : null;
    var uIdPre = rfPre ? rfPre.row['単位id'] : '';

    var piiStop = wkGuardPiiOrStop_(st, [reqId, reason, nextStep], ai, uIdPre, reqId);
    if (piiStop) return piiStop;

    var gs = wkGetGlobalStop_();
    if (gs.active) throw wkErr_('GLOBAL_STOPPED', '全体停止中です');
    if (!reqId) throw wkErr_('REQUEST_REQUIRED', 'request_id が必要です');
    var rf = rfPre || wkFindById_(st.ss, '依頼', reqId);
    if (!rf) throw wkErr_('REQUEST_NOT_FOUND', '依頼が見つかりません');
    var r = rf.row;

    if (r['状態'] !== '確認中' || r['担当'] !== 'フギン') {
      throw wkErr_('INVALID_STATE', '確認中の依頼のみ検証できます（現在の状態: ' + r['状態'] + '）');
    }
    var uf = wkFindById_(st.ss, '単位', r['単位id']);
    if (!uf) throw wkErr_('UNIT_NOT_FOUND', '単位が見つかりません');
    var u = uf.row;
    if (u['状態'] === '停止') throw wkErr_('UNIT_STOPPED', '単位が停止中です');

    var passed = params.pass === true;
    var nowIso = wkNowIso_();
    var failsMap = wkReadJsonProp_(WK_PROP_UNIT_FAILS, {});

    if (passed) {
      failsMap[u.id] = 0;
      wkWriteJsonProp_(WK_PROP_UNIT_FAILS, failsMap);
      r['不合格連続数'] = '0';
      if (params.needs_owner === true) {
        r['状態'] = 'あなた待ち';
        r['担当'] = '本人';
        r['次の一手'] = nextStep || '本人の確認待ち';
        wkNotifyDiscord_('【作業層・あなた待ち】' + u['名前'] + '（' + reqId + '）: ' + r['次の一手']);
      } else {
        r['状態'] = '完了';
        r['担当'] = '';
        r['次の一手'] = '完了（フギン検証合格）';
      }
      r['更新'] = nowIso;
      wkUpdateRow_(st.ss, '依頼', rf.rowIndex, r);
      wkAppendEvent_(st.ss, u.id, reqId, ai, '検証合格' + (reason ? ': ' + reason : ''));
      var progOk = wkWriteProgressFile_(st, u.id);
      return { ok: true, request_id: reqId, pass: true, status: r['状態'], progress_url: progOk ? progOk.url : '' };
    }

    var streak = (Number(failsMap[u.id]) || 0) + 1;
    failsMap[u.id] = streak;
    wkWriteJsonProp_(WK_PROP_UNIT_FAILS, failsMap);
    r['不合格連続数'] = String(streak);
    r['更新'] = nowIso;

    if (streak >= 3) {
      var stopReason = '検証不合格3回連続' + (reason ? '（' + reason + '）' : '');
      u['状態'] = '停止';
      u['停止理由'] = stopReason;
      wkUpdateRow_(st.ss, '単位', uf.rowIndex, u);
      r['状態'] = '停止';
      r['担当'] = '本人';
      r['次の一手'] = '検証不合格3回連続のため停止・本人が確認して再開';
      wkUpdateRow_(st.ss, '依頼', rf.rowIndex, r);
      wkAppendEvent_(st.ss, u.id, reqId, ai, '検証不合格（' + streak + '回連続）→単位停止');
      wkNotifyDiscord_('【作業層・単位停止】' + u['名前'] + '：' + stopReason);
      var progStop = wkWriteProgressFile_(st, u.id);
      return { ok: true, request_id: reqId, pass: false, fail_streak: streak, stopped: true, scope: 'unit', status: '停止', progress_url: progStop ? progStop.url : '' };
    }

    var assignees = wkParseAssignees_(u['担当']);
    var isSolo = assignees.length === 1;
    r['状態'] = isSolo ? '作業中' : '振り分け待ち';
    r['担当'] = isSolo ? assignees[0] : 'ムニン';
    r['開始回数'] = '0';
    r['次の一手'] = '検証不合格（' + streak + '回目）再作業: ' + (reason || '指摘事項を修正');
    wkUpdateRow_(st.ss, '依頼', rf.rowIndex, r);
    wkAppendEvent_(st.ss, u.id, reqId, ai, '検証不合格（' + streak + '回目）' + (reason ? ': ' + reason : ''));
    var progNg = wkWriteProgressFile_(st, u.id);
    return { ok: true, request_id: reqId, pass: false, fail_streak: streak, stopped: false, status: r['状態'], progress_url: progNg ? progNg.url : '' };
  });
}

function wkRoute(params, ai) {
  if (ai !== 'ムニン') throw wkErr_('FORBIDDEN_ROLE', 'wk_route はムニンのみ実行できます');
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var reqId = String(params.request_id || '').trim();
    var assignee = String(params.assignee || '').trim();
    var nextStep = String(params.next_step || '').trim();

    var rfPre = reqId ? wkFindById_(st.ss, '依頼', reqId) : null;
    var uIdPre = rfPre ? rfPre.row['単位id'] : '';
    var piiStop = wkGuardPiiOrStop_(st, [reqId, nextStep], ai, uIdPre, reqId);
    if (piiStop) return piiStop;

    var gs = wkGetGlobalStop_();
    if (gs.active) throw wkErr_('GLOBAL_STOPPED', '全体停止中です');
    if (!reqId || !assignee) throw wkErr_('INVALID_PARAMS', 'request_id と assignee が必要です');
    var rf = rfPre || wkFindById_(st.ss, '依頼', reqId);
    if (!rf) throw wkErr_('REQUEST_NOT_FOUND', '依頼が見つかりません');
    var r = rf.row;

    // 振り分け待ち（ムニン担当）に加え、期限切れ・無効カードのみ残るあなた待ち依頼も再振り分け可能
    var reopenedExpired = false;
    if (r['状態'] === '振り分け待ち' && r['担当'] === 'ムニン') {
      // OK
    } else if (r['状態'] === 'あなた待ち' && wkHasOnlyExpiredGate_(st.ss, reqId)) {
      wkMarkExpiredGatesForReq_(st.ss, reqId);
      reopenedExpired = true;
    } else {
      throw wkErr_('INVALID_STATE', '振り分け待ちの依頼のみ振り分けできます（現在の状態: ' + r['状態'] + '）');
    }
    var uf = wkFindById_(st.ss, '単位', r['単位id']);
    if (!uf) throw wkErr_('UNIT_NOT_FOUND', '単位が見つかりません');
    if (uf.row['状態'] === '停止') throw wkErr_('UNIT_STOPPED', '単位が停止中です');

    var allowed = wkParseAssignees_(uf.row['担当']);
    if (r['単位id'] === 'u_stock' && allowed.indexOf('Claude') < 0) allowed.push('Claude');
    if (allowed.indexOf(assignee) < 0) {
      throw wkErr_('INVALID_ASSIGNEE', assignee + ' はこの単位の担当候補に含まれません');
    }

    r['状態'] = '作業中';
    r['担当'] = assignee;
    r['開始回数'] = '0';
    r['次の一手'] = nextStep || (reopenedExpired ? (assignee + 'へ期限切れ・無効カードから再振り分け') : (assignee + 'が作業を開始'));
    r['更新'] = wkNowIso_();
    wkUpdateRow_(st.ss, '依頼', rf.rowIndex, r);
    wkAppendEvent_(st.ss, r['単位id'], reqId, ai, (reopenedExpired ? '期限切れ・無効カード再振り分け: ' : '担当決定（承認不要）: ') + assignee);
    var prog = wkWriteProgressFile_(st, r['単位id']);
    return { ok: true, request_id: reqId, status: '作業中', assignee: assignee, reopened: reopenedExpired, progress_url: prog ? prog.url : '' };
  });
}

function wkMemory(params, ai) {
  if (ai !== 'ムニン') throw wkErr_('FORBIDDEN_ROLE', 'wk_memory はムニンのみ実行できます');
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var unitId = String(params.unit_id || '').trim();
    var summary = String(params.summary || '').replace(/[\r\n]+/g, ' ').trim();
    var body = String(params.body || '').trim();
    var rawField = String(params.field || '').trim();
    var rawMemId = String(params.id || '').trim();
    var reqId = String(params.request_id || '').trim();

    // id・request_id・field・unitId を含む全欄 PII 検査（記憶ファイル名・出来事へ生値を残さない）
    var piiStop = wkGuardPiiOrStop_(st, [summary, body, rawField, unitId, rawMemId, reqId], ai, unitId, reqId);
    if (piiStop) return piiStop;

    var gs = wkGetGlobalStop_();
    if (gs.active) throw wkErr_('GLOBAL_STOPPED', '全体停止中のため記憶を書き込めません');

    if (!unitId || !summary) throw wkErr_('INVALID_PARAMS', 'unit_id と summary は必須です');
    if (rawMemId && !/^[A-Za-z0-9_-]{1,32}$/.test(rawMemId)) {
      throw wkErr_('INVALID_MEMORY_ID', '記憶idは英数字・ハイフン・アンダースコア（32文字以内）で指定してください');
    }
    if (reqId && !/^[A-Za-z0-9_-]{1,48}$/.test(reqId)) {
      throw wkErr_('INVALID_REQUEST_ID', 'request_id の形式が不正です');
    }
    var uf = wkFindById_(st.ss, '単位', unitId);
    if (uf && uf.row['状態'] === '停止') {
      throw wkErr_('UNIT_STOPPED', '単位停止中のため記憶を書き込めません');
    }
    var field = rawField || (uf ? uf.row['分野'] : '') || '窓口';
    if (WK_FIELDS.indexOf(field) < 0) {
      throw wkErr_('INVALID_FIELD', '分野は ' + WK_FIELDS.join('・') + ' のいずれかにしてください');
    }

    var idxFile = wkEnsureMemoryIndex_(st.folders);
    var entries = wkParseMemoryIndex_(idxFile.getBlob().getDataAsString());

    var memId = rawMemId;
    if (!memId) {
      var maxN = 0;
      entries.forEach(function (e) {
        var m = e.id.match(/^M(\d+)$/);
        if (m) maxN = Math.max(maxN, Number(m[1]));
      });
      memId = 'M' + ('000' + (maxN + 1)).slice(-3);
    }

    var fileName = memId + '.md';
    var today = wkTodayJst_();
    var bodyContent = '# ' + memId + ': ' + summary + '\n\n- 単位: ' + unitId + '\n- 分野: ' + field + '\n- 更新: ' + today + '\n\n' + (body || summary) + '\n';
    var it = st.folders.memory.getFilesByName(fileName);
    if (it.hasNext()) it.next().setContent(bodyContent);
    else st.folders.memory.createFile(fileName, bodyContent, 'text/markdown');

    var newLine = '- [' + memId + '] (' + unitId + '/' + field + ') ' + summary + ' | file:' + fileName + ' | updated:' + today;
    var updated = false;
    var outLines = ['# 作業層 共有記憶 索引', '', '<!-- 1行索引: - [M001] (単位id/分野) 要約 | file:M001.md | updated:YYYY-MM-DD -->'];
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].id === memId) {
        outLines.push(newLine);
        updated = true;
      } else {
        outLines.push(entries[i].line);
      }
    }
    if (!updated) outLines.push(newLine);
    idxFile.setContent(outLines.join('\n') + '\n');

    wkAppendEvent_(st.ss, unitId, wkSafeEventId_(reqId, ''), ai, '記憶更新: ' + memId + ' (' + summary.slice(0, 60) + ')');
    return { ok: true, id: memId, unit_id: unitId, field: field, line: newLine };
  });
}

function wkGate(params, ai) {
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var reqId = String(params.request_id || '').trim();
    var kind = String(params.kind || '').trim();
    var target = String(params.target || '').trim();
    var whatChanges = String(params.what_changes || '').trim();
    var auditResult = String(params.audit_result || '').trim();
    var rollback = String(params.rollback || '').trim();

    var rfPre = reqId ? wkFindById_(st.ss, '依頼', reqId) : null;
    var uIdPre = rfPre ? rfPre.row['単位id'] : '';

    // 全欄 PII 検査（オブジェクトを含む全入力をJSON展開して検査し、Discord送信前に必ず停止）
    var piiStop = wkGuardPiiOrStop_(
      st,
      [reqId, target, whatChanges, auditResult, rollback, params.content, params.payload],
      ai, uIdPre, reqId
    );
    if (piiStop) return piiStop;

    var gs = wkGetGlobalStop_();
    if (gs.active) throw wkErr_('GLOBAL_STOPPED', '全体停止中のため承認カードを発行できません');
    if (!reqId) throw wkErr_('REQUEST_REQUIRED', 'request_id が必要です');
    if (WK_GATE_KINDS.indexOf(kind) < 0) {
      throw wkErr_('INVALID_KIND', '承認対象は deploy / delete / send / purchase の4種類のみです');
    }
    if (!target || !whatChanges || !auditResult || !rollback) {
      throw wkErr_('INCOMPLETE_CARD', '対象・何が変わるか・監査結果・戻し方はすべて必須です');
    }

    // content/payload は文字列のみ許可。deploy は発行時に中身（空不可の content または content_hash）必須
    var resolved = wkResolveContentHash_(params, kind === 'deploy');

    var rf = rfPre || wkFindById_(st.ss, '依頼', reqId);
    if (!rf) throw wkErr_('REQUEST_NOT_FOUND', '依頼が見つかりません');
    var r = rf.row;
    var uf = wkFindById_(st.ss, '単位', r['単位id']);
    if (uf && uf.row['状態'] === '停止') throw wkErr_('UNIT_STOPPED', '単位が停止中です');

    // 作業中/確認中、または期限切れ・無効カードのみ残るあなた待ちからの再発行を許可
    var reissued = false;
    if (r['状態'] === '作業中' || r['状態'] === '確認中') {
      if (r['担当'] !== ai && ai !== 'フギン') {
        throw wkErr_('FORBIDDEN_ASSIGNEE', 'この依頼の担当AIまたはフギンのみ承認カードを発行できます');
      }
    } else if (r['状態'] === 'あなた待ち' && wkHasOnlyExpiredGate_(st.ss, reqId)) {
      var unitMembers = uf ? wkParseAssignees_(uf.row['担当']) : [];
      if (unitMembers.indexOf(ai) < 0 && ai !== 'フギン') {
        throw wkErr_('FORBIDDEN_ASSIGNEE', 'この単位の所属AIまたはフギンのみ期限切れ・無効カードを再発行できます');
      }
      wkMarkExpiredGatesForReq_(st.ss, reqId);
      reissued = true;
    } else {
      throw wkErr_('INVALID_STATE', '作業中または確認中の依頼のみ承認カードを発行できます（現在の状態: ' + r['状態'] + '）');
    }

    var nowMs = wkNowMs_();
    var expIso = Utilities.formatDate(new Date(nowMs + WK_APPROVAL_TTL_MS), 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm:ssXXX");
    var approvalId = wkShortId_('APR');
    var hash = wkGateHash_(approvalId, reqId, kind, expIso, target, whatChanges, auditResult, rollback, resolved.hash);

    wkAppendRow_(st.ss.getSheetByName('承認'), [
      approvalId, reqId, kind, target, whatChanges, auditResult, rollback, hash, '待ち', expIso, ''
    ]);
    wkWriteJsonProp_(wkGateMetaKey_(approvalId), {
      content_hash: resolved.hash,
      has_content: resolved.hasContent,
      req_body_hash: wkSha256_(r['本文']),
      approved_by_owner: false
    });

    r['状態'] = 'あなた待ち';
    r['担当'] = '本人';
    r['次の一手'] = '承認待ち（' + WK_GATE_KIND_LABEL[kind] + '）: ' + target;
    r['更新'] = wkNowIso_();
    wkUpdateRow_(st.ss, '依頼', rf.rowIndex, r);

    wkAppendEvent_(st.ss, r['単位id'], reqId, ai, (reissued ? '承認カード再発行: ' : '承認カード発行: ') + approvalId + ' (' + kind + ' / ' + target + ')');
    wkNotifyDiscord_('【作業層・承認待ち】' + WK_GATE_KIND_LABEL[kind] + '：' + target + '（' + approvalId + '）');
    var prog = wkWriteProgressFile_(st, r['単位id']);

    return {
      ok: true,
      approval_id: approvalId,
      request_id: reqId,
      kind: kind,
      target: wkSanitizeCell_(target),
      hash: hash,
      content_hash: resolved.hash,
      has_content: resolved.hasContent,
      reissued: reissued,
      expires_at: expIso,
      progress_url: prog ? prog.url : ''
    };
  });
}

function wkClaim(params, ai) {
  if (ai !== 'フギン') throw wkErr_('FORBIDDEN_ROLE', 'wk_claim はフギンのみ実行できます');
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var gs = wkGetGlobalStop_();
    if (gs.active) {
      return { ok: false, stopped: true, scope: 'global', code: 'GLOBAL_STOPPED', error: '全体停止中のため受領できません' };
    }
    var approvalId = String(params.approval_id || '').trim();
    if (!approvalId) throw wkErr_('APPROVAL_REQUIRED', 'approval_id が必要です');

    // 文字列型チェック・空文字拒否＋content/content_hash 両方指定時の一致検証
    wkResolveContentHash_(params, true);

    var gf = wkFindById_(st.ss, '承認', approvalId);
    if (!gf) throw wkErr_('APPROVAL_NOT_FOUND', '承認カードが見つかりません');
    var g = gf.row;

    if (g['種類'] !== 'deploy') {
      throw wkErr_('FORBIDDEN_KIND', 'wk_claim で受領できるのは deploy のみです');
    }
    if (g['使用時刻'] || g['状態'] === '使用済み') {
      throw wkErr_('ALREADY_USED', 'この承認カードは既に使用済みです（1回限り）');
    }
    if (g['状態'] !== '承認済み') {
      throw wkErr_('NOT_APPROVED', '承認済みではないため受領できません（状態: ' + g['状態'] + '）');
    }
    var expMs = wkParseMs_(g['期限']);
    if (!isNaN(expMs) && wkNowMs_() > expMs) {
      g['状態'] = '期限切れ';
      wkUpdateRow_(st.ss, '承認', gf.rowIndex, g);
      wkCleanupGateMeta_(approvalId);
      throw wkErr_('EXPIRED', '承認カードの有効期限が切れています');
    }
    var rf = wkFindById_(st.ss, '依頼', g['依頼id']);
    if (rf) {
      var uf = wkFindById_(st.ss, '単位', rf.row['単位id']);
      if (uf && uf.row['状態'] === '停止') {
        return { ok: false, stopped: true, scope: 'unit', code: 'UNIT_STOPPED', error: '単位停止中のため受領できません' };
      }
    }

    // 改ざん検査＋台帳外の本人承認証明（approved_by_owner）照合
    var integ = wkVerifyGateIntegrity_(st.ss, g, params, true);
    if (!integ.ok) {
      g['状態'] = '無効';
      wkUpdateRow_(st.ss, '承認', gf.rowIndex, g);
      wkCleanupGateMeta_(approvalId);
      wkAppendEvent_(st.ss, rf ? rf.row['単位id'] : '', g['依頼id'], ai, '承認カード無効化（' + integ.code + '）: ' + approvalId);
      if (rf) wkWriteProgressFile_(st, rf.row['単位id']);
      throw wkErr_(integ.code, integ.error);
    }

    // 出来事シートの行数上限も事前に確保してから状態確定（途中失敗による不整合を防止）
    var evSh = st.ss.getSheetByName('出来事');
    wkEnsureRowCapacity_(evSh, evSh.getLastRow() + 1);

    var nowIso = wkNowIso_();
    g['状態'] = '使用済み';
    g['使用時刻'] = nowIso;
    wkUpdateRow_(st.ss, '承認', gf.rowIndex, g);
    wkCleanupGateMeta_(approvalId);
    if (rf) {
      rf.row['次の一手'] = 'フギンが承認済みdeployを実行中';
      rf.row['更新'] = nowIso;
      wkUpdateRow_(st.ss, '依頼', rf.rowIndex, rf.row);
      wkAppendEvent_(st.ss, rf.row['単位id'], g['依頼id'], ai, '承認済みdeployを受領: ' + approvalId);
      wkWriteProgressFile_(st, rf.row['単位id']);
    }

    return {
      ok: true,
      claimed: true,
      approval_id: approvalId,
      request_id: g['依頼id'],
      kind: g['種類'],
      target: g['対象'],
      hash: g['hash'],
      used_at: nowIso
    };
  });
}

function wkMissing(params, ai) {
  if (ai !== 'フギン') throw wkErr_('FORBIDDEN_ROLE', 'wk_missing はフギンのみ実行できます');
  return wkWithLock_(function () {
    params = params || {};
    var st = wkStorage_();
    var unitId = String(params.unit_id || 'u_meeting').trim();
    var reason = String(params.reason || '会議の欠損を検知').trim();
    var meetingId = String(params.meeting_id || '').trim();

    var piiStop = wkGuardPiiOrStop_(st, [unitId, reason, meetingId], ai, unitId, meetingId);
    if (piiStop) return piiStop;

    var fullReason = '会議欠損' + (meetingId ? ' (' + meetingId + ')' : '') + ': ' + reason;
    var uf = wkFindById_(st.ss, '単位', unitId);
    if (!uf) throw wkErr_('UNIT_NOT_FOUND', '対象の会議単位が見つかりません: ' + unitId);
    uf.row['状態'] = '停止';
    uf.row['停止理由'] = fullReason;
    wkUpdateRow_(st.ss, '単位', uf.rowIndex, uf.row);

    var nowIso = wkNowIso_();
    var reqs = wkReadRows_(st.ss, '依頼');
    for (var i = 0; i < reqs.length; i++) {
      if (reqs[i]['単位id'] === unitId && reqs[i]['状態'] !== '完了') {
        reqs[i]['状態'] = '停止';
        reqs[i]['担当'] = '本人';
        reqs[i]['次の一手'] = fullReason + '・本人が確認して再開';
        reqs[i]['更新'] = nowIso;
        wkUpdateRow_(st.ss, '依頼', reqs[i]._row, reqs[i]);
      }
    }

    wkAppendEvent_(st.ss, unitId, wkSafeEventId_(meetingId, ''), ai, fullReason);
    wkNotifyDiscord_('【作業層・会議停止】' + uf.row['名前'] + '：' + fullReason);
    var prog = wkWriteProgressFile_(st, unitId);
    return { ok: true, stopped: true, scope: 'unit', unit_id: unitId, reason: fullReason, progress_url: prog ? prog.url : '' };
  });
}

// ---------- AI鍵発行ヘルパ（GASエディタから引数なしで実行可能。鍵はログに出さない） ----------

function wkSetupAiKey_(aiName) {
  var name = String(aiName || '').trim();
  if (!name) throw new Error('AI名が未指定です');
  var propKey = wkPropNamesForAi_(name)[0];
  var props = wkProps_();
  if (props.getProperty(propKey)) {
    throw new Error(propKey + ' は既に設定されています（上書きしません）');
  }
  var raw = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  props.setProperty(propKey, raw);
  console.log(propKey + ' を設定しました（末尾4文字: ' + raw.slice(-4) + '）');
  return { ok: true, prop: propKey, tail: raw.slice(-4) };
}

function wkSetupAiKeyMunin() { return wkSetupAiKey_('ムニン'); }
function wkSetupAiKeyHugin() { return wkSetupAiKey_('フギン'); }
function wkSetupAiKeyClaude() { return wkSetupAiKey_('Claude'); }
function wkSetupAiKeyClaudeCode() { return wkSetupAiKey_('Claude Code'); }
function wkSetupAiKeyGemini() { return wkSetupAiKey_('Gemini'); }
function wkSetupAiKeyAntigravity() { return wkSetupAiKey_('Antigravity'); }
function wkSetupAiKeyGrok() { return wkSetupAiKey_('Grok'); }
