import { BarChart, HeatmapChart, LineChart } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  MarkPointComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";
import { useResolvedTheme } from "../hooks";
import { palette, type Option, type Palette } from "./chartkit";

echarts.use([
  LineChart,
  BarChart,
  HeatmapChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  MarkLineComponent,
  MarkPointComponent,
  VisualMapComponent,
  SVGRenderer,
]);

/** An ECharts chart that rebuilds its option from the theme's palette whenever the inputs or theme change. */
export function Chart({
  build,
  deps,
  className = "h-60",
  label,
}: {
  build: (c: Palette) => Option;
  deps: unknown[];
  className?: string;
  label: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const theme = useResolvedTheme();

  useEffect(() => {
    if (!el.current) return;
    const c = echarts.init(el.current, undefined, { renderer: "svg" });
    chart.current = c;
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.setOption(build(palette()), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, ...deps]);

  return <div ref={el} role="img" aria-label={label} className={`w-full ${className}`} />;
}

export function Legend({ items }: { items: { label: string; color: string; dash?: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <i
            className="inline-block h-0.5 w-4 rounded"
            style={
              it.dash
                ? {
                    background: `repeating-linear-gradient(90deg, ${it.color} 0 4px, transparent 4px 7px)`,
                  }
                : { background: it.color }
            }
          />
          {it.label}
        </span>
      ))}
    </div>
  );
}
