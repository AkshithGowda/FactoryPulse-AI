"""Hand-crafted features per modality (NumPy only)."""
from __future__ import annotations

import numpy as np

from .simulate import AC_FS, VIB_FS

VIB_FEATURES = ["rms", "peak", "crest", "kurtosis", "amp_1x", "amp_2x", "amp_3x",
                "band_400_800", "env_bpfo"]
AC_FEATURES = ["rms", "kurtosis", "centroid_hz", "hf_ratio_2k", "band_1k_2k", "low_band_40_120"]
VIS_FEATURES = ["mean", "std", "min", "dark_frac", "line_resp", "blob_frac", "edge_energy"]

MODALITIES = {"vibration": VIB_FEATURES, "acoustic": AC_FEATURES, "visual": VIS_FEATURES}


def _kurt(x):
    x = x - x.mean()
    s = x.std() + 1e-12
    return float(np.mean((x / s) ** 4))


def _amp_at(spec, freqs, f0, tol=2.0):
    m = np.abs(freqs - f0) <= tol
    return float(spec[m].max()) if m.any() else 0.0


def vibration_features(x, shaft_hz):
    n = len(x)
    spec = np.abs(np.fft.rfft(x * np.hanning(n))) * 2 / n * 2
    f = np.fft.rfftfreq(n, 1 / VIB_FS)
    rms = float(np.sqrt(np.mean(x ** 2)))
    peak = float(np.max(np.abs(x)))
    band = float(np.sqrt(np.sum(spec[(f >= 400) & (f <= 800)] ** 2)))
    # envelope spectrum: band-pass 400-800 Hz, rectify, look at outer-race frequency
    X = np.fft.rfft(x)
    X[(f < 400) | (f > 800)] = 0
    env = np.abs(np.fft.irfft(X, n))
    env -= env.mean()
    espec = np.abs(np.fft.rfft(env)) * 2 / n
    env_bpfo = _amp_at(espec, f, 3.58 * shaft_hz, 3.0)
    return np.array([rms, peak, peak / (rms + 1e-12), _kurt(x),
                     _amp_at(spec, f, shaft_hz), _amp_at(spec, f, 2 * shaft_hz),
                     _amp_at(spec, f, 3 * shaft_hz), band, env_bpfo])


def acoustic_features(x):
    n = len(x)
    p = np.abs(np.fft.rfft(x * np.hanning(n))) ** 2
    f = np.fft.rfftfreq(n, 1 / AC_FS)
    tot = p.sum() + 1e-12
    return np.array([
        float(np.sqrt(np.mean(x ** 2))),
        _kurt(x),
        float((f * p).sum() / tot),
        float(p[f >= 2000].sum() / tot),
        float(np.log10(p[(f >= 1000) & (f < 2000)].sum() + 1e-9)),
        float(np.log10(p[(f >= 40) & (f <= 120)].sum() + 1e-9)),
    ])


def _box_blur(img, k=5):
    pad = k // 2
    p = np.pad(img, pad, mode="edge")
    c = p.cumsum(0).cumsum(1)
    c = np.pad(c, ((1, 0), (1, 0)))
    s = c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]
    return s / (k * k)


def visual_features(img):
    local = _box_blur(img, 9)
    resid = img - local
    dark = resid < -0.12
    gy, gx = np.gradient(img)
    # thin-line response: pixel darker than both neighbours along some axis
    c = img[1:-1, 1:-1]
    lr = np.maximum.reduce([
        (img[1:-1, :-2] + img[1:-1, 2:]) / 2 - c,
        (img[:-2, 1:-1] + img[2:, 1:-1]) / 2 - c,
        (img[:-2, :-2] + img[2:, 2:]) / 2 - c,
        (img[:-2, 2:] + img[2:, :-2]) / 2 - c,
    ])
    smooth = _box_blur(img, 7)
    blob = smooth < (np.median(smooth) - 0.08)
    return np.array([
        float(img.mean()), float(img.std()), float(img.min()),
        float(dark.mean()), float(np.percentile(lr, 99.5)),
        float(blob.mean()), float(np.mean(gx ** 2 + gy ** 2)),
    ])


def extract(window: dict) -> dict:
    return {
        "vibration": vibration_features(window["vibration"], window["shaft_hz"]),
        "acoustic": acoustic_features(window["acoustic"]),
        "visual": visual_features(window["visual"]),
    }
