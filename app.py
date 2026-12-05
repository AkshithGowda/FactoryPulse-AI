"""FactoryPulse AI prototype server.

Run:  python app.py      then open http://localhost:8000
Trains the model first if models/factorypulse.joblib is missing.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from contextlib import asynccontextmanager
from pathlib import Path

import joblib
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from fp.auth import COOKIE, SESSION_TTL, Auth, allowed
from fp.engine import ACTOR, Plant
from fp import production as prod
from fp.simulate import FAULTS

ROOT = Path(__file__).parent
MODEL = ROOT / "models" / "factorypulse.joblib"
REPORT = ROOT / "reports" / "evaluation.json"
STATE = {}


def load_plant():
    if not MODEL.exists():
        print("No trained model found - running train.py once ...")
        subprocess.run([sys.executable, str(ROOT / "train.py")], check=True, cwd=ROOT)
    db = Path(os.environ.get("FP_DB", ROOT / "data" / "factorypulse.db"))
    db.parent.mkdir(parents=True, exist_ok=True)
    try:
        db.unlink(missing_ok=True)  # fresh demo each start
    except PermissionError:
        pass
    return Plant(joblib.load(MODEL), db)


@asynccontextmanager
async def lifespan(app):
    plant = load_plant()
    plant.start()
    STATE["plant"] = plant
    STATE["prod"] = prod.ProductionSource(plant.machines)
    users = ROOT / "users.json"   # your own accounts; falls back to the demo accounts in users.example.json
    STATE["auth"] = Auth(Path(os.environ.get("FP_USERS_DB", ROOT / "data" / "users.db")),
                         users if users.exists() else ROOT / "users.example.json")
    yield
    plant.stop()


app = FastAPI(title="FactoryPulse AI", version="0.1", lifespan=lifespan)


def plant() -> Plant:
    return STATE["plant"]


# ------------------------------------------------------------ login and roles
PUBLIC_API = {"/api/auth/login"}


@app.middleware("http")
async def require_login(request: Request, call_next):
    request.state.user = STATE["auth"].user_for(request.cookies.get(COOKIE)) if "auth" in STATE else None
    if request.url.path.startswith("/api/") and request.url.path not in PUBLIC_API and not request.state.user:
        return JSONResponse({"detail": "Please sign in"}, status_code=401)
    return await call_next(request)


def need(request: Request, role: str):
    """Allow the action for this role or above, and record who did it in the activity log."""
    user = request.state.user
    if not allowed(user, role):
        raise HTTPException(403, f"Your role ({user['role_label'] if user else 'none'}) cannot do this")
    ACTOR.set(user["name"])
    return user


class LoginIn(BaseModel):
    username: str
    password: str


@app.post("/api/auth/login")
def login(body: LoginIn, request: Request, response: Response):
    try:
        res = STATE["auth"].login(body.username, body.password, request.client.host if request.client else "")
    except PermissionError as e:
        raise HTTPException(429, str(e))
    if not res:
        raise HTTPException(401, "Wrong username or password")
    token, user = res
    response.set_cookie(COOKIE, token, httponly=True, samesite="strict", max_age=SESSION_TTL, path="/",
                        secure=os.environ.get("FP_HTTPS") == "1")
    ACTOR.set(user["name"]); plant().log("login", None, "Signed in")
    return user


@app.post("/api/auth/logout")
def logout(request: Request, response: Response):
    ACTOR.set(request.state.user["name"]); plant().log("login", None, "Signed out")
    STATE["auth"].logout(request.cookies.get(COOKIE))
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@app.get("/api/auth/me")
def me(request: Request):
    return request.state.user


@app.get("/api/users")
def users(request: Request):
    need(request, "admin")
    return STATE["auth"].users()


class Inject(BaseModel):
    fault: str
    severity: float = 0.1
    rate: float = 0.02


@app.get("/api/health")
def health():
    p = plant()
    return {"status": "ok", "ticks": p.ticks, "latency_ms_per_machine": p.last_latency_ms,
            "model": p.model.meta, "thresholds": p.model.thresholds, "faults": FAULTS}


@app.get("/api/machines")
def machines():
    return plant().summary()


@app.get("/api/machines/{mid}")
def machine(mid: str):
    if mid not in plant().machines:
        raise HTTPException(404, "unknown machine")
    return plant().detail(mid)


@app.post("/api/machines/{mid}/inject")
def inject(mid: str, body: Inject, request: Request):
    need(request, "engineer")
    if mid not in plant().machines:
        raise HTTPException(404, "unknown machine")
    try:
        plant().inject(mid, body.fault, body.severity, body.rate)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


@app.post("/api/machines/{mid}/reset")
def reset(mid: str, request: Request):
    need(request, "engineer")
    if mid not in plant().machines:
        raise HTTPException(404, "unknown machine")
    plant().reset(mid)
    return {"ok": True}


@app.get("/api/alerts")
def alerts(limit: int = 30):
    return plant().store.query("SELECT * FROM alerts ORDER BY updated DESC LIMIT ?", (limit,))


TEAM = [  # demo roster (no HR/CMMS link in the prototype)
    {"id": "T1", "name": "R. Kumar", "role": "Mechanical technician", "shift": "A"},
    {"id": "T2", "name": "S. Iyer", "role": "Electrical technician", "shift": "A"},
    {"id": "T3", "name": "M. Nair", "role": "Reliability engineer", "shift": "B"},
    {"id": "T4", "name": "A. Khan", "role": "Mechanical technician", "shift": "C"},
]


def _alert_action(fn, aid):
    try:
        fn(aid)
    except KeyError:
        raise HTTPException(404, "unknown alert")
    return {"ok": True}


@app.post("/api/alerts/{aid}/ack")
def ack(aid: int, request: Request):
    need(request, "technician")
    return _alert_action(plant().ack, aid)


@app.post("/api/alerts/{aid}/resolve")
def resolve(aid: int, request: Request):
    need(request, "engineer")
    return _alert_action(lambda a: plant().ack(a, "resolved"), aid)


@app.post("/api/alerts/{aid}/escalate")
def escalate(aid: int, request: Request):
    need(request, "engineer")
    return _alert_action(plant().escalate, aid)


@app.get("/api/team")
def team():
    return TEAM


class WorkOrderIn(BaseModel):
    machine_id: str
    title: str
    kind: str = "corrective"
    priority: str = "P2"
    assignee: str | None = None
    due: str | None = None
    notes: str = ""
    alert_id: int | None = None


class WOStatus(BaseModel):
    status: str


@app.get("/api/workorders")
def workorders(status: str | None = None, machine: str | None = None):
    sql, args = "SELECT * FROM work_orders WHERE 1=1", []
    if status:
        sql += " AND status=?"; args.append(status)
    if machine:
        sql += " AND machine_id=?"; args.append(machine)
    return plant().store.query(sql + " ORDER BY CASE status WHEN 'done' THEN 2 WHEN 'cancelled' THEN 3 ELSE 1 END,"
                               " priority, id DESC", tuple(args))


@app.post("/api/workorders")
def create_workorder(body: WorkOrderIn, request: Request):
    need(request, "technician")
    if body.machine_id not in plant().machines:
        raise HTTPException(404, "unknown machine")
    if body.kind not in ("corrective", "preventive", "inspection"):
        raise HTTPException(400, "kind must be corrective, preventive or inspection")
    if body.priority not in ("P1", "P2", "P3"):
        raise HTTPException(400, "priority must be P1, P2 or P3")
    if not body.title.strip():
        raise HTTPException(400, "title is required")
    if body.assignee and body.assignee not in {t["name"] for t in TEAM}:
        raise HTTPException(400, "unknown assignee")
    wid = plant().create_wo(body.machine_id, body.title.strip()[:120], body.kind, body.priority, body.assignee,
                            body.due, body.notes[:500], body.alert_id)
    return {"ok": True, "id": wid}


@app.post("/api/workorders/{wid}/status")
def wo_status(wid: int, body: WOStatus, request: Request):
    need(request, "technician")
    if body.status not in ("open", "in_progress", "done", "cancelled"):
        raise HTTPException(400, "bad status")
    try:
        plant().set_wo_status(wid, body.status)
    except KeyError:
        raise HTTPException(404, "unknown work order")
    return {"ok": True}


class WOAssign(BaseModel):
    assignee: str


@app.post("/api/workorders/{wid}/assign")
def wo_assign(wid: int, body: WOAssign, request: Request):
    need(request, "engineer")
    if body.assignee not in {t["name"] for t in TEAM}:
        raise HTTPException(400, "unknown assignee")
    try:
        plant().assign_wo(wid, body.assignee)
    except KeyError:
        raise HTTPException(404, "unknown work order")
    return {"ok": True}


@app.get("/api/events")
def events(limit: int = 40):
    return plant().store.query("SELECT * FROM events ORDER BY id DESC LIMIT ?", (min(limit, 200),))


@app.get("/api/evaluation/cwru")
def evaluation_cwru():
    f = ROOT / "reports" / "cwru_evaluation.json"
    return json.loads(f.read_text()) if f.exists() else {}


@app.get("/api/evaluation")
def evaluation():
    return json.loads(REPORT.read_text()) if REPORT.exists() else {}


# ------------------------------------------------------------ factory statistics
def _live():
    p, src = plant(), STATE["prod"]
    summ = {m["id"]: m for m in p.summary()}
    src.live_update({k: v["status"] for k, v in summ.items()}, {k: v["injected"] for k, v in summ.items()})
    for k, v in summ.items():
        v["op_status"] = src.operational_status(k, v["status"], v["injected"])
    return src, summ


def _range(start, end):
    src = STATE["prod"]
    lo, hi = src.bounds()
    end = end or hi
    start = start or (prod.date.fromisoformat(end) - prod.timedelta(days=29)).isoformat()
    if start > end:
        raise HTTPException(400, "start must be on or before end")
    return max(start, lo), min(end, hi)


@app.get("/api/stats/meta")
def stats_meta():
    src = STATE["prod"]
    lo, hi = src.bounds()
    return {"source": "simulated", "min_date": lo, "max_date": hi,
            "lines": sorted({m.line for m in plant().machines.values()}),
            "shifts": [{"id": k, "hours": v} for k, v in prod.SHIFTS.items()],
            "machines": [{"id": m.id, "name": m.name, "line": m.line} for m in plant().machines.values()],
            "statuses": ["On target", "Below target", "Disrupted", "Normal (utility)"]}


@app.get("/api/stats")
def stats(start: str | None = None, end: str | None = None, line: str | None = None,
          shift: str | None = None, grain: str = "day", machine: str | None = None):
    src, summ = _live()
    start, end = _range(start, end)
    if grain not in ("day", "week", "month"):
        raise HTTPException(400, "grain must be day, week or month")
    out = prod.stats(src, start, end, line or None, shift or None, grain, live=summ, machine=machine or None)
    out["generated_at"] = time.time()
    return out


@app.get("/api/stats/records")
def stats_records(start: str | None = None, end: str | None = None, line: str | None = None,
                  shift: str | None = None, machine: str | None = None, q: str = "",
                  status: str | None = None, sort: str = "date", order: str = "desc",
                  page: int = 1, size: int = 25):
    src, _ = _live()
    start, end = _range(start, end)
    rows = prod.table_rows(src, start, end, line or None, shift or None, machine or None)
    return prod.query_table(rows, q, sort, order, status or None, page, size)


@app.get("/api/stats/export.csv")
def stats_export(start: str | None = None, end: str | None = None, line: str | None = None,
                 shift: str | None = None, machine: str | None = None, q: str = "",
                 status: str | None = None, sort: str = "date", order: str = "desc"):
    src, _ = _live()
    start, end = _range(start, end)
    rows = prod.table_rows(src, start, end, line or None, shift or None, machine or None)
    rows = prod.query_table(rows, q, sort, order, status or None, 1, None)["rows"]
    return PlainTextResponse(prod.to_csv(rows), media_type="text/csv", headers={
        "Content-Disposition": f'attachment; filename="factory_stats_{start}_{end}.csv"'})


app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")


@app.get("/")
def index(request: Request):
    if not request.state.user:
        return RedirectResponse("/login", status_code=303)
    return FileResponse(ROOT / "static" / "index.html")


@app.get("/login")
def login_page(request: Request):
    if request.state.user:
        return RedirectResponse("/", status_code=303)
    return FileResponse(ROOT / "static" / "login.html")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8000)
