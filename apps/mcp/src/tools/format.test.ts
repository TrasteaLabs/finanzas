import { describe, expect, it } from "vitest";
import { formatCents, withEuros } from "./format";

describe("formatCents", () => {
  it("céntimos enteros → euros con coma decimal, punto de miles y signo", () => {
    expect(formatCents(0)).toBe("0,00 €");
    expect(formatCents(5)).toBe("0,05 €");
    expect(formatCents(-1250)).toBe("-12,50 €");
    expect(formatCents(123456)).toBe("1.234,56 €");
    expect(formatCents(-100000000)).toBe("-1.000.000,00 €");
  });
});

describe("withEuros", () => {
  it("añade <x>Text junto a cada <x>Cents entero, a cualquier profundidad, sin tocar lo demás", () => {
    expect(
      withEuros({
        totals: { expenseCents: 4500, incomeCents: 0 },
        categories: [{ name: "Súper", totalCents: -1 }],
        notCents: "1",
        rateCents: 1.5,
        nothing: null,
      }),
    ).toEqual({
      totals: { expenseCents: 4500, expenseText: "45,00 €", incomeCents: 0, incomeText: "0,00 €" },
      categories: [{ name: "Súper", totalCents: -1, totalText: "-0,01 €" }],
      notCents: "1",
      rateCents: 1.5,
      nothing: null,
    });
  });
});
