# 一括管理API に足す分（議題#060 運用台帳）

API の本体はこのリポジトリには無く、Google Drive の Apps Script プロジェクト「一括管理API」（マイドライブ直下）です。
ここには **ID・鍵を含まない追加分だけ** を置きます。Apps Script のエディタで手で貼り、デプロイを更新してください（このリポジトリからは反映されません）。

## 1. 新しいファイル「運用台帳」

`運用台帳.gs` の中身をそのまま、エディタで新しいスクリプトファイル「運用台帳」として貼る。

## 2. API.js の ACTIONS に3行足す（振り分けの2行の下）

```js
  // 運用台帳（運用台帳.js）：台帳＋実績＋state をつないだ表示・台帳そのもの・本人の「確認した」
  ops_view: function () { return getOpsView(); },
  ledger_get: function () { return ledgerGet(); },
  ledger_review: function (p) { return ledgerReview(p); },
```

## 3. API.js の doPost に書き手の入口を足す（`var sess = authCheck_(body.key);` の直前）

```js
    // 運用台帳の書き手（Muse・Claude）：書き手ごとの鍵 LEDGER_KEY_<書き手>（wkey）で ledger_get・ledger_set だけ（運用台帳.js）
    if (typeof body.wkey === 'string' && (body.action === 'ledger_get' || body.action === 'ledger_set')) {
      var writer = olCheckWriter_(params.writer, body.wkey);
      if (!writer) return empty_();
      try { return json_({ ok: true, data: body.action === 'ledger_set' ? ledgerSet(params, writer) : ledgerGet() }); }
      catch (we) { console.error(we && we.stack || we); return json_({ ok: false, error: String(we && we.message || we) }); }
    }
```

## 4. 教科書読み取り.js の textbookRun を置き換える（最後に hb_textbook を書く）

```js
function textbookRun() {
  var props = PropertiesService.getScriptProperties(), started = Date.now();
  var busy = Number(props.getProperty('tb_running_until')) || 0;
  if (busy > started) return 'running';   // 先の回が動いている：記録はその回が書く
  props.setProperty('tb_running_until', String(started + 5.5 * 60 * 1000));
  var res;
  try { res = tbRunJobs_(started); }
  catch (e) { opsHeartbeat_('textbook', false, e && e.message || e); throw e; }   // 動いた記録：ng（運用台帳.js）
  finally { props.deleteProperty('tb_running_until'); }
  opsHeartbeat_('textbook', true);   // 動いた記録：AI管理/ops_hb/hb_textbook.txt に「ISO時刻 ok」
  return res;
}
```

## 5. スクリプトプロパティ

| 名前 | 中身 | 必須 |
|---|---|---|
| `LEDGER_KEY_MUSE` | Muse が ledger_set に使う鍵（32文字以上の乱数） | 書くなら |
| `LEDGER_KEY_CLAUDE` | Claude が ledger_set に使う鍵（32文字以上の乱数） | 書くなら |
| `LEDGER_WRITERS` | 書き手の一覧。無ければ `Muse,Claude` | いいえ |
| `OPS_LEDGER_FILE_ID` / `OPS_OBSERVED_FILE_ID` / `OPS_HB_FOLDER_ID` | 無ければ AI管理 直下から名前で1つだけ探して覚える | いいえ |

## 書き手からの呼び方（Muse・Claude）

```json
{ "action": "ledger_get", "wkey": "<LEDGER_KEY_MUSE>", "params": { "writer": "Muse" } }
{ "action": "ledger_set", "wkey": "<LEDGER_KEY_MUSE>", "params": { "writer": "Muse", "rev": 12, "ledger": { "schema_version": 1, "settings": {}, "projects": [] } } }
```

- `rev` は読んだときの rev（ファイルがまだ無ければ 0）。違えば `{ok:false, conflict:true, rev:<いまの rev>}` で書かない。
- 通ると rev が1つ上がり、`updated_at`・`updated_by` はサーバーが付ける。
- 項目が正しくない・秘密値らしき文字列（鍵の形、長い英数字の並び＝ID、メールアドレス、「パスワード: …」、Webhook URL など）があれば `{ok:false, details:[…]}` で書かない。
- 鍵が違うときは空の応答（ほかの入口と同じ）。

## 確かめ方

- エディタで `testOpsViewRead` を実行（読むだけ。何も書かない）。
- `node tests/ledger_test.js`：偽の Drive で ledger_set／ledger_review／ops_view／hb を試す（本物の Drive には触らない）。
