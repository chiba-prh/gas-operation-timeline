// ===== アクセス記録＋Google Chat 通知（gas-access-notify スキルのテンプレート） =====
// 使い方：doGet(e) の先頭で
//   try { recordWebAppAccess_(e); } catch (err) { console.error('アクセス記録に失敗しました。'); }
// を呼ぶ。下の ACCESS_NOTIFY の APP_NAME・ADMIN_EMAIL・STAFF_NAMES・screenOf を案件ごとに書き換える。
// 記録・通知するのは「日時・アカウント・アプリ名・画面名」だけ。ファイル名や顧客データは載せない。

const ACCESS_NOTIFY = Object.freeze({
  APP_NAME: '◯◯システム',                 // 通知に出すアプリ名
  APP_DETAIL: '',                          // 補足（例：'在庫の期限管理'）。不要なら ''
  ADMIN_EMAIL: 'admin@example.com', // このアカウントのアクセスは記録も通知もしない
  LOG_ENABLED: true,                       // false にするとスプレッドシート記録なし（Chat 通知だけ）
  STAFF_NAMES: Object.freeze({
    // 'yamada@example.com': '山田さん',
  }),
  // e.parameter から「開いた画面」の名前を決める
  screenOf: function (e) {
    const p = (e && e.parameter) || {};
    return p.page ? String(p.page) : 'トップ';
  },
  // 以下は通常変更しない
  sheetName: 'アクセスログ',
  headers: ['アクセス日時', 'アカウント', '画面'],
  logIdProperty: 'ACCESS_LOG_SPREADSHEET_ID',
  previousIdProperty: 'ACCESS_LOG_PREVIOUS_SPREADSHEET_ID',
  lastErrorProperty: 'ACCESS_LOG_LAST_ERROR',
  lastSuccessProperty: 'ACCESS_LOG_LAST_SUCCESS_AT',
  chatWebhookProperty: 'ACCESS_NOTIFY_CHAT_WEBHOOK',
});

function recordWebAppAccess_(e) {
  const email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase() || '不明';
  if (email === ACCESS_NOTIFY.ADMIN_EMAIL) return;
  const accessedAt = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
  const screen = ACCESS_NOTIFY.screenOf(e);
  try { notifyAccessToChat_(accessedAt, email, screen); } catch (chatError) { console.error('アクセス通知に失敗しました。'); }
  if (!ACCESS_NOTIFY.LOG_ENABLED) return;
  const properties = PropertiesService.getScriptProperties();
  let spreadsheetId = ensureAccessLogSpreadsheet_();
  try {
    appendAccessLogRow_(spreadsheetId, [accessedAt, email, screen]);
  } catch (error) {
    const category = accessLogErrorCategory_(error);
    properties.setProperty(ACCESS_NOTIFY.lastErrorProperty, JSON.stringify({at: accessedAt, category: category}));
    if (category !== 'permission') throw error;
    // GCP プロジェクトを切り替えると、以前アプリが作ったシートに drive.file で書けなくなる。新しいシートへ移す。
    spreadsheetId = replaceAccessLogSpreadsheet_(spreadsheetId);
    appendAccessLogRow_(spreadsheetId, [accessedAt, email, screen]);
  }
  properties.setProperty(ACCESS_NOTIFY.lastSuccessProperty, accessedAt);
}

// ---------- Chat 通知 ----------
function notifyAccessToChat_(accessedAt, email, screen) {
  const url = PropertiesService.getScriptProperties().getProperty(ACCESS_NOTIFY.chatWebhookProperty) || '';
  if (!isAccessChatWebhook_(url)) return;
  const name = ACCESS_NOTIFY.STAFF_NAMES[email] || '';
  const app = ACCESS_NOTIFY.APP_NAME + (ACCESS_NOTIFY.APP_DETAIL ? '（' + ACCESS_NOTIFY.APP_DETAIL + '）' : '');
  const text = '【アクセス通知】' + (name || email) + ' → ' + ACCESS_NOTIFY.APP_NAME + '\n'
    + '誰が：' + (name ? name + '（' + email + '）' : email) + '\n'
    + 'アプリ：' + app + '\n'
    + '開いた画面：' + screen + '\n'
    + '日時：' + accessedAt
    + (typeof operationTimelineLinkLine_ === 'function' ? operationTimelineLinkLine_() : ''); // OperationTimeline.gs があれば「流れを見る」リンク
  const response = UrlFetchApp.fetch(url, {method: 'post', contentType: 'application/json',
    payload: JSON.stringify({text: text}), muteHttpExceptions: true, followRedirects: false});
  if (response.getResponseCode() >= 300) throw new Error('Chat通知の応答が異常です：' + response.getResponseCode());
}

function isAccessChatWebhook_(url) {
  return /^https:\/\/chat\.googleapis\.com\/v1\/spaces\/[A-Za-z0-9_-]+\/messages\?/.test(url)
    && /[?&]key=[^&]+/.test(url) && /[?&]token=[^&]+/.test(url);
}

function requireAccessNotifyAdmin_() {
  const email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (email !== ACCESS_NOTIFY.ADMIN_EMAIL) throw new Error('この操作は管理者のみ利用できます。');
}

// 管理者用（clasp run）：Webhook を設定（'' で解除）
function configureAccessChatWebhook(url) {
  requireAccessNotifyAdmin_();
  const value = String(url || '').trim();
  const properties = PropertiesService.getScriptProperties();
  if (!value) { properties.deleteProperty(ACCESS_NOTIFY.chatWebhookProperty); return {configured: false}; }
  if (!isAccessChatWebhook_(value)) throw new Error('Chat Webhook の形式ではありません。');
  properties.setProperty(ACCESS_NOTIFY.chatWebhookProperty, value);
  return {configured: true};
}

// 管理者用（clasp run）：テスト通知を1通送る
function sendAccessChatTest() {
  requireAccessNotifyAdmin_();
  const now = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
  notifyAccessToChat_(now, 'テスト送信', '通知テスト');
  return {sent: true};
}

// ---------- スプレッドシート記録 ----------
function appendAccessLogRow_(spreadsheetId, row) {
  Sheets.Spreadsheets.Values.append({values: [row]}, spreadsheetId, "'" + ACCESS_NOTIFY.sheetName + "'!A1",
    {valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS'});
}

function accessLogErrorCategory_(error) {
  const text = String(error && error.message || error || '');
  if (/permission|403|404|not found|forbidden|権限/i.test(text)) return 'permission';
  if (/quota|rate|429/i.test(text)) return 'quota';
  return 'other';
}

function ensureAccessLogSpreadsheet_() {
  const properties = PropertiesService.getScriptProperties();
  let spreadsheetId = properties.getProperty(ACCESS_NOTIFY.logIdProperty);
  if (spreadsheetId) return spreadsheetId;
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    spreadsheetId = properties.getProperty(ACCESS_NOTIFY.logIdProperty);
    if (spreadsheetId) return spreadsheetId;
    spreadsheetId = Drive.Files.create({name: ACCESS_NOTIFY.APP_NAME + '_アクセスログ',
      mimeType: 'application/vnd.google-apps.spreadsheet'}, null, {fields: 'id'}).id;
    const sheetId = Sheets.Spreadsheets.get(spreadsheetId, {fields: 'sheets.properties.sheetId'}).sheets[0].properties.sheetId;
    Sheets.Spreadsheets.batchUpdate({requests: [{updateSheetProperties: {properties: {sheetId: sheetId,
      title: ACCESS_NOTIFY.sheetName, gridProperties: {frozenRowCount: 1}}, fields: 'title,gridProperties.frozenRowCount'}}]}, spreadsheetId);
    Sheets.Spreadsheets.Values.update({values: [ACCESS_NOTIFY.headers]}, spreadsheetId,
      "'" + ACCESS_NOTIFY.sheetName + "'!A1", {valueInputOption: 'RAW'});
    properties.setProperty(ACCESS_NOTIFY.logIdProperty, spreadsheetId);
    return spreadsheetId;
  } finally {
    lock.releaseLock();
  }
}

// 書けなくなった古いシートの行（読み取りはできる）を新しいシートへコピーして切り替える
function replaceAccessLogSpreadsheet_(brokenId) {
  const properties = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let rows = [];
  try {
    const currentId = properties.getProperty(ACCESS_NOTIFY.logIdProperty);
    if (currentId && currentId !== brokenId) return currentId;
    try {
      rows = brokenId ? (Sheets.Spreadsheets.Values.get(brokenId, "'" + ACCESS_NOTIFY.sheetName + "'!A2:C").values || []) : [];
    } catch (readError) { rows = []; }
    properties.deleteProperty(ACCESS_NOTIFY.logIdProperty);
    if (brokenId) properties.setProperty(ACCESS_NOTIFY.previousIdProperty, brokenId);
  } finally {
    lock.releaseLock();
  }
  const newId = ensureAccessLogSpreadsheet_();
  if (rows.length) {
    Sheets.Spreadsheets.Values.append({values: rows.map(function (r) { return [String(r[0] || ''), String(r[1] || ''), String(r[2] || '')]; })},
      newId, "'" + ACCESS_NOTIFY.sheetName + "'!A1", {valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS'});
  }
  return newId;
}

// 管理者用（clasp run）：今のシートに書けるか確かめ、書けなければ新しいシートへ移す
function repairAccessLogSpreadsheet() {
  requireAccessNotifyAdmin_();
  const spreadsheetId = PropertiesService.getScriptProperties().getProperty(ACCESS_NOTIFY.logIdProperty);
  if (spreadsheetId) {
    try {
      Sheets.Spreadsheets.Values.update({values: [ACCESS_NOTIFY.headers]}, spreadsheetId,
        "'" + ACCESS_NOTIFY.sheetName + "'!A1", {valueInputOption: 'RAW'});
      return {repaired: false, writable: true, url: 'https://docs.google.com/spreadsheets/d/' + spreadsheetId + '/edit'};
    } catch (error) {
      if (accessLogErrorCategory_(error) !== 'permission') return {repaired: false, writable: false, category: accessLogErrorCategory_(error)};
    }
  }
  const newId = replaceAccessLogSpreadsheet_(spreadsheetId);
  return {repaired: true, url: 'https://docs.google.com/spreadsheets/d/' + newId + '/edit'};
}

// 管理者用（clasp run）：記録の状態（日時と分類だけ）
function getAccessLogStatus() {
  requireAccessNotifyAdmin_();
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty(ACCESS_NOTIFY.logIdProperty);
  return {
    url: id ? 'https://docs.google.com/spreadsheets/d/' + id + '/edit' : '',
    lastSuccess: p.getProperty(ACCESS_NOTIFY.lastSuccessProperty) || '',
    lastError: JSON.parse(p.getProperty(ACCESS_NOTIFY.lastErrorProperty) || 'null'),
    chatConfigured: isAccessChatWebhook_(p.getProperty(ACCESS_NOTIFY.chatWebhookProperty) || ''),
  };
}
