import os
import sys
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ["FP_DB"] = os.path.join(tempfile.mkdtemp(), "actions.db")
import app as server  # noqa: E402
from conftest import login  # noqa: E402


def test_alert_to_work_order_to_repair():
    with TestClient(server.app) as c:
        login(c)
        p = server.STATE["plant"]
        p.inject("M3", "leak", 1.0, 0)
        for _ in range(6):
            p.step()
        a = next(x for x in c.get("/api/alerts").json() if x["machine_id"] == "M3")
        assert c.post(f"/api/alerts/{a['id']}/escalate").status_code == 200
        assert c.post("/api/alerts/99999/ack").status_code == 404
        # validation
        assert c.post("/api/workorders", json={"machine_id": "M3", "title": " "}).status_code == 400
        assert c.post("/api/workorders", json={"machine_id": "M3", "title": "x", "priority": "P9"}).status_code == 400
        assert c.post("/api/workorders", json={"machine_id": "M3", "title": "x", "assignee": "Nobody"}).status_code == 400
        assert c.post("/api/workorders", json={"machine_id": "ZZ", "title": "x"}).status_code == 404
        r = c.post("/api/workorders", json={"machine_id": "M3", "title": "Fix leak", "priority": "P1",
                                            "assignee": "R. Kumar", "alert_id": a["id"]}).json()
        wid = r["id"]
        al = next(x for x in c.get("/api/alerts").json() if x["id"] == a["id"])
        assert al["wo_id"] == wid and al["escalated"] == 1 and al["state"] == "acknowledged"
        assert c.post(f"/api/workorders/{wid}/assign", json={"assignee": "S. Iyer"}).status_code == 200
        assert c.post(f"/api/workorders/{wid}/status", json={"status": "bogus"}).status_code == 400
        assert c.post(f"/api/workorders/{wid}/status", json={"status": "in_progress"}).status_code == 200
        assert c.post(f"/api/workorders/{wid}/status", json={"status": "done"}).status_code == 200
        assert p.machines["M3"].fault is None  # corrective WO completion repairs the machine
        for _ in range(12):
            p.step()
        assert p.machines["M3"].status == "Healthy"
        assert next(x for x in c.get("/api/alerts").json() if x["id"] == a["id"])["state"] == "resolved"
        kinds = [e["kind"] for e in c.get("/api/events").json()]
        assert {"alert", "escalated", "work_order", "repair", "resolved"} <= set(kinds)
        wo = c.get("/api/workorders", params={"machine": "M3"}).json()[0]
        assert wo["assignee"] == "S. Iyer" and wo["status"] == "done"
