"""Buck design analysis: from a preset and the user's parameters to every result the UI shows.

``analyze(design)`` returns the design steps (input fields and calculated rows with their formulas and status),
the checks, the loop for the three input-voltage cases, output impedance and load step, waveforms, losses,
efficiency and thermal curves, the frequency window, the operating map and the bill of materials.
"""
from __future__ import annotations

import math
from typing import Any

import numpy as np

from . import control, dynamics, eseries
from .control import pcm_external, pcm_internal
from .fields import FIELDS
from .presets import defaults, preset, summary

TAU = 2 * math.pi
CASES = ("min", "nom", "max")


# -- formatting helpers ------------------------------------------------------------------------------

def fk(hz: float, d: int = 1) -> str:
    if hz is None or not math.isfinite(hz):
        return "none"
    if hz >= 1e6:
        return f"{hz / 1e6:.2f} MHz"
    if hz >= 1e3:
        return f"{hz / 1e3:.{d}f} kHz"
    return f"{hz:.1f} Hz"


def num(x: float) -> float | None:
    """JSON-safe float (None for NaN / inf), to 7 significant digits."""
    return float(f"{x:.7g}") if x is not None and math.isfinite(x) else None


def arr(a) -> list:
    return [num(float(v)) for v in a]


def ok(c: bool) -> str:
    return "ok" if c else "bad"


def inp(key: str) -> dict:
    return {"kind": "in", "key": key}


def out(label: str, value: Any, unit: str, d: int | list[int] = 2, fx: str = "", st: Any = None, hint: str = "",
        suggest: tuple[str, float] | tuple[str, float, str] | None = None) -> dict:
    """A calculated row. value is a number, a [calc, standard] pair (with suggest) or a three-case list."""
    if isinstance(value, (list, tuple)):
        v = [num(x) for x in value]
        kind = "pair" if suggest else "tri"
    else:
        v, kind = num(value), "out"
    row = {"kind": kind, "label": label, "value": v, "unit": unit, "d": d, "fx": fx, "hint": hint}
    if st is not None:
        row["status"] = st
    if suggest:
        row["suggest"] = {"key": suggest[0], "value": num(suggest[1])}
        if len(suggest) > 2:
            row["suggest"]["also"] = suggest[2]
    return row


# -- steady state ------------------------------------------------------------------------------------

def rt_to_fsw(feat: dict, rt_kohm: float) -> float:
    m = feat["rt"]
    if m["model"] == "inverse":  # fsw(kHz) = a / (RT(kΩ) + b)
        return m["a"] / (rt_kohm + m["b"]) * 1e3
    if m["model"] == "power":  # RT(kΩ) = a · fsw(kHz)^b
        return (rt_kohm / m["a"]) ** (1 / m["b"]) * 1e3
    raise ValueError(f"unknown RT model {m['model']!r}")


def fsw_to_rt(feat: dict, fsw_hz: float) -> float:
    m = feat["rt"]
    if m["model"] == "inverse":
        return m["a"] / (fsw_hz / 1e3) - m["b"]
    return m["a"] * (fsw_hz / 1e3) ** m["b"]


def rt_formula(feat: dict) -> tuple[str, str]:
    m = feat["rt"]
    if m["model"] == "inverse":
        return (f"R_{{T}}(kΩ) = {m['a']:g} / f_{{SW}}(kHz) − {m['b']:g}",
                f"f_{{SW}}(kHz) = {m['a']:g} / (R_{{T}}(kΩ) + {m['b']:g})")
    return (f"R_{{T}}(kΩ) = {m['a']:g} · f_{{SW}}(kHz)^{{{m['b']:g}}}",
            f"f_{{SW}} = (R_{{T}} / {m['a']:g})^{{1/{m['b']:g}}}")


def op_point(p: dict, vin: float, fsw: float, io: float | None = None) -> dict:
    io = p["iout"] if io is None else io
    vo, ld = p["vout"], p["Lder"] * 1e-6
    ripple = vo * (vin - vo) / (vin * ld * fsw) if vin > vo else 0.0
    irms = math.sqrt(io ** 2 + ripple ** 2 / 12)
    return {"vin": vin, "ripple": ripple, "irms": irms, "ipk": io + ripple / 2, "ivy": io - ripple / 2,
            "iomin": 0.25 * p["iRated"] - ripple / 2}


def losses(p: dict, vin: float, fsw: float, io: float) -> dict:
    vo = p["vout"]
    rhs, rls, rdc = p["rdsHS"] / 1e3, p["rdsLS"] / 1e3, p["dcr"] / 1e3
    d = min(1.0, (vo + io * (rls + rdc)) / max(vin - io * (rhs - rls), 1e-9))
    irms = op_point(p, vin, fsw, io)["irms"]
    hs = irms ** 2 * d * rhs
    ls = irms ** 2 * (1 - d) * rls
    sw = 0.5 * vin * io * p["tsw"] * 1e-9 * fsw
    gate = vin * p["qg"] * 1e-9 * fsw
    iq = vin * p["iq"] * 1e-3
    dcr = irms ** 2 * rdc
    pic = hs + ls + sw + gate + iq
    pout = vo * io
    return {"D": d, "hs": hs, "ls": ls, "sw": sw, "gate": gate, "iq": iq, "dcr": dcr, "pic": pic,
            "pout": pout, "eff": pout / (pout + pic + dcr) if pout > 0 else 0.0}


# -- main ---------------------------------------------------------------------------------------------

def analyze(design: dict, *, detail: bool = True) -> dict:
    pid = design.get("preset", "lm61460")
    pre = preset(pid)
    p = {**defaults(pid), **{k: float(v) for k, v in (design.get("params") or {}).items() if v is not None}}
    feat, ctrl = pre["features"], pre["control"]
    r: dict[str, Any] = {}
    vo, io = p["vout"], p["iout"]
    vins = {"min": p["vinMin"], "nom": p["vinNom"], "max": p["vinMax"]}
    rhs, rls, rdc = p["rdsHS"] / 1e3, p["rdsLS"] / 1e3, p["dcr"] / 1e3
    ton, toff = p["tonMin"] * 1e-9, p["toffMin"] * 1e-9
    sections: list[dict] = []
    checks: list[dict] = []

    def check(st: str, title: str, detail_: str) -> None:
        checks.append({"status": st, "title": title, "detail": detail_})

    # 1. supply and load
    dv_rip = p["ripPct"] / 100 * vo
    dv_tr = p["dvPct"] / 100 * vo
    sections.append({"id": "spec", "title": "Supply and load", "rows": [
        inp("vinNom"), inp("vinMax"), inp("vinMin"), inp("vout"), inp("iout"),
        inp("ripPct"), out("Output ripple target", dv_rip * 1e3, "mVpp", 1, "ΔV_{OUT} = ripple % × V_{OUT}"),
        inp("dvPct"), out("Load-step deviation target", dv_tr * 1e3, "mV", 1, "ΔV_{TR} = deviation % × V_{OUT}"),
        inp("ioh"), inp("iol"), inp("taMax")]})

    # 2. switching frequency
    f_max = p["fMax"] * 1e3
    r["fMaxTon"] = min(vo / (p["vinMax"] * ton), f_max) if ton > 0 else f_max
    vin_eff = p["vinMin"] - io * (rhs + rdc)
    r["fMaxToff"] = min((vin_eff - vo) / (vin_eff * toff), f_max) if toff > 0 else math.nan
    rt_calc = fsw_to_rt(feat, p["fsw"] * 1e3)
    rt_fx, fsw_fx = rt_formula(feat)
    fsw = rt_to_fsw(feat, p["rt"])
    r["fsw"] = fsw
    ton_vmax = (io * rdc + vo) / (p["vinMax"] - io * rhs) / fsw
    vin_min_ff = (vo + io * rdc) / (1 - toff * fsw) + io * rhs if toff > 0 and toff * fsw < 1 else math.nan
    vin_max_ff = min(vo / (ton * fsw), p["vinAbs"]) if ton > 0 else p["vinAbs"]
    vout_min = p["vinMax"] * ton * fsw
    freq_rows = [
        out("Max f_{SW} at V_{IN} max (on-time limit)", r["fMaxTon"] / 1e3, "kHz", 0,
            "f = V_{OUT} / (V_{IN,max} · t_{ON,min}), capped at f_{max}", ok(fsw <= r["fMaxTon"] * 1.001)),
    ]
    if toff > 0:
        freq_rows.append(out("Max f_{SW} at V_{IN} min (off-time limit)", r["fMaxToff"] / 1e3, "kHz", 0,
                             "V′ = V_{IN,min} − I_{OUT}(R_{DS,HS} + DCR); f = (V′ − V_{OUT}) / (V′ · t_{OFF,min})",
                             "bad" if r["fMaxToff"] < p["fMin"] * 1e3 else ok(fsw <= r["fMaxToff"] * 1.001)))
    freq_rows += [
        inp("fsw"),
        out("R_{T} for target, nearest E96", [rt_calc, eseries.nearest(rt_calc)], "kΩ", [2, 1], rt_fx,
            suggest=("rt", eseries.nearest(rt_calc)),
            hint=f"{feat['rt']['min_kohm']:g} kΩ to {feat['rt']['max_kohm']:g} kΩ."),
        inp("rt"),
        out("Resulting f_{SW}", fsw / 1e3, "kHz", 1, fsw_fx, ok(p["fMin"] * 1e3 * 0.99 <= fsw <= f_max * 1.01)),
        out("On-time at V_{IN} max", ton_vmax * 1e9, "ns", 0,
            "t_{ON} = (V_{OUT} + I_{OUT}·DCR) / ((V_{IN,max} − I_{OUT}·R_{DS,HS}) · f_{SW})",
            "ok" if ton_vmax >= ton else "warn"),
    ]
    if toff > 0:
        freq_rows.append(out("Lowest V_{IN} at full frequency", vin_min_ff, "V", 2,
                             "V_{IN} = (V_{OUT} + I_{OUT}·DCR) / (1 − t_{OFF,min}·f_{SW}) + I_{OUT}·R_{DS,HS}",
                             "ok" if vin_min_ff <= p["vinMin"] else "warn"))
    freq_rows += [
        out("Highest V_{IN} at full frequency", vin_max_ff, "V", 1,
            "V_{IN} = V_{OUT} / (t_{ON,min} · f_{SW}), capped at V_{IN,abs}", "ok" if vin_max_ff >= p["vinMax"] else "warn"),
        out("Lowest V_{OUT} at V_{IN} max", vout_min, "V", 3, "V_{OUT,min} = V_{IN,max} · t_{ON,min} · f_{SW}",
            ok(vout_min <= vo)),
    ]
    sections.append({"id": "freq", "title": "Switching frequency", "rows": freq_rows})

    # 3. inductor
    vin_l = p["vinNom"] if feat.get("l_ripple_at") == "nom" else p["vinMax"]
    l_rip = (vin_l - vo) / (io * p["kind"]) * vo / (vin_l * fsw) * 1e6
    l_rows = [inp("kind"),
              out(f"L for ripple at V_{{IN}} {'nom' if vin_l == p['vinNom'] else 'max'}", l_rip, "µH", 3,
                  "L = (V_{IN} − V_{OUT}) / (K · I_{OUT}) × V_{OUT} / (V_{IN} · f_{SW})")]
    l_min = l_rip
    if feat.get("l_stability"):
        l_stab = feat["l_stability"]["k"] * vo / (fsw / 1e6)
        l_min = max(l_rip, l_stab)
        l_rows.append(out("L to avoid subharmonic oscillation", l_stab, "µH", 3,
                          f"L(µH) = {feat['l_stability']['k']:g} × V_{{OUT}} / f_{{SW}}(MHz)"))
        r["lStab"] = l_stab
    l_std = eseries.next_up(l_min)
    r["lMin"] = l_min
    l_rows += [
        out("Minimum L, next standard value", [l_min, l_std], "µH", [3, 2],
            "L_{min} = max(L_{ripple}, L_{stability})" if feat.get("l_stability") else "next standard value ≥ L",
            suggest=("L", l_std, "Lder")),
        inp("L"), inp("Lder"), inp("dcr")]
    ops = {k: op_point(p, v, fsw) for k, v in vins.items()}
    r["ops"] = ops
    ipk_max = max(o["ipk"] for o in ops.values())
    order = ("max", "nom", "min")
    l_rows += [
        out("Ripple current ΔI_{L}", [ops[k]["ripple"] for k in order], "A", 2,
            "ΔI_{L} = V_{OUT}(V_{IN} − V_{OUT}) / (V_{IN} · L_{derated} · f_{SW})"),
        out("Inductor RMS current", [ops[k]["irms"] for k in order], "A", 2, "I_{L,rms} = √(I_{OUT}^{2} + ΔI_{L}^{2}/12)"),
        out("Inductor peak current", [ops[k]["ipk"] for k in order], "A", 2, "I_{L,pk} = I_{OUT} + ΔI_{L}/2",
            [ok(ops[k]["ipk"] < p["icl"]) for k in order]),
    ]
    if ctrl == "pcm_internal":
        l_rows.append(out("Lowest I_{OUT} for CCM", [ops[k]["iomin"] for k in order], "A", 2,
                          "I_{OUT,min} = 0.25 · I_{rated} − ΔI_{L}/2",
                          hint="Conservative; below this the part enters DCM/PFM in auto mode."))
    isat = min(ipk_max / 0.8, p["icl"])
    l_rows.append(out("Suggested I_{sat}", isat, "A", 2, "I_{sat} = min(I_{L,pk} / 0.8, I_{CL,min})",
                      hint="Most conservative: rate I_{sat} at the switch current limit."))
    sections.append({"id": "ind", "title": "Output inductor", "rows": l_rows, "tri": ["V_{IN} max", "nom", "min"]})

    # slope compensation (external)
    if feat.get("slope_comp"):
        sc = feat["slope_comp"]
        sc_ideal = vo / (p["Lder"] * 1e-6)  # A/s
        rsc_calc = sc["a"] / (fsw / 1e3) + sc["b"] / (sc_ideal / 1e6) - sc["c"]
        sc_act = pcm_external.slope_sc(p, feat, fsw)
        t_on_lo = vo / p["vinMin"] / fsw
        il_max = p["icl"] - sc_act * t_on_lo
        kl_max = 2 * ((p["icl"] - sc_act / fsw * vo / p["vinMin"] - 0.25) / io - 1)
        r["ilMax"] = il_max
        sections.append({"id": "slope", "title": "Slope compensation", "rows": [
            out("Ideal slope", sc_ideal / 1e6, "A/µs", 3, "SC_{ideal} = V_{OUT} / L"),
            out("R_{SC} for ideal slope, nearest E96", [rsc_calc, eseries.nearest(rsc_calc)], "kΩ", [1, 1],
                f"R_{{SC}}(kΩ) = {sc['a']:g} / f_{{SW}}(kHz) + {sc['b']:g} / SC(A/µs) − {sc['c']:g}",
                suggest=("rsc", eseries.nearest(rsc_calc))),
            inp("rsc"),
            out("Slope compensation set", sc_act / 1e6, "A/µs", 3,
                f"SC = {sc['b']:g} / (R_{{SC}} + {sc['c']:g} − {sc['a']:g}/f_{{SW}})",
                "ok" if sc_act >= 0.5 * sc_ideal else "warn",
                hint="At least half the ideal slope keeps the inner loop stable at any duty cycle."),
            out("Current available at V_{IN} min", il_max, "A", 2, "I_{L,max} = I_{HS,lim} − SC · t_{ON}",
                ok(ipk_max < il_max)),
            out("Largest ripple ratio allowed", kl_max, "×I_{OUT}", 3,
                "K_{L,max} = 2((I_{HS,lim} − SC/f_{SW} · V_{OUT}/V_{IN} − 0.25 A)/I_{O} − 1)",
                ok(p["kind"] <= kl_max)),
        ]})

    # 4. output capacitor
    rip_max = ops["max"]["ripple"]
    co_eff = p["coCer"] * (1 - p["coCerDer"] / 100) + p["coEl"] * (1 - p["coElDer"] / 100)
    c_rip = rip_max / (8 * fsw * dv_rip) * 1e6
    co_rows = [out("Output RMS ripple current", rip_max / math.sqrt(12), "A", 3, "I_{CO,rms} = ΔI_{L,max} / √12")]
    if feat.get("cout_rules") == "lm61460":
        c03 = 5250 * (fsw / 1e3) ** -0.5 / min(vo, 14) ** 0.85
        c01 = c03 * (p["ioh"] - p["iol"]) / 6 * (6 / p["dvPct"]) ** 2
        co_req = max(c01, c_rip, c03)
        co_rows += [
            out("C for load step (C01)", c01, "µF", 1, "C01 = C03 × (I_{OH} − I_{OL}) / 6 × (6 / deviation %)^{2}"),
            out("C for ripple (C02)", c_rip, "µF", 1, "C02 = ΔI_{L,max} / (8 · f_{SW} · ΔV_{OUT})"),
            out("C for stability (C03)", c03, "µF", 1,
                "C03(µF) = 5250 · f_{SW}(kHz)^{−0.5} / min(V_{OUT}, 14)^{0.85}"),
        ]
    else:
        c_tr = 2 * (p["ioh"] - p["iol"]) / (fsw * dv_tr) * 1e6
        co_req = max(c_tr, c_rip)
        co_rows += [
            out("C for load step", c_tr, "µF", 1, "C_{OUT} > 2 · ΔI_{O} / (f_{SW} · ΔV_{OUT})"),
            out("C for ripple", c_rip, "µF", 1, "C_{OUT} > ΔI_{L,max} / (8 · f_{SW} · ΔV_{OUT,ripple})"),
        ]
    esr_max = dv_rip / rip_max * 1e3 if rip_max > 0 else math.inf
    v_ripple = rip_max / (8 * fsw * co_eff * 1e-6) + rip_max * p["esr"] / 1e3 if co_eff > 0 else math.inf
    r.update(coEff=co_eff, coReq=co_req, vRipple=v_ripple, dvRip=dv_rip, dvTr=dv_tr)
    co_rows += [
        inp("coCer"), inp("coCerDer"), inp("coEl"), inp("coElDer"), inp("esr"),
        out("Effective C_{OUT}", co_eff, "µF", 1, "C_{eff} = C_{cer}(1 − d_{cer}) + C_{el}(1 − d_{el})",
            ok(co_eff >= co_req), hint="Must exceed every requirement above."),
        out("ESR limit for ripple", esr_max, "mΩ", 1, "ESR_{max} = ΔV_{OUT} / ΔI_{L,max}", ok(p["esr"] <= esr_max)),
        out("Estimated output ripple", v_ripple * 1e3, "mVpp", 2,
            "ΔV = ΔI_{L,max} / (8 · f_{SW} · C_{eff}) + ΔI_{L,max} · ESR", "ok" if v_ripple <= dv_rip else "warn"),
    ]
    sections.append({"id": "cout", "title": "Output capacitor", "rows": co_rows})

    # 5. compensation / feedforward
    if ctrl == "pcm_external":
        comp = pcm_external.compensation(p, fsw)
        c1_std = eseries.nearest(comp["c1"], eseries.E12)
        sections.append({"id": "comp", "title": "Loop compensation (Type 2)", "rows": [
            inp("fco"),
            out("R3 for target crossover, E96", [comp["r3"], eseries.nearest(comp["r3"])], "kΩ", [2, 2],
                "R3 = 2π · f_{co} · V_{OUT} · C_{OUT} / (g_{m,ea} · V_{REF} · g_{m,ps})",
                suggest=("r3", eseries.nearest(comp["r3"]))),
            inp("r3"),
            out("C1 to cancel the modulator pole, E12", [comp["c1"], c1_std], "nF", [2, 1],
                "C1 = C_{OUT} · R_{L} / R3", suggest=("c1", c1_std)),
            inp("c1"),
            out("C2 to cancel the ESR zero", comp["c2"], "pF", 0, "C2 = C_{OUT} · R_{ESR} / R3",
                hint="Optional."),
            inp("c2"),
            out("Modulator pole", comp["fp_mod"], "Hz", 0, "f_{p} = 1 / (2π · C_{OUT} · R_{L})"),
            inp("cff"),
        ]})
    else:
        z3 = 1 / (TAU * p["rfbt"] * 1e3 * p["cff"] * 1e-12) if p["cff"] > 0 else math.inf
        sections.append({"id": "ff", "title": "Feedforward network", "rows": [
            inp("rff"), inp("cff"),
            out("C_{FF} zero", z3 / 1e3, "kHz", 1, "f_{Z} = 1 / (2π · R_{FBT} · C_{FF})"),
            out("C_{FF} pole", z3 * vo / p["vref"] / 1e3, "kHz", 1, "f_{P} = f_{Z} × V_{OUT} / V_{REF}"),
        ]})

    # 6. input capacitor
    d_lo, d_hi = vo / p["vinMax"], min(1.0, vo / p["vinMin"])
    worst = 0.25 if d_lo <= 0.5 <= d_hi else max(d_lo * (1 - d_lo), d_hi * (1 - d_hi))
    icin = io * math.sqrt(worst)
    cin_target = p["vinNom"] * p["cinRipPct"] / 100
    cin_rip = io * 0.25 / (cin_target * fsw) * 1e6 if cin_target > 0 else math.inf
    cin_min = max(cin_rip, p["cinIC"])
    cin_ripple = io * 0.25 / (p["cin"] * 1e-6 * fsw) if p["cin"] > 0 else math.inf
    r.update(icin=icin, cinMin=cin_min)
    sections.append({"id": "cin", "title": "Input capacitor", "rows": [
        out("Input RMS current, worst case", icin, "A", 2,
            "I_{CIN,rms} = I_{OUT}·√(D(1 − D)), D = V_{OUT}/V_{IN}; peaks at I_{OUT}/2 when D = 0.5"),
        inp("cinRipPct"),
        out("Input ripple target", cin_target * 1e3, "mV", 0, "ΔV_{IN} = V_{IN,nom} × ripple %"),
        out("C_{IN} for ripple target", cin_rip, "µF", 2, "C_{IN} = 0.25 · I_{OUT} / (ΔV_{IN} · f_{SW})"),
        out("Minimum C_{IN}", cin_min, "µF", 2, f"max(C_{{IN,ripple}}, {p['cinIC']:g} µF for the IC)"),
        inp("cin"),
        out("Estimated input ripple", cin_ripple * 1e3, "mV", 1, "ΔV_{IN} = 0.25 · I_{OUT} / (C_{IN} · f_{SW})",
            ok(p["cin"] >= cin_min)),
    ]})

    # 7. UVLO
    uv = feat["uvlo"]
    if uv["model"] == "ratio":
        vr = uv["ven_rise"]
        renb_calc = p["rent"] * vr / (p["vinMin"] - vr)
        von = vr * (p["rent"] + p["renb"]) / p["renb"]
        voff = von * (1 - uv["hyst"])
        uv_rows = [
            inp("rent"),
            out("R_{ENB} for start at V_{IN} min, E96", [renb_calc, eseries.nearest(renb_calc)], "kΩ", [2, 1],
                f"R_{{ENB}} = R_{{ENT}} × {vr:g} / (V_{{IN,min}} − {vr:g})", suggest=("renb", eseries.nearest(renb_calc))),
            inp("renb"),
            out("Turn-on voltage", von, "V", 2, f"V_{{ON}} = {vr:g} × (R_{{ENT}} + R_{{ENB}}) / R_{{ENB}}", ok(von <= p["vinMin"])),
            out("Turn-off voltage", voff, "V", 2, f"V_{{OFF}} = V_{{ON}} × (1 − {uv['hyst']:g})"),
            out("EN voltage at V_{IN} max", p["vinMax"] * p["renb"] / (p["rent"] + p["renb"]), "V", 2,
                "V_{EN} = V_{IN,max} × R_{ENB} / (R_{ENT} + R_{ENB})"),
        ]
    else:
        vr, vf, ip, ih = uv["ven_rise"], uv["ven_fall"], uv["ip"] * 1e-6, uv["ih"] * 1e-6
        r1 = (p["vStart"] * vf / vr - p["vStop"]) / (ip * (1 - vf / vr) + ih) / 1e3
        r2 = r1 * vf / (p["vStop"] - vf + r1 * 1e3 * (ip + ih))
        rt_, rb_ = p["rent"] * 1e3, p["renb"] * 1e3
        von = vr + rt_ * (vr / rb_ - ip)
        voff = vf + rt_ * (vf / rb_ - ip - ih)
        uv_rows = [
            inp("vStart"), inp("vStop"),
            out("R1 (EN top) for start/stop, E96", [r1, eseries.nearest(r1)], "kΩ", [2, 1],
                f"R1 = (V_{{START}} · {vf:g}/{vr:g} − V_{{STOP}}) / (I_{{p}}(1 − {vf:g}/{vr:g}) + I_{{h}}), "
                f"I_{{p}} = {uv['ip']:g} µA, I_{{h}} = {uv['ih']:g} µA", suggest=("rent", eseries.nearest(r1))),
            inp("rent"),
            out("R2 (EN bottom), E96", [r2, eseries.nearest(r2)], "kΩ", [2, 1],
                f"R2 = R1 · {vf:g} / (V_{{STOP}} − {vf:g} + R1(I_{{p}} + I_{{h}}))", suggest=("renb", eseries.nearest(r2))),
            inp("renb"),
            out("Turn-on voltage", von, "V", 2, f"V_{{ON}} = {vr:g} + R1 · ({vr:g}/R2 − I_{{p}})", ok(von <= p["vinMin"])),
            out("Turn-off voltage", voff, "V", 2, f"V_{{OFF}} = {vf:g} + R1 · ({vf:g}/R2 − I_{{p}} − I_{{h}})"),
        ]
    r.update(von=von, voff=voff)
    sections.append({"id": "uvlo", "title": "UVLO divider", "tag": "optional", "rows": uv_rows})

    # 8. feedback divider
    rfbb_calc = p["rfbt"] * p["vref"] / (vo - p["vref"]) if vo > p["vref"] else math.inf
    vset = p["vref"] * (1 + p["rfbt"] / p["rfbb"])
    verr = (vset / vo - 1) * 100
    r.update(voutSet=vset, voutErr=verr)
    sections.append({"id": "fb", "title": "Output voltage divider", "rows": [
        inp("rfbt"),
        out("R_{FBB} calculated, E96", [rfbb_calc, eseries.nearest(rfbb_calc)], "kΩ", [2, 2],
            "R_{FBB} = R_{FBT} × V_{REF} / (V_{OUT} − V_{REF})", suggest=("rfbb", eseries.nearest(rfbb_calc))),
        inp("rfbb"),
        out("Resulting V_{OUT}", vset, "V", 4, "V_{OUT} = V_{REF} × (1 + R_{FBT} / R_{FBB})", "ok" if abs(verr) <= 1 else "warn"),
        out("Setpoint error", verr, "%", 2, "(V_{OUT,set} / V_{OUT} − 1) × 100"),
    ]})

    # 9. soft-start
    ss = feat.get("soft_start")
    if ss:
        tss = ss["k"] * p["css"] * p["vref"] / ss["iss"]
        sections.append({"id": "ss", "title": "Soft-start", "rows": [
            inp("css"),
            out("Soft-start time (10 % to 90 %)", tss, "ms", 2,
                f"t_{{SS}}(ms) = {ss['k']:g} · C_{{SS}}(nF) · V_{{REF}} / I_{{SS}}(µA), I_{{SS}} = {ss['iss']:g} µA"),
        ]})
        r["tss"] = tss

    # device constants and models (folded)
    dev_keys = ["vinAbs", "iRated", "vref", "tonMin", "toffMin", "rdsHS", "rdsLS", "icl", "fMax", "fMin", "cinIC"]
    loop_keys = (["gm", "ro", "rc", "cc", "cp", "slope", "intPole", "p8", "p9", "minOnValley", "pkvy", "invRiNorm"]
                 if ctrl == "pcm_internal" else ["gmea", "roea", "coea", "gmps"])
    sections.append({"id": "dev", "title": "Device constants", "fold": True, "rows": [inp(k) for k in dev_keys]})
    sections.append({"id": "loopm", "title": "Loop model parameters", "fold": True, "rows": [inp(k) for k in loop_keys]})
    sections.append({"id": "therm", "title": "Loss and thermal model", "fold": True,
                     "rows": [inp(k) for k in ("rthja", "tjMax", "taRating", "tsw", "qg", "iq")]})

    # -- loop --------------------------------------------------------------------------------------------
    f = dynamics.log_grid()
    cases = []
    eq_rows: list = []
    for k in CASES:
        t_loop, model = control.loop(ctrl, p, feat, vins[k], fsw, f)
        b = dynamics.bode(t_loop, f)
        z = dynamics.zout_curves(p, feat, ctrl, vins[k], fsw, f, t_loop)
        q = model.get("Q3", model.get("Q"))
        cases.append({"k": k, "vin": vins[k], "D": model["D"], "fc": num(b["fc"]), "pm": num(b["pm"]),
                      "gm": num(b["gm"]), "valley": bool(model.get("valley", False)),
                      "subharmonic": not (q is not None and math.isfinite(q)),
                      "gain": arr(b["gain"]), "phase": arr(b["phase"]),
                      "zcl": arr(z["closed"] * 1e3), "zol": arr(z["open"] * 1e3)})
        if k == "nom":
            mod = pcm_internal if ctrl == "pcm_internal" else pcm_external
            eq_rows = mod.equations(model, fk) + [
                ["Crossover", "|T(f_{c})| = 0 dB", fk(b["fc"])],
                ["Phase margin", "∠T(f_{c})", f"{b['pm']:.1f}°" if math.isfinite(b["pm"]) else "—"],
            ]
    pms = [c["pm"] if c["pm"] is not None else -math.inf for c in cases]
    fcs = [c["fc"] for c in cases if c["fc"] is not None]
    r["pmMin"] = min(pms)
    r["fcMin"] = min(fcs) if fcs else math.nan
    r["fcMax"] = max(fcs) if fcs else math.nan
    expression = (pcm_internal if ctrl == "pcm_internal" else pcm_external).EXPRESSION

    # load step at the worst-margin case and closed-loop output impedance target
    di = abs(p["ioh"] - p["iol"])
    worst_k = CASES[int(np.argmin(pms))]
    step = dynamics.load_step(p, feat, ctrl, vins[worst_k], fsw, cases[CASES.index(worst_k)]["fc"] or math.nan, di)
    r["dvStep"] = abs(step["peak"])
    z_target = dv_tr / di * 1e3 if di > 0 else None
    # report the load step in the output-capacitor section, now that the loop is known
    for s in sections:
        if s["id"] == "cout":
            s["rows"].append(out("Load-step deviation (simulated)", r["dvStep"] * 1e3, "mV", 1,
                                 "from Z_{OUT,closed}(f) = Z_{OUT,open} / (1 + T); linear model",
                                 "ok" if r["dvStep"] <= dv_tr else "warn",
                                 hint=f"{di:g} A step at V_{{IN}} {worst_k}; see the load-step chart."))

    # -- losses, efficiency, thermal --------------------------------------------------------------------
    loss = {k: losses(p, vins[k], fsw, io) for k in CASES}
    p_ic_max = max(l["pic"] for l in loss.values())
    tj = p["taMax"] + p_ic_max * p["rthja"]
    r.update(tj=tj, pIcMax=p_ic_max, effNom=loss["nom"]["eff"])

    # -- checks ---------------------------------------------------------------------------------------------
    check(ok(vo <= 0.95 * p["vinMin"] and vo >= p["vref"]), "Output voltage in range",
          f"{vo:.3g} V; allowed {p['vref']:.3g} V to {0.95 * p['vinMin']:.3g} V at V_{{IN}} min.")
    check("ok" if p["vinMax"] <= p["vinAbs"] else "bad", "Input voltage within rating",
          f"V_{{IN}} max {p['vinMax']:.3g} V against {p['vinAbs']:g} V.")
    check(ok(io <= p["iRated"]), "Load within rating", f"{io:.3g} A of {p['iRated']:g} A.")
    f_ok = fsw <= r["fMaxTon"] * 1.001 and (toff == 0 or fsw <= r["fMaxToff"] * 1.001)
    check("ok" if f_ok else "warn", "Constant frequency across V_{IN}" if f_ok else "Frequency foldback or pulse skipping",
          f"{fk(fsw)} against the on-time limit {fk(r['fMaxTon'], 0)}"
          + (f" and off-time limit {fk(r['fMaxToff'], 0)}." if toff > 0 else "."))
    if feat.get("l_stability"):
        check("ok" if p["Lder"] >= l_min else ("warn" if p["Lder"] >= r["lStab"] else "bad"), "Inductance",
              f"{p['Lder']:.3g} µH derated; needs {l_min:.3g} µH.")
    else:
        check("ok" if p["Lder"] >= 0.8 * l_min else "warn", "Inductance",
              f"{p['Lder']:.3g} µH derated; {l_min:.3g} µH gives K = {p['kind']:g}.")
    lim = r.get("ilMax", p["icl"])
    check(ok(ipk_max < lim), "Peak current below limit", f"{ipk_max:.3g} A peak; limit {lim:.3g} A.")
    check(ok(co_eff >= co_req), "Output capacitance", f"{co_eff:.4g} µF effective; needs {co_req:.4g} µF.")
    check("ok" if v_ripple <= dv_rip else "warn", "Output ripple",
          f"{v_ripple * 1e3:.3g} mVpp against {dv_rip * 1e3:.3g} mVpp.")
    check(ok(p["cin"] >= cin_min), "Input capacitance", f"{p['cin']:.4g} µF; needs {cin_min:.4g} µF.")
    pm_st = "ok" if r["pmMin"] >= 45 else "warn" if r["pmMin"] >= 30 else "bad"
    check(pm_st, "Phase margin", f"Lowest {r['pmMin']:.0f}° across V_{{IN}}; aim for 45° or more."
          if math.isfinite(r["pmMin"]) else "No crossover found.")
    check("ok" if r["fcMax"] <= fsw / 5 else "warn", "Crossover below f_{SW}/5",
          f"Highest {fk(r['fcMax'])} against {fk(fsw / 5)}.")
    if any(c["subharmonic"] for c in cases):
        check("bad", "Subharmonic oscillation risk", "Slope compensation is too weak for this L and duty cycle.")
    check("ok" if r["dvStep"] <= dv_tr else "warn", "Load-step deviation",
          f"{r['dvStep'] * 1e3:.3g} mV simulated for {di:g} A against {dv_tr * 1e3:.3g} mV.")
    check("ok" if tj <= p["tjMax"] - 10 else ("warn" if tj <= p["tjMax"] else "bad"), "Junction temperature",
          f"{tj:.0f} °C at {p['taMax']:g} °C ambient, {p_ic_max:.2f} W in the IC.")
    check("ok" if abs(verr) <= 1 else "warn", "Feedback divider", f"Sets {vset:.4g} V ({verr:+.2f} %).")
    check(ok(von <= p["vinMin"]), "UVLO turn-on", f"Starts at {von:.3g} V; V_{{IN}} min is {p['vinMin']:.3g} V.")

    n_ok = sum(c["status"] == "ok" for c in checks)
    kpis = [
        {"label": "Output", "value": f"{vo:g} V · {io:g} A"},
        {"label": "f_{SW}", "value": fk(fsw, 0)},
        {"label": "L / C_{OUT}", "value": f"{p['L']:g} µH · {co_eff:.4g} µF"},
        {"label": "Crossover", "value": fk(r["fcMin"])},
        {"label": "Phase margin", "value": f"{r['pmMin']:.0f}°" if math.isfinite(r["pmMin"]) else "—", "status": pm_st},
        {"label": "Load step", "value": f"{r['dvStep'] * 1e3:.3g} mV", "status": "ok" if r["dvStep"] <= dv_tr else "warn"},
        {"label": "Efficiency", "value": f"{loss['nom']['eff'] * 100:.1f} %"},
        {"label": "T_{J} max", "value": f"{tj:.0f} °C",
         "status": "ok" if tj <= p["tjMax"] - 10 else "warn" if tj <= p["tjMax"] else "bad"},
        {"label": "Checks", "value": f"{n_ok}/{len(checks)}",
         "status": "bad" if any(c["status"] == "bad" for c in checks) else
         "warn" if any(c["status"] == "warn" for c in checks) else "ok"},
    ]

    result: dict[str, Any] = {
        "preset": summary(pre), "params": p, "sections": sections,
        "fields": {k: FIELDS[k] for s in sections for row in s["rows"] if row["kind"] == "in" for k in [row["key"]]},
        "checks": checks, "kpis": kpis,
        "scalars": {k: num(v) for k, v in scalars(r, p, loss).items()},
        "loop": {"f": arr(f), "cases": cases, "equations": eq_rows, "expression": expression,
                 "fsw": num(fsw), "zTarget": num(z_target)},
        "step": {"t": arr(step["t"]), "v": arr(step["v"]), "peak": num(step["peak"] * 1e3),
                 "tPeak": num(step["t_peak"] * 1e6), "settle": num(step["settle"] * 1e6), "di": di,
                 "case": worst_k, "limit": num(dv_tr * 1e3)},
    }
    if not detail:
        return result

    # -- chart data -------------------------------------------------------------------------------------
    wave = {}
    for k in CASES:
        op, ls_ = ops[k], loss[k]
        period = 1 / fsw * 1e6
        t_on = ls_["D"] * period
        wave[k] = {"vin": vins[k], "D": ls_["D"], "ton": t_on * 1e3, "period": period, "ripple": op["ripple"],
                   "sw": [[i * period, vins[k] - io * rhs] for i in range(3)] + [[3 * period, vins[k] - io * rhs]],
                   "swLow": [[i * period + t_on, -io * rls] for i in range(3)],
                   "il": [[x, y] for i in range(3) for x, y in ((i * period, op["ivy"]), (i * period + t_on, op["ipk"]))]
                         + [[3 * period, op["ivy"]]]}
    imax = p["iRated"]
    loads = np.linspace(0.05 * imax, imax, 40)
    eff_curves, therm_curves = {}, {}
    for k in CASES:
        ls_list = [losses(p, vins[k], fsw, float(i)) for i in loads]
        eff_curves[k] = [[float(i), l["eff"] * 100] for i, l in zip(loads, ls_list)]
        therm_curves[k] = [[float(i), min(p["tjMax"] - l["pic"] * p["rthja"], p["taRating"])] for i, l in zip(loads, ls_list)]
    breakdown = {k: {n: loss[k][n] for n in ("hs", "ls", "sw", "gate", "iq", "dcr")} for k in CASES}
    drop = io * (rhs + rdc)
    v0, v1 = vo + drop + 0.05, max(p["vinAbs"], p["vinMax"])
    vv = np.linspace(v0, v1, 120)
    win_ton = [[float(v), min(vo / (v * ton) / 1e3, f_max * 1.2 / 1e3)] for v in vv] if ton > 0 else []
    win_toff = ([[float(v), min(max(0.0, (v - drop - vo) / ((v - drop) * toff) / 1e3), f_max * 1.2 / 1e3)] for v in vv]
                if toff > 0 else [])
    # operating map: T_J over V_IN × I_OUT at the max ambient
    mv = np.linspace(max(p["vinMin"] * 0.9, vo * 1.05), min(p["vinAbs"], p["vinMax"] * 1.1), 14)
    mi = np.linspace(imax / 14, imax, 14)
    tj_map = [[i, j, num(p["taMax"] + losses(p, float(a), fsw, float(b))["pic"] * p["rthja"])]
              for i, a in enumerate(mv) for j, b in enumerate(mi)]

    result.update({
        "waves": wave,
        "efficiency": eff_curves, "thermal": therm_curves, "breakdown": breakdown,
        "lossTable": {k: {**{n: num(v) for n, v in loss[k].items()}} for k in CASES},
        "window": {"ton": win_ton, "toff": win_toff, "fsw": num(fsw / 1e3), "vinMin": p["vinMin"],
                   "vinMax": p["vinMax"], "fMax": p["fMax"]},
        "opmap": {"vin": arr(mv), "iout": arr(mi), "tj": tj_map, "tjMax": p["tjMax"]},
        "bom": bom(pre, p, r, fsw, ops, isat, icin),
        "taMax": p["taMax"], "tjMax": p["tjMax"], "iRated": imax,
    })
    return result


def scalars(r: dict, p: dict, loss: dict) -> dict:
    return {"pmMin": r["pmMin"], "fcMin": r["fcMin"], "fcMax": r["fcMax"], "dvStep": r["dvStep"] * 1e3,
            "effNom": loss["nom"]["eff"] * 100, "tj": r["tj"], "pIcMax": r["pIcMax"], "vRipple": r["vRipple"] * 1e3,
            "coEff": r["coEff"], "ipkMax": max(o["ipk"] for o in r["ops"].values()), "fsw": r["fsw"] / 1e3,
            "voutSet": r["voutSet"]}


SCALARS = {
    "pmMin": ("Lowest phase margin", "°"), "fcMin": ("Lowest crossover", "Hz"), "fcMax": ("Highest crossover", "Hz"),
    "dvStep": ("Load-step deviation", "mV"), "effNom": ("Efficiency at V_{IN} nom", "%"),
    "tj": ("Junction temperature", "°C"), "pIcMax": ("IC loss (worst V_{IN})", "W"),
    "vRipple": ("Output ripple", "mVpp"), "coEff": ("Effective C_{OUT}", "µF"),
    "ipkMax": ("Inductor peak current", "A"), "fsw": ("Switching frequency", "kHz"), "voutSet": ("Set V_{OUT}", "V"),
}


def bom(pre: dict, p: dict, r: dict, fsw: float, ops: dict, isat: float, icin: float) -> list[list[str]]:
    feat = pre["features"]
    rows = [
        ["CIN", "Input bulk capacitor", f"{p['cin']:g} µF", f"≥ {p['vinMax']:g} V", f"I_{{rms}} {icin:.2f} A"],
        ["CHF", "Input high-frequency capacitors", feat.get("cin_hf", ""), f"≥ {p['vinMax']:g} V", "Close to the VIN/PGND pins"],
        ["COUT", "Output capacitance",
         " + ".join(x for x in (f"{p['coCer']:g} µF ceramic" if p["coCer"] else "",
                                f"{p['coEl']:g} µF bulk ({p['esr']:g} mΩ)" if p["coEl"] else "") if x) or "—",
         f"≥ {p['vout']:g} V", f"I_{{rms}} {ops['max']['ripple'] / math.sqrt(12):.3f} A"],
        ["L", "Output inductor", f"{p['L']:g} µH", "",
         f"I_{{sat}} ≥ {isat:.2f} A, I_{{rms}} {ops['max']['irms']:.2f} A, DCR {p['dcr']:g} mΩ"],
        ["RT", "Frequency set", f"{p['rt']:g} kΩ", "1 %", f"f_{{SW}} {fk(fsw)}"],
        ["RFBT", "Feedback top", f"{p['rfbt']:g} kΩ", "1 %", ""],
        ["RFBB", "Feedback bottom", f"{p['rfbb']:g} kΩ", "1 %", f"V_{{OUT}} {r['voutSet']:.4g} V"],
    ]
    if p.get("cff"):
        rows.append(["CFF", "Feedforward capacitor", f"{p['cff']:g} pF", f"≥ {p['vout']:g} V", ""])
    if pre["control"] == "pcm_internal" and p.get("rff"):
        rows.append(["RFF", "Feedforward resistor", f"{p['rff']:g} kΩ", "", ""])
    if pre["control"] == "pcm_external":
        rows += [["R3", "Compensation resistor", f"{p['r3']:g} kΩ", "1 %", ""],
                 ["C1", "Compensation capacitor", f"{p['c1']:g} nF", "", ""]]
        if p.get("c2"):
            rows.append(["C2", "High-frequency pole capacitor", f"{p['c2']:g} pF", "", ""])
        rows.append(["RSC", "Slope compensation", f"{p['rsc']:g} kΩ", "1 %", ""])
    if feat.get("soft_start"):
        rows.append(["CSS", "Soft-start capacitor", f"{p['css']:g} nF", "", f"t_{{SS}} {r['tss']:.2f} ms"])
    rows += [["RENT", "EN divider top", f"{p['rent']:g} kΩ", "1 %", "Optional: tie EN to VIN"],
             ["RENB", "EN divider bottom", f"{p['renb']:g} kΩ", "1 %", f"UVLO on {r['von']:.3g} V / off {r['voff']:.3g} V"]]
    rows += [list(x) for x in feat.get("fixed_parts", [])]
    return rows
