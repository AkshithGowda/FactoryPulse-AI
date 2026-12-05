# FactoryPulse AI

Team Alpha Seekers · RNS Institute of Technology, Bengaluru · Visionet Techthon 2026

FactoryPulse AI watches machines through three signals (**vibration, sound and an inspection image**), scores each
with its own anomaly model, combines them into one health score, explains what looks wrong, and links every alert
to a work order, so the loop from detection to repair happens in one tool.

## Run it

Windows: double-click `run.bat`. The first run creates `.venv` and installs the packages.

Any OS:

```
pip install -r requirements.txt
python app.py
```

Open http://localhost:8000. A trained model is included; if `models/` is missing, `app.py` runs `train.py` first (about 15 s).
Run `python demo_scenario.py` in a second terminal to put four machines into fault states for a demo.

### Sign in

The app opens on a sign-in page. On first start it creates accounts from `users.json` if that file exists, otherwise from the demo accounts in `users.example.json` (usernames and passwords are listed there). Users are stored in `data/users.db` with salted PBKDF2 password hashes.

| Role | Can do |
|---|---|
| Viewer | See every page, change nothing |
| Technician | Acknowledge alerts, create work orders, move work orders through the board |
| Engineer | Everything a technician can, plus assign, escalate, resolve and run demo faults |
| Admin | Everything, plus the user list (`/api/users`) |

The server checks the role on every action, and the buttons a role cannot use are hidden. Every action in the activity log shows who did it. Five wrong passwords in five minutes lock that username out for five minutes. Sessions last 12 hours of inactivity and end when the server restarts.

To use your own accounts: copy `users.example.json` to `users.json` (git ignores it), edit names, roles and passwords (at least 8 characters), delete `data/users.db` and restart. Set `FP_HTTPS=1` when serving over HTTPS so the session cookie is marked secure.

## What the app does

| Page | What you can do |
|---|---|
| Operations | 3D plant view (illustrative), live health per machine, alerts with the signal, top deviations and a suggested check. Acknowledge, escalate, resolve, or turn an alert into a work order. Inject a demo fault and watch it develop |
| Work orders | Board from open to in progress to done. Assign and reassign technicians, due dates, P1 and overdue flags. Completing a corrective order repairs the machine and the alert resolves itself |
| Statistics | Production, OEE, quality and downtime by line, shift and machine, with filters, search, CSV export and a per-machine drill-down. **Production records are simulated** (no MES link) and labelled so in the app |
| Model | Simulated test results and the real-data check on CWRU bearings |

## How it works

| Stage | File | What |
|---|---|---|
| Signals | `fp/simulate.py` | Physics-inspired simulator: 1 s vibration at 2 kHz, 0.5 s sound at 8 kHz, 64 × 64 image. Six fault types, severity 0 to 1 |
| Features | `fp/features.py` | Vibration: RMS, crest, kurtosis, shaft harmonics, bearing band, envelope. Sound: spectral centroid, energy above 2 kHz, bands. Image: dark-pixel fraction, line response, blob fraction |
| Detectors | `fp/models.py` | One Isolation Forest per signal, trained on **normal data only**. Scores calibrated so 0.5 = 99th percentile of normal |
| Fusion | `fp/models.py` | Mean, max or learned rule, picked on validation PR-AUC (max won) |
| Training | `train.py` | Train and calibrate on normal data; validate and test on separate sets. The test set is never used to train or tune |
| Live engine | `fp/engine.py` | 1 s cycle per machine: smoothed score, health 0 to 100, status, alerts, rule-based advice, work orders, activity log (SQLite) |
| API | `app.py` | FastAPI REST endpoints for machines, alerts, work orders, team, events, statistics and evaluation |
| Dashboard | `static/` | Plain JavaScript, SVG charts, Three.js (vendored, works offline) |
| Real-data check | `validation/` | CWRU bearing download and evaluation |

Health bands: 85 and above healthy, 60 to 85 watch, 35 to 60 warning, below 35 critical.

## Results

### Simulated data (held out: 1,800 normal and 720 faulty windows)

| Detector | PR-AUC | Faults caught | False alarms |
|---|---|---|---|
| Vibration only | 0.698 | 43.2% | 0.67% |
| Sound only | 0.697 | 44.3% | 0.61% |
| Image only | 0.594 | 32.8% | 0.89% |
| **Fusion (max)** | **0.985** | **88.7%** | **0.83%** |

We designed each simulated fault to show in one or two signals, so a fusion gain is expected here.
Fusion catches fewer imbalance faults than vibration alone (67% against 87%). Full numbers: `reports/evaluation.json`.

### Real data: CWRU bearings (vibration only)

```
python validation/download_cwru.py   # about 70 MB, Case Western Reserve University Bearing Data Center
python validation/cwru_eval.py       # writes reports/cwru_evaluation.json
```

Normal recordings are split in time (60% train, 20% threshold, 20% test). Fault windows are test only.

| Approach | Faults caught | False alarms | Test windows |
|---|---|---|---|
| Simulation-trained model, unchanged | 100% | **100%** | 28 normal + 120 fault |
| App features, retrained on real normal data | 100% | 10.7% | 28 + 120 |
| **Adapted bearing features** | **100%** | **3.0%** | 164 + 709 |

What it taught us:

- **Retrain on each machine.** The simulation-trained model flagged every real window, normal ones included.
- **Cover every operating load.** Trained without the 0 hp recording, the model raised 37% false alarms on it (1 to 4% for other loads).
- **CWRU is easy.** RMS alone separates these seeded faults perfectly, so 100% caught is not proof for faults that develop slowly in service.

## Limits

- Live signals and production records are simulated. Only the vibration model has been checked on real data.
- Login and roles are basic: no password reset, user admin page or single sign-on, and sessions are kept in memory. Add HTTPS, SSO and a tamper-proof audit log before any pilot.
- Advice comes from rules, not an LLM. AI agents (triage, planner, reviewer) are planned, not built.
- The 3D models are illustrative, not scans of real machines.

## Tests

```
python -m pytest -q
```

15 tests: simulator, features, detectors, health bands, API, alert to work order to repair loop, statistics, real-data features, login, roles and lockout.

## Credits

NumPy, SciPy, scikit-learn, FastAPI, Uvicorn, Three.js, Inter and JetBrains Mono fonts (licences in `static/vendor/`),
CWRU Bearing Data Center data. Built with AI coding assistance (Claude).
