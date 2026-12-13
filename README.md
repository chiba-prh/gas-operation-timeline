# 操作の流れ（GAS 操作タイムライン）

Google Apps Script（GAS）で作った社内 Web アプリについて、**「誰が・いつ・どんな順で操作したか」** を見える化する仕組みです。

- 開いた・ボタンを押した、を Google Chat に通知します（通知には「流れを見る」リンクが付きます）。
- 記録はスプレッドシートに残ります（アクセスログ／操作ログ）。
- **1つの管理画面**で、複数のアプリの操作を時系列（線と○）で見られます。アプリはタブで切り替えます。
- Windows を使っている場合は、新しい操作をトーストで知らせます。トーストをクリックすると Chrome で管理画面が開きます。

![操作の流れ（架空データ）](docs/timeline.png)

架空データの見本：[docs/demo.html](docs/demo.html)（ダウンロードしてブラウザで開くと、タブや絞り込みを試せます）

---

## 構成

```mermaid
flowchart LR
  subgraph APPS["各アプリ（GAS Webアプリ）"]
    A1["アプリA<br>AccessNotify.gs<br>OperationLog.gs"]
    A2["アプリB<br>（同じ部品）"]
  end
  U(["利用者"]) -->|開く・ボタンを押す| A1
  U --> A2
  A1 -->|1行追記| S1[("スプレッドシート<br>アクセスログ／操作ログ")]
  A2 --> S2[("スプレッドシート")]
  A1 -->|Webhook| CHAT["Google Chat<br>通知＋「流れを見る」リンク"]
  A2 --> CHAT
  S1 --> V["管理画面 viewer<br>（GAS Webアプリ・1つだけ）<br>アプリごとのタブ"]
  S2 --> V
  CHAT -->|リンク ?app=キー| V
  subgraph PC["管理者のWindows PC"]
    W["watch.pyw<br>1分ごとに行数を確認"] --> T["Windows トースト"]
    T -->|クリック<br>gas-timeline:キー| C["Chrome"]
  end
  S1 -.読む.-> W
  S2 -.読む.-> W
  C --> V
```

### ステップで見ると

1. **記録する（各アプリ）**：利用者がアプリを開く／`data-op` の付いたボタンを押すと、アプリが「日時・アカウント・名前・操作名」をスプレッドシートに1行足し、Google Chat に通知します。
2. **見る（管理画面）**：Chat の「流れを見る」リンクを開くと、共通の管理画面（viewer）がそのアプリのタブで開きます。viewer は登録された全アプリのスプレッドシートを読み、人ごと・まとまり（30分あいたら区切り）ごとにカードを作り、線と○で時刻順に並べます。
3. **知らせる（Windows、任意）**：PC の `watch.pyw` が1分ごとに各スプレッドシートの行数を見て、増えた分を人ごとにまとめてトーストを出します。クリックすると `gas-timeline:<キー>` から Chrome で管理画面が開きます。

### 置き場所

| フォルダ | 中身 | どこに入れるか |
|---|---|---|
| `gas-app/` | `AccessNotify.gs`（アクセス記録＋Chat通知）、`OperationLog.gs`（操作記録＋Chat通知）、`OperationLogClient.html`（ボタンの記録） | **各アプリ**にコピー |
| `viewer/` | 管理画面（`Code.gs`・`Timeline.html`・`appsscript.json`）、`Config.example.gs` | **1つだけ**作る独立した GAS プロジェクト |
| `windows/` | `watch.pyw`・`toast.ps1`・`open.pyw`・`install.ps1` | 管理者の PC（任意） |
| `docs/` | 見本（架空データ） | — |
| `tools/` | `sync_from_local.py`（公開用にコピーし、社内情報が残っていないか調べる） | — |

**画面や機能を良くしたいときは `viewer/` だけを直して `clasp push` → `clasp deploy`** すれば、全アプリ分に反映されます。各アプリの部品（記録するだけ）はほとんど変える必要がありません。

### 記録すること・しないこと

- 記録・通知するのは **日時・アカウント・名前・操作名（固定の文言）** だけです。ファイル名・顧客名・金額などは入れない作りにしてください（`OPERATIONS` の文言は固定の日本語にします）。
- 管理者本人の操作は記録も通知もしません。
- 管理画面は、viewer をデプロイした本人（オーナー）だけが見られます。

---

## 入れ方

前提：[clasp](https://github.com/google/clasp)（GAS を手元から push / deploy する CLI）が使えること。

### 1. 管理画面（viewer）を1つ作る

```bash
cd viewer
cp Config.example.gs Config.gs        # 見せるアプリの一覧（Git には入れない）
npx @google/clasp create-script --type standalone --title "操作の流れ" --rootDir .
# create で appsscript.json が初期値に戻るので、Git の版に戻す
git checkout appsscript.json
npx @google/clasp push -f
npx @google/clasp deploy -d "初版"
```

デプロイ後に表示される exec URL を一度開き、スプレッドシートの閲覧を許可します。

### 2. 各アプリに記録の部品を入れる

1. `gas-app/` の3つをアプリにコピーします。
2. `AccessNotify.gs` の `ACCESS_NOTIFY`（アプリ名・管理者メール・職員の表示名・画面名の決め方）を書き換えます。
3. `OperationLog.gs` の `OPERATION_LOG` を書き換えます。
   - `VIEWER_URL`：手順1の exec URL
   - `APP_KEY`：英数字のキー（viewer の `Config.gs` と同じ）
   - `OPERATIONS`：`コード → 記録する文言`
4. `doGet(e)` の先頭に `try { recordWebAppAccess_(e); } catch (err) {}` を足します。
5. `OperationLogClient.html` の `<script>` を画面に入れ、記録したいボタンに `data-op="コード"` を付けます。
6. `appsscript.json` に必要なスコープ（`script.external_request`・`userinfo.email`・`drive.file`）と、高度なサービス Drive v3・Sheets v4 を足します。
7. Google Chat のスペースで Webhook を作り、`clasp run configureAccessChatWebhook` で設定します（URL は秘密。ソースに書かない）。
8. `clasp push` → `clasp deploy`。

### 3. viewer にアプリを登録する

`viewer/Config.gs` の `VIEWER_APPS` に1件足して `clasp push -f` → `clasp deploy -i <viewer のデプロイID>`。

```js
{key: 'stock', name: '在庫管理', spreadsheetId: '<アクセスログのスプレッドシートID>',
 staffNames: {'yamada@example.com': '山田さん'}, topScreens: ['トップ']},
```

### 4. （任意）Windows のトースト

1. Python 3 と `google-api-python-client`・`google-auth` を入れます。
2. スプレッドシートを読める OAuth の `token.json` を `windows/` に置きます（Git には入れない）。
3. `windows/apps.json` を作ります。

```json
[{"key": "stock", "name": "在庫管理", "enabled": true,
  "spreadsheetId": "<スプレッドシートID>",
  "timelineUrl": "<viewer の exec URL>?app=stock",
  "topScreens": ["トップ"], "staffNames": {"yamada@example.com": "山田さん"}}]
```

4. `powershell -ExecutionPolicy Bypass -File windows\install.ps1` を実行します。トーストのクリック先の登録と、サインイン時の自動起動を行い、見張りを起動します。

---

## 更新のしかた（このリポジトリの管理者向け）

- `viewer/` はこのリポジトリが本体です。直したら `clasp push -f` → `clasp deploy -i <ID>` → コミットします。
- `gas-app/` と `windows/` は、実際に使っている場所からコピーします。`python tools/sync_from_local.py` を実行すると、次の4つを行います。
  1. コピーする
  2. 社内情報を置き換える
  3. 見本を作り直す
  4. 漏れをチェックする

  そのあとコミットします。コピー元・置き換えルール・禁止語は `local/sanitize.json`（Git に入れない）に書きます。
- 漏れチェックだけなら `python tools/sync_from_local.py --check`。引っかかったファイルと行番号だけが出ます。

## 気をつけること

- Google Chat のリンクとして押せるのは `https://` だけです。トースト以外からは viewer の URL を使います。
- PowerShell 5 は BOM 無しの UTF-8 を日本語化けで読むため、`.ps1` は BOM 付き UTF-8 で保存しています。
- 各アプリの記録シートは、そのアプリ（の GCP プロジェクト）が作ったものです。GCP プロジェクトを切り替えると書けなくなることがあります。`AccessNotify.gs` は、そのとき新しいシートに移す作りです。
