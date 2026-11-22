"""Modality-specific anomaly detectors + late fusion.

Each detector is trained on NORMAL data only (no fault labels needed), so it
works for fault types it has never seen. Raw scores are calibrated so that
0.5 = the 99th percentile of normal data. Fusion combines the three
calibrated scores; which fusion rule to use is decided on validation data.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

from .features import MODALITIES


@dataclass
class ModalityDetector:
    name: str
    feature_names: list
    scaler: StandardScaler = field(default_factory=StandardScaler)
    forest: IsolationForest = None
    med: float = 0.0
    q99: float = 1.0
    f_med: np.ndarray = None
    f_mad: np.ndarray = None

    def fit(self, X_train, X_cal, seed=0):
        self.scaler.fit(X_train)
        self.forest = IsolationForest(n_estimators=200, random_state=seed)
        self.forest.fit(self.scaler.transform(X_train))
        raw = self.raw(X_cal)
        self.med, self.q99 = float(np.median(raw)), float(np.percentile(raw, 99))
        self.f_med = np.median(X_train, axis=0)
        mad = np.median(np.abs(X_train - self.f_med), axis=0) * 1.4826
        self.f_mad = np.maximum(mad, X_train.std(axis=0)) + 1e-9
        return self

    def raw(self, X):
        return -self.forest.score_samples(self.scaler.transform(np.atleast_2d(X)))

    def score(self, X):
        z = np.maximum((self.raw(X) - self.med) / (self.q99 - self.med + 1e-12), 0)
        return z ** 2 / (1 + z ** 2)

    def zscores(self, x):
        return dict(zip(self.feature_names, (np.asarray(x) - self.f_med) / self.f_mad))

    def contributions(self, x, top=3):
        """Features furthest from normal (robust z-score, shown clipped to +-99)."""
        z = (np.asarray(x) - self.f_med) / self.f_mad
        idx = np.argsort(-np.abs(z))[:top]
        return [{"feature": self.feature_names[i], "z": round(float(np.clip(z[i], -99, 99)), 1)}
                for i in idx]


class Fusion:
    """Late fusion of calibrated modality scores."""

    METHODS = ["mean", "max", "learned"]

    def __init__(self, method="learned"):
        self.method = method
        self.lr = None

    def fit(self, S, y):
        self.lr = LogisticRegression(C=1.0, class_weight="balanced").fit(S, y)
        return self

    def score(self, S, method=None):
        m = method or self.method
        S = np.atleast_2d(S)
        if m == "mean":
            return S.mean(1)
        if m == "max":
            return S.max(1)
        return self.lr.predict_proba(S)[:, 1]

    def weights(self):
        if self.lr is None:
            return {}
        w = self.lr.coef_[0]
        return {k: round(float(v), 2) for k, v in zip(MODALITIES, w)}


@dataclass
class FactoryPulseModel:
    detectors: dict
    fusion: Fusion
    thresholds: dict  # status thresholds on the fused score
    meta: dict

    def score_features(self, feats: dict) -> dict:
        s = {m: float(self.detectors[m].score(feats[m])[0]) for m in MODALITIES}
        fused = float(self.fusion.score(np.array([[s[m] for m in MODALITIES]]))[0])
        return {"modalities": s, "fused": fused}
