"""Production, quality and downtime records + aggregation for the Factory Statistics page.

DEMO DATA SOURCE. The prototype has no MES/ERP connection, so shift records are
generated deterministically here (seeded) and clearly labelled "simulated" in the API
and UI. Replace `ProductionSource.records` with a real MES query to go live; the
aggregation code below does not change.

Live link: while the live engine reports a machine as Critical (breakdown), today's
unplanned downtime for that machine grows (1 real second = 1 plant minute), and its
operational status becomes Breakdown. After a repair it shows Maintenance for 60 s.
"""
from __future__ import annotations

import csv
import io
import math
import time
from datetime import date, timedelta

import numpy as np

SHIFTS = {"A": "06:00-14:00", "B": "14:00-22:00", "C": "22:00-06:00"}
SHIFT_MIN = 480
PLANNED_REASONS = ["Planned maintenance", "Changeover", "Cleaning"]
UNPLANNED_REASONS = ["Mechanical failure", "Electrical fault", "Material shortage",
                     "Quality hold", "Operator unavailable"]
DEFECTS = ["Dimensional", "Surface finish", "Porosity", "Assembly", "Leak test fail"]

# machine id -> (product, ideal units per minute). Utilities have no unit output.
MACHINE_PROFILE = {
    "M1": ("Valve body", 1.10),
    "M2": ("Valve body", 1.30),
    "M3": ("Gear shaft", 1.60),
    "M4": (None, 0.0),
    "M5": ("Gear shaft", 0.90),
    "M6": (None, 0.0),
}
HISTORY_DAYS = 120


def _round(x, n=1):
    return None if x is None else round(float(x), n)


class ProductionSource:
    def __init__(self, machines: dict, today: date | None = None, seed: int = 11):
        self.machines = machines  # id -> engine Machine (name, line)
        self.today = today or date.today()
        self.rng = np.random.default_rng(seed)
        self.records = self._generate()
        self._live_down = {}      # machine id -> accrued live breakdown minutes today
        self._maint_until = {}    # machine id -> epoch seconds
        self._last_tick = time.time()

    # ---------------------------------------------------------------- data
    def _generate(self):
        rng = self.rng
        recs = []
        start = self.today - timedelta(days=HISTORY_DAYS - 1)
        for d in range(HISTORY_DAYS):
            day = start + timedelta(days=d)
            weekend = day.weekday() >= 5
            for shift in SHIFTS:
                for mid, m in self.machines.items():
                    product, rate = MACHINE_PROFILE[mid]
                    if weekend and shift == "C":
                        continue  # no night shift at weekends
                    planned = 0.0
                    reasons = {}
                    if rng.random() < 0.18:
                        r = PLANNED_REASONS[rng.integers(len(PLANNED_REASONS))]
                        reasons[r] = float(rng.uniform(20, 60))
                    unplanned_p = 0.10 + (0.25 if (mid == "M2" and d > HISTORY_DAYS - 15) else 0)
                    if rng.random() < unplanned_p:
                        r = UNPLANNED_REASONS[rng.choice(5, p=[.38, .2, .17, .13, .12])]
                        reasons[r] = reasons.get(r, 0) + float(rng.gamma(2.0, 22))
                    planned = sum(v for k, v in reasons.items() if k in PLANNED_REASONS)
                    unplanned = sum(v for k, v in reasons.items() if k in UNPLANNED_REASONS)
                    run = max(0.0, SHIFT_MIN - planned - unplanned)
                    idle = float(rng.uniform(0, 25)) if run > 60 else 0.0
                    run -= idle
                    trend = 1 + 0.04 * math.sin(d / 9)  # slow seasonal swing
                    if product:
                        target = round(rate * (SHIFT_MIN - planned) * 0.92)
                        actual = int(rate * run * rng.uniform(0.84, 0.99) * trend)
                        drate = 0.012 + 0.01 * rng.random() + (0.012 if shift == "C" else 0)
                        defective = int(rng.binomial(actual, min(drate, 0.2))) if actual else 0
                        cats = {}
                        if defective:
                            split = rng.multinomial(defective, [.34, .26, .18, .12, .10])
                            cats = {k: int(v) for k, v in zip(DEFECTS, split) if v}
                    else:
                        target = actual = defective = 0
                        cats = {}
                    recs.append({
                        "date": day.isoformat(), "shift": shift, "machine_id": mid,
                        "machine": m.name, "line": m.line, "product": product or "-",
                        "target": target, "actual": actual, "defective": defective,
                        "defect_cats": cats, "planned_down": round(planned, 1),
                        "unplanned_down": round(unplanned, 1), "run_min": round(run, 1),
                        "idle_min": round(idle, 1),
                        "reasons": {k: round(v, 1) for k, v in reasons.items()},
                        "ideal_rate": rate,
                    })
        return recs

    # ---------------------------------------------------------------- live
    def live_update(self, statuses: dict, faults: dict):
        """Called by the API on each request with engine statuses."""
        now = time.time()
        dt_min = min(now - self._last_tick, 5.0)  # 1 s real = 1 plant minute
        self._last_tick = now
        for mid, st in statuses.items():
            if st == "Critical" and faults.get(mid):
                self._live_down[mid] = self._live_down.get(mid, 0.0) + dt_min
            if not faults.get(mid) and self._live_down.get(mid, 0) > 0 and mid not in self._maint_until:
                self._maint_until[mid] = now + 60
        for mid, t in list(self._maint_until.items()):
            if now > t:
                del self._maint_until[mid]

    def operational_status(self, mid, health_status, fault):
        now = time.time()
        if health_status == "Critical" and fault:
            return "Breakdown"
        if mid in self._maint_until and now < self._maint_until[mid]:
            return "Maintenance"
        hour = time.localtime().tm_hour
        if MACHINE_PROFILE[mid][0] is None and mid == "M6" and (hour < 6 or hour >= 22):
            return "Idle"
        return "Running"

    def _with_live(self, recs):
        """Apply live breakdown minutes to today's latest record per machine."""
        if not self._live_down:
            return recs
        today = self.today.isoformat()
        out, seen = [], set()
        for r in reversed(recs):
            add = self._live_down.get(r["machine_id"], 0)
            if r["date"] == today and add and r["machine_id"] not in seen:
                seen.add(r["machine_id"])
                r = dict(r)
                lost = min(add, r["run_min"])
                frac = 1 - lost / r["run_min"] if r["run_min"] else 1
                r["unplanned_down"] = round(r["unplanned_down"] + lost, 1)
                r["run_min"] = round(r["run_min"] - lost, 1)
                r["actual"] = int(r["actual"] * frac)
                r["defective"] = min(r["defective"], r["actual"])
                rs = dict(r["reasons"])
                rs["Mechanical failure"] = round(rs.get("Mechanical failure", 0) + lost, 1)
                r["reasons"] = rs
            out.append(r)
        return list(reversed(out))

    # ---------------------------------------------------------------- query
    def bounds(self):
        return self.records[0]["date"], self.records[-1]["date"]

    def select(self, start, end, line=None, shift=None, machine=None):
        recs = [r for r in self.records if start <= r["date"] <= end
                and (not line or r["line"] == line) and (not shift or r["shift"] == shift)
                and (not machine or r["machine_id"] == machine)]
        return self._with_live(recs)


# -------------------------------------------------------------------- metrics
def _kpis(recs, n_machines):
    prod = [r for r in recs if r["product"] != "-"]
    target = sum(r["target"] for r in prod)
    actual = sum(r["actual"] for r in prod)
    defective = sum(r["defective"] for r in prod)
    planned_time = sum(SHIFT_MIN - r["planned_down"] for r in recs)
    run = sum(r["run_min"] for r in recs)
    unplanned = sum(r["unplanned_down"] for r in recs)
    planned = sum(r["planned_down"] for r in recs)
    total_time = SHIFT_MIN * len(recs)
    ideal = sum(r["ideal_rate"] * r["run_min"] for r in prod)
    p_planned = sum(SHIFT_MIN - r["planned_down"] for r in prod)
    p_run = sum(r["run_min"] for r in prod)
    availability = p_run / p_planned if p_planned else None
    performance = actual / ideal if ideal else None
    quality = (actual - defective) / actual if actual else None
    oee = availability * performance * quality if None not in (availability, performance, quality) else None
    return {
        "total_production": actual,
        "target": target,
        "target_achievement": actual / target * 100 if target else None,
        "efficiency": performance * 100 if performance is not None else None,
        "oee": oee * 100 if oee is not None else None,
        "availability": availability * 100 if availability is not None else None,
        "quality_rate": quality * 100 if quality is not None else None,
        "utilization": run / total_time * 100 if total_time else None,
        "defect_rate": defective / actual * 100 if actual else None,
        "defective": defective,
        "downtime_h": (unplanned + planned) / 60,
        "unplanned_h": unplanned / 60,
        "planned_h": planned / 60,
        "active_machines": n_machines,
        "shifts": len({(r["date"], r["shift"]) for r in recs}),
        "_planned_time": planned_time,
    }


def _bucket(d: str, grain: str):
    dt = date.fromisoformat(d)
    if grain == "week":
        return (dt - timedelta(days=dt.weekday())).isoformat()
    if grain == "month":
        return dt.replace(day=1).isoformat()
    return d


def stats(src: ProductionSource, start: str, end: str, line=None, shift=None, grain="day",
          live: dict | None = None, machine=None):
    recs = src.select(start, end, line, shift, machine)
    d0, d1 = date.fromisoformat(start), date.fromisoformat(end)
    span = (d1 - d0).days + 1
    pstart, pend = (d0 - timedelta(days=span)).isoformat(), (d0 - timedelta(days=1)).isoformat()
    prev = src.select(pstart, pend, line, shift, machine)
    machines = sorted({r["machine_id"] for r in recs})

    k = _kpis(recs, len(machines))
    if live:  # live count of machines currently running
        k["active_machines"] = sum(1 for mid in machines if live.get(mid, {}).get("op_status") == "Running")
    pk = _kpis(prev, len({r["machine_id"] for r in prev})) if prev else None

    # sparkline per KPI: per-bucket values
    buckets = sorted({_bucket(r["date"], grain) for r in recs})
    by_b = {b: [] for b in buckets}
    for r in recs:
        by_b[_bucket(r["date"], grain)].append(r)
    series = []
    for b in buckets:
        kb = _kpis(by_b[b], len(machines))
        rs = by_b[b]
        series.append({
            "bucket": b, "actual": kb["total_production"], "target": kb["target"],
            "oee": _round(kb["oee"]), "efficiency": _round(kb["efficiency"]),
            "utilization": _round(kb["utilization"]), "defect_rate": _round(kb["defect_rate"], 2),
            "defective": kb["defective"], "downtime_h": _round(kb["downtime_h"]),
            "planned_h": _round(kb["planned_h"]), "unplanned_h": _round(kb["unplanned_h"]),
            "inspected": kb["total_production"],
            "achievement": _round(kb["target_achievement"]),
            **{f"shift_{s}": sum(r["actual"] for r in rs if r["shift"] == s) for s in SHIFTS},
        })

    def spark(key):
        return [s[key] for s in series][-30:]

    def kpi(key, unit, better, spark_key=None, digits=1):
        cur = k.get(key)
        pv = pk.get(key) if pk else None
        change = ((cur - pv) / pv * 100) if (cur is not None and pv) else None
        return {"key": key, "value": _round(cur, digits), "unit": unit, "previous": _round(pv, digits),
                "change_pct": _round(change, 1), "better": better,
                "spark": spark(spark_key) if spark_key else []}

    kpis = [
        kpi("total_production", "units", "up", "actual", 0),
        kpi("target_achievement", "%", "up", "achievement"),
        kpi("oee", "%", "up", "oee"),
        kpi("efficiency", "%", "up", "efficiency"),
        kpi("utilization", "%", "up", "utilization"),
        kpi("defect_rate", "%", "down", "defect_rate", 2),
        kpi("downtime_h", "h", "down", "downtime_h"),
        {**kpi("active_machines", "running now", "neutral", None, 0), "previous": None, "change_pct": None,
         "of": len(machines)},
    ]

    # products / shifts
    by_product, by_shift = {}, {}
    for r in recs:
        if r["product"] != "-":
            p = by_product.setdefault(r["product"], {"actual": 0, "target": 0, "defective": 0})
            p["actual"] += r["actual"]; p["target"] += r["target"]; p["defective"] += r["defective"]
            s = by_shift.setdefault(r["shift"], {"actual": 0, "target": 0, "defective": 0})
            s["actual"] += r["actual"]; s["target"] += r["target"]; s["defective"] += r["defective"]

    # machines
    live = live or {}
    mrows = []
    for mid in machines:
        rs = [r for r in recs if r["machine_id"] == mid]
        km = _kpis(rs, 1)
        top_reason = {}
        for r in rs:
            for kk, v in r["reasons"].items():
                top_reason[kk] = top_reason.get(kk, 0) + v
        lv = live.get(mid, {})
        mrows.append({
            "id": mid, "name": rs[0]["machine"], "line": rs[0]["line"], "product": rs[0]["product"],
            "status": lv.get("op_status", "Running"), "health": lv.get("health"),
            "health_status": lv.get("status"),
            "utilization": _round(km["utilization"]), "efficiency": _round(km["efficiency"]),
            "oee": _round(km["oee"]), "downtime_h": _round(km["downtime_h"]),
            "unplanned_h": _round(km["unplanned_h"]), "planned_h": _round(km["planned_h"]),
            "actual": km["total_production"], "target": km["target"],
            "defect_rate": _round(km["defect_rate"], 2),
            "top_reason": max(top_reason, key=top_reason.get) if top_reason else None,
        })
    for m in mrows:
        reasons = []
        if m["status"] in ("Breakdown", "Maintenance", "Offline"):
            reasons.append(m["status"])
        if m["health_status"] in ("Warning", "Critical"):
            reasons.append(f"Health {m['health_status'].lower()}")
        if m["utilization"] is not None and m["utilization"] < 80:
            reasons.append("Low utilization")
        if m["oee"] is not None and m["oee"] < 65:
            reasons.append("OEE below 65%")
        m["attention"] = reasons

    # quality
    cats = {}
    for r in recs:
        for kk, v in r["defect_cats"].items():
            cats[kk] = cats.get(kk, 0) + v
    inspected = k["total_production"]
    quality = {
        "inspected": inspected, "defective": k["defective"],
        "defect_pct": _round(k["defect_rate"], 2),
        "fpy": _round(100 - k["defect_rate"], 2) if k["defect_rate"] is not None else None,
        "categories": sorted(({"name": kk, "count": v} for kk, v in cats.items()), key=lambda x: -x["count"]),
        "by_shift": {s: _round(v["defective"] / v["actual"] * 100, 2) if v["actual"] else None
                     for s, v in sorted(by_shift.items())},
    }

    # downtime
    reasons = {}
    for r in recs:
        for kk, v in r["reasons"].items():
            reasons[kk] = reasons.get(kk, 0) + v
    downtime = {
        "total_h": _round(k["downtime_h"]), "planned_h": _round(k["planned_h"]),
        "unplanned_h": _round(k["unplanned_h"]),
        "by_machine": sorted(({"id": m["id"], "name": m["name"], "planned_h": m["planned_h"],
                               "unplanned_h": m["unplanned_h"]} for m in mrows),
                             key=lambda x: -(x["planned_h"] + x["unplanned_h"])),
        "by_reason": sorted(({"reason": kk, "hours": round(v / 60, 1),
                              "type": "planned" if kk in PLANNED_REASONS else "unplanned"}
                             for kk, v in reasons.items()), key=lambda x: -x["hours"]),
    }

    return {
        "source": "simulated", "range": {"start": start, "end": end, "days": span,
                                         "prev_start": pstart, "prev_end": pend},
        "grain": grain, "record_count": len(recs),
        "kpis": kpis, "series": series,
        "by_product": [{"product": p, **v} for p, v in sorted(by_product.items())],
        "by_shift": [{"shift": s, "hours": SHIFTS[s], **v} for s, v in sorted(by_shift.items())],
        "machines": mrows, "quality": quality, "downtime": downtime,
    }


TABLE_COLS = ["date", "shift", "line", "machine", "product", "target", "actual", "efficiency",
              "defective", "downtime", "status"]


def table_rows(src: ProductionSource, start, end, line=None, shift=None, machine=None):
    rows = []
    for r in src.select(start, end, line, shift, machine):
        eff = r["actual"] / r["target"] * 100 if r["target"] else None
        down = r["planned_down"] + r["unplanned_down"]
        if r["unplanned_down"] >= 60:
            status = "Disrupted"
        elif eff is None:
            status = "Normal (utility)"
        elif eff < 85:
            status = "Below target"
        else:
            status = "On target"
        rows.append({"date": r["date"], "shift": r["shift"], "line": r["line"],
                     "machine_id": r["machine_id"], "machine": r["machine"], "product": r["product"],
                     "target": r["target"] or None, "actual": r["actual"] if r["target"] else None,
                     "efficiency": _round(eff), "defective": r["defective"] if r["target"] else None,
                     "downtime": round(down), "status": status})
    return rows


def query_table(rows, q="", sort="date", order="desc", status=None, page=1, size=25):
    if q:
        ql = q.lower()
        rows = [r for r in rows if ql in " ".join(str(r[c]) for c in TABLE_COLS if c in r).lower()
                or ql in r["machine_id"].lower()]
    if status:
        rows = [r for r in rows if r["status"] == status]
    key = sort if sort in TABLE_COLS else "date"
    rows = sorted(rows, key=lambda r: (r[key] is None, r[key] if r[key] is not None else 0,
                                       r["shift"], r["machine_id"]),
                  reverse=(order == "desc"))
    if order == "desc":  # keep None values last in both directions
        rows = [r for r in rows if r[key] is not None] + [r for r in rows if r[key] is None]
    total = len(rows)
    if size is None:  # export: everything
        return {"total": total, "page": 1, "pages": 1, "size": total, "rows": rows}
    size = max(5, min(int(size), 200))
    pages = max(1, math.ceil(total / size))
    page = max(1, min(int(page), pages))
    return {"total": total, "page": page, "pages": pages, "size": size,
            "rows": rows[(page - 1) * size: page * size]}


def to_csv(rows):
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=["date", "shift", "line", "machine_id", "machine", "product",
                                        "target", "actual", "efficiency", "defective", "downtime",
                                        "status"])
    w.writeheader()
    w.writerows(rows)
    return buf.getvalue()
