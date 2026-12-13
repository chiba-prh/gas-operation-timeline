"""GAS Webアプリのアクセス・操作を見張り、新しい記録が来たら Windows のトーストを出す（全プロジェクト共通）。

・apps.json に並べたアプリごとに、アクセスログ／操作ログ（スプレッドシート）の行数を1分ごとに見る。
・増えた分を人ごとに1件のトーストにまとめる。クリックすると、そのアプリの「操作の流れ」が Chrome で開く
  （gas-timeline:<key> プロトコル → open.pyw）。
・起動直後や新しく足したアプリは、今ある行を既読扱いにする（過去分は通知しない）。二重起動はしない。
・扱うのは職員の名前と操作名だけ。エラーは種類だけ errors.txt に残す。
"""
from __future__ import annotations

import ctypes
import json
import os
import subprocess
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
APPS = ROOT / "apps.json"
STATE = ROOT / "state.json"
ERROR_LOG = ROOT / "errors.txt"
TOAST_PS1 = ROOT / "toast.ps1"
TOKEN_PATH = Path(os.environ.get("GAS_TIMELINE_GOOGLE_TOKEN", str(Path(__file__).resolve().parent / "token.json")))
INTERVAL_SECONDS = 60
MAX_TOASTS_PER_ROUND = 3


def single_instance() -> bool:
    ctypes.windll.kernel32.CreateMutexW(None, False, "Local\\gas_timeline_toast_watch")
    return ctypes.windll.kernel32.GetLastError() != 183  # ERROR_ALREADY_EXISTS


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def note_error(where: str, error: Exception) -> None:
    try:
        with ERROR_LOG.open("a", encoding="utf-8") as handle:
            handle.write(time.strftime("%Y/%m/%d %H:%M:%S") + " " + where + " " + type(error).__name__ + "\n")
    except OSError:
        pass


def sheets_service():
    from google.auth.transport.requests import Request
    from google.oauth2.credentials import Credentials
    from googleapiclient.discovery import build

    credentials = Credentials.from_authorized_user_file(str(TOKEN_PATH))
    if not credentials.valid:
        credentials.refresh(Request())
    return build("sheets", "v4", credentials=credentials, cache_discovery=False)


def read_rows(service, spreadsheet_id: str, range_name: str) -> list[list[str]]:
    try:
        return service.spreadsheets().values().get(spreadsheetId=spreadsheet_id, range=range_name).execute().get("values", [])
    except Exception as error:  # 操作ログのシートがまだ無いアプリもある
        if "Unable to parse range" in str(error):
            return []
        raise


def toast(app: dict, title: str, body: str) -> None:
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as handle:
        json.dump({"title": title, "body": body, "launch": "gas-timeline:" + app["key"]}, handle, ensure_ascii=False)
        path = handle.name
    try:
        subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(TOAST_PS1), path],
                       creationflags=0x08000000, timeout=30, check=False)  # CREATE_NO_WINDOW
    finally:
        Path(path).unlink(missing_ok=True)


def describe(app: dict, new_access: list, new_ops: list) -> list[tuple[str, str]]:
    """人ごとに1件のトーストにまとめる。"""
    names = {k.lower(): v for k, v in (app.get("staffNames") or {}).items()}
    top = set(app.get("topScreens") or ["一覧", "トップ"])
    people: dict[str, dict] = {}

    def add(who: str, text: str, at: str) -> None:
        entry = people.setdefault(who, {"items": [], "last": ""})
        entry["items"].append(text)
        entry["last"] = max(entry["last"], at)

    for row in new_access:
        email = (row[1] if len(row) > 1 else "").strip().lower()
        if email:
            screen = row[2] if len(row) > 2 and row[2] else ""
            add(names.get(email) or email.split("@")[0], "開いた" if not screen or screen in top else "「" + screen + "」を開いた", row[0] if row else "")
    for row in new_ops:
        email = (row[1] if len(row) > 1 else "").strip().lower()
        label = row[3] if len(row) > 3 else ""
        if email and label:
            who = (row[2] if len(row) > 2 and row[2] else "") or names.get(email) or email.split("@")[0]
            add(who, label, row[0] if row else "")
    toasts = []
    for who, entry in people.items():
        items = entry["items"]
        body = items[-1] + (f"（ほか{len(items) - 1}件）" if len(items) > 1 else "")
        clock = entry["last"][11:16] if len(entry["last"]) >= 16 else ""
        title = f"{who} → {app.get('name', app['key'])}" + (f"  {clock}" if clock else "")
        toasts.append((title, body + "\nクリックで操作の流れを開く"))
    return toasts


def check_once(service, apps: list[dict], state: dict) -> None:
    for app in apps:
        if not app.get("enabled", True) or not app.get("spreadsheetId"):
            continue
        try:
            access = read_rows(service, app["spreadsheetId"], "'アクセスログ'!A2:C")
            ops = read_rows(service, app["spreadsheetId"], "'操作ログ'!A2:D")
        except Exception as error:
            note_error(app["key"], error)
            continue
        counts = {"access": len(access), "ops": len(ops)}
        before = state.get(app["key"])
        if before is not None:
            new_access = access[before["access"]:] if counts["access"] >= before["access"] else []
            new_ops = ops[before["ops"]:] if counts["ops"] >= before["ops"] else []
            for title, body in describe(app, new_access, new_ops)[:MAX_TOASTS_PER_ROUND]:
                toast(app, title, body)
        state[app["key"]] = counts


def main() -> None:
    if not single_instance():
        return
    state = read_json(STATE, {})
    failures = 0
    while True:
        try:
            apps = read_json(APPS, [])  # 毎回読み直すので、アプリを足しても再起動は不要
            check_once(sheets_service(), apps, state)
            STATE.write_text(json.dumps(state), encoding="utf-8")
            failures = 0
        except Exception as error:  # 認証・通信の一時的な失敗。少し待って続ける。
            failures += 1
            note_error("all", error)
        time.sleep(INTERVAL_SECONDS * min(1 + failures, 10))


if __name__ == "__main__":
    main()
