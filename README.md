# FactoryPulse AI — prototype

Team Alpha Seekers · RNS Institute of Technology · Visionet Talent Quest 2026 (Techthon)

Multimodal machine-health monitor: **vibration + acoustic + visual** signals are each scored by their own
anomaly detector, then fused into one health score, status, alert and suggested inspection.

## Run (Windows)

Double-click `run.bat` (first run creates `.venv` and installs packages), or:

```
pip install -r requirements.txt
python app.py
```

Open http://localhost:8000. A trained model is included; if `models/` is missing, `app.py` runs `train.py` first (~15 s).

## Demo script (2 min)

1. Plant tab: 6 machines, all Healthy, health ~90-100.
2. Select **Coolant Pump P-2** -> fault `bearing` -> **Inject fault**. It degrades slowly:
   Healthy -> Watch -> Warning -> Critical. Watch the vibration spectrum (impacts in the bearing band) and the alert:
   "Inspect bearing ...", with the top deviating features.
3. Select **Hydraulic Press 2** -> `crack`: only the **visual** score rises; the inspection frame shows the crack.
4. Select **Air Compressor C-1** -> `leak`: only the **acoustic** score rises (hiss above 2 kHz).
5. **Acknowledge** an alert. **Repair / reset** -> machine recovers, alert auto-resolves.
6. **Model validation** tab: single-signal vs fused detection on a held-out test set.

## How it works

| Stage | File | What |
|---|---|---|
| Data | `fp/simulate.py` | Physics-inspired simulator: 1 s vibration @2 kHz, 0.5 s audio @8 kHz, 64x64 inspection frame. 6 fault types, severity 0-1 |
| Features | `fp/features.py` | Vibration: RMS, crest, kurtosis, 1x/2x/3x shaft amplitude, bearing band, envelope at BPFO. Acoustic: centroid, >2 kHz ratio, bands. Visual: dark-pixel fraction, line response, blob fraction, edges |
| Detectors | `fp/models.py` | One IsolationForest per modality, trained on **normal data only**; scores calibrated so 0.5 = 99th percentile of normal |
| Fusion | `fp/models.py` | mean / max / learned (logistic regression); rule picked on validation PR-AUC |
| Offline pipeline | `train.py` | train (normal) / calibrate (normal) / validate / test splits with separate seeds; test scored once |
| Live engine | `fp/engine.py` | 1 s tick per machine, smoothed fused score -> health 0-100 -> status, alerts in SQLite, rule-based suggestions |
| API | `app.py` | FastAPI: `/api/machines`, `/api/machines/{id}`, `/inject`, `/reset`, `/api/alerts`, `/ack`, `/api/evaluation`, `/api/health` |
| UI | `static/` | Dashboard (no build step) |
| Tests | `tests/` | `python -m pytest -q` (8 tests) |

## Results (held-out simulated test set: 1,800 normal + 720 faulty windows, mild-moderate faults)

| Detector | PR-AUC | Recall | False alarms |
|---|---|---|---|
| Vibration only | 0.698 | 43.2% | 0.67% |
| Acoustic only | 0.697 | 44.3% | 0.61% |
| Visual only | 0.594 | 32.8% | 0.89% |
| **Fusion (max), chosen** | **0.985** | **88.7%** | **0.83%** |

Threshold for every row: 99th percentile of normal validation scores. Full numbers: `reports/evaluation.json`.

**Honest limits.** Data is simulated, and each fault was designed to show in one or two modalities, so fusion
helping here is expected; it must be re-tested on real data (e.g. CWRU bearings, MIMII sounds, MVTec images,
or plant sensors). Fusion costs some recall on imbalance (87% vibration-only vs 67% fused). Suggestions are
rule-based decision support, not a diagnosis.
