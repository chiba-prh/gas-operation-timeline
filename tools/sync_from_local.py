"""手元で動いている版から、このリポジトリへ公開用にコピーする（社内情報を隠してから）。

viewer/ はこのリポジトリが本体（ここで直して clasp push する）。gas-app/ と windows/ は、
実際に使っている場所（スキルのフォルダ・tools のフォルダ）からコピーする。

使い方（リポジトリのフォルダで）:
    python tools/sync_from_local.py          # コピー → 置き換え → デモ作成 → 漏れチェック
    python tools/sync_from_local.py --check  # 漏れチェックだけ

コピー元・置き換えルール・禁止語は local/sanitize.json（Git に入れない）に書く。
漏れチェックに引っかかったら、ファイル名と行番号だけを出して止まる（中身は表示しない）。
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CONFIG = REPO / "local" / "sanitize.json"
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
TEXT_SUFFIXES = {".gs", ".html", ".js", ".py", ".pyw", ".ps1", ".json", ".md", ".txt", ".cmd", ".yml", ".gitignore"}
# どの環境でも漏らしたくない形（メールは example ドメインだけ許可）
GENERIC_PATTERNS = [
    r"[A-Za-z0-9._%+-]+@(?!example\.(?:com|invalid|org)\b)[A-Za-z0-9-]+\.[A-Za-z0-9.-]+",
    r"AKfyc[A-Za-z0-9_-]{20,}",                      # Apps Script のデプロイID
    r"\b1[A-Za-z0-9_-]{42,}\b",                      # Google ドライブのファイルID
    r"chat\.googleapis\.com/v1/spaces/(?!SPACE_ID)", # Chat Webhook
    r"C:\\\\?Users\\\\?(?!YOU\b)[A-Za-z]",           # 個人のPCのパス
]


def load_config() -> dict:
    if not CONFIG.exists():
        sys.exit("local/sanitize.json がありません（README の「更新のしかた」参照）。")
    return json.loads(CONFIG.read_text(encoding="utf-8"))


def sanitize(text: str, rules: list[list[str]]) -> str:
    for pattern, replacement in rules:
        text = re.sub(pattern, replacement, text)
    return text


def copy_sources(config: dict) -> None:
    for source, target in config["files"].items():
        src, dst = Path(source), REPO / target
        dst.parent.mkdir(parents=True, exist_ok=True)
        raw = src.read_bytes()
        bom = raw.startswith(b"\xef\xbb\xbf")
        text = sanitize(raw.decode("utf-8-sig"), config["replace"])
        # PowerShell 5 のため .ps1 は BOM 付き UTF-8 を保つ
        dst.write_bytes((b"\xef\xbb\xbf" if bom or dst.suffix == ".ps1" else b"") + text.encode("utf-8"))


def demo_events() -> list[dict]:
    base = datetime.now().replace(hour=9, minute=2, second=0, microsecond=0) - timedelta(days=1)
    people = [("yamada@example.com", "山田さん"), ("sato@example.com", "佐藤さん")]
    script = [
        (0, 0, "access", "トップ"), (0, 1, "op", "一覧で「今週」を表示"), (0, 2, "op", "「対応済み」にした"),
        (0, 3, "op", "「ファイルを開く」を押した"), (0, 5, "op", "「対応済み」にした"), (0, 6, "op", "「設定」タブを表示"),
        (1, 40, "access", "トップ"), (1, 41, "op", "「通知設定」タブを表示"), (1, 43, "op", "通知の設定を保存"),
        (0, 180, "access", "使い方ページ"), (0, 182, "op", "「履歴」タブを表示"), (0, 183, "op", "一覧を印刷"),
        (1, 60 * 24 + 15, "access", "トップ"), (1, 60 * 24 + 16, "op", "データを再取得"), (1, 60 * 24 + 18, "op", "一覧をCSV保存"),
    ]
    events = []
    for person, minutes, kind, label in script:
        email, name = people[person]
        events.append({"t": (base + timedelta(minutes=minutes)).strftime("%Y/%m/%d %H:%M:%S"),
                       "email": email, "name": name, "kind": kind, "label": label})
    return sorted(events, key=lambda event: event["t"])


def build_demo() -> None:
    html = (REPO / "viewer" / "Timeline.html").read_text(encoding="utf-8")
    events = demo_events()
    for event in events:
        event["app"] = "stock" if event["email"].startswith("yamada") else "orders"
    data = json.dumps({"generatedAt": datetime.now().strftime("%Y/%m/%d %H:%M:%S"), "days": 30, "selectedApp": "",
                       "apps": [{"key": "stock", "name": "在庫管理"}, {"key": "orders", "name": "受注管理"}],
                       "status": [{"key": "stock", "ok": True}, {"key": "orders", "ok": True}],
                       "demo": True, "events": events}, ensure_ascii=False).replace("<", "\\u003c")
    html = html.replace("<?!= dataJson ?>", data)
    demo = REPO / "docs" / "demo.html"
    demo.parent.mkdir(exist_ok=True)
    demo.write_text(html, encoding="utf-8")
    if Path(CHROME).exists():
        subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--window-size=1000,1250",
                        "--screenshot=" + str(REPO / "docs" / "timeline.png"), demo.as_uri()],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60, check=False)


def publishable_files() -> list[Path]:
    """Git に入る（.gitignore で除外されない）ファイルだけ。"""
    out = subprocess.run(["git", "ls-files", "-co", "--exclude-standard"], cwd=REPO, capture_output=True, text=True, check=True)
    return [REPO / line for line in out.stdout.splitlines() if line]


def leak_check(config: dict) -> int:
    patterns = [re.compile(p) for p in GENERIC_PATTERNS] + [re.compile(p, re.I) for p in config.get("deny", [])]
    hits = 0
    for path in publishable_files():
        if not path.is_file():
            continue
        if path.suffix.lower() not in TEXT_SUFFIXES and path.name != ".gitignore":
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8-sig", errors="replace").splitlines(), 1):
            if any(p.search(line) for p in patterns):
                print(f"要確認: {path.relative_to(REPO)}:{number}")
                hits += 1
    print("漏れチェック: " + ("問題なし" if not hits else f"{hits}行が引っかかりました（公開しないでください）"))
    return hits


if __name__ == "__main__":
    cfg = load_config()
    if "--check" not in sys.argv:
        copy_sources(cfg)
        build_demo()
    sys.exit(1 if leak_check(cfg) else 0)
