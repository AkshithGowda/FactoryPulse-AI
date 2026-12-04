"""Download the CWRU bearing files used for real-data validation (about 50 MB).

Source: Case Western Reserve University Bearing Data Center,
https://engineering.case.edu/bearingdatacenter
Files land in data/cwru/ (git-ignored). Run:  python validation/download_cwru.py
"""
from __future__ import annotations

import sys
import urllib.request
from pathlib import Path

BASE = "https://engineering.case.edu/sites/default/files/{}.mat"
OUT = Path(__file__).resolve().parents[1] / "data" / "cwru"

# file number -> (condition, fault size in inches, motor load hp)
FILES = {
    97: ("normal", 0, 0), 98: ("normal", 0, 1), 99: ("normal", 0, 2), 100: ("normal", 0, 3),
    105: ("inner_race", 0.007, 0), 108: ("inner_race", 0.007, 3),
    209: ("inner_race", 0.021, 0), 212: ("inner_race", 0.021, 3),
    118: ("ball", 0.007, 0), 121: ("ball", 0.007, 3),
    222: ("ball", 0.021, 0), 225: ("ball", 0.021, 3),
    130: ("outer_race", 0.007, 0), 133: ("outer_race", 0.007, 3),
    234: ("outer_race", 0.021, 0), 237: ("outer_race", 0.021, 3),
}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    total = 0
    for n in FILES:
        dst = OUT / f"{n}.mat"
        if dst.exists() and dst.stat().st_size > 100_000:
            total += dst.stat().st_size
            continue
        print(f"downloading {n}.mat ...", flush=True)
        with urllib.request.urlopen(BASE.format(n), timeout=120) as r:
            data = r.read()
        if not data.startswith(b"MATLAB"):
            sys.exit(f"{n}.mat does not look like a MATLAB file; stopping")
        dst.write_bytes(data)
        total += len(data)
    print(f"done: {len(FILES)} files, {total / 1e6:.1f} MB in {OUT}")


if __name__ == "__main__":
    main()
