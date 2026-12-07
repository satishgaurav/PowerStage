import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { useDesign } from "../store";
import type { Analysis } from "../types";
import { Rail } from "./Rail";

const result = {
  preset: { id: "lm61460" },
  sections: [{ id: "spec", title: "Supply and load", rows: [{ kind: "in", key: "iout" }] }],
  fields: {
    iout: {
      label: "Maximum output current",
      unit: "A",
      step: 0.1,
      min: 0,
      max: null,
      hint: "",
      slider: null,
    },
  },
  needs: {},
} as unknown as Analysis;

function setup(badField: string | null = null) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Rail result={result} params={{ iout: 6 }} badField={badField} />
    </QueryClientProvider>,
  );
  return screen.getByLabelText("Maximum output current") as HTMLInputElement;
}

const sent = () => useDesign.getState().edits.lm61460?.iout;

describe("number inputs", () => {
  beforeEach(() => useDesign.setState({ preset: "lm61460", edits: {} }));
  afterEach(cleanup);

  it("does not send the unfinished steps of 0.5 (0, 0.) to the engine", () => {
    const input = setup();
    for (const t of ["0", "0.", "0.5"]) {
      fireEvent.change(input, { target: { value: t } });
      if (t !== "0.5") expect(sent()).toBeUndefined();
    }
    expect(sent()).toBe(0.5);
  });

  it("sends a deliberate 0 when the field is left", () => {
    const input = setup();
    fireEvent.change(input, { target: { value: "0" } });
    expect(sent()).toBeUndefined();
    fireEvent.blur(input);
    expect(sent()).toBe(0);
  });

  it("marks the input the server rejected", () => {
    const input = setup("iout");
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });
});
