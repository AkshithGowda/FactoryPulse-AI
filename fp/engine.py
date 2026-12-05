"""Live plant engine: streams simulated windows, scores them, raises alerts."""
from __future__ import annotations

import contextvars
import sqlite3
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

# who is acting (set per request by the API); background scoring has no actor
ACTOR: contextvars.ContextVar[str | None] = contextvars.ContextVar("actor", default=None)

from .features import MODALITIES, extract
from .models import FactoryPulseModel
from .simulate import AC_FS, FAULTS, VIB_FS, sample

STATUS_ORDER = ["Healthy", "Watch", "Warning", "Critical"]

ADVICE = {
    "amp_1x": "Check rotor balance and mounting bolts (1x shaft vibration high).",
    "amp_2x": "Check shaft alignment and coupling (2x shaft vibration high).",
    "amp_3x": "Check shaft alignment and coupling (3x harmonic high).",
    "env_bpfo": "Inspect bearing: lubrication and outer-race wear (bearing-frequency impacts).",
    "band_400_800": "Inspect bearing: impacts exciting the 400-800 Hz resonance.",
    "kurtosis": "Impulsive signal: inspect bearings for pitting or debris.",
    "crest": "Impulsive signal: inspect bearings for pitting or debris.",
    "peak": "High peak vibration: check for looseness or impacts.",
    "rms": "Overall vibration level high: schedule a vibration survey.",
    "hf_ratio_2k": "High-frequency hiss: check seals and fittings for an air or fluid leak.",
    "centroid_hz": "Sound shifted to higher frequencies: check for leaks or rubbing.",
    "band_1k_2k": "Clicking in 1-2 kHz band: listen at the bearing housing.",
    "low_band_40_120": "Low-frequency hum: check coupling alignment and motor mounts.",
    "line_resp": "Thin dark line on surface: visual inspection for a crack.",
    "dark_frac": "Dark marks on surface: visual inspection for cracks or wear.",
    "blob_frac": "Dark patches on surface: inspect for corrosion.",
    "mean": "Surface appearance changed: visual inspection recommended.",
    "min": "Very dark spot on surface: visual inspection recommended.",
    "std": "Surface texture changed: visual inspection recommended.",
    "edge_energy": "Surface texture changed: visual inspection recommended.",
}

def advise(dom, z, top_feature):
    """Rule-based suggestion from ALL modalities' feature z-scores.
    Decision support, not a diagnosis. z = {modality: {feature: z}}."""
    v, a, i = z["vibration"], z["acoustic"], z["visual"]
    if max(v["env_bpfo"], v["band_400_800"]) > 4:
        return ADVICE["env_bpfo"]
    if max(v["amp_2x"], v["amp_3x"]) > 4:
        return ADVICE["amp_2x"]
    if v["amp_1x"] > 4:
        return ADVICE["amp_1x"]
    if a["hf_ratio_2k"] > 4 and a["kurtosis"] < 4:
        return ADVICE["hf_ratio_2k"]
    if i["dark_frac"] > 2 and i["dark_frac"] > 0.2 * i["blob_frac"]:
        return ADVICE["line_resp"]
    if i["blob_frac"] > 2:
        return ADVICE["blob_frac"]
    return ADVICE.get(top_feature, "Inspect machine.")


def health_from(score, th):
    """Map fused score onto 0-100 so status bands line up: 85+ Healthy, 60-85 Watch,
    35-60 Warning, below 35 Critical."""
    pts = [(0.0, 100), (th["watch"], 85), (th["warning"], 60), (th["critical"], 35), (1.0, 0)]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if score <= x1:
            return round(y0 + (y1 - y0) * (score - x0) / (x1 - x0 + 1e-12), 1)
    return 0.0


MACHINES = [
    ("M1", "CNC Spindle 1", "Line A", 24.0),
    ("M2", "Coolant Pump P-2", "Line A", 29.0),
    ("M3", "Conveyor Motor 3", "Line B", 22.5),
    ("M4", "Air Compressor C-1", "Utilities", 26.0),
    ("M5", "Hydraulic Press 2", "Line B", 25.0),
    ("M6", "Exhaust Fan 4", "Utilities", 27.5),
]


@dataclass
class Machine:
    id: str
    name: str
    line: str
    shaft_hz: float
    fault: str | None = None
    severity: float = 0.0
    rate: float = 0.0
    ema: float = 0.0
    status: str = "Healthy"
    last: dict = field(default_factory=dict)
    history: deque = field(default_factory=lambda: deque(maxlen=240))


class Store:
    def __init__(self, path: Path):
        self.path = str(path)
        self._lock = threading.Lock()
        with self._conn() as c:
            c.execute("""CREATE TABLE IF NOT EXISTS alerts(
                id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, machine_id TEXT, machine TEXT,
                level TEXT, score REAL, modality TEXT, features TEXT, advice TEXT,
                state TEXT DEFAULT 'open', updated REAL, escalated INTEGER DEFAULT 0, wo_id INTEGER)""")
            c.execute("""CREATE TABLE IF NOT EXISTS work_orders(
                id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, machine_id TEXT, machine TEXT,
                title TEXT, kind TEXT, priority TEXT, assignee TEXT, due TEXT, notes TEXT,
                alert_id INTEGER, status TEXT DEFAULT 'open', updated REAL)""")
            c.execute("""CREATE TABLE IF NOT EXISTS events(
                id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, kind TEXT, machine_id TEXT, text TEXT)""")
            c.execute("""CREATE TABLE IF NOT EXISTS readings(
                ts REAL, machine_id TEXT, health REAL, vibration REAL, acoustic REAL,
                visual REAL, fused REAL, status TEXT)""")

    def _conn(self):
        return sqlite3.connect(self.path, check_same_thread=False)

    def exec(self, sql, args=()):
        with self._lock, self._conn() as c:
            cur = c.execute(sql, args)
            return cur.lastrowid

    def query(self, sql, args=()):
        with self._lock, self._conn() as c:
            c.row_factory = sqlite3.Row
            return [dict(r) for r in c.execute(sql, args).fetchall()]


class Plant:
    def __init__(self, model: FactoryPulseModel, db_path: Path, seed=7, tick_s=1.0):
        self.model = model
        self.rng = np.random.default_rng(seed)
        self.tick_s = tick_s
        self.machines = {m[0]: Machine(*m) for m in MACHINES}
        self.store = Store(db_path)
        self.lock = threading.Lock()
        self.ticks = 0
        self._stop = threading.Event()
        self._thread = None
        self.last_latency_ms = 0.0

    # ---- control -------------------------------------------------------
    def log(self, kind, mid, text):
        who = ACTOR.get()
        if who:
            text = f"{text} · by {who}"
        self.store.exec("INSERT INTO events(ts,kind,machine_id,text) VALUES(?,?,?,?)", (time.time(), kind, mid, text))

    def inject(self, mid, fault, severity=0.1, rate=0.02):
        if fault not in FAULTS:
            raise ValueError(f"unknown fault {fault}")
        with self.lock:
            m = self.machines[mid]
            m.fault, m.severity, m.rate = fault, float(severity), float(rate)
        self.log("demo", mid, f"Demo fault injected on {m.name}: {fault}")

    def reset(self, mid, reason="Repair / reset"):
        with self.lock:
            m = self.machines[mid]
            had = m.fault
            m.fault, m.severity, m.rate = None, 0.0, 0.0
        self.log("repair", mid, f"{m.name}: {reason}" + (f" (cleared {had})" if had else ""))

    def alert(self, alert_id):
        rows = self.store.query("SELECT * FROM alerts WHERE id=?", (alert_id,))
        if not rows:
            raise KeyError(alert_id)
        return rows[0]

    def ack(self, alert_id, state="acknowledged"):
        a = self.alert(alert_id)
        self.store.exec("UPDATE alerts SET state=?, updated=? WHERE id=?", (state, time.time(), alert_id))
        self.log(state, a["machine_id"], f"Alert #{alert_id} on {a['machine']} {state}")

    def escalate(self, alert_id):
        a = self.alert(alert_id)
        self.store.exec("UPDATE alerts SET escalated=1, updated=? WHERE id=?", (time.time(), alert_id))
        self.log("escalated", a["machine_id"], f"Alert #{alert_id} on {a['machine']} escalated to maintenance lead")

    # ---- work orders -------------------------------------------------------
    def create_wo(self, machine_id, title, kind="corrective", priority="P2", assignee=None, due=None,
                  notes="", alert_id=None):
        m = self.machines[machine_id]
        now = time.time()
        wid = self.store.exec(
            "INSERT INTO work_orders(ts,machine_id,machine,title,kind,priority,assignee,due,notes,alert_id,status,updated)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (now, machine_id, m.name, title, kind, priority, assignee, due, notes, alert_id, "open", now))
        if alert_id:
            self.store.exec("UPDATE alerts SET wo_id=?, state=CASE WHEN state='open' THEN 'acknowledged' ELSE state END,"
                            " updated=? WHERE id=?", (wid, now, alert_id))
        self.log("work_order", machine_id, f"WO-{wid:04d} created: {title} ({priority}, {assignee or 'unassigned'})")
        return wid

    def assign_wo(self, wid, assignee):
        rows = self.store.query("SELECT * FROM work_orders WHERE id=?", (wid,))
        if not rows:
            raise KeyError(wid)
        self.store.exec("UPDATE work_orders SET assignee=?, updated=? WHERE id=?", (assignee, time.time(), wid))
        self.log("work_order", rows[0]["machine_id"], f"WO-{wid:04d} assigned to {assignee}")

    def set_wo_status(self, wid, status):
        rows = self.store.query("SELECT * FROM work_orders WHERE id=?", (wid,))
        if not rows:
            raise KeyError(wid)
        wo = rows[0]
        self.store.exec("UPDATE work_orders SET status=?, updated=? WHERE id=?", (status, time.time(), wid))
        label = {"in_progress": "started", "done": "completed", "cancelled": "cancelled", "open": "reopened"}[status]
        self.log("work_order", wo["machine_id"], f"WO-{wid:04d} {label}: {wo['title']}")
        if status == "done" and wo["kind"] == "corrective":
            self.reset(wo["machine_id"], f"repaired under WO-{wid:04d}")

    # ---- loop ------------------------------------------------------------
    def start(self):
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def stop(self):
        self._stop.set()

    def _run(self):
        while not self._stop.is_set():
            t0 = time.time()
            self.step()
            self._stop.wait(max(0.05, self.tick_s - (time.time() - t0)))

    def step(self):
        t0 = time.perf_counter()
        now = time.time()
        th = self.model.thresholds
        with self.lock:
            for m in self.machines.values():
                if m.fault:
                    m.severity = min(1.0, m.severity + m.rate)
                win = sample(self.rng, m.fault, m.severity, m.shaft_hz)
                feats = extract(win)
                sc = self.model.score_features(feats)
                m.ema = 0.6 * m.ema + 0.4 * sc["fused"] if self.ticks else sc["fused"]
                level = ("Critical" if m.ema >= th["critical"] else "Warning" if m.ema >= th["warning"]
                         else "Watch" if m.ema >= th["watch"] else "Healthy")
                prev = m.status
                m.status = level
                dom = max(sc["modalities"], key=sc["modalities"].get)
                contrib = self.model.detectors[dom].contributions(feats[dom])
                health = health_from(m.ema, th)
                advice = advise(dom, {k: self.model.detectors[k].zscores(feats[k]) for k in MODALITIES},
                                contrib[0]["feature"])
                m.last = {"scores": sc, "dominant": dom, "contrib": contrib, "window": win,
                          "health": health, "advice": advice}
                m.history.append({"t": now, "health": health, "fused": round(m.ema, 3),
                                  **{k: round(v, 3) for k, v in sc["modalities"].items()}})
                if self.ticks % 5 == 0:
                    self.store.exec("INSERT INTO readings VALUES(?,?,?,?,?,?,?,?)",
                                    (now, m.id, health, *[sc["modalities"][k] for k in MODALITIES],
                                     m.ema, level))
                self._maybe_alert(m, prev, level, now)
            self.ticks += 1
        self.last_latency_ms = round((time.perf_counter() - t0) * 1000 / len(self.machines), 1)

    def _maybe_alert(self, m, prev, level, now):
        rank = STATUS_ORDER.index
        open_ = self.store.query("SELECT * FROM alerts WHERE machine_id=? AND state!='resolved' "
                                 "ORDER BY id DESC LIMIT 1", (m.id,))
        feats = ", ".join(f"{c['feature']} (z={c['z']})" for c in m.last["contrib"])
        if rank(level) >= 2:
            if not open_:
                self.log("alert", m.id, f"{level} alert on {m.name}: {m.last['advice']}")
                self.store.exec(
                    "INSERT INTO alerts(ts,machine_id,machine,level,score,modality,features,advice,state,updated)"
                    " VALUES(?,?,?,?,?,?,?,?,?,?)",
                    (now, m.id, m.name, level, m.ema, m.last["dominant"], feats, m.last["advice"], "open", now))
            else:
                lvl = level  # alert shows the machine's current level
                state = "open" if rank(level) > rank(open_[0]["level"]) else open_[0]["state"]
                upd = now if lvl != open_[0]["level"] else open_[0]["updated"]
                self.store.exec("UPDATE alerts SET level=?, score=?, modality=?, features=?, advice=?, state=?,"
                                " updated=? WHERE id=?", (lvl, m.ema, m.last["dominant"], feats,
                                                          m.last["advice"], state, upd, open_[0]["id"]))
        elif level == "Healthy" and open_ and not m.fault:
            self.store.exec("UPDATE alerts SET state='resolved', updated=? WHERE id=?", (now, open_[0]["id"]))
            self.log("resolved", m.id, f"Alert #{open_[0]['id']} on {m.name} auto-resolved: back to normal")

    # ---- views -----------------------------------------------------------
    def summary(self):
        with self.lock:
            out = []
            for m in self.machines.values():
                s = m.last.get("scores", {"modalities": {k: 0 for k in MODALITIES}, "fused": 0})
                out.append({"id": m.id, "name": m.name, "line": m.line, "status": m.status,
                            "health": m.last.get("health", 100), "fused": round(m.ema, 3),
                            "modalities": {k: round(v, 3) for k, v in s["modalities"].items()},
                            "dominant": m.last.get("dominant"), "advice": m.last.get("advice"),
                            "trend": [h["health"] for h in list(m.history)[-60:]],
                            "injected": m.fault, "severity": round(m.severity, 2)})
            return out

    def detail(self, mid):
        with self.lock:
            m = self.machines[mid]
            if not m.last:
                return {"id": mid, "name": m.name, "history": []}
            w = m.last["window"]
            vib = w["vibration"]
            vspec = np.abs(np.fft.rfft(vib * np.hanning(len(vib)))) * 4 / len(vib)
            vf = np.fft.rfftfreq(len(vib), 1 / VIB_FS)
            ac = w["acoustic"]
            aspec = np.abs(np.fft.rfft(ac * np.hanning(len(ac)))) ** 2
            af = np.fft.rfftfreq(len(ac), 1 / AC_FS)
            # 160 log-power bins up to 4 kHz
            edges = np.linspace(0, 4000, 161)
            idx = np.digitize(af, edges) - 1
            ab = [float(np.log10(aspec[idx == i].mean() + 1e-6)) for i in range(160)]
            return {
                "id": m.id, "name": m.name, "line": m.line, "status": m.status,
                "health": m.last["health"], "fused": round(m.ema, 3),
                "modalities": {k: round(v, 3) for k, v in m.last["scores"]["modalities"].items()},
                "dominant": m.last["dominant"], "contrib": m.last["contrib"], "advice": m.last["advice"],
                "history": list(m.history),
                "vibration_wave": np.round(vib[:400], 3).tolist(),
                "vibration_spectrum": np.round(vspec[vf <= 1000], 4).tolist(),
                "acoustic_spectrum": np.round(ab, 3).tolist(),
                "image": np.round(w["visual"], 2).tolist(),
                "shaft_hz": m.shaft_hz, "injected": m.fault,
            }
