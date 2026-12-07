import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Analysis, Params } from "./types";

interface DesignState {
  preset: string;
  /** the user's edits per preset, so switching parts and back keeps each design */
  edits: Record<string, Params>;
  set: (key: string, value: number) => void;
  setPreset: (id: string) => void;
  reset: () => void;
  load: (preset: string, params: Params) => void;
}

export const useDesign = create<DesignState>()(
  persist(
    (set) => ({
      preset: "lm61460",
      edits: {},
      set: (key, value) =>
        set((s) => ({ edits: { ...s.edits, [s.preset]: { ...s.edits[s.preset], [key]: value } } })),
      setPreset: (id) => set({ preset: id }),
      reset: () => set((s) => ({ edits: { ...s.edits, [s.preset]: {} } })),
      load: (preset, params) => set((s) => ({ preset, edits: { ...s.edits, [preset]: params } })),
    }),
    { name: "powerstage-design", version: 1 },
  ),
);

export type Theme = "system" | "light" | "dark";

interface ViewState {
  formulas: boolean;
  theme: Theme;
  toggleFormulas: () => void;
  cycleTheme: () => void;
}

export const useView = create<ViewState>()(
  persist(
    (set) => ({
      formulas: true,
      theme: "system",
      toggleFormulas: () => set((v) => ({ formulas: !v.formulas })),
      cycleTheme: () =>
        set((v) => ({
          theme: ({ system: "light", light: "dark", dark: "system" } as const)[v.theme],
        })),
    }),
    { name: "powerstage-view", version: 1 },
  ),
);

/** A saved result shown as a dashed overlay (A/B compare). Not persisted. */
export const useSnapshot = create<{
  snap: { label: string; result: Analysis } | null;
  take: (label: string, result: Analysis) => void;
  clear: () => void;
}>()((set) => ({
  snap: null,
  take: (label, result) => set({ snap: { label, result } }),
  clear: () => set({ snap: null }),
}));
