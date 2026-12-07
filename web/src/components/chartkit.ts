import type * as echarts from "echarts/core";

export type Option = echarts.EChartsCoreOption;

/** The theme's colours, read from the CSS tokens so charts follow light and dark. */
export function palette() {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  return {
    ink: v("--ink"),
    muted: v("--muted"),
    faint: v("--faint"),
    line: v("--line"),
    grid: v("--grid"),
    surface: v("--surface"),
    accent: v("--accent"),
    good: v("--good"),
    warn: v("--warn"),
    bad: v("--bad"),
    series: [v("--s1"), v("--s2"), v("--s3"), v("--s4")],
  };
}

export type Palette = ReturnType<typeof palette>;

/** Axis, tooltip and grid styling shared by every chart. */
export function base(c: Palette) {
  const axis = {
    axisLine: { lineStyle: { color: c.line } },
    axisTick: { lineStyle: { color: c.line } },
    splitLine: { lineStyle: { color: c.grid } },
    axisLabel: {
      color: c.muted,
      fontFamily: "JetBrains Mono, monospace",
      fontSize: 10.5,
      hideOverlap: true,
    },
    nameTextStyle: { color: c.muted, fontFamily: "Barlow, sans-serif", fontSize: 11.5 },
    nameLocation: "middle" as const,
  };
  return {
    axis,
    option: {
      animation: false,
      backgroundColor: "transparent",
      textStyle: { fontFamily: "Barlow, sans-serif" },
      tooltip: {
        trigger: "axis",
        backgroundColor: c.surface,
        borderColor: c.line,
        textStyle: { color: c.ink, fontFamily: "JetBrains Mono, monospace", fontSize: 11 },
        axisPointer: { lineStyle: { color: c.faint }, crossStyle: { color: c.faint } },
      },
      grid: { left: 56, right: 18, top: 14, bottom: 42 },
    },
  };
}

export const logLabel = (v: number) => {
  const l = Math.log10(v);
  if (Math.abs(l - Math.round(l)) > 1e-6) return "";
  return v >= 1e6 ? `${v / 1e6}M` : v >= 1e3 ? `${v / 1e3}k` : String(v);
};
