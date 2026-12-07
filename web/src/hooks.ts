import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { useDesign, useView } from "./store";
import type { Design } from "./types";

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export const useLibrary = () =>
  useQuery({ queryKey: ["library"], queryFn: api.library, staleTime: Infinity });

export const usePresets = () =>
  useQuery({ queryKey: ["presets"], queryFn: api.presets, staleTime: Infinity });

/** The open design: the preset plus the user's edits on top of its defaults. */
export function useCurrentDesign(): Design {
  const preset = useDesign((s) => s.preset);
  const edits = useDesign((s) => s.edits[s.preset]);
  return useMemo(() => ({ preset, params: edits ?? {} }), [preset, edits]);
}

/** The full analysis of the open design, re-run (debounced) after every edit. */
export function useAnalysis() {
  const design = useDebounced(useCurrentDesign(), 60);
  return useQuery({
    queryKey: ["analyze", design],
    queryFn: ({ signal }) => api.analyze(design, signal),
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** Whether a CSS media query matches, kept up to date. */
export function useMedia(query: string): boolean {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

/** The theme in effect: the chosen one, or the device's for "system". */
export function useResolvedTheme(): "light" | "dark" {
  const theme = useView((s) => s.theme);
  const deviceDark = useMedia("(prefers-color-scheme: dark)");
  return theme === "system" ? (deviceDark ? "dark" : "light") : theme;
}
