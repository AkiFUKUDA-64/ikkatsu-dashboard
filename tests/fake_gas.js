// 偽の Apps Script 環境（Drive・プロパティ・ロック・キャッシュ・Utilities）。本物の Drive には触らない。
// 使い方: var g = makeGas(); g.load('../ikkatsu-api/運用台帳.js'); g.ctx.ledgerSet(...)
'use strict';
var fs = require('fs');
var vm = require('vm');
var crypto = require('crypto');

function makeGas() {
  var seq = 0, files = {}, folders = {}, props = {}, cache = {};
  function newId() { seq++; return 'fake' + ('000' + seq).slice(-4); }
  function mkFolder(name, parent) {
    var id = newId(), f = {
      id: id, name: name, parent: parent || null, trashed: false,
      getId: function () { return id; }, isTrashed: function () { return f.trashed; },
      getFiles: function () { return iter(Object.keys(files).map(function (k) { return files[k]; }).filter(function (x) { return x.parent === id; })); },
      getFilesByName: function (n) { return iter(Object.keys(files).map(function (k) { return files[k]; }).filter(function (x) { return x.parent === id && x.name === n; })); },
      getFoldersByName: function (n) { return iter(Object.keys(folders).map(function (k) { return folders[k]; }).filter(function (x) { return x.parent === id && x.name === n; })); },
      createFile: function (n, content) { return mkFile(n, content, id); },
      createFolder: function (n) { return mkFolder(n, id); }
    };
    folders[id] = f;
    return f;
  }
  function mkFile(name, content, parent) {
    var id = newId(), f = {
      id: id, name: name, parent: parent, content: String(content), trashed: false, updated: new Date(), writes: 0,
      getId: function () { return id; }, getName: function () { return f.name; }, isTrashed: function () { return f.trashed; },
      getLastUpdated: function () { return f.updated; },
      getBlob: function () { return { getDataAsString: function () { return f.content; } }; },
      setContent: function (c) { f.content = String(c); f.updated = new Date(); f.writes++; },
      // 共有（偽）：持ち主は me。shared のあるフォルダに置いたファイルは、その共有を受け継ぐ
      access: 'PRIVATE', shared: (folders[parent] && folders[parent].shared) || [],
      setSharing: function (a) { f.access = a; }, getSharingAccess: function () { return f.access; },
      getOwner: function () { return user('me@example.test'); },
      getEditors: function () { return [user('me@example.test')].concat(f.shared.map(user)); },
      getViewers: function () { return []; },
      setTrashed: function (t) { f.trashed = !!t; }
    };
    files[id] = f;
    return f;
  }
  function user(email) { return { getEmail: function () { return email; } }; }
  function iter(list) { var i = 0; return { hasNext: function () { return i < list.length; }, next: function () { return list[i++]; } }; }

  var root = mkFolder('AI管理', null);

  function pad(n, w) { return ('000' + n).slice(-(w || 2)); }
  // Asia/Tokyo（+09:00 固定）だけ
  function formatDate(d, tz, fmt) {
    var t = new Date(d.getTime() + 9 * 3600000);
    var map = {
      yyyy: String(t.getUTCFullYear()), MM: pad(t.getUTCMonth() + 1), dd: pad(t.getUTCDate()),
      HH: pad(t.getUTCHours()), mm: pad(t.getUTCMinutes()), ss: pad(t.getUTCSeconds()), XXX: '+09:00',
      M: String(t.getUTCMonth() + 1), d: String(t.getUTCDate())
    };
    return fmt.replace(/'([^']*)'|yyyy|MM|dd|HH|mm|ss|XXX|M|d/g, function (m, lit) { return lit != null ? lit : map[m]; });
  }

  var ctx = {
    console: console, JSON: JSON, Date: Date, Math: Math, Object: Object, Array: Array, String: String, Number: Number, RegExp: RegExp, Error: Error, isNaN: isNaN, isFinite: isFinite,
    DriveApp: {
      getFileById: function (id) { if (!files[id]) throw new Error('no file ' + id); return files[id]; },
      getFolderById: function (id) { if (!folders[id]) throw new Error('no folder ' + id); return folders[id]; },
      Access: { PRIVATE: 'PRIVATE', ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' }, Permission: { NONE: 'NONE', VIEW: 'VIEW' }
    },
    PropertiesService: { getScriptProperties: function () { return {
      getProperty: function (k) { return Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null; },
      setProperty: function (k, v) { props[k] = String(v); },
      deleteProperty: function (k) { delete props[k]; }
    }; } },
    LockService: { getScriptLock: function () { return { tryLock: function () { return !ctx.__lockBusy; }, releaseLock: function () {} }; } },
    CacheService: { getScriptCache: function () { return {
      get: function (k) { return Object.prototype.hasOwnProperty.call(cache, k) ? cache[k] : null; },
      put: function (k, v) { cache[k] = v; },
      removeAll: function (ks) { ks.forEach(function (k) { delete cache[k]; }); }
    }; } },
    Utilities: {
      formatDate: formatDate,
      getUuid: function () { return crypto.randomUUID(); },
      sleep: function () {},
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: function (alg, s) { return Array.prototype.map.call(crypto.createHash('sha256').update(String(s), 'utf8').digest(), function (b) { return b > 127 ? b - 256 : b; }); }
    },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: function (s) { return { text: s, setMimeType: function () { return this; } }; }
    }
  };
  // 一括管理API の共通の関数（本物と同じふるまいの最小版）
  ctx.AI_FOLDER_ID = root.id;
  ctx.REQ_FORCE_ = false;
  ctx.aitNowIso_ = function () { return formatDate(new Date(), 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm:ssXXX"); };
  ctx.sha256Hex_ = function (s) { return crypto.createHash('sha256').update(String(s), 'utf8').digest('hex'); };
  ctx.cached_ = function (name, ttl, fn) {
    var k = 'c1:' + name;
    if (!ctx.REQ_FORCE_ && cache[k]) return JSON.parse(cache[k]);
    var v = fn(); cache[k] = JSON.stringify(v); return v;
  };
  ctx.cacheDrop_ = function (names) { names.forEach(function (n) { delete cache['c1:' + n]; }); };
  ctx.readState_ = function () { return ctx.__state || { projects: [] }; };
  vm.createContext(ctx);

  return {
    ctx: ctx, root: root, files: files, folders: folders, props: props, cache: cache,
    load: function (path) { vm.runInContext(fs.readFileSync(path, 'utf8'), ctx, { filename: path }); },
    addFile: function (name, content) { return mkFile(name, content, root.id); },
    fileByName: function (name) { return Object.keys(files).map(function (k) { return files[k]; }).filter(function (f) { return f.name === name; })[0] || null; }
  };
}

module.exports = { makeGas: makeGas };
