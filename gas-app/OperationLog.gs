// ===== 操作ログ（gas-access-notify スキルのテンプレート） =====
// AccessNotify.gs と一緒に使う（ACCESS_NOTIFY の設定・アクセスログのスプレッドシートを共有する）。
// 「操作の流れ」の画面は各アプリには置かない。共通の管理画面（gas-operation-timeline の viewer）が
// 全アプリのログをタブで見せる。ここでは記録と Chat 通知（管理画面へのリンク付き）だけをする。
// 1) 下の OPERATION_LOG を書き換える（VIEWER_URL・APP_KEY・OPERATIONS）。
// 2) 画面のボタンに data-op="コード" を付け、OperationLogClient.html の <script> を画面に入れる。
// 記録・通知するのは「日時・アカウント・名前・操作名（固定文言）」だけ。ファイル名や顧客データは載せない。

const OPERATION_LOG = Object.freeze({
  // 共通の管理画面（操作の流れ）の exec URL。'' なら Chat 通知にリンクを付けない。
  VIEWER_URL: '',
  // 管理画面の Config.gs（VIEWER_APPS）に登録した key。リンクはこのアプリのタブを開く。
  APP_KEY: '',
  // 画面の data-op="コード" → 記録する文言。載っていないコードは記録しない。
  OPERATIONS: Object.freeze({
    // tab_list: '「一覧」タブを表示',
    // open_excel: '「Excelを開く」を押した',
    // save_settings: '設定を保存',
  }),
  // Chat にも通知する操作のコード。null なら全部（既定）。例：['save_settings']（画面の切替などは記録だけにする）
  CHAT_OPERATIONS: null,
  // 以下は通常変更しない
  sheetName: '操作ログ',
  headers: ['日時', 'アカウント', '名前', '操作'],
  readyProperty: 'OPERATION_LOG_SHEET_READY',
  lastErrorProperty: 'OPERATION_LOG_LAST_ERROR',
});

// 画面から（google.script.run、返事は待たない）呼ばれる。
function recordUserOperation(code) {
  const label = OPERATION_LOG.OPERATIONS[String(code || '')];
  if (!label) return {recorded: false};
  const email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase() || '不明';
  if (email === ACCESS_NOTIFY.ADMIN_EMAIL) return {recorded: false};
  const at = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
  const name = ACCESS_NOTIFY.STAFF_NAMES[email] || '';
  const chatCodes = OPERATION_LOG.CHAT_OPERATIONS;
  if (!chatCodes || chatCodes.indexOf(String(code)) >= 0) {
    try { notifyOperationToChat_(at, email, name, label); } catch (chatError) { console.error('操作通知に失敗しました。'); }
  }
  if (!ACCESS_NOTIFY.LOG_ENABLED) return {recorded: false};
  try {
    const spreadsheetId = ensureAccessLogSpreadsheet_();
    ensureOperationLogSheet_(spreadsheetId);
    Sheets.Spreadsheets.Values.append({values: [[at, email, name, label]]}, spreadsheetId,
      "'" + OPERATION_LOG.sheetName + "'!A1", {valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS'});
  } catch (error) {
    PropertiesService.getScriptProperties().setProperty(OPERATION_LOG.lastErrorProperty,
      JSON.stringify({at: at, category: accessLogErrorCategory_(error)}));
    console.error('操作ログの記録に失敗しました。');
    return {recorded: false};
  }
  return {recorded: true};
}

function notifyOperationToChat_(at, email, name, label) {
  const url = PropertiesService.getScriptProperties().getProperty(ACCESS_NOTIFY.chatWebhookProperty) || '';
  if (!isAccessChatWebhook_(url)) return;
  const text = '【操作通知】' + (name || email) + ' → ' + ACCESS_NOTIFY.APP_NAME + '\n'
    + '誰が：' + (name ? name + '（' + email + '）' : email) + '\n'
    + '操作：' + label + '\n'
    + '日時：' + at + operationTimelineLinkLine_();
  const response = UrlFetchApp.fetch(url, {method: 'post', contentType: 'application/json',
    payload: JSON.stringify({text: text}), muteHttpExceptions: true, followRedirects: false});
  if (response.getResponseCode() >= 300) throw new Error('Chat通知の応答が異常です：' + response.getResponseCode());
}

// Chat 通知の最後に付ける1行（URL 未設定なら空）。AccessNotify.gs のアクセス通知からも使う。
function operationTimelineLinkLine_() {
  if (!OPERATION_LOG.VIEWER_URL) return '';
  return '\n流れを見る：' + OPERATION_LOG.VIEWER_URL + (OPERATION_LOG.APP_KEY ? '?app=' + encodeURIComponent(OPERATION_LOG.APP_KEY) : '');
}

// アクセスログと同じスプレッドシートに「操作ログ」シートを1回だけ足す（シートが替わったら確認し直す）。
function ensureOperationLogSheet_(spreadsheetId) {
  const properties = PropertiesService.getScriptProperties();
  if (properties.getProperty(OPERATION_LOG.readyProperty) === spreadsheetId) return;
  const hasSheet = function () {
    return (Sheets.Spreadsheets.get(spreadsheetId, {fields: 'sheets.properties.title'}).sheets || [])
      .some(function (item) { return item.properties.title === OPERATION_LOG.sheetName; });
  };
  if (!hasSheet()) {
    try {
      Sheets.Spreadsheets.batchUpdate({requests: [{addSheet: {properties: {title: OPERATION_LOG.sheetName,
        gridProperties: {frozenRowCount: 1}}}}]}, spreadsheetId);
      Sheets.Spreadsheets.Values.update({values: [OPERATION_LOG.headers]}, spreadsheetId,
        "'" + OPERATION_LOG.sheetName + "'!A1", {valueInputOption: 'RAW'});
    } catch (error) {
      if (!hasSheet()) throw error; // 同時に別の人が足した場合はそのまま
    }
  }
  properties.setProperty(OPERATION_LOG.readyProperty, spreadsheetId);
}

// 管理者用（clasp run）：操作ログの状態（日時と分類だけ）
function getOperationLogStatus() {
  requireAccessNotifyAdmin_();
  const p = PropertiesService.getScriptProperties();
  return {
    operations: Object.keys(OPERATION_LOG.OPERATIONS).length,
    viewerLink: operationTimelineLinkLine_().replace(/^\n流れを見る：/, ''),
    sheetReady: Boolean(p.getProperty(OPERATION_LOG.readyProperty)),
    lastError: JSON.parse(p.getProperty(OPERATION_LOG.lastErrorProperty) || 'null'),
  };
}
