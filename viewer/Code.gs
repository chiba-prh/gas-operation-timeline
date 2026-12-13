// ===== 操作の流れ（管理画面） =====
// 複数の GAS Web アプリのアクセスログ・操作ログを読み、アプリごとのタブで時系列に見せる。
// 見られるのは、このスクリプトをデプロイした本人（オーナー）だけ。
// アプリの一覧は Config.gs の VIEWER_APPS（Config.example.gs 参照）。
// 画面を良くしたいときはこのプロジェクトだけ更新すれば、全アプリ分に反映される。

const VIEWER = Object.freeze({
  DAYS: 30,                  // 表示する日数（URL の ?days= で変えられる。最大 180）
  accessSheet: 'アクセスログ', // A:日時 B:アカウント C:画面
  operationSheet: '操作ログ',  // A:日時 B:アカウント C:名前 D:操作
});

function doGet(e) {
  if (!isViewerOwner_()) {
    return HtmlService.createHtmlOutput('<p style="font-family:sans-serif;padding:24px">このページは管理者だけが見られます。</p>')
      .setTitle('操作の流れ');
  }
  const params = (e && e.parameter) || {};
  const days = Math.min(Math.max(Number(params.days) || VIEWER.DAYS, 1), 180);
  const template = HtmlService.createTemplateFromFile('Timeline');
  template.dataJson = JSON.stringify(buildViewerData_(days, String(params.app || ''))).replace(/</g, '\\u003c');
  return template.evaluate().setTitle('操作の流れ').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// デプロイした本人だけ（メールを書かずに済むよう、実行ユーザー＝オーナーと比べる）。
function isViewerOwner_() {
  const active = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  const owner = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
  return Boolean(active) && active === owner;
}

function viewerApps_() {
  return (typeof VIEWER_APPS !== 'undefined' && Array.isArray(VIEWER_APPS) ? VIEWER_APPS : [])
    .filter(app => app && /^[A-Za-z0-9_-]{1,40}$/.test(String(app.key || '')) && app.spreadsheetId);
}

function buildViewerData_(days, selectedApp) {
  const since = Utilities.formatDate(new Date(Date.now() - days * 86400000), 'Asia/Tokyo', 'yyyy/MM/dd');
  const apps = viewerApps_();
  const events = [], status = [];
  apps.forEach(app => {
    try {
      const ranges = ["'" + VIEWER.accessSheet + "'!A2:C", "'" + VIEWER.operationSheet + "'!A2:D"];
      const result = Sheets.Spreadsheets.Values.batchGet(app.spreadsheetId, {ranges});
      const values = (result.valueRanges || []).map(range => range.values || []);
      viewerEvents_(app, values[0] || [], values[1] || [], since).forEach(event => events.push(event));
      status.push({key: app.key, ok: true});
    } catch (error) {
      // 操作ログのシートがまだ無い場合は、アクセスログだけ読み直す
      try {
        const access = Sheets.Spreadsheets.Values.get(app.spreadsheetId, "'" + VIEWER.accessSheet + "'!A2:C").values || [];
        viewerEvents_(app, access, [], since).forEach(event => events.push(event));
        status.push({key: app.key, ok: true});
      } catch (readError) {
        status.push({key: app.key, ok: false});
      }
    }
  });
  events.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  return {
    generatedAt: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss'),
    days, selectedApp,
    apps: apps.map(app => ({key: app.key, name: String(app.name || app.key)})),
    status, events,
  };
}

function viewerEvents_(app, accessRows, operationRows, since) {
  const names = {};
  Object.keys(app.staffNames || {}).forEach(email => { names[email.toLowerCase()] = app.staffNames[email]; });
  const top = new Set(app.topScreens || ['トップ', '一覧']);
  const cell = (row, index) => String(row && row[index] != null ? row[index] : '').trim();
  const recent = at => at.slice(0, 10) >= since;
  const events = [];
  accessRows.forEach(row => {
    const at = cell(row, 0), email = cell(row, 1).toLowerCase(), screen = cell(row, 2);
    if (at && email && recent(at)) {
      events.push({app: app.key, t: at, email, name: names[email] || '', kind: 'access', label: !screen || top.has(screen) ? '' : screen});
    }
  });
  operationRows.forEach(row => {
    const at = cell(row, 0), email = cell(row, 1).toLowerCase(), label = cell(row, 3);
    if (at && email && label && recent(at)) {
      events.push({app: app.key, t: at, email, name: cell(row, 2) || names[email] || '', kind: 'op', label});
    }
  });
  return events;
}
