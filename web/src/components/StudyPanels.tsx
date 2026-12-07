import { useMutation } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { Tx } from "../format";
import { fmt, plain } from "../text";
import { useCurrentDesign } from "../hooks";
import type { Analysis, McResult, SweepResult } from "../types";
import { Chart } from "./Chart";
import { base } from "./chartkit";
import { Panel, Pill } from "./Panel";

const ctl =
  "rounded-[5px] border border-line bg-in-bg px-2 py-1 text-[13px] text-ink focus:border-accent focus:outline-none";
const btn =
  "rounded-md border border-accent bg-accent px-3 py-1 text-[13px] font-medium text-accent-ink hover:brightness-110 disabled:opacity-50";

/** Values the sweep plots: scaled for display. */
const scale = (k: string, v: number | null) =>
  v == null ? null : k.startsWith("fc") ? v / 1e3 : v;
const unitOf = (k: string, u: string) => (k.startsWith("fc") ? "kHz" : u);

export function SweepPanel({ r }: { r: Analysis }) {
  const design = useCurrentDesign();
  const inputs = useMemo(
    () =>
      r.sections.flatMap((s) =>
        s.rows.filter((x) => x.kind === "in").map((x) => (x as { key: string }).key),
      ),
    [r.sections],
  );
  // start with an input that is set (a zero C_FF would sweep 0 to 1 pF)
  const [key, setKey] = useState(
    ["cff", "fco", "coCer", "fsw"].find((k) => inputs.includes(k) && r.params[k] > 0) ?? inputs[0],
  );
  const cur = r.params[key] ?? 1;
  const [range, setRange] = useState<[number, number]>([cur * 0.5, cur * 1.5 || 1]);
  const [outs, setOuts] = useState<string[]>(r.loop ? ["pmMin", "dvStep"] : ["vRipple", "effNom"]);
  const run = useMutation({
    mutationFn: (b: Parameters<typeof api.sweep>[0]) => api.sweep(b),
  });
  const pickKey = (k: string) => {
    setKey(k);
    const v = r.params[k] ?? 1;
    setRange(v ? [+(v * 0.5).toPrecision(3), +(v * 1.5).toPrecision(3)] : [0, 1]);
  };
  const go = () => run.mutate({ design, key, start: range[0], stop: range[1], n: 31, log: false });
  // re-run automatically when the design changes, once a sweep exists
  useEffect(() => {
    if (run.data) go();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [design]);

  const data: SweepResult | undefined = run.data;
  return (
    <Panel
      id="sweep"
      title="What-if sweep"
      sub="Vary one input across a range and see how the results respond. The rest of the design stays as it is."
    >
      <div className="flex flex-wrap items-end gap-3 text-[13px]">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">Vary</span>
          <select className={ctl} value={key} onChange={(e) => pickKey(e.target.value)}>
            {inputs.map((k) => (
              <option key={k} value={k}>
                {plain(r.fields[k]?.label ?? k)} ({plain(r.fields[k]?.unit ?? "")})
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">From</span>
          <input
            className={`${ctl} num w-24`}
            type="number"
            value={range[0]}
            onChange={(e) => setRange([Number(e.target.value), range[1]])}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">To</span>
          <input
            className={`${ctl} num w-24`}
            type="number"
            value={range[1]}
            onChange={(e) => setRange([range[0], Number(e.target.value)])}
          />
        </label>
        <button type="button" className={btn} onClick={go} disabled={run.isPending}>
          {run.isPending ? "Running…" : data ? "Run again" : "Run sweep"}
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {Object.entries(data?.labels ?? {}).map(([k, l]) => (
          <button
            key={k}
            type="button"
            aria-pressed={outs.includes(k)}
            onClick={() =>
              setOuts(outs.includes(k) ? outs.filter((x) => x !== k) : [...outs, k].slice(-4))
            }
            className="rounded-full border border-line px-2.5 py-0.5 text-xs text-muted aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-ink"
          >
            <Tx s={l.label} />
          </button>
        ))}
      </div>
      {run.error && <p className="mt-2 text-[13px] text-bad">{(run.error as Error).message}</p>}
      {data ? (
        <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
          {outs.map((o, i) => (
            <div key={o} className="min-w-0">
              <div className="mb-1 text-[13px] font-semibold">
                <Tx s={data.labels[o].label} />{" "}
                <span className="text-xs font-normal text-muted">
                  ({unitOf(o, data.labels[o].unit)})
                </span>
              </div>
              <Chart
                label={`${plain(data.labels[o].label)} versus ${plain(r.fields[data.key]?.label ?? data.key)}`}
                className="h-44"
                deps={[data, o]}
                build={(c) => {
                  const b = base(c);
                  return {
                    ...b.option,
                    grid: { ...b.option.grid, top: 10 },
                    tooltip: { ...b.option.tooltip, valueFormatter: (v: number) => fmt(v, 2) },
                    xAxis: {
                      ...b.axis,
                      type: "value",
                      min: data.x[0],
                      max: data.x[data.x.length - 1],
                      name: `${plain(r.fields[data.key]?.label ?? data.key)} (${plain(r.fields[data.key]?.unit ?? "")})`,
                      nameGap: 26,
                    },
                    yAxis: { ...b.axis, type: "value", scale: true },
                    series: [
                      {
                        name: plain(data.labels[o].label),
                        type: "line",
                        showSymbol: false,
                        data: data.x.map((x, j) => [x, scale(o, data.series[o][j])]),
                        lineStyle: { width: 2, color: c.series[i % 4] },
                        itemStyle: { color: c.series[i % 4] },
                        markLine: {
                          symbol: "none",
                          silent: true,
                          lineStyle: { color: c.accent, type: "dashed" },
                          label: {
                            color: c.muted,
                            fontSize: 10,
                            formatter: "now",
                            position: "insideEndTop",
                          },
                          data: [{ xAxis: r.params[data.key] }],
                        },
                      },
                    ],
                  };
                }}
              />
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-[13px] text-muted">
          Pick an input and a range, then run the sweep. It re-runs on its own as you edit the
          design.
        </p>
      )}
    </Panel>
  );
}

export function MonteCarloPanel({ r }: { r: Analysis }) {
  const design = useCurrentDesign();
  const [n, setN] = useState(200);
  const run = useMutation({
    mutationFn: (b: Parameters<typeof api.monteCarlo>[0]) => api.monteCarlo(b),
  });
  const data: McResult | undefined = run.data;
  const below = data?.pmBelow45 ?? null;
  return (
    <Panel
      id="mc"
      title="Tolerance analysis"
      sub="Monte Carlo over the preset's tolerances (inductor, capacitors and their ESR, reference, error-amp and power-stage gain, compensation parts, divider). Each run takes the worst of the three input-voltage cases."
      right={
        <div className="flex items-center gap-2 text-[13px]">
          <label className="flex items-center gap-1.5 text-muted">
            runs
            <select className={ctl} value={n} onChange={(e) => setN(Number(e.target.value))}>
              {[100, 200, 500].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={btn}
            disabled={run.isPending}
            onClick={() => run.mutate({ design, n, seed: Date.now() % 100000 })}
          >
            {run.isPending ? "Running…" : "Run"}
          </button>
        </div>
      }
    >
      {run.error && <p className="text-[13px] text-bad">{(run.error as Error).message}</p>}
      {!data ? (
        <p className="text-[13px] text-muted">
          Run it to see the spread of phase margin, crossover, load-step deviation and output
          voltage across part tolerances.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {!data.pmHist ? (
            <p className="m-0 text-[12.5px] text-muted">
              No loop model for this part, so there is no phase-margin spread; the table shows the
              rest.
            </p>
          ) : (
            <div className="min-w-0">
              <div className="mb-1 flex items-baseline justify-between text-[13px]">
                <b>Phase margin distribution</b>
                {below != null && (
                  <Pill status={below === 0 ? "ok" : below < 0.05 ? "warn" : "bad"}>
                    {fmt(below * 100, 1)} % below 45°
                  </Pill>
                )}
              </div>
              <Chart
                label="Histogram of the lowest phase margin"
                className="h-52"
                deps={[data]}
                build={(c) => {
                  const b = base(c);
                  const h = data.pmHist!; // this branch only renders when pmHist exists
                  return {
                    ...b.option,
                    tooltip: {
                      ...b.option.tooltip,
                      trigger: "item",
                      formatter: (p: { name: string; value: number }) =>
                        `${p.name}°: ${p.value} runs`,
                    },
                    xAxis: {
                      ...b.axis,
                      type: "category",
                      data: h.counts.map((_, i) => `${h.edges[i]}–${h.edges[i + 1]}`),
                      name: "phase margin (°)",
                      nameGap: 26,
                    },
                    yAxis: { ...b.axis, type: "value", name: "runs", nameGap: 36 },
                    series: [
                      {
                        type: "bar",
                        barCategoryGap: "8%",
                        data: h.counts.map((v, i) => ({
                          value: v,
                          itemStyle: {
                            color: h.edges[i + 1] <= 45 ? c.bad : c.series[0],
                            borderRadius: [3, 3, 0, 0],
                          },
                        })),
                      },
                    ],
                  };
                }}
              />
            </div>
          )}
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-muted">
                  {["Result", "min", "5 %", "mean", "95 %", "max"].map((h, i) => (
                    <th
                      key={h}
                      className={`border-b border-line py-1.5 pr-2.5 font-medium ${i ? "text-right" : "text-left"}`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {["pmMin", "fcMin", "dvStep", "voutSet", "vRipple", "ipkMax", "tj", "effNom"].map(
                  (k) => {
                    const s = data.stats[k];
                    const l = data.labels[k];
                    if (!s) return null;
                    const d = k === "voutSet" ? 4 : 1;
                    return (
                      <tr key={k}>
                        <td className="border-b border-line py-1.5 pr-2.5">
                          <Tx s={l.label} />{" "}
                          <span className="text-xs text-muted">({unitOf(k, l.unit)})</span>
                        </td>
                        {[s.min, s.p05, s.mean, s.p95, s.max].map((v, i) => (
                          <td key={i} className="num border-b border-line py-1.5 pr-2.5 text-right">
                            {fmt(scale(k, v), d)}
                          </td>
                        ))}
                      </tr>
                    );
                  },
                )}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted">
              Tolerances:{" "}
              {Object.entries(data.tolerances)
                .map(
                  ([k, [lo, hi]]) =>
                    `${plain(r.fields[k]?.label ?? k)} ${fmt((lo - 1) * 100, 0)}/+${fmt((hi - 1) * 100, 0)} %`,
                )
                .join(", ")}
              .
            </p>
          </div>
        </div>
      )}
    </Panel>
  );
}
