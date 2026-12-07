# PowerStage

*Switching-converter designer*

Live design calculator for switching converters: component sizing with the formula behind every value, loop
stability (Bode, crossover, phase and gain margin), closed-loop output impedance and load-step response, switching
waveforms, losses, efficiency, thermal derating, a what-if sweep and Monte Carlo tolerance analysis. Each device
is a preset; the engine is shared.

The app runs in the browser (React, TypeScript, Tailwind, ECharts; toolchain: Vite+) on a local or hosted FastAPI
server that runs the Python engine. There is also a CLI.

```
uv sync                                    # install deps into .venv
cd web && vp install && vp build && cd ..  # build the UI once (and after UI changes)
uv run powerstage                          # start the server if needed and open the app in the browser
uv run powerstage-cli --preset tps7h4003   # headless: checks, key results and BOM
uv run powerstage-cli design.json --set fsw=600 --set rt=133
uv run pytest tests                        # engine tests
```

Open a device directly with `http://127.0.0.1:8766/?preset=tps7h4003`.

Development (two terminals):

```
uv run powerstage-web --reload          # API on http://127.0.0.1:8766
cd web && vp install && vp dev          # UI with hot reload; /api is proxied to the server
```

Checks: `cd web && vp check && vp test` (format, lint, type-check, unit tests) and `uv run pytest`.

Production: `cd web && vp build`, then `uv run powerstage-web --host 0.0.0.0 --port 8080` serves the API and the
built UI from one process (`POWERSTAGE_WEB_DIST` points at another build folder; `POWERSTAGE_BASE=/sub/path/` at
build time serves the UI under a sub-path).

## Presets

| Preset | Part | Control | Source |
|---|---|---|---|
| `lm61460` | LM61460(-Q1), 3–36 V in, 6 A | Peak current mode, internal compensation (tune with C<sub>OUT</sub> and C<sub>FF</sub>) | TI LM61460 Design Tool workbook; datasheet Fig. 32/33 for the loss model |
| `tps7h4003` | TPS7H4003-SEP, 3–7 V in, 18 A | Peak current mode, external Type 2 compensation (R3, C1, C2) and R<sub>SC</sub> slope compensation | Datasheet SLVSG41 (Jan 2022), sections 6.5, 7.3 and 8.2 |

A preset is one JSON file in `src/powerstage/presets/`: the topology, the control scheme, the device constants,
the features that differ between parts (RT equation, UVLO model, soft-start, output-capacitor rules), an example
design, and the tolerances for Monte Carlo. Adding a part that uses an existing control scheme means adding its
JSON and a test pinned to its datasheet example.

## How the engine is organised

* `analysis.py`: steady state, component sizing, checks, losses and the chart data for one design. Every
  calculated row carries its formula (``V_{OUT}`` / ``x^{2}`` markup, rendered by the UI).
* `control/`: one small-signal model per control scheme. `pcm_internal` is ported from the LM61460 workbook's
  Case sheets; `pcm_external` is a current-mode power stage with the sampling double pole and an exact
  g<sub>m</sub>-amplifier compensation network.
* `dynamics.py`: Bode data and margins, closed-loop output impedance, and the load step (inverse FFT of
  Z<sub>OUT,closed</sub>).
* `studies.py`: parameter sweeps and Monte Carlo.

## Validation

`tests/test_engine.py` pins the engine to its sources:

* LM61460 loop gain and phase at 1 Hz to 1 MHz, V<sub>IN</sub> 8 V and 16 V, match the workbook to 0.01 dB / 0.02°.
* LM61460 calculator values (RT, L, C01/C03, UVLO and feedback resistors) match the workbook.
* LM61460 maximum ambient matches eight points read off datasheet Fig. 32 and 33 within 4 °C.
* TPS7H4003-SEP reproduces the datasheet example: RT, L (0.9 µH), ripple, C<sub>OUT</sub> for transient (720 µF)
  and ripple, R<sub>BOTTOM</sub> (15.32 kΩ), R3 (8.66 kΩ at 30 kHz), C1 (≈12 nF), input ripple (11.4 mV),
  soft-start (≈2 ms) and the UVLO divider.

## Limits

* Buck topology only. The preset format names the topology so boost and buck-boost can be added.
* The load step is a linear small-signal result: it ignores current limit and the inductor slew limit.
* Loss and thermal results are estimates. Conduction uses the hot maximum R<sub>DS(on)</sub>; R<sub>θJA</sub>
  is the preset's (JEDEC or EVM) value. The TPS7H4003-SEP switching-loss terms are not calibrated.
