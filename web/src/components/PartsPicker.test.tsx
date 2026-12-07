import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { useDesign } from "../store";
import type { Analysis, Inductor, Library } from "../types";
import { CapacitorPicker, InductorPicker } from "./PartsPicker";

const ind = (pn: string, L: number, dcr: number, isat: number, irms40: number): Inductor => ({
  mfr: "Coilcraft",
  pn,
  series: "XAL",
  L,
  dcr,
  dcrMax: null,
  srf: null,
  isat,
  isatDef: "30 % drop",
  irms20: null,
  irms40,
  source: "test",
  origin: "built-in",
});

const library: Library = {
  inductors: [
    ind("TOO-SMALL", 2.2, 5, 30, 20), // below L_min
    ind("LOW-ISAT", 4.7, 5, 6, 20), // saturates below the need
    ind("HIGH-DCR", 4.7, 20, 15, 12),
    ind("LOW-DCR", 5.6, 8, 15, 12),
    ind("TOO-BIG", 22, 2, 30, 20), // above L_max
  ],
  capacitors: [],
};

const needs = {
  lMin: 4,
  lMax: 8.8,
  ipk: 6.9,
  isat: 8.6,
  irms: 6.0,
  coReq: 89,
  vCout: 5,
  vCin: 16,
  coutRms: 0.5,
};

function setup() {
  const qc = new QueryClient();
  qc.setQueryData(["library"], library);
  render(
    <QueryClientProvider client={qc}>
      <InductorPicker r={{ needs } as unknown as Analysis} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /pick an inductor/i }));
}

describe("inductor picker", () => {
  beforeEach(() => useDesign.setState({ preset: "lm61460", edits: {} }));
  afterEach(cleanup);

  it("lists only parts that meet L, Isat and Irms, lowest DCR loss first", () => {
    setup();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((r) => within(r).getAllByRole("cell")[0].textContent)).toEqual([
      "LOW-DCRCoilcraft",
      "HIGH-DCRCoilcraft",
    ]);
  });

  it("Use sets L, the derated L and the DCR", () => {
    setup();
    fireEvent.click(within(screen.getAllByRole("row")[1]).getByRole("button", { name: "Use" }));
    const e = useDesign.getState().edits.lm61460;
    expect(e.L).toBe(5.6);
    expect(e.dcr).toBe(8);
    // 30 % drop at I_sat, scaled by I_pk / I_sat = 6.9 / 15
    expect(e.Lder).toBeCloseTo(5.6 * (1 - 0.3 * (6.9 / 15)), 2);
  });
});

describe("capacitor picker", () => {
  beforeEach(() => useDesign.setState({ preset: "tps7h4003", edits: {} }));
  afterEach(cleanup);

  const cap = (pn: string, C: number, V: number, esr: number, irms: number) => ({
    mfr: "KEMET",
    pn,
    type: "polymer" as const,
    C,
    V,
    esr,
    irms,
    case: "D/7343-31",
    bias: [],
    source: "t",
    origin: "built-in",
  });

  it("sizes the bank by capacitance and ripple, and Use sets C, derating and the paralleled ESR", () => {
    const qc = new QueryClient();
    qc.setQueryData(["library"], {
      inductors: [],
      capacitors: [
        cap("LOW-V", 330, 1.0, 9, 5),
        cap("A", 330, 6.3, 10, 4.7),
        cap("B", 220, 6.3, 15, 3),
      ],
    });
    const r = { needs: { ...needs, coReq: 700, vCout: 1, coutRms: 0.5 } } as unknown as Analysis;
    render(
      <QueryClientProvider client={qc}>
        <CapacitorPicker r={r} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /pick output capacitors/i }));
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2); // the 1 V part is under 1.2 × VOUT
    expect((within(rows[0]).getByRole("spinbutton") as HTMLInputElement).value).toBe("3"); // 3 × 330 µF ≥ 700 µF
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Use" }));
    const e = useDesign.getState().edits.tps7h4003;
    expect(e.coEl).toBe(990);
    expect(e.coElDer).toBe(0);
    expect(e.esr).toBeCloseTo(10 / 3, 2);
  });
});
