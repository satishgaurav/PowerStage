"""Engine tests pinned to reference numbers: TI's LM61460 Design Tool workbook and the TPS7H4003-SEP datasheet
design example (SLVSG41 section 8.2)."""
from __future__ import annotations

import math

import numpy as np
import pytest
from fastapi.testclient import TestClient

from powerstage import control, dynamics, eseries
from powerstage.analysis import analyze, rt_to_fsw
from powerstage.presets import defaults, preset, presets
from powerstage.server.app import create_app
from powerstage.studies import monte_carlo, sweep


def row(res: dict, label_start: str) -> dict:
    for s in res["sections"]:
        for r in s["rows"]:
            if r["kind"] != "in" and r["label"].startswith(label_start):
                return r
    raise KeyError(label_start)


def check(res: dict, title: str) -> dict:
    return next(c for c in res["checks"] if c["title"].startswith(title))


# -- E-series -----------------------------------------------------------------------------------------

def test_eseries():
    assert eseries.nearest(33.20582) == 33.2
    assert eseries.nearest(47.805) == 47.5
    assert eseries.nearest(25.0) == 24.9
    assert eseries.nearest(12.8, eseries.E12) == 12
    assert eseries.next_up(3.9993) == 4.7
    assert math.isnan(eseries.nearest(-1))


# -- LM61460: TI workbook -----------------------------------------------------------------------------

# (gain dB, phase deg) at 1 Hz, 10 Hz ... 1 MHz from the workbook's Case1 (VIN 8 V) and Case3 (VIN 16 V) sheets
LM_REF = {
    8: [(85.66, 173.52), (82.13, 131.25), (64.60, 92.94), (43.85, 71.00), (14.36, 51.85), (-7.56, -9.28), (-85.65, -332.54)],
    16: [(85.66, 173.52), (82.13, 131.25), (64.60, 92.95), (43.85, 71.10), (14.38, 52.84), (-6.61, -4.76), (-85.42, -336.02)],
}


@pytest.mark.parametrize("vin", [8, 16])
def test_lm61460_loop_matches_workbook(vin):
    p = defaults("lm61460")
    feat = preset("lm61460")["features"]
    fsw = rt_to_fsw(feat, p["rt"])
    assert fsw == pytest.approx(400069.19, rel=1e-6)
    f = dynamics.log_grid(1, 1e7, 40)
    t, _ = control.loop("pcm_internal", p, feat, vin, fsw, f)
    b = dynamics.bode(t, f)
    for k, (g, ph) in enumerate(LM_REF[vin]):
        assert b["gain"][k * 40] == pytest.approx(g, abs=0.01)
        assert b["phase"][k * 40] == pytest.approx(ph, abs=0.02)


def test_lm61460_calculator_values():
    res = analyze({"preset": "lm61460"})
    assert row(res, "R_{T} for target")["value"] == [pytest.approx(33.2058, abs=1e-3), 33.2]
    assert row(res, "L for ripple")["value"] == pytest.approx(3.0382, abs=1e-3)
    assert row(res, "L to avoid")["value"] == pytest.approx(3.9993, abs=1e-3)
    assert row(res, "C for load step (C01)")["value"] == pytest.approx(89.106, abs=0.01)
    assert row(res, "C for stability (C03)")["value"] == pytest.approx(66.829, abs=0.01)
    assert row(res, "R_{ENB} for start")["value"] == [pytest.approx(47.805, abs=0.01), 47.5]
    assert row(res, "R_{FBB} calculated")["value"] == [pytest.approx(25.0), 24.9]
    assert row(res, "Turn-on voltage")["value"] == pytest.approx(4.48365, abs=1e-4)
    nom = next(c for c in res["loop"]["cases"] if c["k"] == "nom")
    assert nom["fc"] == pytest.approx(45.4e3, rel=0.02)
    assert nom["pm"] == pytest.approx(48.1, abs=0.5)


def test_lm61460_thermal_matches_datasheet_curves():
    """Max ambient at full load against datasheet Fig. 32 (400 kHz) and Fig. 33 (2.1 MHz), VOUT 5 V, 25 °C/W."""
    from powerstage.analysis import losses
    p = defaults("lm61460")
    # points read off the two figures: (VIN, fsw, IOUT, max ambient °C)
    pts = [(13.5, 400e3, 5, 110), (13.5, 400e3, 6, 94.5), (24, 400e3, 6, 93), (24, 400e3, 4.5, 114.5),
           (13.5, 2.1e6, 4, 110), (13.5, 2.1e6, 6, 75), (24, 2.1e6, 5, 82), (24, 2.1e6, 3, 112)]
    for vin, fsw, io, ta_ref in pts:
        ta = p["tjMax"] - losses(p, vin, fsw, io)["pic"] * p["rthja"]
        assert ta == pytest.approx(ta_ref, abs=4)


# -- TPS7H4003-SEP: datasheet design example ---------------------------------------------------------

def test_tps7h4003_datasheet_example():
    res = analyze({"preset": "tps7h4003", "params": {"vinMax": 5, "Lder": 0.9, "L": 0.9, "rt": 166.13}})
    # RT for 500 kHz (Eq. 4) and the 165 kΩ check point of the electrical table
    assert row(res, "R_{T} for target")["value"][0] == pytest.approx(166.1, abs=0.3)
    assert row(res, "L for ripple")["value"] == pytest.approx(0.889, abs=0.002)  # "0.9 µH"
    assert row(res, "Ripple current")["value"][0] == pytest.approx(1.78, abs=0.01)  # "1.8 A"
    assert row(res, "C for load step")["value"] == pytest.approx(720, abs=0.5)  # Eq. 27: 720 µF
    assert row(res, "C for ripple")["value"] == pytest.approx(22.2, abs=0.3)  # Eq. 28: 22.5 µF with 1.8 A
    assert row(res, "R_{FBB} calculated")["value"][0] == pytest.approx(15.32, abs=0.01)
    assert row(res, "R3 for target")["value"][0] == pytest.approx(8.66, abs=0.02)  # 8.66 kΩ at f_co 30 kHz
    assert row(res, "C1 to cancel")["value"][0] == pytest.approx(12.3, abs=0.6)  # "12 nF"
    assert row(res, "Estimated input ripple")["value"] == pytest.approx(11.4, abs=0.1)  # 11.4 mV
    assert row(res, "Soft-start time")["value"] == pytest.approx(1.936, abs=0.01)  # "about 2 ms" with 10 nF
    # UVLO with the example's 10 kΩ / 3.4 kΩ: about 4.4 V start, 4.3 V stop
    assert row(res, "Turn-on voltage")["value"] == pytest.approx(4.43, abs=0.01)
    assert row(res, "Turn-off voltage")["value"] == pytest.approx(4.28, abs=0.01)
    # R1 from Eq. 2 for a 4.5 V start, then R2 from Eq. 3 put the start back at 4.5 V
    r1 = row(res, "R1 (EN top)")["value"][0]
    r2 = row(res, "R2 (EN bottom)")["value"][0]
    res2 = analyze({"preset": "tps7h4003", "params": {"rent": r1, "renb": r2}})
    assert row(res2, "Turn-on voltage")["value"] == pytest.approx(4.5, abs=0.005)
    assert row(res2, "Turn-off voltage")["value"] == pytest.approx(4.3, abs=0.005)


def test_tps7h4003_loop_crosses_near_target():
    """R3 from Eq. 19 aims at 30 kHz; the 2 mF / 2 mΩ bank's ESR zero (40 kHz), which Eq. 19 ignores, lifts the
    gain near crossover, so the model crosses a little higher."""
    res = analyze({"preset": "tps7h4003"})
    for c in res["loop"]["cases"]:
        assert 28e3 < c["fc"] < 50e3
        assert c["pm"] > 45
    assert res["step"]["peak"] < 0  # a load increase pulls VOUT down


def test_rt_models_invert():
    for pid in presets():
        feat = preset(pid)["features"]
        from powerstage.analysis import fsw_to_rt
        assert rt_to_fsw(feat, fsw_to_rt(feat, 450e3)) == pytest.approx(450e3)


# -- dynamics -----------------------------------------------------------------------------------------

def test_load_step_settles_to_closed_loop_dc_impedance():
    p = defaults("lm61460")
    feat = preset("lm61460")["features"]
    fsw = rt_to_fsw(feat, p["rt"])
    s = dynamics.load_step(p, feat, "pcm_internal", 12, fsw, 45e3, 2.0)
    # the capacitor alone would droop 2 A / (2π · 45 kHz · 88 µF) ≈ 80 mV; the loop answers within that order
    assert -0.15 < s["peak"] < -0.02
    assert abs(s["v"][-1]) < 0.2 * abs(s["peak"] * 1e3)


def test_every_preset_analyses_and_is_json_safe():
    client = TestClient(create_app(web_dist=None))
    for pid in presets():
        r = client.post("/api/analyze", json={"preset": pid, "params": {}})
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["sections"] and body["checks"] and body["loop"]["cases"]
        assert all(np.isfinite([x for x in body["loop"]["cases"][0]["gain"] if x is not None]))


def test_api_errors_are_422():
    client = TestClient(create_app(web_dist=None))
    assert client.post("/api/analyze", json={"preset": "nope"}).status_code == 422
    assert client.post("/api/sweep", json={"design": {"preset": "lm61460"}, "key": "nope", "start": 1, "stop": 2}).status_code == 422


def test_sweep_and_monte_carlo():
    sw = sweep({"preset": "lm61460", "params": {}}, "cff", 0, 100, 6)
    pm = sw["series"]["pmMin"]
    assert len(pm) == 6 and pm[-1] != pm[0]
    mc = monte_carlo({"preset": "tps7h4003", "params": {}}, n=30)
    st = mc["stats"]["voutSet"]
    assert st["min"] < 1.0 < st["max"]
    assert sum(mc["pmHist"]["counts"]) == 30
