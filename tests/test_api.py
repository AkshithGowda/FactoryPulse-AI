import os
import sys
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ["FP_DB"] = os.path.join(tempfile.mkdtemp(), "test.db")
import app as server  # noqa: E402
from conftest import login  # noqa: E402


def test_api_end_to_end():
    with TestClient(server.app) as c:
        login(c)
        server.STATE["plant"].step()
        h = c.get("/api/health").json()
        assert h["status"] == "ok"
        ms = c.get("/api/machines").json()
        assert len(ms) == 6
        assert c.post("/api/machines/M1/inject", json={"fault": "leak", "severity": 1.0}).status_code == 200
        assert c.post("/api/machines/M1/inject", json={"fault": "nope"}).status_code == 400
        for _ in range(6):
            server.STATE["plant"].step()
        d = c.get("/api/machines/M1").json()
        assert d["status"] in ("Warning", "Critical")
        alerts = c.get("/api/alerts").json()
        assert any(a["machine_id"] == "M1" for a in alerts)
        assert c.post(f"/api/alerts/{alerts[0]['id']}/ack").status_code == 200
        assert c.get("/api/evaluation").json()["test_results"]
        assert c.get("/").status_code == 200
