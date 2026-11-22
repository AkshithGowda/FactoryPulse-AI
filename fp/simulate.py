"""Physics-inspired simulator for three sensor modalities.

Each call returns one "window" of raw data for one machine:
  - vibration: 1 s accelerometer trace at 2 kHz
  - acoustic : 0.5 s microphone trace at 8 kHz
  - visual   : 64x64 grayscale inspection frame of the machine surface

Faults and the modalities they show up in (by design, faults are only partly
visible in any single modality, so we can measure whether fusion helps):
  bearing     -> vibration (impacts at the outer-race frequency) + acoustic (clicks)
  imbalance   -> vibration (1x shaft amplitude rises)
  misalignment-> vibration (2x shaft amplitude) + acoustic (low hum)
  leak        -> acoustic (broadband hiss above 2 kHz)
  crack       -> visual (thin dark line on the surface)
  corrosion   -> visual (dark blotches)
`severity` in [0, 1] scales how strong the fault is.
"""
from __future__ import annotations

import numpy as np

VIB_FS, VIB_N = 2000, 2000
AC_FS, AC_N = 8000, 4000
IMG = 64

FAULTS = ["bearing", "imbalance", "misalignment", "leak", "crack", "corrosion"]


def _vibration(rng, shaft_hz, fault, sev):
    t = np.arange(VIB_N) / VIB_FS
    ph = rng.uniform(0, 2 * np.pi, 3)
    a1 = 1.0 * rng.uniform(0.9, 1.1)
    a2 = 0.30 * rng.uniform(0.85, 1.15)
    x = a1 * np.sin(2 * np.pi * shaft_hz * t + ph[0])
    x += a2 * np.sin(2 * np.pi * 2 * shaft_hz * t + ph[1])
    x += 0.10 * np.sin(2 * np.pi * 3 * shaft_hz * t + ph[2])
    x += rng.normal(0, 0.25 * rng.uniform(0.9, 1.15), VIB_N)
    if fault == "imbalance":
        x += 1.1 * sev * np.sin(2 * np.pi * shaft_hz * t + ph[0])
    elif fault == "misalignment":
        x += 0.9 * sev * np.sin(2 * np.pi * 2 * shaft_hz * t + ph[1])
        x += 0.35 * sev * np.sin(2 * np.pi * 3 * shaft_hz * t + ph[2])
    elif fault == "bearing":
        bpfo = 3.58 * shaft_hz
        period = int(VIB_FS / bpfo)
        start = rng.integers(0, period)
        ring = np.exp(-np.arange(40) / 6.0) * np.sin(2 * np.pi * 620 * np.arange(40) / VIB_FS)
        for k in range(start, VIB_N - 40, period):
            x[k:k + 40] += 2.6 * sev * rng.uniform(0.6, 1.2) * ring
    return x


def _acoustic(rng, shaft_hz, fault, sev):
    t = np.arange(AC_N) / AC_FS
    hum = 50 * rng.uniform(0.98, 1.02)
    x = 0.5 * np.sin(2 * np.pi * hum * t) + 0.25 * np.sin(2 * np.pi * 2 * hum * t)
    x += 0.15 * np.sin(2 * np.pi * 8 * shaft_hz * t + rng.uniform(0, 6.3))
    # pink-ish background noise
    w = rng.normal(0, 1, AC_N)
    x += 0.22 * np.convolve(w, np.ones(4) / 4, mode="same") * rng.uniform(0.85, 1.2)
    if fault == "leak":
        hiss = rng.normal(0, 1, AC_N)
        spec = np.fft.rfft(hiss)
        f = np.fft.rfftfreq(AC_N, 1 / AC_FS)
        spec[f < 2000] = 0
        x += 0.55 * sev * np.fft.irfft(spec, AC_N) / max(np.std(np.fft.irfft(spec, AC_N)), 1e-9)
    elif fault == "bearing":
        period = int(AC_FS / (3.58 * shaft_hz))
        click = np.exp(-np.arange(30) / 4.0) * rng.normal(0, 1, 30)
        for k in range(rng.integers(0, period), AC_N - 30, period):
            x[k:k + 30] += 1.4 * sev * click
    elif fault == "misalignment":
        x += 0.5 * sev * np.sin(2 * np.pi * 2 * shaft_hz * t)
    return x


def _visual(rng, fault, sev):
    yy, xx = np.mgrid[0:IMG, 0:IMG]
    base = 0.55 + 0.05 * np.sin(xx / rng.uniform(5, 9) + rng.uniform(0, 6))
    img = base + rng.normal(0, 0.05, (IMG, IMG))
    # brushed-metal streaks
    img += 0.03 * np.sin(yy * rng.uniform(1.5, 2.5))
    if fault == "crack":
        x0, y0 = rng.uniform(10, 54, 2)
        ang = rng.uniform(0, np.pi)
        length = 15 + 30 * sev
        d = np.abs((xx - x0) * np.sin(ang) - (yy - y0) * np.cos(ang))
        along = (xx - x0) * np.cos(ang) + (yy - y0) * np.sin(ang)
        mask = (d < 0.9 + 0.8 * sev) & (np.abs(along) < length / 2)
        img[mask] -= 0.12 + 0.35 * sev
    elif fault == "corrosion":
        for _ in range(1 + int(5 * sev)):
            cx, cy = rng.uniform(5, 59, 2)
            r = rng.uniform(2, 3 + 5 * sev)
            blob = np.exp(-((xx - cx) ** 2 + (yy - cy) ** 2) / (2 * r * r))
            img -= (0.1 + 0.3 * sev) * blob
    return np.clip(img, 0, 1)


def sample(rng: np.random.Generator, fault: str | None = None, sev: float = 0.0,
           shaft_hz: float | None = None) -> dict:
    """One window of all three modalities for one machine."""
    if shaft_hz is None:
        shaft_hz = rng.uniform(22, 30)
    f = fault if (fault and sev > 0) else None
    return {
        "vibration": _vibration(rng, shaft_hz, f, sev),
        "acoustic": _acoustic(rng, shaft_hz, f, sev),
        "visual": _visual(rng, f, sev),
        "shaft_hz": shaft_hz,
    }
