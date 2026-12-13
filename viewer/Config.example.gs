// 見せるアプリの一覧。Config.gs という名前でコピーして書き換える（Config.gs は Git に入れない）。
// key       : URL の ?app= に使う英数字（Chat 通知のリンク・トーストのクリック先になる）
// name      : タブに出す名前
// spreadsheetId : そのアプリの「アクセスログ」「操作ログ」シートが入ったスプレッドシートのID
// staffNames: メール → 表示名（「〇〇さん」）。載っていない人はメールの@より前を出す
// topScreens: 「開いた」とだけ出す画面名
const VIEWER_APPS = [
  {
    key: 'sample',
    name: 'サンプル業務システム',
    spreadsheetId: 'SPREADSHEET_ID',
    staffNames: {'yamada@example.com': '山田さん'},
    topScreens: ['トップ'],
  },
];
