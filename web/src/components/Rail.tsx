import clsx from "clsx";
import { useState } from "react";
import { Tx } from "../format";
import { fmt } from "../text";
import { useDesign } from "../store";
import type { Analysis, FieldSpec, Row, Section, Status } from "../types";
import { CapacitorPicker, InductorPicker } from "./PartsPicker";

const statusCls: Record<Status, string> = { ok: "text-good", warn: "text-warn", bad: "text-bad" };

/** The design steps: each step's inputs and the values calculated from them, with formulas. */
export function Rail({
  result,
  params,
  badField = null,
}: {
  result: Analysis;
  params: Record<string, number>;
  badField?: string | null;
}) {
  return (
    <div className="flex flex-col gap-3">
      {result.sections.map((s, i) => (
        <Step
          key={`${result.preset.id}-${s.id}`}
          no={i + 1}
          section={s}
          fields={result.fields}
          params={params}
          result={result}
          badField={badField}
        />
      ))}
    </div>
  );
}

function Step({
  no,
  section,
  fields,
  params,
  result,
  badField,
}: {
  no: number;
  section: Section;
  fields: Record<string, FieldSpec>;
  params: Record<string, number>;
  result: Analysis;
  badField: string | null;
}) {
  const hasBad = section.rows.some((r) => r.kind === "in" && r.key === badField);
  const [open, setOpen] = useState(!section.fold || hasBad);
  const firstTri = section.rows.findIndex((r) => r.kind === "tri");
  return (
    <section className="rounded-lg border border-line bg-surface">
      <button
        type="button"
        className={clsx(
          "flex w-full items-baseline gap-2.5 px-3.5 pb-2 pt-2.5 text-left font-display text-base font-semibold",
          !section.fold && "cursor-default",
        )}
        onClick={() => section.fold && setOpen(!open)}
        aria-expanded={open}
      >
        <span className="num min-w-[18px] text-[11.5px] font-medium text-accent">
          {String(no).padStart(2, "0")}
        </span>
        {section.title}
        {section.tag && (
          <span className="ml-auto font-sans text-[11px] font-medium uppercase tracking-wider text-muted">
            {section.tag}
          </span>
        )}
        {section.fold && <span className="num ml-auto text-muted">{open ? "−" : "+"}</span>}
      </button>
      {open && section.note && (
        <p className="mx-3.5 mb-1.5 mt-0 rounded bg-surface-2 px-2 py-1 text-[11.5px] text-muted">
          <Tx s={section.note} />
        </p>
      )}
      {open && (
        <div className="flex flex-col px-3.5 pb-2.5">
          {section.rows.map((row, i) => {
            return (
              <div key={row.kind === "in" ? row.key : row.label} className="contents">
                {i === firstTri && section.tri && <TriHead labels={section.tri} />}
                {row.kind === "in" ? (
                  fields[row.key] && (
                    <InputRow
                      k={row.key}
                      spec={fields[row.key]}
                      value={params[row.key]}
                      bad={row.key === badField}
                    />
                  )
                ) : (
                  <OutRow row={row} params={params} />
                )}
              </div>
            );
          })}
        </div>
      )}
      {open && section.id === "ind" && <InductorPicker r={result} />}
      {open && section.id === "cout" && <CapacitorPicker r={result} />}
    </section>
  );
}

function TriHead({ labels }: { labels: string[] }) {
  return (
    <div className="flex justify-end gap-1.5 pt-1 text-[10.5px] uppercase tracking-wider text-faint">
      {labels.map((l, i) => (
        <span key={l}>
          {i > 0 && <span className="mr-1.5">/</span>}
          <Tx s={l} />
        </span>
      ))}
      <span className="min-w-8" />
    </div>
  );
}

const rowCls =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-t border-line py-1.5 first:border-t-0";

/** Text that is on its way to a number ("0.", "0.0", "-", "1e") must not be sent yet: "0" for 0.5 A would
 * reach the engine as zero current. It is committed when complete, or on blur. */
const unfinished = (t: string) => /^\s*$|[.eE+-]\s*$|^\s*[-+]?0*\.?0*\s*$/.test(t);

function InputRow({
  k,
  spec,
  value,
  bad = false,
}: {
  k: string;
  spec: FieldSpec;
  value: number;
  bad?: boolean;
}) {
  const set = useDesign((s) => s.set);
  const [draft, setDraft] = useState(String(value ?? ""));
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value); // changed elsewhere (slider, Use button, preset switch): show it
    setDraft(String(value ?? ""));
  }
  const id = `in-${k}`;
  const commit = (txt: string) => {
    const n = Number(txt);
    if (txt.trim() !== "" && Number.isFinite(n) && n !== value) set(k, n);
  };
  const onType = (txt: string) => {
    setDraft(txt);
    if (!unfinished(txt)) commit(txt);
  };
  return (
    <div className={rowCls}>
      <label htmlFor={id} className="min-w-0">
        <span className="block text-[13.5px] font-semibold">
          <Tx s={spec.label} />
        </span>
        {spec.hint && (
          <small className="block text-[11.5px] leading-snug text-muted">
            <Tx s={spec.hint} />
          </small>
        )}
      </label>
      <div className="flex items-center justify-end gap-1.5">
        <input
          id={id}
          type="number"
          inputMode="decimal"
          step={spec.step}
          min={spec.min ?? undefined}
          max={spec.max ?? undefined}
          value={draft}
          onChange={(e) => onType(e.target.value)}
          onBlur={() => {
            // a deliberate 0 (or "0.") is committed when the field is left; an empty field snaps back
            if (draft.trim() === "") setDraft(String(value));
            else commit(draft);
          }}
          aria-invalid={bad || undefined}
          className="num w-24 rounded-[5px] border border-line bg-in-bg aria-invalid:border-bad aria-invalid:ring-2 aria-invalid:ring-bad-soft px-2 py-1 text-right text-[13px] text-ink hover:border-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent-soft"
        />
        <span className="min-w-8 text-xs text-muted">
          <Tx s={spec.unit} />
        </span>
      </div>
      {spec.slider && (
        <input
          type="range"
          aria-label={spec.label}
          className="col-span-2 w-full"
          min={spec.slider[0]}
          max={spec.slider[1]}
          step={spec.slider[2]}
          value={value}
          onChange={(e) => set(k, Number(e.target.value))}
        />
      )}
    </div>
  );
}

function OutRow({
  row,
  params,
}: {
  row: Exclude<Row, { kind: "in" }>;
  params: Record<string, number>;
}) {
  const set = useDesign((s) => s.set);
  const vals = Array.isArray(row.value) ? row.value : [row.value];
  const ds = Array.isArray(row.d) ? row.d : vals.map(() => row.d as number);
  const sts = Array.isArray(row.status)
    ? row.status
    : vals.map(() => row.status as Status | undefined);
  const sug = row.suggest;
  const applied = sug && sug.value != null && Math.abs((params[sug.key] ?? NaN) - sug.value) < 1e-9;
  return (
    <div className={rowCls}>
      <div className="min-w-0">
        <span className="block text-[13.5px]">
          <Tx s={row.label} />
        </span>
        {row.hint && (
          <small className="block text-[11.5px] leading-snug text-muted">
            <Tx s={row.hint} />
          </small>
        )}
        {row.fx && (
          <code className="fx">
            <Tx s={row.fx} />
          </code>
        )}
      </div>
      <div className="num flex items-center justify-end gap-1.5 whitespace-nowrap text-[13px]">
        {vals.map((v, i) => (
          <span key={i} className="contents">
            {i > 0 && <span className="text-faint">{row.kind === "pair" ? "→" : "/"}</span>}
            <span className={clsx(row.kind !== "pair" && sts[i] && statusCls[sts[i]!])}>
              {fmt(v, ds[i] ?? 2)}
            </span>
          </span>
        ))}
        <span className="min-w-8 font-sans text-xs text-muted">
          <Tx s={row.unit} />
        </span>
        {sug && (
          <button
            type="button"
            disabled={applied || sug.value == null}
            onClick={() => {
              if (sug.value == null) return;
              set(sug.key, sug.value);
              if (sug.also) set(sug.also, sug.value);
            }}
            className="rounded border border-accent px-1.5 py-px font-sans text-[11.5px] font-semibold text-accent hover:bg-accent hover:text-accent-ink disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-accent"
          >
            Use
          </button>
        )}
      </div>
    </div>
  );
}
