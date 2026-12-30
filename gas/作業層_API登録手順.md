# 一括管理API への作業層登録手順（テスト用デプロイ向け）

この手順は Apps Script プロジェクト「一括管理API」に対して行う最小変更です。  
既存の機械層GAS（#064）・会議監視・集中ガード・掲示板・既存承認処理の中身は一切触りません。

## 1. 新規ファイルを追加

一括管理API のエディタで新規スクリプトファイル `作業層`（`作業層.js`）を作成し、[`gas/作業層.js`](./作業層.js) の内容をそのまま貼り付けます。

## 2. `API.js` に最小追記（2か所のみ）

### (A) `ACTIONS`（本人ログイン鍵のアクション表）に10行追記

```js
  // 作業層（本人専用・作業層.js）
  wk_home: function (p) { return wkHome(p); },
  wk_unit: function (p) { return wkUnit(p); },
  wk_submit: function (p) { return wkSubmit(p); },
  wk_assign: function (p) { return wkAssign(p); },
  wk_decide: function (p) { return wkDecide(p); },
  wk_done: function (p) { return wkDone(p); },
  wk_stop: function (p) { return wkStop(p); },
  wk_resume: function (p) { return wkResume(p); },
  wk_graph: function (p) { return wkGraph(p); },
  wk_records: function (p) { return wkRecords(p); },
```

### (B) `doPost` の `var sess = authCheck_(body.key);` の直前に5行追記

```js
    // 作業層（AI鍵 WORK_KEY_<名前> の入口・本人操作はAI鍵で必ず拒否）
    var wkRes = wkHandlePost_(body);
    if (wkRes !== null) return json_(wkRes);
```

## 3. 初回初期化（テスト用デプロイ時のみ）

1. スクリプトプロパティに各AIの鍵（32文字以上の乱数）を設定します（`wkSetupAiKey('ムニン')` 等、またはプロパティ画面から直接入力）。
   - `WORK_KEY_ムニン`（または `WORK_KEY_MUNIN`）
   - `WORK_KEY_フギン`（または `WORK_KEY_HUGIN`）
   - `WORK_KEY_CLAUDE` / `WORK_KEY_CLAUDE_CODE` / `WORK_KEY_GEMINI` / `WORK_KEY_ANTIGRAVITY` / `WORK_KEY_GROK`
2. エディタで `wkInit` を1回実行します（スプレッドシート「作業層_台帳」5シート＋確定22単位＋Drive「AI管理/作業層/進捗/」「記憶/索引.md」を自動生成）。
3. **テスト用デプロイ（「テスト デプロイ」または別デプロイID）** で動作確認し、本番デプロイIDは更新しないでください。

## 4. 1手順で戻す方法

- **Apps Script 側**:
  - テスト用デプロイのみの場合は本番デプロイ無変更のため作業不要。
  - もし既存デプロイを更新していた場合も、「デプロイを管理」から直前のバージョン番号へ切り替える **1手順** で完全復元できます（`API.js` の追記2か所を削除すれば `作業層.js` は呼ばれなくなります）。
- **スプレッドシート・Drive**:
  - 新規作成した「作業層_台帳」と `AI管理/作業層/` は既存機能から一切参照されないため、残置しても既存処理への影響はありません。
