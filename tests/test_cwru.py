import sys
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from validation.cwru_eval import B_FEATURES, FS, features_b  # noqa: E402


def test_adapted_features_shape_and_impacts():
    rng = np.random.default_rng(0)
    t = np.arange(2048) / FS
    normal = 0.05 * np.sin(2 * np.pi * 30 * t) + rng.normal(0, 0.02, len(t))
    impacts = normal.copy()
    ring = np.exp(-np.arange(60) / 8) * np.sin(2 * np.pi * 3500 * np.arange(60) / FS)
    for k in range(0, len(t) - 60, int(FS / (5.4152 * 30))):   # inner-race impact rate
        impacts[k:k + 60] += 0.6 * ring
    fn, fi = features_b(normal, 30), features_b(impacts, 30)
    assert fn.shape == (len(B_FEATURES),) and np.isfinite(fn).all()
    i = B_FEATURES.index
    assert fi[i("kurtosis")] > fn[i("kurtosis")]
    assert fi[i("env_bpfi")] > fn[i("env_bpfi")]


def test_cwru_endpoint_ok():
    import app as server
    from conftest import login
    with TestClient(server.app) as c:
        login(c)
        r = c.get("/api/evaluation/cwru")
        assert r.status_code == 200
