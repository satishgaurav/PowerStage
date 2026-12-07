"""Small-signal loop models, one per control scheme. Each returns the complex loop gain T(f) (T > 0 at DC is
negative feedback) and the model's parameters, plus rows for the equations table."""
from __future__ import annotations

from . import pcm_external, pcm_internal

MODELS = {"pcm_internal": pcm_internal, "pcm_external": pcm_external}


def loop(control: str, p: dict, feat: dict, vin: float, fsw: float, f):
    if control == "pcm_internal":
        return pcm_internal.loop(p, vin, fsw, f)
    if control == "pcm_external":
        return pcm_external.loop(p, feat, vin, fsw, f)
    raise ValueError(f"unknown control scheme {control!r}")
