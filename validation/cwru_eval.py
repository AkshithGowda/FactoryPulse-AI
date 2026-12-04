"""Real-data check of the vibration detector on the CWRU bearing dataset.

Run:  python validation/download_cwru.py   (once, about 70 MB)
      python validation/cwru_eval.py        (writes reports/cwru_evaluation.json)

What is tested (vibration only: CWRU has no sound or images):
  A1  the app's vibration model exactly as shipped (trained on SIMULATED normal data)
  A2  the app's vibration features, retrained on this motor's REAL normal data
  B   features adapted to real bearings (12 kHz, envelope at the bearing's
      defect frequencies), trained on this motor's real normal data

Splits, so no window is used twice:
  - each normal recording is cut in time: first 60% train, next 20% calibrate
    (sets the alert threshold), last 20% test
  - every fault window is test only: the detectors never see a fault
Alert threshold = 99th percentile of calibration normal scores (target ~1% false alarms).

Notes: all files are treated as 12 kHz drive-end data (shaft harmonics match 12 kHz
best, including the normal files). CWRU faults are seeded (machined) and are known to
be easier to detect than faults that grow naturally in service.
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import joblib
import numpy as np
import scipy.io
from scipy.signal import decimate, hilbert
from sklearn.metrics import average_precision_score, roc_auc_score

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from fp.features import VIB_FEATURES, vibration_features  # noqa: E402
from fp.models import ModalityDetector  # noqa: E402
from validation.download_cwru import FILES, OUT as DATA  # noqa: E402

FS = 12_000
WIN = 2048                     # ~0.17 s windows for approach B
NOMINAL_RPM = {97: 1797, 98: 1772, 99: 1750, 100: 1730}
# SKF 6205 drive-end bearing, defect frequencies as multiples of shaft speed (CWRU)
BPFI, BPFO, BSF = 5.4152, 3.5848, 4.7135
B_FEATURES = ["rms", "peak", "crest", "kurtosis", "skew",
              "band_0_500", "band_500_1k", "band_1k_2k", "band_2k_3k", "band_3k_4k", "band_4k_6k",
              "env_bpfi", "env_bpfo", "env_bsf"]


def load(n):
    m = scipy.io.loadmat(DATA / f"{n}.mat")
    x = m[f"X{n:03d}_DE_time"].ravel().astype(float)
    rpm_keys = [k for k in m if k.endswith("RPM")]
    rpm = float(np.ravel(m[rpm_keys[0]])[0]) if rpm_keys else NOMINAL_RPM.get(n, 1772)
    return x, rpm


def _amp(spec, f, f0, tol):
    sel = np.abs(f - f0) <= tol
    return float(spec[sel].max()) if sel.any() else 0.0


def features_b(x, shaft_hz):
    """Features for real bearings at 12 kHz."""
    n = len(x)
    xc = x - x.mean()
    rms = np.sqrt(np.mean(xc ** 2)) + 1e-12
    p = np.abs(np.fft.rfft(xc * np.hanning(n))) ** 2
    f = np.fft.rfftfreq(n, 1 / FS)
    bands = [(0, 500), (500, 1000), (1000, 2000), (2000, 3000), (3000, 4000), (4000, 6000)]
    be = [np.log10(p[(f >= a) & (f < b)].sum() + 1e-12) for a, b in bands]
    # envelope spectrum of the 2-5 kHz band (where bearing impacts ring)
    X = np.fft.rfft(xc)
    X[(f < 2000) | (f > 5000)] = 0
    env = np.abs(hilbert(np.fft.irfft(X, n)))
    env = env - env.mean()
    es = np.abs(np.fft.rfft(env * np.hanning(n)))
    norm = np.median(es[(f > 20) & (f < 500)]) + 1e-12
    tol = 1.5 * FS / n
    envs = [_amp(es, f, k * shaft_hz, tol) / norm for k in (BPFI, BPFO, BSF)]
    return np.array([rms, np.abs(xc).max(), np.abs(xc).max() / rms,
                     float(np.mean((xc / rms) ** 4)), float(np.mean((xc / rms) ** 3)), *be, *envs])


def windows(x, size):
    k = len(x) // size
    return x[:k * size].reshape(k, size)


def build():
    """Return per-approach feature sets with split labels."""
    rows = {"B": [], "A": []}
    for n, (cond, size, load_hp) in FILES.items():
        x, rpm = load(n)
        shaft = rpm / 60
        xd = decimate(x, 6, zero_phase=True)          # 12 kHz -> 2 kHz for the app's features
        for key, sig, wsize, fx in (("B", x, WIN, lambda w: features_b(w, shaft)),
                                    ("A", xd, 2000, lambda w: vibration_features(w, shaft))):
            W = windows(sig, wsize)
            m = len(W)
            for i, w in enumerate(W):
                if cond == "normal":
                    split = "train" if i < 0.6 * m else "calib" if i < 0.8 * m else "test"
                else:
                    split = "test"
                rows[key].append((fx(w), cond, size, load_hp, split, n))
    out = {}
    for key, rs in rows.items():
        out[key] = {
            "X": np.array([r[0] for r in rs]), "cond": np.array([r[1] for r in rs]),
            "size": np.array([r[2] for r in rs]), "load": np.array([r[3] for r in rs]),
            "split": np.array([r[4] for r in rs]), "file": np.array([r[5] for r in rs]),
        }
    return out


def evaluate(det, d):
    te = d["split"] == "test"
    y = (d["cond"][te] != "normal").astype(int)
    s = det.score(d["X"][te])
    flag = s >= 0.5                                 # 0.5 = 99th pct of calibration normal
    res = {
        "test_windows": {"normal": int((y == 0).sum()), "fault": int(y.sum())},
        "false_alarm_rate": round(float(flag[y == 0].mean()), 4),
        "recall_all_faults": round(float(flag[y == 1].mean()), 4),
        "roc_auc": round(float(roc_auc_score(y, s)), 4),
        "pr_auc": round(float(average_precision_score(y, s)), 4),
        "recall_by_fault": {},
    }
    cond, size = d["cond"][te], d["size"][te]
    for c in ("inner_race", "ball", "outer_race"):
        for sz in (0.007, 0.021):
            m = (cond == c) & (size == sz)
            res["recall_by_fault"][f'{c} {sz}"'] = round(float(flag[m].mean()), 3)
    return res


def main():
    t0 = time.time()
    if not (DATA / "97.mat").exists():
        sys.exit("CWRU files missing: run python validation/download_cwru.py first")
    d = build()
    report = {
        "dataset": "CWRU Bearing Data Center, 12 kHz drive-end accelerometer, SKF 6205 bearing",
        "files": {str(n): {"condition": c, "fault_size_in": s, "load_hp": h} for n, (c, s, h) in FILES.items()},
        "split_rule": "normal recordings cut in time 60/20/20 (train/calibrate/test); fault windows test only",
        "threshold_rule": "99th percentile of calibration normal scores",
        "sample_rate_note": "all files treated as 12 kHz; shaft harmonics match 12 kHz best",
        "caveat": "CWRU faults are seeded (machined); they are easier to detect than faults that develop in service",
        "approaches": {},
    }

    # A1: shipped app model, trained on simulated data
    model = joblib.load(ROOT / "models" / "factorypulse.joblib")
    A = d["A"]
    report["approaches"]["A1_app_model_as_shipped"] = {
        "description": "App's vibration model trained on simulated data, applied to real data unchanged",
        "window": "1 s at 2 kHz (decimated)", **evaluate(model.detectors["vibration"], A)}

    # A2: same features, retrained on real normal data
    tr, ca = A["split"] == "train", A["split"] == "calib"
    detA = ModalityDetector("vibration", VIB_FEATURES).fit(A["X"][tr], A["X"][ca])
    report["approaches"]["A2_app_features_retrained"] = {
        "description": "App's vibration features, model retrained on this motor's real normal data",
        "window": "1 s at 2 kHz (decimated)", **evaluate(detA, A)}

    # B: adapted features
    B = d["B"]
    tr, ca = B["split"] == "train", B["split"] == "calib"
    detB = ModalityDetector("vibration_real", B_FEATURES).fit(B["X"][tr], B["X"][ca])
    report["approaches"]["B_adapted_features"] = {
        "description": "Features adapted to real bearings (12 kHz, envelope at defect frequencies), trained on real normal data",
        "window": "0.17 s at 12 kHz", **evaluate(detB, B)}

    # robustness checks (approach B)
    nrm = B["cond"] == "normal"
    held = {}
    for f in (97, 98, 99, 100):
        idx = np.where(nrm & (B["file"] != f))[0]
        np.random.default_rng(0).shuffle(idx)
        k = int(len(idx) * 0.75)
        det = ModalityDetector("b", B_FEATURES).fit(B["X"][idx[:k]], B["X"][idx[k:]])
        held[f"{FILES[f][2]} hp (file {f})"] = {
            "false_alarm_rate_on_unseen_load": round(float((det.score(B["X"][B["file"] == f]) >= 0.5).mean()), 3),
            "faults_caught": round(float((det.score(B["X"][~nrm]) >= 0.5).mean()), 3)}
    te = B["split"] == "test"
    y = (B["cond"][te] != "normal").astype(int)
    report["robustness"] = {
        "leave_one_load_out": held,
        "leave_one_load_out_note": "model trained on normal data from the other three loads only",
        "single_feature_roc_auc": {name: round(float(roc_auc_score(y, B["X"][te][:, i])), 3)
                                   for i, name in enumerate(B_FEATURES[:5])},
        "single_feature_note": "RMS alone separates these faults perfectly: the dataset is easy, so 100% recall mostly reflects that",
    }
    report["train_windows"] = {"A": int((A["split"] == "train").sum()), "B": int((B["split"] == "train").sum())}
    report["seconds"] = round(time.time() - t0, 1)
    (ROOT / "reports").mkdir(exist_ok=True)
    (ROOT / "reports" / "cwru_evaluation.json").write_text(json.dumps(report, indent=2))
    for k, v in report["approaches"].items():
        print(f"{k:28s} FAR {v['false_alarm_rate']:.3f}  recall {v['recall_all_faults']:.3f}  "
              f"ROC-AUC {v['roc_auc']:.3f}  test {v['test_windows']}")
        print("   ", v["recall_by_fault"])
    print("leave-one-load-out:", report["robustness"]["leave_one_load_out"])
    print(f"wrote reports/cwru_evaluation.json in {report['seconds']} s")


if __name__ == "__main__":
    main()
