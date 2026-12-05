"""Puts the running prototype into a demo state (run while app.py is running)."""
import http.cookiejar
import json
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).parent
BASE = "http://localhost:8000/api/machines"
OPENER = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def call(url, body=None):
    req = urllib.request.Request(url, data=json.dumps(body or {}).encode(),
                                 headers={"Content-Type": "application/json"}, method="POST")
    return OPENER.open(req).read()


def post(path, body=None):
    call(BASE + path, body)


# sign in as an engineer (demo faults need that role); uses users.json if you created one
users = json.loads(((ROOT / "users.json") if (ROOT / "users.json").exists() else ROOT / "users.example.json").read_text())
eng = next(u for u in users if u["role"] in ("engineer", "admin"))
call("http://localhost:8000/api/auth/login", {"username": eng["username"], "password": eng["password"]})


for m in ["M1", "M2", "M3", "M4", "M5", "M6"]:
    post(f"/{m}/reset")
post("/M2/inject", {"fault": "bearing", "severity": 0.1, "rate": 0.02})
post("/M5/inject", {"fault": "crack", "severity": 0.2, "rate": 0.02})
post("/M4/inject", {"fault": "leak", "severity": 0.22, "rate": 0})
post("/M3/inject", {"fault": "imbalance", "severity": 0.28, "rate": 0})
print("Demo faults injected: M2 bearing, M5 crack, M4 leak, M3 imbalance. Give it ~40 s.")
time.sleep(0)
