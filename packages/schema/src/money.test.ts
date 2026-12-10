import { describe, expect, it } from "vitest";
import { formatCents } from "./money";

describe("formatCents", () => {
  it("pone coma decimal, punto de miles y el símbolo del euro", () => {
    expect(formatCents(0)).toBe("0,00 €");
    expect(formatCents(5)).toBe("0,05 €");
    expect(formatCents(123456)).toBe("1.234,56 €");
    expect(formatCents(100000000)).toBe("1.000.000,00 €");
  });

  it("los negativos llevan el signo delante, también por debajo de un euro", () => {
    expect(formatCents(-5)).toBe("-0,05 €");
    expect(formatCents(-123456)).toBe("-1.234,56 €");
  });

  it("rechaza lo que no son céntimos enteros", () => {
    expect(() => formatCents(1.5)).toThrow(RangeError);
    expect(() => formatCents(Number.NaN)).toThrow(RangeError);
  });
});
