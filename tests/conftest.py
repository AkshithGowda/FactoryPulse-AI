"""Shared test setup: a throwaway users database and a sign-in helper."""
import json
import os
import tempfile
from pathlib import Path

os.environ.setdefault("FP_USERS_DB", os.path.join(tempfile.mkdtemp(), "users.db"))
DEMO = {u["role"]: u for u in json.loads((Path(__file__).resolve().parents[1] / "users.example.json").read_text())}


def login(c, role="admin"):
    r = c.post("/api/auth/login", json={"username": DEMO[role]["username"], "password": DEMO[role]["password"]})
    assert r.status_code == 200, r.text
    return r.json()
