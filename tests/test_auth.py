import os
import sys
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ["FP_DB"] = os.path.join(tempfile.mkdtemp(), "test.db")
import app as server  # noqa: E402
from conftest import DEMO, login  # noqa: E402
from fp.auth import hash_password, verify_password  # noqa: E402


def test_password_hashing():
    h = hash_password("correct horse battery")
    assert h.startswith("pbkdf2_sha256$") and "correct" not in h
    assert verify_password("correct horse battery", h)
    assert not verify_password("wrong", h)
    assert hash_password("same") != hash_password("same")  # salted


def test_login_required_and_roles():
    with TestClient(server.app) as c:
        assert c.get("/api/machines").status_code == 401
        assert c.get("/", follow_redirects=False).headers["location"] == "/login"
        assert c.get("/login").status_code == 200
        assert c.post("/api/auth/login", json={"username": "admin", "password": "nope"}).status_code == 401

        login(c, "viewer")
        assert c.get("/api/machines").status_code == 200
        assert c.get("/api/auth/me").json()["role"] == "viewer"
        assert c.post("/api/machines/M1/inject", json={"fault": "leak"}).status_code == 403
        assert c.post("/api/workorders", json={"machine_id": "M1", "title": "x"}).status_code == 403
        assert c.get("/api/users").status_code == 403

        login(c, "technician")
        assert c.post("/api/machines/M1/inject", json={"fault": "leak"}).status_code == 403
        assert c.post("/api/workorders", json={"machine_id": "M1", "title": "Check pump"}).status_code == 200

        login(c, "engineer")
        assert c.post("/api/machines/M1/inject", json={"fault": "leak"}).status_code == 200
        ev = c.get("/api/events").json()
        assert any("by " + DEMO["engineer"]["name"] in e["text"] for e in ev)

        login(c, "admin")
        assert {u["username"] for u in c.get("/api/users").json()} >= {"admin", "viewer"}
        assert "pw_hash" not in c.get("/api/users").json()[0]
        assert c.post("/api/auth/logout").status_code == 200
        assert c.get("/api/machines").status_code == 401


def test_lockout_after_repeated_failures():
    with TestClient(server.app) as c:
        for _ in range(5):
            c.post("/api/auth/login", json={"username": "viewer", "password": "bad"})
        r = c.post("/api/auth/login", json={"username": "viewer", "password": DEMO["viewer"]["password"]})
        assert r.status_code == 429
