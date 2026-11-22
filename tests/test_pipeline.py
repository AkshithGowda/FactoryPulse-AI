import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fp.features import MODALITIES, extract  # noqa: E402
from fp.models import ModalityDetector  # noqa: E402
from fp.simulate import FAULTS, sample  # noqa: E402
from fp.engine import health_from  # noqa: E402


def test_sample_shapes():
    w = sample(np.random.default_rng(0))
    assert w["vibration"].shape == (2000,)
    assert w["acoustic"].shape == (4000,)
    assert w["visual"].shape == (64, 64)


def test_feature_lengths():
    f = extract(sample(np.random.default_rng(1)))
    for m, names in MODALITIES.items():
        assert f[m].shape == (len(names),)
        assert np.isfinite(f[m]).all()


@pytest.mark.parametrize("fault,modality", [("bearing", "vibration"), ("leak", "acoustic"), ("crack", "visual")])
def test_detector_flags_strong_fault(fault, modality):
    rng = np.random.default_rng(2)
    X = np.array([extract(sample(rng))[modality] for _ in range(300)])
    det = ModalityDetector(modality, MODALITIES[modality]).fit(X[:200], X[200:])
    normal = det.score(np.array([extract(sample(rng))[modality] for _ in range(30)])).mean()
    faulty = det.score(np.array([extract(sample(rng, fault, 0.9))[modality] for _ in range(30)])).mean()
    assert faulty > 0.5 > normal


def test_health_mapping_monotonic():
    th = {"watch": 0.3, "warning": 0.6, "critical": 0.8}
    vals = [health_from(s, th) for s in np.linspace(0, 1, 21)]
    assert vals[0] == 100 and vals[-1] == 0
    assert all(a >= b for a, b in zip(vals, vals[1:]))
    assert health_from(0.6, th) == 60


def test_all_faults_simulate():
    rng = np.random.default_rng(3)
    for f in FAULTS:
        assert np.isfinite(extract(sample(rng, f, 0.5))["vibration"]).all()
