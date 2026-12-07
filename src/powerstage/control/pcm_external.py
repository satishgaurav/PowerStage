"""Peak-current-mode buck with an external transconductance error amplifier and Type 2 compensation.

Power stage (Ridley's current-mode model, simplified): G_ps(s) = g_mps · R_L · (1 + s/ω_esr) / (1 + s/ω_p) · H_s(s),
with the sampling double pole H_s at fsw/2 and Q set by the slope compensation. The error amplifier drives the
COMP network exactly: Z_COMP = R_O,ea ∥ C_O,ea ∥ (R3 + 1/sC1) ∥ 1/sC2. The divider includes an optional C_FF.
Design equations (R3, C1, C2) follow TPS7H4003-SEP datasheet section 7.3.16.
"""
from __future__ import annotations

import math

import numpy as np

TAU = 2 * math.pi


def slope_sc(p: dict, feat: dict, fsw: float) -> float:
    """Slope compensation in A/s from R_SC (datasheet Eq. 11 solved for SC, SC in A/µs, fsw in kHz)."""
    sc = feat["slope_comp"]
    den = p["rsc"] + sc["c"] - sc["a"] / (fsw / 1e3)
    return sc["b"] / den * 1e6 if den > 0 else math.inf


def params(p: dict, feat: dict, vin: float, fsw: float) -> dict:
    vo, io = p["vout"], p["iout"]
    d = min(vo / vin, 0.999)
    rload = vo / io
    ccer = p["coCer"] * (1 - p["coCerDer"] / 100) * 1e-6
    cel = p["coEl"] * (1 - p["coElDer"] / 100) * 1e-6
    cout = ccer + cel
    esr = p["esr"] * 1e-3
    L = p["Lder"] * 1e-6
    se = slope_sc(p, feat, fsw)
    sn = (vin - vo) / L
    mc = 1 + se / sn if sn > 0 else math.inf
    qden = mc * (1 - d) - 0.5
    fp = 1 / (TAU * cout * rload) + qden / (TAU * fsw * L * cout) if qden > 0 else 1 / (TAU * cout * rload)
    return {
        "D": d, "Rload": rload, "cout": cout, "cel": cel, "esr": esr, "L": L, "se": se, "sn": sn, "mc": mc,
        "Q": 1 / (math.pi * qden) if qden > 0 else math.nan, "fn": fsw / 2, "fp": fp,
        "fz_esr": 1 / (TAU * cel * esr) if cel > 0 and esr > 0 else math.inf,
        "gmps": p["gmps"], "gmea": p["gmea"] * 1e-6, "roea": p["roea"] * 1e6, "coea": p["coea"] * 1e-12,
        "r3": p["r3"] * 1e3, "c1": p["c1"] * 1e-9, "c2": p["c2"] * 1e-12, "Kfb": p["vref"] / vo,
        "rtop": p["rfbt"] * 1e3, "rbot": p["rfbb"] * 1e3, "cff": p["cff"] * 1e-12,
    }


def loop(p: dict, feat: dict, vin: float, fsw: float, f: np.ndarray) -> tuple[np.ndarray, dict]:
    m = params(p, feat, vin, fsw)
    s = 1j * TAU * f
    q = m["Q"] if math.isfinite(m["Q"]) else 1e6  # an unstable inner loop shows up as a sharp resonance
    wn = TAU * m["fn"]
    hs = 1 / (1 + s / (wn * q) + (s / wn) ** 2)
    gps = m["gmps"] * m["Rload"] * (1 + s / (TAU * m["fz_esr"])) / (1 + s / (TAU * m["fp"])) * hs
    y = 1 / m["roea"] + s * m["coea"] + 1 / (m["r3"] + 1 / (s * m["c1"])) + s * m["c2"]
    gea = m["gmea"] / y
    ztop = m["rtop"] / (1 + s * m["rtop"] * m["cff"])
    kfb = m["rbot"] / (m["rbot"] + ztop)
    m["fz_comp"] = 1 / (TAU * m["r3"] * m["c1"])
    m["fp_comp"] = 1 / (TAU * m["r3"] * m["c2"]) if m["c2"] > 0 else math.inf
    m["fp_ea"] = 1 / (TAU * m["roea"] * m["c1"])
    return kfb * gea * gps, m


def compensation(p: dict, fsw: float) -> dict:
    """R3, C1, C2 for the target crossover (datasheet Eq. 19, 21, 22)."""
    vo, io = p["vout"], p["iout"]
    cout = (p["coCer"] * (1 - p["coCerDer"] / 100) + p["coEl"] * (1 - p["coElDer"] / 100)) * 1e-6
    rl = vo / io
    r3 = TAU * p["fco"] * 1e3 * vo * cout / (p["gmea"] * 1e-6 * p["vref"] * p["gmps"])
    c1 = cout * rl / r3 if r3 > 0 else math.nan
    c2 = cout * p["esr"] * 1e-3 / r3 if r3 > 0 and p["coEl"] > 0 else 0.0
    return {"r3": r3 / 1e3, "c1": c1 * 1e9, "c2": c2 * 1e12, "fp_mod": 1 / (TAU * cout * rl)}


def equations(m: dict, fk) -> list[list[str]]:
    return [
        ["Duty cycle", "D = V_{OUT} / V_{IN}", f"{m['D'] * 100:.1f} %"],
        ["Load resistance", "R_{L} = V_{OUT} / I_{OUT}", f"{m['Rload'] * 1e3:.1f} mΩ"],
        ["Power-stage DC gain", "g_{m,ps} · R_{L}", f"{m['gmps'] * m['Rload']:.2f} ({20 * math.log10(m['gmps'] * m['Rload']):.1f} dB)"],
        ["Feedback gain", "K_{FB} = V_{REF} / V_{OUT}", f"{m['Kfb']:.3f}"],
        ["Error amp DC gain", "g_{m,ea} · R_{O,ea}", f"{m['gmea'] * m['roea']:.0f}"],
        ["Inductor up-slope", "S_{n} = (V_{IN} − V_{OUT}) / L", f"{m['sn'] / 1e6:.2f} A/µs"],
        ["Slope compensation", "S_{e} from R_{SC}", f"{m['se'] / 1e6:.2f} A/µs"],
        ["Slope factor", "m_{c} = 1 + S_{e} / S_{n}", f"{m['mc']:.3f}"],
        ["Sampling Q", "Q = 1 / (π · (m_{c}(1 − D) − 0.5))", f"{m['Q']:.3f}" if math.isfinite(m["Q"]) else "unstable"],
        ["Modulator pole", "1/(2π C_{OUT} R_{L}) + (m_{c}(1 − D) − 0.5)/(2π f_{SW} L C_{OUT})", fk(m["fp"])],
        ["ESR zero", "1 / (2π · C_{el} · ESR)", fk(m["fz_esr"])],
        ["Sampling double pole", "f_{SW} / 2", fk(m["fn"])],
        ["Error amp low-frequency pole", "1 / (2π · R_{O,ea} · C1)", f"{m['fp_ea']:.2f} Hz"],
        ["Compensation zero", "1 / (2π · R3 · C1)", fk(m["fz_comp"])],
        ["Compensation HF pole", "1 / (2π · R3 · C2)", fk(m["fp_comp"])],
    ]


EXPRESSION = ("T(s) = K_{FB}(s) · g_{m,ea} · Z_{COMP}(s) · g_{m,ps} · R_{L} · (1 + s/ω_{esr}) / (1 + s/ω_{p}) · H_{s}(s), "
              "with Z_{COMP} = R_{O,ea} ∥ C_{O,ea} ∥ (R3 + 1/sC1) ∥ 1/sC2 and H_{s} the sampling double pole at f_{SW}/2. "
              "Phase is shown with the error-amplifier inversion as +180°.")
