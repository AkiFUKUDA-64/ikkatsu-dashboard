# 一括管理API への作業層登録・テスト接続・戻し手順

この手順は Apps Script プロジェクト「一括管理API」に対して行う最小変更です。  
既存の機械層GAS（#064）・会議監視・集中ガード・掲示板・既存承認処理の中身は一切触りません。

> [!WARNING]
> **テストデプロイでも本番と共有されるリソースがあります**
> 同一 Apps Script プロジェクト内にテスト用デプロイ（`/dev` または別 `/exec` デプロイ）を作った場合でも、以下は**本番デプロイと共有**されます。
> - **スクリプトプロパティ**（`PropertiesService.getScriptProperties()`）
> - **Google Drive「AI管理」フォルダ**（`AI管理/作業層/` やスプレッドシート「作業層_台帳」）
> - **排他ロック**（`LockService.getScriptLock()` — テスト実行中の書き込みは本番リクエストと直列化される）
> - **Discord 通知先**（`DISCORD_WEBHOOK_KADAI` — テスト時の停止・承認待ち通知も同じチャンネルへ1行飛ぶ）
>
> そのため、テストデータは必ず**架空データのみ**を使用し、本番の会議ルーチン稼働帯を避けて実施してください。

---

## 0. 反映順（重要）

**必ず「GAS（一括管理API）→ PWA（`main` マージ）」の順**で反映してください。

- `ikkatsu-dashboard` の `main` ブランチへマージすると **GitHub Pages により本番PWAが自動公開**されます。
- 先に PWA を `main` へマージすると、未登録の `wk_*` アクションを本番PWAが呼んでエラーになります。
- 本番承認が下りるまでは `feat/work-layer-test`（Draft PR）のまま止め、`main` へはマージしないでください。

---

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

### (B) `doPost` の `var sess = authCheck_(body.key);` の直前に3行追記

```js
    // 作業層（AI鍵 WORK_KEY_<名前> の入口・本人操作はAI鍵で必ず拒否）
    var wkRes = wkHandlePost_(body);
    if (wkRes !== null) return json_(wkRes);
```

---

## 3. 追加権限の再承認と初回初期化

1. **追加権限の再承認**: 新しい外部OAuthプロバイダは追加しませんが、既存の一括管理APIに `SpreadsheetApp` 等の権限が未付与だった場合、初回実行時に Google の権限確認ダイアログが表示されます。本人が内容を確認して再承認してください。
2. **初回初期化**: エディタ上部の関数プルダウンから `wkInit` を選び、1回実行します。
   - スプレッドシート「作業層_台帳」（5シート＋確定正本22単位）と Drive `AI管理/作業層/進捗/`・`AI管理/作業層/記憶/索引.md` が自動作成されます。
3. **AI鍵の発行（引数なし関数をエディタから実行）**:
   Apps Script エディタは引数を渡せないため、以下の **AIごとの引数なし関数** を必要な分だけ1回ずつ実行します（鍵本体はログに出ず末尾4文字のみ出力。既存キーがある場合は上書きせず停止します）。
   - `wkSetupAiKeyMunin`（`WORK_KEY_ムニン`）
   - `wkSetupAiKeyHugin`（`WORK_KEY_フギン`）
   - `wkSetupAiKeyClaude`（`WORK_KEY_CLAUDE`）
   - `wkSetupAiKeyClaudeCode`（`WORK_KEY_CLAUDE_CODE`）
   - `wkSetupAiKeyGemini`（`WORK_KEY_GEMINI`）
   - `wkSetupAiKeyAntigravity`（`WORK_KEY_ANTIGRAVITY`）
   - `wkSetupAiKeyGrok`（`WORK_KEY_GROK`）

---

## 4. PWA をテスト環境につなぐ手順（本番 `/exec` を触らない）

1. **テスト用別 `/exec` デプロイを作成**:
   Apps Script エディタ →「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」（アクセスできるユーザーは本番と同じ設定）で**本番デプロイIDとは別の `/exec` URL**を発行します（本番デプロイの編集はしない）。
2. **ローカルログイン用 OAuth 生成元の一時登録**:
   手元のローカルサーバー（例: `http://localhost:8080`）から Google ログイン（GIS）を行うには、Google Cloud Console の既存 OAuth クライアント設定で「承認済みの JavaScript 生成元」に `http://localhost:8080` を一時追加する必要があります（新しい OAuth クライアントや新権限は作りません。**試験終了後に必ず削除**してください）。
3. **接続先の一時切替（ローカル検証のみ・コミットしない）**:
   テストブランチ `feat/work-layer-test` を手元のローカル静的サーバー（例: `python3 -m http.server 8080`）で配信し、一時的に `config.js` の `API_URL` だけを上記テスト用 `/exec` URL に書き換えて動作確認します。
   - ※ テスト用 URL へ書き換えた `config.js` は**絶対にコミット・push しない**こと。
4. **テスト終了後の停止**:
   - `git checkout -- config.js` で `config.js` を元に戻す。
   - OAuth クライアントの「承認済みの JavaScript 生成元」から `http://localhost:8080` を削除する。
   - Apps Script「デプロイを管理」から、作成した**テスト用 `/exec` デプロイをアーカイブ（無効化）**する。

---

## 5. ① テスト用デプロイの運用条件と実GAS確認項目

①（テスト用デプロイ）の試験を行う際は、以下の条件を必ず守ってください。

- **架空データのみ使用**: テスト依頼・記憶・承認カードには必ず架空テキストのみを使い、実個人情報・実業務データは入力しない。
- **作業層以外の操作をしない**: テスト用デプロイは本番と同じスプレッドシート・Drive・プロパティに接続されるため、既存タブや既存アクション（既存ルール提案など）は操作しない（既存ルール提案は本番シートへ書き込まれます）。
- **作業層「承認箱」の本物のルール提案を押さない**: 承認箱には既存の未処理ルール提案が統合表示されます。テスト中に本物のルール提案の「承認／却下」を押さないでください。
- **通知は本番 Discord に届く**: 停止・あなた待ち・振り分け待ち30分超の1行通知は本番の `DISCORD_WEBHOOK_KADAI` に飛びます。本番の会議ルーチン稼働帯を避けて実施してください。

### 実 GAS 環境で確認する項目（② 本番反映前の必須チェック）
1. **1000行超の書き込み**: シート行上限（初期1000行）を超える追記で `wkEnsureRowCapacity_` が自動行拡張し、エラーや不整合が起きないこと。
2. **`=` 始まり・`100%` の文字列保存**: `=IMPORTXML(...)` や `100%` が数式評価や `1` への数値変換をされず、文字列そのまま保存・読出されること。
3. **同時 `wk_claim`**: 同一承認カードへ同時に2リクエスト投げても `LockService` により1回だけ成功し、2回目が `ALREADY_USED` で拒否されること。
4. **権限再承認**: 初回実行時の Google 権限ダイアログ完了後、既存の一括管理API・時間主導トリガーがエラーなく動作し続けること。

---

## 6. 個人情報を含む外部送信の仕様（重要）

- **AI 経路（`wk_gate`・`wk_report`・`wk_memory` 等）では、生個人情報を一切送信・記録しません。** 検知時は承認番号の有無にかかわらず即時全体停止します（スプレッドシート・進捗ファイル・Discord への生個人情報漏えいを構造的に防ぐため）。
- 個人情報を含む実送信が必要な場合は、AI は個人情報を含まない案内テンプレート・手順のみを作成し、**本人が直接送信したうえで画面の「済みにする（`wk_done`）」で完了**してください。

---

## 7. 戻し手順（即時1手順ロールバック＋完全クリーンアップ）

### (A) 即時ロールバック（1手順）
- **PWA 側**: `main` 未マージなら何もしなくてよい（Draft PR を閉じるだけ）。マージ済みなら `git revert <commit>` 1手順で `main` を戻す。
- **GAS 側**: テスト用 `/exec` デプロイのみならアーカイブ停止だけで完了。既存の本番デプロイを更新していた場合は「デプロイを管理」→ 鉛筆アイコン → **直前のバージョン番号へ切り替えて「デプロイ」**の1手順で Web API を即時復旧できます。
- > [!NOTE]
  > **デプロイを直前バージョンへ戻しても、エディタ上に保存されたコードは残り、時間主導トリガー（タイマー）やエディタ手動実行から参照され得ます。** テスト中止や完全撤回時は、必ず下の **(B) 完全クリーンアップ** でエディタ上の `作業層.js` と `API.js` の追記2か所も削除してください。

### (B) 完全クリーンアップ（テスト痕跡も含めて元に戻す場合）
1. **エディタ上のコード削除**:
   - `API.js` から追記した2か所（`ACTIONS` の `wk_*` 10行、`doPost` の `wkHandlePost_` 3行）を削除して保存。
   - スクリプトファイル `作業層.js` を削除して保存。
2. **テスト用デプロイ停止・OAuth 登録解除**:
   - 「デプロイを管理」からテスト用 `/exec` デプロイをアーカイブ。
   - Google Cloud Console の OAuth「承認済みの JavaScript 生成元」から `http://localhost:8080` を削除（追加していた場合）。
3. **スクリプトプロパティ削除**:
   - プロジェクトの設定 → スクリプトプロパティから以下を削除:
     - `WORK_SHEET_ID`, `WORK_ROOT_FOLDER_ID`, `WORK_PROGRESS_FOLDER_ID`, `WORK_MEMORY_FOLDER_ID`
     - `WORK_GLOBAL_STOP`, `WORK_OVERDUE_NOTIFIED`, `WORK_UNIT_FAILS`
     - `WORK_KEY_*`（発行したAI鍵すべて）、`WORK_GATE_META_*`（残っている場合）
4. **スプレッドシート・Drive の片付け（不要な場合）**:
   - Drive `AI管理/作業層/` フォルダ（配下のスプレッドシート「作業層_台帳」・`進捗/`・`記憶/` を含む）をゴミ箱へ移動。
   - ※ 既存機能はこれらを参照しないため、残置しても既存処理には影響しません。
