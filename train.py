"""Offline pipeline: simulate data -> features -> per-modality detectors -> fusion -> evaluation.

Run:  python train.py            (about 1 minute)
Writes models/factorypulse.joblib and reports/evaluation.json.

Splits (all independent random seeds):
  train  : normal only           -> fit detectors
  calib  : normal only           -> calibrate scores
  val    : normal + mild faults  -> fit fusion, pick fusion rule, set alert threshold
  test   : normal + mild faults  -> held out: never used to train or tune; reported numbers
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import joblib
import numpy as np
from sklearn.metrics import average_precision_score, roc_auc_score

from fp.features import MODALITIES, extract
from fp.models import FactoryPulseModel, Fusion, ModalityDetector
from fp.simulate import FAULTS, sample

ROOT = Path(__file__).parent


def make_set(seed, n_normal, n_per_fault, sev_range=(0.15, 0.8)):
    rng = np.random.default_rng(seed)
    X = {m: [] for m in MODALITIES}
    y, kinds, sevs = [], [], []
    plan = [(None, 0.0)] * n_normal + [(f, None) for f in FAULTS for _ in range(n_per_fault)]
    for fault, sev in plan:
        if fault is not None:
            sev = rng.uniform(*sev_range)
        feats = extract(sample(rng, fault, sev))
        for m in MODALITIES:
            X[m].append(feats[m])
        y.append(int(fault is not None))
        kinds.append(fault or "normal")
        sevs.append(sev)
    return {m: np.array(v) for m, v in X.items()}, np.array(y), np.array(kinds), np.array(sevs)


def metrics(y, s, thr):
    pred = s >= thr
    neg = y == 0
    return {
        "roc_auc": round(float(roc_auc_score(y, s)), 3),
        "pr_auc": round(float(average_precision_score(y, s)), 3),
        "recall": round(float(pred[y == 1].mean()), 3),
        "false_alarm_rate": round(float(pred[neg].mean()), 4),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--scale", type=float, default=1.0, help="dataset size multiplier")
    a = ap.parse_args()
    k = a.scale
    t0 = time.time()
    print("simulating data ...")
    Xtr, _, _, _ = make_set(1, int(2000 * k), 0)
    Xcal, _, _, _ = make_set(2, int(500 * k), 0)
    Xval, yval, kval, _ = make_set(3, int(900 * k), int(60 * k))
    Xte, yte, kte, ste = make_set(4, int(1800 * k), int(120 * k))

    print("training detectors (normal data only) ...")
    det = {m: ModalityDetector(m, f).fit(Xtr[m], Xcal[m], seed=i)
           for i, (m, f) in enumerate(MODALITIES.items())}

    def S(X):
        return np.column_stack([det[m].score(X[m]) for m in MODALITIES])

    Sval, Ste = S(Xval), S(Xte)
    fusion = Fusion().fit(Sval, yval)

    # pick fusion rule on validation PR-AUC
    val_pr = {mth: float(average_precision_score(yval, fusion.score(Sval, mth))) for mth in Fusion.METHODS}
    fusion.method = max(val_pr, key=val_pr.get)
    print("validation PR-AUC by fusion rule:", {k2: round(v, 3) for k2, v in val_pr.items()},
          "-> chosen:", fusion.method)

    # all thresholds = 99th percentile of validation NORMAL scores (target 1% false alarms)
    def thr_for(scores):
        return float(np.percentile(scores[yval == 0], 99))

    results = {}
    for i, m in enumerate(MODALITIES):
        results[f"{m} only"] = metrics(yte, Ste[:, i], thr_for(Sval[:, i]))
    for mth in Fusion.METHODS:
        name = f"fusion ({mth})"
        results[name] = metrics(yte, fusion.score(Ste, mth), thr_for(fusion.score(Sval, mth)))

    alert_thr = thr_for(fusion.score(Sval))
    crit_thr = float(np.percentile(fusion.score(Sval)[yval == 1], 50))
    fused_te = fusion.score(Ste)
    per_fault = {}
    for f in FAULTS:
        msk = kte == f
        row = {m: round(float((Ste[msk, i] >= thr_for(Sval[:, i])).mean()), 2)
               for i, m in enumerate(MODALITIES)}
        row["fused"] = round(float((fused_te[msk] >= alert_thr).mean()), 2)
        per_fault[f] = row

    model = FactoryPulseModel(
        detectors=det, fusion=fusion,
        thresholds={"watch": round(alert_thr * 0.6, 4), "warning": round(alert_thr, 4),
                    "critical": round(max(crit_thr, alert_thr + 0.05), 4)},
        meta={"trained_at": time.strftime("%Y-%m-%d %H:%M"), "fusion": fusion.method,
              "fusion_weights": fusion.weights()},
    )
    (ROOT / "models").mkdir(exist_ok=True)
    (ROOT / "reports").mkdir(exist_ok=True)
    joblib.dump(model, ROOT / "models" / "factorypulse.joblib")

    report = {
        "data": "simulated, physics-inspired (see fp/simulate.py); not real plant data",
        "sizes": {"train_normal": len(Xtr["vibration"]), "calib_normal": len(Xcal["vibration"]),
                  "val": {"normal": int((yval == 0).sum()), "fault": int(yval.sum())},
                  "test": {"normal": int((yte == 0).sum()), "fault": int(yte.sum())}},
        "fault_severity_range": [0.15, 0.8],
        "threshold_rule": "99th percentile of validation normal scores (target 1% false alarms)",
        "chosen_fusion": fusion.method,
        "fusion_weights": fusion.weights(),
        "val_pr_auc_by_fusion": {k2: round(v, 3) for k2, v in val_pr.items()},
        "test_results": results,
        "test_recall_by_fault": per_fault,
        "status_thresholds": model.thresholds,
        "train_seconds": round(time.time() - t0, 1),
    }
    (ROOT / "reports" / "evaluation.json").write_text(json.dumps(report, indent=2))
    print(json.dumps({"test_results": results, "test_recall_by_fault": per_fault}, indent=2))
    print(f"saved model + report in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
