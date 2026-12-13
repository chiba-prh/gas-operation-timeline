"""gas-timeline:<key> が押されたら、apps.json の timelineUrl を Chrome で開く（トーストのクリック先）。"""
import json
import subprocess
import sys
from pathlib import Path

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
key = (sys.argv[1] if len(sys.argv) > 1 else "").split(":", 1)[-1].strip("/ ")
apps = json.loads((Path(__file__).resolve().parent / "apps.json").read_text(encoding="utf-8"))
url = next((app.get("timelineUrl") for app in apps if app.get("key") == key), "")
if url.startswith("https://"):
    subprocess.Popen([CHROME, url])
