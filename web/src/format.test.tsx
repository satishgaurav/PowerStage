import { render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { Tx } from "./format";
import { fHz, fmt, plain } from "./text";

describe("formula markup", () => {
  it("renders subscripts and superscripts", () => {
    const { container } = render(<Tx s="I_{L,rms} = √(I_{OUT}^{2} + x)" />);
    expect(container.querySelectorAll("sub")).toHaveLength(2);
    expect(container.querySelector("sup")?.textContent).toBe("2");
    expect(container.textContent).toBe("IL,rms = √(IOUT2 + x)");
  });

  it("flattens to plain text", () => {
    expect(plain("V_{OUT} = V_{REF}(1 + R_{FBT}/R_{FBB})")).toBe("VOUT = VREF(1 + RFBT/RFBB)");
  });
});

describe("number formatting", () => {
  it("shows a dash for missing values", () => {
    expect(fmt(null)).toBe("—");
    expect(fmt(Number.NaN)).toBe("—");
    expect(fmt(1.2345, 2)).toBe("1.23");
  });

  it("picks Hz, kHz or MHz", () => {
    expect(fHz(950)).toBe("950 Hz");
    expect(fHz(45400)).toBe("45.4 kHz");
    expect(fHz(2.2e6)).toBe("2.20 MHz");
  });
});
