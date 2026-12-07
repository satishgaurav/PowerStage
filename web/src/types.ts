export type Status = "ok" | "warn" | "bad";
export type CaseKey = "min" | "nom" | "max";
export type Params = Record<string, number>;
export type Pt = [number, number];

export interface Design {
  preset: string;
  params: Params;
}

export interface PresetSummary {
  id: string;
  name: string;
  vendor: string;
  title: string;
  topology: string;
  control: string;
  source: string;
  notes: string[];
  comp: "internal" | "external";
  topologyLabel: string;
  generic: boolean;
  defaults: Params;
}

export interface FieldSpec {
  label: string;
  unit: string;
  step: number | "any";
  min: number | null;
  max: number | null;
  hint: string;
  slider: [number, number, number] | null;
}

export type Row =
  | { kind: "in"; key: string }
  | {
      kind: "out" | "tri" | "pair";
      label: string;
      value: number | null | (number | null)[];
      unit: string;
      d: number | number[];
      fx: string;
      hint: string;
      status?: Status | Status[];
      suggest?: { key: string; value: number | null; also?: string };
    };

export interface Section {
  id: string;
  title: string;
  tag?: string;
  fold?: boolean;
  tri?: string[];
  note?: string;
  rows: Row[];
}

export interface LoopCase {
  k: CaseKey;
  vin: number;
  D: number;
  fc: number | null;
  pm: number | null;
  gm: number | null;
  valley: boolean;
  subharmonic: boolean;
  frhp: number | null;
  gain: (number | null)[];
  phase: (number | null)[];
  zcl: (number | null)[];
  zol: (number | null)[];
}

export interface Inductor {
  mfr: string;
  pn: string;
  series: string;
  L: number;
  dcr: number;
  dcrMax: number | null;
  srf: number | null;
  isat: number;
  isatDef: string;
  irms20: number | null;
  irms40: number | null;
  source: string;
  origin: string;
}

export interface Capacitor {
  mfr: string;
  pn: string;
  type: "ceramic" | "polymer";
  C: number;
  V: number;
  esr: number | null;
  irms: number | null;
  case: string;
  bias: [number, number][];
  source: string;
  origin: string;
}

export interface Library {
  inductors: Inductor[];
  capacitors: Capacitor[];
}

export interface Wave {
  vin: number;
  D: number;
  ton: number;
  period: number;
  ripple: number;
  sw: Pt[];
  swLow: Pt[];
  il: Pt[];
}

export interface LossParts {
  hs: number;
  ls: number;
  sw: number;
  gate: number;
  iq: number;
  dcr: number;
}

export interface Analysis {
  preset: Omit<PresetSummary, "defaults">;
  topology: "buck" | "boost" | "ibb";
  params: Params;
  sections: Section[];
  fields: Record<string, FieldSpec>;
  checks: { status: Status; title: string; detail: string }[];
  kpis: { label: string; value: string; status?: Status }[];
  scalars: Record<string, number | null>;
  /** null for internally compensated parts without a small-signal model (see noLoop) */
  loop: {
    f: number[];
    cases: LoopCase[];
    equations: string[][];
    expression: string;
    fsw: number;
    zTarget: number | null;
    frhp: number | null;
  } | null;
  noLoop: string | null;
  step: {
    t: number[];
    v: number[];
    peak: number;
    tPeak: number;
    settle: number;
    di: number;
    case: CaseKey;
    limit: number;
  } | null;
  waves: Record<CaseKey, Wave>;
  efficiency: Record<CaseKey, Pt[]>;
  thermal: Record<CaseKey, Pt[]>;
  breakdown: Record<CaseKey, LossParts>;
  lossTable: Record<CaseKey, LossParts & { pic: number; pout: number; eff: number; D: number }>;
  window: { ton: Pt[]; toff: Pt[]; fsw: number; vinMin: number; vinMax: number; fMax: number };
  opmap: { vin: number[]; iout: number[]; tj: [number, number, number | null][]; tjMax: number };
  bom: string[][];
  schematic: {
    part: string;
    topology: "buck" | "boost" | "ibb";
    vout: string;
    vin: string;
    cin: string;
    l: string;
    cout: string;
    rt: string | null;
    rfbt: string | null;
    rfbb: string | null;
    rset: string | null;
    rent: string | null;
    renb: string | null;
    cff: string | null;
    r3: string | null;
    c1: string | null;
    c2: string | null;
    rsc: string | null;
    css: string | null;
    diode: boolean;
  };
  needs: {
    lMin: number;
    lMax: number;
    ipk: number;
    isat: number;
    irms: number;
    coReq: number;
    vCout: number;
    vCin: number;
    coutRms: number;
  };
  taEff: number;
  taMax: number;
  tjMax: number;
  iRated: number;
}

export interface Meta {
  fields: Record<string, FieldSpec>;
  scalars: Record<string, { label: string; unit: string }>;
}

export interface SweepResult {
  key: string;
  x: number[];
  series: Record<string, (number | null)[]>;
  labels: Record<string, { label: string; unit: string }>;
}

export interface Stats {
  min: number;
  p05: number;
  mean: number;
  p95: number;
  max: number;
}

export interface McResult {
  n: number;
  tolerances: Record<string, [number, number]>;
  stats: Record<string, Stats | null>;
  labels: Record<string, { label: string; unit: string }>;
  pmHist: { edges: number[]; counts: number[] } | null;
  pmBelow45: number | null;
}
