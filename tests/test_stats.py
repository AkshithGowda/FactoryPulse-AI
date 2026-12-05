import os
import sys
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ["FP_DB"] = os.path.join(tempfile.mkdtemp(), "stats.db")
import app as server  # noqa: E402
from conftest import login  # noqa: E402


def test_stats_endpoints():
    with TestClient(server.app) as c:
        login(c)
        server.STATE["plant"].step()
        meta = c.get("/api/stats/meta").json()
        assert meta["source"] == "simulated" and meta["lines"]
        s = c.get("/api/stats").json()
        assert s["range"]["days"] == 30 and s["record_count"] > 0
        keys = {k["key"] for k in s["kpis"]}
        assert {"oee", "defect_rate", "downtime_h", "total_production"} <= keys
        # lower defect rate is better: semantics carried by the API
        assert next(k for k in s["kpis"] if k["key"] == "defect_rate")["better"] == "down"
        q = s["quality"]
        assert q["inspected"] >= q["defective"] >= 0
        assert abs(s["downtime"]["total_h"] - s["downtime"]["planned_h"] - s["downtime"]["unplanned_h"]) < 0.2
        # filters narrow the data
        a = c.get("/api/stats", params={"line": "Line A", "shift": "A", "grain": "week"}).json()
        assert {m["line"] for m in a["machines"]} == {"Line A"}
        assert all(b["shift_B"] == 0 for b in a["series"])
        # table: search, sort, pagination, export
        t = c.get("/api/stats/records", params={"q": "press", "sort": "efficiency", "order": "asc", "size": 10}).json()
        assert t["rows"] and all("Press" in r["machine"] for r in t["rows"])
        effs = [r["efficiency"] for r in t["rows"] if r["efficiency"] is not None]
        assert effs == sorted(effs)
        assert c.get("/api/stats/records", params={"q": "zzzz"}).json()["total"] == 0
        csv = c.get("/api/stats/export.csv", params={"machine": "M1"}).text.strip().splitlines()
        assert csv[0].startswith("date,shift") and len(csv) > 1
        # bad input
        assert c.get("/api/stats", params={"start": "2026-11-20", "end": "2026-11-01"}).status_code == 400
        assert c.get("/api/stats", params={"grain": "year"}).status_code == 400
        # live link: a breakdown adds downtime to today's record
        p = server.STATE["plant"]
        p.inject("M1", "bearing", 1.0, 0)
        for _ in range(8):
            p.step()
        assert any(m["id"] == "M1" and m["status"] == "Breakdown"
                   for m in c.get("/api/stats").json()["machines"])
