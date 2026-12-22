// 版番号4ファイル（version.json・config.js・sw.js・index.html）の整合チェック：node tests/version_test.js
'use strict';
var fs = require('fs');
var path = require('path');
var assert = require('assert');

var ROOT = path.join(__dirname, '..');
var pass = 0;
function ok(name, fn) { fn(); pass++; console.log('  ok  ' + name); }

function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

var versionJson = JSON.parse(read('version.json'));
var configJs = read('config.js');
var swJs = read('sw.js');
var indexHtml = read('index.html');

var vStr = versionJson && versionJson.v;
var vMatch = typeof vStr === 'string' && vStr.match(/^v(\d+)$/);
var vNum = vMatch ? vMatch[1] : '';

ok('version.json の形式が {"v":"v<数字>"} である', function () {
  assert.ok(vMatch, 'version.json の v が不正: ' + JSON.stringify(versionJson));
});

ok('config.js の APP_VERSION が version.json と一致する', function () {
  var m = configJs.match(/\bvar\s+APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(m, 'config.js に APP_VERSION が見つかりません');
  assert.strictEqual(m[1], vStr, 'config.js (' + m[1] + ') !== version.json (' + vStr + ')');
});

ok('sw.js の CACHE が ikkatsu-<版> で version.json と一致する', function () {
  var m = swJs.match(/\bvar\s+CACHE\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(m, 'sw.js に CACHE が見つかりません');
  assert.strictEqual(m[1], 'ikkatsu-' + vStr, 'sw.js CACHE (' + m[1] + ') !== ikkatsu-' + vStr);
});

var swAssets = [];
ok('sw.js の ASSETS 内の ?v= がすべて版番号と一致する', function () {
  var m = swJs.match(/\bvar\s+ASSETS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(m, 'sw.js に ASSETS が見つかりません');
  var re = /['"]([^'"]+\?v=(\d+))['"]/g, hit;
  while ((hit = re.exec(m[1])) !== null) {
    assert.strictEqual(hit[2], vNum, 'sw.js ASSETS 不一致: ' + hit[1] + ' (期待: ?v=' + vNum + ')');
    swAssets.push(hit[1].replace(/\?v=\d+$/, ''));
  }
  assert.ok(swAssets.length > 0, 'sw.js ASSETS に ?v= 付きアセットがありません');
});

var htmlAssets = [];
ok('index.html のローカル CSS/JS 参照がすべて ?v=<版番号> を持ち一致する', function () {
  var re = /<(?:link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref|script\b[^>]*\bsrc)=["']([^"']+)["']/gi, hit;
  while ((hit = re.exec(indexHtml)) !== null) {
    var u = hit[1];
    if (/^https?:\/\//i.test(u) || /^vendor\//i.test(u)) continue;
    var vm = u.match(/^([^?]+)\?v=(\d+)$/);
    assert.ok(vm, 'index.html に ?v= 欠落または不正: ' + u);
    assert.strictEqual(vm[2], vNum, 'index.html 不一致: ' + u + ' (期待: ?v=' + vNum + ')');
    htmlAssets.push(vm[1]);
  }
  assert.ok(htmlAssets.length > 0, 'index.html にローカル ?v= 付きアセットがありません');
});

ok('sw.js と index.html の ?v= 付きアセット一覧が一致する', function () {
  assert.deepStrictEqual(swAssets.slice().sort(), htmlAssets.slice().sort());
});

console.log(pass + ' 件 ok');
