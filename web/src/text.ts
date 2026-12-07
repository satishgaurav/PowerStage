/** The markup as plain text (for charts and the clipboard). */
export const plain = (s: string) => s.replace(/[_^]\{([^}]*)\}/g, "$1");

export const fmt = (v: number | null | undefined, d = 2) =>
  v == null || !Number.isFinite(v) ? "—" : v.toFixed(d);

export function fHz(hz: number | null | undefined, d = 1) {
  if (hz == null || !Number.isFinite(hz)) return "—";
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(2)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(d)} kHz`;
  return `${hz.toFixed(0)} Hz`;
}

export const CASE_LABEL = { min: "VIN min", nom: "VIN nom", max: "VIN max" } as const;
