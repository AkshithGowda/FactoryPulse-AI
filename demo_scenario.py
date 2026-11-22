"""Puts the running prototype into a demo state (run while app.py is running)."""
import json
import time
import urllib.request

BASE = "http://localhost:8000/api/machines"


def post(path, body=None):
    req = urllib.request.Request(BASE + path, data=json.dumps(body or {}).encode(),
                                 headers={"Content-Type": "application/json"}, method="POST")
    urllib.request.urlopen(req).read()


for m in ["M1", "M2", "M3", "M4", "M5", "M6"]:
    post(f"/{m}/reset")
post("/M2/inject", {"fault": "bearing", "severity": 0.1, "rate": 0.02})
post("/M5/inject", {"fault": "crack", "severity": 0.2, "rate": 0.02})
post("/M4/inject", {"fault": "leak", "severity": 0.22, "rate": 0})
post("/M3/inject", {"fault": "imbalance", "severity": 0.28, "rate": 0})
print("Demo faults injected: M2 bearing, M5 crack, M4 leak, M3 imbalance. Give it ~40 s.")
time.sleep(0)
