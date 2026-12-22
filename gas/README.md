# 一括管理API に足す分（議題#060 運用台帳）

> **正本移行済み（2026-12-22）**: 運用台帳のローカル正本は隣接フォルダ `../ikkatsu-api/運用台帳.js` です。
> `tests/ledger_test.js` の参照先も `../ikkatsu-api/運用台帳.js` へ切り替え済みです。同ディレクトリの `運用台帳.gs` は旧複製（2026-12-15 時点）であり、参照対象外です。

API の本体はこのリポジトリには無く、Google Drive の Apps Script プロジェクト「一括管理API」（マイドライブ直下／ローカル正本 `../ikkatsu-api/`）です。
ここには議題#060導入時の手順メモを残しています（このリポジトリからは自動反映されません）。

## 1. 新しいファイル「運用台帳」

ローカル正本 `../ikkatsu-api/運用台帳.js` を正として扱います（旧複製 `運用台帳.gs` は参照しません）。

## 2. API.js の ACTIONS に3行足す（振り分けの2行の下）

```js
  // 運用台帳（運用台帳.js）：台帳＋実績＋state をつないだ表示・台帳そのもの・本人の「確認した」
  ops_view: function () { return getOpsView(); },   // 呼ばれた回数を日ごと（JST）に数える
  ops_view_counts: function () { return opsViewCounts(); },   // 台帳画面を開いた回数（直近の日ごと）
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

## 4b. API.js の aitc_* の入口（AI活用の収集の動いた記録 hb_ai_tips）

収集（VM の collector.py）は cron の tick（15分ごと）のたびに最初に `aitc_context` を呼ぶので、それを受けたときに書く（14分以上あけて）。

```js
      try {
        var cdata = AITC_ACTIONS[body.action](params);
        if (body.action === 'aitc_context') opsHeartbeatEvery_('ai_tips', 14);
        return json_({ ok: true, data: cdata });
      }
```

## 4c. 振り分け.js の routing_log（議題#060 で項目を3つ足した）

新しい行には `ledger_rev`（書く直前に読んだ台帳の rev。無い・読めなければ null）・`app_version`（画面が送る `appVersion`。`v` と数字だけ、ほかは null）・`project_id`（今は常に null）が入る。前からある行は書き換えない。

## 5. スクリプトプロパティ

| 名前 | 中身 | 必須 |
|---|---|---|
| `LEDGER_KEY_MUSE` | Muse が ledger_set に使う鍵（32文字以上の乱数）。エディタで `setupLedgerKeyMuse` を実行して作る（下） | 書くなら |
| `OPS_HB_LAST_AI_TIPS` | hb_ai_tips を最後に書いた時刻（ミリ秒）。API が書く | いいえ |
| `OPS_VIEW_COUNTS` | ops_view の日ごとの回数 `{"YYYY-MM-DD": 回数}`（JST・7日より古い日は消す）。API が書く | いいえ |
| `LEDGER_KEY_CLAUDE` | Claude が ledger_set に使う鍵（32文字以上の乱数） | 書くなら |
| `LEDGER_WRITERS` | 書き手の一覧。無ければ `Muse,Claude` | いいえ |
| `OPS_LEDGER_FILE_ID` / `OPS_OBSERVED_FILE_ID` / `OPS_HB_FOLDER_ID` | 無ければ AI管理 直下から名前で1つだけ探して覚える | いいえ |

## Muse の鍵の作り方（本人がエディタで）

エディタで `setupLedgerKeyMuse` を1回実行する。ランダムな64文字を `LEDGER_KEY_MUSE` に入れ、同じ値を AI管理 直下の `ledger_key_muse_handoff.txt`（自分だけが読める）に置く。ログには最後の4文字だけ出る。
すでに `LEDGER_KEY_MUSE` がある・受け渡しファイルが残っている・ファイルを自分だけにできない（AI管理 が共有されている）ときは何も変えずに止まる。Muse に渡したら受け渡しファイルは消す。`LEDGER_KEY_CLAUDE` は作らない。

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
- `node tests/ledger_test.js`：偽の Drive で ledger_set／ledger_review／ops_view／hb（textbook・ai_tips）／ops_view の回数／setupLedgerKeyMuse を試す（本物の Drive・プロパティには触らない）。
