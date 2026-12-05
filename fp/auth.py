"""Login, sessions and roles for the prototype.

Passwords are hashed with PBKDF2-HMAC-SHA256 (standard library, per-user salt). Sessions are random
tokens kept in memory and sent as an HttpOnly cookie, so a server restart signs everyone out.
Users live in their own SQLite file (data/users.db by default) so they survive the demo database reset.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import threading
import time
from pathlib import Path

ROLES = {"viewer": 0, "technician": 1, "engineer": 2, "admin": 3}
ROLE_LABEL = {"viewer": "Viewer", "technician": "Technician", "engineer": "Engineer", "admin": "Administrator"}
COOKIE = "fp_session"
SESSION_TTL = 12 * 3600          # seconds of inactivity before a session expires
ITER = 200_000


def hash_password(pw: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, ITER)
    return f"pbkdf2_sha256${ITER}${salt.hex()}${dk.hex()}"


def verify_password(pw: str, stored: str) -> bool:
    try:
        algo, it, salt, dk = stored.split("$")
        got = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), int(it))
        return algo == "pbkdf2_sha256" and hmac.compare_digest(got.hex(), dk)
    except (ValueError, TypeError):
        return False


class Auth:
    def __init__(self, db_path: Path, seed_file: Path | None = None):
        db_path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(db_path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.lock = threading.Lock()
        self.sessions: dict[str, dict] = {}
        self.failures: dict[str, list[float]] = {}
        with self.lock:
            self.db.execute("CREATE TABLE IF NOT EXISTS users(username TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL,"
                            " pw_hash TEXT NOT NULL, created REAL NOT NULL)")
            self.db.commit()
        if seed_file and seed_file.exists() and not self.count():
            for u in json.loads(seed_file.read_text(encoding="utf8")):
                self.add_user(u["username"], u["name"], u["role"], u["password"])

    # ---------------------------------------------------------------- users
    def count(self) -> int:
        with self.lock:
            return self.db.execute("SELECT COUNT(*) FROM users").fetchone()[0]

    def add_user(self, username: str, name: str, role: str, password: str):
        if role not in ROLES:
            raise ValueError(f"role must be one of {', '.join(ROLES)}")
        if len(password) < 8:
            raise ValueError("password must be at least 8 characters")
        with self.lock:
            self.db.execute("INSERT INTO users VALUES(?,?,?,?,?)", (username.strip().lower(), name.strip(), role, hash_password(password), time.time()))
            self.db.commit()

    def users(self) -> list[dict]:
        with self.lock:
            return [dict(r) for r in self.db.execute("SELECT username, name, role, created FROM users ORDER BY username")]

    # ---------------------------------------------------------------- sessions
    def _too_many(self, key: str) -> bool:
        now = time.time()
        recent = [t for t in self.failures.get(key, []) if now - t < 300]
        self.failures[key] = recent
        return len(recent) >= 5

    def login(self, username: str, password: str, client: str = "") -> tuple[str, dict] | None:
        """Returns (token, user) or None. Locks a username or client out for 5 minutes after 5 failures."""
        u = (username or "").strip().lower()
        if self._too_many(u) or self._too_many(client):
            raise PermissionError("Too many failed attempts. Try again in a few minutes.")
        with self.lock:
            row = self.db.execute("SELECT * FROM users WHERE username=?", (u,)).fetchone()
        if not row or not verify_password(password or "", row["pw_hash"]):
            for k in (u, client):
                self.failures.setdefault(k, []).append(time.time())
            return None
        self.failures.pop(u, None)
        user = {"username": row["username"], "name": row["name"], "role": row["role"], "role_label": ROLE_LABEL[row["role"]]}
        token = secrets.token_urlsafe(32)
        with self.lock:
            self.sessions[token] = {**user, "seen": time.time()}
        return token, user

    def user_for(self, token: str | None) -> dict | None:
        if not token:
            return None
        with self.lock:
            s = self.sessions.get(token)
            if not s:
                return None
            if time.time() - s["seen"] > SESSION_TTL:
                self.sessions.pop(token, None)
                return None
            s["seen"] = time.time()
            return {k: v for k, v in s.items() if k != "seen"}

    def logout(self, token: str | None):
        with self.lock:
            self.sessions.pop(token or "", None)


def allowed(user: dict | None, min_role: str) -> bool:
    return bool(user) and ROLES.get(user["role"], -1) >= ROLES[min_role]
