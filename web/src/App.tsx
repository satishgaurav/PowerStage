import clsx from "clsx";
import { useEffect, useMemo } from "react";
import { Header } from "./components/Header";
import { LoopPanel, NoLoopPanel, TransientPanel } from "./components/LoopPanels";
import { LossPanel, ThermalPanel, WavePanel, WindowPanel } from "./components/PowerPanels";
import { Rail } from "./components/Rail";
import { SchematicPanel } from "./components/Schematic";
import { MonteCarloPanel, SweepPanel } from "./components/StudyPanels";
import { BomPanel, ChecksPanel, PresetNotes } from "./components/Summary";
import { useAnalysis, usePresets, useResolvedTheme } from "./hooks";
import { useDesign, useView } from "./store";

export default function App() {
  const theme = useResolvedTheme();
  const formulas = useView((s) => s.formulas);
  const presets = usePresets();
  const preset = useDesign((s) => s.preset);
  const edits = useDesign((s) => s.edits[s.preset]);
  const analysis = useAnalysis();
  const r = analysis.data;

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    root.classList.toggle("light", theme === "light");
  }, [theme]);

  // what the inputs show: the preset's defaults with the user's edits on top
  const params = useMemo(() => {
    const d = presets.data?.find((p) => p.id === preset)?.defaults ?? {};
    return { ...d, ...edits };
  }, [presets.data, preset, edits]);

  const stale = r && r.preset.id !== preset;
  return (
    <div className={clsx(!formulas && "no-fx")}>
      <Header r={stale ? undefined : r} />
      {analysis.error && (
        <div role="alert" className="mx-auto mt-3 max-w-[1700px] px-4">
          <p className="m-0 rounded-md border border-bad bg-bad-soft px-3 py-2 text-[13px] text-bad">
            {String((analysis.error as Error).message)}. Showing the last result that worked.
          </p>
        </div>
      )}
      {!r || stale ? (
        <p className="p-8 text-center text-muted">
          {presets.error
            ? "Can't reach the PowerStage server. Start it with: uv run powerstage-web"
            : "Loading the design…"}
        </p>
      ) : (
        <main className="mx-auto grid max-w-[1700px] grid-cols-1 gap-4 px-4 pb-10 pt-4 lg:grid-cols-[440px_minmax(0,1fr)] lg:items-start">
          <aside
            aria-label="Design inputs"
            className="min-w-0 lg:sticky lg:top-[calc(var(--hdr,72px)+12px)] lg:max-h-[calc(100dvh-var(--hdr,72px)-24px)] lg:overflow-y-auto lg:pr-1.5"
          >
            <Rail result={r} params={params} />
          </aside>
          <div className="flex min-w-0 flex-col gap-4">
            <PresetNotes r={r} />
            <ChecksPanel r={r} />
            {r.loop ? <LoopPanel r={r} /> : <NoLoopPanel r={r} />}
            {r.step && <TransientPanel r={r} />}
            <WavePanel r={r} />
            <LossPanel r={r} />
            <ThermalPanel r={r} />
            {/* parts with a fixed frequency and no on/off-time limits have no window to plot */}
            {(r.window.ton.length > 0 || r.window.toff.length > 0) && <WindowPanel r={r} />}
            <SweepPanel key={`sw-${r.preset.id}`} r={r} />
            <MonteCarloPanel key={`mc-${r.preset.id}`} r={r} />
            <SchematicPanel r={r} />
            <BomPanel r={r} />
            <p className="text-xs text-muted">
              PowerStage {__APP_VERSION__}. Loop models are first-order approximations of the
              datasheet models; efficiency and thermal results are estimates. Verify the design on
              hardware.
            </p>
          </div>
        </main>
      )}
    </div>
  );
}
